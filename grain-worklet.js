// Zrna (granularna sinteza): zvok se razbije na drobne koščke, ki se prekrivajo.
// Vsako zrno se začne točno na svoj vzorec (kot gen~ v Maxu), zato ritem in gost oblak ostaneta čista.
// Oblak nastane ob udarcu lika ("hit") ali pod prstom ("finger"). Mesto v zvoku (at) je od 0 do 1.
const GRAIN = {
  size: [0.01, 0.2],          // sekunde
  density: [2, 120],          // zrn na sekundo
  sprayMax: 1,                // največ ± sekund od izbranega mesta (in največ pol zvoka)
  edge: 0.0015,               // hiter začetek prvega zrna ob udarcu, da ritem ostane oster
  freeze: 0.006,              // ± toliko se zrna na mirujočem mestu razmaknejo, da zamrznjen zvok ne brenči
  smooth: 0.03,               // sekunde: gumbi in prst se premikajo zvezno
};
// Naključne višine (scatter) so ubrane: oktave, kvinta in kvarta.
const CHORD = [0, 12, 7, -12, -5, 19];
const MAX_CLOUDS = 6;
const MAX_SOUNDS = 4;               // ob zamenjavi zvoka nekaj časa zvenita stari in novi
const lerpExp = ([a, b], v) => a * Math.pow(b / a, v);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

class Grains extends AudioWorkletProcessor {
  constructor({ processorOptions: o = {} } = {}) {
    super();
    this.max = o.maxGrains || 32;        // največ hkratnih zrn (kot "Limit" pri Arturii)
    // ključ → { levels, sr, dur }; levels = zvok v polni in vsakokrat polovični gostoti vzorcev
    this.sounds = new Map();
    this.knobs = { size: 0.7, density: 0.6, spray: 0.1, scatter: 0 };
    this.grains = Array.from({ length: this.max }, () => ({ on: false }));
    this.clouds = [];
    this.finger = null;
    this.port.onmessage = ({ data: m }) => this.on(m);
  }

  on(m) {
    if (m.type === "load") {             // zrna, ki že zvenijo, dokončajo s starim zvokom
      this.sounds.set(m.key, { levels: m.levels, sr: m.sr, dur: m.levels[0].length / m.sr });
      if (this.sounds.size > MAX_SOUNDS) this.sounds.delete(this.sounds.keys().next().value);
    }
    if (m.type === "knobs") Object.assign(this.knobs, m.knobs);
    const snd = this.sounds.get(m.key);
    if (m.type === "hit" && snd) {
      if (this.clouds.length >= MAX_CLOUDS) this.clouds.shift();
      this.clouds.push({ ...m, snd, pos: Math.min(m.at * snd.dur, Math.max(0, snd.dur - 0.05)), next: m.time, first: true });
    }
    if (m.type === "finger" && snd) {    // { at, pitch: poltoni }
      const pos = m.at * snd.dur;
      if (this.finger && !this.finger.end) Object.assign(this.finger, { snd, toPos: pos, toPitch: m.pitch });
      else this.finger = { snd, pos, toPos: pos, pitch: m.pitch, toPitch: m.pitch, gain: 0, next: currentTime, end: false };
    }
    if (m.type === "release" && this.finger) this.finger.end = true;
    if (m.type === "stop") { this.clouds = []; if (this.finger) this.finger.end = true; }
  }

  // Ovojnica ADSR oblaka, prebrana ob začetku zrna.
  envelope(c, t) {
    const { a = 0.001, d = 0.1, s = 1, r = 0.05, dur } = c;
    const at = (x) => (x < a ? x / a : s + (1 - s) * Math.exp((-4 * (x - a)) / d));
    return t < dur ? at(t) : at(dur) * Math.exp((-5 * (t - dur)) / r);
  }

  spawn(c, time, gain, pos, pitch, moving) {
    const k = this.knobs, { levels, sr, dur } = c.snd;
    const g = this.grains.find((x) => !x.on);
    if (!g) return;
    const size = Math.min(lerpExp(GRAIN.size, k.size), Math.max(GRAIN.size[0], dur));
    const rnd = () => Math.random() * 2 - 1;
    const spray = k.spray * k.spray * Math.min(GRAIN.sprayMax, dur / 2);
    let st = pitch;
    if (Math.random() < k.scatter) st += CHORD[Math.floor(Math.random() * (1 + k.scatter * (CHORD.length - 1)) + 0.5)] || 0;
    const speed = Math.pow(2, clamp(st, -48, 48) / 12);
    // višje branje uporabi redkejši, že filtriran zvok: brez piskanja (aliasing)
    const level = clamp(speed <= 1.25 ? 0 : Math.ceil(Math.log2(speed / 1.25)), 0, levels.length - 1);
    const read = size * speed;
    let from = pos + rnd() * (spray + (moving ? 0 : GRAIN.freeze));
    from = clamp(from, 0, Math.max(0, dur - read));
    // prekrivanje: usklajena zrna se seštevajo po amplitudi, naključna po moči
    const overlap = this.rate(size) * size;
    const same = moving && Math.abs(st) < 0.1 ? Math.exp(-spray / 0.004) : 0;
    const level0 = Math.min(1, same / Math.max(1e-6, overlap * 0.5) + (1 - same) / Math.sqrt(Math.max(1e-6, overlap * 0.375)));
    const pan = rnd() * k.scatter * 0.9, angle = ((pan + 1) * Math.PI) / 4;
    const n = Math.max(8, Math.round(size * sampleRate));
    Object.assign(g, {
      on: true, wait: Math.max(0, Math.round((time - currentTime) * sampleRate)), i: 0, n,
      data: levels[level], p: (from * sr) / 2 ** level, step: (speed * sr) / sampleRate / 2 ** level,
      l: gain * level0 * Math.cos(angle) * Math.SQRT2, r: gain * level0 * Math.sin(angle) * Math.SQRT2,
      sharp: c.first ? Math.round(GRAIN.edge * sampleRate) : 0,
      // Hannovo okno teče kot rekurzija kosinusa: brez Math.cos na vsak vzorec
      c0: 1, c1: Math.cos((2 * Math.PI) / n), k: 2 * Math.cos((2 * Math.PI) / n),
    });
    c.first = false;
  }

  // Zrn na sekundo; skupaj z dolžino nikoli ne preseže meje hkratnih zrn.
  rate(size) {
    return Math.min(lerpExp(GRAIN.density, this.knobs.density), (this.max * 0.8) / Math.max(1, this.active || 1) / size);
  }

  gap(moving) {
    const k = this.knobs, size = lerpExp(GRAIN.size, k.size);
    const jitter = moving && k.spray < 0.05 ? 0 : 0.35 + 0.6 * k.spray;
    return (1 / this.rate(size)) * (1 + (Math.random() * 2 - 1) * jitter);
  }

  process(_, [out]) {
    const L = out[0], R = out[1] || out[0], N = L.length, end = currentTime + N / sampleRate;
    this.active = this.clouds.reduce((n, c) => n + (c.time < end ? 1 : 0), this.finger ? 1 : 0);
    for (const c of this.clouds) {
      while (c.next < end) {
        const t = c.next - c.time;
        if (t > c.dur + (c.r ?? 0.05)) { c.over = true; break; }
        // oblak se od izbranega mesta premika naprej z naravno hitrostjo; na koncu zvoka se ustavi
        const pos = c.pos + t;
        if (pos >= c.snd.dur) { c.over = true; break; }
        // ovojnica se bere na sredini zrna, da je tudi prvo zrno takoj slišno
        const mid = Math.min(t + lerpExp(GRAIN.size, this.knobs.size) / 2, Math.max(t, c.dur * 0.5));
        this.spawn(c, c.next, this.envelope(c, mid) * (c.gain ?? 1), pos, c.pitch || 0, true);
        c.next += this.gap(true);
      }
    }
    this.clouds = this.clouds.filter((c) => !c.over);
    const f = this.finger;
    if (f) {
      const k = Math.min(1, N / sampleRate / GRAIN.smooth);
      f.pos += (f.toPos - f.pos) * k;
      f.pitch += (f.toPitch - f.pitch) * k;
      f.gain += ((f.end ? 0 : 1) - f.gain) * k;
      f.next = Math.max(f.next, currentTime);
      while (f.next < end) { this.spawn(f, f.next, f.gain, f.pos, f.pitch, false); f.next += this.gap(false); }
      if (f.end && f.gain < 0.003) this.finger = null;
    }
    for (const g of this.grains) {
      if (!g.on) continue;
      if (g.wait >= N) { g.wait -= N; continue; }
      const d = g.data;
      for (let i = g.wait; i < N; i++) {
        let w = 0.5 - 0.5 * g.c0;
        const c2 = g.k * g.c1 - g.c0; g.c0 = g.c1; g.c1 = c2;
        if (g.sharp && g.i < g.n / 2) w = Math.min(1, g.i / g.sharp);
        const j = Math.floor(g.p), f = g.p - j;
        const a = d[j - 1] || 0, b = d[j] || 0, c = d[j + 1] || 0, e = d[j + 2] || 0;
        const h1 = 0.5 * (c - a), h2 = a - 2.5 * b + 2 * c - 0.5 * e, h3 = 0.5 * (e - a) + 1.5 * (b - c);
        const v = (((h3 * f + h2) * f + h1) * f + b) * w;
        L[i] += v * g.l;
        if (R !== L) R[i] += v * g.r;
        g.p += g.step;
        if (++g.i >= g.n) { g.on = false; break; }
      }
      g.wait = 0;
    }
    return true;
  }
}

registerProcessor("grains", Grains);
