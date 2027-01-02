// Indonesian pronunciation and constrained acoustic alignment for local TTS.
// The synthesizer returns PCM without phone timestamps. Estimate boundaries
// from energy, zero crossings, phonetic order and duration priors.
(() => {
  'use strict';
  const shapes = {
    // aperture, rounding, stretch, teeth, tongue
    a: [0.98, 0, 0.35, 0.33, 0.25],
    i: [0.29, 0, 1, 0.95, 0],
    u: [0.37, 1, 0, 0, 0],
    e: [0.49, 0.02, 0.76, 0.71, 0.1],
    o: [0.72, 0.89, 0, 0.12, 0.08],
    ə: [0.42, 0.18, 0.15, 0.22, 0],
    closed: [0, 0, 0, 0, 0],
    labial: [0.09, 0.04, 0.24, 1, 0],
    dental: [0.22, 0, 0.36, 0.68, 0.91],
    hiss: [0.16, 0.05, 0.55, 1, 0],
    soft: [0.28, 0.08, 0.22, 0.38, 0.18],
    glide: [0.24, 0.87, 0, 0.02, 0],
    affricate: [0.3, 0.47, 0.17, 0.72, 0.05],
  };
  function phones(text) {
    const digits = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];
    const words =
      String(text)
        .replace(/[0-9]/g, (d) => ' ' + digits[Number(d)] + ' ')
        .toLowerCase()
        .replace(/é|è/g, 'ê')
        .match(/[a-zê]+|[,.:;!?]+/g) || [];
    const result = [];
    for (const word of words) {
      if (!/[a-zê]/.test(word)) {
        if (result.length) result.push('_');
        continue;
      }
      const tokens = word.match(/ng|ny|kh|sy|[a-zê]/g);
      for (let k = 0; k < tokens.length; k++) {
        const p = tokens[k];
        if (
          p === 'e' &&
          ((k === 1 && /^(me|pe|be|se|te|ke|de)/.test(word) && word.length > 3) || word === 'dengar')
        )
          result.push('ə');
        else result.push(p === 'ê' ? 'e' : p);
      }
    }
    while (result.at(-1) === '_') result.pop();
    return result;
  }
  function shape(p) {
    if (Object.hasOwn(shapes, p)) return shapes[p];
    if (['b', 'p', 'm', '_'].includes(p)) return shapes.closed;
    if (['v', 'f'].includes(p)) return shapes.labial;
    if (['d', 't', 'r', 'n', 'l', 'ny'].includes(p)) return shapes.dental;
    if (['s', 'z', 'x'].includes(p)) return shapes.hiss;
    if (['sy', 'c', 'j'].includes(p)) return shapes.affricate;
    return p === 'w' ? shapes.glide : p === 'y' ? shapes.i : shapes.soft;
  }
  function align(text, buffer) {
    const seq = phones(text);
    if (!seq.length || seq.length > 600 || buffer.duration > 60) return null;
    const pcm = buffer.getChannelData(0),
      hop = Math.round(buffer.sampleRate * 0.01),
      step = hop / buffer.sampleRate;
    const rms = [],
      noise = [];
    let peak = 0;
    for (let i = 0; i < pcm.length; i += hop) {
      let sq = 0,
        cross = 0;
      const n = Math.min(hop, pcm.length - i);
      for (let j = i; j < i + n; j++) {
        sq += pcm[j] * pcm[j];
        if (j > i && pcm[j] * pcm[j - 1] < 0) cross++;
      }
      rms.push(Math.sqrt(sq / n));
      peak = Math.max(peak, rms.at(-1));
      noise.push(Math.min(1, cross / step / 5200));
    }
    if (peak < 0.0001) return null;
    const energy = rms.map((v) => Math.min(1, v / (peak * 0.45)));
    const first = energy.findIndex((v) => v > 0.045),
      end = energy.findLastIndex((v) => v > 0.045) + 1;
    const n = end - first;
    if (n < seq.length) return null;
    const weights = seq.map((p) =>
      p === '_' ? 2.3 : /^[aeiouə]$/.test(p) ? 1.45 : /^[ptkb]$/.test(p) ? 0.72 : 1,
    );
    const scale = n / weights.reduce((a, b) => a + b, 0);
    // Viterbi alignment on a bounded band around cumulative expected duration.
    let prev = new Float64Array(n + 1).fill(Infinity);
    prev[0] = 0;
    const paths = [],
      band = Math.max(24, Math.min(90, Math.ceil(n * 0.24)));
    let cursor = 0;
    for (let k = 0; k < seq.length; k++) {
      const phone = seq[k],
        ideal = weights[k] * scale;
      cursor += ideal;
      const cost = new Float64Array(n + 1).fill(Infinity),
        path = new Uint16Array(n + 1);
      const vowel = /^[aeiouə]$/.test(phone),
        fricative = ['s', 'f', 'sy', 'z', 'h', 'kh'].includes(phone);
      const desired =
        phone === '_' ? 0 : vowel ? 0.76 : fricative ? 0.22 : /^[ptkb]$/.test(phone) ? 0.12 : 0.41;
      const cap = Math.ceil(ideal * 2.7) + 4;
      for (
        let j = Math.max(k + 1, Math.floor(cursor - band));
        j <= Math.min(n, Math.ceil(cursor + band));
        j++
      ) {
        let error = 0;
        for (let len = 1; len <= Math.min(j, cap); len++) {
          const i = first + j - len;
          error +=
            (energy[i] - desired) ** 2 + (fricative ? (noise[i] - 0.64) ** 2 * 0.6 : noise[i] ** 2 * 0.26);
          const score = prev[j - len] + error + 0.92 * ((len - ideal) / Math.max(1, ideal)) ** 2;
          if (score < cost[j]) {
            cost[j] = score;
            path[j] = len;
          }
        }
      }
      paths.push(path);
      prev = cost;
    }
    if (!Number.isFinite(prev[n])) return null;
    const frames = new Array(n);
    for (let k = seq.length - 1, j = n; k >= 0; k--) {
      const len = paths[k][j];
      frames.fill(k, j - len, j);
      j -= len;
    }
    return {
      seq,
      sample(seconds) {
        const i = Math.floor(seconds / step) - first;
        if (i < 0 || i >= n) return shapes.closed;
        const p = seq[frames[i]];
        if (energy[first + i] < 0.028 || ['m', 'b', 'p', '_'].includes(p)) return shapes.closed;
        const a = shape(p),
          next = shape(seq[frames[Math.min(n - 1, i + 3)]]);
        return a.map((v, k) => (0.78 * v + 0.22 * next[k]) * (k === 0 ? 0.64 + 0.36 * energy[first + i] : 1));
      },
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { align, phones, shape };
  else window.DamarPhonemes = { align };
})();
