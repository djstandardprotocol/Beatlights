// Same spectrum the browser simulator gets from Web Audio: Blackman window, FFT, magnitude divided by size.
'use strict';
const FFT_SIZE = 2048;

function createAnalyser(size = FFT_SIZE) {
  const window = new Float64Array(size), cos = new Float64Array(size / 2), sin = new Float64Array(size / 2);
  const re = new Float64Array(size), im = new Float64Array(size), mags = new Float32Array(size / 2);
  const order = new Uint32Array(size);
  const bits = Math.log2(size);
  for (let i = 0; i < size; i++) {
    window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / size) + 0.08 * Math.cos(4 * Math.PI * i / size);
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    order[i] = r;
  }
  for (let i = 0; i < size / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / size); sin[i] = -Math.sin(2 * Math.PI * i / size); }

  return function analyse(samples) {
    for (let i = 0; i < size; i++) { re[order[i]] = samples[i] * window[i]; im[order[i]] = 0; }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = start + k, b = a + half, c = cos[k * step], s = sin[k * step];
          const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let i = 0; i < size / 2; i++) mags[i] = Math.hypot(re[i], im[i]) / size;
    return mags;
  };
}

module.exports = { createAnalyser, FFT_SIZE };
