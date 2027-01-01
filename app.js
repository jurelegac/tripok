// TRIPOK – ritmični vzorčevalnik za otroke.
//
// Zgradba je kot v Abletonu: vsak posneti zvok je svoj kanal
//   glasovi (vzorec + ADSR) → filter → pošast → robot → vesolje → odmev → feedback → glasnost → master
// in vsak kanal ima še "send" v skupen return kanal z dvorano (reverb).
// Na koncu je master z limiterjem, zato skupni zvok nikoli ne popači.
// Vse nastavitve veljajo samo za izbran zvok; ostala dva se ne spremenita.
//
// Knjižnice: Tone.js (zvok), webaudio-controls (gumbi, drsniki), wavesurfer.js (slika posnetka).
// MIDI: Web MIDI API brskalnika.

import WaveSurfer from "https://unpkg.com/wavesurfer.js@7.12.12/dist/wavesurfer.esm.js";
import { shiftPitch, grainLevels } from "./pitch.js?v=1";

const Tone = window.Tone;

// ================= Nastavitve =================
// Velikost okvirja v Figmi: telefon (pokončno) in iPad (ležeče, vse na eni strani).
const LAYOUTS = {
  phone: { w: 320, h: 813, cut: { waveX: 19, waveW: 283, waveH: 67, tipMin: 46, tipMax: 277 } },
  ipad: { w: 1180, h: 820, cut: { waveX: 855, waveW: 219, waveH: 35, tipMin: 882, tipMax: 1048 } },
};
const IPAD_MIN_SIDE = 600;              // ležeč zaslon, krajša stranica vsaj toliko = iPad postavitev
const DESIGN = { w: 320, h: 813 };
const MAX_REC_SEC = 15;                 // najdaljši posnetek
const STEPS = 8;                        // krogci v vrstici = ena stran (1–8 ali 9–16)
const BPM = { min: 30, max: 240, def: 30 };
const DEFAULT_DIV = 4;                  // 1/4
const OCTAVES = 3;                      // C1 … C7, začne pri C4
const MAX_VOICES = 8;                   // največ hkratnih glasov na kanal
const MIDI_ROOT = 60;                   // tipka C4 = originalna višina posnetka
const FADER_UNITY = 0.8;                // položaj drsnika za 0 dB (nad tem do +4 dB, kot v Abletonu)
const GRID = { left: 14, colGap: 38, dotTops: [298, 358, 418], volTops: [275, 331, 392] };
const NAMES = ["circle", "triangle", "square"];

// Zamenjava zvoka z rdečim gumbom
const QUANTIZE = "step";                // "step" = nov zvok nastopi na naslednji korak, "row" = na začetku vrstice
const UNDO_PRESS_MS = 600;              // dolg pritisk na lik = vrni prejšnji zvok
const DOUBLE_TAP_MS = 400;              // dva hitra dotika na lik v tem času = odpri okno zvoka

// Mehak prehod med starim in novim zvokom (kot med dvema gramofonoma). Bobni se zamenjajo takoj.
const FADE_STEPS = 4;                    // koliko korakov traja prehod (0 = takojšnja zamenjava)
const FADE_MAX_SEC = 8;                  // pri počasnem tempu manj korakov, da prehod ne traja predolgo

// Gumb R (naključje): vsakih nekaj taktov (4/4) sam prižge ali ugasne nekaj krogcev v vrstici.
const RANDOM = {
  bars: [2, 4],                          // razmik med spremembami v taktih (naključno od – do)
  changes: [1, 3],                       // koliko krogcev se spremeni naenkrat
  on: [2, 7],                            // koliko krogcev ostane prižganih, da vrstica ne utihne in ne igra vseh 8 (za vsako stran posebej)
};

// Gumb surprise: trije liki dobijo bobne, udarec in ton (v naključnem vrstnem redu), vsak svoj ritem v osminkah (hi-hat včasih v šestnajstinkah).
// Vrstica ritma: utež za vsakega od osmih korakov (1 = vedno med prvimi) in koliko krogcev se prižge (od – do).
const SURPRISE = {
  bpm: [80, 120],
  div: 8,
  fast: 0.3,                             // kako pogosto igra hi-hat 1/16
  quirky: 0.2,                           // kako pogosto se vmes oglasi smešen zvok
  roles: [["kick"], ["snare", "hihat"], ["bass", "synth", "melody"]],
  rhythm: {
    kick:   { w: [1, .05, .1, .2, .9, .05, .25, .1], on: [2, 4] },
    snare:  { w: [0, .05, 1, .1, .05, .1, 1, .2],    on: [2, 3] },
    hihat:  { w: [.9, .6, .9, .6, .9, .6, .9, .6],   on: [5, 8] },
    bass:   { w: [1, .2, .3, .5, .4, .2, .5, .2],    on: [3, 5] },
    synth:  { w: [.6, .2, .3, .5, .3, .2, .5, .2],   on: [2, 4] },
    melody: { w: [.8, .4, .6, .5, .6, .4, .6, .4],   on: [4, 6] },
    quirky: { w: [.6, 0, .2, 0, .6, 0, .3, 0],       on: [1, 2] },
    own:    { w: [.9, .1, .4, .2, .7, .1, .4, .2],   on: [2, 4] },   // otrokov posnetek ali datoteka
  },
};

// Šest osnovnih in šest smešnih zvokov v oknu (vrstni red kot v Figmi). Datoteko zamenjaš v mapi samples/.
// drum: pri spremembi višine se spremeni tudi dolžina (udarec ostane oster).
// notes: vsak od osmih korakov ima svoj ton (poltoni od osnovnega); na strani 9–16 se toni ponovijo.
const SAMPLES = {
  kick:   { url: "samples/kick.wav",  drum: true },
  snare:  { url: "samples/snare.wav", drum: true },
  hihat:  { url: "samples/hihat.wav", drum: true },
  bass:   { url: "samples/bass.wav" },
  synth:  { url: "samples/synth.wav" },
  melody: { url: "samples/melody.wav", notes: [0, 7, 4, 9, 7, 2, 4, 0] },
  // smešni zvoki (Figma "Quirky samples")
  horn:    { url: "samples/horn.wav" },
  rain:    { url: "samples/rain.wav" },
  laugh:   { url: "samples/laugh.wav" },
  fart:    { url: "samples/fart.wav" },
  thunder: { url: "samples/thunder.wav" },
  phone:   { url: "samples/phone.wav" },
};
// Osnovnih šest ima v okencu po šest različic: 1 = zvok zgoraj, 2–6 = samples/<ime>-<številka>.wav.
const VARIANTS = 6;
const variantUrl = (name, n) => (n === 1 ? SAMPLES[name].url : `samples/${name}-${n}.wav`);
// Lastne datoteke (lupe): najdaljši uporabljeni del in največja velikost datoteke.
const MAX_FILE_SEC = 30;
const MAX_FILE_MB = 30;

// Mikrofon
const MIC_STAYS_OPEN = false;           // true = mikrofon ostane odprt po prvem snemanju (iPhone ne preklaplja
                                        // načina, a predvaja lahko tišje) – najprej preizkusi na telefonu
const PRE_ROLL_SEC = 0.2;               // pri odprtem mikrofonu ohrani še toliko zvoka pred dotikom

// Obdelava posnetka
const REC = {
  highpassHz: 80,                       // odreže brnenje, udarce ob telefon in veter
  gateDb: -36,                          // šum pod to mejo (glede na najglasnejši del) utihne
  loudness: 0.3,                        // ciljna glasnost po občutku (RMS v 50 ms), enaka za vse posnetke
  peak: 0.891,                          // vrh nikoli nad -1 dBFS
  maxGain: 40,                          // tih posnetek ojača največ 40× (+32 dB)
};

// Zvočni pogon
const PITCH_MODE = "grain";              // "tape" = višji zvok je hitrejši (kot plošča), "grain" = dolžina ostane enaka
const IS_ANDROID = /Android/i.test(navigator.userAgent);
// sekunde: dovolj kratko, da plošča sledi prstu, in dovolj dolgo, da ne prasketa (Android potrebuje večjo rezervo)
const LATENCY = IS_ANDROID ? 0.08 : 0.03;
const HALL_IR = "ir/musikvereinsaal.wav"; // posnetek dvorane (Voxengo, prosto za uporabo, glej ir/LICENSE-voxengo.txt)

// Vrtljivi gumbi izbranega zvoka. ADSR časi so eksponentni (kot v Abletonovem Simplerju).
const KNOBS = {
  attack:   { def: 0,    min: 0.001, max: 2 },
  decay:    { def: 0.5,  min: 0.005, max: 4 },
  sustain:  { def: Math.pow(10, -3 / 20) },   // −3 dB: manj pokanja pri dolgih zvokih (melodija)
  release:  { def: Math.log(1.15 / 0.005) / Math.log(8 / 0.005), min: 0.005, max: 8 },   // 1,15 s
  pitch:    { def: 0 },                // poltoni -12 … +12
  filter:   { def: 0 },                // -1 lowpass … 0 brez … +1 highpass
  feedback: { def: 0 },                // 0 … 1
};
// Zrna: vsak lik ima svoje nastavitve. Meje so enake kot v grain-worklet.js.
const GRAIN_KNOBS = {
  size:    { el: "gSize",    def: 0.7, text: (v) => `size ${Math.round(10 * Math.pow(20, v))} ms` },
  density: { el: "gDensity", def: 0.6, text: (v) => `density ${Math.round(2 * Math.pow(60, v))} grains/s` },
  spray:   { el: "gSpray",   def: 0.1, text: (v) => `spray ±${Math.round(1000 * v * v)} ms` },
  scatter: { el: "gScatter", def: 0,   text: (v) => `scatter ${Math.round(100 * v)} %` },
};
const GRAIN_PITCH = 12;                 // gor / dol po polju: ± poltonov
const MAX_GRAINS = /Android/i.test(navigator.userAgent) ? 16 : 32;   // največ hkratnih zrn na lik
const expTime = (v, k) => k.min * Math.pow(k.max / k.min, v);

// Efekti: koliko "wet" ob vklopu (nazaj ni efekt v verigi, ampak obrnjen posnetek)
const FX_WET = { posast: 1, robot: 1, vesolje: 0.7, odmev: 0.35, dvorana: 0.55 };
const EFFECTS = ["odmev", "dvorana", "robot", "vesolje", "nazaj", "posast"];

// ================= Master in skupna dvorana =================
// Sekvencer načrtuje 200 ms vnaprej (kot medpomnilnik v Abletonu): kratki zastoji telefona
// (odpiranje mikrofona, obdelava posnetka) ne zamaknejo ritma. Dotiki in MIDI igrajo takoj.
Tone.setContext(new Tone.Context({ latencyHint: LATENCY, lookAhead: 0.2 }));
const transport = Tone.getTransport();
// Limiter ujame glasnost, mehki clipper za njim še hitre vrhove, ki jih limiter ne ujame.
// Rezultat nikoli ne preseže 0 dBFS – tudi v izvoženem WAV.
const clipper = new Tone.WaveShaper((x) => {
  const a = Math.abs(x), knee = 0.85;
  return a <= knee ? x : Math.sign(x) * (knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee)));
}, 4096).toDestination();
const limiter = new Tone.Limiter(-1).connect(clipper);
// "gate" ob stopu utiša tudi repke odmevov; masterBus ima rezervo za tri hkratne zvoke
const gate = new Tone.Gain(1).connect(limiter);
const masterBus = new Tone.Gain(0.8).connect(gate);
// Dvorana: konvolucija s posnetkom prave koncertne dvorane (Musikverein, Dunaj)
const reverb = new Tone.Convolver({ url: HALL_IR, normalize: true });
const reverbOut = new Tone.Gain(2);          // +6 dB: normaliziran posnetek dvorane je tih
reverb.connect(reverbOut);
const reverbIn = new Tone.Filter(220, "highpass").connect(reverb); // brez blata v nizkih tonih

// Konvolucija je draga, zato teče samo, dokler ima kateri od kanalov vklopljeno dvorano (in še toliko, da odmev izzveni).
const HALL_TAIL_MS = 4000;
let hallOn = false, hallTimer;
function refreshHall() {
  clearTimeout(hallTimer);
  if (allChannels().some((t) => t.on.dvorana)) {
    if (!hallOn) reverbOut.connect(masterBus);
    hallOn = true;
  } else if (hallOn) {
    hallTimer = setTimeout(() => { reverbOut.disconnect(masterBus); hallOn = false; }, HALL_TAIL_MS);
  }
}

// ================= Gradniki efektov =================
// Poveže zaporedje vozlišč; podpira Tone vozlišča in naše sestavljene efekte ({input, output}).
function link(...nodes) {
  for (let i = 0; i < nodes.length - 1; i++) {
    const to = nodes[i + 1];
    nodes[i].connect(to instanceof Tone.ToneAudioNode ? to : to.input);
  }
}

// Vklopljiv efekt: suh signal gre mimo, obdelan skozi verigo, ki nastane šele ob vklopu in po izklopu izgine.
// Izklopljen efekt zato ne porablja procesorja – na telefonih Android je to razlika med čistim zvokom in pokanjem.
// build() vrne vozlišča { chain: zaporedje, extra: pomožna vozlišča }.
const FX_FADE = 0.05;                    // sekunde: mehak vklop in izklop
function switchable(build) {
  const input = new Tone.Gain(), output = new Tone.Gain(), dry = new Tone.Gain(1);
  input.chain(dry, output);
  let fx = null, timer;
  return {
    input,
    get nodes() { return fx; },          // null, dokler je efekt izklopljen
    connect: (n) => output.connect(n),
    set(wet) {                           // 0 = izklopljeno; krivulja enake moči kot Tone.CrossFade
      clearTimeout(timer);
      if (wet && !fx) {
        fx = build();
        fx.wet = new Tone.Gain(0);
        input.chain(...fx.chain, fx.wet, output);
      }
      dry.gain.rampTo(Math.cos((wet * Math.PI) / 2), FX_FADE, Tone.immediate());
      if (!fx) return;
      fx.wet.gain.rampTo(Math.sin((wet * Math.PI) / 2), FX_FADE, Tone.immediate());
      if (!wet) timer = setTimeout(() => {
        const old = fx;
        fx = null;
        input.disconnect(old.chain[0]);
        [...old.chain, old.wet, ...(old.extra ?? [])].forEach((n) => n.dispose());
      }, 250);
    },
  };
}

// Robot: obročna modulacija (glas × sinus 50 Hz) + kratek resonančni odmev = kovinski glas.
const makeRobot = () => switchable(() => {
  const ring = new Tone.Gain(0);
  const osc = new Tone.Oscillator(50, "sine").start(Tone.immediate());
  osc.connect(ring.gain);
  const comb = new Tone.FeedbackCombFilter({ delayTime: 0.011, resonance: 0.55 });
  return { chain: [ring, comb, new Tone.Gain(0.95)], extra: [osc] };
});

// Pošast: 9 poltonov nižje, rahlo hripavo, poudarjeni nizki toni.
const makeMonster = () => switchable(() => ({
  chain: [
    new Tone.PitchShift({ pitch: -9, windowSize: 0.09 }),
    new Tone.Distortion({ distortion: 0.35, oversample: "2x" }),
    new Tone.EQ3({ low: 6, mid: 0, high: -8 }),
    new Tone.Filter(2800, "lowpass"),
  ],
}));

const makeSpace = () => switchable(() => ({
  chain: [new Tone.Phaser({ frequency: 0.5, octaves: 4, baseFrequency: 300, wet: 1 })],
}));

// Odmev in feedback sledita tempu kanala, zato si zapomnita čas zakasnitve tudi, ko sta izklopljena.
const ECHO_FEEDBACK = 0.38;
function makeEcho() {
  let sec = 0.3;
  const fx = switchable(() => ({
    chain: [new Tone.FeedbackDelay({ delayTime: sec, feedback: ECHO_FEEDBACK, maxDelay: 2, wet: 1 })],
  }));
  return Object.assign(fx, {
    delay(s) { sec = s; fx.nodes?.chain[0].delayTime.rampTo(s, 0.1); },
    mute(m) { fx.nodes?.chain[0].feedback.rampTo(m ? 0 : ECHO_FEEDBACK, 0.05); },   // stop: odmev se izprazni
  });
}

// Feedback: zanka zakasnitve (kot Abletonov Echo). Znotraj zanke sta filter in mehko
// nasičenje, zato se zvok pri velikem feedbacku nalaga in "poje", nikoli pa ne eksplodira.
// Tudi zanka nastane šele, ko gumb zavrtiš z ničle.
const FEEDBACK_TAIL_MS = 2500;           // zadnja ponovitev lahko zamuja do 2 s
function makeFeedback() {
  const input = new Tone.Gain();
  const output = new Tone.Gain();
  input.connect(output);                                   // suh signal
  let amount = 0, muted = false, sec = 0.375, n = null, timer;
  const build = () => {
    const send = new Tone.Gain(0);
    const delay = new Tone.Delay({ delayTime: sec, maxDelay: 2 });
    const sat = new Tone.WaveShaper((x) => Math.tanh(x), 2048); // tihi signal ×1, glasen se mehko omeji
    const loop = new Tone.Gain(0);
    // enopolna filtra: nikjer ne ojačata, zato zanka pri vsaki ponovitvi zagotovo potemni in utihne
    const hp = new Tone.OnePoleFilter(150, "highpass");
    const lp = new Tone.OnePoleFilter(3200, "lowpass");
    input.chain(send, delay, hp, lp, sat);
    sat.connect(loop);
    loop.connect(delay);                                   // zanka
    sat.connect(output);
    return { send, delay, hp, lp, sat, loop };
  };
  const apply = () => {
    clearTimeout(timer);
    if (amount && !n) n = build();
    if (!n) return;
    const a = muted ? 0 : amount;
    n.send.gain.rampTo(Math.min(1, a * 1.4), 0.05);
    n.loop.gain.rampTo(0.92 * Math.sqrt(a), 0.05);         // pri 100 % dolgo, a vedno ugasne
    if (!amount) timer = setTimeout(() => {
      const old = n;
      n = null;
      input.disconnect(old.send);
      Object.values(old).forEach((x) => x.dispose());
    }, FEEDBACK_TAIL_MS);
  };
  return {
    input,
    connect: (x) => output.connect(x),
    delay(s) { sec = s; n?.delay.delayTime.rampTo(s, 0.1); },
    set(v) { amount = v; apply(); },
    mute(m) { muted = m; apply(); },                       // stop: zanka se izprazni
  };
}

// ================= Kanali =================
function makeTrack(r) {
  const input = new Tone.Gain();
  const hp = new Tone.Filter({ type: "highpass", frequency: 20, rolloff: -24, Q: 0.9 });
  const lp = new Tone.Filter({ type: "lowpass", frequency: 20000, rolloff: -24, Q: 0.9 });
  const fx = {
    posast: makeMonster(),
    robot: makeRobot(),
    vesolje: makeSpace(),
    odmev: makeEcho(),
  };
  const feedback = makeFeedback();
  const fader = new Tone.Gain(faderGain(FADER_UNITY));
  const reverbSend = new Tone.Gain(0).connect(reverbIn);
  link(input, hp, lp, fx.posast, fx.robot, fx.vesolje, fx.odmev, feedback, fader, masterBus);
  fader.connect(reverbSend);                               // post-fader send

  return {
    r, input, hp, lp, fx, feedback, fader, reverbSend,
    fwd: null, rev: null,                // posnetek naprej in obrnjen
    notes: null, drum: false, cut: null, // glej soundOf
    voices: [],                          // bazen glasov (ovojnic)
    held: new Map(),                     // MIDI tipke, ki so pritisnjene
    step: 0, els: {},
    cur: null, aud: null, live: null,    // potrjen zvok, zvok na poslušanju v oknu, zvok, ki ta hip igra v ritmu
    fade: null, cue: false,              // prehod med zvokoma; cue = zaigraj na najbližjo šestnajstinko
    ...defaults(),
  };
}

function defaults() {
  const knobs = {};
  for (const k in KNOBS) knobs[k] = KNOBS[k].def;
  return {
    knobs,
    steps: Array(STEPS).fill(true),      // v dizajnu so vsi krogci sivi = vklopljeni; 16, ko odpreš stran 9–16
    div: DEFAULT_DIV,
    octave: 0,
    volume: FADER_UNITY,
    on: {},                              // vklopljeni efekti
    grain: { on: false, at: 0.5, pitch: 0, knobs: Object.fromEntries(Object.entries(GRAIN_KNOBS).map(([k, v]) => [k, v.def])) },
    nextRandom: null,                    // takt naslednje naključne spremembe (null = R izklopljen)
  };
}

// Drsnik 0 … 1 → ojačanje; kvadratna krivulja, da tišanje zveni enakomerno.
function faderGain(v) {
  return Math.pow(v / FADER_UNITY, 2);
}

const tracks = [0, 1, 2].map(makeTrack);
let selected = 0;                        // 0–2 = lik, "A" ali "B" = plošča
let lastTrack = 0;                       // zadnji izbran lik (MIDI tipke igrajo vedno lik)
// Kanal izbranega zvoka ali plošče; plošča dobi kanal šele, ko naložiš zvok.
const noChannel = { fwd: null, ...defaults() };   // prazna plošča: gumbi ne spremenijo ničesar
const chan = () => (selected in decks ? decks[selected].ch ?? noChannel : tracks[lastTrack]);
const isIpad = () => appEl.classList.contains("ipad");
const allChannels = () => [...tracks, ...Object.values(decks).flatMap((d) => d.ch ?? [])];

// ================= Vzorčevalnik: glasovi z ovojnico ADSR =================
function semitones(t, note) {
  return Math.min(60, Math.max(-60, t.knobs.pitch + 12 * t.octave + note - MIDI_ROOT));
}
function rate(t, note) {
  return Math.pow(2, semitones(t, note) / 12);
}

// Zrnca samo, ko se višina res spremeni; originalna višina in bobni igrajo posnetek nedotaknjen.
const keepsLength = (t) => PITCH_MODE === "grain" && !t.drum;
const usesGrain = (t, note) => PITCH_MODE === "grain" && !t.drum && semitones(t, note) !== 0;
const soundLength = (t, buf, note = MIDI_ROOT) => (usesGrain(t, note) ? buf.duration : buf.duration / rate(t, note));

// Zvok v drugi višini se v ozadju preračuna v polni kakovosti (pitch.js) in shrani; vsak naslednji udarec ga le predvaja.
// Dokler ni pripravljen, igra hitra različica (zrnca), zato zvok nikoli ne zamuja.
const SHIFT_KEEP_SEC = 60;               // toliko sekund preračunanih zvokov hrani za posamezen posnetek
const shiftedBufs = new WeakMap();       // posnetek → Map(ključ → { buf })
const shiftJobs = new Map();
let shiftWorker = null, shiftId = 0;
try {
  shiftWorker = new Worker("pitch.js?v=1", { type: "module" });
  shiftWorker.onmessage = ({ data: { id, data } }) => { shiftJobs.get(id)?.(data); shiftJobs.delete(id); };
  shiftWorker.onerror = () => { shiftWorker = null; shiftJobs.clear(); };   // star brskalnik: ostanejo zrnca
} catch {}

function shiftedSound(t, buf, note, ready) {
  const st = semitones(t, note), keep = keepsLength(t), key = `${st}${keep}`;
  let all = shiftedBufs.get(buf);
  if (!all) shiftedBufs.set(buf, (all = new Map()));
  let job = all.get(key);
  if (!job && shiftWorker) {
    job = { buf: null, waiting: [] };
    const id = ++shiftId, sr = buf.sampleRate;
    shiftJobs.set(id, (data) => {
      const out = Tone.getContext().createBuffer(1, data.length, sr);
      out.copyToChannel(data, 0);
      job.buf = new Tone.ToneAudioBuffer(out);
      job.waiting.splice(0).forEach((fn) => fn(job.buf));
    });
    shiftWorker.postMessage({ id, x: buf.getChannelData(0), sr, semitones: st, keep });
    const most = Math.max(6, Math.floor(SHIFT_KEEP_SEC / buf.duration));
    if (all.size >= most) all.delete(all.keys().next().value);
  } else if (job) all.delete(key);        // nazadnje uporabljen gre na konec vrste
  if (job) all.set(key, job);
  if (ready && job) { if (job.buf) ready(job.buf); else job.waiting.push(ready); }
  return job?.buf ?? null;
}

// Prost glas iz bazena; če so vsi zasedeni, vzame najstarejšega (kot polifonija v Abletonu).
function takeVoice(t, time) {
  let v = t.voices.find((x) => !x.src);
  if (!v && t.voices.length < MAX_VOICES) {
    const out = new Tone.Gain(1).connect(t.input);   // glasnost med prehodom
    v = { env: new Tone.AmplitudeEnvelope({ attackCurve: "linear" }).connect(out), out, src: null, start: 0 };
    t.voices.push(v);
  }
  if (!v) {
    v = t.voices.reduce((a, b) => (a.start <= b.start ? a : b));
    v.src.stop(time);                    // kratek fadeOut, brez klika
    v.src = null;
  }
  return v;
}

// Zaigra posnetek kanala. duration = dolžina note (ritem: en korak); brez nje drži do release().
function trigger(t, time, { note = MIDI_ROOT, velocity = 1, duration, gain = [1, 1] } = {}) {
  const buf = t.on.nazaj ? t.rev : t.fwd;
  if (!buf) return null;
  if (duration != null && t.grain?.on && grainHit(t, buf, time, { note, velocity, duration, gain })) return null;
  const v = takeVoice(t, time);
  const k = t.knobs;
  v.env.set({
    attack: expTime(k.attack, KNOBS.attack),
    decay: expTime(k.decay, KNOBS.decay),
    sustain: k.sustain,
    release: expTime(k.release, KNOBS.release),
  });
  // "tape": hitrost predvajanja = višina. "grain": zrnca ohranijo dolžino, višina se spremeni posebej.
  const shifted = semitones(t, note) ? shiftedSound(t, buf, note) : null;
  const grain = !shifted && usesGrain(t, note);
  const src = shifted ? new Tone.ToneBufferSource({ url: shifted, fadeOut: 0.004 }) : grain
    ? new Tone.GrainPlayer({ url: buf, grainSize: 0.08, overlap: 0.04, detune: 100 * semitones(t, note) })
    : new Tone.ToneBufferSource({ url: buf, playbackRate: rate(t, note), fadeOut: 0.004 });
  src.connect(v.env);
  const done = () => {
    setTimeout(() => src.dispose(), 50);
    if (v.src === src) v.src = null;
  };
  if (grain) src.onstop = done;
  else src.onended = done;
  v.out.gain.cancelScheduledValues(time);
  v.out.gain.setValueAtTime(gain[0], time);
  if (duration && gain[1] !== gain[0]) v.out.gain.linearRampToValueAtTime(gain[1], time + duration);
  src.start(time);
  v.env.triggerAttack(time, velocity);
  Object.assign(v, { src, note, buf, drum: t.drum, st: shifted ? semitones(t, note) : 0, end: 0 });
  v.start = time;
  if (duration != null) releaseVoice(v, time + duration);
  return v;
}

function releaseVoice(v, time) {
  if (!v.src) return;
  v.env.triggerRelease(time);
  v.end = time + v.env.toSeconds(v.env.release) + 0.02;
  v.src.stop(v.end);
}

// Ko se gumb pitch umiri, zvok, ki še zveni, mehko preide na preračunano višino na istem mestu – dolžina ostane prava.
// Izbrano višino pripravi že pred naslednjim udarcem (tudi za tone melodije).
function prepareShift(t) {
  clearTimeout(t.shiftTimer);
  t.shiftTimer = setTimeout(() => {
    const buf = t.on.nazaj ? t.rev : t.fwd;
    if (buf) new Set(t.notes ?? [0]).forEach((n) => { if (semitones(t, MIDI_ROOT + n)) shiftedSound(t, buf, MIDI_ROOT + n); });
  }, 60);
}

const SETTLE_MS = 150, SWAP_SEC = 0.03;
let settleTimer;
function settlePitch(t) {
  clearTimeout(settleTimer);
  prepareShift(t);
  settleTimer = setTimeout(() => t.voices.forEach((v) => {
    const old = v.src;
    if (!old || v.drum || PITCH_MODE !== "grain") return;
    const st = semitones(t, v.note);
    if (st === v.st && !(old instanceof Tone.GrainPlayer)) return;
    const swap = (url) => {
      if (v.src !== old || semitones(t, v.note) !== st) return;
      const now = Math.max(Tone.immediate(), v.start), at = now - v.start;
      if (at + SWAP_SEC >= url.duration || (v.end && now + SWAP_SEC >= v.end)) return;
      const src = new Tone.ToneBufferSource({ url, fadeIn: SWAP_SEC, fadeOut: 0.004 }).connect(v.env);
      src.onended = () => { setTimeout(() => src.dispose(), 50); if (v.src === src) v.src = null; };
      src.start(now, at);
      if (v.end) src.stop(v.end);
      if (old instanceof Tone.ToneBufferSource) old.fadeOut = SWAP_SEC;
      old.stop(now);
      Object.assign(v, { src, st });
    };
    if (st) shiftedSound({ ...t, drum: false }, v.buf, v.note, swap);
    else swap(v.buf);
  }), SETTLE_MS);
}

function stopAll(t) {
  const now = Tone.immediate();
  t.voices.forEach((v) => { if (v.src) { v.env.triggerRelease(now); v.src.stop(now + 0.03); } });
  t.held.clear();
  t.grainNode?.port.postMessage({ type: "stop" });
}

// Predogled (tap na lik, efekt, oktavo): cel posnetek z ovojnico.
function preview(t) {
  const buf = t.on.nazaj ? t.rev : t.fwd;
  if (buf) { trigger(t, Tone.immediate(), { duration: soundLength(t, buf) }); faceHit(t); }
}

// ================= Sekvencer =================
// Skupni takt: ena ura šteje šestnajstinke, vsi trije kanali jo berejo. Kanal z delitvijo 1/4
// zaigra na vsako četrto, 1/8 na vsako drugo … zato se zvoki nikoli ne razidejo.
// Tempo ureja Tone.Transport, zato se med vrtenjem drsnika takt gladko pospeši ali upočasni.
let bpm = BPM.def;
let tick = 0;                            // šestnajstinke od začetka
transport.bpm.value = bpm;
const ticksPerStep = (t) => 16 / t.div;
const stepSeconds = (t) => (60 / bpm) * (4 / t.div);

function updateTiming(t) {
  const s = stepSeconds(t);
  // odmev in feedback sledita tempu kanala (1/2 in 3/4 koraka)
  t.fx.odmev.delay(Math.min(1.9, Math.max(0.05, s / 2)));
  t.feedback.delay(Math.min(1.9, Math.max(0.05, s * 0.75)));
}

new Tone.Loop((time) => {
  const now = tick++;
  if (now % TICKS_PER_BAR === 0) tracks.forEach((t) => playRandom(t, now / TICKS_PER_BAR, time));
  tracks.forEach((t) => playTick(t, now, time));
  syncDecks(now, time);
}, "16n").start(0);
tracks.forEach(updateTiming);

// Naključne spremembe se zgodijo točno na začetku takta, zato ritem ne preskoči.
const TICKS_PER_BAR = 16;
const randInt = ([min, max]) => min + Math.floor(Math.random() * (max - min + 1));

function playRandom(t, bar, time) {
  if (t.nextRandom === null || bar < t.nextRandom) return;
  t.nextRandom = bar + randInt(RANDOM.bars);
  randomizeSteps(t);
  Tone.getDraw().schedule(() => {
    showSteps(t);
    if (t.nextRandom !== null) flash(t.els.random, "hit", 200);
  }, time);
}

function randomizeSteps(t) {
  for (let from = 0; from < t.steps.length; from += STEPS) randomizePage(t, from);
}

function randomizePage(t, from) {
  const order = Array.from({ length: STEPS }, (_, i) => from + i).sort(() => Math.random() - 0.5);
  let left = randInt(RANDOM.changes);
  let count = order.filter((i) => t.steps[i]).length;
  for (const i of order) {
    if (!left) break;
    const after = count + (t.steps[i] ? -1 : 1);
    if (t.steps[i] ? after < RANDOM.on[0] : after > RANDOM.on[1]) continue;
    t.steps[i] = !t.steps[i];
    count = after;
    left--;
  }
}

function playTick(t, now, time) {
  const n = ticksPerStep(t);
  const s = Math.floor(now / n) % t.steps.length;
  const onStep = now % n === 0;
  if (onStep) {
    t.step = s;
    // kvantizirano: nov zvok nastopi točno na korak (ali na začetku vrstice); prvi posnetek takoj na korak
    if (t.pending && (QUANTIZE === "step" || s === 0 || !t.fwd || t.pending === t.live)) swapSound(t, time);
    goLive(t, t.aud ?? t.cur);
  }
  const cue = t.cue && !!t.aud;          // izbran sampel se oglasi v taktu, še preden pride na vrsto korak
  if (!onStep && !cue) return;
  t.cue = false;

  const left = (n - (now % n)) / n;      // koliko koraka je še ostalo
  const hit = (snd, gain) => snd && trigger({ ...t, ...snd }, time, {
    note: MIDI_ROOT + (snd.notes ? snd.notes[s % snd.notes.length] : 0),
    duration: stepSeconds(t) * left * 0.98,
    gain,
  });
  if (!onStep) { hit(t.aud, [1, 1]); return; }

  const f = t.fade;
  if (t.steps[s] || cue) hit(t.live, cue ? [1, 1] : f ? [fadeGain(f, f.i), fadeGain(f, f.i + 1)] : [1, 1]);
  if (f) {
    if (t.steps[s]) hit(f.from, [fadeGain(f, f.n - 1 - f.i), fadeGain(f, f.n - 2 - f.i)]);
    if (++f.i >= f.n) t.fade = null;
  }
  const play = !!t.live && t.steps[s];
  Tone.getDraw().schedule(() => showStep(t, s, play), time);
}

// Krivulja enake moči: en zvok raste, drugi pojenja, skupna glasnost ostane ista.
const fadeGain = (f, i) => Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, (i + 1) / (f.n + 1))));

// Določi, kateri zvok igra na korakih. Drug posnetek nastopi s prehodom, isti posnetek z
// drugačnim rezom pa takoj. Če se vrne stari zvok (zaprto okno), se prehod obrne.
function goLive(t, snd) {
  const old = t.live;
  if (snd === old) return;
  t.live = snd;
  if (!snd || !old) { t.fade = null; return; }
  if (snd.cut && snd.cut.raw === old.cut?.raw) return;
  if (snd.drum || old.drum) { t.fade = null; return; }
  const f = t.fade;
  if (f && f.from.cut?.raw === snd.cut?.raw) {
    t.fade = { from: old, n: f.n, i: Math.max(0, f.n - 1 - f.i) };
    return;
  }
  const n = Math.min(FADE_STEPS, Math.max(1, Math.round(FADE_MAX_SEC / stepSeconds(t))));
  if (!FADE_STEPS) { t.fade = null; return; }
  // sredi prehoda odhaja tisti zvok, ki se ta hip bolj sliši
  t.fade = { from: f && f.i < f.n / 2 ? f.from : old, n, i: 0 };
}

// Zvok kanala: posnetek naprej/nazaj, toni melodije, vrsta in cel posnetek z mesti reza (za okno).
const soundOf = ({ fwd, rev, notes = null, drum = false, cut = null }) => ({ fwd, rev, notes, drum, cut });

// Zamenjava zvoka (kot "launch quantization" v Abletonu): nov posnetek čaka na naslednji
// korak kanala. Glasovi, ki že zvenijo, se izzvenijo s starim zvokom – brez reza in klika.
function swapSound(t, time) {
  const bufs = t.pending;
  t.pending = null;
  if (t.cur) t.prev = t.cur;                   // za vrnitev z dolgim pritiskom
  Object.assign(t, soundOf(bufs), { cur: bufs });
  prepareShift(t);
  if (t.grain.on) grainSound(t, t.on.nazaj ? t.rev : t.fwd);
  Tone.getDraw().schedule(() => {
    shapeEls[t.r].classList.add("has-sound");
    shapeEls[t.r].classList.toggle("selected", selected === t.r);
    flash(shapeEls[t.r], "swap", 350);   // lik utripne v trenutku zamenjave
    refreshRows();
    showGrain();
  }, time);
}

// Vrne prejšnji zvok (prav tako kvantizirano). Še en dolg pritisk vrne nazaj novega.
function undoSound(r) {
  const t = tracks[r];
  if (!t.prev) { toast("No previous sound"); return; }
  queueSound(r, t.prev);
  select(r);
  toast(`${NAMES[r]}: previous sound`);
}

function queueSound(r, bufs) {
  const t = tracks[r];
  t.pending = bufs;
  // ritem stoji (stop ali še ni zagnan) → takoj
  if (transport.state !== "started") {
    swapSound(t, Tone.immediate());
    t.live = t.cur;
    t.fade = null;
  }
  showGrain();
}

// ================= Snemanje brez izgub (AudioWorklet) =================
// Mikrofon in izvoz ritma snemamo kot surove vzorce – brez stiskanja (opus/aac), ki ga
// uporablja brskalnikov MediaRecorder. Zato je posnetek čist in WAV res nestisnjen.
let micTap = null, mixTap = null, tapsReady = null;
const silent = new Tone.Gain(0).toDestination();

function makeTap(channels, preRollSec = 0) {
  const node = Tone.getContext().createAudioWorkletNode("pcm-tap", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: channels,
    channelCountMode: "explicit",
    processorOptions: { channels, preRoll: Math.round(preRollSec * Tone.getContext().sampleRate) },
  });
  Tone.connect(node, silent);          // vozlišče mora biti v grafu, da ga brskalnik obdeluje
  let parts = [];
  let finish = null;
  node.port.onmessage = (e) => {
    if (e.data.chunk) parts.push(e.data.chunk);
    if (e.data.done && finish) {
      const len = parts.reduce((n, p) => n + p[0].length, 0);
      const out = Array.from({ length: channels }, (_, c) => {
        const a = new Float32Array(len);
        let o = 0;
        for (const p of parts) { a.set(p[c], o); o += p[c].length; }
        return a;
      });
      parts = [];
      finish(out);
      finish = null;
    }
  };
  return {
    node,
    start() { parts = []; node.port.postMessage("start"); },
    stop() { return new Promise((res) => { finish = res; node.port.postMessage("stop"); }); },
  };
}

function loadTaps() {
  // Neposredno prek audioWorklet: Tone.addAudioWorkletModule naloži le svoj modul.
  tapsReady ??= Tone.getContext().rawContext.audioWorklet.addModule("recorder-worklet.js?v=3").then(() => {
    micTap = makeTap(1, PRE_ROLL_SEC);
    mixTap = makeTap(2);
    Tone.connect(clipper, mixTap.node);
  });
  return tapsReady;
}
loadTaps().catch((err) => console.warn(err));

// ================= Elementi =================
const $ = (id) => document.getElementById(id);
const appEl = $("app");
const shapeEls = [0, 1, 2].map((i) => $("shape" + i));
const recTimer = $("recTimer"), editTimer = $("editTimer");
const mixTimer = $("mixTimer");
const bpmSlider = $("bpm");
const bpmInput = $("bpmInput");
const mixBtns = [$("mixRec"), $("djRec"), $("grainRec")];   // isto snemanje skladbe iz glavnega, DJ in grain okna
const mixTimers = [mixTimer, $("djTimer"), $("grainTimer")];
const toastEl = $("toast");
const knobEls = Object.fromEntries(Object.keys(KNOBS).map((k) => [k, $(k)]));
const fxEls = [...document.querySelectorAll(".fx")];
const pageBtn = $("page");
let page = 0;                            // 0 = koraki 1–8, 1 = koraki 9–16
const divEls = [...document.querySelectorAll(".div-btn")];

let toastTimer;
function toast(msg, ms = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms);
}

function needsSound() {
  if (!chan().fwd) toast("Record a sound first");
}

// ================= Zvok: zagon, iPhone =================
// iPhone: "playback" predvaja glasno na zvočnik tudi pri tihem stikalu; med snemanjem "play-and-record".
function setAudioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {}
}

let micRec = null;   // { track, t0, timeout } med snemanjem zvoka
let micBusy = false; // med odpiranjem mikrofona ali obdelavo posnetka
let mixRec = null;   // { t0 } med snemanjem ritma
let mic = null;      // { stream, src } – odprt samo med snemanjem

// Surov mikrofon brez glasovne obdelave: brez odpravljanja odmeva, šumov in samodejne
// glasnosti. Glasovna obdelava v telefonu namreč utiša predvajanje (ducking) – ritem
// mora med snemanjem igrati enako glasno.
async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const src = Tone.getContext().rawContext.createMediaStreamSource(stream);
  src.connect(micTap.node);            // mikrofon NI povezan na zvočnike
  mic = { stream, src };
}

function closeMic() {
  if (!mic) return;
  mic.src.disconnect();
  mic.stream.getTracks().forEach((tr) => tr.stop());
  mic = null;
}
let resetGen = 0;    // poveča se ob resetu; nedokončana snemanja se nato zavržejo
let stopped = false; // gumb stop: ritem stoji, dokler ga ne pritisneš znova

async function ensureAudio() {
  if (!mic && !micRec && !micBusy) setAudioSession("playback");
  if (Tone.getContext().state !== "running") await Tone.start();
  if (!stopped && transport.state !== "started") transport.start("+0.05");
}

document.addEventListener("pointerdown", () => { ensureAudio(); enableMidi(); }, { capture: true });
document.addEventListener("contextmenu", (e) => e.preventDefault());

// ================= Mreža: glasnost, koraki, pikica =================
const grid = $("grid");
const SPEAKER_SVG = document.querySelector(".dvol .spk").outerHTML;   // ikona zvočnika iz Figme
// Vsaka vrstica je svoj okvir (na iPadu povečan), zato so mere v njej relativne glede na krogce.
tracks.forEach((t, r) => {
  const row = document.createElement("div");
  row.className = `row row${r}`;
  row.style.top = GRID.dotTops[r] + "px";
  grid.appendChild(row);
  const vol = document.createElement("webaudio-slider");
  vol.className = "vol";
  vol.style.top = GRID.volTops[r] - GRID.dotTops[r] + "px";
  Object.entries({
    min: 0, max: 1, step: 0.005, value: FADER_UNITY,
    width: 237, height: 17, knobwidth: 5, knobheight: 17, ditchlength: 232,
    src: "img/vol-line.svg", knobsrc: "img/vol-knob.svg", tooltip: "",
  }).forEach(([k, v]) => vol.setAttribute(k, v));
  vol.setAttribute("aria-label", `Sound ${r + 1} volume`);
  vol.addEventListener("input", (e) => {
    t.volume = +e.target.value;
    t.fader.gain.rampTo(faderGain(t.volume), 0.02);
    toast(`volume ${NAMES[r]}: ${dbText(faderGain(t.volume))}`, 900);
  });
  onDoubleTap(vol, () => vol.setValue(FADER_UNITY, true));
  row.appendChild(vol);
  row.insertAdjacentHTML("beforeend", SPEAKER_SVG);
  t.els.vol = vol;

  const rnd = document.createElement("button");
  rnd.className = "random";
  rnd.textContent = "R";
  rnd.style.top = GRID.volTops[r] - 2 - GRID.dotTops[r] + "px";
  rnd.setAttribute("aria-label", `Sound ${r + 1}, random steps`);
  rnd.addEventListener("click", () => {
    // prva sprememba pride že na začetku naslednjega takta, nato na vsake 2–4 takte
    t.nextRandom = t.nextRandom === null ? 0 : null;
    showRandom(t);
    toast(t.nextRandom === null ? `random ${NAMES[r]}: off` : `random ${NAMES[r]}: on`, 900);
  });
  row.appendChild(rnd);
  t.els.random = rnd;
  showRandom(t);

  t.els.steps = [];
  for (let s = 0; s < STEPS; s++) {
    const b = document.createElement("button");
    b.className = "step";
    b.style.left = GRID.left + s * GRID.colGap + "px";
    b.style.top = "0px";
    b.addEventListener("click", () => {
      const i = page * STEPS + s;
      t.steps[i] = !t.steps[i];
      showSteps(t);
    });
    row.appendChild(b);
    t.els.steps.push(b);
  }

  const ph = document.createElement("div");
  ph.className = "playhead";
  row.appendChild(ph);
  t.els.playhead = ph;
  movePlayhead(t, 0);
});

function showSteps(t) {
  t.els.steps.forEach((el, s) => el.classList.toggle("off", !t.steps[page * STEPS + s]));
}

// Gumb 1-8 / 9-16 (Figma): pokaže drugo polovico korakov vseh treh vrstic. Ritem je dolg 8 korakov, dokler
// strani 9–16 prvič ne odpreš; takrat se 1–8 prekopira vanjo, zato zveni enako, in odtlej igra vseh 16.
function showPage(p) {
  page = p;
  if (p) tracks.forEach((t) => { if (t.steps.length === STEPS) t.steps = [...t.steps, ...t.steps]; });
  pageBtn.firstChild.textContent = p ? "9-16" : "1-8";
  pageBtn.classList.toggle("on", !!p);
  pageBtn.setAttribute("aria-label", p ? "Steps 9 to 16, show 1 to 8" : "Steps 1 to 8, show 9 to 16");
  tracks.forEach((t) => {
    t.els.steps.forEach((el, s) => el.setAttribute("aria-label", `Sound ${t.r + 1}, step ${p * STEPS + s + 1}`));
    showSteps(t);
    movePlayhead(t, t.els.at);
  });
}
pageBtn.addEventListener("click", () => showPage(page ? 0 : 1));
showPage(0);

function showRandom(t) {
  t.els.random.classList.toggle("on", t.nextRandom !== null);
  t.els.random.setAttribute("aria-pressed", t.nextRandom !== null);
}

// Pikica je vidna samo na strani, ki ta hip igra.
function onPage(step) { return Math.floor(step / STEPS) === page; }

function movePlayhead(t, step) {
  t.els.at = step;
  t.els.playhead.hidden = !onPage(step);
  t.els.playhead.style.left = GRID.left + (step % STEPS) * GRID.colGap + 7 + "px";
  t.els.playhead.style.top = "7px";
}

function showStep(t, step, played) {
  movePlayhead(t, step);
  showSteps(t);                          // če je telefon preskočil sličico z naključno spremembo
  if (!played) return;
  if (onPage(step)) flash(t.els.steps[step % STEPS], "hit");
  faceHit(t);
}

// Obrazi na likih (Figma "karakter 01"): ob udarcu oči skočijo, nos/črtica se premakne, usta (krog) se odprejo,
// tipke klavirja (kvadrat) zamigetajo. Ključne točke so iz Figmine zanke 2 s: gib traja do 0,397 (≈ 0,8 s),
// tu ga stisnemo v prvih 85 % udarca, nato se obraz mehko vrne v mirovanje, da je naslednji udarec spet viden.
// Krajši korak (hitrejši tempo ali delitev) = hitrejši gib, da je obraz vedno v ritmu.
const FACE_END = 0.3974, FACE_HOLD = 0.85, FACE_MAX_MS = 600;
const mv = (times, pts) => ({ times, prop: "transform", frames: pts.map(([x, y]) => `translate(${x}px,${y}px)`) });
const PINK = "#f200ff", KEY_EASE = "cubic-bezier(.5,0,.5,1)";
const keys = (times) => ({ times, prop: "fill", easing: KEY_EASE, frames: [PINK, "#000", PINK, "#000", PINK] });
const FACES = [
  { // krog
    p1: mv([0, .0996, .1986, .2991, .3972], [[0, 0], [3, -8], [3, 1], [8, -3], [-1, -3]]),
    p2: mv([0, .1008, .198, .2999, .3972], [[0, 0], [9, -2], [5, -7], [0, -2], [9, -2]]),
    n1: mv([0, .198, .3972], [[0, 0], [0, -34], [0, 0]]),
    m1: { times: [0, .198, .3972], prop: "transform",
      frames: ["translate(0,0) scale(1,1)", "translate(0,-9px) scale(1,8.5)", "translate(0,-2px) scale(1,1)"] },
  },
  { // trikotnik
    p1: mv([0, .1008, .198, .2988, .3972], [[0, 0], [9, -4], [4, 2], [4, -7], [0, -2]]),
    p2: mv([0, .1295, .2527, .3202, .3972], [[0, 0], [4, -7], [4, 2], [0, -3], [9, -2]]),
    n1: mv([0, .1986, .3972], [[0, 0], [34, 0], [1, 0]]),
  },
  { // kvadrat
    p1: mv([0, .1024, .2012, .306, .3972], [[0, 0], [4, -5], [6, 4], [9, 0], [0, 0]]),
    p2: mv([0, .1098, .2035, .3139, .3974], [[0, 0], [9, 0], [4, 4], [5, -5], [0, 0]]),
    n1: mv([0, .1951, .3972], [[0, 0], [0, -11], [0, 0]]),
    n2: mv([0, .198, .3972], [[0, 0], [0, 9], [0, 0]]),
    k1: keys([0, .0809, .1561, .2553, .3963]),
    k2: keys([0, .1482, .1903, .2307, .3151]),
    k3: keys([0, .0496, .2035, .2988, .3963]),
    k4: keys([0, .1098, .2397, .2836, .3963]),
    k5: keys([0, .043, .0996, .3398, .3963]),
  },
];
const faceEls = shapeEls.map((el) => el.querySelector(".face"));
function faceHit(t) {
  const face = FACES[t.r];
  if (!face || !shapeEls[t.r].classList.contains("selected") || document.hidden) return;
  const duration = Math.min(FACE_MAX_MS, stepSeconds(t) * 900);
  for (const cls in face) {
    const { times, prop, frames, easing = "linear" } = face[cls];
    const el = faceEls[t.r].querySelector("." + cls);
    el.getAnimations().forEach((an) => an.cancel());   // nov udarec začne gib znova
    const kf = frames.map((v, i) => ({ [prop]: v, offset: Math.min(FACE_HOLD, (times[i] / FACE_END) * FACE_HOLD), easing }));
    kf.push({ [prop]: frames[0], offset: 1 });
    el.animate(kf, { duration });
  }
}

function flash(el, cls, ms = 90) {
  el.classList.remove(cls);
  void el.offsetWidth;                   // ponovno zažene animacijo
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

function refreshRows() {
  tracks.forEach((t) => t.els.playhead.classList.toggle("dim", !t.fwd));
}

function onDoubleTap(el, fn) {
  let last = 0;
  el.addEventListener("pointerdown", () => {
    const now = performance.now();
    if (now - last < 300) fn();
    last = now;
  });
}

// ================= Snemanje zvoka z mikrofonom =================
// grain = snemanje iz okna grain: zvok gre naravnost v lik, brez okna zvoka.
async function startMicRecording(r, grain = false) {
  if (micRec || micBusy) return;
  micBusy = true;
  try {
    await ensureAudio();
    await loadTaps();
    setAudioSession("play-and-record");
    if (!mic) await openMic();
  } catch (err) {
    closeMic();
    micBusy = false;
    setAudioSession("playback");
    toast("Please allow the microphone");
    console.warn(err);
    return;
  }
  if (grain ? !appEl.classList.contains("graining") : edit?.r !== r) {   // okno se je medtem zaprlo
    closeMic();
    micBusy = false;
    setAudioSession("playback");
    return;
  }
  // star zvok igra naprej, dokler ga nov ne zamenja – glasba ne zastane
  micTap.start();
  micRec = { track: r, grain, t0: performance.now(), timeout: setTimeout(stopMicRecording, MAX_REC_SEC * 1000) };
  micBusy = false;
  shapeEls[r]?.classList.add("recording");
  editorEl.classList.add("recording");
  if (grain) {
    grainRecBtn.classList.add("recording");
    toast("Recording a sound – tap to stop", 3000);
  }
  tickTimers();
}

async function stopMicRecording() {
  if (!micRec) return;
  const { track: r, grain, timeout } = micRec;
  clearTimeout(timeout);
  micRec = null;
  micBusy = true;
  shapeEls[r]?.classList.remove("recording");
  editorEl.classList.remove("recording");
  if (grain) grainRecBtn.classList.remove("recording");
  const gen = resetGen;
  try {
    const [data] = await micTap.stop();
    if (!MIC_STAYS_OPEN) {
      closeMic();                        // zapri mikrofon, da telefon predvaja na zvočnik
      setAudioSession("playback");
    }
    if (gen !== resetGen) return;
    const bufs = prepareRecording(data, Tone.getContext().sampleRate);
    if (!bufs) { toast("The recording is too short"); return; }
    micBusy = false;
    if (grain && edit?.r !== r) {        // telefon: okno zvoka ni odprto, posnetek gre naravnost v lik
      const cut = { ...bufs, start: 0, end: bufs.raw.length / bufs.sr, fade: 0, sample: null, notes: null, drum: false };
      queueSound(r, { ...cutSound(bufs.raw, bufs.sr), notes: null, drum: false, cut });
    } else if (edit?.r === r) loadSound(bufs);  // star zvok igra naprej; nov nastopi šele ob OK
  } catch (err) {
    toast("Recording failed");
    console.warn(err);
  } finally {
    micBusy = false;
  }
}

// Zavrže snemanje (okno zaprto, izbran sampel ali reset).
function cancelMicRecording() {
  if (!micRec) return;
  clearTimeout(micRec.timeout);
  shapeEls[micRec.track]?.classList.remove("recording");
  if (micRec.grain) grainRecBtn.classList.remove("recording");
  editorEl.classList.remove("recording");
  micRec = null;
  micTap.stop();
  if (!MIC_STAYS_OPEN) {
    closeMic();
    setAudioSession("playback");
  }
}

// Obdelava posnetka kot v studiu:
// 1) odstrani enosmerno napetost (DC) in brnenje pod 80 Hz, 2) vrata za šum utišajo sobo med
// zvoki in na koncu, 3) odreže tišino spredaj (zvok zaigra točno na korak) in zadaj, 4) največ MAX_REC_SEC,
// 5) izenači glasnost po občutku (RMS), da sta star in nov zvok enako glasna, vrh največ -1 dBFS,
// 6) kratki prehodi na robovih, da ni klikov. Vrne cel obdelan posnetek; reže ga okno.
function prepareRecording(data, sr) {
  if (!data || data.length < sr * 0.02) return null;
  let mean = 0;
  for (const v of data) mean += v;
  mean /= data.length;
  for (let i = 0; i < data.length; i++) data[i] -= mean;
  highpass(data, sr, REC.highpassHz);
  highpass(data, sr, REC.highpassHz);    // dvakrat = 24 dB/oktavo, kot strm filter v Abletonovem EQ Eight
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.003) toast("Too quiet – move closer to the phone");
  if (peak > 0) noiseGate(data, sr, peak * Math.pow(10, REC.gateDb / 20));

  let start = 0, end = data.length;
  if (peak > 0) {
    const thr = peak * 0.1;
    let first = data.findIndex((v) => Math.abs(v) > thr);
    let last = data.length - 1;
    while (last > first && Math.abs(data[last]) <= thr * 0.3) last--;
    start = Math.max(0, first - Math.round(sr * 0.01));          // 10 ms pred začetkom
    end = Math.min(data.length, last + Math.round(sr * 0.08));   // 80 ms izzvenevanja
  }
  const len = Math.max(1, Math.min(end - start, Math.round(MAX_REC_SEC * sr)));
  const loud = loudness(data, start, start + len, sr);
  const gain = peak > 0 ? Math.min(REC.loudness / Math.max(loud, 1e-6), REC.peak / peak, REC.maxGain) : 1;
  const raw = new Float32Array(len);   // obdelan cel posnetek – iz njega okno reže (original ostane)
  for (let i = 0; i < len; i++) raw[i] = data[start + i] * gain;
  return { raw, sr };
}

// Izreže del posnetka [start, end) v sekundah in doda izzven (zadnjih `fade` sekund pojenja).
// Kratka prehoda na robovih (3 ms / 15 ms) preprečita klik. Vrne posnetek naprej in obrnjenega.
function cutSound(raw, sr, start = 0, end = raw.length / sr, fade = 0, edgeIn = 0.003) {
  const from = Math.max(0, Math.round(start * sr));
  const len = Math.max(1, Math.min(raw.length, Math.round(end * sr)) - from);
  const fadeIn = Math.min(len >> 2, Math.round(sr * edgeIn));
  const edge = Math.min(len >> 2, Math.round(sr * 0.015));
  const fadeLen = Math.min(len, Math.round(fade * sr));
  const ctx = Tone.getContext();
  const fwd = ctx.createBuffer(1, len, sr);
  const rev = ctx.createBuffer(1, len, sr);
  const f = fwd.getChannelData(0);
  const b = rev.getChannelData(0);
  for (let i = 0; i < len; i++) {
    let g = 1;
    const left = len - 1 - i;                          // vzorcev do konca
    if (i < fadeIn) g *= i / fadeIn;
    if (left < edge) g *= left / edge;
    if (left < fadeLen) g *= Math.pow(left / fadeLen, 2);   // izzven: krivulja, ki pojenja kot naravni zven
    f[i] = raw[from + i] * g;
    b[len - 1 - i] = f[i];
  }
  return { fwd: new Tone.ToneAudioBuffer(fwd), rev: new Tone.ToneAudioBuffer(rev) };
}

// Butterworth highpass (12 dB/oktavo), na mestu.
function highpass(x, sr, freq) {
  const w = (2 * Math.PI * freq) / sr, cos = Math.cos(w), alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cos) / 2 / a0, b1 = -(1 + cos) / a0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = b0 * xi + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = y;
    x[i] = y;
  }
}

// Vrata za šum: kjer je ovojnica pod mejo dlje kot 30 ms, se zvok v 60 ms mehko utiša.
// Odprejo se takoj, da udarec (plosk, boben) ostane oster.
function noiseGate(x, sr, thr) {
  const envFall = Math.exp(-1 / (sr * 0.03));
  const att = 1, rel = 1 - Math.exp(-1 / (sr * 0.06));
  const hold = Math.round(sr * 0.03);
  let env = 0, g = 0, held = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    env = a > env ? a : env * envFall;
    held = env > thr ? hold : Math.max(0, held - 1);
    const target = held > 0 ? 1 : 0;
    g += (target - g) * (target > g ? att : rel);
    x[i] *= g;
  }
}

// Glasnost po občutku: najglasnejše okno 50 ms (RMS), kot "momentary loudness" v merilnikih.
function loudness(x, from, to, sr) {
  const win = Math.max(1, Math.min(to - from, Math.round(sr * 0.05)));
  const hop = Math.max(1, win >> 1);
  let best = 0;
  for (let s = from; s + win <= to; s += hop) {
    let sum = 0;
    for (let i = s; i < s + win; i++) sum += x[i] * x[i];
    best = Math.max(best, Math.sqrt(sum / win));
  }
  return best;
}

// Prazen lik: tap odpre okno. Lik z zvokom: tap ga tiho izbere, dva hitra tapa odpreta okno.
// Dolg pritisk = vrni prejšnji zvok.
let lastTap = { r: -1, at: 0 };
shapeEls.forEach((el, r) => {
  let timer = null, long = false;
  el.addEventListener("pointerdown", () => {
    long = false;
    clearTimeout(timer);
    if (tracks[r].prev) timer = setTimeout(() => { long = true; undoSound(r); }, UNDO_PRESS_MS);
  });
  const cancel = () => clearTimeout(timer);
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => el.addEventListener(ev, cancel));
  el.addEventListener("click", () => {
    if (long) { long = false; return; }  // dolg pritisk je že vrnil prejšnji zvok
    if (micBusy) return;
    const t = tracks[r], now = performance.now();
    const double = lastTap.r === r && now - lastTap.at < DOUBLE_TAP_MS;
    lastTap = { r, at: now };
    if (isIpad()) {                      // iPad: urejevalnik je že na strani
      select(r);
      if (t.fwd && transport.state !== "started") preview(t);
      return;
    }
    if (double || !(t.fwd || t.pending)) { lastTap.r = -1; openEditor(r); }
    else {
      select(r);                         // tiho: ritem teče naprej nedotaknjen
      if (transport.state !== "started") preview(t);
    }
  });
});

// ================= Izbira zvoka =================
// Vsi gumbi in drsniki pokažejo nastavitve izbranega zvoka.
function select(r) {
  selected = r;
  const onDeck = r in decks;
  if (!onDeck) lastTrack = r;
  const t = chan();
  // na ploščo vplivajo hitrost, efekti, filter in feedback; ostali gumbi zbledijo
  appEl.classList.toggle("on-deck", onDeck);
  pickEls.forEach((el) => el.classList.toggle("selected", el.dataset.deck === r));
  shapeEls.forEach((el, i) => el.classList.toggle("selected", i === r && (isIpad() || !!tracks[i].fwd)));
  for (const id in decks) decks[id].el.classList.toggle("selected", id === r);
  if (isIpad() && edit?.r !== r) openEditor(r);   // urejevalnik pokaže izbran zvok
  for (const k in knobEls) knobEls[k].setValue(t.knobs[k], false);
  bpmSlider.setValue(bpm, false);
  bpmInput.value = bpm;
  showDiv();
  fxEls.forEach((el) => el.classList.toggle("on", !!t.on[el.dataset.fx]));
  showGrain();
}

// ================= Vrtljivi gumbi =================
function applyKnob(t, k) {
  const v = t.knobs[k];
  if (k === "pitch") {
    t.voices.forEach((x) => {
      if (!x.src) return;
      if (x.src instanceof Tone.GrainPlayer) x.src.detune = 100 * semitones(t, x.note);
      else x.src.playbackRate.rampTo(Math.pow(2, (semitones(t, x.note) - x.st) / 12), 0.02);
    });
    settlePitch(t);
  } else if (k === "filter") {
    // levo: lowpass 20 kHz → 150 Hz, desno: highpass 20 Hz → 3 kHz, sredina: brez filtra
    t.lp.frequency.rampTo(v < 0 ? 150 * Math.pow(20000 / 150, 1 + v) : 20000, 0.03);
    t.hp.frequency.rampTo(v > 0 ? 20 * Math.pow(150, v) : 20, 0.03);
  } else if (k === "feedback") {
    t.feedback.set(v);
  }
  // ADSR velja za vsak naslednji udarec (glej trigger)
}

function knobText(k, v) {
  const ms = (s) => (s < 1 ? Math.round(s * 1000) + " ms" : s.toFixed(2) + " s");
  switch (k) {
    case "attack": case "decay": case "release": return `${k} ${ms(expTime(v, KNOBS[k]))}`;
    case "sustain": return `sustain ${dbText(v)}`;
    case "pitch": return `pitch ${v > 0 ? "+" : ""}${v} st`;
    case "filter":
      if (Math.abs(v) < 0.01) return "filter off";
      return v < 0 ? `lowpass ${hz(150 * Math.pow(20000 / 150, 1 + v))}` : `highpass ${hz(20 * Math.pow(150, v))}`;
    case "feedback": return `feedback ${Math.round(v * 100)} %`;
  }
}
const hz = (f) => (f >= 1000 ? (f / 1000).toFixed(1) + " kHz" : Math.round(f) + " Hz");
const dbText = (g) => (g <= 0.0001 ? "−∞ dB" : `${(20 * Math.log10(g)).toFixed(1)} dB`);

for (const k in knobEls) {
  const el = knobEls[k];
  el.addEventListener("input", (e) => {
    if (selected in decks && !DECK_KNOBS.includes(k)) return;
    const t = chan();
    if (t === noChannel) return;
    t.knobs[k] = +e.target.value;
    applyKnob(t, k);
    toast(knobText(k, t.knobs[k]), 1200);
  });
  el.addEventListener("change", needsSound);
  onDoubleTap(el, () => el.setValue(KNOBS[k].def, true));   // dvojni tap = privzeto
}

// ================= Tempo =================
function setBpm(v) {
  bpm = Math.min(BPM.max, Math.max(BPM.min, Math.round(v)));   // skupen za vse tri zvoke
  transport.bpm.value = bpm;
  bpmInput.value = bpm;
  allChannels().forEach(updateTiming);
  tempoDecks();
}
bpmSlider.addEventListener("input", (e) => setBpm(+e.target.value));

// Ročni vpis: tap na število, vpiši, potrdi z Enter (ali tapni drugam).
bpmInput.addEventListener("focus", () => bpmInput.select());
bpmInput.addEventListener("input", () => { bpmInput.value = bpmInput.value.replace(/\D/g, "").slice(0, 3); });
bpmInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") bpmInput.blur();
  if (e.key === "Escape") { bpmInput.value = bpm; bpmInput.blur(); }
});
bpmInput.addEventListener("blur", () => {
  const v = parseInt(bpmInput.value, 10);
  if (Number.isNaN(v)) { bpmInput.value = bpm; return; }
  if (v < BPM.min || v > BPM.max) toast(`bpm can be ${BPM.min} to ${BPM.max}`);
  setBpm(v);
  bpmSlider.setValue(bpm, false);
});

// ================= Hitrost 1/1 … 1/16 =================
function showDiv() {
  const div = selected in decks ? deckDiv(selected) : tracks[lastTrack].div;
  divEls.forEach((b) => b.classList.toggle("on", +b.dataset.div === div));
}

divEls.forEach((el) => {
  el.addEventListener("click", () => {
    if (selected in decks) { setDeckDiv(selected, +el.dataset.div); return; }
    const t = tracks[lastTrack];
    t.div = +el.dataset.div;
    showDiv();
    updateTiming(t);
    needsSound();
  });
});

// ================= Oktave =================
document.querySelectorAll(".oct").forEach((b) => {
  b.addEventListener("click", () => {
    if (b.dataset.deck) { deckOctave(b.dataset.deck, +b.dataset.dir); return; }
    const r = +b.dataset.track;
    const t = tracks[r];
    const o = Math.max(-OCTAVES, Math.min(OCTAVES, t.octave + +b.dataset.dir));
    if (o === t.octave) { toast(o > 0 ? "Highest octave (C7)" : "Lowest octave (C1)"); return; }
    t.octave = o;
    prepareShift(t);
    if (t.fwd) { select(r); preview(t); toast(`${NAMES[r]}: C${4 + o}`); }
    else toast(`${NAMES[r]}: C${4 + o} – record a sound first`);
  });
});

// ================= Efekti =================
function applyEffect(t, name) {
  if (name === "nazaj") return;          // velja za vsak naslednji udarec
  const wet = t.on[name] ? FX_WET[name] : 0;
  if (name !== "dvorana") { t.fx[name].set(wet); return; }
  refreshHall();
  t.reverbSend.gain.rampTo(wet, 0.05);
}

fxEls.forEach((el) => {
  el.addEventListener("click", () => {
    const t = chan();
    if (!t.fwd) { toast("Record a sound first"); return; }
    const name = el.dataset.fx;
    t.on[name] = !t.on[name];
    el.classList.toggle("on", t.on[name]);
    applyEffect(t, name);
    if (name === "nazaj") showGrain();
    if (selected in decks) { if (name === "nazaj") fillDeck(selected, true); }
    else preview(t);                     // takoj zaslišiš, kako zveni
  });
});

// ================= MIDI =================
// Tipke igrajo izbran zvok (C4 = original), moč udarca = glasnost, spust tipke = release.
// Kolesce mod (CC1) vrti filter, pitch bend vrti pitch.
let midiAsked = false;
function enableMidi() {
  if (midiAsked || !navigator.requestMIDIAccess) return;   // iPhone/iPad: Safari MIDI ne podpira
  midiAsked = true;
  navigator.requestMIDIAccess().then((access) => {
    const attach = () => access.inputs.forEach((input) => { input.onmidimessage = onMidi; });
    attach();
    if (access.inputs.size) toast("MIDI: " + [...access.inputs.values()].map((i) => i.name).join(", "));
    access.onstatechange = (e) => {
      attach();
      if (e.port.type !== "input") return;
      if (e.port.state === "connected" && e.port.connection !== "open") toast("MIDI: " + e.port.name);
      if (e.port.state === "disconnected") toast("MIDI device disconnected");
    };
  }).catch(() => {});
}

function onMidi(e) {
  const [status, d1, d2] = e.data;
  const cmd = status & 0xf0;
  if (cmd === 0x90 && d2 > 0) noteOn(d1, d2 / 127);
  else if (cmd === 0x80 || cmd === 0x90) noteOff(d1);
  else if (cmd === 0xb0 && d1 === 1) knobEls.filter.setValue(-1 + (2 * d2) / 127, true);
  else if (cmd === 0xe0) knobEls.pitch.setValue(Math.round((((d2 << 7) | d1) - 8192) / 8192 * 12), true);
}

function noteOn(note, vel) {
  const t = tracks[lastTrack];
  if (!t.fwd) { toast("Record a sound first"); return; }
  ensureAudio();
  noteOff(note);
  const v = trigger(t, Tone.immediate(), { note, velocity: Math.pow(vel, 1.3) });
  if (v) t.held.set(note, v);
  flash(shapeEls[lastTrack], "hit");
  faceHit(t);
}

function noteOff(note) {
  tracks.forEach((t) => {
    const v = t.held.get(note);
    if (v) { if (v.note === note) releaseVoice(v, Tone.immediate()); t.held.delete(note); }
  });
}

// ================= Snemanje ritma v WAV =================
async function toggleMix() {
  await ensureAudio();
  try { await loadTaps(); } catch { toast("This browser cannot record"); return; }
  if (!mixRec) {
    mixTap.start();
    mixRec = { t0: performance.now() };
    mixBtns.forEach((b) => b.classList.add("recording"));
    tickTimers();
    return;
  }
  mixRec = null;
  mixBtns.forEach((b) => b.classList.remove("recording"));
  const gen = resetGen;
  const chans = await mixTap.stop();
  if (gen !== resetGen) return;
  if (!chans[0].length) { toast("The recording is empty"); return; }
  download(new Blob([encodeWav(chans, Tone.getContext().sampleRate)], { type: "audio/wav" }), fileName());
  toast("WAV saved to Downloads");
}
mixBtns.filter((b) => b.id !== "grainRec").forEach((b) => b.addEventListener("click", toggleMix));   // grain ima svojo logiko

// WAV 24 bit stereo, nestisnjen (studijska kakovost, odpre se v Abletonu in na telefonu).
function encodeWav(chans, sr) {
  const n = chans[0].length, nc = chans.length, block = nc * 3;
  const buf = new ArrayBuffer(44 + n * block);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + n * block, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * block, true); v.setUint16(32, block, true); v.setUint16(34, 24, true);
  str(36, "data"); v.setUint32(40, n * block, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      const x = Math.round(Math.max(-1, Math.min(1, chans[c][i])) * 8388607);
      v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255);
      o += 3;
    }
  }
  return buf;
}

function fileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `tripok-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.wav`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// ================= Stop =================
// Ustavi ritem, vse glasove in repke odmevov (feedback, odmev, dvorana).
// Ponoven pritisk nadaljuje od začetka vrstice.
const stopBtn = $("stop");
let unmuteTimer = null;

function stopPlayback() {
  stopped = true;
  transport.stop();
  gate.gain.rampTo(0, 0.08);
  tracks.forEach((t) => {
    stopAll(t);
    t.step = 0;
    movePlayhead(t, 0);
  });
  allChannels().forEach((t) => {
    t.feedback.mute(true);
    t.fx.odmev.mute(true);
  });
  refreshDecks();
  // ko se zanke izpraznijo, je izhod spet odprt (MIDI tipke igrajo tudi med stopom)
  clearTimeout(unmuteTimer);
  unmuteTimer = setTimeout(openGate, 2200);
  stopBtn.classList.add("on");
}

function openGate() {
  clearTimeout(unmuteTimer);
  allChannels().forEach((t) => {
    t.feedback.mute(false);
    t.fx.odmev.mute(false);
  });
  gate.gain.rampTo(1, 0.03);
}

function startPlayback() {
  stopped = false;
  openGate();
  tick = 0;
  tracks.forEach((t) => Object.assign(t, { step: 0, live: t.cur, fade: null }));   // brez nedokončanih prehodov
  // takti se štejejo od začetka; pravkar vklopljen R (0) se oglasi takoj
  tracks.forEach((t) => { if (t.nextRandom) t.nextRandom = randInt(RANDOM.bars); });
  // plošči začneta skupaj z ritmom
  for (const id in decks) { Object.assign(decks[id], { origin: 0, from: 0 }); deckSend(id, "wait"); }
  if (transport.state !== "started") transport.start("+0.05");
  refreshDecks();
  stopBtn.classList.remove("on");
}

stopBtn.addEventListener("click", () => {
  if (!stopped) { stopPlayback(); toast("Stopped – press stop again to continue"); }
  else { startPlayback(); toast("Playing"); }
});

// ================= Okno zvoka: snemanje, sampli, rezanje in izzven =================
// Figma "pop up_sound". Odpre ga tap na lik. Rdeč gumb posname zvok, šest sličic naloži sampel.
// Roza polje = slika zvoka (wavesurfer.js). Trikotnika na drsniku določata začetek in konec,
// mali trikotnik pod sliko pa, kje zvok začne pojenjati (izzven).
// Ob vsakem spustu ročaja zaigra izrezani del; ob OK se nov zvok kvantizirano zamenja.
// Lupa pod sličico zamenja sampel z datoteko mp3 ali wav z naprave.
const CUT = {
  waveX: 19, waveW: 283, waveH: 67,        // roza polje v oknu (sekunde → pike za sliko in izzven)
  tipMin: 46, tipMax: 277,      // konici trikotnikov na drsniku: 0 s … konec posnetka
  minSec: 0.03,                 // najkrajši izrez
  keyStep: 0.02,                // puščice na tipkovnici: 2 % posnetka
};
const editBack = $("editBack"), editorEl = $("editor");
const cutEls = { start: $("cutStart"), end: $("cutEnd"), fade: $("cutFade") };
const sampleEls = [...document.querySelectorAll(".sample")];
// { r, raw, sr, dur, start, end, fade, sample, changed, ws }; raw = null, dokler ni zvoka
let edit = null;

// r = 0–2: zvok v ritmu, "A" ali "B": plošča v DJ oknu.
function openEditor(r) {
  closeEditor();
  const ipad = isIpad();
  if (!decks[r] && !ipad) select(r);
  edit = { r, raw: null, sr: 0, dur: 1, start: 0, end: 1, fade: 0, sample: null, changed: false, ws: null };
  refreshDecks();                        // plošča, ki jo urejaš, miruje
  editTimer.textContent = "00:00:00";
  if (!ipad) {
    editBack.hidden = false;
    appEl.classList.add("editing");      // obvestila se pokažejo pod oknom
  }
  const now = decks[r] ? decks[r].cut : (tracks[r].pending ?? tracks[r]).cut;
  if (now) loadSound(now, false);        // obstoječ zvok lahko režeš naprej
  else drawCut();
}

// Naloži posnetek ali sampel v okno; changed = ob OK zamenja zvok kanala.
function loadSound({ raw, sr, start = 0, end = raw.length / sr, fade = 0, sample = null, notes, drum }, changed = true) {
  stopPreview();
  edit.ws?.destroy();
  Object.assign(edit, { snd: null, raw, sr, dur: raw.length / sr, start, end, fade, sample, notes, drum, changed });
  edit.ws = WaveSurfer.create({
    container: $("waveDraw"),
    height: CUT.waveH,
    waveColor: "#000000",
    progressColor: "#000000",
    cursorWidth: 0,
    interact: false,
    normalize: true,
    peaks: [raw],
    duration: edit.dur,
  });
  drawCut();
  if (changed) playCut();                // obstoječ zvok že igra v ritmu
}

function closeEditor() {
  if (!edit) return;
  closePicker();
  cancelMicRecording();
  endAudition();
  stopPreview();
  edit.ws?.destroy();
  edit = null;
  refreshDecks();
  editBack.hidden = true;
  appEl.classList.remove("editing");
}

// Samplov ne čistimo kot mikrofon (rez basov bi oslabil kick in bass). Združimo jih v mono,
// odrežemo tišino na robovih, da zaigrajo točno na korak, in izenačimo glasnost.
function prepareSample(buf, name) {
  const sr = buf.sampleRate;
  const len = Math.min(buf.length, Math.round(MAX_FILE_SEC * sr) * 2);   // rezerva za tišino na začetku
  const mono = new Float32Array(len);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const x = buf.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += x[i] / buf.numberOfChannels;
  }
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.0005) return null;        // sama tišina
  const thr = peak * 0.01;               // -40 dB
  let from = 0, to = len;
  while (Math.abs(mono[from]) < thr) from++;
  while (Math.abs(mono[to - 1]) < thr) to--;
  from = Math.max(0, from - Math.round(sr * 0.002));
  to = Math.min(len, to + Math.round(sr * 0.02), from + Math.round(MAX_FILE_SEC * sr));
  const raw = mono.slice(from, to);
  const gain = Math.min(REC.loudness / loudness(raw, 0, raw.length, sr), REC.peak / peak);
  for (let i = 0; i < raw.length; i++) raw[i] *= gain;
  return { raw, sr, sample: name };
}

// Različica sampla (1–6). Naloži se ob prvi uporabi in ostane v spominu.
const variantCache = {};
const variantOf = new WeakMap();           // zvok → njegova številka
function getVariant(name, n) {
  const url = variantUrl(name, n);
  variantCache[url] ??= Tone.ToneAudioBuffer.load(url).then((buf) => {
    const { notes, drum } = SAMPLES[name];
    const snd = { ...prepareSample(buf, name), notes, drum };
    variantOf.set(snd.raw, n);
    return snd;
  }).catch((err) => { delete variantCache[url]; throw err; });
  return variantCache[url];
}

// Kaj je trenutno na sličici: izbrana različica ali lastna datoteka (do reseta ali osvežitve).
const sampleCache = {};                  // obljuba z zvokom; .variant = številka, .custom = lastna datoteka
const sampleRaw = {};
function setSample(name, n) {
  const p = getVariant(name, n).then((snd) => {
    if (sampleCache[name] === p) sampleRaw[name] = snd.raw;
    return snd;
  }).catch((err) => { if (sampleCache[name] === p) delete sampleCache[name]; throw err; });
  p.variant = n;
  sampleCache[name] = p;
  return p;
}
const getSample = (name) => sampleCache[name] ?? setSample(name, 1);

function resetSamples() {
  Object.keys(SAMPLES).forEach((name) => {
    if (sampleCache[name]?.variant !== 1) setSample(name, 1).catch(() => {});
  });
}
Object.keys(SAMPLES).forEach((name) => getSample(name).catch(() => {}));   // pripravi vnaprej

async function pickSample(name) {
  if (!edit || micBusy) return;
  cancelMicRecording();
  const mine = edit;
  mine.wanted = name;                    // ob hitrih dotikih velja zadnji
  try {
    const snd = await getSample(name);
    if (edit === mine && mine.wanted === name && !micRec && !micBusy) loadSound(snd);
  } catch (err) {
    toast("Could not load the sample");
    console.warn(err);
  }
}

// ----- Okence s šestimi različicami (Figma "primer izbire zvoka", 128:427) -----
// Številka zvok samo zaigra in označi. OK ga da na sličico in v okno zvoka, Browse odpre datoteke z naprave,
// tap ob okencu ga zapre brez spremembe. Smešni zvoki nimajo različic in se naložijo takoj.
const pickBack = $("pickBack");
const pickNums = [...document.querySelectorAll(".pick-num")];
let picker = null;                       // { name, n, src }; n = označena številka ali null (lastna datoteka)

function openPicker(name) {
  if (!edit || micBusy) return;
  cancelMicRecording();
  closePicker();
  edit.wanted = null;                    // sampel, ki se še nalaga, naj okna ne prehiti
  getSample(name).catch(() => {});
  const used = edit.sample === name && edit.raw ? variantOf.get(edit.raw) : null;   // kar lik že igra
  picker = { name, n: used ?? sampleCache[name].variant ?? null, src: null };
  for (let n = 1; n <= VARIANTS; n++) getVariant(name, n).catch(() => {});   // da številke zaigrajo takoj
  $("pick").setAttribute("aria-label", `Choose a ${name} sound`);
  drawPicker();
  pickBack.hidden = false;
}

function drawPicker() {
  pickNums.forEach((el) => {
    const on = +el.dataset.n === picker.n;
    el.classList.toggle("on", on);
    el.setAttribute("aria-pressed", on);
  });
}

function closePicker() {
  if (!picker) return;
  picker.src?.stop(Tone.immediate());
  picker = null;
  pickBack.hidden = true;
}

pickNums.forEach((el) => el.addEventListener("click", async () => {
  const mine = picker, n = +el.dataset.n;
  if (!mine) return;
  mine.n = n;
  drawPicker();
  try {
    const { raw, sr } = await getVariant(mine.name, n);
    if (picker !== mine || mine.n !== n) return;    // medtem je pritisnjena druga številka
    stopPreview();
    mine.src?.stop(Tone.immediate());
    mine.src = playBuffer(raw, sr);
  } catch (err) {
    toast("Could not load the sample");
    console.warn(err);
  }
}));

$("pickOk").addEventListener("click", () => {
  if (!picker) return;
  const { name, n } = picker;
  closePicker();
  if (n && sampleCache[name]?.variant !== n) setSample(name, n).catch(() => {});   // napako pokaže pickSample
  pickSample(name);
});
$("pickBrowse").addEventListener("click", () => { if (picker) browseFor(picker.name); });
document.addEventListener("click", (e) => {   // tudi rob zaslona ob aplikaciji
  if ([pickBack, document.body, document.documentElement].includes(e.target)) closePicker();
});

sampleEls.forEach((el) => el.addEventListener("click", () => {
  const name = el.dataset.sample;
  if (el.classList.contains("quirky")) pickSample(name);
  else openPicker(name);
}));

// ----- Presenečenje (Figma "surprise") -----
// En dotik: novi zvoki, ritem in tempo za vse tri like, predvajanje pa se takoj začne na prvi dobi.
// Posnetki z mikrofona in lastne datoteke ostanejo, zamenja se jim samo ritem. Učinki, gumbi in plošči ostanejo.
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
const shuffle = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const isOwnSound = (cut) => !!cut && !variantOf.has(cut.raw);

function surpriseSteps({ w, on }) {
  const order = w.map((x, i) => [x && Math.random() ** (1 / x - 1), i]).filter(([x]) => x).sort((a, b) => b[0] - a[0]);
  const lit = new Set(order.slice(0, randInt(on)).map(([, i]) => i));
  return w.map((_, i) => lit.has(i));
}

let surpriseGen = 0;                       // ob hitrih dotikih velja zadnji
async function surprise() {
  if (micBusy) return;
  if (micRec) { stopMicRecording(); return; }   // najprej konča snemanje in pokaže posnetek
  const gen = ++surpriseGen, reset = resetGen;
  closePicker();
  // nepotrjen lasten posnetek v oknu naj se ne izgubi
  if (edit?.raw && edit.changed && !decks[edit.r] && isOwnSound(edit)) commitEdit();

  const own = (t) => isOwnSound((t.pending ?? t).cut);
  const names = shuffle(SURPRISE.roles).map(pickOne);
  if (Math.random() < SURPRISE.quirky) {   // smešen zvok nikoli ne zamenja kicka
    names[pickOne([0, 1, 2].filter((i) => names[i] !== "kick"))] = pickOne(sampleEls.filter((el) => el.classList.contains("quirky"))).dataset.sample;
  }
  let sounds;
  try {
    sounds = await Promise.all(tracks.map((t, r) => own(t) ? null
      : getVariant(names[r], names[r] in SURPRISE.rhythm ? randInt([1, VARIANTS]) : 1)));
  } catch (err) {
    toast("Could not load the sounds");
    console.warn(err);
    return;
  }
  // medtem nov dotik, reset ali snemanje
  if (gen !== surpriseGen || reset !== resetGen || micBusy || micRec) return;

  if (edit && !decks[edit.r]) { endAudition(); stopPreview(); edit.changed = false; }
  tracks.forEach((t, r) => {
    const snd = own(t) ? null : sounds[r];   // zvok je lahko postal otrokov med nalaganjem
    const role = !snd ? "own" : names[r] in SURPRISE.rhythm ? names[r] : "quirky";
    const long = t.steps.length > STEPS, line = surpriseSteps(SURPRISE.rhythm[role]);
    // 16 korakov: druga polovica se začne enako kot prva in se drugače konča
    t.steps = long ? [...line, ...line.slice(0, STEPS / 2), ...surpriseSteps(SURPRISE.rhythm[role]).slice(STEPS / 2)] : line;
    t.div = role === "hihat" && Math.random() < SURPRISE.fast ? 16 : SURPRISE.div;
    showSteps(t);
    if (!snd) return;
    const { raw, sr, sample, notes, drum } = snd;
    queueSound(r, {
      ...cutSound(raw, sr, 0, raw.length / sr, 0, 0),
      notes, drum, cut: { raw, sr, start: 0, end: raw.length / sr, fade: 0, sample, notes, drum },
    });
  });
  setBpm(randInt(SURPRISE.bpm));
  bpmSlider.setValue(bpm, false);
  showDiv();
  startPlayback();
  tracks.forEach((t) => { t.live = null; });   // novi zvoki nastopijo skupaj, brez prehoda s starimi
  if (edit && !decks[edit.r]) openEditor(edit.r);   // okno pokaže nov zvok in ostane odprto
}
$("surprise").addEventListener("click", surprise);

// Različice shrani za delo brez povezave: ena za drugo, šele ko aplikacija že teče.
setTimeout(async () => {
  if (!navigator.serviceWorker?.controller) return;
  try {
    for (const { dataset: { sample } } of sampleEls.filter((el) => !el.classList.contains("quirky"))) {
      for (let n = 2; n <= VARIANTS; n++) {
        const url = variantUrl(sample, n);
        if (!(await caches.match(url))) await fetch(url);
      }
    }
  } catch { /* brez povezave: naložijo se kasneje */ }
}, 8000);

// Lupa = izberi mp3 ali wav z naprave. Datoteka zamenja sampel na sličici in se takoj naloži v okno.
// Ostane na napravi, nikamor se ne pošlje. Melodija z lastno datoteko igra posnetek brez tonov po korakih.
const fileInput = $("sampleFile");
let fileFor = null;
function browseFor(name) {
  if (!edit || micBusy) return;
  cancelMicRecording();
  fileFor = name;
  fileInput.value = "";                  // ista datoteka se lahko izbere še enkrat
  fileInput.click();
}
document.querySelectorAll(".find").forEach((el) => el.addEventListener("click", () => browseFor(el.dataset.find)));

// iPad: ena lupa, datoteka gre naravnost v izbran lik ali ploščo (sampli ostanejo).
$("findAny").addEventListener("click", () => browseFor(null));

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0], name = fileFor;
  if (!file) return;
  if (file.size > MAX_FILE_MB * 1e6) { toast(`The file is too big (max ${MAX_FILE_MB} MB)`); return; }
  const mine = edit, gen = resetGen;
  if (mine) mine.wanted = `${name}-datoteka`;
  let snd = null;
  try {
    const buf = await Tone.getContext().decodeAudioData(await file.arrayBuffer());
    snd = prepareSample(buf, name);
  } catch (err) {
    toast("Cannot read this file. Choose mp3 or wav.");
    console.warn(err);
    return;
  }
  if (gen !== resetGen) return;
  if (!snd) { toast("The file is silent"); return; }
  closePicker();                         // lastna datoteka je izbrana, okence ni več potrebno
  if (!name) {
    toast(file.name);
    if (mine && edit === mine && !micRec && !micBusy) loadSound({ ...snd, sample: null });
    return;
  }
  snd.drum = SAMPLES[name].drum;
  sampleRaw[name] = snd.raw;
  sampleCache[name] = Object.assign(Promise.resolve(snd), { custom: true });
  toast(file.name);
  if (mine && edit === mine && mine.wanted === `${name}-datoteka` && !micRec && !micBusy) loadSound(snd);
});

$("editRec").addEventListener("click", () => {
  if (!edit || micBusy) return;
  if (micRec) { stopMicRecording(); return; }
  edit.wanted = null;
  endAudition();
  stopPreview();
  startMicRecording(edit.r);
});

// Zvok, kot je nastavljen v oknu (glej soundOf).
function editedSound() {
  const { raw, sr, start, end, fade, sample, notes, drum } = edit;
  return {
    ...cutSound(raw, sr, start, end, fade, sample && start === 0 ? 0 : undefined),   // udarec bobna ostane oster
    notes, drum, cut: { raw, sr, start, end, fade, sample, notes, drum },
  };
}

function drawCut() {
  const { raw, dur, start, end, fade, sample } = edit;
  sampleEls.forEach((el) => el.classList.toggle("on", el.dataset.sample === sample && (sampleRaw[sample] === raw || variantOf.has(raw))));
  const wx = (sec) => (sec / dur) * CUT.waveW;                       // v roza polju
  const tip = (sec) => CUT.tipMin + (sec / dur) * (CUT.tipMax - CUT.tipMin);
  $("dimL").style.width = `${wx(start)}px`;
  $("dimR").style.width = `${CUT.waveW - wx(end)}px`;
  const f0 = wx(end - fade), f1 = wx(end);
  $("fadeShape").setAttribute("viewBox", `0 0 ${CUT.waveW} ${CUT.waveH}`);
  $("fadeShape").firstElementChild.setAttribute("points", `${f0},0 ${f1},0 ${f1},${CUT.waveH}`);
  cutEls.start.style.left = `${tip(start) - 35}px`;
  cutEls.end.style.left = `${tip(end)}px`;
  cutEls.fade.style.left = `${CUT.waveX + wx(end - fade)}px`;
  cutEls.start.setAttribute("aria-valuetext", `${start.toFixed(2)} s`);
  cutEls.end.setAttribute("aria-valuetext", `${end.toFixed(2)} s`);
  cutEls.fade.setAttribute("aria-valuetext", `fade out ${fade.toFixed(2)} s`);
}

// Premakne ročaj na čas `sec`; meje: začetek < konec, izzven znotraj izreza.
function moveCut(which, sec) {
  const e = edit;
  if (!e.raw) return;
  e.changed = true;
  e.snd = null;
  if (which === "start") e.start = Math.min(Math.max(0, sec), e.end - CUT.minSec);
  if (which === "end") e.end = Math.max(Math.min(e.dur, sec), e.start + CUT.minSec);
  if (which === "fade") e.fade = e.end - Math.min(Math.max(sec, e.start), e.end);
  e.fade = Math.min(e.fade, e.end - e.start);          // konec premaknjen levo → izzven gre z njim
  drawCut();
}

// Poslušanje, ko ritem teče: zvok iz okna se oglasi na najbližji šestnajstinki, nato na korakih
// kanala s prehodom nadomesti starega. Ob OK ostane, ob zaprtju okna se vrne stari.
function audition() {
  const t = tracks[edit.r];
  t.aud = edit.snd = editedSound();
  t.cue = true;
}

function endAudition() {
  if (decks[edit.r]) return;
  const t = tracks[edit.r];
  t.aud = null;
  t.cue = false;
}

// Ko ritem stoji: izrezani del zaigra takoj, skozi kanal (ADSR, višina, efekti) – tako, kot bo zvenel v ritmu.
// Melodija zaigra svojih osem tonov. Ustavi se le prejšnji predogled, ritem igra naprej.
let pv = { voice: null, src: null, timer: 0 };
function stopPreview() {
  clearTimeout(pv.timer);
  if (pv.src && pv.voice.src === pv.src) releaseVoice(pv.voice, Tone.immediate());
  pv.deck?.stop(Tone.immediate());
  pv = { voice: null, src: null, timer: 0 };
}

// iPad: vsaka sprememba v urejevalniku takoj velja za izbran lik ali ploščo (lik na naslednjem koraku).
function commitEdit() {
  const { r } = edit;
  const snd = (edit.snd = editedSound());
  edit.changed = false;
  if (decks[r]) loadDeck(r, snd);
  else queueSound(r, snd);
}

function playCut() {
  if (!edit?.raw || micRec || micBusy) return;
  stopPreview();
  if (isIpad()) {
    if (edit.changed) commitEdit();
    if (!decks[edit.r] && transport.state !== "started") previewCut();
    return;
  }
  if (decks[edit.r]) { previewCut(); return; }   // za ploščo: surov zvok takoj, ritem igra naprej
  if (transport.state === "started") { audition(); return; }
  previewCut();
}

// Zaigra izrezani del skozi kanal (ADSR, višina, efekti); plošča zaigra surov zvok.
function previewCut() {
  stopPreview();
  if (decks[edit.r]) {
    const { data, sr } = deckSound(editedSound(), !!decks[edit.r].ch?.on.nazaj);
    pv.deck = playBuffer(data, sr);
    return;
  }
  const t = { ...tracks[edit.r], ...soundOf(editedSound()) };
  const buf = t.on.nazaj ? t.rev : t.fwd;
  const play = (i) => {
    const note = MIDI_ROOT + (t.notes ? t.notes[i] : 0);
    pv.voice = trigger(t, Tone.immediate(), { note, duration: t.notes ? 0.22 : soundLength(t, buf, note) });
    pv.src = pv.voice?.src;              // brez glasu, kadar zvok igra kot oblak zrn
    if (t.notes && i + 1 < t.notes.length) pv.timer = setTimeout(play, 240, i + 1);
  };
  play(0);
}

Object.entries(cutEls).forEach(([which, el]) => {
  let grab = 0;
  // pika na zaslonu → pika v oknu (aplikacija je povečana s scale())
  const localX = (e) => {
    const box = editorEl.getBoundingClientRect();
    return ((e.clientX - box.left) / box.width) * DESIGN.w;
  };
  const toSec = (x) => which === "fade"
    ? ((x - CUT.waveX) / CUT.waveW) * edit.dur
    : ((x - CUT.tipMin) / (CUT.tipMax - CUT.tipMin)) * edit.dur;
  const handleX = () => {
    const e = edit;
    if (which === "fade") return CUT.waveX + ((e.end - e.fade) / e.dur) * CUT.waveW;
    return CUT.tipMin + ((which === "start" ? e.start : e.end) / e.dur) * (CUT.tipMax - CUT.tipMin);
  };
  el.addEventListener("pointerdown", (e) => {
    if (!edit?.raw || micRec) return;
    el.setPointerCapture(e.pointerId);
    grab = handleX() - localX(e);                      // ročaj ne skoči pod prst
    el.classList.add("drag");
  });
  el.addEventListener("pointermove", (e) => {
    if (edit && el.hasPointerCapture(e.pointerId)) moveCut(which, toSec(localX(e) + grab));
  });
  const end = (e) => {
    if (!el.classList.contains("drag")) return;
    el.classList.remove("drag");
    if (e.type === "pointerup") playCut();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("keydown", (e) => {
    if (!edit?.raw || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const d = (e.key === "ArrowLeft" ? -1 : 1) * CUT.keyStep * edit.dur;
    const now = which === "fade" ? edit.end - edit.fade : edit[which];
    moveCut(which, now + d);
  });
  el.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow")) playCut(); });
});

$("editWave").addEventListener("click", playCut);    // tap na sliko = poslušaj

$("cutOk").addEventListener("click", () => {
  if (!edit || micBusy) return;
  if (micRec) { stopMicRecording(); return; }   // najprej konča snemanje in pokaže posnetek
  if (isIpad()) { if (edit.raw) previewCut(); return; }   // iPad: zvok že velja, OK ga samo zaigra
  const { r, changed, raw } = edit;
  const snd = raw && changed ? edit.snd ?? editedSound() : null;
  closeEditor();
  if (decks[r]) { if (snd) loadDeck(r, snd); return; }
  if (snd) queueSound(r, snd);
  select(r);
});

// Okno je čez cel zaslon; tap na prazen prostor pod OK ga zapre brez spremembe.
editorEl.addEventListener("click", (e) => {
  if (e.target !== editorEl) return;
  const box = editorEl.getBoundingClientRect();
  if ((e.clientY - box.top) / box.height > 668 / DESIGN.h) closeEditor();
});

// ================= DJ okno: dve plošči za praskanje =================
// Figma, okvir 76:152. Plošči se vrtita sami in ponavljata zvok v taktu z ritmom. Prst ploščo ustavi
// ali z njo praska; ko jo spusti, se vrti naprej in se na začetku zanke spet ujame s taktom.
// A in B ob plošči odpreta okno zvoka, cue vrne ploščo na začetek. Plošči igrata tudi v glavnem oknu,
// tam ju izbereš na gumbu z dvema ploščama in nanju vklopiš efekte, filter ali feedback.
const TURN_BEATS = 2;                    // en obrat plošče = dve dobi, zato se z bpm vrti hitreje
const HAND_TURN_SEC = 1.8;               // obrat z roko premakne toliko zvoka (33⅓ obratov), enako v deck-worklet.js
const TICKS_PER_BEAT = 4;
const LOOP_TRIM = 0.15;                  // za toliko dobe je zvok lahko daljši od zanke (konec se odreže)
const NOTE_SEC = 0.225;                  // približna dolžina tona melodije, zaokrožena na takt
const DECK_KNOBS = ["filter", "feedback"];
const DJ_HINT = "Tap A or B to load a sound";
// div = ročno izbrana hitrost (1/1 … 1/16); null = dolžina zanke se prilagodi dolžini zvoka
// origin = šestnajstinka, kjer se zanka začne; from = od katere šestnajstinke velja usklajevanje
const makeDeck = (id) => ({
  id, el: $("deck" + id), node: null, ch: null, snd: null, cut: null,
  dur: 0, beats: 1, div: null, origin: 0, from: 0, angle: 0, shown: null,
});
const decks = { A: makeDeck("A"), B: makeDeck("B") };
const djEl = $("dj"), xfadeEl = $("xfade");
const pickEls = [...document.querySelectorAll(".pick")];
let decksReady = null;
let lastTick = { n: 0, time: 0 };        // nazadnje načrtovana šestnajstinka in njen čas

function loadDecks() {
  const ctx = Tone.getContext();
  decksReady ??= ctx.rawContext.audioWorklet.addModule("deck-worklet.js?v=2").then(() => {
    Object.values(decks).forEach((d) => {
      d.node = ctx.createAudioWorkletNode("deck", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
      d.node.port.onmessage = (e) => Object.assign(d, e.data);
      Tone.connect(d.node, silent);      // dokler ni zvoka, plošča vrti samo sliko
    });
    tempoDecks();
  });
  return decksReady;
}
loadDecks().catch((err) => console.warn(err));

const deckSend = (id, type, more) => decks[id].node?.port.postMessage({ type, ...more });

// Plošča se vrti, ko je odprto DJ okno ali ko ima zvok in ritem ni ustavljen; med urejanjem miruje.
function refreshDecks() {
  for (const id in decks) {
    const on = isIpad() ? !stopped : (!djEl.hidden || (!!decks[id].cut && !stopped)) && edit?.r !== id;
    deckSend(id, "motor", { on });
    if (stopped) deckSend(id, "free");   // brez ritma se zanka vrti sama zase
  }
}

// Zanka = 1 ali 2 dobi, daljši zvok pa dobi cele takte (4, 8, 12 … dob). Višina zvoka se s tempom ne spremeni.
// Ročno izbrana hitrost je kot pri likih: zvok se oglasi na vsak korak (1/1 = takt … 1/16 = četrt dobe), daljši se
// prekine; pri melodiji ima vsak ton svoj korak.
function tempoDecks() {
  const beat = 60 / bpm;
  for (const id in decks) {
    const d = decks[id];
    if (d.snd?.notes) {                  // toni melodije padejo na takt, zato se s tempom izpišejo znova
      clearTimeout(d.timer);
      if (d.noteBpm !== bpm) d.timer = setTimeout(() => fillDeck(id, true), 120);
    }
    const need = d.dur / beat - LOOP_TRIM;
    d.beats = d.div ? (4 / d.div) * (d.snd?.notes?.length ?? 1)
      : need <= 1 ? 1 : need <= 2 ? 2 : Math.ceil(need / 4) * 4;
    deckSend(id, "tempo", { loop: d.beats * beat, turn: TURN_BEATS * beat });
  }
  if (selected in decks) showDiv();
}

// Hitrost, ki jo kaže rdeč gumb; pri samodejni zanki tista, ki ji ustreza (daljše zanke nimajo gumba).
function deckDiv(id) {
  const d = decks[id];
  return !d.snd ? null : d.div ?? (4 / d.beats) * (d.snd.notes?.length ?? 1);
}

// Rdeči gumbi 1/1 … 1/16. Ponoven dotik izbranega gumba vrne samodejno dolžino (cel zvok).
function setDeckDiv(id, div) {
  const d = decks[id];
  if (!d.snd) { toast(DJ_HINT); return; }
  d.div = d.div === div ? null : div;
  d.ch.div = d.div ?? DEFAULT_DIV;       // odmev in feedback sledita hitrosti
  updateTiming(d.ch);
  if (d.snd.notes) fillDeck(id, true);   // toni melodije se izpišejo na nove korake
  else tempoDecks();
  toast(`deck ${id}: ${d.div ? `1/${d.div}` : "whole sound"}`);
}

// Kliče skupna ura na vsako šestnajstinko, 0,2 s vnaprej.
function syncDecks(now, time) {
  lastTick = { n: now, time };
  for (const id in decks) {
    const d = decks[id];
    if (now < d.from || (now - d.origin) % (d.beats * TICKS_PER_BEAT)) continue;
    deckSend(id, "sync", { time, angle: ((now - d.origin) / (TICKS_PER_BEAT * TURN_BEATS)) % 1 });
  }
}

// Oktava plošče deluje kot pri likih: bobni so višji in krajši, drugi zvoki ohranijo dolžino in s tem takt.
function shiftOctave(x, sr, octave, drum) {
  return shiftPitch(x, sr, 12 * octave, !drum && PITCH_MODE === "grain");
}

function deckOctave(id, dir) {
  const d = decks[id];
  if (!d.snd) { toast(DJ_HINT); return; }
  const o = Math.max(-OCTAVES, Math.min(OCTAVES, d.ch.octave + dir));
  if (o === d.ch.octave) { toast(o > 0 ? "Highest octave (C7)" : "Lowest octave (C1)"); return; }
  d.ch.octave = o;
  fillDeck(id, true);                    // plošča se vrti naprej, zvok se zamenja brez klika
  if (selected !== id) select(id);
  toast(`deck ${id}: C${4 + o}`);
}

// Zvok za ploščo, naprej ali obrnjen, v izbrani oktavi. Melodija se izpiše kot osem tonov v taktu.
function deckSound({ fwd, rev, notes, drum }, backwards, octave = 0, div = null) {
  const buf = backwards ? rev : fwd;
  const sr = buf.sampleRate;
  const x = shiftOctave(buf.getChannelData(0), sr, octave, drum);
  if (!notes) return { data: x.slice(), sr };
  const grid = 15 / bpm;
  const step = Math.round((div ? (grid * 16) / div : grid * Math.pow(2, Math.round(Math.log2(NOTE_SEC / grid)))) * sr);
  const data = new Float32Array(step * notes.length), edge = Math.round(sr * 0.01);
  notes.forEach((note, n) => {
    const k = Math.pow(2, note / 12);
    for (let i = 0; i < step; i++) {
      const p = i * k, j = Math.floor(p);
      if (j + 1 >= x.length) break;
      data[n * step + i] = (x[j] + (x[j + 1] - x[j]) * (p - j)) * Math.min(1, (step - i) / edge);
    }
  });
  return { data, sr };
}

function playBuffer(data, sr) {
  const buf = Tone.getContext().createBuffer(1, data.length, sr);
  buf.copyToChannel(data, 0);
  return new Tone.ToneBufferSource(buf).connect(masterBus).start(Tone.immediate());
}

// Pošlje zvok plošči. keep = zamenja zvok sredi vrtenja (rewind, nov tempo melodije),
// sicer se nov zvok začne na naslednji dobi.
function fillDeck(id, keep) {
  const d = decks[id];
  if (!d.snd) return;
  const { data, sr } = deckSound(d.snd, !!d.ch.on.nazaj, d.ch.octave, d.div);
  d.dur = data.length / sr;
  d.noteBpm = bpm;
  const running = transport.state === "started";
  if (!keep && running) d.origin = d.from = Math.ceil(tick / TICKS_PER_BEAT) * TICKS_PER_BEAT;
  deckSend(id, "load", { data, sr, keep, wait: running });
  tempoDecks();
}

async function loadDeck(id, snd) {
  const d = decks[id], gen = resetGen;
  try { await loadDecks(); } catch { toast("This browser cannot play the decks"); return; }
  if (gen !== resetGen) return;
  if (!d.ch) {                           // kanal z efekti nastane ob prvem zvoku
    d.ch = makeTrack(id);
    updateTiming(d.ch);
    Tone.connect(d.node, d.ch.input);
    setXfade(+xfadeEl.value);
  }
  if (d.cut?.raw !== snd.cut?.raw) {      // nov zvok začne s samodejno dolžino, drugačen rez istega zvoka jo ohrani
    d.div = null;
    d.ch.div = DEFAULT_DIV;
    updateTiming(d.ch);
  }
  Object.assign(d, { snd, cut: snd.cut });
  d.ch.fwd = snd.fwd;
  d.el.classList.remove("empty");
  fillDeck(id, false);
  refreshDecks();
  select(id);
}

function clearDecks() {
  Object.values(decks).forEach((d) => {
    clearTimeout(d.timer);
    Object.assign(d, { snd: null, cut: null, dur: 0, div: null });
    d.el.classList.add("empty");
    deckSend(d.id, "clear");
    if (!d.ch) return;
    Object.assign(d.ch, defaults(), { fwd: null });
    DECK_KNOBS.forEach((k) => applyKnob(d.ch, k));
    EFFECTS.forEach((name) => applyEffect(d.ch, name));
  });
  xfadeEl.setValue(0.5, false);
  xfadeVEl.setValue(0.5, false);
  for (const id in deckVolEls) { deckVol[id] = FADER_UNITY; deckVolEls[id].setValue(FADER_UNITY, false); }
  setXfade(0.5);
  refreshDecks();
}

// Krivulja enake moči: na sredini slišiš obe plošči. Tone.immediate() = brez zamika 0,2 s, ki ga uporablja ritem.
// Glasnost plošče (drsnik nad njo) in crossfader se zmnožita.
let xfadePos = 0.5;
const deckVol = { A: FADER_UNITY, B: FADER_UNITY };
function setXfade(v) {
  xfadePos = v;
  const gain = { A: Math.cos((v * Math.PI) / 2), B: Math.sin((v * Math.PI) / 2) };
  for (const id in decks) decks[id].ch?.fader.gain.rampTo(gain[id] * faderGain(deckVol[id]), 0.01, Tone.immediate());
}
// iPad ima pokončen drsnik (zgoraj A): vrednost je obrnjena, oba drsnika kažeta isto.
const xfadeVEl = $("xfadeV");
xfadeEl.addEventListener("input", (e) => { setXfade(+e.target.value); xfadeVEl.setValue(1 - e.target.value, false); });
xfadeVEl.addEventListener("input", (e) => { setXfade(1 - e.target.value); xfadeEl.setValue(1 - e.target.value, false); });
onDoubleTap(xfadeEl, () => xfadeEl.setValue(0.5, true));
onDoubleTap(xfadeVEl, () => xfadeVEl.setValue(0.5, true));
const deckVolEls = { A: $("volA"), B: $("volB") };
for (const id in deckVolEls) {
  const el = deckVolEls[id];
  el.addEventListener("input", (e) => {
    deckVol[id] = +e.target.value;
    setXfade(xfadePos);
    toast(`volume deck ${id}: ${dbText(faderGain(deckVol[id]))}`, 900);
  });
  onDoubleTap(el, () => el.setValue(FADER_UNITY, true));
}

// Gumb z dvema ploščama: prazna plošča odpre DJ okno, plošča z zvokom se izbere, dva hitra dotika odpreta okno.
pickEls.forEach((el) => {
  const id = el.dataset.deck;
  let last = 0;
  el.addEventListener("click", () => {
    const now = performance.now(), double = now - last < DOUBLE_TAP_MS;
    last = double ? 0 : now;
    if (double || !decks[id].cut) { openDj(); return; }
    select(id);
    toast(`deck ${id} – double-tap to open`, 1400);
  });
});

function drawDecks() {
  if (djEl.hidden) return;
  Object.values(decks).forEach((d) => {
    if (d.angle === d.shown) return;
    d.shown = d.angle;
    d.el.style.transform = `rotate(${d.angle * 360}deg)`;
  });
  requestAnimationFrame(drawDecks);
}

async function openDj() {
  if (!djEl.hidden) return;
  djEl.hidden = false;
  appEl.classList.add("dj");
  toastEl.classList.remove("show");      // obvestilo iz glavnega okna tu ne velja več
  if (stopped) openGate();               // plošči lahko igrata tudi brez ritma
  drawDecks();
  if (!decks.A.cut && !decks.B.cut) toast(DJ_HINT, 4000);
  try { await loadDecks(); } catch { toast("This browser cannot play the decks"); return; }
  refreshDecks();
}

function closeDj() {
  djEl.hidden = true;
  appEl.classList.remove("dj");
  for (const id in decks) deckSend(id, "release");
  refreshDecks();                        // plošči z zvokom se vrtita naprej
}

$("djBack").addEventListener("click", closeDj);

// Cue velja takoj; zanka se odslej začenja na šestnajstinki, ki je najbližja dotiku.
function cueDeck(id) {
  const d = decks[id];
  const sixteenth = 15 / bpm;
  d.origin = Math.round(lastTick.n + (Tone.immediate() - lastTick.time) / sixteenth);
  d.from = d.origin + 1;
  deckSend(id, "cue");
}

for (const id in decks) {
  const d = decks[id], el = d.el;
  let finger = null, last = 0;
  // kot prsta okoli sredine (v obratih); vrtenje kroga sredine ne premakne
  const angleAt = (e) => {
    const box = el.getBoundingClientRect();
    const x = e.clientX - (box.left + box.right) / 2, y = e.clientY - (box.top + box.bottom) / 2;
    // čisto na sredini je kot nezanesljiv: premik se ne šteje
    return Math.hypot(x, y) < box.width * 0.05 ? null : Math.atan2(y, x) / (2 * Math.PI);
  };
  el.classList.add("empty");
  el.addEventListener("pointerdown", (e) => {
    if (finger !== null || e.button > 0) return;
    if (!d.cut) toast(DJ_HINT);
    finger = e.pointerId;
    last = angleAt(e);
    el.setPointerCapture(finger);
    el.classList.add("held");
    deckSend(id, "hold");
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId !== finger) return;
    const now = angleAt(e);
    if (now !== null && last !== null) {
      const turn = now - last - Math.round(now - last);     // najkrajša pot, tudi čez ničlo
      deckSend(id, "move", { sec: turn * HAND_TURN_SEC });
    }
    last = now;
  });
  const letGo = (e) => {
    if (e.pointerId !== finger) return;
    finger = null;
    el.classList.remove("held");
    deckSend(id, "release");
  };
  ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) => el.addEventListener(ev, letGo));

  $("load" + id).addEventListener("click", () => (isIpad() ? select(id) : openEditor(id)));
  // pointerdown: odziv takoj in tudi, ko drug prst že drži ploščo
  $("cue" + id).addEventListener("pointerdown", () => cueDeck(id));
}

// ================= Okno grain: zvok, razbit na zrna =================
// Figma, okvira 117:2 (telefon) in 117:89 (iPad). Prst na polju: levo–desno = mesto v zvoku, gor–dol = višina.
// Dotik zrna vklopi: dokler prst drži, zvok lebdi na izbranem mestu, potem lik igra zrna od tam v ritmu.
// Dvojni dotik zrna izklopi in lik igra spet cel zvok.
const grainEl = $("grain"), grainPad = $("grainPad"), grainRecBtn = $("grainRec"), grainBtn = $("grainOpen");
const grainKnobEls = Object.fromEntries(Object.entries(GRAIN_KNOBS).map(([k, v]) => [k, $(v.el)]));
const grainData = new WeakMap();         // posnetek → { key, levels }
let grainReady = null, grainKey = 0, grainFinger = null;

function loadGrains() {
  grainReady ??= Tone.getContext().rawContext.audioWorklet.addModule("grain-worklet.js?v=1").then(() => tracks.forEach((t) => {
    t.grainNode = Tone.getContext().createAudioWorkletNode("grains", {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { maxGrains: MAX_GRAINS },
    });
    t.grainKeys = new Set();             // zvoki, ki jih ima vozlišče že naložene
    Tone.connect(t.grainNode, t.input);
    sendGrainKnobs(t);
  }));
  return grainReady;
}

function sendGrainKnobs(t) { t.grainNode?.port.postMessage({ type: "knobs", knobs: t.grain.knobs }); }

// Vrne ključ zvoka, če je vozlišče nanj pripravljeno; sicer ga začne pripravljati v ozadju.
function grainSound({ r }, buf, ready) {
  const t = tracks[r];
  if (!buf || !t?.grainNode) return null;
  let d = grainData.get(buf);
  const send = () => {
    if (!t.grainKeys.has(d.key)) {
      t.grainNode.port.postMessage({ type: "load", key: d.key, levels: d.levels, sr: buf.sampleRate });
      t.grainKeys.add(d.key);
      if (t.grainKeys.size > 4) t.grainKeys.delete(t.grainKeys.values().next().value);   // enako kot MAX_SOUNDS
    }
    ready?.(d.key);
  };
  if (d?.levels) { send(); return d.key; }
  if (!d) {
    grainData.set(buf, (d = { key: ++grainKey, levels: null, waiting: [] }));
    const done = (levels) => { d.levels = levels; d.waiting.splice(0).forEach((fn) => fn()); };
    if (shiftWorker) {
      const id = ++shiftId;
      shiftJobs.set(id, done);
      shiftWorker.postMessage({ id, x: buf.getChannelData(0), levels: true });
    } else setTimeout(() => done(grainLevels(buf.getChannelData(0).slice())));
  }
  d.waiting.push(send);
  return null;
}

// Udarec v ritmu kot oblak zrn. false = zrna še niso pripravljena, zaigra navaden zvok.
function grainHit(t, buf, time, { note, velocity, duration, gain }) {
  if (grainFinger?.r === t.r) return true;   // pod prstom zvok že teče
  const key = grainSound(t, buf);
  if (!key) return false;
  const k = t.knobs;
  t.grainNode.port.postMessage({
    type: "hit", key, time, at: t.grain.at, dur: duration, pitch: semitones(t, note) + t.grain.pitch,
    gain: velocity * (gain[0] + gain[1]) / 2,
    a: expTime(k.attack, KNOBS.attack), d: expTime(k.decay, KNOBS.decay), s: k.sustain, r: expTime(k.release, KNOBS.release),
  });
  return true;
}

function showGrain() {
  const t = tracks[lastTrack], g = t.grain;
  grainBtn.classList.toggle("on", !(selected in decks) && g.on);
  grainEl.classList.toggle("on", g.on);
  if (!appEl.classList.contains("graining")) return;
  for (const k in grainKnobEls) grainKnobEls[k].setValue(g.knobs[k], false);
  drawGrainWave(t);
}

// Zvok na zelenem polju; nov zvok velja že, ko še čaka na svoj korak.
function grainBuf(t) { const s = t.pending ?? t; return t.on.nazaj ? s.rev : s.fwd; }

// Slika zvoka; izbrano mesto je rdeča črtica, kadar so zrna vklopljena.
const GRAIN_INSET = 18;                  // rob polja, da prst doseže tudi začetek in konec zvoka
let grainWave = { buf: null, bars: 0, tops: [] };
function drawGrainWave(t) {
  const buf = grainBuf(t), c = grainPad.querySelector("canvas"), g = c.getContext("2d");
  const w = grainPad.clientWidth, h = grainPad.clientHeight, bars = Math.floor((w - 2 * GRAIN_INSET) / 4);
  Object.assign(c, { width: w * 2, height: h * 2 });
  g.scale(2, 2);
  if (!buf || bars < 1) return;
  if (grainWave.buf !== buf || grainWave.bars !== bars) {
    const x = buf.getChannelData(0), n = x.length / bars;
    const tops = Array.from({ length: bars }, (_, b) => {
      let top = 0;
      for (let i = Math.floor(b * n); i < (b + 1) * n && i < x.length; i++) top = Math.max(top, Math.abs(x[i]));
      return top;
    });
    const most = Math.max(...tops, 1e-6);
    grainWave = { buf, bars, tops: tops.map((v) => v / most) };
  }
  const here = t.grain.on ? Math.round(t.grain.at * (bars - 1)) : -1;
  grainWave.tops.forEach((v, b) => {
    const s = b === here ? h * 0.9 : Math.max(2, v * h * 0.8);
    g.fillStyle = b === here ? "#ff0000" : "#000";
    g.fillRect(GRAIN_INSET + b * 4 + 1, (h - s) / 2, 2, s);
  });
}

async function openGrain() {
  if (appEl.classList.contains("graining")) return;
  if (!isIpad() || selected in decks) select(lastTrack);   // zrna delujejo na like
  grainEl.inert = false;
  grainEl.classList.add("open");
  appEl.classList.add("graining");
  showGrain();
  fitKnobs();
  const t = tracks[lastTrack];
  toast(grainBuf(t) ? `grain: ${NAMES[lastTrack]}` : "Record or add a sound first", 2500);
  try { await loadGrains(); } catch (err) { toast("This browser cannot play grains"); console.warn(err); return; }
  grainSound(t, grainBuf(t));
}

function closeGrain() {
  releaseGrain();
  clearTimeout(grainRecTimer);
  grainRecTimer = 0;
  if (micRec?.grain) cancelMicRecording();
  grainEl.inert = true;
  grainEl.classList.remove("open");
  appEl.classList.remove("graining");
}

// Na iPadu isti gumb odpre okno; zapre ga puščica navzdol.
grainBtn.addEventListener("click", openGrain);
$("grainBack").addEventListener("click", closeGrain);

// Rdeč gumb: en dotik posname zvok z mikrofonom v izbran lik, dva hitra dotika začneta snemati skladbo.
// Med snemanjem (zvoka ali skladbe) ga en dotik ustavi.
let grainRecTimer = 0;
grainRecBtn.addEventListener("click", () => {
  if (micRec) { stopMicRecording(); return; }
  if (mixRec) { toggleMix(); return; }
  if (micBusy) return;
  if (grainRecTimer) {
    clearTimeout(grainRecTimer);
    grainRecTimer = 0;
    toggleMix();
    toast("Recording the song – tap to stop", 3000);
    return;
  }
  grainRecTimer = setTimeout(() => {     // počaka, ali pride še drugi dotik
    grainRecTimer = 0;
    if (isIpad()) stopPreview();
    startMicRecording(lastTrack, true);
  }, DOUBLE_TAP_MS);
});

// Telefon: okno zvoka (kick, synth …); po OK se vrne v okno grain.
$("grainAdd").addEventListener("click", () => {
  if (micBusy) return;
  clearTimeout(grainRecTimer);
  grainRecTimer = 0;
  cancelMicRecording();
  releaseGrain();
  openEditor(lastTrack);
});

for (const k in grainKnobEls) {
  const el = grainKnobEls[k];
  el.addEventListener("input", (e) => {
    const t = tracks[lastTrack];
    t.grain.knobs[k] = +e.target.value;
    sendGrainKnobs(t);
    toast(GRAIN_KNOBS[k].text(t.grain.knobs[k]), 1200);
  });
  onDoubleTap(el, () => el.setValue(GRAIN_KNOBS[k].def, true));
}

function moveGrain(e) {
  const t = tracks[grainFinger.r], g = t.grain, box = grainPad.getBoundingClientRect();
  const edge = GRAIN_INSET * (box.width / grainPad.offsetWidth);
  const part = (v, from, size) => Math.min(1, Math.max(0, (v - from - edge) / (size - 2 * edge)));
  g.at = part(e.clientX, box.left, box.width);
  g.pitch = Math.round((1 - 2 * part(e.clientY, box.top, box.height)) * GRAIN_PITCH);   // poltoni: vedno ubrano
  drawGrainWave(t);
  grainSound(t, grainBuf(t), (key) => {
    if (grainFinger?.r !== t.r) return;
    t.grainNode.port.postMessage({ type: "finger", key, at: g.at, pitch: semitones(t, MIDI_ROOT) + g.pitch });
  });
}

function releaseGrain() {
  if (!grainFinger) return;
  tracks[grainFinger.r].grainNode?.port.postMessage({ type: "release" });
  grainFinger = null;
}

let grainTap = 0;
grainPad.addEventListener("pointerdown", (e) => {
  if (grainFinger || e.button > 0) return;
  const t = tracks[lastTrack], now = performance.now();
  if (!grainBuf(t)) { toast("Record or add a sound first"); return; }
  if (!t.grainNode) return;
  const double = now - grainTap < DOUBLE_TAP_MS;
  grainTap = double ? 0 : now;
  if (double) {
    t.grain.on = false;
    t.grainNode.port.postMessage({ type: "stop" });
    showGrain();
    toast(`grain ${NAMES[t.r]}: off`);
    return;
  }
  if (stopped) openGate();               // zrna pod prstom igrajo tudi brez ritma
  if (!t.grain.on) toast(`grain ${NAMES[t.r]}: on – double-tap to turn off`, 3000);
  t.grain.on = true;
  grainFinger = { id: e.pointerId, r: t.r };
  grainPad.setPointerCapture(e.pointerId);
  moveGrain(e);
  grainBtn.classList.add("on");
  grainEl.classList.add("on");
});
grainPad.addEventListener("pointermove", (e) => { if (e.pointerId === grainFinger?.id) moveGrain(e); });
["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) =>
  grainPad.addEventListener(ev, (e) => { if (e.pointerId === grainFinger?.id) releaseGrain(); }));

// ================= Reset =================
// Pobriše posnetke in vrne vse nastavitve vseh treh zvokov na začetek; prekine snemanje.
$("reset").addEventListener("click", () => {
  resetGen++;
  closeEditor();
  releaseGrain();
  clearDecks();
  resetSamples();
  closeMic();
  if (mixRec) {
    mixRec = null;
    mixTap.stop();
    mixBtns.forEach((b) => b.classList.remove("recording"));
  }
  micBusy = false;

  tracks.forEach((t, r) => {
    stopAll(t);
    Object.assign(t, soundOf({ fwd: null, rev: null }), { pending: null, prev: null, cur: null, aud: null, live: null, fade: null, cue: false });
    Object.assign(t, defaults());
    t.step = 0;
    showSteps(t);
    showRandom(t);
    t.els.vol.setValue(FADER_UNITY, false);
    t.fader.gain.rampTo(faderGain(FADER_UNITY), 0.03);
    for (const k in KNOBS) applyKnob(t, k);
    EFFECTS.forEach((name) => applyEffect(t, name));
    sendGrainKnobs(t);
    updateTiming(t);
    shapeEls[r].classList.remove("recording", "has-sound", "selected");
    movePlayhead(t, 0);
  });
  showPage(0);
  setBpm(BPM.def);
  startPlayback();                       // po resetu začne znova (prazno)
  select(0);
  [recTimer, ...mixTimers].forEach((el) => { el.textContent = "00:00:00"; });
  refreshRows();
  toast("Everything cleared");
});

// ================= Števci časa =================
function fmt(ms) {
  const cs = Math.floor(ms / 10);
  return [Math.floor(cs / 6000), Math.floor(cs / 100) % 60, cs % 100].map((n) => String(n).padStart(2, "0")).join(":");
}

let rafOn = false;
function tickTimers() {
  if (rafOn) return;
  rafOn = true;
  const loop = () => {
    const now = performance.now();
    if (micRec) {
      recTimer.textContent = editTimer.textContent = fmt(Math.min(now - micRec.t0, MAX_REC_SEC * 1000));
      if (micRec.grain) $("grainTimer").textContent = recTimer.textContent;
    }
    if (mixRec) mixTimers.forEach((el) => { el.textContent = fmt(now - mixRec.t0); });
    if (micRec || mixRec) requestAnimationFrame(loop);
    else rafOn = false;
  };
  requestAnimationFrame(loop);
}

// ================= Velikost zaslona (telefon, iPad) =================
// Dizajn povečamo, kolikor dopušča zaslon, in ga sredinimo. Drsniki in gumbi merijo pot prsta
// v zaslonskih pikah, zato jim občutljivost zmanjšamo za isti faktor – ročaj ostane pod prstom.
// Ležeč iPad (ali širok zaslon računalnika) dobi postavitev z vsem na eni strani.
const draggables = [bpmSlider, xfadeEl, xfadeVEl, ...Object.values(deckVolEls), ...Object.values(knobEls), ...Object.values(grainKnobEls), ...tracks.map((t) => t.els.vol)];
function useLayout(ipad) {
  if (isIpad() === ipad) return;
  closeEditor();
  closeDj();
  closeGrain();
  appEl.classList.remove("editing", "dj");
  appEl.classList.toggle("ipad", ipad);
  const l = ipad ? LAYOUTS.ipad : LAYOUTS.phone;
  Object.assign(DESIGN, { w: l.w, h: l.h });
  Object.assign(CUT, l.cut);
  djEl.hidden = !ipad;                   // na iPadu sta plošči vedno na strani
  tracks.forEach((t) => Object.assign(t.els.vol, ipad ? { width: 260, ditchlength: 255 } : { width: 237, ditchlength: 232 }));
  if (ipad) drawDecks();
  refreshDecks();
  select(selected);                      // na iPadu odpre urejevalnik izbranega zvoka
}

function fitToScreen() {
  const vv = window.visualViewport;
  const w = vv ? vv.width : innerWidth, h = vv ? vv.height : innerHeight;
  useLayout(w > h && Math.min(w, h) >= IPAD_MIN_SIDE);
  const s = Math.max(0.4, Math.min(w / DESIGN.w, h / DESIGN.h));
  appEl.style.transform = `scale(${s})`;
  scale = s;
  fitKnobs();
}
// Gumbi merijo pot prsta v zaslonskih pikah: občutljivost glede na dejansko velikost na zaslonu.
let scale = 1;
function fitKnobs() {
  draggables.forEach((el) => {
    const shown = el.getBoundingClientRect().width;
    el.sensitivity = shown && el.offsetWidth ? el.offsetWidth / shown : 1 / scale;
  });
}
fitToScreen();
addEventListener("resize", fitToScreen);
if (window.visualViewport) visualViewport.addEventListener("resize", fitToScreen);

select(0);
refreshRows();

// ================= PWA =================
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// Samo za preizkušanje (naslov s ?test): window.__rhythm.loadTestTone(0)
if (new URLSearchParams(location.search).has("test")) {
  window.__rhythm = {
    tracks, decks, select, cueDeck, toggleMix, mixTap: () => mixTap, loadDeck, clipper, trigger, noteOn, noteOff, prepareRecording, queueSound, undoSound, reverb, cutSound, openEditor, loadSound, moveCut, getSample, getPicker: () => picker, stepSeconds, setBpm, transport, getEdit: () => edit,
    async loadTestTone(r, freq = 220 * (r + 1)) {
      const sr = Tone.getContext().sampleRate;
      const data = new Float32Array(Math.round(sr * 0.4));
      for (let i = 0; i < data.length; i++) data[i] = 0.05 * Math.sin((2 * Math.PI * freq * i) / sr) * Math.exp(-i / (sr * 0.15));
      const cut = prepareRecording(data, sr);
      const snd = soundOf({ ...cutSound(cut.raw, sr), cut });
      Object.assign(tracks[r], snd, { cur: snd });
      shapeEls[r].classList.add("has-sound");
      select(r);
      refreshRows();
    },
  };
}
