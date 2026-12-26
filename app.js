const $ = (id) => document.getElementById(id);
const SR = 44100, MARGEM = 8192, MINIMO = 1;

// cores: from silence to the loudest sound. cor = page accent over the background.
const PALETAS = {
  cold:   { nome: 'Cold',   cores: ['#04050f', '#06206e', '#0b45e0', '#4a72d8', '#c9906a', '#ffb066', '#ffe9c9'], tinta: '#f2e9df', cor: '#ffb066' },
  ember:  { nome: 'Ember',  cores: ['#07030f', '#2a0a55', '#7d0a6e', '#cf1238', '#ff4a00', '#ffb300', '#fffbd0'], tinta: '#fff1d6', cor: '#ff9a1f' },
  magma:  { nome: 'Magma',  cores: ['#050410', '#231151', '#6a1c81', '#b5367a', '#f8705c', '#fec287', '#fcfdbf'], tinta: '#fdeedd', cor: '#fb8a6a' },
  violet:   { nome: 'Violet',   cores: ['#06020f', '#260a5c', '#5a16a8', '#a02fd0', '#e05cb8', '#ffb454', '#fff3a8'], tinta: '#f6e9ff', cor: '#ffb454' },
  forest:   { nome: 'Forest',   cores: ['#030d0b', '#07352f', '#0c6a4e', '#2f9e4c', '#9ccc3c', '#f2e04b', '#fffce0'], tinta: '#eef7e0', cor: '#c8dc45' },
  bone:   { nome: 'Bone',   cores: ['#0b0b0c', '#242326', '#4c4a4d', '#86827f', '#bdb6ab', '#e8e0d0', '#fffaf0'], tinta: '#f3ede2', cor: '#e8e0d0' },
  paper:  { nome: 'Paper',  cores: ['#f4efe4', '#e9d6c4', '#ee9f86', '#e2483f', '#8f2150', '#33204d', '#140f24'], tinta: '#1d1630', cor: '#b32a3c' },
  blueprint: { nome: 'Blueprint', cores: ['#0d3a86', '#1a4d9e', '#3a70bd', '#6d9bd6', '#a9c8ea', '#dfebf7', '#ffffff'], tinta: '#ffffff', cor: '#dfebf7' },
};
const FORMATOS = {
  wide:     { nome: 'Wide',    L: 3840, A: 2160 },
  vertical: { nome: 'Tall', L: 2160, A: 3840 },
  square:   { nome: 'Square',   L: 3000, A: 3000 },
  poster:   { nome: 'Poster',   L: 2560, A: 3840 },
};

const e = { mono: null, buffer: null, dur: 0, ini: 0, fim: 0, nome: '', paleta: 'cold', formato: 'wide', mapa: null, picos: null };
let ctx, fonte, quadroAnim, worker, serie = 0, espera, carga = 0, exportando = false;

// ---------- helpers ----------
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (s) => { const d = Math.round(s * 10); return `${Math.floor(d / 600)}:${(d % 600 / 10).toFixed(1).padStart(4, '0')}`; };
const lerTempo = (t) => {
  const p = t.trim().replace(',', '.').split(':');
  if (p.length > 2 || p.some((x) => x === '' || !isFinite(x))) return NaN;
  return p.reduce((s, x) => s * 60 + +x, 0);
};
const freqGrave = () => 20 * Math.pow(500 / 20, $('grave').value / 100);
const freqAgudo = () => 2000 * Math.pow(20000 / 2000, $('agudo').value / 100);
const hz = (f) => f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`;
const estado = (t) => { $('estado').textContent = t; };

function tabela(cores) {
  const rgb = cores.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const t = new Uint32Array(1024);
  for (let i = 0; i < 1024; i++) {
    const p = i / 1023 * (rgb.length - 1), k = Math.min(p | 0, rgb.length - 2), f = p - k;
    const [r, g, b] = [0, 1, 2].map((c) => Math.round(rgb[k][c] * (1 - f) + rgb[k + 1][c] * f));
    t[i] = (255 << 24 | b << 16 | g << 8 | r) >>> 0;
  }
  return t;
}

// ---------- drawing ----------
function pintar(canvas, m) {
  canvas.width = m.L; canvas.height = m.A;
  const c = canvas.getContext('2d'), img = c.createImageData(m.L, m.A);
  const px = new Uint32Array(img.data.buffer), t = tabela(PALETAS[e.paleta].cores), faixa = +$('detalhe').value;
  for (let i = 0; i < px.length; i++) {
    px[i] = t[limitar((1 + (m.db[i] - m.max) / faixa) * 1023, 0, 1023) | 0];
  }
  c.putImageData(img, 0, 0);
}

function calcular(w, L, A, aoProgredir) {
  const a = Math.round(e.ini * SR), b = Math.round(e.fim * SR);
  const som = new Float32Array(b - a + 2 * MARGEM);
  const de = Math.max(0, a - MARGEM), ate = Math.min(e.mono.length, b + MARGEM);
  som.set(e.mono.subarray(de, ate), de - (a - MARGEM));
  // fade at the very ends of the song: a hard cut would draw a stripe on the edge
  const antes = de - (a - MARGEM), depois = antes + ate - de, rampa = SR * .025 | 0;
  for (let i = 0; i < rampa; i++) {
    const g = .5 - .5 * Math.cos(Math.PI * i / rampa);
    if (de === 0) som[antes + i] *= g;
    if (ate === e.mono.length) som[depois - 1 - i] *= g;
  }
  const id = ++serie;
  return new Promise((ok, erro) => {
    w.onmessage = ({ data }) => data.id !== id ? 0 : data.db ? ok(data) : aoProgredir?.(data.progresso);
    w.onerror = () => erro(new Error('motor'));
    w.postMessage({ id, som, margem: MARGEM, sr: SR, L, A, lo: freqGrave(), hi: freqAgudo() }, [som.buffer]);
  });
}

async function retratar() {
  if (!e.mono) return;
  worker?.terminate(); // a new request cancels the previous one
  const w = worker = new Worker('engine.js');
  const f = FORMATOS[e.formato];
  $('quadro').classList.add('ocupado');
  if (!exportando) estado('Drawing…');
  try {
    for (const lado of [320, 1440]) { // quick draft first, then the sharp version
      const k = lado / Math.max(f.L, f.A);
      const m = await calcular(w, Math.round(f.L * k), Math.round(f.A * k));
      if (w !== worker) return;
      e.mapa = m;
      pintar($('arte'), m);
      $('quadro').classList.remove('ocupado');
    }
    if (!exportando) estado('');
  } catch { estado('Could not draw this passage. Try a shorter one.'); }
  $('quadro').classList.remove('ocupado');
  w.terminate();
}
const agendar = (ms = 180) => { clearTimeout(espera); espera = setTimeout(retratar, ms); };

async function baixar() {
  if (!e.mono || exportando) return;
  exportando = true; $('baixar').disabled = true;
  const w = new Worker('engine.js'), f = FORMATOS[e.formato];
  // keep the look at click time: changing palette mid-render must not change the file
  const { paleta, nome, ini } = e, detalhe = $('detalhe').value;
  try {
    const m = await calcular(w, f.L, f.A, (p) => estado(`Preparing the PNG: ${Math.round(p * 100)}%`));
    const c = document.createElement('canvas'), agora = [e.paleta, $('detalhe').value];
    e.paleta = paleta; $('detalhe').value = detalhe;
    pintar(c, m);
    e.paleta = agora[0]; $('detalhe').value = agora[1];
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('png');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${nome.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'sound'}_${paleta}_${fmt(ini).replace(/[:.]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    estado(`Poster ready: ${f.L} × ${f.A} pixels.`);
  } catch { estado('Could not make the PNG. Close other tabs and try again.'); }
  w.terminate(); exportando = false; $('baixar').disabled = false;
}

// ---------- sound ----------
function parar() {
  cancelAnimationFrame(quadroAnim);
  if (fonte) { fonte.onended = null; fonte.stop(); fonte = null; }
  $('arte').style.clipPath = ''; $('agulha').hidden = true; $('tocar').textContent = 'Play';
}
async function tocar() {
  if (fonte) return parar();
  if (!e.buffer) return;
  ctx ??= new AudioContext();
  await ctx.resume();
  if (fonte) return;
  const dur = e.fim - e.ini, s = fonte = ctx.createBufferSource();
  s.buffer = e.buffer; s.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.05;
  s.start(t0, e.ini, dur); s.onended = parar;
  $('tocar').textContent = 'Stop'; $('agulha').hidden = false;
  (function passo() { // the picture is revealed along with the sound
    const p = limitar((ctx.currentTime - t0) / dur, 0, 1) * 100;
    $('arte').style.clipPath = `inset(0 ${100 - p}% 0 0)`;
    $('agulha').style.left = `${p}%`;
    quadroAnim = requestAnimationFrame(passo);
  })();
}

async function abrir(ler, nome) {
  const vez = ++carga;
  parar(); estado('Opening the song…');
  try {
    const buf = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await ler());
    if (vez !== carga) return;
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels;
    }
    if (buf.duration < MINIMO) { estado('This audio is shorter than 1 second. Pick a longer one.'); return; }
    Object.assign(e, { buffer: buf, mono, dur: buf.duration, nome });
    const picos = e.picos = new Float32Array(1200);
    for (let i = 0; i < mono.length; i++) { const k = i * 1200 / mono.length | 0, v = Math.abs(mono[i]); if (v > picos[k]) picos[k] = v; }
    const longa = e.dur > 40;
    e.ini = longa ? e.dur * .3 : 0; e.fim = longa ? e.ini + 20 : e.dur;
    $('musica').textContent = `${nome}, ${fmt(e.dur)}`;
    mostrarTrecho(); retratar();
  } catch {
    if (vez === carga) estado(`Could not open “${nome}”. Try MP3, WAV, M4A or FLAC.`);
  }
}
const abrirArquivo = (f) => f && abrir(() => f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ''));
const abrirExemplo = (id) => abrir(async () => {
  const r = await fetch(`examples/${id}.mp3`);
  if (!r.ok) throw new Error('exemplo');
  return r.arrayBuffer();
}, id === 'accordion' ? 'Arrocha accordion' : 'Arrocha band');

// ---------- passage ----------
function desenharOnda() {
  const c = $('ondaDesenho'), d = devicePixelRatio || 1, L = c.width = c.clientWidth * d, A = c.height = c.clientHeight * d;
  if (!e.picos || !L) return;
  const g = c.getContext('2d'), n = Math.floor(L / (3 * d));
  g.fillStyle = PALETAS[e.paleta].tinta; g.globalAlpha = .6;
  for (let i = 0; i < n; i++) {
    let v = 0;
    const a = Math.floor(i / n * 1200), b = Math.max(a + 1, Math.floor((i + 1) / n * 1200));
    for (let k = a; k < b; k++) v = Math.max(v, e.picos[k]);
    const h = Math.max(d, v * A * .9);
    g.fillRect(i * 3 * d, (A - h) / 2, 2 * d, h);
  }
}
function mostrarTrecho() {
  $('selecao').style.left = `${e.ini / e.dur * 100}%`;
  $('selecao').style.width = `${(e.fim - e.ini) / e.dur * 100}%`;
  $('tIni').value = fmt(e.ini); $('tFim').value = fmt(e.fim);
  for (const [id, v, a, b] of [['pegaIni', e.ini, 0, e.fim - MINIMO], ['pegaFim', e.fim, e.ini + MINIMO, e.dur]]) {
    const p = $(id);
    p.setAttribute('aria-valuemin', a.toFixed(1)); p.setAttribute('aria-valuemax', b.toFixed(1));
    p.setAttribute('aria-valuenow', v.toFixed(1)); p.setAttribute('aria-valuetext', fmt(v));
  }
  desenharOnda();
}
function mudarTrecho(ini, fim) {
  parar();
  e.ini = ini; e.fim = fim;
  mostrarTrecho(); agendar();
}
const mudarIni = (v) => mudarTrecho(limitar(v, 0, e.fim - MINIMO), e.fim);
const mudarFim = (v) => mudarTrecho(e.ini, limitar(v, e.ini + MINIMO, e.dur));
const mover = (v) => { const d = e.fim - e.ini, i = limitar(v, 0, e.dur - d); mudarTrecho(i, i + d); };

$('onda').addEventListener('pointerdown', (ev) => {
  if (!e.mono || ev.button) return;
  const r = $('onda').getBoundingClientRect(), t = (x) => (x - r.left) / r.width * e.dur;
  const alvo = ev.target.id, dur = e.fim - e.ini;
  if (alvo !== 'pegaIni' && alvo !== 'pegaFim' && alvo !== 'selecao') mover(t(ev.clientX) - dur / 2);
  const folga = t(ev.clientX) - (alvo === 'pegaFim' ? e.fim : e.ini);
  $('onda').setPointerCapture(ev.pointerId);
  const anda = (m) => { const v = t(m.clientX) - folga; alvo === 'pegaIni' ? mudarIni(v) : alvo === 'pegaFim' ? mudarFim(v) : mover(v); };
  const solta = () => { $('onda').removeEventListener('pointermove', anda); };
  $('onda').addEventListener('pointermove', anda);
  $('onda').addEventListener('pointerup', solta, { once: true });
  $('onda').addEventListener('pointercancel', solta, { once: true });
});
for (const [id, campo, muda] of [['pegaIni', 'ini', mudarIni], ['pegaFim', 'fim', mudarFim]]) {
  $(id).addEventListener('keydown', (ev) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
    if (!d || !e.mono) return;
    ev.preventDefault(); muda(e[campo] + d * (ev.shiftKey ? 5 : .5));
  });
}
// typing a time past the other end moves the whole passage, same length
const digitarIni = (v) => v > e.fim - MINIMO ? mover(v) : mudarIni(v);
const digitarFim = (v) => v < e.ini + MINIMO ? mover(v - (e.fim - e.ini)) : mudarFim(v);
for (const [id, muda] of [['tIni', digitarIni], ['tFim', digitarFim]]) {
  $(id).addEventListener('change', () => { if (!e.mono) return; const v = lerTempo($(id).value); isNaN(v) ? mostrarTrecho() : muda(v); });
}

// ---------- controls ----------
function opcoes(caixa, nome, itens, conteudo, aoMudar) {
  for (const [id, o] of Object.entries(itens)) {
    const l = document.createElement('label');
    l.innerHTML = `<input type="radio" name="${nome}" value="${id}">${conteudo(o)}`;
    l.firstChild.checked = e[nome] === id;
    l.firstChild.addEventListener('change', () => { e[nome] = id; aoMudar(); });
    $(caixa).append(l);
  }
}
function vestir() {
  const p = PALETAS[e.paleta], s = document.documentElement.style;
  s.setProperty('--fundo', p.cores[0]); s.setProperty('--tinta', p.tinta); s.setProperty('--cor', p.cor);
  s.colorScheme = e.paleta === 'paper' ? 'light' : 'dark';
  desenharOnda();
  if (e.mapa) pintar($('arte'), e.mapa);
}
function enquadrar() {
  const f = FORMATOS[e.formato], palco = $('palco');
  // on phones the stage follows the height of the picture
  palco.style.height = matchMedia('(max-width: 820px)').matches ? `${Math.min(innerHeight * .62, palco.clientWidth * f.A / f.L)}px` : '';
  const r = palco.getBoundingClientRect(), k = Math.min(r.width / f.L, r.height / f.A);
  $('quadro').style.width = `${f.L * k}px`; $('quadro').style.height = `${f.A * k}px`;
}
function rotulos() {
  $('vDetalhe').textContent = `${$('detalhe').value} dB`; $('vGrave').textContent = hz(freqGrave()); $('vAgudo').textContent = hz(freqAgudo());
}
opcoes('paletas', 'paleta', PALETAS, (p) => `<i style="background:linear-gradient(90deg,${p.cores})"></i><span>${p.nome}</span>`, vestir);
opcoes('formatos', 'formato', FORMATOS, (f) => `<span><b style="width:${f.L / 130}px;height:${f.A / 130}px"></b>${f.nome}</span>`, () => { parar(); enquadrar(); retratar(); });
$('detalhe').addEventListener('input', () => { rotulos(); if (e.mapa) pintar($('arte'), e.mapa); });
for (const id of ['grave', 'agudo']) $(id).addEventListener('input', () => { rotulos(); agendar(); });
$('tocar').addEventListener('click', tocar);
$('baixar').addEventListener('click', baixar);
$('arquivo').addEventListener('change', (ev) => { abrirArquivo(ev.target.files[0]); ev.target.value = ''; });
document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => abrirExemplo(b.dataset.ex)));

let dentro = 0;
addEventListener('dragenter', (ev) => { if (ev.dataTransfer?.types.includes('Files')) { dentro++; $('soltar').hidden = false; } });
addEventListener('dragleave', () => { dentro = Math.max(0, dentro - 1); if (!dentro) $('soltar').hidden = true; });
addEventListener('dragover', (ev) => ev.preventDefault());
addEventListener('drop', (ev) => { ev.preventDefault(); dentro = 0; $('soltar').hidden = true; abrirArquivo(ev.dataTransfer.files[0]); });
new ResizeObserver(() => { enquadrar(); desenharOnda(); }).observe($('palco'));

rotulos(); vestir(); enquadrar();
abrirExemplo('accordion');
