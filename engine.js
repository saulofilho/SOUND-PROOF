// Worker: takes a passage of mono audio and returns the spectrogram matrix in dB.
// Four window sizes: long for low notes (sharp pitch), short for high ones (sharp hits).
const JANELAS = [16384, 8192, 4096, 2048];
const INCLINACAO = 2; // dB per octave: makes up for the natural fall-off of high frequencies

function criarFFT(n) {
  const rev = new Uint32Array(n), cos = new Float64Array(n / 2), sen = new Float64Array(n / 2);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sen[i] = -Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let m = 1; m < n; m <<= 1) {
      const p = n / (2 * m);
      for (let i = 0; i < n; i += 2 * m) {
        for (let k = 0; k < m; k++) {
          const a = i + k, b = a + m, c = cos[k * p], s = sen[k * p];
          const r = re[b] * c - im[b] * s, q = re[b] * s + im[b] * c;
          re[b] = re[a] - r; im[b] = im[a] - q; re[a] += r; im[a] += q;
        }
      }
    }
  };
}

function preparar(n, L, A, sr, lo, hi) {
  const jan = new Float64Array(n);
  for (let i = 0; i < n; i++) jan[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  const b0 = new Float64Array(A), b1 = new Float64Array(A), razao = Math.log(hi / lo) / A;
  for (let y = 0; y < A; y++) {
    b1[y] = lo * Math.exp(razao * (A - y)) * n / sr;
    b0[y] = lo * Math.exp(razao * (A - y - 1)) * n / sr;
  }
  return { n, jan, b0, b1, fft: criarFFT(n), re: new Float64Array(n), im: new Float64Array(n),
    m1: new Float64Array(n / 2 + 1), m2: new Float64Array(n / 2 + 1) };
}

function ler(m, b0, b1) {
  const no = (b) => { const i = Math.floor(b), f = b - i; return m[i] * (1 - f) + (m[i + 1] ?? m[i]) * f; };
  if (b1 - b0 <= 1) return no((b0 + b1) / 2);
  let v = Math.max(no(b0), no(b1));
  for (let i = Math.ceil(b0); i <= b1; i++) if (m[i] > v) v = m[i];
  return v;
}

onmessage = ({ data }) => {
  const { id, som, margem, sr, L, A, lo, hi } = data;
  const saida = new Float32Array(L * A);
  const js = JANELAS.map((n) => preparar(n, L, A, sr, lo, hi));
  const nivel = new Uint8Array(A), mistura = new Float32Array(A), ganho = new Float32Array(A);
  for (let y = 0; y < A; y++) {
    const f = lo * Math.pow(hi / lo, (A - y - 0.5) / A);
    const p = Math.min(2.9999, Math.max(0, Math.log2(f / 120) / 2));
    nivel[y] = p | 0; mistura[y] = p - (p | 0);
    ganho[y] = INCLINACAO * Math.log2(f / 1000);
  }
  const usados = js.map((_, k) => nivel.some((n, y) => n === k || (n + 1 === k && mistura[y] > 0)));
  const util = som.length - 2 * margem;
  let max = -Infinity;

  for (let x = 0; x < L; x += 2) { // two columns per FFT: one in the real part, one in the imaginary
    const c1 = margem + Math.round((x + 0.5) / L * util), c2 = margem + Math.round((x + 1.5) / L * util);
    js.forEach((j, k) => {
      if (!usados[k]) return;
      const { n, jan, re, im, m1, m2 } = j;
      for (let i = 0; i < n; i++) {
        re[i] = (som[c1 - n / 2 + i] || 0) * jan[i];
        im[i] = (som[c2 - n / 2 + i] || 0) * jan[i];
      }
      j.fft(re, im);
      for (let i = 0; i <= n / 2; i++) {
        const q = (n - i) % n, a = re[i] + re[q], b = im[i] - im[q], c = im[i] + im[q], d = re[q] - re[i];
        m1[i] = 10 * Math.log10((a * a + b * b) * 4 / (n * n) + 1e-14);
        m2[i] = 10 * Math.log10((c * c + d * d) * 4 / (n * n) + 1e-14);
      }
    });
    for (let y = 0; y < A; y++) {
      const a = js[nivel[y]], b = js[nivel[y] + 1], t = mistura[y];
      for (let d = 0; d < 2 && x + d < L; d++) {
        const ma = d ? a.m2 : a.m1, mb = d ? b.m2 : b.m1;
        let v = ler(ma, a.b0[y], a.b1[y]);
        if (t > 0) v = v * (1 - t) + ler(mb, b.b0[y], b.b1[y]) * t;
        v += ganho[y];
        saida[y * L + x + d] = v;
        if (v > max) max = v;
      }
    }
    if (x % 64 === 0) postMessage({ id, progresso: x / L });
  }
  postMessage({ id, L, A, max, db: saida }, [saida.buffer]);
};
