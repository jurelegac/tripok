// Spreminjanje višine v studijski kakovosti. Zvok se preračuna enkrat vnaprej, zato med igranjem ne obremenjuje telefona.
// 1) resample: natančno branje vzorcev (sinc) z nizkoprepustnim filtrom – visoki toni ne zapiskajo in ne zašumijo,
// 2) stretch: vrne prvotno dolžino, višina ostane.
// Datoteka je hkrati modul (app.js) in delavec v ozadju (new Worker), da dolg posnetek ne ustavi slike.
const ZEROS = 12, STEPS = 512;           // širina filtra (prehodov skozi ničlo na stran) in gostota tabele
const PEAK = 0.891;                      // vrh nikoli nad -1 dBFS
const SINC = (() => {
  const bessel = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; };
  const t = new Float32Array(ZEROS * STEPS + 2), beta = 8;
  for (let i = 0; i <= ZEROS * STEPS; i++) {
    const x = i / STEPS, px = Math.PI * x;
    t[i] = (x ? Math.sin(px) / px : 1) * bessel(beta * Math.sqrt(Math.max(0, 1 - (x / ZEROS) ** 2))) / bessel(beta);
  }
  return t;
})();

// k > 1: višje in krajše, k < 1: nižje in daljše.
export function resample(x, k) {
  const out = new Float32Array(Math.max(1, Math.floor(x.length / k)));
  const cut = Math.min(1, 0.92 / k), half = ZEROS / cut, scale = cut * STEPS;
  for (let i = 0; i < out.length; i++) {
    const p = i * k;
    const from = Math.max(0, Math.ceil(p - half)), to = Math.min(x.length - 1, Math.floor(p + half));
    let sum = 0;
    for (let j = from; j <= to; j++) {
      const a = Math.abs(p - j) * scale, n = a | 0;
      sum += x[j] * (SINC[n] + (SINC[n + 1] - SINC[n]) * (a - n));
    }
    out[i] = sum * cut;
  }
  return out;
}

// Raztegne zvok na želeno dolžino, višina ostane (WSOLA): kosi po 30–80 ms se prekrivajo, vsak naslednji se
// začne tam, kjer se val najbolje ujema s prejšnjim – zato ton ne utripa.
export function stretch(x, len, sr) {
  const hop = Math.round(sr * 0.04 * Math.min(1, Math.max(0.35, x.length / len))), size = hop * 2, reach = Math.round(sr * 0.012);
  const out = new Float32Array(len);
  const at = (i) => x[i] || 0;
  let from = 0;
  for (let o = 0; o < len; o += hop) {
    if (o) {
      const want = from + hop, near = Math.round((o * x.length) / len);
      const score = (c) => {
        let sum = 0, power = 1e-9;
        for (let i = 0; i < hop; i += 8) { const v = at(c + i); sum += at(want + i) * v; power += v * v; }
        return sum / Math.sqrt(power);
      };
      const search = (lo, hi, step) => {
        let best = lo, top = -Infinity;
        for (let c = lo; c <= hi; c += step) { const v = score(c); if (v > top) { top = v; best = c; } }
        return best;
      };
      const rough = search(near - reach, near + reach, 6);
      from = search(rough - 5, rough + 5, 1);
    }
    for (let i = 0; i < size && o + i < len; i++) {
      const w = o === 0 && i < hop ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
      out[o + i] += at(from + i) * w;
    }
  }
  // enaka glasnost kot prej, vrh nikoli nad PEAK
  const power = (a) => a.reduce((sum, v) => sum + v * v, 0) / a.length;
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
  const gain = Math.min(Math.sqrt(power(x) / (power(out) + 1e-12)), PEAK / peak);
  return out.map((v) => v * gain);
}

// Višina v poltonih. keep = dolžina ostane; brez keep (bobni) je višji zvok krajši.
export function shiftPitch(x, sr, semitones, keep) {
  if (!semitones) return x;
  const y = resample(x, Math.pow(2, semitones / 12));
  return keep ? stretch(y, x.length, sr) : y;
}

// Zvok v polni, polovični, četrtinski … gostoti vzorcev: visoka zrna berejo redkejšo različico, zato ne zapiskajo.
export function grainLevels(x) {
  const levels = [x];
  while (levels.length < 5) levels.push(resample(levels[levels.length - 1], 2));
  return levels;
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { id, x, sr, semitones, keep, levels } }) => {
    if (levels) {
      const data = grainLevels(x);
      self.postMessage({ id, data }, data.map((a) => a.buffer));
      return;
    }
    const data = shiftPitch(x, sr, semitones, keep);
    self.postMessage({ id, data }, [data.buffer]);
  };
}
