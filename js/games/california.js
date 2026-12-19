// california.js — "Bear Run" (owner T).
// An endless runner: the California grizzly runs right. Tap to jump (hold for higher), tap again in
// the air for a double jump. Coyote time + jump buffer. Cacti, rocks, logs and later gaps. Golden
// poppies +5, red stars +20. Score = metres + pickups. One hit ends the run.
//
// World: fixed height 600 units (ground at 470), visible width clamped to [900, 1400] units so the
// look-ahead (reaction time) is the same on iPhone and iPad. The obstacle generator spaces events by
// speed × (air time + reaction time), so every pattern is always jumpable.
import { createGame, lerp, clamp, rand, reducedMotion } from '../engine.js';
import * as sound from '../sound.js';

const NAVY = '#1d2b53', PAPER = '#f6efe0', PAPER2 = '#ebe0c8', RED = '#d63a3a', GOLD = '#f2b632';
const SKY = '#8fb8d8', GREEN = '#4f8a5b', RUST = '#c8643b', TEAL = '#3f8f8a';
const BEAR = '#8a5232', BEAR_D = '#6b3d22', MUZZLE = '#e6c393', POPPY = '#f08a2c';
const ROCK = '#a7988a', ROCK_D = '#83756a', LOG = '#9a5f36', LOG_L = '#e2b47c';
const DISPLAY = '"Bungee", "Arial Black", system-ui, sans-serif';
const UI = '"Rubik", system-ui, sans-serif';
const TAU = Math.PI * 2;

const WH = 600, GROUND = 470;
const VMIN = 760, VMAX = 1400;
const G = 3000, JUMP_V = 1060, DOUBLE_V = 920, HOLD_G = 0.45, HOLD_MAX = 0.22;
const COYOTE = 0.1, BUFFER = 0.14;
const BHW = 22, BHH = 60;                          // forgiving bear hitbox (half width, height)
const M_PER_UNIT = 1 / 50;

const MAX_OBS = 24, MAX_GAPS = 8, MAX_PICK = 48, MAX_PARTS = 200, MAX_FLOATS = 16;
const K_CACTUS = 0, K_ROCK = 1, K_LOG = 2;

function starPath(c, x, y, ro, ri, rot) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i & 1 ? ri : ro, a = rot - Math.PI / 2 + i * Math.PI / 5;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (i) c.lineTo(px, py); else c.moveTo(px, py);
  }
  c.closePath();
}
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const cv = document.createElement('canvas'); cv.width = cv.height = 160;
  const c = cv.getContext('2d'); const id = c.createImageData(160, 160); const r = rng(9);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = r(); const dark = v < 0.5;
    id.data[i] = dark ? 29 : 246; id.data[i + 1] = dark ? 43 : 239; id.data[i + 2] = dark ? 83 : 224;
    id.data[i + 3] = Math.floor(Math.abs(v - 0.5) * 2 * 30);
  }
  c.putImageData(id, 0, 0);
  grainTile = cv; return cv;
}

export default {
  id: 'california', title: 'Bear Run', state: 'CA', blurb: 'Run, jump and grab the poppies!',
  scoring: 'score', lowerIsBetter: false, music: 'california',
  howTo: [
    { icon: 'hand-tap', text: 'Tap to jump. Hold for a higher jump' },
    { icon: 'arrow-u-up-right', text: 'Tap again in the air to double jump' },
    { icon: 'sun', text: 'Poppies +5, red stars +20' },
    { icon: 'person-simple-run', text: 'Jump over cacti, rocks, logs and holes!' },
  ],
  mount,
};

function mount(canvas, host = {}) {
  const sfx = (n, o) => { try { (host.sound && host.sound.sfx ? host.sound.sfx : sound.sfx)(n, o); } catch (_) { /* no sound */ } };
  const onHud = typeof host.onHud === 'function' ? host.onHud : () => {};
  const onFinish = typeof host.onFinish === 'function' ? host.onFinish : () => {};
  const RM = reducedMotion();

  // ---- layout ----
  let BEAR_SX = 230;                                 // bear's x from the left edge of the view (20% of it)
  let scale = 1, offY = 0, dpr = 1, vw = 1, vh = 1, VW = 1000, bottomW = WH, topW = 0;
  const sky = document.createElement('canvas');
  const far = document.createElement('canvas'), mid = document.createElement('canvas'), dirt = document.createElement('canvas');
  const FAR_W = 1600, FAR_T = 280, FAR_B = GROUND + 4, FAR_K = 0.12;
  const MID_W = 1400, MID_T = 40, MID_B = GROUND + 4, MID_K = 0.35, MID_HILL = 362;
  const DIRT_W = 600;
  let fontsReady = false;
  if (document.fonts && document.fonts.load) {
    Promise.all([document.fonts.load('40px "Bungee"'), document.fonts.load('700 20px "Rubik"'), document.fonts.ready]).then(() => { fontsReady = true; }, () => { fontsReady = true; });
  } else fontsReady = true;

  // ---- state ----
  let started = false, destroyed = false, t = 0, cam = 0, pcam = 0, speed = 330, dist = 0, bonus = 0;
  let nextX = 1150, lastKind = -1, eventN = 0;
  let poppyN = 0, starN = 0;
  let presses = 0, keyHeld = false, everJumped = false, nextMilestone = 100;
  let over = false, overT = 0, reported = false, fell = false, fallGX = 0, fallGW = 0;
  const bear = { y: GROUND, py: GROUND, vy: 0, onGround: true, coyote: 0, buffer: 0, jumps: 0, holdT: 0,
    sq: 0, psq: 0, sqv: 0, run: 0, prun: 0, rot: 0, prot: 0, vr: 0, dx: 0, pdx: 0, vx: 0, dustT: 0 };
  const shake = { x: 0, y: 0, px: 0, py: 0, k: 0 };

  const obs = []; for (let i = 0; i < MAX_OBS; i++) obs.push({ on: false, kind: 0, x: 0, w: 0, h: 0, v: 0 });
  const gaps = []; for (let i = 0; i < MAX_GAPS; i++) gaps.push({ on: false, x: 0, w: 0 });
  const picks = []; for (let i = 0; i < MAX_PICK; i++) picks.push({ on: false, kind: 0, x: 0, y: 0, ph: 0, got: 0 });
  const parts = []; for (let i = 0; i < MAX_PARTS; i++) parts.push({ on: false, kind: 0, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, g: 0, life: 0, max: 1, size: 1, col: 0, rot: 0, vr: 0 });
  const floats = []; for (let i = 0; i < MAX_FLOATS; i++) floats.push({ on: false, x: 0, y: 0, py: 0, life: 0, max: 1, text: '', col: GOLD, big: false });
  const stamp = { on: false, text: '', col: GOLD, life: 0, max: 1 };
  const PART_COL = [GOLD, PAPER, RED, NAVY, POPPY, PAPER2];
  const MILESTONES = []; for (let m = 100; m <= 5000; m += 100) MILESTONES.push(m + ' M!');

  // ---- HUD ----
  let hM = -1, hB = -1, hS = -1;
  const metres = () => Math.floor(dist * M_PER_UNIT);
  const total = () => metres() + bonus;
  function hud() {
    const m = metres(), s = Math.floor(t);
    if (m === hM && bonus === hB && s === hS) return;  // no strings unless something changed
    hM = m; hB = bonus; hS = s;
    onHud({ left: m + ' m', center: String(m + bonus), right: Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60) });
  }

  // ---- pools ----
  function part(kind, x, y, vx, vy, g, life, size, col) {
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (p.on) continue;
      p.on = true; p.kind = kind; p.x = p.px = x; p.y = p.py = y; p.vx = vx; p.vy = vy; p.g = g;
      p.life = p.max = life; p.size = size; p.col = col; p.rot = rand(0, TAU); p.vr = rand(-6, 6);
      return;
    }
  }
  function float(text, x, y, col, big) {
    let f = null; for (let i = 0; i < MAX_FLOATS; i++) if (!floats[i].on) { f = floats[i]; break; }
    if (!f) f = floats[0];
    f.on = true; f.text = text; f.x = x; f.y = f.py = y; f.col = col; f.big = big; f.life = f.max = 0.9;
  }
  function puff(x, y, n, spread, up) {
    for (let i = 0; i < n; i++) part(1, x + rand(-spread, spread), y - rand(0, 6), rand(-160, 60), -rand(20, up), 120, rand(0.35, 0.6), rand(7, 13), 5);
  }
  function sparkle(x, y, n, col) {
    for (let i = 0; i < n; i++) { const a = rand(0, TAU), s = rand(140, 380); part(0, x, y, Math.cos(a) * s, Math.sin(a) * s - 120, 800, rand(0.35, 0.65), rand(9, 15), i % 3 === 0 ? 1 : col); }
    part(2, x, y, 0, 0, 0, 0.32, 60, col);
  }
  function addObs(kind, x, w, h) {
    for (let i = 0; i < MAX_OBS; i++) { const o = obs[i]; if (o.on) continue; o.on = true; o.kind = kind; o.x = x; o.w = w; o.h = h; o.v = Math.random(); return o; }
    return null;
  }
  function addGap(x, w) { for (let i = 0; i < MAX_GAPS; i++) { const g = gaps[i]; if (g.on) continue; g.on = true; g.x = x; g.w = w; return; } }
  function addPick(kind, x, y) { for (let i = 0; i < MAX_PICK; i++) { const p = picks[i]; if (p.on) continue; p.on = true; p.kind = kind; p.x = x; p.y = y; p.ph = rand(0, TAU); p.got = 0; return; } }

  // ---- fair generator ----
  const speedAt = (tt) => 330 + 400 * (1 - Math.exp(-tt / 55));
  function genEvent() {
    eventN++;
    // speed when the bear will actually reach this spot (a little ahead of now)
    const ahead = (nextX - (cam + BEAR_SX)) / Math.max(1, speed);
    const v = speedAt(t + ahead);
    const d = clamp((t + ahead) / 80, 0, 1);
    const air = (2 * JUMP_V) / G;                         // tap-jump air time
    let kind;
    const r = Math.random();
    if (t + ahead < 7) kind = r < 0.55 ? K_ROCK : K_LOG;
    else if (t + ahead < 18) kind = r < 0.35 ? K_ROCK : r < 0.65 ? K_LOG : K_CACTUS;
    else {
      kind = r < 0.24 ? K_ROCK : r < 0.46 ? K_LOG : r < 0.7 ? K_CACTUS : r < 0.88 ? 3 /* gap */ : (t + ahead > 32 ? 4 /* rock pair */ : K_ROCK);
    }
    if (kind === lastKind && kind >= 3) kind = K_CACTUS;  // never two gaps / pairs back to back
    lastKind = kind;
    const x = nextX;
    let w = 60, h = 44;
    if (kind === K_ROCK) { w = rand(56, 70); h = rand(38, 50); addObs(K_ROCK, x, w, h); }
    else if (kind === K_LOG) { w = rand(84, 104); h = 38; addObs(K_LOG, x, w, h); }
    else if (kind === K_CACTUS) { w = 42; h = t + ahead < 30 ? rand(66, 78) : rand(72, 92); addObs(K_CACTUS, x, w, h); }
    else if (kind === 3) { w = clamp(v * air * 0.42, 110, 230); addGap(x, w); }
    else { const w1 = rand(50, 58), sp = rand(30, 46), w2 = rand(50, 58); addObs(K_ROCK, x, w1, rand(36, 42)); addObs(K_ROCK, x + w1 + sp, w2, rand(36, 42)); w = w1 + sp + w2; h = 42; }

    // pickups: an arc of poppies along the jump, a ground row, or a high red star
    const cx = x + w / 2, pr = Math.random();
    if (pr < 0.45) {
      const half = v * air * 0.36;
      for (let i = -2; i <= 2; i++) { const k = i / 2.4; addPick(0, cx + k * half, GROUND - 46 - (h + 70) * (1 - k * k)); }
    } else if (pr < 0.62 && t > 8) {
      addPick(1, cx, GROUND - 330);
      addPick(0, cx - 70, GROUND - 46 - (h + 60) * 0.7); addPick(0, cx + 70, GROUND - 46 - (h + 60) * 0.7);
    }
    // spacing: air time + reaction time at that speed, plus some random breathing room
    const react = lerp(1.0, 0.55, d);
    const gap = w + v * (air + react) + v * rand(0, lerp(1.4, 0.8, d));
    // poppies on the ground in the breathing room
    if (Math.random() < 0.5 && gap > v * 1.6) {
      const n = 3 + (Math.random() * 3 | 0), sx = x + w + v * 0.6;
      for (let i = 0; i < n; i++) addPick(0, sx + i * 56, GROUND - 40);
    }
    nextX = x + gap;
  }

  // ---- input ----
  const onDown = () => { if (started && !over && !game.paused) presses++; };
  canvas.addEventListener('pointerdown', onDown);
  const onKey = (e) => {
    const isJump = e.code === 'Space' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W';
    if (!isJump) return;
    if (e.type === 'keydown') { if (!e.repeat && started && !over && !game.paused) presses++; keyHeld = true; e.preventDefault(); }
    else keyHeld = false;
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  function overGap(x) {
    for (let i = 0; i < MAX_GAPS; i++) { const g = gaps[i]; if (g.on && x > g.x + 12 && x < g.x + g.w - 12) { fallGX = g.x; fallGW = g.w; return true; } }
    return false;
  }

  // ---- simulation ----
  function step(dt) {
    pcam = cam;
    bear.py = bear.y; bear.psq = bear.sq; bear.prun = bear.run; bear.prot = bear.rot; bear.pdx = bear.dx;
    shake.px = shake.x; shake.py = shake.y;
    // particles + floats + stamp
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (!p.on) continue;
      p.px = p.x; p.py = p.y; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - 2 * dt; p.rot += p.vr * dt;
      p.life -= dt; if (p.life <= 0) p.on = false;
    }
    for (let i = 0; i < MAX_FLOATS; i++) { const f = floats[i]; if (!f.on) continue; f.py = f.y; f.y -= (60 + 150 * f.life / f.max) * dt; f.life -= dt; if (f.life <= 0) f.on = false; }
    if (stamp.on) { stamp.life -= dt; if (stamp.life <= 0) stamp.on = false; }
    for (let i = 0; i < MAX_PICK; i++) { const p = picks[i]; if (!p.on) continue; p.ph += dt * 3; if (p.got > 0) { p.got += dt; if (p.got > 0.35) p.on = false; } }
    if (shake.k > 0) { shake.k = Math.max(0, shake.k - dt * 2.5); shake.x = Math.sin(t * 61) * 12 * shake.k; shake.y = Math.cos(t * 47) * 9 * shake.k; } else { shake.x = shake.y = 0; }
    bear.sqv += (-bear.sq * 420 - bear.sqv * 15) * dt; bear.sq += bear.sqv * dt;

    if (!started) return;
    if (over) { stepCrash(dt); return; }

    t += dt;
    speed = speedAt(t);
    cam += speed * dt; dist += speed * dt;
    const bx = cam + BEAR_SX;
    while (nextX < cam + VW + 260) genEvent();

    // --- jump logic: buffer + coyote + double jump ---
    if (presses > 0) { bear.buffer = BUFFER; presses = 0; }
    if (bear.buffer > 0) {
      if (bear.onGround || bear.coyote > 0) {
        bear.vy = -JUMP_V; bear.jumps = 1; bear.holdT = 0; bear.onGround = false; bear.coyote = 0; bear.buffer = 0;
        bear.sqv -= 9; everJumped = true;
        puff(bx - 10, GROUND, 5, 14, 90);
        sfx('jump');
      } else if (bear.jumps < 2) {
        bear.vy = -DOUBLE_V; bear.jumps = 2; bear.holdT = 0; bear.buffer = 0; bear.sqv -= 7;
        part(2, bx, bear.y - 10, 0, 0, 0, 0.3, 46, 1);
        for (let i = 0; i < 6; i++) part(1, bx + rand(-18, 18), bear.y, rand(-120, 60), rand(40, 160), 100, 0.4, rand(6, 10), 5);
        sfx('jump', { double: true });
      } else bear.buffer -= dt;
    }
    if (bear.coyote > 0) bear.coyote -= dt;
    const hold = game.input.down || keyHeld;
    let g = G;
    if (hold && bear.vy < 0 && bear.holdT < HOLD_MAX && bear.jumps > 0) { g *= HOLD_G; bear.holdT += dt; }
    else bear.holdT = HOLD_MAX;                            // releasing ends the hold boost for this jump
    if (!bear.onGround) { bear.vy += g * dt; bear.y += bear.vy * dt; }

    const solid = !overGap(bx);
    if (bear.onGround && !solid) { bear.onGround = false; bear.coyote = COYOTE; bear.vy = 0; }
    if (!bear.onGround && solid && bear.vy >= 0 && bear.y >= GROUND && bear.py <= GROUND + 6) {
      bear.y = GROUND; bear.vy = 0; bear.onGround = true; bear.jumps = 0;
      bear.sqv += 8; puff(bx, GROUND, 7, 22, 70);
      sfx('land');
    }
    if (bear.y > GROUND + 34) { crash(true); return; }

    // running
    if (bear.onGround) {
      bear.run += dt * speed * 0.03;
      bear.dustT -= dt;
      if (bear.dustT <= 0) { bear.dustT = 0.11; part(1, bx - 26, GROUND - 2, -rand(40, 120), -rand(20, 70), 60, 0.4, rand(5, 9), 5); }
    } else bear.run += dt * 4;

    // obstacles
    const l = bx - BHW, rr = bx + BHW, top = bear.y - BHH, bot = bear.y - 4;
    for (let i = 0; i < MAX_OBS; i++) {
      const o = obs[i]; if (!o.on) continue;
      if (o.x + o.w < cam - 200) { o.on = false; continue; }
      const inset = o.kind === K_CACTUS ? 6 : 8;
      if (rr > o.x + inset && l < o.x + o.w - inset && bot > GROUND - o.h + inset && top < GROUND) { crash(false); return; }
    }
    for (let i = 0; i < MAX_GAPS; i++) { const gp = gaps[i]; if (gp.on && gp.x + gp.w < cam - 200) gp.on = false; }
    // pickups
    const cy = bear.y - 38;
    for (let i = 0; i < MAX_PICK; i++) {
      const p = picks[i]; if (!p.on) continue;
      if (p.x < cam - 120) { p.on = false; continue; }
      if (p.got) continue;
      const dx = p.x - bx, dy = p.y - cy, rad = p.kind ? 58 : 48;
      if (dx * dx + dy * dy < rad * rad) {
        p.got = 0.0001;
        const pts = p.kind ? 20 : 5;
        bonus += pts; if (p.kind) starN++; else poppyN++;
        sparkle(p.x, p.y, p.kind ? 16 : 4, p.kind ? 2 : 4);
        float(p.kind ? '+20' : '+5', p.x + 10, p.y - 44, p.kind ? RED : GOLD, !!p.kind);
        sfx('pickup', { big: !!p.kind });
      }
    }
    // milestones
    if (metres() >= nextMilestone) {
      const idx = nextMilestone / 100 - 1;
      stamp.on = true; stamp.text = MILESTONES[Math.min(idx, MILESTONES.length - 1)]; stamp.col = idx % 2 ? RED : GOLD; stamp.life = stamp.max = 1.1;
      nextMilestone += 100;
    }
    hud();
  }

  function crash(fall) {
    over = true; overT = 0; fell = fall;
    sfx('crash');
    if (!RM) shake.k = fall ? 0.5 : 1;
    if (!fall) {
      bear.vy = -560; bear.onGround = false; bear.vr = -3; bear.vx = -220; bear.sqv -= 6;
      const bx = cam + BEAR_SX;
      for (let i = 0; i < 12; i++) { const a = rand(0, TAU), s = rand(120, 360); part(0, bx + 20, bear.y - 40, Math.cos(a) * s, Math.sin(a) * s - 100, 800, rand(0.4, 0.7), rand(9, 14), i % 2 ? 0 : 2); }
      part(2, bx + 22, bear.y - 40, 0, 0, 0, 0.35, 80, 1);
    } else { bear.vr = -2; bear.vx = 0; }
    hud();
  }
  function stepCrash(dt) {
    overT += dt;
    speed *= Math.exp(-5 * dt);
    cam += speed * dt;
    bear.dx += bear.vx * dt; bear.vx *= Math.exp(-3 * dt);
    const bx = cam + BEAR_SX + bear.dx;
    if (fell) {
      bear.vy += G * 0.8 * dt; bear.y += bear.vy * dt; bear.rot += bear.vr * dt;
      if (bear.y > WH + 200) bear.y = WH + 200;
    } else if (!bear.onGround) {
      bear.vy += G * dt; bear.y += bear.vy * dt;
      bear.rot = Math.max(-0.42, bear.rot + bear.vr * dt);
      if (bear.y >= GROUND && bear.vy > 0 && !overGap(bx)) {
        if (bear.vy > 300) { bear.vy *= -0.32; bear.y = GROUND; bear.sqv += 8; puff(bx, GROUND, 8, 30, 80); }
        else { bear.y = GROUND; bear.vy = 0; bear.onGround = true; bear.sqv += 5; }
      }
      if (bear.y > GROUND + 400) bear.y = GROUND + 400;
    }
    if (overT > 1.5 && !reported) {
      reported = true;
      const s = total();
      onFinish({
        value: s, text: String(s), won: s > 0,
        details: [{ label: 'Distance', value: metres() + ' m' }, { label: 'Poppies', value: String(poppyN) }, { label: 'Red stars', value: String(starN) }],
        reward: clamp(Math.round(10 + s / 15), 10, 50),
      });
    }
  }

  // ---- layout + pre-rendering ----
  function resize(view) {
    vw = view.w; vh = view.h; dpr = view.dpr;
    scale = vh / WH; VW = vw / scale;
    if (VW < VMIN) { VW = VMIN; scale = vw / VMIN; } else if (VW > VMAX) { VW = VMAX; scale = vw / VMAX; }
    const sx = clamp(VW * 0.2, 150, 230);
    cam += BEAR_SX - sx; pcam += BEAR_SX - sx; BEAR_SX = sx;           // keep the bear's world x on rotate
    const band = WH * scale;
    offY = (vh - band) * (band < vh ? 0.72 : 0.6);
    topW = -offY / scale; bottomW = (vh - offY) / scale;
    buildSky(); buildFar(); buildMid(); buildDirt();
  }
  const S = () => scale * dpr;
  function prep(cv, wWorld, hWorld) {
    const s = S();
    cv.width = Math.max(2, Math.ceil(wWorld * s)); cv.height = Math.max(2, Math.ceil(hWorld * s));
    const c = cv.getContext('2d'); c.setTransform(s, 0, 0, s, 0, 0); c.lineJoin = 'round'; c.lineCap = 'round';
    return c;
  }
  function buildSky() {
    sky.width = Math.max(1, Math.round(vw * dpr)); sky.height = Math.max(1, Math.round(vh * dpr));
    const c = sky.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.lineJoin = 'round'; c.lineCap = 'round';
    const hz = offY + 318 * scale;                    // ocean horizon (CSS px)
    const bands = [SKY, '#a9c3d2', '#cdd0c6', PAPER, '#f6d98e', GOLD, '#ee9c3e', RUST];
    const bh = hz / (bands.length - 0.4);
    for (let i = 0; i < bands.length; i++) { c.fillStyle = bands[i]; c.fillRect(0, i * bh - 1, vw, bh + 2 + (i === bands.length - 1 ? vh : 0)); }
    // sunburst
    const sx = vw * 0.66, sr = Math.min(vw * 0.16, 150 * scale + 30);
    c.save(); c.beginPath(); c.rect(0, 0, vw, hz); c.clip();
    c.fillStyle = 'rgba(246,239,224,0.22)';
    for (let i = 0; i < 20; i++) {
      const a0 = Math.PI + i / 20 * Math.PI, a1 = a0 + Math.PI / 40;
      c.beginPath(); c.moveTo(sx, hz); c.lineTo(sx + Math.cos(a0) * 3000, hz + Math.sin(a0) * 3000); c.lineTo(sx + Math.cos(a1) * 3000, hz + Math.sin(a1) * 3000); c.closePath(); c.fill();
    }
    // halftone dots high in the sky
    c.fillStyle = 'rgba(29,43,83,0.08)';
    for (let y = 6; y < hz * 0.42; y += 12) { const k = 1 - y / (hz * 0.42); for (let x = ((y / 12) & 1) * 6; x < vw; x += 12) { c.beginPath(); c.arc(x, y, 0.5 + k * 2.3, 0, TAU); c.fill(); } }
    // sun with retro stripes
    c.beginPath(); c.arc(sx, hz, sr, Math.PI, 0); c.closePath(); c.save(); c.clip();
    c.fillStyle = GOLD; c.fillRect(sx - sr, hz - sr, sr * 2, sr);
    c.fillStyle = '#ee9c3e'; for (let i = 0; i < 4; i++) c.fillRect(sx - sr, hz - sr * 0.48 + i * sr * 0.13, sr * 2, sr * (0.03 + i * 0.02));
    c.restore();
    c.beginPath(); c.arc(sx, hz, sr, Math.PI, 0); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    c.restore();
    // the red star from the California flag
    const rs = Math.max(22, 34 * scale + 8), rx = vw * 0.16, ry = Math.max(rs + 14, offY + 90 * scale);
    starPath(c, rx + 4, ry + 5, rs, rs * 0.42, 0.1); c.fillStyle = NAVY; c.fill();
    starPath(c, rx, ry, rs, rs * 0.42, 0.1); c.fillStyle = RED; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // seagulls
    c.lineWidth = 2.5; c.strokeStyle = NAVY;
    const r = rng(4);
    for (let i = 0; i < 5; i++) { const x = vw * (0.28 + r() * 0.5), y = hz * (0.18 + r() * 0.35), s = 6 + r() * 6; c.beginPath(); c.moveTo(x - s, y); c.quadraticCurveTo(x - s * 0.5, y - s * 0.6, x, y); c.quadraticCurveTo(x + s * 0.5, y - s * 0.6, x + s, y); c.stroke(); }
    // pacific ocean
    c.fillStyle = TEAL; c.fillRect(0, hz, vw, vh);
    c.fillStyle = '#356f7a'; c.fillRect(0, hz + 24 * scale, vw, vh);
    c.beginPath(); c.moveTo(0, hz); c.lineTo(vw, hz); c.lineWidth = 3; c.strokeStyle = NAVY; c.stroke();
    // sun glitter on the water
    c.fillStyle = GOLD;
    for (let i = 0; i < 8; i++) { const w = sr * (1.4 - i * 0.14), y = hz + 6 + i * 7 * scale; c.fillRect(sx - w / 2 + (i % 2 ? 8 : -8), y, w, 2.5 * scale + 1); }
    // paper grain
    const pat = c.createPattern(grain(), 'repeat');
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = pat; c.fillRect(0, 0, sky.width, sky.height);
  }
  // Seamless (periodic) hill crest; fill(col) fills below it, stroke only the crest (no tile-edge lines).
  function hillPath(c, wTile, base, amp, f1, f2, ph, yTop, closed) {
    c.beginPath();
    for (let x = -8; x <= wTile + 8; x += 8) {
      const y = yTop + amp * (0.5 + 0.32 * Math.sin((x / wTile) * TAU * f1 + ph) + 0.18 * Math.sin((x / wTile) * TAU * f2 + ph * 2));
      if (x === -8) c.moveTo(x, y); else c.lineTo(x, y);
    }
    if (closed) { c.lineTo(wTile + 8, base + 300); c.lineTo(-8, base + 300); c.closePath(); }
  }
  function hill(c, wTile, base, amp, f1, f2, ph, yTop, fill, lw) {
    hillPath(c, wTile, base, amp, f1, f2, ph, yTop, true); c.fillStyle = fill; c.fill();
    hillPath(c, wTile, base, amp, f1, f2, ph, yTop, false); c.lineWidth = lw; c.strokeStyle = NAVY; c.stroke();
    hillPath(c, wTile, base, amp, f1, f2, ph, yTop, true);
  }
  function buildFar() {
    const c = prep(far, FAR_W, FAR_B - FAR_T);
    c.translate(0, -FAR_T);
    hill(c, FAR_W, FAR_B, 110, 2, 5, 0.7, 300, '#e3b65a', 3.5);
    c.save(); c.clip();
    c.fillStyle = 'rgba(200,100,59,0.25)';
    for (let y = FAR_T; y < FAR_B; y += 10) for (let x = ((y / 10) & 1) * 5; x < FAR_W; x += 10) { c.beginPath(); c.arc(x, y, 0.6 + 2 * (y - FAR_T) / (FAR_B - FAR_T), 0, TAU); c.fill(); }
    c.restore();
  }
  function buildMid() {
    const c = prep(mid, MID_W, MID_B - MID_T);
    c.translate(0, -MID_T);
    // palms first (behind the hill crest), then the hill
    const r = rng(23);
    const hillY = (x) => MID_HILL + 80 * (0.5 + 0.32 * Math.sin((x / MID_W) * TAU * 2 + 2.1) + 0.18 * Math.sin((x / MID_W) * TAU * 3 + 4.2));
    for (let i = 0; i < 6; i++) {
      const x = 90 + i * (MID_W - 180) / 5 + (r() - 0.5) * 120;
      palm(c, x, hillY(x) + 14, 0.75 + r() * 0.4, r() < 0.5 ? -1 : 1);
    }
    hill(c, MID_W, MID_B, 80, 2, 3, 2.1, MID_HILL, '#d4913f', 4);
    c.save(); c.clip();
    c.strokeStyle = 'rgba(29,43,83,0.18)'; c.lineWidth = 2.5;
    for (let i = 0; i < 40; i++) { const x = r() * MID_W, y = hillY(x) + 20 + r() * 60; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 4, y - 10); c.moveTo(x + 8, y); c.lineTo(x + 10, y - 8); c.stroke(); }
    c.restore();
  }
  function palm(c, x, y, s, dir) {
    c.save(); c.translate(x, y); c.scale(s * dir, s);
    // trunk: a gentle curve with ring marks
    c.beginPath(); c.moveTo(-6, 0); c.quadraticCurveTo(-2, -90, 22, -170); c.lineTo(32, -168); c.quadraticCurveTo(10, -90, 8, 0); c.closePath();
    c.fillStyle = '#7a4a2c'; c.fill(); c.lineWidth = 3.5; c.strokeStyle = NAVY; c.stroke();
    c.lineWidth = 2;
    for (let i = 1; i < 8; i++) { const k = i / 8, tx = lerp(1, 27, k * k) , ty = -170 * k; c.beginPath(); c.moveTo(tx - 6, ty + 2); c.lineTo(tx + 6, ty - 2); c.stroke(); }
    // fronds
    c.translate(27, -172);
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI + i * (Math.PI / 6) + (i % 2 ? 0.08 : -0.05), len = 62 + (i % 3) * 10;
      c.save(); c.rotate(a);
      c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.5, -16, len, 10); c.quadraticCurveTo(len * 0.5, 6, 0, 0); c.closePath();
      c.fillStyle = GREEN; c.fill(); c.lineWidth = 3; c.strokeStyle = NAVY; c.stroke();
      c.restore();
    }
    c.beginPath(); c.arc(0, 4, 7, 0, TAU); c.arc(9, 6, 6, 0, TAU); c.fillStyle = BEAR_D; c.fill(); c.lineWidth = 2; c.stroke();
    c.restore();
  }
  function buildDirt() {
    const h = Math.max(40, bottomW - GROUND + 30);
    const c = prep(dirt, DIRT_W, h);
    c.fillStyle = '#e0a73f'; c.fillRect(0, 0, DIRT_W, 16);                       // golden grass strip
    c.fillStyle = RUST; c.fillRect(0, 16, DIRT_W, h);
    c.fillStyle = '#a9502f'; c.fillRect(0, 52, DIRT_W, h);
    c.beginPath(); c.moveTo(0, 16); c.lineTo(DIRT_W, 16); c.lineWidth = 3; c.strokeStyle = NAVY; c.stroke();
    // grass tufts
    c.strokeStyle = '#b07a22'; c.lineWidth = 2.5;
    const r = rng(31);
    for (let i = 0; i < 26; i++) { const x = r() * DIRT_W, y = 12; c.beginPath(); c.moveTo(x, y); c.lineTo(x - 3, y - 10); c.moveTo(x + 4, y); c.lineTo(x + 6, y - 9); c.stroke(); }
    // halftone in the dirt + a few pebbles
    c.fillStyle = 'rgba(29,43,83,0.16)';
    for (let y = 24; y < h; y += 10) { const k = clamp((y - 24) / 140, 0, 1); for (let x = ((y / 10) & 1) * 5; x < DIRT_W; x += 10) { c.beginPath(); c.arc(x, y, 0.7 + k * 2.2, 0, TAU); c.fill(); } }
    for (let i = 0; i < 10; i++) { c.beginPath(); c.ellipse(r() * DIRT_W, 26 + r() * 22, 5 + r() * 4, 3, 0, 0, TAU); c.fillStyle = '#e6b08a'; c.fill(); c.lineWidth = 2; c.strokeStyle = NAVY; c.stroke(); }
    c.beginPath(); c.moveTo(0, 0); c.lineTo(DIRT_W, 0); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
  }

  // ---- render ----
  let K = 1, E = 0, F = 0;
  function place(c, x, y, rot, sx, sy) {
    const co = Math.cos(rot), si = Math.sin(rot);
    c.setTransform(K * co * sx, K * si * sx, -K * si * sy, K * co * sy, E + K * x, F + K * y);
  }
  const FONT_F = '28px ' + DISPLAY, FONT_FB = '46px ' + DISPLAY, FONT_ST = '60px ' + DISPLAY, FONT_HINT = '800 30px ' + UI;

  function tile(c, img, tw, top, h, off) {
    let x = -(off % tw); if (x > 0) x -= tw;
    const ov = 2 / K;                                  // 2 device px overlap: no hairline seams
    for (; x < VW; x += tw) c.drawImage(img, x - ov / 2, top, tw + ov, h);
  }

  function render(c, a) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.drawImage(sky, 0, 0);
    const sx = lerp(shake.px, shake.x, a), sy = lerp(shake.py, shake.y, a);
    const camX = lerp(pcam, cam, a);
    K = dpr * scale; E = dpr * sx; F = dpr * (offY + sy * scale);
    c.setTransform(K, 0, 0, K, E, F);
    tile(c, far, FAR_W, FAR_T, FAR_B - FAR_T, camX * FAR_K);
    tile(c, mid, MID_W, MID_T, MID_B - MID_T, camX * MID_K);
    tile(c, dirt, DIRT_W, GROUND - 16, dirt.height / (scale * dpr), camX);

    // gaps: pits cut into the ground
    for (let i = 0; i < MAX_GAPS; i++) {
      const g = gaps[i]; if (!g.on) continue;
      const x = g.x - camX; if (x > VW + 10 || x + g.w < -10) continue;
      c.setTransform(K, 0, 0, K, E, F);
      c.fillStyle = NAVY; c.fillRect(x, GROUND - 16, g.w, bottomW - GROUND + 40);
      c.fillStyle = '#2c3d6e'; c.fillRect(x + 10, GROUND + 26, g.w - 20, bottomW - GROUND);
      c.fillStyle = '#3a4c80';
      for (let k = 0; k < 3; k++) c.fillRect(x + 18 + k * (g.w - 36) / 2 - 3, GROUND + 50 + k * 18, 6, 6);
      // grassy lips
      c.fillStyle = '#e0a73f';
      c.beginPath(); c.moveTo(x - 2, GROUND - 16); c.lineTo(x + 10, GROUND - 16); c.lineTo(x + 2, GROUND + 2); c.lineTo(x - 2, GROUND + 2); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(x + g.w + 2, GROUND - 16); c.lineTo(x + g.w - 10, GROUND - 16); c.lineTo(x + g.w - 2, GROUND + 2); c.lineTo(x + g.w + 2, GROUND + 2); c.closePath(); c.fill();
      c.lineWidth = 4; c.strokeStyle = NAVY;
      c.beginPath(); c.moveTo(x, GROUND - 16); c.lineTo(x, bottomW + 10); c.moveTo(x + g.w, GROUND - 16); c.lineTo(x + g.w, bottomW + 10); c.stroke();
    }

    // after a bonk the bear sits dazed behind the obstacle
    const behind = over && !fell;
    if (behind) bearAt(c, a);
    // obstacles
    for (let i = 0; i < MAX_OBS; i++) {
      const o = obs[i]; if (!o.on) continue;
      const x = o.x - camX; if (x > VW + 20 || x + o.w < -60) continue;
      if (o.kind === K_CACTUS) drawCactus(c, x, o);
      else if (o.kind === K_ROCK) drawRock(c, x, o);
      else drawLog(c, x, o);
    }

    // pickups
    for (let i = 0; i < MAX_PICK; i++) {
      const p = picks[i]; if (!p.on) continue;
      const x = p.x - camX; if (x > VW + 40 || x < -40) continue;
      const bob = Math.sin(p.ph) * 5;
      let s = 1, al = 1;
      if (p.got) { const k = p.got / 0.35; s = 1 + k * 0.8; al = 1 - k; }
      c.globalAlpha = al;
      if (p.kind === 0) drawPoppy(c, x, p.y + bob, s, p.ph);
      else drawRedStar(c, x, p.y + bob, s, p.ph);
      c.globalAlpha = 1;
    }

    if (!behind) bearAt(c, a);

    // particles
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (!p.on) continue;
      const x = lerp(p.px, p.x, a) - camX, y = lerp(p.py, p.y, a), k = p.life / p.max;
      if (p.kind === 0) {
        place(c, x, y, p.rot, 1, 1);
        starPath(c, 0, 0, p.size * (0.4 + 0.6 * k), p.size * 0.42 * (0.4 + 0.6 * k), 0);
        c.fillStyle = PART_COL[p.col]; c.fill(); c.lineWidth = 2; c.strokeStyle = NAVY; c.stroke();
      } else if (p.kind === 1) {
        place(c, x, y, 0, 1, 1); c.globalAlpha = k * 0.9;
        c.beginPath(); c.arc(0, 0, p.size * (1.5 - k * 0.6), 0, TAU); c.fillStyle = PAPER2; c.fill(); c.lineWidth = 2; c.strokeStyle = '#b07a52'; c.stroke();
        c.globalAlpha = 1;
      } else {
        place(c, x, y, 0, 1, 1); c.globalAlpha = k;
        c.beginPath(); c.arc(0, 0, p.size * (1.2 - 0.8 * k), 0, TAU); c.lineWidth = 6 * k + 1; c.strokeStyle = PART_COL[p.col]; c.stroke();
        c.globalAlpha = 1;
      }
    }

    if (fontsReady) {
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      for (let i = 0; i < MAX_FLOATS; i++) {
        const f = floats[i]; if (!f.on) continue;
        const k = f.life / f.max, y = lerp(f.py, f.y, a), pop = k > 0.8 ? 1 + (k - 0.8) * 2.5 : 1;
        place(c, f.x - camX, y, 0, pop, pop); c.globalAlpha = Math.min(1, k * 2.2);
        c.font = f.big ? FONT_FB : FONT_F; c.lineWidth = f.big ? 10 : 7; c.strokeStyle = NAVY; c.strokeText(f.text, 0, 0);
        c.fillStyle = f.col; c.fillText(f.text, 0, 0); c.globalAlpha = 1;
      }
      if (stamp.on) drawStamp(c);
      // first-run hint
      if (started && !everJumped && !over && t < 6) {
        const al = Math.min(1, t * 3) * (0.75 + 0.25 * Math.sin(t * 6));
        place(c, VW / 2, 150, 0, 1, 1); c.globalAlpha = al;
        c.font = FONT_HINT;
        const w = 520;
        c.fillStyle = NAVY; roundRect(c, -w / 2 + 6, -34 + 6, w, 68, 14); c.fill();
        c.fillStyle = PAPER; roundRect(c, -w / 2, -34, w, 68, 14); c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
        c.fillStyle = NAVY; c.fillText('TAP TO JUMP  ·  HOLD FOR HIGHER', 0, 2);
        c.globalAlpha = 1;
      }
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  function bearAt(c, a) {
    if (fell) {
      // inside the pit: clip to the sky above the ground plus the pit column
      const camX = lerp(pcam, cam, a);
      c.save(); c.setTransform(K, 0, 0, K, E, F);
      c.beginPath(); c.rect(-100, topW - 100, VW + 200, GROUND - 16 - topW + 100); c.rect(fallGX - camX + 2, GROUND - 20, fallGW - 4, bottomW - GROUND + 100); c.clip();
      const by = lerp(bear.py, bear.y, a), rot = lerp(bear.prot, bear.rot, a);
      drawBear(c, BEAR_SX + lerp(bear.pdx, bear.dx, a), by, lerp(bear.psq, bear.sq, a), lerp(bear.prun, bear.run, a), rot);
      c.restore();
      return;
    }
    const by = lerp(bear.py, bear.y, a), sq = lerp(bear.psq, bear.sq, a), run = lerp(bear.prun, bear.run, a), rot = lerp(bear.prot, bear.rot, a);
    drawBear(c, BEAR_SX + lerp(bear.pdx, bear.dx, a), by, sq, run, rot);
  }
  function drawStamp(c) {
    const k = 1 - stamp.life / stamp.max, inT = Math.min(1, k / 0.16);
    const s = RM ? 1 : (inT < 1 ? 2 - inT : 1), rot = RM ? -0.06 : -0.06 - (1 - inT) * 0.2;
    const fade = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
    place(c, VW / 2, 170, rot, s, s);
    c.globalAlpha = (RM ? Math.min(1, k * 8) : 1) * fade;
    c.font = FONT_ST;
    const w = 300, h = 92;
    c.fillStyle = NAVY; roundRect(c, -w / 2 + 7, -h / 2 + 7, w, h, 16); c.fill();
    c.fillStyle = PAPER; roundRect(c, -w / 2, -h / 2, w, h, 16); c.fill(); c.lineWidth = 5; c.strokeStyle = NAVY; c.stroke();
    c.lineWidth = 12; c.strokeText(stamp.text, 0, 4); c.fillStyle = stamp.col; c.fillText(stamp.text, 0, 4);
    c.globalAlpha = 1;
  }

  function drawCactus(c, x, o) {
    const h = o.h, cx = x + o.w / 2;
    c.setTransform(K, 0, 0, K, E + K * cx, F + K * GROUND);
    // hard offset shadow
    c.fillStyle = 'rgba(29,43,83,0.35)'; roundRect(c, -o.w / 2 + 6, -h + 6, o.w, h, o.w / 2); c.fill();
    c.beginPath();
    const tw = o.w / 2 - 4;
    c.moveTo(-tw, 0); c.lineTo(-tw, -h + tw); c.arc(0, -h + tw, tw, Math.PI, 0); c.lineTo(tw, 0); c.closePath();
    c.fillStyle = GREEN; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // arms
    const ay = -h * 0.55;
    c.beginPath(); c.moveTo(-tw, ay + 6); c.lineTo(-tw - 12, ay + 6); c.arc(-tw - 12, ay - 2, 8, Math.PI / 2, Math.PI); c.lineTo(-tw - 20, ay - 20); c.arc(-tw - 14, ay - 20, 6, Math.PI, 0); c.lineTo(-tw - 8, ay - 6); c.lineTo(-tw, ay - 6);
    c.fillStyle = GREEN; c.fill(); c.stroke();
    if (o.v > 0.4) { const by = -h * 0.38; c.beginPath(); c.moveTo(tw, by + 6); c.lineTo(tw + 12, by + 6); c.arc(tw + 12, by - 2, 8, Math.PI / 2, 0, true); c.lineTo(tw + 20, by - 18); c.arc(tw + 14, by - 18, 6, 0, Math.PI, true); c.lineTo(tw + 8, by - 6); c.lineTo(tw, by - 6); c.fill(); c.stroke(); }
    c.strokeStyle = '#3c6e47'; c.lineWidth = 2.5;
    c.beginPath(); c.moveTo(-5, -6); c.lineTo(-5, -h + 14); c.moveTo(5, -6); c.lineTo(5, -h + 14); c.stroke();
    // spines
    c.strokeStyle = NAVY; c.lineWidth = 2;
    for (let yy = -16; yy > -h + 14; yy -= 16) { c.beginPath(); c.moveTo(-tw, yy); c.lineTo(-tw - 6, yy - 3); c.moveTo(tw, yy - 8); c.lineTo(tw + 6, yy - 11); c.stroke(); }
    // flower
    c.fillStyle = RED; c.beginPath(); c.arc(0, -h - 1, 6, 0, TAU); c.fill(); c.lineWidth = 2.5; c.stroke();
  }
  function drawRock(c, x, o) {
    c.setTransform(K, 0, 0, K, E + K * x, F + K * GROUND);
    const w = o.w, h = o.h;
    c.beginPath(); c.moveTo(6, 6); c.lineTo(6, -h * 0.55 + 6); c.quadraticCurveTo(w * 0.2 + 6, -h + 6, w * 0.55 + 6, -h + 6); c.quadraticCurveTo(w + 6, -h * 0.8 + 6, w + 6, 6); c.closePath();
    c.fillStyle = 'rgba(29,43,83,0.35)'; c.fill();
    c.beginPath(); c.moveTo(0, 2); c.lineTo(0, -h * 0.55); c.quadraticCurveTo(w * 0.2, -h, w * 0.55, -h); c.quadraticCurveTo(w, -h * 0.8, w, 2); c.closePath();
    c.fillStyle = ROCK; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    c.beginPath(); c.moveTo(w * 0.62, -h * 0.9); c.quadraticCurveTo(w * 0.86, -h * 0.72, w * 0.86, -h * 0.2); c.lineTo(w * 0.86, 0); c.lineTo(w, 0); c.lineTo(w, -h * 0.6); c.closePath();
    c.fillStyle = ROCK_D; c.fill();
    c.beginPath(); c.moveTo(w * 0.22, -h * 0.62); c.quadraticCurveTo(w * 0.3, -h * 0.84, w * 0.5, -h * 0.86); c.lineWidth = 3; c.strokeStyle = PAPER2; c.stroke();
    c.beginPath(); c.moveTo(w * 0.5, -h * 0.3); c.lineTo(w * 0.62, -h * 0.5); c.lineWidth = 2.5; c.strokeStyle = NAVY; c.stroke();
  }
  function drawLog(c, x, o) {
    c.setTransform(K, 0, 0, K, E + K * x, F + K * GROUND);
    const w = o.w, h = o.h, r = h / 2;
    c.fillStyle = 'rgba(29,43,83,0.35)'; roundRect(c, 6, -h + 6, w, h, r); c.fill();
    c.beginPath(); c.moveTo(r, -h); c.lineTo(w - 4, -h); c.lineTo(w - 4, 0); c.lineTo(r, 0); c.arc(r, -r, r, Math.PI / 2, Math.PI * 1.5); c.closePath();
    c.fillStyle = LOG; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // bark lines
    c.lineWidth = 2.5; c.beginPath(); c.moveTo(r + 4, -h * 0.68); c.lineTo(w * 0.6, -h * 0.68); c.moveTo(r + 18, -h * 0.34); c.lineTo(w - 22, -h * 0.34); c.stroke();
    // end grain
    c.beginPath(); c.ellipse(w - 4, -r, r * 0.62, r, 0, 0, TAU); c.fillStyle = LOG_L; c.fill(); c.lineWidth = 4; c.stroke();
    c.lineWidth = 2; c.beginPath(); c.ellipse(w - 4, -r, r * 0.34, r * 0.55, 0, 0, TAU); c.stroke();
    // a little leaf
    c.beginPath(); c.ellipse(w * 0.4, -h - 4, 8, 4, -0.5, 0, TAU); c.fillStyle = GREEN; c.fill(); c.lineWidth = 2; c.stroke();
  }
  function drawPoppy(c, x, y, s, ph) {
    place(c, x, y, Math.sin(ph * 0.7) * 0.25, s, s);
    c.lineWidth = 3; c.strokeStyle = NAVY;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      c.beginPath(); c.ellipse(Math.cos(a) * 10, Math.sin(a) * 10, 12, 9, a, 0, TAU); c.fillStyle = i % 2 ? GOLD : POPPY; c.fill(); c.stroke();
    }
    c.beginPath(); c.arc(0, 0, 6, 0, TAU); c.fillStyle = '#e8d070'; c.fill(); c.stroke();
  }
  function drawRedStar(c, x, y, s, ph) {
    place(c, x, y, 0, s, s);
    const pr = 36 + Math.sin(ph * 2) * 4;
    c.beginPath(); c.arc(0, 0, pr, 0, TAU); c.lineWidth = 4; c.strokeStyle = GOLD; c.stroke();
    c.beginPath(); c.arc(0, 0, pr + 9, 0, TAU); c.lineWidth = 2; c.globalAlpha *= 0.6; c.stroke(); c.globalAlpha = c.globalAlpha / 0.6;
    place(c, x, y, Math.sin(ph) * 0.3, s, s);
    starPath(c, 4, 5, 26, 11, 0); c.fillStyle = NAVY; c.fill();
    starPath(c, 0, 0, 26, 11, 0); c.fillStyle = RED; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    starPath(c, -3, -3, 8, 3.5, 0); c.fillStyle = PAPER; c.fill();
  }

  function leg(c, hx, hy, ang, col, len) {
    const co = Math.cos(ang), si = Math.sin(ang);
    // rounded leg from the hip down along the angle
    const fx = hx - len * si, fy = hy + len * co, hw = 9.5;
    c.beginPath();
    c.moveTo(hx - hw * co, hy - hw * si);
    c.lineTo(fx - hw * co, fy - hw * si);
    c.arc(fx, fy, hw, ang + Math.PI, ang, true);
    c.lineTo(hx + hw * co, hy + hw * si);
    c.closePath();
    c.fillStyle = col; c.fill(); c.lineWidth = 3.5; c.strokeStyle = NAVY; c.stroke();
    // paw pad
    c.beginPath(); c.arc(fx - 2 * si, fy + 2 * co, 4.5, 0, TAU); c.fillStyle = BEAR_D; c.fill();
  }
  function drawBear(c, x, y, sq, run, rot) {
    // ground shadow (shrinks while airborne)
    const air = clamp((GROUND - y) / 260, 0, 1);
    if (y < GROUND + 10) {
      c.setTransform(K, 0, 0, K, E + K * x, F + K * GROUND);
      c.globalAlpha = 0.35 * (1 - air * 0.6); c.fillStyle = NAVY;
      c.beginPath(); c.ellipse(4, 2, 46 * (1 - air * 0.4), 8, 0, 0, TAU); c.fill(); c.globalAlpha = 1;
    }
    const crashed = over && !fell;
    const tiltAir = bear.onGround || over ? 0 : clamp(bear.vy * -0.00035, -0.25, 0.3);
    const sx = 1 + sq * 0.05, sy = 1 - sq * 0.06;
    // transform: translate(x, y) rotate(rot - tilt) scale(sx, sy); origin at the feet
    const r0 = rot - tiltAir, co = Math.cos(r0), si = Math.sin(r0);
    c.setTransform(K * co * sx, K * si * sx, -K * si * sy, K * co * sy, E + K * x, F + K * y);
    const onG = bear.onGround && !over;
    const sw = onG ? Math.sin(run) : 0, sw2 = onG ? Math.sin(run + Math.PI) : 0;
    const bob = onG ? Math.abs(Math.cos(run)) * 4 : 0;
    const tuck = onG ? 0 : 0.9;
    // far legs (darker)
    leg(c, -22, -34 - bob, onG ? sw2 * 0.7 : 0.9, BEAR_D, 26);
    leg(c, 26, -34 - bob, onG ? sw * 0.7 : -0.7, BEAR_D, 26);
    // tail
    c.beginPath(); c.arc(-46, -58 - bob, 7, 0, TAU); c.fillStyle = BEAR_D; c.fill(); c.lineWidth = 3; c.strokeStyle = NAVY; c.stroke();
    // body with the grizzly shoulder hump
    c.beginPath();
    c.moveTo(-44, -44 - bob);
    c.bezierCurveTo(-48, -74 - bob, -14, -82 - bob, 6, -80 - bob);
    c.quadraticCurveTo(18, -92 - bob, 30, -78 - bob);
    c.bezierCurveTo(46, -70 - bob, 48, -36 - bob, 36, -28 - bob);
    c.bezierCurveTo(14, -20 - bob, -30, -20 - bob, -40, -28 - bob);
    c.closePath();
    c.fillStyle = BEAR; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // belly patch
    c.beginPath(); c.ellipse(-4, -32 - bob, 22, 7, 0, 0, TAU); c.fillStyle = MUZZLE; c.globalAlpha = 0.55; c.fill(); c.globalAlpha = 1;
    // near legs
    leg(c, -30, -36 - bob, onG ? sw * 0.8 : 1.0 * tuck + 0.1, BEAR, 28);
    leg(c, 20, -36 - bob, onG ? sw2 * 0.8 : -0.8 * tuck, BEAR, 28);
    // head
    const hx = 44, hy = -70 - bob + (onG ? Math.sin(run * 2) * 1.5 : 0);
    c.beginPath(); c.arc(hx - 12, hy - 20, 9, 0, TAU); c.fillStyle = BEAR; c.fill(); c.lineWidth = 3.5; c.stroke();
    c.beginPath(); c.arc(hx - 12, hy - 20, 4, 0, TAU); c.fillStyle = MUZZLE; c.fill();
    c.beginPath(); c.arc(hx + 6, hy - 22, 9, 0, TAU); c.fillStyle = BEAR; c.fill(); c.stroke();
    c.beginPath(); c.arc(hx + 6, hy - 22, 4, 0, TAU); c.fillStyle = MUZZLE; c.fill();
    c.beginPath(); c.arc(hx, hy, 24, 0, TAU); c.fillStyle = BEAR; c.fill(); c.lineWidth = 4; c.stroke();
    // muzzle + nose
    c.beginPath(); c.ellipse(hx + 18, hy + 6, 14, 10, 0.1, 0, TAU); c.fillStyle = MUZZLE; c.fill(); c.lineWidth = 3; c.stroke();
    c.beginPath(); c.ellipse(hx + 28, hy + 1, 6, 4.5, 0.2, 0, TAU); c.fillStyle = NAVY; c.fill();
    // smile
    c.beginPath(); c.arc(hx + 20, hy + 8, 6, 0.2, Math.PI - 0.6); c.lineWidth = 2.5; c.strokeStyle = NAVY; c.stroke();
    // eye (or dizzy X when crashed)
    if (over) {
      c.lineWidth = 3; c.beginPath(); c.moveTo(hx + 2, hy - 9); c.lineTo(hx + 10, hy - 1); c.moveTo(hx + 10, hy - 9); c.lineTo(hx + 2, hy - 1); c.stroke();
    } else {
      c.beginPath(); c.arc(hx + 6, hy - 5, 4.5, 0, TAU); c.fillStyle = NAVY; c.fill();
      c.beginPath(); c.arc(hx + 7.5, hy - 6.5, 1.6, 0, TAU); c.fillStyle = PAPER; c.fill();
      c.beginPath(); c.arc(hx - 2, hy + 4, 4, 0, TAU); c.fillStyle = 'rgba(214,58,58,0.35)'; c.fill();
    }
    // dizzy stars after a bump
    if (crashed) {
      for (let i = 0; i < 3; i++) {
        const ang = overT * 6 + i * TAU / 3;
        c.save(); c.translate(hx + Math.cos(ang) * 30, hy - 34 + Math.sin(ang) * 8);
        starPath(c, 0, 0, 9, 4, ang); c.fillStyle = GOLD; c.fill(); c.lineWidth = 2.5; c.strokeStyle = NAVY; c.stroke();
        c.restore();
      }
    }
  }

  // ---- engine + lifecycle ----
  const game = createGame(canvas, { step, render, resize });
  const preview = () => { if (started || destroyed) return; game.resize(); render(game.ctx, 0, game.view); };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(preview) : null;
  ro && ro.observe(canvas);
  preview();
  if (!fontsReady && document.fonts) document.fonts.ready.then(() => { fontsReady = true; preview(); });
  hud();

  return {
    start() { if (started || destroyed) return; started = true; ro && ro.disconnect(); game.start(); },
    pause() { game.pause(); keyHeld = false; presses = 0; },
    resume() { game.resume(); },
    destroy() {
      destroyed = true; ro && ro.disconnect(); game.stop();
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey);
    },
    // dev hook for the harness autoplay bot
    _debug: {
      bot(skipGaps) {
        if (!started || over) return;
        const bx = cam + BEAR_SX;
        let near = 1e9, isGap = false;
        for (let i = 0; i < MAX_OBS; i++) { const o = obs[i]; if (o.on && o.x + o.w > bx - BHW && o.x - bx < near) { near = o.x - bx; isGap = false; } }
        for (let i = 0; i < MAX_GAPS; i++) { const g = gaps[i]; if (!skipGaps && g.on && g.x + g.w > bx && g.x - bx < near) { near = g.x - bx; isGap = true; } }
        if (bear.onGround && near < speed * (isGap ? 0.08 : 0.17) + BHW && near > -BHW) presses++;
      },
      get state() { return { t, speed, cam, over, bear }; },
    },
  };
}
