# SOUND PROOF

Drop in a song, pick a passage and a palette, and download the poster of its sound as a PNG.

![A few seconds of accordion as a blue and orange poster](docs/poster.png)

**Open it:** https://saulofilho.github.io/SOUND-PROOF/

The picture is a spectrogram: time runs left to right, low notes sit at the bottom, high ones at the top, and brighter means louder. A *proof* is also a test print.

- 8 palettes; the whole page changes colour with them
- 4 formats: 3840 × 2160, 2160 × 3840, 3000 × 3000 and 2560 × 3840
- Press Play and the picture is revealed along with the sound
- Everything runs in the browser: your music is never uploaded
- No dependencies, no build

## Tips

Start with 10 to 20 seconds that have a voice or a melody. Notes draw steps, drums draw vertical stripes. If the picture gets crowded, lower **Detail**.

## Install it

SOUND PROOF is an app: install it from the browser menu ("Install", or "Add to Home Screen" on a phone) and it opens in its own window, also without internet. `sw.js` lists the files it keeps; it is generated, and needs a rebuild when a file is added, renamed or removed.

## Run it locally

```bash
python3 -m http.server 9523
```

Then open http://localhost:9523. It needs a server: opened as a plain file, the page cannot load its engine or the examples.

## Files

- `engine.js`: the FFT worker. Long windows for low notes, short ones for high notes.
- `app.js`: sound, passage, palettes and export.
- `examples/`: two synthesized arrocha loops made for this project, no third-party samples.
