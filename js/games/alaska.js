// alaska.js — "Escape the Small Stars" (owner G).
// Steer a little comet (relative drag, like a trackpad) up through a night sky of drifting small gold stars to the
// big North Star. 5 levels, checkpoint rings, +2s and back to the last ring when you touch a star. A stopwatch speedrun.
//
// World: a vertical corridor W = 800 units wide; each level is `h` units tall (the North Star at the top). The view
// scales so the corridor's full width fits AND at least VIEW_MIN units of height are visible (letterboxed sideways in
// landscape), so the difficulty is the same on iPhone and iPad. Hazards are deterministic functions of level time,
// evaluated every fixed step into prev/curr arrays and drawn interpolated. No allocations in step() / render().
//
// Dev: the pure level data (LEVELS, buildLevel, evalHaz, constants) is exported for dev/G-solve.mjs, which proves every
// level is completable at "kid speed" and gives the par times. globalThis.__alaskaPilot(io) (dev only) can steer.
import { createGame, clamp, reducedMotion, fmtTime } from '../engine.js';

// ------------------------------------------------------------------ constants
export const W = 800;              // corridor width (world units)
export const VIEW_MIN = 660;       // minimum visible world height
export const STAR_R = 17;          // drawn small-star outer radius
export const STAR_HIT = 10.5;      // its collision radius (a bit smaller than drawn: fair)
export const COMET_R = 12;         // drawn comet core
export const COMET_HIT = 9.5;
export const HIT = STAR_HIT + COMET_HIT;
export const CP_R = 50;            // checkpoint ring radius (touch inside to activate)
export const EXIT_R = 58;          // reach this close to the North Star to finish the level
export const NS_R = 46;            // drawn North Star radius
const SHOOT_R = 16;                // drawn shooting star radius (collision uses HIT anyway)
const GAIN = 1.5;                  // drag gain (screen px → screen px)
const MAX_V = 1150;                // comet max speed, units/s (also stops tunnelling: < 10 units per step)
const PENALTY = 2000;              // ms
const INVULN = 1.3, RESPAWN = 0.5, START_INVULN = 0.3;
const WARN = 0.9;                  // shooting-star warning time (s)
const MAXH = 256;                  // max hazards per level

const NAVY = '#1d2b53', NAVY_D = '#0f1a3c', NAVY_DD = '#0a1230', PAPER = '#f6efe0', GOLD = '#f2b632', GOLD_L = '#ffd56e';
const GOLD_D = '#c98d14', RED = '#d63a3a', SKY = '#8fb8d8', TEAL = '#3f8f8a', GREEN = '#4f8a5b';
const DISPLAY = '"Bungee", "Arial Black", system-ui, sans-serif';
const TAU = Math.PI * 2;

// hazard types; params per hazard: 8 floats
const T_BOB = 0, T_DRIFT = 1, T_ORBIT = 2, T_SWING = 3, T_ROT = 4, T_SHOOT = 5;
const NP = 8;

// ------------------------------------------------------------------ level design
// Positions are written as (x, d): d = distance up from the bottom of the level. y = h - d.
const DIPPER = (() => {  // Big Dipper (as on the Alaska flag): handle on the left, bowl on the right
  const p = [[0, 0.95], [1.05, 0.7], [1.95, 0.45], [2.85, 0.3], [3.0, -0.6], [4.15, -0.75], [4.3, 0.25]];
  let mx = 0, my = 0; for (const [x, y] of p) { mx += x; my += y; } mx /= p.length; my /= p.length;
  return p.map(([x, y]) => [x - mx, y - my]);
})();

function builder(h) {
  const list = [];
  const Y = (d) => h - d;
  const add = (type, ...a) => { const p = new Array(NP).fill(0); a.forEach((v, i) => { p[i] = v; }); list.push({ type, p }); };
  return {
    list,
    // a star bobbing around (x, d)
    bob(x, d, ax = 24, ay = 10, f = 1.1, ph = 0) { add(T_BOB, x, Y(d), ax, ay, f, ph); },
    // a row of n slots across the corridor, drifting sideways and wrapping; `gap` = number of empty slots (a moving wall)
    row(d, { n = 5, vx = 60, gap = 0, bob = 6, offset = 0 } = {}) {
      const L = 880, s = L / n;
      for (let i = gap; i < n; i++) add(T_DRIFT, i * s + offset, Y(d), vx, L, bob, i * 1.7);
    },
    orbit(x, d, R, n, w, { ph = 0, sway = 0, swayF = 0.5 } = {}) {
      for (let i = 0; i < n; i++) add(T_ORBIT, x, Y(d), R, w, ph + (i * TAU) / n, sway, swayF);
    },
    // the Big Dipper formation, sliding side to side (swing) or turning (rot)
    dipper(x, d, { s = 58, mode = 'swing', ax = 160, ay = 0, f = 1, w = 0.6, ph = 0, sway = 0, swayF = 0.5 } = {}) {
      for (const [ox, oy] of DIPPER) {
        if (mode === 'swing') add(T_SWING, x + ox * s, Y(d) + oy * s, ax, ay, f, ph);
        else add(T_ROT, x, Y(d), ox * s, oy * s, w, ph, sway, swayF);
      }
    },
    // a fast shooting star crossing on a lane; dir = 1 (left to right) or -1; slope = rise (units up per unit across)
    shoot(d, { dir = 1, v = 620, P = 2.6, ph = 0, slope = 0 } = {}) {
      const len = Math.hypot(1, slope), dx = dir / len, dy = -slope / len;
      const x0 = dir > 0 ? -70 : W + 70;
      const across = (W + 140) * len;
      add(T_SHOOT, x0, Y(d) + (slope ? slope * (W / 2 + 70) : 0), dx, dy, v, P, ph, across);
    },
  };
}

export const LEVELS = [
  { name: 'First Light', h: 1700, cps: [[400, 820]], build(b) {
    b.bob(200, 380, 26, 10, 1.1, 0); b.bob(400, 400, 26, 10, 1.1, 2); b.bob(600, 380, 26, 10, 1.1, 4);
    b.row(620, { n: 4, vx: 55 });
    b.orbit(400, 1040, 120, 3, 0.9);
    b.bob(110, 1040, 20, 14, 0.9, 1); b.bob(690, 1040, 20, 14, 0.9, 3);
    b.row(1270, { n: 5, vx: -60, offset: 40 });
    b.bob(260, 1440, 40, 8, 1.3, 0); b.bob(540, 1440, 40, 8, 1.3, 3.1);
  } },
  { name: 'The Big Dipper', h: 2200, cps: [[400, 880], [400, 1630]], build(b) {
    b.dipper(400, 380, { ax: 170, f: 0.9 });
    b.row(620, { n: 5, vx: 85 }); b.row(730, { n: 5, vx: -85, offset: 88 });
    b.orbit(400, 1120, 140, 5, 1.1); b.bob(400, 1120, 6, 6, 1, 0);
    b.dipper(400, 1400, { mode: 'rot', w: 0.6, s: 56 });
    b.row(1820, { n: 6, vx: 110 });
    b.bob(300, 1950, 40, 12, 1.4, 0); b.bob(500, 1950, 40, 12, 1.4, 3.1);
  } },
  { name: 'Shooting Stars', h: 2600, cps: [[400, 920], [400, 1780]], build(b) {
    b.row(380, { n: 20, gap: 4, vx: 70, bob: 0 });
    b.orbit(220, 680, 110, 4, 1.5); b.orbit(580, 680, 110, 4, -1.5, { ph: 0.4 });
    b.shoot(1140, { dir: 1, v: 600, P: 2.6 });
    b.bob(250, 1280, 30, 10, 1.2, 0); b.bob(550, 1280, 30, 10, 1.2, 2);
    b.dipper(400, 1470, { ax: 210, f: 1.1 });
    b.row(1600, { n: 5, vx: -100 });
    b.row(2000, { n: 20, gap: 4, vx: -95, bob: 0, offset: 300 });
    b.row(2220, { n: 4, vx: 120 }); b.shoot(2330, { dir: -1, v: 640, P: 2.4, ph: 1.2 });
  } },
  { name: 'Spinning Skies', h: 3000, cps: [[400, 1080], [400, 1960]], build(b) {
    b.orbit(400, 440, 230, 8, 0.85); b.orbit(400, 440, 95, 4, -1.4);
    b.bob(150, 640, 40, 14, 1.6, 0); b.bob(650, 640, 40, 14, 1.6, 2); b.row(800, { n: 5, vx: 140 }); b.row(905, { n: 5, vx: -140, offset: 88 });
    b.row(1300, { n: 20, gap: 4, vx: 90, bob: 0 }); b.row(1450, { n: 20, gap: 4, vx: -110, bob: 0, offset: 440 });
    b.shoot(1640, { dir: 1, v: 650, P: 2.1, slope: 0.3 }); b.shoot(1790, { dir: -1, v: 650, P: 2.4, ph: 1, slope: -0.25 });
    b.dipper(230, 2200, { mode: 'rot', w: 0.8, s: 48 }); b.dipper(570, 2200, { mode: 'rot', w: -0.8, s: 48, ph: 1.5 });
    b.bob(110, 2360, 30, 20, 1.5, 0); b.bob(690, 2360, 30, 20, 1.5, 2); b.orbit(400, 2500, 150, 6, 1.4, { sway: 140, swayF: 0.5 });
    b.row(2700, { n: 6, vx: 150 });
  } },
  { name: 'Northern Lights', h: 3400, cps: [[400, 980], [400, 1720], [400, 2640]], build(b) {
    b.row(380, { n: 20, gap: 4, vx: 120, bob: 0 }); b.row(520, { n: 20, gap: 4, vx: -125, bob: 0, offset: 440 });
    b.bob(270, 650, 50, 10, 1.8, 0); b.bob(530, 650, 50, 10, 1.8, 3.1);
    b.orbit(160, 790, 90, 3, 1.8); b.orbit(400, 790, 90, 3, -1.8, { ph: 0.5 }); b.orbit(640, 790, 90, 3, 1.8, { ph: 1 });
    b.dipper(400, 1200, { ax: 230, f: 1.3 });
    b.dipper(400, 1400, { mode: 'rot', w: 1.0, s: 54 });
    b.shoot(1560, { dir: 1, v: 740, P: 1.9 }); b.shoot(1640, { dir: -1, v: 740, P: 2.2, ph: 0.9 });
    b.bob(150, 1600, 30, 30, 1.4, 0); b.bob(650, 1600, 30, 30, 1.4, 2);
    b.orbit(400, 2060, 240, 10, 1.05); b.orbit(400, 2060, 105, 5, -1.6);
    b.row(2330, { n: 6, vx: 165 }); b.row(2440, { n: 6, vx: -165, offset: 70 });
    b.row(2860, { n: 20, gap: 3, vx: 140, bob: 0 }); b.row(3000, { n: 20, gap: 3, vx: -150, bob: 0, offset: 300 });
    b.bob(300, 3130, 50, 12, 2, 0); b.bob(500, 3130, 50, 12, 2, 3.1);
  } },
];

/** Compile level i into flat typed arrays (done once per level load). */
export function buildLevel(i) {
  const def = LEVELS[i];
  const b = builder(def.h);
  def.build(b);
  const n = Math.min(MAXH, b.list.length);
  const type = new Uint8Array(n), p = new Float32Array(n * NP);
  for (let k = 0; k < n; k++) { type[k] = b.list[k].type; for (let j = 0; j < NP; j++) p[k * NP + j] = b.list[k].p[j]; }
  return {
    index: i, name: def.name, h: def.h, n, type, p,
    start: [400, def.h - 110], exit: [400, 150],
    cps: def.cps.map(([x, d]) => [x, def.h - d]),
  };
}

const mod = (a, m) => a - Math.floor(a / m) * m;
/** Hazard positions at level time t → outX/outY (Float32Array). Parked (inactive) hazards get x = -9999. */
export function evalHaz(L, t, outX, outY) {
  const p = L.p, type = L.type;
  for (let i = 0; i < L.n; i++) {
    const o = i * NP;
    switch (type[i]) {
      case T_BOB: outX[i] = p[o] + p[o + 2] * Math.sin(p[o + 4] * t + p[o + 5]); outY[i] = p[o + 1] + p[o + 3] * Math.cos(p[o + 4] * 0.8 * t + p[o + 5]); break;
      case T_DRIFT: outX[i] = mod(p[o] + p[o + 2] * t + 40, p[o + 3]) - 40; outY[i] = p[o + 1] + p[o + 4] * Math.sin(2 * t + p[o + 5]); break;
      case T_ORBIT: {
        const a = p[o + 3] * t + p[o + 4];
        outX[i] = p[o] + p[o + 5] * Math.sin(p[o + 6] * t) + p[o + 2] * Math.cos(a);
        outY[i] = p[o + 1] + p[o + 2] * Math.sin(a);
        break;
      }
      case T_SWING: { const s = Math.sin(p[o + 4] * t + p[o + 5]); outX[i] = p[o] + p[o + 2] * s; outY[i] = p[o + 1] + p[o + 3] * s; break; }
      case T_ROT: {
        const a = p[o + 4] * t + p[o + 5], c = Math.cos(a), s = Math.sin(a);
        outX[i] = p[o] + p[o + 6] * Math.sin(p[o + 7] * t) + p[o + 2] * c - p[o + 3] * s;
        outY[i] = p[o + 1] + p[o + 2] * s + p[o + 3] * c;
        break;
      }
      case T_SHOOT: {
        const ph = mod(t + p[o + 6], p[o + 5]), s = ph * p[o + 4];
        if (s <= p[o + 7]) { outX[i] = p[o] + p[o + 2] * s; outY[i] = p[o + 1] + p[o + 3] * s; } else { outX[i] = -9999; outY[i] = -9999; }
        break;
      }
      default: outX[i] = -9999; outY[i] = -9999;
    }
  }
}

// Par: the sum of the solver's kid-speed times (dev/G-solve.mjs) plus slack; used for the coin reward.
export const PAR_MS = 80000;

// ------------------------------------------------------------------ drawing helpers
function starPath(g, x, y, ro, ri, rot) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i & 1 ? ri : ro, a = rot - Math.PI / 2 + (i * Math.PI) / 5;
    if (i) g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); else g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.closePath();
}
function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
/** A flat poster star: hard offset shadow, navy outline, a lighter facet on the left half. */
function posterStar(g, r, shadow, fill, facet, line, lw) {
  starPath(g, shadow, shadow, r, r * 0.47, 0); g.fillStyle = NAVY_DD; g.fill();
  starPath(g, 0, 0, r, r * 0.47, 0); g.fillStyle = fill; g.fill();
  g.save(); starPath(g, 0, 0, r, r * 0.47, 0); g.clip(); g.fillStyle = facet; g.fillRect(-r, -r, r, r * 2); g.restore();
  starPath(g, 0, 0, r, r * 0.47, 0); g.lineJoin = 'round'; g.lineWidth = lw; g.strokeStyle = line; g.stroke();
}

// ------------------------------------------------------------------ the game def
export default {
  id: 'alaska',
  title: 'Escape the Small Stars',
  state: 'AK',
  blurb: 'Fly your comet past the little stars all the way to the big North Star!',
  scoring: 'time',
  lowerIsBetter: true,
  music: 'alaska',
  howTo: [
    { icon: 'hand-pointing', text: 'Drag anywhere to steer the comet' },
    { icon: 'star', text: 'Touching a small star costs +2 seconds' },
    { icon: 'circle-dashed', text: 'Rings are checkpoints. Reach the North Star!' },
  ],
  mount,
};

function mount(canvas, ctx) {
  const RM = reducedMotion();
  const fx = ctx.fx, sound = ctx.sound;

  // ---- sim state
  let L = null, li = 0;
  const hx = new Float32Array(MAXH), hy = new Float32Array(MAXH), hpx = new Float32Array(MAXH), hpy = new Float32Array(MAXH);
  const hrot = new Float32Array(MAXH);
  let phase = 'idle';             // idle | play | respawn | warp | slam | done
  let levelT = 0, skyT = 0, phaseT = 0;
  let cx = 400, cy = 0, pcx = 400, pcy = 0, pendX = 0, pendY = 0, vx = 0, vy = 0;
  let cam = 0, pcam = 0;
  let cpIdx = -1, cpX = 400, cpY = 0;
  const cpFlash = new Float32Array(8);
  let invuln = 0, flashT = 0, hits = 0;
  let doneMs = 0, levelMs = 0, levelPen = 0, totalPen = 0;
  const splits = [];
  let warpFromX = 0, warpFromY = 0;
  // trail ring buffer (sampled at 60 Hz)
  const TRAIL = 22;
  const tx = new Float32Array(TRAIL), ty = new Float32Array(TRAIL);
  let tHead = 0, tCount = 0, tTick = 0;
  // particles
  const PN = 180;
  const px = new Float32Array(PN), py = new Float32Array(PN), ppx = new Float32Array(PN), ppy = new Float32Array(PN);
  const pvx = new Float32Array(PN), pvy = new Float32Array(PN), pl = new Float32Array(PN), pml = new Float32Array(PN);
  const pc = new Uint8Array(PN);
  let pNext = 0;
  const PCOL = [GOLD, PAPER, SKY, RED, GOLD_L];
  // background twinkles (screen space, 2 parallax layers)
  const BN = 110;
  const bx = new Float32Array(BN), by = new Float32Array(BN), br = new Float32Array(BN), bph = new Float32Array(BN), bf = new Float32Array(BN);
  for (let i = 0; i < BN; i++) { bx[i] = Math.random(); by[i] = Math.random(); br[i] = i < BN * 0.6 ? 1 + Math.random() * 1.2 : 1.6 + Math.random() * 1.6; bph[i] = Math.random() * TAU; bf[i] = 0.6 + Math.random() * 2.2; }

  // ---- view
  let vw = 1, vh = 1, dpr = 1, scale = 1, offX = 0, visH = 1;
  let spStar = null, spShoot = null, spComet = null, spNorth = null, spGlow = null, spMtnFar = null, spMtnNear = null, halftone = null;
  let fontBig = '', fontSmall = '';
  const DASH = [16, 12], NODASH = [], WDASH = [10, 14];
  let mtnW = W, mtnX = 0;

  const pilotIO = { level: 0, t: 0, x: 0, y: 0, tx: 0, ty: 0 };
  let lastCs = -1, lastLevelHud = -1, lastPenHud = -1;
  const LEVEL_TXT = LEVELS.map((_, i) => `LEVEL ${i + 1}/${LEVELS.length}`);

  function loadLevel(i) {
    li = i; L = buildLevel(i);
    levelT = 0; levelMs = 0; levelPen = 0;
    cx = pcx = L.start[0]; cy = pcy = L.start[1]; pendX = pendY = 0; vx = vy = 0;
    cpIdx = -1; cpX = L.start[0]; cpY = L.start[1];
    cpFlash.fill(0);
    invuln = START_INVULN;
    evalHaz(L, 0, hx, hy); hpx.set(hx); hpy.set(hy);
    for (let k = 0; k < L.n; k++) hrot[k] = ((k * 2.39996) % TAU) - Math.PI;
    tCount = 0; tHead = 0;
    cam = pcam = camTarget();
  }
  function camTarget() {
    const h = L.h;
    if (visH >= h + 120) return (h - visH) / 2;
    const t = cy - visH * 0.64;
    return clamp(t, -60, h - visH + 50);
  }
  function burst(x, y, n, speed, colA, colB) {
    for (let k = 0; k < n; k++) {
      const i = pNext; pNext = (pNext + 1) % PN;
      const a = Math.random() * TAU, s = speed * (0.35 + Math.random() * 0.65);
      px[i] = ppx[i] = x; py[i] = ppy[i] = y; pvx[i] = Math.cos(a) * s; pvy[i] = Math.sin(a) * s;
      pml[i] = pl[i] = 0.45 + Math.random() * 0.5; pc[i] = k & 1 ? colA : colB;
    }
  }
  function toClient(x, y) {
    const r = canvas.getBoundingClientRect();
    return { x: r.left + offX + x * scale, y: r.top + (y - cam) * scale };
  }

  // ---- fixed step
  function step(dt) {
    skyT += dt;
    // particles
    for (let i = 0; i < PN; i++) {
      if (pl[i] <= 0) continue;
      ppx[i] = px[i]; ppy[i] = py[i];
      px[i] += pvx[i] * dt; py[i] += pvy[i] * dt; pvx[i] *= 0.985; pvy[i] *= 0.985;
      pl[i] -= dt;
    }
    for (let k = 0; k < 8; k++) if (cpFlash[k] > 0) cpFlash[k] = Math.max(0, cpFlash[k] - dt * 1.6);
    if (flashT > 0) flashT = Math.max(0, flashT - dt);
    pcam = cam;
    pcx = cx; pcy = cy;
    hpx.set(hx); hpy.set(hy);
    const inp = game.input;

    if (phase === 'play' || phase === 'respawn') {
      levelT += dt; levelMs += dt * 1000;
      evalHaz(L, levelT, hx, hy);
      for (let k = 0; k < L.n; k++) if (Math.abs(hx[k] - hpx[k]) > 200 || Math.abs(hy[k] - hpy[k]) > 200) { hpx[k] = hx[k]; hpy[k] = hy[k]; }
    }
    if (phase === 'play') {
      const pilot = globalThis.__alaskaPilot;
      if (pilot) {
        pilotIO.level = li; pilotIO.t = levelT; pilotIO.x = cx; pilotIO.y = cy;
        if (pilot(pilotIO)) { pendX = pilotIO.tx - cx; pendY = pilotIO.ty - cy; }
      }
      if (inp.dx || inp.dy) { pendX += (inp.dx * GAIN) / scale; pendY += (inp.dy * GAIN) / scale; }
      const len = Math.hypot(pendX, pendY), maxS = MAX_V * dt;
      let mx = pendX, my = pendY;
      if (len > maxS) { mx = (pendX * maxS) / len; my = (pendY * maxS) / len; }
      cx += mx; cy += my; pendX -= mx; pendY -= my;
      if (!inp.down && !pilot) { pendX *= 0.8; pendY *= 0.8; }
      if (cx < COMET_R) { cx = COMET_R; pendX = 0; } else if (cx > W - COMET_R) { cx = W - COMET_R; pendX = 0; }
      if (cy < 30) { cy = 30; pendY = 0; } else if (cy > L.h - 30) { cy = L.h - 30; pendY = 0; }
      vx = mx / dt; vy = my / dt;
      if (invuln > 0) invuln -= dt;
      // collisions
      if (invuln <= 0) {
        for (let k = 0; k < L.n; k++) {
          const dx = hx[k] - cx; if (dx > HIT || dx < -HIT) continue;
          const dy = hy[k] - cy; if (dy > HIT || dy < -HIT) continue;
          if (dx * dx + dy * dy < HIT * HIT) { onHit(); break; }
        }
      }
      // checkpoints
      if (phase === 'play') {
        for (let k = cpIdx + 1; k < L.cps.length; k++) {
          const c = L.cps[k], dx = c[0] - cx, dy = c[1] - cy;
          if (dx * dx + dy * dy < CP_R * CP_R) {
            cpIdx = k; cpX = c[0]; cpY = c[1]; cpFlash[k] = 1;
            sound.sfx('checkpoint');
            burst(c[0], c[1], 22, 260, 2, 1);
          }
        }
        const ex = L.exit[0] - cx, ey = L.exit[1] - cy;
        if (ex * ex + ey * ey < EXIT_R * EXIT_R) reachExit();
      }
    } else if (phase === 'respawn') {
      phaseT -= dt;
      if (phaseT <= 0) {
        phase = 'play';
        cx = pcx = cpX; cy = pcy = cpY; pendX = pendY = 0; vx = vy = 0;
        tCount = 0; invuln = INVULN;
        burst(cx, cy, 14, 180, 2, 1);
        sound.sfx('whoosh');
      }
    } else if (phase === 'warp') {
      phaseT += dt;
      const k = Math.min(1, phaseT / 0.45), e = 1 - (1 - k) * (1 - k);
      cx = warpFromX + (L.exit[0] - warpFromX) * e; cy = warpFromY + (L.exit[1] - warpFromY) * e;
      if (phaseT >= 0.9) {
        if (li + 1 < LEVELS.length) {
          loadLevel(li + 1);
          phase = 'slam'; phaseT = 0;
          sound.sfx('whoosh');
          fx.bigText(`LEVEL ${li + 1}`, { color: 'var(--gold)', sub: L.name, ms: 1500 });
        } else {
          phase = 'done'; phaseT = 0;
          const total = doneMs;
          const reward = Math.round(clamp(50 - ((total - PAR_MS) / PAR_MS) * 40, 10, 50));
          ctx.onHud({ center: fmtTime(total) });
          ctx.onFinish({
            value: Math.round(total), won: true, reward,
            details: splits.map((s, i) => ({ label: `Level ${i + 1}`, value: fmtTime(s) })),
          });
        }
      }
    } else if (phase === 'slam') {
      phaseT += dt;
      if (phaseT >= 1.35) { phase = 'play'; phaseT = 0; pendX = pendY = 0; invuln = START_INVULN; }
    }

    // trail
    if (phase === 'play' || phase === 'warp') {
      if (++tTick >= 2) {
        tTick = 0;
        tHead = (tHead + 1) % TRAIL; tx[tHead] = cx; ty[tHead] = cy; if (tCount < TRAIL) tCount++;
      }
    } else if (phase !== 'respawn') tCount = Math.max(0, tCount - 1);

    if (L) {
      const t = camTarget();
      cam += (t - cam) * Math.min(1, dt * (phase === 'respawn' ? 7 : 5));
    }
  }

  function onHit() {
    hits++;
    levelPen += PENALTY; totalPen += PENALTY;
    phase = 'respawn'; phaseT = RESPAWN;
    flashT = RM ? 0.12 : 0.25;
    burst(cx, cy, 26, 320, 0, 3);
    sound.sfx('hit');
    fx.floatText('+2s', toClient(cx, cy - 20), '#f6efe0');
    if (!RM) fx.shake(canvas.parentElement, 0.4);
    pendX = pendY = 0;
  }
  function reachExit() {
    phase = 'warp'; phaseT = 0; warpFromX = cx; warpFromY = cy;
    const split = levelMs + levelPen;
    splits.push(split);
    doneMs += split;
    burst(L.exit[0], L.exit[1], 40, 380, 0, 4);
    sound.sfx('boost');
    if (li + 1 >= LEVELS.length) sound.sfx('fanfare');
  }

  // ---- sprites (rebuilt on resize at the right pixel density)
  function buildSprites() {
    const k = scale * dpr;
    let s = (STAR_R + 6) * 2;
    spStar = mk(s * k, s * k);
    let g = spStar.getContext('2d'); g.scale(k, k); g.translate(s / 2 - 1.5, s / 2 - 1.5);
    posterStar(g, STAR_R, 3, GOLD, GOLD_L, NAVY_DD, 2.2);
    s = (SHOOT_R + 5) * 2;
    spShoot = mk(s * k, s * k);
    g = spShoot.getContext('2d'); g.scale(k, k); g.translate(s / 2 - 1, s / 2 - 1);
    posterStar(g, SHOOT_R, 2, PAPER, '#fffaf0', NAVY_DD, 2);
    // comet: soft (tasteful) glow + flat core
    s = COMET_R * 7;
    spComet = mk(s * k, s * k);
    g = spComet.getContext('2d'); g.scale(k, k); g.translate(s / 2, s / 2);
    let gr = g.createRadialGradient(0, 0, COMET_R * 0.6, 0, 0, s / 2);
    gr.addColorStop(0, 'rgba(246,239,224,.55)'); gr.addColorStop(0.45, 'rgba(143,184,216,.22)'); gr.addColorStop(1, 'rgba(143,184,216,0)');
    g.fillStyle = gr; g.fillRect(-s / 2, -s / 2, s, s);
    g.beginPath(); g.arc(1.5, 1.5, COMET_R, 0, TAU); g.fillStyle = NAVY_DD; g.fill();
    g.beginPath(); g.arc(0, 0, COMET_R, 0, TAU); g.fillStyle = PAPER; g.fill();
    g.beginPath(); g.arc(-3, -3, COMET_R * 0.42, 0, TAU); g.fillStyle = '#ffffff'; g.fill();
    g.beginPath(); g.arc(0, 0, COMET_R, 0, TAU); g.lineWidth = 2.5; g.strokeStyle = NAVY; g.stroke();
    // North Star
    s = (NS_R + 8) * 2;
    spNorth = mk(s * k, s * k);
    g = spNorth.getContext('2d'); g.scale(k, k); g.translate(s / 2 - 2, s / 2 - 2);
    posterStar(g, NS_R, 5, GOLD, GOLD_L, NAVY_DD, 3.5);
    g.beginPath(); g.arc(0, 2, NS_R * 0.16, 0, TAU); g.fillStyle = PAPER; g.fill();
    s = 300;
    spGlow = mk(s * k * 0.5, s * k * 0.5);   // half-res is plenty for a soft glow
    g = spGlow.getContext('2d'); g.scale(k * 0.5, k * 0.5); g.translate(s / 2, s / 2);
    gr = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
    gr.addColorStop(0, 'rgba(242,182,50,.55)'); gr.addColorStop(0.35, 'rgba(242,182,50,.18)'); gr.addColorStop(1, 'rgba(242,182,50,0)');
    g.fillStyle = gr; g.fillRect(-s / 2, -s / 2, s, s);
    // mountains across the whole screen width (world units), two layers
    mtnW = Math.max(W, vw / scale) + 40; mtnX = -offX / scale - 20;
    spMtnFar = mountains(mtnW, 360, k, 7, 0.55, '#2b3c6e', true);
    spMtnNear = mountains(mtnW, 190, k, 9, 0.3, NAVY_D, false);
    // halftone dots (screen pixels)
    const hc = mk(10 * dpr, 10 * dpr), hg = hc.getContext('2d');
    hg.fillStyle = 'rgba(246,239,224,1)'; hg.beginPath(); hg.arc(5 * dpr, 5 * dpr, 1.1 * dpr, 0, TAU); hg.fill();
    halftone = game.ctx.createPattern(hc, 'repeat');
    fontBig = `${Math.round(clamp(26 * Math.max(scale, 0.6), 18, 40))}px ${DISPLAY}`;
    fontSmall = `${Math.round(clamp(15 * Math.max(scale, 0.6), 11, 22))}px ${DISPLAY}`;
  }
  function mountains(wu, hu, k, peaks, jag, fill, snow) {
    const c = mk(wu * k, hu * k), g = c.getContext('2d');
    g.scale(k, k);
    let seed = peaks * 97 + 13;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const pts = [];
    const step = wu / peaks;
    for (let i = 0; i <= peaks; i++) {
      pts.push([i * step, hu * (0.12 + rnd() * jag)]);
      if (i < peaks) pts.push([i * step + step * (0.5 + (rnd() - 0.5) * 0.3), hu * (0.5 + rnd() * 0.25)]);
    }
    // peaks are the even entries; draw ridge with valleys between
    g.beginPath(); g.moveTo(0, hu);
    for (let i = 0; i < pts.length; i++) g.lineTo(pts[i][0], i % 2 ? pts[i][1] : pts[i][1]);
    g.lineTo(wu, hu); g.closePath();
    g.fillStyle = fill; g.fill();
    g.lineWidth = 3; g.strokeStyle = NAVY_DD; g.lineJoin = 'round'; g.stroke();
    if (snow) {
      g.fillStyle = PAPER; g.globalAlpha = 0.9;
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = pts[i];
        const l = pts[i - 1] || [x - step / 2, y + 60], r = pts[i + 1] || [x + step / 2, y + 60];
        const d = 0.26;
        g.beginPath(); g.moveTo(x, y);
        g.lineTo(x + (r[0] - x) * d, y + (r[1] - y) * d);
        g.lineTo(x + (r[0] - x) * d * 0.55, y + (r[1] - y) * d * 1.15);
        g.lineTo(x, y + (r[1] - y) * d * 0.9);
        g.lineTo(x + (l[0] - x) * d * 0.5, y + (l[1] - y) * d * 1.2);
        g.lineTo(x + (l[0] - x) * d, y + (l[1] - y) * d);
        g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
    }
    return c;
  }

  function resize(view) {
    vw = view.w; vh = view.h; dpr = view.dpr;
    scale = Math.min(vw / W, vh / VIEW_MIN);
    offX = (vw - W * scale) / 2;
    visH = vh / scale;
    buildSprites();
    if (L) { cam = pcam = camTarget(); }
  }

  // ---- render
  function render(g, a) {
    const k = dpr;
    const camI = pcam + (cam - pcam) * a;
    const ex = k * offX, ey = -k * camI * scale, ks = k * scale;
    // sky: flat poster bands (screen space)
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = NAVY_DD; g.fillRect(0, 0, vw, vh);
    g.fillStyle = NAVY_D; g.fillRect(0, vh * 0.28, vw, vh);
    g.fillStyle = '#16244c'; g.fillRect(0, vh * 0.56, vw, vh);
    g.fillStyle = NAVY; g.fillRect(0, vh * 0.8, vw, vh);
    const par = camI * scale;
    // aurora ribbons (flat, translucent, slow)
    drawAurora(g, par);
    // background twinkles, two parallax layers
    g.fillStyle = PAPER;
    for (let i = 0; i < BN; i++) {
      const layer = i < BN * 0.6 ? 0.1 : 0.22;
      const y = mod(by[i] * vh - par * layer, vh);
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(skyT * bf[i] + bph[i]));
      g.globalAlpha = RM ? 0.6 : tw * (layer > 0.15 ? 0.9 : 0.55);
      const r = br[i];
      if (r > 2.2) { // a little 4-point sparkle
        const x = bx[i] * vw;
        g.beginPath(); g.moveTo(x, y - r * 1.8); g.lineTo(x + r * 0.45, y); g.lineTo(x, y + r * 1.8); g.lineTo(x - r * 0.45, y); g.closePath(); g.fill();
        g.beginPath(); g.moveTo(x - r * 1.8, y); g.lineTo(x, y + r * 0.45); g.lineTo(x + r * 1.8, y); g.lineTo(x, y - r * 0.45); g.closePath(); g.fill();
      } else g.fillRect(bx[i] * vw - r / 2, y - r / 2, r, r);
    }
    g.globalAlpha = 1;
    if (!L) return;

    // world transform
    g.setTransform(ks, 0, 0, ks, ex, ey);
    // mountains at the bottom of the level (far layer moves slower)
    const bottomCam = L.h - visH + 50;
    const lag = (camI - bottomCam) * 0.35;
    if (camI + visH > L.h - 420) {
      g.drawImage(spMtnFar, mtnX, L.h - 360 + 40 + lag, mtnW, 360);
      g.drawImage(spMtnNear, mtnX, L.h - 190 + 30, mtnW, 190);
    }
    // North Star: sunburst, glow, star
    const nx = L.exit[0], ny = L.exit[1];
    if (ny + 300 > camI) {
      const rot = RM ? 0 : skyT * 0.12;
      g.fillStyle = 'rgba(143,184,216,.08)';
      g.beginPath();
      for (let i = 0; i < 14; i++) {
        const a0 = rot + (i * TAU) / 14, a1 = a0 + TAU / 28;
        g.moveTo(nx, ny); g.lineTo(nx + Math.cos(a0) * 420, ny + Math.sin(a0) * 420); g.lineTo(nx + Math.cos(a1) * 420, ny + Math.sin(a1) * 420);
      }
      g.fill();
      const pulse = RM ? 1 : 1 + 0.12 * Math.sin(skyT * 3);
      g.globalAlpha = 0.6;
      g.drawImage(spGlow, nx - 150 * pulse, ny - 150 * pulse, 300 * pulse, 300 * pulse);
      g.globalAlpha = 1;
      const s = (NS_R + 8) * 2, b = RM ? 1 : 1 + 0.05 * Math.sin(skyT * 3);
      g.drawImage(spNorth, nx - (s / 2) * b, ny - (s / 2) * b, s * b, s * b);
    }
    // checkpoint rings
    for (let k2 = 0; k2 < L.cps.length; k2++) {
      const c = L.cps[k2];
      if (c[1] < camI - 80 || c[1] > camI + visH + 80) continue;
      const on = k2 <= cpIdx;
      g.lineWidth = 7;
      g.strokeStyle = NAVY_DD;
      g.beginPath(); g.arc(c[0] + 2.5, c[1] + 2.5, CP_R, 0, TAU); g.stroke();
      g.strokeStyle = on ? GOLD : SKY;
      if (!on) { g.setLineDash(DASH); g.lineDashOffset = RM ? 0 : -skyT * 30; }
      g.beginPath(); g.arc(c[0], c[1], CP_R, 0, TAU); g.stroke();
      g.setLineDash(NODASH);
      const f = cpFlash[k2];
      if (f > 0) { g.globalAlpha = f; g.lineWidth = 4; g.strokeStyle = PAPER; g.beginPath(); g.arc(c[0], c[1], CP_R + (1 - f) * 60, 0, TAU); g.stroke(); g.globalAlpha = 1; }
      if (on) { g.fillStyle = 'rgba(242,182,50,.14)'; g.beginPath(); g.arc(c[0], c[1], CP_R - 4, 0, TAU); g.fill(); }
    }
    // shooting-star lane warnings
    const p = L.p;
    for (let i = 0; i < L.n; i++) {
      if (L.type[i] !== T_SHOOT) continue;
      const o = i * NP, ph = mod(levelT + p[o + 6], p[o + 5]), left = p[o + 5] - ph;
      if (left > WARN || phase === 'idle') continue;
      const ly = p[o + 1];
      if (ly < camI - 200 || ly > camI + visH + 200) continue;
      g.globalAlpha = RM ? 0.5 : 0.35 + 0.35 * Math.sin(skyT * 22);
      g.strokeStyle = RED; g.lineWidth = 3; g.setLineDash(WDASH);
      g.beginPath(); g.moveTo(p[o], ly); g.lineTo(p[o] + p[o + 2] * p[o + 7], ly + p[o + 3] * p[o + 7]); g.stroke();
      g.setLineDash(NODASH); g.globalAlpha = 1;
    }
    // small stars
    const ss = (STAR_R + 6) * 2, sh = ss / 2 - 1.5;
    for (let i = 0; i < L.n; i++) {
      const x = hpx[i] + (hx[i] - hpx[i]) * a, y = hpy[i] + (hy[i] - hpy[i]) * a;
      if (y < camI - 40 || y > camI + visH + 40 || x < -40 || x > W + 40) continue;
      if (L.type[i] === T_SHOOT) {
        // streak behind it
        const o = i * NP, dx = p[o + 2], dy = p[o + 3];
        g.setTransform(ks, 0, 0, ks, ex, ey);
        g.lineCap = 'round';
        g.strokeStyle = 'rgba(143,184,216,.35)'; g.lineWidth = 16;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - dx * 170, y - dy * 170); g.stroke();
        g.strokeStyle = 'rgba(246,239,224,.7)'; g.lineWidth = 8;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - dx * 120, y - dy * 120); g.stroke();
        g.strokeStyle = GOLD; g.lineWidth = 3.5;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - dx * 75, y - dy * 75); g.stroke();
        const r = skyT * 9, c = Math.cos(r) * ks, s = Math.sin(r) * ks, s2 = (SHOOT_R + 5) * 2;
        g.setTransform(c, s, -s, c, ex + x * ks, ey + y * ks);
        g.drawImage(spShoot, -s2 / 2 + 1, -s2 / 2 + 1, s2, s2);
        continue;
      }
      const wob = RM ? hrot[i] * 0.1 : hrot[i] * 0.1 + Math.sin(skyT * 1.3 + hrot[i] * 3) * 0.22;
      const sc = RM ? 1 : 1 + 0.06 * Math.sin(skyT * 2.1 + hrot[i] * 5);
      const c = Math.cos(wob) * ks * sc, s = Math.sin(wob) * ks * sc;
      g.setTransform(c, s, -s, c, ex + x * ks, ey + y * ks);
      g.drawImage(spStar, -sh - 1.5, -sh - 1.5, ss, ss);
    }
    g.setTransform(ks, 0, 0, ks, ex, ey);
    // comet trail + comet
    const showComet = phase !== 'respawn' && !(invuln > 0 && phase === 'play' && Math.floor(skyT * 12) % 2 === 0);
    const cxI = pcx + (cx - pcx) * a, cyI = pcy + (cy - pcy) * a;
    if (phase !== 'respawn' && tCount > 1) {
      g.lineCap = 'round';
      let lx = cxI, ly = cyI;
      for (let j = 0; j < tCount; j++) {
        const idx = (tHead - j + TRAIL) % TRAIL, f = 1 - j / tCount;
        g.strokeStyle = j < tCount * 0.35 ? PAPER : SKY;
        g.globalAlpha = 0.75 * f;
        g.lineWidth = COMET_R * 1.7 * f + 1;
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(tx[idx], ty[idx]); g.stroke();
        lx = tx[idx]; ly = ty[idx];
      }
      g.globalAlpha = 1;
    }
    if (showComet && phase !== 'done') {
      const s = COMET_R * 7;
      let sc = 1;
      if (phase === 'warp') sc = Math.max(0.05, 1 - phaseT / 0.6);
      const bobY = phase === 'idle' && !RM ? Math.sin(skyT * 2.4) * 4 : 0;
      g.drawImage(spComet, cxI - (s / 2) * sc, cyI + bobY - (s / 2) * sc, s * sc, s * sc);
    }
    // particles
    for (let i = 0; i < PN; i++) {
      if (pl[i] <= 0) continue;
      const f = pl[i] / pml[i], x = ppx[i] + (px[i] - ppx[i]) * a, y = ppy[i] + (py[i] - ppy[i]) * a, r = 2 + 5 * f;
      g.globalAlpha = Math.min(1, f * 1.4);
      g.fillStyle = PCOL[pc[i]];
      g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r * 0.6, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.6, y); g.closePath(); g.fill();
    }
    g.globalAlpha = 1;

    // screen space: letterbox shading, halftone, progress, flash, level label
    g.setTransform(k, 0, 0, k, 0, 0);
    if (offX > 2) {
      g.fillStyle = 'rgba(10,18,48,.55)';
      g.fillRect(0, 0, offX, vh); g.fillRect(vw - offX, 0, offX, vh);
      g.fillStyle = 'rgba(143,184,216,.35)';
      g.fillRect(offX - 3, 0, 3, vh); g.fillRect(vw - offX, 0, 3, vh);
    }
    if (halftone) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 0.045; g.fillStyle = halftone; g.fillRect(0, 0, vw * k, vh * k); g.globalAlpha = 1;
      g.setTransform(k, 0, 0, k, 0, 0);
    }
    drawProgress(g, cyI);
    if (flashT > 0) { g.globalAlpha = Math.min(0.45, flashT * 2); g.fillStyle = RED; g.fillRect(0, 0, vw, vh); g.globalAlpha = 1; }
    if (li === 0 && ((phase === 'play' && levelT < 2.2) || phase === 'idle')) {
      const al = phase === 'idle' ? 1 : Math.min(1, (2.2 - levelT) * 2);
      g.globalAlpha = al;
      g.textAlign = 'center'; g.textBaseline = 'top';
      g.font = fontSmall; g.fillStyle = SKY;
      g.fillText(LEVEL_TXT[li], vw / 2, 16);
      g.font = fontBig; g.fillStyle = GOLD;
      g.fillText(L.name.toUpperCase(), vw / 2, 16 + parseInt(fontSmall, 10) * 1.4);
      g.globalAlpha = 1;
    }

    // HUD texts (only when they change)
    const total = doneMs + (phase === 'play' || phase === 'respawn' ? levelMs + levelPen : 0);
    const cs = Math.floor(total / 10);
    if (cs !== lastCs) { lastCs = cs; ctx.onHud({ center: fmtTime(total) }); }
    if (lastLevelHud !== li) { lastLevelHud = li; ctx.onHud({ left: LEVEL_TXT[li] }); }
    if (lastPenHud !== totalPen) { lastPenHud = totalPen; ctx.onHud({ right: totalPen ? '+' + totalPen / 1000 + 's' : '' }); }
  }

  function drawAurora(g, par) {
    const sway = RM ? 0 : skyT;
    const base = vh * 0.18 - (par * 0.05) % (vh * 0.6);
    for (let r = 0; r < 3; r++) {
      const y0 = base + r * vh * 0.22 + (r === 2 ? vh * 0.05 : 0);
      const amp = vh * (0.05 + r * 0.015), th = vh * (0.07 + 0.02 * r);
      g.fillStyle = r === 1 ? TEAL : r === 2 ? '#6b5bb0' : GREEN;
      g.globalAlpha = r === 2 ? 0.13 : 0.2;
      g.beginPath();
      const N = 18;
      for (let i = 0; i <= N; i++) {
        const x = (i / N) * vw, u = i / N;
        const y = y0 + Math.sin(u * 5.2 + sway * 0.35 + r * 1.7) * amp + Math.sin(u * 11 + sway * 0.6 + r) * amp * 0.3;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      for (let i = N; i >= 0; i--) {
        const x = (i / N) * vw, u = i / N;
        const y = y0 + th * (0.6 + 0.4 * Math.sin(u * 7 + sway * 0.5 + r)) + Math.sin(u * 5.2 + sway * 0.35 + r * 1.7) * amp;
        g.lineTo(x, y);
      }
      g.closePath(); g.fill();
      // a brighter crest line along the top edge (print-style highlight)
      g.globalAlpha = r === 2 ? 0.16 : 0.28;
      g.strokeStyle = r === 1 ? '#7fd1c3' : r === 2 ? '#a99be0' : '#9fd08f';
      g.lineWidth = 2.5;
      g.beginPath();
      for (let i = 0; i <= N; i++) {
        const x = (i / N) * vw, u = i / N;
        const y = y0 + Math.sin(u * 5.2 + sway * 0.35 + r * 1.7) * amp + Math.sin(u * 11 + sway * 0.6 + r) * amp * 0.3;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function drawProgress(g, cyI) {
    if (!L) return;
    const x = vw - Math.max(14, offX * 0.5) - 6, top = 34, bot = vh - 30, H = bot - top;
    if (H < 80) return;
    const startY = L.start[1], endY = L.exit[1];
    const f = clamp((startY - cyI) / (startY - endY), 0, 1);
    g.fillStyle = 'rgba(10,18,48,.7)'; g.fillRect(x - 4, top, 8, H);
    g.fillStyle = SKY;
    for (let k2 = 0; k2 < L.cps.length; k2++) {
      const ff = (startY - L.cps[k2][1]) / (startY - endY);
      g.fillStyle = k2 <= cpIdx ? GOLD : SKY;
      g.fillRect(x - 8, bot - ff * H - 2, 16, 4);
    }
    g.fillStyle = GOLD;
    starPath(g, x, top - 4, 11, 5, 0); g.fill(); g.lineWidth = 2; g.strokeStyle = NAVY_DD; g.stroke();
    g.beginPath(); g.arc(x, bot - f * H, 7, 0, TAU); g.fillStyle = PAPER; g.fill(); g.lineWidth = 2.5; g.strokeStyle = NAVY_DD; g.stroke();
  }

  // ---- engine
  const game = createGame(canvas, { step, render, resize });
  loadLevel(0);
  game.start();   // idle scene behind the intro card (hazards frozen until start())

  if (globalThis.__alaskaDev) globalThis.__alaskaDev.inst = { get phase() { return phase; }, get li() { return li; }, get hits() { return hits; }, splits, loadLevel: (i) => { loadLevel(i); } };

  return {
    start() {
      phase = 'play'; levelT = 0; levelMs = 0; levelPen = 0; doneMs = 0; totalPen = 0; hits = 0; splits.length = 0;
      if (li !== 0) loadLevel(0);
      invuln = START_INVULN; pendX = pendY = 0;
      lastCs = -1; lastLevelHud = -1; lastPenHud = -1;
    },
    pause() { game.pause(); },
    resume() { pendX = pendY = 0; game.resume(); },
    destroy() { game.stop(); },
  };
}
