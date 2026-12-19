// js/audio.js — A (audio). Original music + SFX for "US States Puzzles & Games", synthesized live with Web Audio.
// No files, no samples, works offline. Tiny lookahead step sequencer (setTimeout + AudioContext time).
// Engine core (voices, buses, limiter, reverb, unlock) comes from the sibling liam-marble-race engine.
//
//   audio.unlock()            create/resume the shared AudioContext (call from a user gesture; iOS)
//   audio.playMusic(name)     'menu' | 'quiz' | 'alaska' | 'texas' | 'california' | 'creator' ('games' = menu)
//                             crossfades (~0.6 s); the theme already playing is a no-op
//   audio.stopMusic()
//   audio.sfx(name, opts)     see SFX below / CONTRACT.md. Unknown names are silent no-ops.
//   audio.setTimeWarp(k)      game time scale 0.25..1 (1 = normal): slow-mo muffles the music
//   audio.setMusicOn(b) / setSfxOn(b) / setMusicVolume(v) / setSfxVolume(v)   (0..1; the store persists them)
//   audio.ctx, audio.sfxBus, audio.playing, audio.musicOn, audio.sfxOn   (uisfx.js uses ctx/sfxBus/playing)
//   audio.pauseMusic() / resumeMusic()   optional: freeze the sequencer
//
// Signal flow:
//   music voices → theme mix → theme fade ─→ music bus → TAPE (soft saturation → wow/flutter delay → warm low-pass)
//                                                       → music vol → time-warp LP → duck ─────────────┐
//          lead/arp sends → ping-pong tempo echo → music bus                                          │
//          theme fade → reverb send (+ surf "spring" lead send) → music rev vol → duck → reverb ──────┤
//   SFX voices (each its own choke gain) + outside SFX (uisfx via sfxBus) → sfx vol ─┬─────────────────┤
//                                                                                    └→ reverb send   ├→ master
//   master → low cut 40 Hz → -2 dB @240 Hz (iPad boom) → -3 dB shelf @7 kHz → limiter → soft clip (-1.6 dBFS)
//
// The context is created on the first unlock() only (no autoplay warnings), suspended while the page is
// hidden or when both music and SFX are off, and revived on the next tap (iOS 'interrupted').

const DEF_MVOL = 0.7;     // store.js defaults
const DEF_SVOL = 0.9;
const LOOKAHEAD = 0.16;   // seconds scheduled ahead
const TICK_MS = 25;       // scheduler wake-up period
const XFADE = 0.6;        // theme crossfade

// mix levels (tuned with the offline meter in dev/A-audio.html)
const MUSIC_BUS = 0.44;
const SFX_BUS = 1.1;
const MASTER = 1.0;
const SFX_REV = 0.12;
const REV_WET = 0.55;
const ECHO_WET = 0.22;
const CLIP_KNEE = 0.6;
const CLIP_CEIL = 0.83;   // soft clipper never outputs above this (-1.6 dBFS)

const taper = (v) => v * v;   // slider → gain (0.5 ≈ -12 dB)

// ------------------------------------------------------------------ note helpers

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midi(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error('audio: bad note ' + name);
  return 12 * (+m[3] + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const mf = (n) => 440 * Math.pow(2, (n - 69) / 12);

// Melody notation: 16 tokens per bar, bars split by '|'. Note = new note, '-' = hold, '.' = rest.
function parseMelody(src) {
  const bars = src.split('|').map((b) => b.trim().split(/\s+/));
  const ev = new Array(bars.length * 16).fill(null);
  let last = null;
  let step = 0;
  bars.forEach((b, i) => {
    if (b.length !== 16) throw new Error(`audio: melody bar ${i + 1} has ${b.length} steps`);
    for (const tok of b) {
      if (tok === '-') { if (last) last.len++; } else if (tok === '.') last = null;
      else { last = { n: midi(tok), len: 1 }; ev[step] = last; }
      step++;
    }
  });
  return ev;
}
const CH_TYPES = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
function parseChords(src) {
  return src.trim().split(/\s+/).map((s) => {
    const m = /^([A-G])(#|b)?(maj7|m7|m|7)?$/.exec(s);
    if (!m) throw new Error('audio: bad chord ' + s);
    const r = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
    return { r, t: CH_TYPES[m[3] || ''], minor: m[3] === 'm' || m[3] === 'm7' };
  });
}
const wrap = (pc, lo) => lo + ((((pc - lo) % 12) + 12) % 12);   // lowest note of pitch class pc that is >= lo
const rootIn = (ch, lo) => wrap(ch.r, lo);
const chordIn = (ch, lo) => ch.t.map((i) => wrap(ch.r + i, lo)).sort((a, b) => a - b);

function softClipCurve() {
  // input is pre-scaled by 0.5, so x = 1 means amplitude 2. Linear up to CLIP_KNEE, then a tanh knee
  // that approaches CLIP_CEIL and never passes it (safety net after the limiter; rarely engaged).
  const n = 4096, c = new Float32Array(n), w = CLIP_CEIL - CLIP_KNEE;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const v = Math.abs(x) * 2;
    const y = v < CLIP_KNEE ? v : CLIP_KNEE + w * Math.tanh((v - CLIP_KNEE) / w);
    c[i] = Math.sign(x) * y;
  }
  return c;
}
// tape warmth: unity gain for small signals, gently rounds the peaks (input range ±2)
function tapeCurve() {
  const n = 2048, c = new Float32Array(n), k = 1.3;
  for (let i = 0; i < n; i++) { const x = ((i / (n - 1)) * 2 - 1) * 2; c[i] = Math.tanh(k * x) / k; }
  return c;
}
// Algorithmic room: stereo decaying noise that darkens as it decays, a few early reflections, 14 ms pre-delay.
function makeImpulse(c, secs = 1.9, rt60 = 1.5) {
  const sr = c.sampleRate, n = Math.floor(secs * sr), pre = Math.floor(0.014 * sr);
  const b = c.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr, k = t / secs;
      const a = 0.75 - 0.62 * Math.min(1, k * 1.6);
      lp += a * ((Math.random() * 2 - 1) - lp);
      const fadeOut = i > n - sr * 0.05 ? (n - i) / (sr * 0.05) : 1;
      d[i] = lp * Math.exp((-6.9 * t) / rt60) * fadeOut;
    }
    for (const [ms, g] of [[9, 0.5], [17, -0.4], [23, 0.33], [31, -0.28], [44, 0.22], [57, -0.16]]) {
      const i = pre + Math.floor(((ms + ch * 3.1) / 1000) * sr);
      if (i < n) d[i] += g * 0.6;
    }
  }
  return b;
}

const PENT = [0, 2, 4, 7, 9];
const MAJ = [0, 2, 4, 5, 7, 9, 11];
// Default key when no theme plays: F major (matches uisfx DEFAULT_TONIC).
const DEFAULT_KEY = { tonic: 5, minor: false };

// ------------------------------------------------------------------ engine (one per AudioContext; also used offline)

class Engine {
  constructor(c, { clip = true } = {}) {
    this.c = c;
    // ---- output chain
    this.master = this._gain(MASTER);
    const hp = this._filt('highpass', 40, 0.7);
    const dip = this._filt('peaking', 240, 0.9); dip.gain.value = -2;
    const shelf = this._filt('highshelf', 7000, 0.7); shelf.gain.value = -3;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -3.5; lim.knee.value = 3; lim.ratio.value = 20;
    lim.attack.value = 0.001; lim.release.value = 0.12;
    this.lim = lim;
    this.master.connect(hp); hp.connect(dip); dip.connect(shelf); shelf.connect(lim);
    if (clip) {
      const pre = this._gain(0.5);
      const ws = c.createWaveShaper(); ws.curve = softClipCurve(); ws.oversample = 'none';
      lim.connect(pre); pre.connect(ws); ws.connect(c.destination);
    } else lim.connect(c.destination);

    // ---- shared reverb
    this.revIn = this._gain(1);
    const revHp = this._filt('highpass', 280, 0.7), revLp = this._filt('lowpass', 7000, 0.7);
    this.rev = c.createConvolver(); this.rev.buffer = makeImpulse(c);
    const revOut = this._gain(REV_WET);
    this.revIn.connect(revHp); revHp.connect(revLp); revLp.connect(this.rev); this.rev.connect(revOut); revOut.connect(this.master);

    // ---- music: bus → tape → user volume → time-warp LP → duck → master
    this.music = this._gain(MUSIC_BUS);
    const sat = c.createWaveShaper(); sat.curve = tapeCurve(); sat.oversample = 'none';
    const satIn = this._gain(0.5), satOut = this._gain(2);   // curve input range is ±2
    // wow & flutter: a short delay whose time wobbles slowly (pitch drift of a few cents)
    this.wow = c.createDelay(0.05); this.wow.delayTime.value = 0.008;
    this.wowLfo = this._osc('sine', 0.5, 0); this.wowDepth = this._gain(0.0008);
    this.flutLfo = this._osc('sine', 6.3, 0); this.flutDepth = this._gain(0.00008);
    this.wowLfo.connect(this.wowDepth); this.wowDepth.connect(this.wow.delayTime);
    this.flutLfo.connect(this.flutDepth); this.flutDepth.connect(this.wow.delayTime);
    this.wowLfo.start(0); this.flutLfo.start(0);
    this.tapeLP = this._filt('lowpass', 11000, 0.6);
    this.musicVol = this._gain(1);
    this.warpLP = this._filt('lowpass', 20000, 0.9);
    this.duckG = this._gain(1);
    this.music.connect(satIn); satIn.connect(sat); sat.connect(satOut); satOut.connect(this.wow);
    this.wow.connect(this.tapeLP); this.tapeLP.connect(this.musicVol);
    this.musicVol.connect(this.warpLP); this.warpLP.connect(this.duckG); this.duckG.connect(this.master);
    this.musicRev = this._gain(MUSIC_BUS);
    this.musicRevVol = this._gain(1);
    this.duckRev = this._gain(1);
    this.musicRev.connect(this.musicRevVol); this.musicRevVol.connect(this.duckRev); this.duckRev.connect(this.revIn);
    // tape hiss bed (lo-fi themes only; 0 otherwise). One looping source, started once.
    this.hissG = this._gain(0);
    const hiss = this.c.createBufferSource();
    this.nbuf = this._noiseBuf();
    hiss.buffer = this.nbuf; hiss.loop = true;
    const hissBp = this._filt('bandpass', 5000, 0.5);
    hiss.connect(hissBp); hissBp.connect(this.hissG); this.hissG.connect(this.musicVol);
    hiss.start(0);

    // ---- sfx bus
    this.sfx = this._gain(SFX_BUS);        // our own SFX voices
    this.sfxIn = this._gain(1);            // outside SFX (uisfx.js) at unity
    this.sfxVol = this._gain(1);
    this.sfx.connect(this.sfxVol); this.sfxIn.connect(this.sfxVol); this.sfxVol.connect(this.master);
    const sr = this._gain(SFX_REV); this.sfxVol.connect(sr); sr.connect(this.revIn);

    // ---- tempo-synced ping-pong echo for leads/arps: L at T, R at 2T, L at 3T…
    this.echoIn = this._gain(1);
    this.echoA = c.createDelay(1.5); this.echoB = c.createDelay(1.5);
    this.echoA.delayTime.value = this.echoB.delayTime.value = 0.29;
    const elp = this._filt('lowpass', 2800, 0.6), ehp = this._filt('highpass', 350, 0.6), efb = this._gain(0.36);
    const eL = this._pan(-0.6), eR = this._pan(0.6), eout = this._gain(ECHO_WET), eRg = this._gain(0.8);
    this.echoIn.connect(this.echoA); this.echoA.connect(elp); elp.connect(ehp);
    ehp.connect(eL); ehp.connect(this.echoB); this.echoB.connect(eRg); eRg.connect(eR); this.echoB.connect(efb); efb.connect(this.echoA);
    eL.connect(eout); eR.connect(eout); eout.connect(this.music);
    const erv = this._gain(0.5); eout.connect(erv); erv.connect(this.musicRev);

    this.seqs = [];
    this.cur = null;
    this.voices = Object.create(null);   // sfx name → [{ g, end }]
    this.lastT = Object.create(null);    // sfx name → last start time
    this.coinRun = 0;
    this.dead = [];
  }
  _noiseBuf() {
    const len = (this.c.sampleRate * 2) | 0;
    const b = this.c.createBuffer(1, len, this.c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // user volume / on-off / pause → bus gains. Immediate (no ramp) when tau is 0.
  levels({ musicOn = true, sfxOn = true, musicVol = DEF_MVOL, sfxVol = DEF_SVOL, paused = false }, tau = 0.05) {
    const m = musicOn && !paused ? taper(musicVol) : 0, s = sfxOn ? taper(sfxVol) : 0;
    const t = this.c.currentTime;
    for (const [node, v] of [[this.musicVol, m], [this.musicRevVol, m], [this.sfxVol, s]]) {
      const p = node.gain;
      if (!tau) { p.value = v; continue; }
      p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.setTargetAtTime(v, t, tau);
    }
  }
  key() { return (this.cur && this.cur.th.key) || DEFAULT_KEY; }
  // major tonic pitch class of the playing key (minor → relative major), centred so pitches stay in range
  home() { const k = this.key(), h = (k.tonic + (k.minor ? 3 : 0)) % 12; return h > 6 ? h - 12 : h; }
  /** midi note of major-pentatonic degree deg (0 = tonic; 5 = an octave up) in octave oct, in the music's key */
  pk(deg, oct = 5) { const o = Math.floor(deg / 5), d = ((deg % 5) + 5) % 5; return 12 * (oct + 1) + this.home() + 12 * o + PENT[d]; }
  /** midi note of major-scale degree deg (0 = tonic; 7 = octave) */
  sc(deg, oct = 5) { const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7; return 12 * (oct + 1) + this.home() + 12 * o + MAJ[d]; }
  setEcho(sec, t) { for (const d of [this.echoA, this.echoB]) d.delayTime.setTargetAtTime(sec, t, 0.08); }
  setTape(tape, t) {
    const { lp = 11000, wow = 0.0008, flutter = 0.00008, hiss = 0 } = tape || {};
    this.tapeLP.frequency.setTargetAtTime(lp, t, 0.3);
    this.wowDepth.gain.setTargetAtTime(wow, t, 0.3);
    this.flutDepth.gain.setTargetAtTime(flutter, t, 0.3);
    this.hissG.gain.setTargetAtTime(hiss, t, 0.3);
  }

  // ---- node helpers
  _end(src, nodes) { src.onended = () => { for (const n of nodes) { try { n.disconnect(); } catch (_) { /* gone */ } } }; }
  _osc(type, f, t) { const o = this.c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); return o; }
  _gain(v = 0) { const g = this.c.createGain(); g.gain.value = v; return g; }
  _filt(type, f, q = 0.7) { const b = this.c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  _pan(p) {
    if (typeof this.c.createStereoPanner !== 'function') return this._gain(1);
    const s = this.c.createStereoPanner(); s.pan.value = p; return s;
  }
  _noise(t, dur) {
    const s = this.c.createBufferSource();
    s.buffer = this.nbuf; s.loop = true;
    s.start(t, Math.random() * 1.5); s.stop(t + dur);
    return s;
  }
  // delayed vibrato on every osc's detune (only for held notes)
  _vibrato(oscs, t, dur, cents = 9, rate = 5.6, delay = 0.12) {
    if (dur < 0.24) return null;
    const lfo = this._osc('sine', rate, t), lg = this._gain(0);
    lg.gain.setValueAtTime(0, t); lg.gain.setValueAtTime(0, t + delay); lg.gain.linearRampToValueAtTime(cents, t + Math.min(dur, delay + 0.33));
    lfo.connect(lg); for (const o of oscs) lg.connect(o.detune);
    lfo.start(t); lfo.stop(t + dur + 0.3);
    this._end(lfo, [lfo, lg]);
    return lfo;
  }
  /** one enveloped oscillator: rounded attack a, peak, exponential decay tau. glide [fromRatio, secs, toRatio=1]. */
  tone(out, type, f, t, a, peak, tau, glide = null) {
    const o = this._osc(type, f, t), g = this._gain();
    if (glide) { o.frequency.setValueAtTime(f * glide[0], t); o.frequency.exponentialRampToValueAtTime(f * (glide[2] || 1), t + glide[1]); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setTargetAtTime(0, t + a, tau);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + a + tau * 7 + 0.02); this._end(o, [o, g]);
    return o;
  }
  /** filtered noise burst; sweep [f0, f1, secs] moves the filter */
  nz(out, t, type, f, q, a, peak, tau, sweep = null) {
    const dur = a + tau * 7 + 0.02;
    const n = this._noise(t, dur), fl = this._filt(type, f, q), g = this._gain();
    if (sweep) { fl.frequency.setValueAtTime(sweep[0], t); fl.frequency.exponentialRampToValueAtTime(sweep[1], t + sweep[2]); }
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setTargetAtTime(0, t + a, tau);
    n.connect(fl); fl.connect(g); g.connect(out); this._end(n, [n, fl, g]);
  }

  // ---- drums
  kick(out, t, v = 1) {
    const o = this._osc('sine', 180, t), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(60, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.3);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.003); g.gain.setTargetAtTime(0, t + 0.04, 0.075);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.5); this._end(o, [o, g]);
    // click so small speakers hear the beat
    const n = this._noise(t, 0.03), f = this._filt('bandpass', 3000, 0.8), ng = this._gain();
    ng.gain.setValueAtTime(v * 0.25, t); ng.gain.setTargetAtTime(0, t, 0.006);
    n.connect(f); f.connect(ng); ng.connect(out); this._end(n, [n, f, ng]);
  }
  snare(out, t, v = 0.5) {
    const n = this._noise(t, 0.25), f = this._filt('highpass', 1300), lp = this._filt('lowpass', 8000), g = this._gain();
    g.gain.setValueAtTime(v * 0.6, t); g.gain.setTargetAtTime(0, t + 0.01, 0.05);
    n.connect(f); f.connect(lp); lp.connect(g); g.connect(out); this._end(n, [n, f, lp, g]);
    const o = this._osc('triangle', 220, t), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    og.gain.setValueAtTime(v * 0.55, t); og.gain.setTargetAtTime(0, t, 0.035);
    o.connect(og); og.connect(out); o.start(t); o.stop(t + 0.22); this._end(o, [o, og]);
  }
  clap(out, t, v = 0.4) {
    const n = this._noise(t, 0.3), f = this._filt('bandpass', 1350, 0.9), g = this._gain();
    g.gain.setValueAtTime(0, t);
    for (let k = 0; k < 3; k++) { g.gain.setValueAtTime(v, t + k * 0.011); g.gain.setTargetAtTime(v * 0.1, t + k * 0.011 + 0.001, 0.004); }
    g.gain.setValueAtTime(v, t + 0.033); g.gain.setTargetAtTime(0, t + 0.034, 0.055);
    n.connect(f); f.connect(g); g.connect(out); this._end(n, [n, f, g]);
  }
  hat(out, t, v = 0.12, open = false) {
    const dur = open ? 0.32 : 0.06;
    const n = this._noise(t, dur), f = this._filt('highpass', 7000), g = this._gain();
    g.gain.setValueAtTime(v, t); g.gain.setTargetAtTime(0, t, open ? 0.07 : 0.014);
    n.connect(f); f.connect(g); g.connect(out); this._end(n, [n, f, g]);
  }
  // shaker / brush: softer attack, band-limited
  shaker(out, t, v = 0.05) {
    const n = this._noise(t, 0.12), f = this._filt('bandpass', 6500, 0.9), g = this._gain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.012); g.gain.setTargetAtTime(0, t + 0.012, 0.025);
    n.connect(f); f.connect(g); g.connect(out); this._end(n, [n, f, g]);
  }
  // side stick / woodblock: short pitched knock
  rim(out, t, v = 0.2, f0 = 1600) {
    const o = this._osc('triangle', f0, t), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(f0 * 0.92, t + 0.03);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.001); g.gain.setTargetAtTime(0, t + 0.001, 0.012);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.1); this._end(o, [o, g]);
    const n = this._noise(t, 0.02), bp = this._filt('bandpass', 3800, 1.5), ng = this._gain();
    ng.gain.setValueAtTime(v * 0.35, t); ng.gain.setTargetAtTime(0, t, 0.004);
    n.connect(bp); bp.connect(ng); ng.connect(out); this._end(n, [n, bp, ng]);
  }
  cymbal(out, t, v = 0.15, len = 1.6) {
    const n = this._noise(t, len), f = this._filt('highpass', 3800), lp = this._filt('lowpass', 10000), g = this._gain();
    lp.frequency.setValueAtTime(11000, t); lp.frequency.setTargetAtTime(5000, t, len / 3);
    g.gain.setValueAtTime(v, t); g.gain.setTargetAtTime(0, t + 0.02, len / 4);
    n.connect(f); f.connect(lp); lp.connect(g); g.connect(out); this._end(n, [n, f, lp, g]);
  }
  tom(out, t, f0 = 120, v = 0.4) {
    const o = this._osc('sine', f0 * 1.7, t), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(f0, t + 0.05);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.82, t + 0.4);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.002); g.gain.setTargetAtTime(0, t + 0.02, 0.11);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.7); this._end(o, [o, g]);
    const o2 = this._osc('triangle', f0 * 2.1, t), g2 = this._gain();
    g2.gain.setValueAtTime(v * 0.25, t); g2.gain.setTargetAtTime(0, t, 0.04);
    o2.connect(g2); g2.connect(out); o2.start(t); o2.stop(t + 0.25); this._end(o2, [o2, g2]);
  }

  // ---- tonal voices
  // bass: saw + detuned square through a resonant lowpass that snaps down from 3× cut (plucky per note)
  bass(out, t, n, dur, v = 0.3, cut = 800, pump = false) {
    const f = mf(n);
    const o1 = this._osc('sawtooth', f, t), o2 = this._osc('square', f, t), lp = this._filt('lowpass', cut * 3, 2.2), g = this._gain();
    o2.detune.value = 7;
    const sub = this._gain(0.5);
    lp.frequency.setValueAtTime(cut * 3, t); lp.frequency.setTargetAtTime(cut, t + 0.005, 0.05);
    g.gain.setValueAtTime(0, t);
    if (pump) { g.gain.linearRampToValueAtTime(v * 0.35, t + 0.006); g.gain.linearRampToValueAtTime(v, t + 0.06); } else g.gain.linearRampToValueAtTime(v, t + 0.006);
    g.gain.setTargetAtTime(0, t + dur, 0.02);
    o1.connect(lp); o2.connect(sub); sub.connect(lp); lp.connect(g); g.connect(out);
    o1.start(t); o2.start(t); o1.stop(t + dur + 0.16); o2.stop(t + dur + 0.16);
    this._end(o1, [o1, o2, sub, lp, g]);
  }
  // kind: 'chip' (detuned squares), 'brass' (filter-swept saws), 'fife' (bright flute), 'fiddle' (bowed saws),
  // 'soft' (mellow synthwave lead). Soft attack, per-note filter sweep, delayed vibrato on held notes.
  lead(out, send, t, n, dur, v = 0.1, kind = 'soft') {
    const f = mf(n);
    const lp = this._filt('lowpass', 3000, 1.1), g = this._gain();
    const oscs = [];
    const add = (type, mult, dt) => { const o = this._osc(type, f * mult, t); o.detune.value = dt; oscs.push(o); };
    let attack = 0.008, sus = 0.75, rel = 0.08, f0, fpk, fsus, tau = 0.09, vib = 9, rate = 5.6, vdel = 0.12;
    if (kind === 'chip') {
      add('square', 1, -7); add('square', 1, 7);
      attack = 0.005; sus = 0.6; rel = 0.05; vib = 12;
      f0 = f * 2; fpk = Math.min(8000, f * 9); fsus = Math.min(5000, f * 5);
    } else if (kind === 'brass') {
      add('sawtooth', 1, -10); add('sawtooth', 1, 0); add('sawtooth', 1, 10); add('square', 0.5, 0);
      attack = 0.03; sus = 0.85; rel = 0.14; tau = 0.16; vib = 7;
      f0 = Math.max(260, f * 0.9); fpk = Math.min(5000, f * 7); fsus = Math.min(2800, f * 3.4);
    } else if (kind === 'fife') {
      add('triangle', 1, -4); add('triangle', 1, 4); add('sine', 2, 0);
      attack = 0.018; sus = 0.8; rel = 0.07; vib = 14; rate = 6.2;
      f0 = f * 3; fpk = Math.min(9000, f * 8); fsus = Math.min(7000, f * 6);
    } else if (kind === 'fiddle') {
      add('sawtooth', 1, -6); add('sawtooth', 1, 6);
      attack = 0.035; sus = 0.85; rel = 0.09; tau = 0.12; vib = 18; rate = 6.4; vdel = 0.07;
      f0 = f * 1.5; fpk = Math.min(5200, f * 6); fsus = Math.min(4200, f * 4.5);
    } else {
      add('sawtooth', 1, -9); add('sawtooth', 1, 9);
      attack = 0.02; sus = 0.7; rel = 0.12; vib = 8;
      f0 = f; fpk = Math.min(4200, f * 5); fsus = Math.min(2600, f * 3);
    }
    lp.frequency.setValueAtTime(f0, t);
    lp.frequency.exponentialRampToValueAtTime(fpk, t + attack + 0.012);
    lp.frequency.setTargetAtTime(fsus, t + attack + 0.012, tau);
    const mix = this._gain(1 / oscs.length + 0.12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + attack);
    g.gain.setTargetAtTime(v * sus, t + attack, 0.08);
    g.gain.setTargetAtTime(0, t + Math.max(dur, attack), rel / 3);
    const stop = t + Math.max(dur, attack) + rel * 2 + 0.04;
    for (const o of oscs) { o.connect(mix); o.start(t); o.stop(stop); }
    this._vibrato(oscs, t, dur, vib, rate, vdel);
    mix.connect(lp); lp.connect(g); g.connect(out); if (send) g.connect(send);
    this._end(oscs[0], [...oscs, mix, lp, g]);
  }
  // twang: country/surf guitar. Saw + square through a resonant low-pass that closes as it rings, scooped
  // up into pitch on the attack (the "twang"); vibrato on held notes. wet = extra (spring) reverb send.
  twang(out, send, t, n, dur, v = 0.1, wet = null, decay = 0.5) {
    const f = mf(n);
    const o1 = this._osc('sawtooth', f, t), o2 = this._osc('square', f, t), lp = this._filt('lowpass', 4000, 3.2), g = this._gain(), mix = this._gain(0.55);
    o2.detune.value = 5;
    for (const o of [o1, o2]) { o.detune.setValueAtTime(o.detune.value - 70, t); o.detune.linearRampToValueAtTime(o === o2 ? 5 : 0, t + 0.035); }
    lp.frequency.setValueAtTime(Math.min(6000, f * 9), t); lp.frequency.setTargetAtTime(Math.max(500, f * 2.2), t + 0.005, decay * 0.35);
    const ring = Math.min(dur, decay);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.003);
    g.gain.setTargetAtTime(v * 0.45, t + 0.004, 0.06);
    g.gain.setTargetAtTime(0, t + ring, 0.04);
    const stop = t + ring + 0.25;
    for (const o of [o1, o2]) { o.connect(mix); o.start(t); o.stop(stop); }
    this._vibrato([o1, o2], t, dur, 14, 5.8, 0.15);
    mix.connect(lp); lp.connect(g); g.connect(out); if (send) g.connect(send); if (wet) g.connect(wet);
    this._end(o1, [o1, o2, mix, lp, g]);
  }
  // pluck: short note, filter closes from `cut` toward the fundamental as it decays
  pluck(out, send, t, n, v = 0.06, type = 'square', decay = 0.1, cut = 3200) {
    const f = mf(n), o = this._osc(type, f, t), lp = this._filt('lowpass', cut, 1.4), g = this._gain();
    lp.frequency.setValueAtTime(cut, t); lp.frequency.setTargetAtTime(Math.min(cut, Math.max(f * 1.6, 400)), t + 0.004, decay * 0.7);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.003); g.gain.setTargetAtTime(0, t + 0.004, decay / 3);
    o.connect(lp); lp.connect(g); g.connect(out); if (send) g.connect(send);
    o.start(t); o.stop(t + decay * 2.2 + 0.05); this._end(o, [o, lp, g]);
  }
  // bell / music box / glockenspiel: sine + a faster-dying 3rd partial (two oscillators)
  bell(out, send, t, n, v = 0.05, decay = 0.6) {
    const f = mf(n), g = this._gain(), g2 = this._gain();
    const o = this._osc('sine', f, t), o2 = this._osc('sine', f * 3.002, t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.003); g.gain.setTargetAtTime(0, t + 0.003, decay / 3);
    g2.gain.setValueAtTime(0, t); g2.gain.linearRampToValueAtTime(v * 0.22, t + 0.002); g2.gain.setTargetAtTime(0, t + 0.002, decay / 12);
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(out); if (send) g.connect(send);
    o.start(t); o2.start(t); o.stop(t + decay * 2.4 + 0.05); o2.stop(t + decay * 0.8 + 0.05);
    this._end(o, [o, o2, g, g2]);
  }
  // marimba: warm sine with a quick 4th-partial knock
  marimba(out, send, t, n, v = 0.1, decay = 0.35) {
    const f = mf(n), g = this._gain(), g2 = this._gain();
    const o = this._osc('sine', f, t), o2 = this._osc('sine', f * 3.98, t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.003); g.gain.setTargetAtTime(0, t + 0.003, decay / 3);
    g2.gain.setValueAtTime(0, t); g2.gain.linearRampToValueAtTime(v * 0.3, t + 0.001); g2.gain.setTargetAtTime(0, t + 0.001, 0.012);
    o.connect(g); o2.connect(g2); g2.connect(out); g.connect(out); if (send) g.connect(send);
    o.start(t); o2.start(t); o.stop(t + decay * 2.4 + 0.05); o2.stop(t + 0.12);
    this._end(o, [o, o2, g, g2]);
  }
  // electric piano chord: sine + soft triangle per note, one shared envelope + tremolo-free warmth
  ep(out, t, notes, dur, v = 0.04) {
    const lp = this._filt('lowpass', 2400, 0.7), g = this._gain(), all = [lp, g];
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.006);
    g.gain.setTargetAtTime(v * 0.45, t + 0.006, 0.25); g.gain.setTargetAtTime(0, t + dur, 0.06);
    for (const n of notes) {
      const o = this._osc('sine', mf(n), t), o2 = this._osc('triangle', mf(n) * 2, t), og = this._gain(0.18);
      o2.detune.value = 4;
      o.connect(lp); o2.connect(og); og.connect(lp);
      o.start(t); o2.start(t); o.stop(t + dur + 0.4); o2.stop(t + dur + 0.4);
      all.push(o, o2, og);
    }
    lp.connect(g); g.connect(out);
    this._end(all[2], all);
  }
  // pad: detuned saws per note, split left/right, slow attack + slow filter swell. dts: detunes per side.
  pad(outL, outR, t, notes, dur, v = 0.05, cut = 1000, dts = [[-12, 4], [-4, 12]]) {
    const all = [];
    [[outL, dts[0]], [outR, dts[1]]].forEach(([out, ds]) => {
      const lp = this._filt('lowpass', cut, 1), g = this._gain();
      lp.frequency.setValueAtTime(cut * 0.55, t); lp.frequency.linearRampToValueAtTime(cut * 1.3, t + dur);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.3);
      g.gain.setValueAtTime(v, t + dur); g.gain.setTargetAtTime(0, t + dur, 0.18);
      for (const n of notes) {
        for (const dt of ds) {
          const o = this._osc('sawtooth', mf(n), t); o.detune.value = dt;
          o.connect(lp); o.start(t); o.stop(t + dur + 1.0); all.push(o);
        }
      }
      lp.connect(g); g.connect(out); all.push(lp, g);
    });
    this._end(all[0], all);
  }

  // ---- mix helpers
  duck(t, depth, hold, release = 0.6) {
    for (const p of [this.duckG.gain, this.duckRev.gain]) {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(depth, t, 0.025);
      p.setTargetAtTime(1, t + hold, release / 3);
    }
  }

  // ---- themes / sequencer
  startTheme(name, t, fadeIn = XFADE) {
    const th = THEMES[name];
    const q = new Seq(this, name, th, t);
    q.setLevel(t, 0, 1, fadeIn);
    this.setEcho(th.echo, t);
    this.setTape(th.tape, t);
    this.seqs.push(q);
    this.cur = q;
    return q;
  }
  stopTheme(q, t, fade = XFADE) {
    if (!q || q.stopAt !== Infinity) return;
    q.setLevel(t, null, 0, fade);
    q.stopAt = t + fade;
    if (this.cur === q) this.cur = null;
  }
  schedule(until) {
    const now = this.c.currentTime;
    for (let i = this.seqs.length - 1; i >= 0; i--) {
      const q = this.seqs[i];
      if (q.stopAt !== Infinity && now > q.stopAt + 3) { q.dispose(); this.seqs.splice(i, 1); continue; }
      q.schedule(until);
    }
  }

  // ---- SFX dispatch: rate limit (drop, or queue a hair later), per-sound voice cap with graceful stealing
  play(name, opts, t) {
    const def = SFX[name];
    if (!def) return 0;
    const gap = def.gap ?? 0.04, last = this.lastT[name];
    if (last != null && t - last < gap) {
      if (def.queue && last + gap - t < 0.15) t = last + gap;
      else return 0;
    }
    this.lastT[name] = t;
    let list = this.voices[name] || (this.voices[name] = []);
    // prune finished voices (and their choke gains; stolen ones wait in `dead` until they have faded)
    const gone = (v) => { if (v.end < t - 0.2) { try { v.g.disconnect(); } catch (_) { /* gone */ } return true; } return false; };
    list = this.voices[name] = list.filter((v) => !gone(v));
    this.dead = this.dead.filter((v) => !gone(v));
    const max = def.max ?? 3;
    while (list.length >= max) {
      const old = list.shift();
      try { const p = old.g.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.setTargetAtTime(0, t, 0.015); } catch (_) { /* ignore */ }
      old.end = t + 0.1; this.dead.push(old);
    }
    const g = this._gain(def.lvl || 1); g.connect(this.sfx);
    const dur = def.fn.call(this, g, t, opts || {}) || 0.5;
    list.push({ g, end: t + dur });
    return dur;
  }

  // ---- shared SFX building blocks
  chime(o, t, n, peak, tau) {   // bell-ish: sine + octave + faint 3rd partial
    const f = mf(n);
    this.tone(o, 'sine', f, t, 0.003, peak, tau);
    this.tone(o, 'sine', f * 2, t, 0.003, peak * 0.3, tau * 0.45);
    this.tone(o, 'triangle', f * 3, t, 0.002, peak * 0.08, tau * 0.22);
  }
  whooshNz(o, t, dur, f0, f1, peak = 0.3) {
    const n = this._noise(t, dur + 0.3), bp = this._filt('bandpass', f0, 1.2), g = this._gain();
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + dur * 0.6); g.gain.setTargetAtTime(0, t + dur * 0.6, dur * 0.25);
    n.connect(bp); bp.connect(g); g.connect(o); this._end(n, [n, bp, g]);
  }
  timpani(o, t, f0, v) { this.tom(o, t, f0, v); }
}

class Seq {
  constructor(e, name, th, t0) {
    this.e = e; this.name = name; this.th = th;
    this.step = 0; this.next = t0; this.stopAt = Infinity;
    this.hold = null;
    // voices → mix (theme trim) → out (fade) → music bus; out → reverb send. L/R/hat panners feed mix.
    this.mix = e._gain(th.gain);
    this.out = e._gain(0); this.mix.connect(this.out); this.out.connect(e.music);
    this.rv = e._gain(th.rev); this.out.connect(this.rv); this.rv.connect(e.musicRev);
    this.send = e._gain(0); this.send.connect(e.echoIn);
    this.wetIn = e._gain(th.leadRev || 0); this.wet = e._gain(0); this.wetIn.connect(this.wet); this.wet.connect(e.musicRev);
    this.L = e._pan(-0.45); this.R = e._pan(0.45); this.hats = e._pan(0.25);
    for (const p of [this.L, this.R, this.hats]) p.connect(this.mix);
  }
  setLevel(t, from, to, dur) {
    for (const g of [this.out.gain, this.send.gain, this.wet.gain]) {
      const cur = from == null ? g.value : from;
      g.cancelScheduledValues(t); g.setValueAtTime(cur, t); g.linearRampToValueAtTime(to, t + dur);
    }
  }
  schedule(until) {
    const now = this.e.c.currentTime;
    if (this.next < now - 0.05) this.next = now + 0.02;   // main thread stalled: skip ahead rather than burst
    while (this.next < until && this.next < this.stopAt) {
      const sd = this.th.stepDur(this);
      this.th.tick(this, this.step, this.next, sd);
      this.next += sd;
      this.step++;
    }
  }
  dispose() { for (const n of [this.mix, this.out, this.rv, this.send, this.wetIn, this.wet, this.L, this.R, this.hats]) { try { n.disconnect(); } catch (_) { /* gone */ } } }
}

// ------------------------------------------------------------------ the music (original compositions)
// Every theme stays in one key; bass = chord root/fifth/walk, pads/arps/stabs = chord tones, melody from the scale.
const sixteenth = (bpm) => 60 / bpm / 4;

// MENU: G major, 116 BPM. Road-trip Americana pop with a marching-band wink: tuba-ish boom bass, backbeat clap,
// ukulele-ish offbeat plucks, a fife lead (A), then brass + glockenspiel (B) over marching-snare ghost notes.
// Lo-fi tape (warm low-pass, a touch more wow, soft hiss). 16 bars: A = bars 1-8, B = bars 9-16 (ends on D → G).
const MENU = {
  key: { tonic: 7, minor: false },
  bpm: 116,
  echo: (60 / 116) * 0.75,
  gain: 0.9,
  rev: 0.18,
  tape: { lp: 7200, wow: 0.0014, flutter: 0.00012, hiss: 0.006 },
  ch: parseChords('G C G D G C D G C G Am D C G D D'),
  mel: parseMelody(`
    D5 . G5 . B5 - A5 . G5 . D5 . G5 - - . |
    E5 . G5 . C6 - B5 . A5 . G5 . E5 - - . |
    D5 . G5 . B5 - A5 . B5 . D6 . B5 - - . |
    A5 - - - F#5 . A5 . D6 - - - . . . . |
    D5 . G5 . B5 - A5 . G5 . D5 . G5 - - . |
    E5 . G5 . C6 - D6 . E6 . D6 . C6 - - . |
    D6 - C6 . B5 - A5 . F#5 - A5 . D6 - C6 . |
    B5 - - - G5 - - - G5 . A5 . B5 . D6 . |
    E6 - - - D6 . C6 . G5 - - - E5 . G5 . |
    D6 - - - B5 . G5 . D5 - - - G5 . B5 . |
    C6 - - - B5 . A5 . E5 - - - A5 . C6 . |
    D6 - - - - - - - A5 . F#5 . A5 . C6 . |
    E6 - . E6 D6 - C6 . G5 - C6 . E6 - G6 . |
    G6 - - - D6 . B5 . G5 - B5 . D6 - B5 . |
    A5 - - - F#5 . A5 . D6 - - - C6 . B5 . |
    A5 - - - - - - - . . . . . . . .`),
  bassPat: { 0: [0, 3], 6: [12, 1], 8: [7, 3], 14: [12, 1] },
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t0, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 16, B = bar >= 8, ch = this.ch[bar];
    const t = t0 + (s & 1 ? sd * 0.1 : 0);
    if (s === 0 || s === 8) e.kick(o, t, 0.8);
    if (s === 11 && !(bar & 1)) e.kick(o, t, 0.4);
    const roll = (bar === 7 || bar === 15) && s >= 12;
    if (roll) e.snare(o, t, 0.12 + 0.05 * (s - 12));
    else if (s === 4 || s === 12) { e.snare(o, t, 0.26); e.clap(o, t, 0.24); }
    else if (B && !(s & 1)) e.snare(o, t, 0.04);           // marching-snare ghost notes
    if (!(s & 1)) e.hat(q.hats, t, s % 4 === 2 ? 0.08 : 0.04);
    if (s === 0 && (bar === 0 || bar === 8) && step > 0) e.cymbal(o, t, 0.09);
    const bp = this.bassPat[s];
    if (bp) e.bass(o, t, rootIn(ch, 36) + bp[0], sd * bp[1] * 0.9, 0.27, 520);
    if (s % 4 === 2) chordIn(ch, 60).forEach((n, i) => e.pluck(i & 1 ? q.R : q.L, null, t, n, 0.026, 'triangle', 0.13, 2400));
    const ev = this.mel[bar * 16 + s];
    if (ev) {
      if (B) { e.lead(o, q.send, t, ev.n, ev.len * sd * 0.9, 0.075, 'brass'); e.bell(q.R, null, t, ev.n + 12, 0.03, 0.4); }
      else e.lead(o, q.send, t, ev.n, ev.len * sd * 0.88, 0.07, 'fife');
    }
  },
};

// QUIZ: F major, 96 BPM, swung. A light thinking groove: soft electric-piano 7th chords, round bass,
// side stick + shaker, sparse vibes melody. Second pass adds a quiet marimba arp. 8-bar form, 16-bar loop.
const QUIZ = {
  key: { tonic: 5, minor: false },
  bpm: 96,
  echo: (60 / 96) * 0.75,
  gain: 1.11,
  rev: 0.2,
  tape: { lp: 9500, wow: 0.0009 },
  ch: parseChords('Fmaj7 Dm7 Gm7 C7 Fmaj7 Am7 Bbmaj7 C7'),
  mel: parseMelody(`
    A5 . . C6 . . A5 . G5 . F5 . . . . . |
    . . D5 . F5 . A5 . C6 - - - A5 . . . |
    Bb5 . . D6 . . Bb5 . A5 . G5 . . . F5 . |
    G5 - - - E5 . G5 . Bb5 - - - . . . . |
    A5 . . C6 . . A5 . G5 . F5 . . . C5 . |
    . . E5 . G5 . A5 . C6 - - - E6 . . . |
    D6 . . C6 . . Bb5 . A5 . F5 . . . D5 . |
    E5 - - - G5 - - - C5 - - - . . . .`),
  arp: [0, 1, 2, 3, 2, 1, 2, 3],
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t0, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 8, pass = (step >> 7) & 1, ch = this.ch[bar];
    const t = t0 + (s & 1 ? sd * 0.2 : 0);
    if (s === 0 || (s === 10)) e.kick(o, t, s ? 0.45 : 0.7);
    if (s === 7 && bar & 1) e.kick(o, t, 0.3);
    if (s === 4 || s === 12) e.rim(o, t, 0.2);
    e.shaker(q.hats, t, s % 4 === 2 ? 0.05 : 0.025);
    const r = rootIn(ch, 36);
    if (s === 0) e.bass(o, t, r, sd * 3.5, 0.26, 380);
    if (s === 6) e.bass(o, t, r + 7, sd * 1.5, 0.18, 380);
    if (s === 8) e.bass(o, t, r + 12, sd * 1.5, 0.2, 380);
    if (s === 14) e.bass(o, t, r + 10 - (ch.t[3] === 11 ? 3 : 0), sd * 1.2, 0.16, 380);   // approach tone from the 7th/5th
    if (s === 0) e.ep(o, t, chordIn(ch, 57), sd * 6, 0.045);
    if (s === 10) e.ep(o, t, chordIn(ch, 57), sd * 3, 0.03);
    if (pass && !(s & 1)) { const tn = chordIn(ch, 69); e.marimba(s & 2 ? q.R : q.L, null, t, tn[this.arp[(s >> 1) % 8]], 0.035, 0.25); }
    const ev = this.mel[bar * 16 + s];
    if (ev) e.bell(o, q.send, t, ev.n, 0.085, Math.min(1.2, 0.35 + ev.len * sd * 0.6));
  },
};

// ALASKA: A minor, 120 BPM. Spacey night drive: 8th pulse bass, four-on-the-floor, 16th arpeggios into a
// ping-pong echo, wide soft pads, glints of bell, a mellow lead. Harmonic-minor E at the turnaround.
const ALASKA = {
  key: { tonic: 9, minor: true },
  bpm: 120,
  echo: (60 / 120) * 0.75,
  gain: 0.74,
  rev: 0.26,
  tape: { lp: 12000, wow: 0.0006 },
  ch: parseChords('Am F C G Am F Dm E'),
  mel: parseMelody(`
    E5 - - - A5 - - - B5 - C6 - B5 - A5 - |
    A5 - - - - - - - C6 - - - A5 - G5 - |
    G5 - - - E5 - - - G5 - C6 - E6 - D6 - |
    D6 - - - - - - - B5 - - - G5 - - - |
    E5 - - - A5 - - - B5 - C6 - E6 - - - |
    F6 - - - E6 - - - C6 - - - A5 - - - |
    D6 - - - C6 - - - A5 - - - F5 - - - |
    G#5 - - - - - - - B5 - - - E6 - - -`),
  arp: [0, 1, 2, 3, 4, 3, 2, 1],
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 8, pass = (step >> 7) & 1, ch = this.ch[bar];
    if (s % 4 === 0) e.kick(o, t, 0.72);
    if (s === 4 || s === 12) { e.snare(o, t, 0.22); e.clap(o, t, 0.2); }
    if (s % 4 === 2) e.hat(q.hats, t, 0.06, true);
    else if (pass || s & 1) e.hat(q.hats, t, 0.022);
    if (s === 0 && bar === 0) e.cymbal(o, t, 0.08, 2.2);
    if (!(s & 1)) e.bass(o, t, rootIn(ch, 40) + (s % 4 === 2 ? 12 : 0), sd * 1.6, 0.22, 450, s % 4 === 0);
    if (s === 0) { const pn = chordIn(ch, 57); pn.push(pn[0] + 12); e.pad(q.L, q.R, t, pn, sd * 16, 0.028, 1100, [[-8], [8]]); }
    const tn = chordIn(ch, 64); tn.push(tn[0] + 12, tn[1] + 12);
    e.pluck(s & 1 ? q.R : q.L, q.send, t, tn[this.arp[s % 8]], 0.026, 'square', 0.09, 2600);
    if (s % 8 === 4) e.bell(q.hats, q.send, t, tn[2] + 12, 0.022, 0.7);
    const ev = this.mel[bar * 16 + s];
    if (ev) {
      e.lead(o, q.send, t, ev.n, ev.len * sd * 0.9, 0.07, 'soft');
      if (pass) e.bell(o, null, t, ev.n + 12, 0.025, 0.5);
    }
  },
};

// TEXAS: D major, 126 BPM. Hoedown: boom-chick bass (root/fifth) with guitar "chick" on 2 and 4, claps,
// brushy shuffle. Call and response every 4 bars: twangy pluck lead, then a fiddle-ish saw line over a banjo roll.
const TEXAS = {
  key: { tonic: 2, minor: false },
  bpm: 126,
  echo: (60 / 126) * 0.5,
  gain: 0.93,
  rev: 0.14,
  tape: { lp: 10000, wow: 0.0009 },
  // bars: twang A1-4 | fiddle F1-4 | twang A5-8 | fiddle F5-8
  ch: parseChords('D D G D G D A D D D A D G D A D'),
  twang: parseMelody(`
    F#5 . A5 . D6 . A5 . F#5 . A5 . D6 - - . |
    E6 . D6 . B5 . A5 . F#5 - - . D5 - - . |
    G5 . B5 . D6 . B5 . G5 . B5 . D6 - - . |
    A5 . F#5 . A5 . D6 . A5 - - - . . . . |
    F#5 . A5 . D6 . A5 . F#5 . A5 . D6 - - . |
    F#6 . E6 . D6 . A5 . B5 - - . A5 - - . |
    E5 . A5 . C#6 . E6 . D6 . C#6 . B5 . A5 . |
    D6 - - . A5 . F#5 . D5 - - - . . . .`),
  fiddle: parseMelody(`
    G5 A5 B5 D6 G6 - D6 B5 G5 A5 B5 D6 B5 - G5 - |
    F#5 A5 D6 F#6 A6 - F#6 D6 A5 B5 A5 F#5 D5 - - - |
    E5 A5 C#6 E6 A6 - E6 C#6 B5 C#6 B5 A5 E5 - - - |
    F#5 - A5 - D6 - F#6 - E6 - D6 - A5 - - - |
    G5 A5 B5 D6 G6 - D6 B5 G5 A5 B5 D6 B5 - G5 - |
    A5 B5 A5 F#5 D6 - A5 F#5 A5 B5 D6 E6 F#6 - - - |
    E6 F#6 E6 C#6 A5 - C#6 E6 G6 - E6 - C#6 - A5 - |
    D6 - - - A5 - - - D6 - - - . . . .`),
  roll: [0, 1, 2, 1, 0, 2, 1, 2],
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t0, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 16, ch = this.ch[bar];
    const sec = bar >> 2, fid = sec & 1, mbar = (sec >> 1) * 4 + (bar & 3);
    const t = t0 + (s & 1 ? sd * 0.12 : 0);
    if (s === 0 || s === 8) e.kick(o, t, 0.75);
    if (bar === 15 && s >= 12) e.snare(o, t, 0.12 + 0.05 * (s - 12));
    else if (s === 4 || s === 12) { e.clap(o, t, 0.3); e.snare(o, t, 0.1); }
    e.shaker(q.hats, t, s % 4 === 2 ? 0.06 : 0.022);                 // brushy shuffle
    if (s === 0 && bar % 8 === 0 && step > 0) e.cymbal(o, t, 0.08);
    const r = rootIn(ch, 38);
    if (s === 0) e.bass(o, t, r, sd * 3, 0.28, 600);
    if (s === 8) e.bass(o, t, r + 7 > 50 ? r - 5 : r + 7, sd * 3, 0.25, 600);
    if (s === 14 && (bar & 3) === 3) e.bass(o, t, r + 4, sd, 0.18, 600);   // walk-up
    if (s === 4 || s === 12) chordIn(ch, 59).forEach((n, i) => e.pluck(i & 1 ? q.R : q.L, null, t + i * 0.006, n, 0.03, 'sawtooth', 0.07, 2200));
    if (fid) {
      if (!(s & 1)) e.pluck(q.R, null, t, chordIn(ch, 62)[this.roll[s >> 1]], 0.02, 'square', 0.08, 3200);   // banjo roll
      const ev = this.fiddle[mbar * 16 + s];
      if (ev) e.lead(o, q.send, t, ev.n, ev.len * sd * 0.95, 0.055, 'fiddle');
    } else {
      if (s === 0) { const dn = chordIn(ch, 62); e.lead(q.L, null, t, dn[0], sd * 15, 0.016, 'fiddle'); e.lead(q.L, null, t, dn[1], sd * 15, 0.014, 'fiddle'); }
      const ev = this.twang[mbar * 16 + s];
      if (ev) e.twang(o, q.send, t, ev.n, ev.len * sd, 0.1, null, 0.35);
    }
  },
};

// CALIFORNIA: E major, 152 BPM. Surf rock: driving drums with tom fills, walking 8th bass, offbeat strums,
// a twangy lead drenched in "spring" reverb; the B section switches to tremolo picking. 16 bars.
const CALIFORNIA = {
  key: { tonic: 4, minor: false },
  bpm: 152,
  echo: (60 / 152) * 0.75,
  gain: 0.73,
  rev: 0.16,
  leadRev: 0.9,
  tape: { lp: 10500, wow: 0.0008 },
  ch: parseChords('E C#m A B E C#m A B A B E C#m A B E B'),
  mel: parseMelody(`
    E5 . . E5 . . G#5 . B5 - - - G#5 . E5 . |
    C#5 . . E5 . . G#5 . C#6 - - - B5 . G#5 . |
    A5 . . A5 . . C#6 . E6 - - - C#6 . A5 . |
    B5 - - - D#6 - - - F#6 - - - D#6 . B5 . |
    E5 . . E5 . . G#5 . B5 - - - E6 . D#6 . |
    C#6 . . B5 . . G#5 . E5 - - - G#5 . B5 . |
    C#6 - - - B5 - A5 - C#6 - - - E6 - - - |
    D#6 - - - - - - - F#6 - - - B5 - - - |
    E6 - - - - - - - C#6 - - - A5 - - - |
    F#6 - - - - - - - D#6 - - - B5 - - - |
    G#6 - - - - - - - E6 - - - B5 - - - |
    G#6 - - - E6 - - - C#6 - - - E6 - - - |
    A6 - - - - - - - E6 - - - C#6 - - - |
    F#6 - - - D#6 - - - B5 - - - D#6 - - - |
    E6 - - - B5 - - - G#5 - - - B5 - - - |
    D#6 - - - - - - - F#6 - - - - - - -`),
  toms: [200, 165, 135, 110],
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 16, B = bar >= 8, ch = this.ch[bar];
    if (s === 0 || s === 8 || (s === 6 && B)) e.kick(o, t, 0.85);
    const fill = (bar === 7 || bar === 15) && s >= 12;
    if (fill) e.tom(o, t, this.toms[s - 12], 0.32);
    else if (s === 4 || s === 12) e.snare(o, t, 0.34);
    if (!(s & 1)) e.hat(q.hats, t, s % 4 === 0 ? 0.08 : 0.05);
    else if (B) e.hat(q.hats, t, 0.025);
    if (s === 0 && (bar === 0 || bar === 8) && step > 0) e.cymbal(o, t, 0.1);
    if (!(s & 1)) {
      const third = ch.minor ? 3 : 4, six = ch.minor ? 8 : 9;
      const iv = [0, third, 7, six, 12, six, 7, third][s >> 1];
      e.bass(o, t, rootIn(ch, 40) + iv, sd * 1.7, 0.23, 750);
    }
    if (s % 4 === 2) chordIn(ch, 52).forEach((n, i) => e.pluck(i & 1 ? q.R : q.L, null, t + i * 0.007, n, 0.022, 'sawtooth', 0.06, 1800));
    const ev = this.mel[bar * 16 + s];
    if (ev) {
      e.twang(o, q.send, t, ev.n - 12, ev.len * sd, 0.1, q.wetIn, B ? sd * 1.2 : 0.45);
      q.hold = { n: ev.n - 12, end: step + ev.len };
    } else if (B && q.hold && step < q.hold.end) {
      e.twang(o, null, t, q.hold.n, sd, 0.075, q.wetIn, sd * 1.2);   // tremolo picking
    }
  },
};

// CREATOR: C major, 92 BPM, lightly swung. Calm and plinky: marimba melody, soft pizzicato bass, woodblock and
// shaker, little marimba chord taps. Second pass moves the tune to a music box with a counter-sparkle.
const CREATOR = {
  key: { tonic: 0, minor: false },
  bpm: 92,
  echo: (60 / 92) * 0.75,
  gain: 1.58,
  rev: 0.22,
  tape: { lp: 9000, wow: 0.001 },
  ch: parseChords('C Am F G C Em F G'),
  mel: parseMelody(`
    E5 . G5 . C6 . G5 . E5 . G5 . . . . . |
    A5 . . C6 . . A5 . E5 . . . . . . . |
    F5 . A5 . C6 . A5 . F5 . A5 . . . G5 . |
    G5 . . B5 . . D6 . . . . . . . . . |
    E6 . D6 . C6 . G5 . E5 . G5 . . . . . |
    E5 . . G5 . . B5 . . . G5 . . . . . |
    A5 . . C6 . . F6 . . . E6 . D6 . C6 . |
    B5 . . . D6 . . . G5 . . . . . . .`),
  box: [2, 0, 1, 2],
  stepDur() { return sixteenth(this.bpm); },
  tick(q, step, t0, sd) {
    const e = q.e, o = q.mix, s = step % 16, bar = Math.floor(step / 16) % 8, pass = (step >> 7) & 1, ch = this.ch[bar];
    const t = t0 + (s & 1 ? sd * 0.14 : 0);
    if (s === 0) e.kick(o, t, 0.5);
    if (s === 10) e.kick(o, t, 0.26);
    if (s === 4 || s === 12) e.rim(o, t, 0.14, 1100);
    if (!(s & 1)) e.shaker(q.hats, t, s % 4 === 2 ? 0.035 : 0.018);
    const r = rootIn(ch, 36);
    if (s === 0) e.bass(o, t, r, sd * 2.5, 0.2, 320);
    if (s === 8) e.bass(o, t, r + 7, sd * 2.5, 0.16, 320);
    if (s === 4 || s === 12) { const tn = chordIn(ch, 60); e.marimba(q.L, null, t, tn[1], 0.03); e.marimba(q.R, null, t, tn[2], 0.03); }
    if (pass && s % 4 === 2) e.bell(q.R, q.send, t, chordIn(ch, 76)[this.box[(s >> 2) % 4]], 0.022, 0.6);
    const ev = this.mel[bar * 16 + s];
    if (ev) {
      if (pass) { e.bell(o, q.send, t, ev.n + 12, 0.055, 0.8); e.marimba(o, null, t, ev.n, 0.05); }
      else e.marimba(o, q.send, t, ev.n, 0.11, 0.4);
    }
  },
};

const THEMES = { menu: MENU, quiz: QUIZ, alaska: ALASKA, texas: TEXAS, california: CALIFORNIA, creator: CREATOR };
const ALIAS = { games: 'menu' };

// ------------------------------------------------------------------ SFX (this = Engine, o = per-voice output)
// gap = min seconds between two of the same sound (queue: nudge later instead of dropping), max = voice cap,
// lvl = level trim (tuned with dev/A-audio.html so the main SFX peak a few dB above the music).
const SFX = {
  coin: {
    lvl: 2.0, gap: 0.035, queue: true, max: 6,
    fn(o, t) {
      // pitch walks up the pentatonic as coins land in quick succession (resets after a 0.35 s pause)
      this.coinRun = this.lastCoin != null && t - this.lastCoin < 0.35 ? this.coinRun + 1 : 0;
      this.lastCoin = t;
      const n = this.pk(3 + Math.min(this.coinRun, 9), 5), f = mf(n);
      this.tone(o, 'sine', f, t, 0.002, 0.2, 0.07);
      this.tone(o, 'sine', f * 1.004, t, 0.002, 0.08, 0.1);
      this.tone(o, 'sine', f * 2, t, 0.002, 0.06, 0.035);
      this.tone(o, 'triangle', f * 3, t, 0.001, 0.025, 0.015);
      this.nz(o, t, 'highpass', 7000, 0.7, 0.001, 0.05, 0.005);
      return 0.55;
    },
  },
  correct: {
    lvl: 1.55, gap: 0.1,
    fn(o, t) {
      [0, 2, 3].forEach((d, i) => {
        const last = i === 2;
        this.chime(o, t + i * 0.085, this.pk(d + 5, 4), last ? 0.24 : 0.19, last ? 0.22 : 0.08);
        this.tone(o, 'triangle', mf(this.pk(d, 4)), t + i * 0.085, 0.005, 0.05, last ? 0.2 : 0.06);
      });
      this.tone(o, 'sine', mf(this.pk(10, 4)), t + 0.2, 0.004, 0.04, 0.12);
      return 1.6;
    },
  },
  wrong: {
    lvl: 1.38, gap: 0.2,
    fn(o, t) {
      // friendly "boo-boop": two round, slightly drooping notes a major third apart (no buzz, no dissonance)
      const lp = this._filt('lowpass', 1800, 0.6); lp.connect(o);
      [[0, this.pk(2, 4), 0.06], [0.15, this.pk(0, 4), 0.1]].forEach(([d, n, tau]) => {
        const f = mf(n), tt = t + d;
        this.tone(lp, 'sine', f, tt, 0.012, 0.36, tau, [1.05, 0.09, 0.96]);
        this.tone(lp, 'triangle', f * 2, tt, 0.01, 0.07, tau * 0.7, [1.05, 0.09, 0.96]);
      });
      this.nz(lp, t, 'lowpass', 600, 0.7, 0.003, 0.1, 0.012);   // the soft "b" of bonk
      return 0.9;
    },
  },
  streak: {
    lvl: 1.36, gap: 0.3, max: 2,
    fn(o, t, { n = 3 }) {
      const k = Math.max(3, Math.min(12, (n | 0) || 3)), count = Math.min(12, 3 + k);
      const sp = 0.055;
      for (let i = 0; i < count; i++) {
        const nn = this.pk(i, 5);
        this.chime(o, t + i * sp, nn, 0.13, 0.08);
        this.tone(o, 'square', mf(nn), t + i * sp, 0.004, 0.018, 0.03);
      }
      const end = t + count * sp;
      [0, 2, 3, 5].forEach((d) => this.chime(o, end, this.pk(d, 5), 0.08, 0.35));
      if (k >= 5) { for (const d of [0, 2, 4]) this.lead(o, null, end, this.sc(d, 4), 0.5, 0.04, 'brass'); this.kick(o, end, 0.45); }
      if (k >= 10) { this.cymbal(o, end, 0.12, 1.6); this.bass(o, end, this.sc(0, 2), 0.5, 0.2, 600); }
      this.duck(t, 0.55, count * sp + 0.4, 0.6);
      return count * sp + 1.4;
    },
  },
  reveal: {
    lvl: 2.8, gap: 0.2, max: 2,
    fn(o, t) {
      const n = this._noise(t, 1), hp = this._filt('highpass', 6500, 0.6), g = this._gain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.18); g.gain.setTargetAtTime(0, t + 0.2, 0.12);
      n.connect(hp); hp.connect(g); g.connect(o); this._end(n, [n, hp, g]);
      [12, 10, 13, 11, 14, 12].forEach((d, i) => this.tone(o, 'sine', mf(this.pk(d, 4)), t + 0.02 + i * 0.045, 0.006, 0.06 - i * 0.006, 0.08));
      return 1.0;
    },
  },
  unlock: {
    gap: 0.3, max: 2,
    fn(o, t) {
      // click-clack of the lock
      this.nz(o, t, 'bandpass', 2600, 2, 0.001, 0.32, 0.006);
      this.tone(o, 'triangle', 320, t, 0.001, 0.2, 0.02, [1, 0.03, 0.7]);
      this.nz(o, t + 0.07, 'bandpass', 1800, 2, 0.001, 0.28, 0.008);
      this.tone(o, 'triangle', 240, t + 0.07, 0.001, 0.18, 0.025, [1, 0.03, 0.7]);
      // magical rising sparkle
      for (let i = 0; i < 9; i++) this.tone(o, 'sine', mf(this.pk(3 + i, 5)), t + 0.16 + i * 0.032, 0.003, 0.08, 0.06);
      // and the chord
      const c = t + 0.48;
      for (const d of [0, 2, 4]) { this.chime(o, c, this.sc(d, 5), 0.1, 0.45); this.lead(o, null, c, this.sc(d, 4), 0.7, 0.035, 'brass'); }
      this.bass(o, c, this.sc(0, 2), 0.7, 0.2, 500);
      this.nz(o, c, 'highpass', 7000, 0.6, 0.05, 0.04, 0.25);
      this.duck(t, 0.4, 1.3, 0.8);
      return 2.4;
    },
  },
  locked: {
    lvl: 2.0, gap: 0.25, max: 2,
    fn(o, t) {
      [[0, 1], [0.055, 0.8], [0.11, 0.9], [0.19, 0.6]].forEach(([d, v]) => {
        this.nz(o, t + d, 'bandpass', 1000 + Math.random() * 300, 1.6, 0.001, 0.26 * v, 0.012);
        this.tone(o, 'triangle', 150 + Math.random() * 30, t + d, 0.002, 0.26 * v, 0.025);
      });
      return 0.45;
    },
  },
  record: {
    gap: 0.5, max: 1,
    fn(o, t) {
      // NEW RECORD: "ta-ta-ta TAA, ta-TAAA" on brass, timpani roll and a cymbal (written in C, moved to the key)
      const x = this.home();
      const mel = [[0, 67, 0.08], [0.1, 67, 0.08], [0.2, 67, 0.08], [0.3, 72, 0.3], [0.62, 76, 0.12], [0.76, 79, 0.75]];
      for (const [d, n, len] of mel) { this.lead(o, null, t + d, n + x, len, 0.11, 'brass'); this.bell(o, null, t + d, n + x + 12, 0.025, 0.3); }
      const chords = [[0.3, 0.3, [60, 64, 67], 48], [0.62, 0.12, [60, 65, 69], 53], [0.76, 0.8, [64, 67, 72], 48]];
      for (const [d, len, notes, b] of chords) {
        for (const n of notes) this.lead(o, null, t + d, n + x, len, 0.04, 'brass');
        this.bass(o, t + d, b - 12 + x, len, 0.25, 600);
      }
      this.kick(o, t + 0.3, 0.6);
      for (let i = 0; i < 8; i++) this.timpani(o, t + 0.34 + i * 0.05, 90 + x, 0.08 + i * 0.025);
      this.kick(o, t + 0.76, 0.8); this.cymbal(o, t + 0.76, 0.16, 2); this.timpani(o, t + 0.76, 80 + x, 0.4);
      this.duck(t, 0.2, 1.4, 0.9);
      return 2.6;
    },
  },
  fanfare: {
    gap: 0.5, max: 1,
    fn(o, t) {
      // level complete: quick bright run up, then a warm major chord with a sparkle
      [0, 2, 3, 5].forEach((d, i) => { const n = this.pk(d, 5); this.chime(o, t + i * 0.07, n, 0.14, 0.08); this.lead(o, null, t + i * 0.07, n, 0.06, 0.035, 'chip'); });
      const c = t + 0.3;
      for (const d of [0, 2, 4, 7]) { this.lead(o, null, c, this.sc(d, 4), 0.55, 0.035, 'brass'); this.chime(o, c, this.sc(d, 5), 0.06, 0.3); }
      this.bass(o, c, this.sc(0, 2), 0.55, 0.22, 600);
      this.kick(o, c, 0.55); this.cymbal(o, c, 0.08, 1.2);
      this.duck(t, 0.35, 0.9, 0.6);
      return 1.6;
    },
  },
  countdown: {
    lvl: 1.66, gap: 0.25,
    fn(o, t) {
      const f = mf(this.pk(3, 5));
      for (const [type, v] of [['triangle', 0.24], ['sine', 0.14]]) {
        const os = this._osc(type, f, t), g = this._gain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.006);
        g.gain.setValueAtTime(v, t + 0.13); g.gain.setTargetAtTime(0, t + 0.13, 0.025);
        os.connect(g); g.connect(o); os.start(t); os.stop(t + 0.35); this._end(os, [os, g]);
      }
      return 0.4;
    },
  },
  go: {
    lvl: 1.48, gap: 0.25, max: 1,
    fn(o, t) {
      const f = mf(this.pk(5, 5));
      for (const [type, v, m] of [['triangle', 0.26, 1], ['sine', 0.12, 2], ['square', 0.025, 1]]) {
        const os = this._osc(type, f * m, t), g = this._gain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.008);
        g.gain.setValueAtTime(v * 0.9, t + 0.42); g.gain.setTargetAtTime(0, t + 0.42, 0.06);
        os.connect(g); g.connect(o); os.start(t); os.stop(t + 0.85); this._end(os, [os, g]);
      }
      this.whooshNz(o, t + 0.05, 0.45, 400, 4500, 0.22);
      return 1.0;
    },
  },

  // ---- Alaska
  hit: {
    lvl: 1.17, gap: 0.12, max: 2,
    fn(o, t) {
      this.tone(o, 'sine', 900, t, 0.003, 0.3, 0.05, [1, 0.12, 0.15]);         // soft zap down
      this.tone(o, 'triangle', 1800, t, 0.002, 0.06, 0.03, [1, 0.1, 0.2]);
      this.kick(o, t, 0.4);                                                      // thud
      // reverse twinkle: notes swell in and stop short, walking down (a "rewind" to the checkpoint)
      [12, 10, 8, 6].forEach((d, i) => {
        const tt = t + 0.16 + i * 0.07, os = this._osc('sine', mf(this.pk(d, 4)), tt), g = this._gain();
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.07, tt + 0.065); g.gain.setTargetAtTime(0, tt + 0.066, 0.008);
        os.connect(g); g.connect(o); os.start(tt); os.stop(tt + 0.14); this._end(os, [os, g]);
      });
      return 0.7;
    },
  },
  checkpoint: {
    lvl: 1.66, gap: 0.2, max: 2,
    fn(o, t) {
      this.chime(o, t, this.pk(5, 5), 0.15, 0.3);
      this.chime(o, t, this.pk(7, 5), 0.1, 0.28);
      this.chime(o, t + 0.06, this.pk(8, 5), 0.11, 0.35);
      this.tone(o, 'sine', mf(this.pk(5, 5)) * 1.006, t, 0.01, 0.06, 0.4);
      this.nz(o, t, 'highpass', 8000, 0.6, 0.02, 0.03, 0.1);
      return 2.0;
    },
  },
  whoosh: {
    lvl: 2.24, gap: 0.08, max: 3,
    fn(o, t) { this.whooshNz(o, t, 0.3, 350, 3200, 0.3); return 0.8; },
  },
  boost: {
    lvl: 1.95, gap: 0.15, max: 2,
    fn(o, t) {
      const len = 0.38, lp = this._filt('lowpass', 600, 1.5), g = this._gain();
      lp.frequency.setValueAtTime(600, t); lp.frequency.exponentialRampToValueAtTime(5000, t + len);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.11, t + 0.04); g.gain.setValueAtTime(0.11, t + len - 0.08); g.gain.setTargetAtTime(0, t + len - 0.08, 0.05);
      const oscs = [this._osc('sawtooth', 160, t), this._osc('sawtooth', 160, t)]; oscs[1].detune.value = 18;
      for (const os of oscs) { os.frequency.exponentialRampToValueAtTime(880, t + len); os.connect(lp); os.start(t); os.stop(t + len + 0.4); }
      lp.connect(g); g.connect(o); this._end(oscs[0], [...oscs, lp, g]);
      this.whooshNz(o, t, len, 600, 7000, 0.18);
      this.tone(o, 'sine', mf(this.pk(10, 4)), t + len - 0.04, 0.004, 0.08, 0.08);
      return 1.0;
    },
  },

  // ---- Texas
  catch: {
    lvl: 2.45, gap: 0.03, queue: true, max: 4,
    fn(o, t, { i = 0 }) {
      const n = this.pk(5 + Math.min(Math.max(0, i | 0), 10), 4), f = mf(n);
      this.pluck(o, null, t, n, 0.2, 'square', 0.12, Math.min(6000, f * 6));
      this.tone(o, 'sine', f * 2, t, 0.002, 0.08, 0.06);
      this.nz(o, t, 'highpass', 6500, 0.7, 0.001, 0.04, 0.005);
      return 0.5;
    },
  },
  miss: {
    lvl: 1.58, gap: 0.15, max: 2,
    fn(o, t) {
      this.tone(o, 'sine', 150, t, 0.004, 0.45, 0.07, [1, 0.25, 0.42]);          // thud
      this.nz(o, t, 'lowpass', 600, 0.8, 0.002, 0.25, 0.04);
      // little "womp": a saw through a wah that opens then closes, pitch sagging
      const lp = this._filt('lowpass', 300, 5), g = this._gain(), os = this._osc('sawtooth', mf(this.pk(0, 3)), t + 0.06);
      lp.frequency.setValueAtTime(300, t + 0.06); lp.frequency.exponentialRampToValueAtTime(1100, t + 0.14); lp.frequency.exponentialRampToValueAtTime(280, t + 0.4);
      os.frequency.exponentialRampToValueAtTime(mf(this.pk(0, 3)) * 0.84, t + 0.4);
      g.gain.setValueAtTime(0, t + 0.06); g.gain.linearRampToValueAtTime(0.14, t + 0.09); g.gain.setTargetAtTime(0, t + 0.3, 0.04);
      os.connect(lp); lp.connect(g); g.connect(o); os.start(t + 0.06); os.stop(t + 0.6); this._end(os, [os, lp, g]);
      return 0.7;
    },
  },

  // ---- California
  jump: {
    lvl: 1.64, gap: 0.04, max: 2,
    fn(o, t) {
      const os = this._osc('sine', 230, t), g = this._gain(), tri = this._osc('triangle', 460, t), tg = this._gain(0.25);
      os.frequency.exponentialRampToValueAtTime(700, t + 0.15); tri.frequency.exponentialRampToValueAtTime(1400, t + 0.15);
      const lfo = this._osc('sine', 24, t), lg = this._gain(0);    // springy wobble that settles
      lg.gain.setValueAtTime(90, t); lg.gain.setTargetAtTime(0, t + 0.02, 0.06);
      lfo.connect(lg); lg.connect(os.detune); lg.connect(tri.detune);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.28, t + 0.008); g.gain.setTargetAtTime(0, t + 0.12, 0.04);
      os.connect(g); tri.connect(tg); tg.connect(g); g.connect(o);
      for (const x of [os, tri, lfo]) { x.start(t); x.stop(t + 0.4); }
      this._end(os, [os, tri, tg, lfo, lg, g]);
      return 0.45;
    },
  },
  land: {
    lvl: 1.58, gap: 0.06, max: 2,
    fn(o, t) {
      this.tone(o, 'sine', 140, t, 0.003, 0.4, 0.04, [1, 0.08, 0.4]);
      this.nz(o, t, 'lowpass', 450, 0.7, 0.002, 0.18, 0.02);
      return 0.3;
    },
  },
  crash: {
    lvl: 1.26, gap: 0.3, max: 1,
    fn(o, t) {
      // cartoon tumble: bonk-bonk-bonk-bonk down the hill, a slide whistle falling, a final flop
      [[0, 280], [0.1, 230], [0.19, 190], [0.3, 150], [0.43, 110]].forEach(([d, f0], i) => {
        this.tom(o, t + d, f0, 0.32 - i * 0.03);
        this.nz(o, t + d, 'lowpass', 700, 0.8, 0.002, 0.12, 0.02);
      });
      const os = this._osc('sine', 1300, t), g = this._gain(), lfo = this._osc('sine', 7, t), lg = this._gain(25);
      os.frequency.exponentialRampToValueAtTime(330, t + 0.55);
      lfo.connect(lg); lg.connect(os.detune);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.03); g.gain.setTargetAtTime(0, t + 0.5, 0.04);
      os.connect(g); g.connect(o); os.start(t); os.stop(t + 0.8); lfo.start(t); lfo.stop(t + 0.8);
      this._end(os, [os, g, lfo, lg]);
      this.duck(t, 0.6, 0.5, 0.4);
      return 1.0;
    },
  },
  pickup: {
    lvl: 2.4, gap: 0.04, queue: true, max: 4,
    fn(o, t) {
      this.chime(o, t, this.pk(7, 5), 0.13, 0.05);
      this.chime(o, t + 0.045, this.pk(10, 5), 0.15, 0.1);
      this.nz(o, t, 'highpass', 7500, 0.7, 0.001, 0.04, 0.005);
      return 0.6;
    },
  },

  // ---- Creator
  place: {
    lvl: 2.5, gap: 0.03, max: 3,
    fn(o, t) {
      this.tone(o, 'sine', 900, t, 0.003, 0.3, 0.035, [0.36, 0.05]);
      this.tone(o, 'triangle', 1800, t + 0.01, 0.002, 0.05, 0.02);
      this.nz(o, t, 'bandpass', 3000, 1.2, 0.001, 0.06, 0.004);
      return 0.3;
    },
  },
  pop: {
    lvl: 2.5, gap: 0.03, max: 3,
    fn(o, t) {
      const f = 1400 * Math.pow(2, (Math.random() - 0.5) * 0.3);
      this.tone(o, 'sine', f, t, 0.002, 0.28, 0.02, [0.36, 0.025]);
      this.nz(o, t, 'bandpass', 3200, 1.5, 0.001, 0.07, 0.004);
      return 0.25;
    },
  },
  stamp: {
    gap: 0.2, max: 2,
    fn(o, t) {
      this.kick(o, t, 0.9);
      this.tone(o, 'sine', 95, t, 0.004, 0.5, 0.1, [1.3, 0.05, 0.55]);
      this.tone(o, 'triangle', 200, t, 0.003, 0.16, 0.05, [1.2, 0.06, 0.7]);   // rubbery squish
      this.nz(o, t, 'lowpass', 900, 0.8, 0.002, 0.35, 0.05);
      this.duck(t, 0.5, 0.2, 0.4);
      return 0.9;
    },
  },
  save: {
    lvl: 1.84, gap: 0.3, max: 2,
    fn(o, t) {
      [3, 5, 7].forEach((d, i) => this.chime(o, t + i * 0.09, this.pk(d, 5), i === 2 ? 0.2 : 0.15, i === 2 ? 0.3 : 0.09));
      [10, 12, 13].forEach((d, i) => this.tone(o, 'sine', mf(this.pk(d, 5)), t + 0.24 + i * 0.035, 0.002, 0.05, 0.04));
      this.tone(o, 'triangle', mf(this.pk(0, 4)), t + 0.18, 0.006, 0.07, 0.25);
      return 1.8;
    },
  },
  delete: {
    lvl: 3.9, gap: 0.15, max: 2,
    fn(o, t) {
      this.whooshNz(o, t, 0.24, 2600, 380, 0.3);
      this.tone(o, 'sine', 640, t, 0.006, 0.12, 0.06, [1, 0.22, 0.25]);
      this.nz(o, t + 0.2, 'lowpass', 750, 0.7, 0.006, 0.3, 0.055);   // poof
      return 0.8;
    },
  },
  paint: {
    lvl: 2.4, gap: 0.05, max: 3,
    fn(o, t) {
      const r = Math.pow(2, (Math.random() - 0.5) * 0.35);
      this.nz(o, t, 'bandpass', 1800 * r, 1.3, 0.004, 0.22, 0.03, [2200 * r, 900 * r, 0.09]);   // splash
      this.tone(o, 'sine', 560 * r, t + 0.01, 0.004, 0.18, 0.035, [0.8, 0.05, 1.5]);           // bubbly blip
      return 0.4;
    },
  },
};

// ------------------------------------------------------------------ loudness meter (dev/test: ITU-R BS.1770)

function kFilters(sr) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const hp = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  return [shelf, hp];
}
function biquadRun(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
  }
  return y;
}
// Integrated loudness (gated) and max momentary (400 ms).
function loudness(buf) {
  const sr = buf.sampleRate, [sh, hp] = kFilters(sr);
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(biquadRun(biquadRun(buf.getChannelData(c), sh), hp));
  const hop = Math.floor(sr * 0.1), nh = Math.floor(buf.length / hop);
  const hopE = new Float64Array(nh);
  for (let h = 0; h < nh; h++) {
    let s = 0;
    for (const d of chans) for (let i = h * hop, e = i + hop; i < e; i++) s += d[i] * d[i];
    hopE[h] = s / hop;
  }
  const L = (z) => (z > 0 ? -0.691 + 10 * Math.log10(z) : -Infinity);
  const mom = [];
  for (let h = 0; h + 4 <= nh; h++) mom.push((hopE[h] + hopE[h + 1] + hopE[h + 2] + hopE[h + 3]) / 4);
  const abs = mom.filter((z) => L(z) > -70);
  const mean = (arr) => arr.reduce((p, q) => p + q, 0) / (arr.length || 1);
  const rel = L(mean(abs)) - 10;
  const gated = abs.filter((z) => L(z) > rel);
  const r1 = (x) => (Number.isFinite(x) ? +x.toFixed(1) : -99);
  return { lufs: r1(L(mean(gated))), mMax: r1(mom.length ? Math.max(...mom.map(L)) : -Infinity) };
}

// ------------------------------------------------------------------ public facade

let ctx = null;
let eng = null;
let musicOn = true;
let sfxOn = true;
let musicVol = DEF_MVOL;
let sfxVol = DEF_SVOL;
let paused = false;
let want = null;        // theme the game wants playing (kept while music is off or before unlock)
let timer = 0;
let primed = false;
let sleepTimer = 0;
let warp = 1;

const clamp01 = (x, d) => { const v = +x; return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d; };
const hasDoc = typeof document !== 'undefined';
const hidden = () => hasDoc && document.hidden;
const state = () => ({ musicOn, sfxOn, musicVol, sfxVol, paused });
const applyLevels = (tau = 0.05) => { if (eng) eng.levels(state(), tau); };
const anyOn = () => musicOn || sfxOn;

function ensure() {
  if (eng) return eng;
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch (_) { try { ctx = new AC(); } catch (__) { return null; } }
  eng = new Engine(ctx);
  eng.levels(state(), 0);
  return eng;
}
function resume() {
  if (ctx && ctx.state !== 'running' && !hidden() && anyOn()) { try { ctx.resume().catch(() => {}); } catch (_) { /* ignore */ } }
}
// Everything muted: suspend the context once the fades are done (no CPU, lets the device sleep the audio).
function sleepSoon() {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => {
    sleepTimer = 0;
    if (ctx && !anyOn() && ctx.state === 'running') { try { ctx.suspend().catch(() => {}); } catch (_) { /* ignore */ } }
  }, 900);
}
function loop() {
  timer = 0;
  if (!eng || hidden() || paused) return;
  try { eng.schedule(ctx.currentTime + LOOKAHEAD); } catch (err) { console.error('audio:', err); }
  if (eng.seqs.length) timer = setTimeout(loop, TICK_MS);
}
function kick() { if (!timer && eng && eng.seqs.length && !hidden() && !paused) loop(); }
function now() { return ctx.currentTime + 0.03; }

function startWanted() {
  if (!eng || !musicOn) return;
  if (eng.cur && eng.cur.name === want) return;   // already playing: no-op
  const t = now();
  if (eng.cur) eng.stopTheme(eng.cur, t, XFADE);
  if (want) eng.startTheme(want, t + 0.02, eng.seqs.length ? XFADE : 0.15);
  kick();
}

export const audio = {
  unlock() {
    if (!ensure()) return;
    resume();
    if (!primed) {
      primed = true;
      try {   // iOS: a silent buffer played inside the gesture fully opens the output
        const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
        s.buffer = b; s.connect(ctx.destination); s.start(0);
      } catch (_) { /* ignore */ }
    }
    startWanted();
  },
  get ctx() { return ctx; },
  get sfxBus() { return eng ? eng.sfxIn : null; },
  get playing() { return eng && eng.cur ? eng.cur.name : null; },
  get musicOn() { return musicOn; },
  get sfxOn() { return sfxOn; },
  get musicVolume() { return musicVol; },
  get sfxVolume() { return sfxVol; },
  get paused() { return paused; },

  playMusic(name) {
    const n = ALIAS[name] || name;
    want = n && THEMES[n] ? n : null;
    if (!eng) return;            // before the first gesture: remembered, started by unlock()
    resume();
    if (!want) { if (eng.cur) eng.stopTheme(eng.cur, now(), XFADE); return; }
    startWanted();
  },
  stopMusic() { this.playMusic(null); },
  sfx(name, opts) {
    if (!sfxOn || !eng || !SFX[name]) return;
    if (ctx.state !== 'running') { resume(); if (ctx.state !== 'running') return; }   // never queue sounds for later
    try { eng.play(name, opts || {}, now()); } catch (err) { console.warn('audio.sfx', name, err); }
  },
  /** Game time scale (1 = normal, 0.25 = deep slow-mo): dips a low-pass on the music. Safe to call per frame. */
  setTimeWarp(k) {
    let v = +k; if (!Number.isFinite(v)) v = 1;
    v = Math.max(0.25, Math.min(1, v));
    if (v === warp) return;
    warp = v;
    if (!eng) return;
    const amt = (1 - v) / 0.75;
    const f = 20000 * Math.pow(700 / 20000, amt);   // 20 kHz → ~700 Hz, exponential so it sounds even
    try { eng.warpLP.frequency.setTargetAtTime(f, ctx.currentTime, 0.03); } catch (_) { /* ignore */ }
  },
  pauseMusic() {
    if (paused) return;
    paused = true;
    if (timer) { clearTimeout(timer); timer = 0; }
    applyLevels(0.04);
  },
  resumeMusic() {
    if (!paused) return;
    paused = false;
    if (eng) { const t = ctx.currentTime + 0.05; for (const q of eng.seqs) if (q.next < t) q.next = t; }
    applyLevels(0.06);
    kick();
  },
  setMusicOn(b) {
    musicOn = !!b;
    if (!eng) return;
    applyLevels(0.05);
    if (musicOn) { resume(); startWanted(); } else if (eng.cur) eng.stopTheme(eng.cur, ctx.currentTime, 0.3);   // stop scheduling: no CPU while off
    if (!anyOn()) sleepSoon();
  },
  setSfxOn(b) {
    sfxOn = !!b;
    if (!eng) return;
    applyLevels(0.03);
    if (sfxOn) resume(); else if (!anyOn()) sleepSoon();
  },
  setMusicVolume(v) { musicVol = clamp01(v, musicVol); applyLevels(0.04); },
  setSfxVolume(v) { sfxVol = clamp01(v, sfxVol); applyLevels(0.04); },

  // ---- dev/test hook: render into an OfflineAudioContext through the same engine and return level stats.
  // what: a theme name, 'sfx:<name>', or 'none'. opts: events [[sec, sfxName, sfxOpts]], theme (music under the
  // events), sfxOpts (for 'sfx:<name>'), mute 'music'|'sfx', musicVol, sfxVol, keep (return .buffer), clip.
  async _render(what, seconds = 6, opts = {}) {
    const { clip = true, sampleRate = 44100, keep = false, mute = null } = opts;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oc = new OAC(2, Math.ceil(seconds * sampleRate), sampleRate);
    const e = new Engine(oc, { clip });
    e.levels({ musicOn: mute !== 'music', sfxOn: mute !== 'sfx', musicVol: opts.musicVol ?? DEF_MVOL, sfxVol: opts.sfxVol ?? DEF_SVOL }, 0);
    const started = performance.now();
    let events = (opts.events || []).slice();
    const theme = THEMES[what] ? what : opts.theme || null;
    if (what.startsWith('sfx:')) events.unshift([0.05, what.slice(4), opts.sfxOpts || {}]);
    if (theme) e.startTheme(theme, 0.05, 0.01);
    events = events.sort((x, y) => x[0] - y[0]);
    for (let tt = 0; tt < seconds;) {
      tt = Math.min(seconds, tt + 0.1);
      while (events.length && events[0][0] <= tt) { const [et, name, o] = events.shift(); e.schedule(et); e.play(name, o || {}, et); }
      e.schedule(tt);
    }
    const buf = await oc.startRendering();
    let peak = 0, sum = 0, nan = 0;
    const N = buf.length;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < N; i++) {
        const x = d[i];
        if (x !== x) { nan++; continue; }
        const a = x < 0 ? -x : x;
        if (a > peak) peak = a;
        sum += x * x;
      }
    }
    const rms = Math.sqrt(sum / (N * buf.numberOfChannels));
    const ld = nan ? { lufs: NaN, mMax: NaN } : loudness(buf);
    const res = {
      what, seconds, peakDb: +(20 * Math.log10(peak || 1e-9)).toFixed(2), rmsDb: +(20 * Math.log10(rms || 1e-9)).toFixed(1),
      lufs: ld.lufs, mMax: ld.mMax, nan, ms: Math.round(performance.now() - started),
    };
    if (keep) res.buffer = buf;
    return res;
  },
  _themes: THEMES,
  get _eng() { return eng; },   // dev introspection (live meter in dev checks)
  _sfxNames: Object.keys(SFX),
};

if (hasDoc) {
  // Stop scheduling (and let the device sleep the audio) while the page is hidden; resume when visible.
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) {
      if (timer) { clearTimeout(timer); timer = 0; }
      try { ctx.suspend().catch(() => {}); } catch (_) { /* ignore */ }
    } else {
      resume();
      kick();
    }
  });
  // iOS can leave the context 'suspended'/'interrupted' (calls, Siri, app switch): any later tap revives it.
  const revive = () => { if (ctx && ctx.state !== 'running') { resume(); kick(); } };
  for (const ev of ['touchend', 'pointerup', 'keydown']) document.addEventListener(ev, revive, { capture: true, passive: true });
}

export default audio;
