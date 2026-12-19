// texas.js — "Lone Star Catch" (owner T).
// A cowboy-hat basket slides along the bottom catching falling lone stars for 45 seconds.
// Gold stars +1, big badge stars +5, tumbleweeds / cactus balls -3 and a 0.6s stun.
// Combo multiplier x2 at 5 in a row, x3 at 10. Retro national-park-poster look.
//
// World: fixed width W = 720 units, height H in [640, 1400] picked from the aspect, scaled to fit
// (letterboxed sideways in landscape). Fall speeds are H-relative (time to fall), so the game plays
// the same on iPhone and iPad.
import { createGame, lerp, clamp, rand, reducedMotion } from '../engine.js';
import * as sound from '../sound.js';

const NAVY = '#1d2b53', PAPER = '#f6efe0', PAPER2 = '#ebe0c8', RED = '#d63a3a', GOLD = '#f2b632';
const SKY = '#8fb8d8', GREEN = '#4f8a5b', RUST = '#c8643b';
const TAN = '#d99a52', TAN_D = '#b8743a', TAN_L = '#ecc17a';
const DISPLAY = '"Bungee", "Arial Black", system-ui, sans-serif';
const TAU = Math.PI * 2;

const W = 720;
const DURATION = 45;
const GROUND_FROM_BOTTOM = 78;   // ground line, world units above the bottom
const MOUTH_ABOVE_GROUND = 100;  // hat mouth height above the ground line
const CATCH_HALF = 76;           // forgiving catch half-width for stars
const HAZ_HALF = 58;             // smaller hit half-width for hazards
const STUN = 0.6;

const T_STAR = 0, T_BIG = 1, T_WEED = 2, T_CACTUS = 3;
const R = [26, 42, 31, 27];      // item radius per type

const MAX_ITEMS = 48, MAX_PARTS = 220, MAX_FLOATS = 24;
const PLUS = []; for (let i = 0; i <= 20; i++) PLUS[i] = '+' + i;
const SECS = ['1', '2', '3', '4', '5'];
const PART_COL = [GOLD, PAPER, RED, NAVY, SKY, TAN_D];

// ---------- small drawing helpers ----------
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
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) + ((((pb >> 16) & 255) - ((pa >> 16) & 255)) * t));
  const g = Math.round(((pa >> 8) & 255) + ((((pb >> 8) & 255) - ((pa >> 8) & 255)) * t));
  const bl = Math.round((pa & 255) + (((pb & 255) - (pa & 255)) * t));
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}
let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const cv = document.createElement('canvas'); cv.width = cv.height = 160;
  const c = cv.getContext('2d'); const id = c.createImageData(160, 160); const r = rng(7);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = r(); const dark = v < 0.5;
    id.data[i] = dark ? 29 : 246; id.data[i + 1] = dark ? 43 : 239; id.data[i + 2] = dark ? 83 : 224;
    id.data[i + 3] = Math.floor(Math.abs(v - 0.5) * 2 * 34);
  }
  c.putImageData(id, 0, 0);
  grainTile = cv; return cv;
}

export default {
  id: 'texas', title: 'Lone Star Catch', state: 'TX', blurb: 'Catch the falling lone stars!',
  scoring: 'score', lowerIsBetter: false, music: 'texas',
  howTo: [
    { icon: 'hand-pointing', text: 'Drag left and right to move your hat' },
    { icon: 'star', text: 'Catch gold stars. Big badge stars are +5!' },
    { icon: 'fire', text: '5 in a row = x2 combo, 10 in a row = x3' },
    { icon: 'x-circle', text: 'Dodge tumbleweeds and cactus balls (-3)' },
  ],
  mount,
};

function mount(canvas, host = {}) {
  const sfx = (n, o) => { try { (host.sound && host.sound.sfx ? host.sound.sfx : sound.sfx)(n, o); } catch (_) { /* no sound */ } };
  const onHud = typeof host.onHud === 'function' ? host.onHud : () => {};
  const onFinish = typeof host.onFinish === 'function' ? host.onFinish : () => {};
  const RM = reducedMotion();

  // ---- layout (recomputed on resize) ----
  let H = 1000, scale = 1, offX = 0, offY = 0, dpr = 1, vw = 1, vh = 1;
  let groundY = H - GROUND_FROM_BOTTOM, mouthY = groundY - MOUTH_ABOVE_GROUND;
  const bg = document.createElement('canvas');
  const spr = { star: document.createElement('canvas'), big: document.createElement('canvas'), weed: document.createElement('canvas'), cactus: document.createElement('canvas') };
  const SPR_SIZE = [72, 112, 80, 76];
  const sprList = [spr.star, spr.big, spr.weed, spr.cactus];
  let fontsReady = false;
  if (document.fonts && document.fonts.load) {
    Promise.all([document.fonts.load('40px "Bungee"'), document.fonts.ready]).then(() => { fontsReady = true; }, () => { fontsReady = true; });
  } else fontsReady = true;

  // ---- state ----
  let caughtN = 0, bigN = 0, bestCombo = 0;
  let t = 0, score = 0, combo = 0, mult = 1, finished = false, finishT = 0, reported = false, started = false, destroyed = false;
  let spawnT = 0.5, trailLeft = 0, trailX = 0, trailDir = 1, trailT = 0, nextTrail = 5, lastBigT = -10;
  const recent = new Float32Array(8); let recentI = 0; // (x, t) pairs of recent star spawns
  for (let i = 0; i < 8; i += 2) { recent[i] = -999; recent[i + 1] = -999; }

  const bk = { x: W / 2, px: W / 2, vx: 0, tx: W / 2, tilt: 0, ptilt: 0, sq: 0, psq: 0, sqv: 0, stun: 0, hurt: 0, dust: 0 };
  const bump = { y: 0, py: 0, v: 0 };
  let keyL = false, keyR = false, lastHurtT = -10, comboFlash = 0, multPop = 0;

  const items = []; for (let i = 0; i < MAX_ITEMS; i++) items.push({ on: false, type: 0, x: 0, y: 0, px: 0, py: 0, vy: 0, vx: 0, base: 0, ph: 0, amp: 0, rot: 0, prot: 0, vr: 0, col: 0, age: 0, missed: false });
  const parts = []; for (let i = 0; i < MAX_PARTS; i++) parts.push({ on: false, kind: 0, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, g: 0, life: 0, max: 1, size: 1, col: 0, rot: 0, vr: 0 });
  const floats = []; for (let i = 0; i < MAX_FLOATS; i++) floats.push({ on: false, x: 0, y: 0, py: 0, life: 0, max: 1, text: '', col: GOLD, size: 40 });
  const stamp = { on: false, big: false, w: 0, wFor: '', text: '', sub: '', life: 0, max: 1, col: GOLD };

  // ---- HUD (only on change) ----
  let hS = -1, hM = -1, hC = -1, hR = -1;
  function hud() {
    const remain = Math.max(0, Math.ceil(DURATION - t - 1e-6));
    const cc = mult > 1 ? 0 : combo;                  // the combo count only shows before x2
    if (score === hS && mult === hM && cc === hC && remain === hR) return;   // no strings unless something changed
    hS = score; hM = mult; hC = cc; hR = remain;
    onHud({
      left: mult > 1 ? 'x' + mult + ' combo' : (combo > 1 ? combo + ' in a row' : ''),
      center: String(score),
      right: '0:' + (remain < 10 ? '0' : '') + remain,
    });
  }

  // ---- pools ----
  function spawnPart(kind, x, y, vx, vy, g, life, size, col) {
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (p.on) continue;
      p.on = true; p.kind = kind; p.x = p.px = x; p.y = p.py = y; p.vx = vx; p.vy = vy; p.g = g;
      p.life = p.max = life; p.size = size; p.col = col; p.rot = rand(0, TAU); p.vr = rand(-6, 6);
      return p;
    }
    return null;
  }
  function spawnFloat(text, x, y, col, size) {
    let f = null;
    for (let i = 0; i < MAX_FLOATS; i++) if (!floats[i].on) { f = floats[i]; break; }
    if (!f) f = floats[0];
    f.on = true; f.text = text; f.x = x; f.y = f.py = y; f.col = col; f.size = size; f.life = f.max = 0.9;
  }
  function showStamp(text, sub, col, life) { stamp.on = true; stamp.big = false; stamp.text = text; stamp.sub = sub; stamp.col = col; stamp.life = stamp.max = life; }
  function sparkle(x, y, n, big) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(160, big ? 520 : 380);
      spawnPart(0, x, y, Math.cos(a) * s, Math.sin(a) * s - 140, 900, rand(0.4, 0.75), rand(big ? 13 : 9, big ? 21 : 15), i % 3 === 0 ? 1 : i % 3 === 1 ? 0 : 2);
    }
    spawnPart(2, x, y, 0, 0, 0, 0.35, big ? 90 : 56, big ? 2 : 1);
  }
  function dust(x, y, n, spread) {
    for (let i = 0; i < n; i++) spawnPart(1, x + rand(-spread, spread), y, rand(-140, 140), rand(-160, -40), 260, rand(0.35, 0.65), rand(8, 15), 5);
  }

  function spawnItem(type, x) {
    let it = null;
    for (let i = 0; i < MAX_ITEMS; i++) if (!items[i].on) { it = items[i]; break; }
    if (!it) return;
    const p = clamp(t / DURATION, 0, 1);
    let fall = lerp(2.75, 1.5, Math.pow(p, 0.85));
    if (type === T_BIG) fall *= 1.12;
    if (type === T_WEED) fall *= 0.95;
    it.on = true; it.type = type; it.missed = false; it.age = 0;
    it.base = x; it.x = it.px = x; it.y = it.py = -R[type] - 10;
    it.vy = (mouthY + R[type] + 10) / fall; it.vx = 0;
    it.ph = rand(0, TAU); it.amp = type === T_WEED ? rand(30, 60) : type === T_CACTUS ? rand(0, 18) : 0;
    it.rot = it.prot = rand(-0.4, 0.4); it.vr = type === T_WEED ? rand(3, 5) * (Math.random() < 0.5 ? -1 : 1) : type === T_CACTUS ? rand(-1.5, 1.5) : rand(-0.8, 0.8);
    it.col = Math.random() < 0.5 ? 0 : 1;
    if (type === T_STAR || type === T_BIG) { recent[recentI] = x; recent[recentI + 1] = t; recentI = (recentI + 2) % 8; }
  }
  function hazardX() {
    // Fair: never drop a hazard right on top of a star that was just dropped.
    let x = rand(50, W - 50);
    for (let k = 0; k < 8; k++) {
      let ok = true;
      for (let i = 0; i < 8; i += 2) if (t - recent[i + 1] < 0.5 && Math.abs(recent[i] - x) < 130) { ok = false; break; }
      if (ok) break;
      x = rand(50, W - 50);
    }
    return x;
  }

  // ---- simulation ----
  function step(dt) {
    // particles + floats always run (also after the end)
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (!p.on) continue;
      p.px = p.x; p.py = p.y;
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - 2.2 * dt; p.rot += p.vr * dt;
      p.life -= dt; if (p.life <= 0) p.on = false;
    }
    for (let i = 0; i < MAX_FLOATS; i++) {
      const f = floats[i]; if (!f.on) continue;
      f.py = f.y; f.y -= (70 + 160 * (f.life / f.max)) * dt; f.life -= dt; if (f.life <= 0) f.on = false;
    }
    if (stamp.on) { stamp.life -= dt; if (stamp.life <= 0) stamp.on = false; }
    bump.py = bump.y; bump.v += (-bump.y * 520 - bump.v * 20) * dt; bump.y += bump.v * dt;
    if (comboFlash > 0) comboFlash -= dt;
    if (multPop > 0) multPop -= dt;

    // basket
    bk.px = bk.x; bk.ptilt = bk.tilt; bk.psq = bk.sq;
    const inp = game.input;
    if (!finished) {
      if (inp.down) bk.tx = (inp.x - offX) / scale;
      if (keyL) bk.tx = bk.x - 260; else if (keyR) bk.tx = bk.x + 260;
    }
    bk.tx = clamp(bk.tx, 70, W - 70);
    if (bk.stun > 0) {
      bk.stun -= dt;
      bk.vx *= Math.exp(-9 * dt);
    } else {
      const k = 300, c = 2 * Math.sqrt(k) * 0.95;
      bk.vx += ((bk.tx - bk.x) * k - bk.vx * c) * dt;
    }
    bk.x += bk.vx * dt;
    if (bk.x < 70) { bk.x = 70; bk.vx = 0; } else if (bk.x > W - 70) { bk.x = W - 70; bk.vx = 0; }
    const wob = bk.stun > 0 ? Math.sin(t * 38) * 0.12 * (bk.stun / STUN) : 0;
    bk.tilt += (clamp(bk.vx * 0.00055, -0.3, 0.3) + wob - bk.tilt) * Math.min(1, 14 * dt);
    bk.sqv += (-bk.sq * 520 - bk.sqv * 16) * dt; bk.sq += bk.sqv * dt;
    if (bk.hurt > 0) bk.hurt -= dt;
    bk.dust += Math.abs(bk.vx) * dt;
    if (bk.dust > 60 && Math.abs(bk.vx) > 380) { bk.dust = 0; spawnPart(1, bk.x - Math.sign(bk.vx) * 50, groundY - 4, -bk.vx * 0.15, rand(-90, -30), 200, 0.45, rand(7, 12), 5); }

    if (!started) return;
    if (!finished) {
      t += dt;
      // spawning
      const p = clamp(t / DURATION, 0, 1);
      spawnT -= dt;
      if (spawnT <= 0) {
        spawnT = lerp(0.78, 0.34, Math.pow(p, 0.9)) * rand(0.75, 1.25);
        const hz = lerp(0.1, 0.27, p);
        const r = Math.random();
        if (r < hz && t > 2) spawnItem(Math.random() < 0.5 ? T_WEED : T_CACTUS, hazardX());
        else if (r < hz + 0.055 && t - lastBigT > 4 && t > 4) { lastBigT = t; spawnItem(T_BIG, rand(70, W - 70)); }
        else spawnItem(T_STAR, rand(45, W - 45));
      }
      // star trails: a little diagonal rain of stars, great for building combos
      nextTrail -= dt;
      if (nextTrail <= 0 && trailLeft === 0) {
        nextTrail = rand(5.5, 8);
        trailLeft = 4 + (Math.random() * 3 | 0); trailX = rand(120, W - 120); trailDir = Math.random() < 0.5 ? -1 : 1; trailT = 0;
      }
      if (trailLeft > 0) {
        trailT -= dt;
        if (trailT <= 0) {
          trailT = 0.2;
          if (trailX < 50 || trailX > W - 50) trailDir = -trailDir;
          spawnItem(T_STAR, clamp(trailX, 50, W - 50)); trailX += trailDir * 66; trailLeft--;
        }
      }
      if (t >= DURATION) {
        t = DURATION; finished = true; finishT = 0;
        showStamp("TIME'S UP!", 'SCORE ' + score, GOLD, 1.6); stamp.big = true;
      }
    } else {
      finishT += dt;
      if (finishT > 1.1 && !reported) {
        reported = true;
        onFinish({
          value: score, text: String(score), won: score > 0,
          details: [{ label: 'Stars', value: String(caughtN) }, { label: 'Big stars', value: String(bigN) }, { label: 'Best combo', value: String(bestCombo) }],
          reward: clamp(Math.round(10 + score / 3), 10, 50),
        });
      }
    }

    // items
    for (let i = 0; i < MAX_ITEMS; i++) {
      const it = items[i]; if (!it.on) continue;
      it.px = it.x; it.py = it.y; it.prot = it.rot;
      it.age += dt;
      it.y += it.vy * dt;
      if (it.amp) { it.ph += dt * (it.type === T_WEED ? 3.2 : 2); it.x = clamp(it.base + Math.sin(it.ph) * it.amp, 40, W - 40); }
      it.rot += it.vr * dt;
      const r = R[it.type];
      // crossing the hat mouth?
      if (!it.missed && !finished && it.py < mouthY && it.y >= mouthY) {
        const dx = Math.abs(it.x - bk.x);
        const hazard = it.type >= T_WEED;
        if (!hazard && dx < CATCH_HALF + r * 0.35) { caught(it); continue; }
        if (hazard && dx < HAZ_HALF + r * 0.25) { hit(it); continue; }
        it.missed = true;
        if (!hazard) missStar();
      }
      if (it.y > groundY - r * 0.6) {
        it.on = false;
        dust(it.x, groundY - 4, it.type === T_BIG ? 8 : 4, 10);
      }
    }
    hud();
  }

  function caught(it) {
    it.on = false;
    combo++; caughtN++; if (it.type === T_BIG) bigN++; if (combo > bestCombo) bestCombo = combo;
    const prevMult = mult;
    mult = combo >= 10 ? 3 : combo >= 5 ? 2 : 1;
    const base = it.type === T_BIG ? 5 : 1;
    const pts = base * mult;
    score += pts;
    const y = mouthY - 8;
    sparkle(it.x, y, it.type === T_BIG ? 26 : 12, it.type === T_BIG);
    spawnFloat(PLUS[Math.min(20, pts)], it.x, y - 30, it.type === T_BIG ? PAPER : GOLD, it.type === T_BIG ? 60 : 42);
    bk.sqv += it.type === T_BIG ? 11 : 6.5;
    if (it.type === T_BIG && !RM) bump.v += 420;
    sfx('catch', { i: combo, big: it.type === T_BIG });
    if (mult > prevMult) { multPop = 0.5; comboFlash = 0.6; showStamp('COMBO X' + mult + '!', mult === 3 ? '10 IN A ROW' : '5 IN A ROW', mult === 3 ? RED : GOLD, 0.95); }
  }
  function missStar() {
    if (combo >= 3) { sfx('miss'); spawnFloat('COMBO LOST', bk.x, mouthY - 70, PAPER, 30); }
    combo = 0; mult = 1;
  }
  function hit(it) {
    it.on = false;
    const lost = Math.min(score, 3);
    score -= lost;
    combo = 0; mult = 1;
    bk.stun = STUN; bk.hurt = STUN; lastHurtT = t;
    bk.vx *= 0.2; bk.sqv -= 7;
    if (!RM) bump.v -= 260;
    for (let k = 0; k < 14; k++) {
      const a = rand(0, TAU), s = rand(120, 380);
      spawnPart(it.type === T_WEED ? 3 : 4, it.x, mouthY - 10, Math.cos(a) * s, Math.sin(a) * s - 160, 900, rand(0.4, 0.8), rand(5, 10), it.type === T_WEED ? 5 : 3);
    }
    spawnPart(2, it.x, mouthY - 10, 0, 0, 0, 0.3, 70, 2);
    spawnFloat('-3', bk.x, mouthY - 40, RED, 48);
    sfx('miss');
  }

  // ---- layout + pre-rendering ----
  function resize(view) {
    vw = view.w; vh = view.h; dpr = view.dpr;
    const oldH = H;
    H = clamp(W * vh / vw, 640, 1400);
    scale = Math.min(vw / W, vh / H);
    offX = (vw - W * scale) / 2; offY = (vh - H * scale) / 2;
    groundY = H - GROUND_FROM_BOTTOM; mouthY = groundY - MOUTH_ABOVE_GROUND;
    if (oldH !== H) {
      const k = H / oldH;
      for (let i = 0; i < MAX_ITEMS; i++) { const it = items[i]; if (it.on) { it.y *= k; it.py *= k; it.vy *= k; } }
      for (let i = 0; i < MAX_PARTS; i++) { const p = parts[i]; if (p.on) { p.y *= k; p.py *= k; } }
    }
    buildSprites();
    buildBg();
  }

  function buildSprites() {
    const S = scale * dpr;
    for (let i = 0; i < 4; i++) {
      const cv = sprList[i], sz = SPR_SIZE[i], px = Math.max(2, Math.ceil(sz * S));
      cv.width = cv.height = px;
      const c = cv.getContext('2d');
      c.setTransform(S, 0, 0, S, px / 2, px / 2);
      c.lineJoin = 'round'; c.lineCap = 'round';
      if (i === T_STAR) drawGoldStar(c);
      else if (i === T_BIG) drawBigStar(c);
      else if (i === T_WEED) drawWeed(c);
      else drawCactus(c);
    }
  }
  function drawGoldStar(c) {
    starPath(c, 3, 4, 27, 12, 0); c.fillStyle = 'rgba(29,43,83,.45)'; c.fill();
    starPath(c, 0, 0, 27, 12, 0); c.fillStyle = GOLD; c.fill();
    c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    starPath(c, -3, -3, 9, 4, 0); c.fillStyle = PAPER; c.fill();
  }
  function drawBigStar(c) {
    // a Texas "lone star" sticker badge: navy disc, red ring, white star
    c.beginPath(); c.arc(4, 5, 42, 0, TAU); c.fillStyle = 'rgba(29,43,83,.45)'; c.fill();
    c.beginPath(); c.arc(0, 0, 42, 0, TAU); c.fillStyle = RED; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    c.beginPath(); c.arc(0, 0, 33, 0, TAU); c.fillStyle = NAVY; c.fill();
    c.beginPath(); c.arc(0, 0, 33, 0, TAU); c.lineWidth = 3; c.strokeStyle = PAPER; c.stroke();
    starPath(c, 0, 2, 27, 11, 0); c.fillStyle = PAPER; c.fill(); c.lineWidth = 2.5; c.strokeStyle = GOLD; c.stroke();
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; c.beginPath(); c.arc(Math.cos(a) * 37.5, Math.sin(a) * 37.5, 1.6, 0, TAU); c.fillStyle = GOLD; c.fill(); }
  }
  function drawWeed(c) {
    const r = rng(11);
    c.beginPath(); c.arc(3, 4, 30, 0, TAU); c.fillStyle = 'rgba(29,43,83,.4)'; c.fill();
    c.beginPath(); c.arc(0, 0, 30, 0, TAU); c.fillStyle = TAN_L; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    c.lineWidth = 2.6; c.strokeStyle = TAN_D;
    for (let i = 0; i < 16; i++) {
      const a = r() * TAU, rr = 8 + r() * 20;
      c.beginPath(); c.arc(Math.cos(a) * (28 - rr) * 0.7, Math.sin(a) * (28 - rr) * 0.7, rr, a, a + 1.6 + r() * 1.8); c.stroke();
    }
    c.lineWidth = 2.2; c.strokeStyle = NAVY;
    for (let i = 0; i < 7; i++) {
      const a = r() * TAU, rr = 10 + r() * 14;
      c.beginPath(); c.arc(Math.cos(a) * 6, Math.sin(a) * 6, rr, a, a + 1.2 + r()); c.stroke();
    }
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + 0.3; c.beginPath(); c.moveTo(Math.cos(a) * 28, Math.sin(a) * 28); c.lineTo(Math.cos(a) * 36, Math.sin(a) * 36); c.lineWidth = 3; c.stroke(); }
  }
  function drawCactus(c) {
    c.beginPath(); c.arc(3, 4, 26, 0, TAU); c.fillStyle = 'rgba(29,43,83,.4)'; c.fill();
    // spikes
    c.strokeStyle = NAVY; c.lineWidth = 2.6;
    for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; c.beginPath(); c.moveTo(Math.cos(a) * 22, Math.sin(a) * 22); c.lineTo(Math.cos(a) * 34, Math.sin(a) * 34); c.stroke(); }
    c.beginPath(); c.arc(0, 0, 26, 0, TAU); c.fillStyle = GREEN; c.fill(); c.lineWidth = 4; c.stroke();
    c.strokeStyle = '#3c6e47'; c.lineWidth = 2.5;
    for (let i = -1; i <= 1; i++) { c.beginPath(); c.ellipse(i * 9, 0, 4, 22 - Math.abs(i) * 4, 0, 0, TAU); c.stroke(); }
    // a little pink flower on top, angry eyes so kids know it's a baddie
    c.fillStyle = RED; for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; c.beginPath(); c.arc(Math.cos(a) * 6, -24 + Math.sin(a) * 6, 4.5, 0, TAU); c.fill(); }
    c.beginPath(); c.arc(0, -24, 3.5, 0, TAU); c.fillStyle = GOLD; c.fill();
    c.fillStyle = NAVY; c.beginPath(); c.arc(-8, 2, 3.6, 0, TAU); c.arc(8, 2, 3.6, 0, TAU); c.fill();
    c.lineWidth = 2.6; c.beginPath(); c.moveTo(-13, -6); c.lineTo(-4, -2); c.moveTo(13, -6); c.lineTo(4, -2); c.stroke();
  }

  function buildBg() {
    bg.width = Math.max(1, Math.round(vw * dpr)); bg.height = Math.max(1, Math.round(vh * dpr));
    const c = bg.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.lineJoin = 'round'; c.lineCap = 'round';
    const gY = offY + groundY * scale;                // ground line in CSS px
    const horizon = gY - clamp(0.3 * vh, 150, 0.42 * (gY - 40)); // where the sun sits
    // sky in flat poster bands
    const bands = [NAVY, '#3a2f5c', '#6a3457', '#a23a48', RED, RUST, '#df8a3c', GOLD];
    const top = 0, bh = (horizon - top) / (bands.length - 0.5);
    for (let i = 0; i < bands.length; i++) { c.fillStyle = bands[i]; c.fillRect(0, top + i * bh - 1, vw, bh + 2 + (i === bands.length - 1 ? vh : 0)); }
    // sunburst rays from the sun
    const sx = vw * 0.5, sr = Math.min(vw, vh) * 0.17;
    c.save();
    c.beginPath(); c.rect(0, 0, vw, horizon); c.clip();
    c.fillStyle = 'rgba(246,239,224,0.08)';
    for (let i = 0; i < 18; i++) {
      const a0 = Math.PI + i / 18 * Math.PI, a1 = a0 + Math.PI / 36;
      c.beginPath(); c.moveTo(sx, horizon); c.lineTo(sx + Math.cos(a0) * 3000, horizon + Math.sin(a0) * 3000); c.lineTo(sx + Math.cos(a1) * 3000, horizon + Math.sin(a1) * 3000); c.closePath(); c.fill();
    }
    c.restore();
    // a big faint lone star in the sky
    const bs = Math.min(vw, vh) * 0.3;
    starPath(c, vw * 0.5, Math.max(bs * 1.05, horizon * 0.42), bs, bs * 0.42, 0);
    c.fillStyle = 'rgba(246,239,224,0.11)'; c.fill();
    c.lineWidth = 3; c.strokeStyle = 'rgba(246,239,224,0.16)'; c.stroke();
    // little twinkle stars up top
    const r = rng(3);
    c.fillStyle = 'rgba(246,239,224,0.75)';
    for (let i = 0; i < 26; i++) { const x = r() * vw, y = r() * horizon * 0.45; starPath(c, x, y, 2 + r() * 3.5, 1 + r(), r()); c.fill(); }
    // sun: gold disc with retro stripes cut across the bottom
    c.save();
    c.beginPath(); c.arc(sx, horizon, sr, Math.PI, 0); c.closePath(); c.clip();
    c.fillStyle = GOLD; c.fillRect(sx - sr, horizon - sr, sr * 2, sr);
    c.fillStyle = '#df8a3c';
    for (let i = 0; i < 4; i++) { const yy = horizon - sr * 0.5 + i * sr * 0.14, hh = sr * (0.03 + i * 0.022); c.fillRect(sx - sr, yy, sr * 2, hh); }
    c.restore();
    c.beginPath(); c.arc(sx, horizon, sr, Math.PI, 0); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // mesas: three layers, flat tops, navy outlines
    const span = gY - horizon;
    mesas(c, horizon + 4, vw, span * 0.34, '#a8464a', 21, 0.45);
    mesas(c, horizon + span * 0.55, vw, span * 0.36, '#7a3550', 5, 0.55);
    dunes(c, gY + 2, vw, span * 0.16);
    // desert floor
    c.fillStyle = TAN; c.fillRect(0, gY, vw, vh - gY);
    c.fillStyle = TAN_D; c.fillRect(0, gY + 18 * scale, vw, vh);
    c.fillStyle = '#9b5c30'; c.fillRect(0, gY + 44 * scale, vw, vh);
    c.beginPath(); c.moveTo(0, gY); c.lineTo(vw, gY); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // halftone dots on the ground, denser lower down
    c.fillStyle = 'rgba(29,43,83,0.18)';
    const step = 11;
    for (let y = gY + 8; y < vh; y += step) {
      const k = clamp((y - gY) / Math.max(40, vh - gY), 0, 1);
      for (let x = ((y / step) & 1) * step / 2; x < vw; x += step) { c.beginPath(); c.arc(x, y, 0.8 + k * 2.6, 0, TAU); c.fill(); }
    }
    // halftone dots in the top sky
    c.fillStyle = 'rgba(246,239,224,0.07)';
    for (let y = 6; y < horizon * 0.5; y += 12) {
      const k = 1 - y / (horizon * 0.5);
      for (let x = ((y / 12) & 1) * 6; x < vw; x += 12) { c.beginPath(); c.arc(x, y, 0.5 + k * 2.4, 0, TAU); c.fill(); }
    }
    // a few cacti on the ground at the edges
    const cs = scale;
    cactus(c, offX + 26 * cs, gY + 2, 0.9 * cs);
    cactus(c, offX + (W - 34) * cs, gY + 2, 0.7 * cs);
    if (offX > 90) { cactus(c, offX * 0.45, gY + 4, 1.2 * cs); cactus(c, vw - offX * 0.4, gY + 4, 1.0 * cs); }
    // outside the play column (landscape): dim the scenery and mark the edge
    if (offX > 2) {
      c.fillStyle = 'rgba(29,43,83,0.32)';
      c.fillRect(0, 0, offX, vh); c.fillRect(vw - offX, 0, offX, vh);
      c.setLineDash([10, 12]); c.lineWidth = 3; c.strokeStyle = 'rgba(246,239,224,0.45)';
      c.beginPath(); c.moveTo(offX, 0); c.lineTo(offX, vh); c.moveTo(vw - offX, 0); c.lineTo(vw - offX, vh); c.stroke();
      c.setLineDash([]);
    }
    // paper grain over everything
    const pat = c.createPattern(grain(), 'repeat');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = pat; c.fillRect(0, 0, bg.width, bg.height);
  }
  function mesas(c, baseY, w, hMax, col, seed, density) {
    const r = rng(seed);
    c.beginPath(); c.moveTo(-20, baseY + 400);
    let x = -20; c.lineTo(x, baseY);
    while (x < w + 20) {
      const gap = 30 + r() * 120 / density;
      x += gap; c.lineTo(x, baseY);
      const hh = hMax * (0.45 + r() * 0.55), top = 60 + r() * 160, slope = 16 + r() * 30;
      c.lineTo(x + slope, baseY - hh); c.lineTo(x + slope + top, baseY - hh);
      if (r() < 0.4) { c.lineTo(x + slope + top + 10, baseY - hh * 0.7); c.lineTo(x + slope + top + 50, baseY - hh * 0.7); x += 50; }
      x += slope * 2 + top; c.lineTo(x, baseY);
    }
    c.lineTo(w + 20, baseY + 400); c.closePath();
    c.fillStyle = col; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
    // a lighter "lit" strip along the tops
    c.save(); c.clip();
    c.fillStyle = 'rgba(242,182,50,0.14)'; c.fillRect(0, baseY - hMax, w, hMax * 0.2);
    c.strokeStyle = 'rgba(29,43,83,0.22)'; c.lineWidth = 2.5;
    for (let y = baseY - hMax * 0.62; y < baseY + 10; y += Math.max(10, hMax * 0.16)) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    c.restore();
  }
  function dunes(c, baseY, w, hh) {
    const r = rng(17);
    c.beginPath(); c.moveTo(-10, baseY + 200); c.lineTo(-10, baseY - hh * 0.4);
    let x = -10;
    while (x < w + 10) { const len = 120 + r() * 220, h = hh * (0.4 + r() * 0.6); c.quadraticCurveTo(x + len / 2, baseY - h * 2 + hh * 0.4, x + len, baseY - hh * 0.4 * r()); x += len; }
    c.lineTo(w + 10, baseY + 200); c.closePath();
    c.fillStyle = RUST; c.fill(); c.lineWidth = 4; c.strokeStyle = NAVY; c.stroke();
  }
  function cactus(c, x, y, s) {
    c.save(); c.translate(x, y); c.scale(s, s);
    c.beginPath();
    c.moveTo(-9, 0); c.lineTo(-9, -70); c.arc(0, -70, 9, Math.PI, 0); c.lineTo(9, 0);
    c.moveTo(-9, -30); c.lineTo(-22, -30); c.lineTo(-22, -52); c.arc(-27.5, -52, 5.5, 0, Math.PI, true);
    c.lineTo(-33, -30); c.arc(-22, -30, 11, Math.PI, Math.PI / 2, true); c.lineTo(-9, -19);
    c.moveTo(9, -40); c.lineTo(20, -40); c.lineTo(20, -58); c.arc(25.5, -58, 5.5, Math.PI, 0); c.lineTo(31, -40); c.arc(20, -40, 11, 0, Math.PI / 2); c.lineTo(9, -29);
    c.fillStyle = GREEN; c.fill(); c.lineWidth = 3.5; c.strokeStyle = NAVY; c.stroke();
    c.restore();
  }

  // ---- render (interpolate + draw only) ----
  let K = 1, E = 0, F = 0;
  function place(c, x, y, rot, sx, sy) {
    const co = Math.cos(rot), si = Math.sin(rot);
    c.setTransform(K * co * sx, K * si * sx, -K * si * sy, K * co * sy, E + K * x, F + K * y);
  }
  function render(c, a) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.drawImage(bg, 0, 0);
    K = dpr * scale; E = dpr * offX; F = dpr * (offY + lerp(bump.py, bump.y, a));
    const tt = t;

    // falling items: streaks first, then sprites
    for (let i = 0; i < MAX_ITEMS; i++) {
      const it = items[i]; if (!it.on || it.type >= T_WEED) continue;
      const x = lerp(it.px, it.x, a), y = lerp(it.py, it.y, a), r = R[it.type];
      const L = Math.min(it.age * it.vy, it.vy * 0.16 + 26);
      place(c, x, y, 0, 1, 1);
      c.globalAlpha = it.missed ? 0.4 : 0.9;
      c.beginPath(); c.moveTo(-r * 0.55, -r * 0.2); c.lineTo(0, -r * 0.2 - L); c.lineTo(r * 0.55, -r * 0.2); c.closePath();
      c.fillStyle = it.col ? SKY : RED; c.fill();
      c.lineWidth = 2.5; c.strokeStyle = NAVY; c.stroke();
      c.globalAlpha = 1;
    }
    for (let i = 0; i < MAX_ITEMS; i++) {
      const it = items[i]; if (!it.on) continue;
      const x = lerp(it.px, it.x, a), y = lerp(it.py, it.y, a), rot = lerp(it.prot, it.rot, a);
      const sz = SPR_SIZE[it.type];
      if (it.type === T_BIG) {
        // pulsing gold ring around the big star (flat, no bloom)
        const pr = 50 + Math.sin(it.age * 7) * 5;
        place(c, x, y, 0, 1, 1);
        c.beginPath(); c.arc(0, 0, pr, 0, TAU); c.lineWidth = 4; c.strokeStyle = GOLD; c.globalAlpha = 0.75; c.stroke();
        c.beginPath(); c.arc(0, 0, pr + 10, 0, TAU); c.lineWidth = 2; c.globalAlpha = 0.4; c.stroke();
        c.globalAlpha = 1;
      }
      place(c, x, y, rot, 1, 1);
      if (it.missed) c.globalAlpha = 0.55;
      c.drawImage(sprList[it.type], -sz / 2, -sz / 2, sz, sz);
      c.globalAlpha = 1;
    }

    // basket
    const bx = lerp(bk.px, bk.x, a), tilt = lerp(bk.ptilt, bk.tilt, a), sq = lerp(bk.psq, bk.sq, a);
    drawHat(c, bx, tilt, sq, tt);

    // combo pips on the ground under the hat
    drawPips(c, bx);

    // particles
    for (let i = 0; i < MAX_PARTS; i++) {
      const p = parts[i]; if (!p.on) continue;
      const x = lerp(p.px, p.x, a), y = lerp(p.py, p.y, a), k = p.life / p.max;
      if (p.kind === 0) {
        place(c, x, y, p.rot, 1, 1);
        starPath(c, 0, 0, p.size * (0.4 + k * 0.6), p.size * 0.42 * (0.4 + k * 0.6), 0);
        c.fillStyle = PART_COL[p.col]; c.fill(); c.lineWidth = 2; c.strokeStyle = NAVY; c.stroke();
      } else if (p.kind === 1) {
        place(c, x, y, 0, 1, 1);
        c.globalAlpha = k * 0.85;
        c.beginPath(); c.arc(0, 0, p.size * (1.4 - k * 0.5), 0, TAU); c.fillStyle = PAPER2; c.fill();
        c.lineWidth = 2; c.strokeStyle = TAN_D; c.stroke();
        c.globalAlpha = 1;
      } else if (p.kind === 2) {
        place(c, x, y, 0, 1, 1);
        c.globalAlpha = k;
        c.beginPath(); c.arc(0, 0, p.size * (1.2 - k * 0.8), 0, TAU); c.lineWidth = 6 * k + 1; c.strokeStyle = PART_COL[p.col]; c.stroke();
        c.globalAlpha = 1;
      } else {
        // twigs (tumbleweed) or spines (cactus)
        place(c, x, y, p.rot, 1, 1);
        c.beginPath(); c.moveTo(-p.size, 0); c.lineTo(p.size, 0);
        c.lineWidth = p.kind === 3 ? 3.5 : 3; c.strokeStyle = p.kind === 3 ? TAN_D : GREEN; c.globalAlpha = Math.min(1, k * 2); c.stroke();
        c.globalAlpha = 1;
      }
    }

    // floating score text
    if (fontsReady) {
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      for (let i = 0; i < MAX_FLOATS; i++) {
        const f = floats[i]; if (!f.on) continue;
        const k = f.life / f.max, y = lerp(f.py, f.y, a);
        const pop = k > 0.8 ? 1 + (k - 0.8) * 2.5 : 1;
        place(c, f.x, y, 0, pop, pop);
        c.globalAlpha = Math.min(1, k * 2.2);
        c.font = f.size === 60 ? FONT60 : f.size === 48 ? FONT48 : f.size === 42 ? FONT42 : FONT30;
        c.lineWidth = f.size * 0.2; c.strokeStyle = NAVY; c.strokeText(f.text, 0, 0);
        c.fillStyle = f.col; c.fillText(f.text, 0, 0);
        c.globalAlpha = 1;
      }
      // last five seconds: a big faint countdown in the sky
      if (started && !finished && t > DURATION - 5) {
        const n = Math.ceil(DURATION - t), fr = (DURATION - t) - (n - 1);
        const s = RM ? 1 : 1 + (fr - 0.6) * 0.5 * (fr > 0.6 ? 1 : 0);
        place(c, W / 2, H * 0.36, 0, s, s);
        c.globalAlpha = 0.35 + 0.4 * fr;
        c.font = FONT160; c.lineWidth = 18; c.strokeStyle = NAVY; c.strokeText(SECS[n - 1] || '', 0, 0);
        c.fillStyle = PAPER; c.fillText(SECS[n - 1] || '', 0, 0);
        c.globalAlpha = 1;
      }
      if (stamp.on) drawStamp(c);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }
  const FONT30 = '30px ' + DISPLAY, FONT42 = '42px ' + DISPLAY, FONT48 = '48px ' + DISPLAY, FONT60 = '60px ' + DISPLAY;
  const FONT64 = '64px ' + DISPLAY, FONT28 = '28px ' + DISPLAY, FONT160 = '160px ' + DISPLAY, FONT34 = '34px ' + DISPLAY;

  function drawStamp(c) {
    const k = 1 - stamp.life / stamp.max;            // 0 → 1
    const inT = Math.min(1, k / 0.16);
    const s = RM ? 1 : (inT < 1 ? 2.2 - 1.2 * inT : 1);
    const rot = RM ? -0.05 : -0.05 - (1 - inT) * 0.18;
    const fade = k > 0.82 ? 1 - (k - 0.82) / 0.18 : 1;
    const ss = stamp.big ? s : s * 0.8;
    place(c, W / 2, stamp.big ? H * 0.4 : H * 0.3, rot, ss, ss);
    c.globalAlpha = (RM ? Math.min(1, k * 8) : 1) * fade;
    c.font = FONT64;
    if (stamp.wFor !== stamp.text) { stamp.wFor = stamp.text; stamp.w = c.measureText(stamp.text).width; }
    const tw = stamp.w;
    const bw = tw + 60, bh = stamp.sub ? 128 : 92;
    // hard-shadow sticker panel
    c.fillStyle = NAVY; roundRect(c, -bw / 2 + 8, -54 + 8, bw, bh, 16); c.fill();
    c.fillStyle = PAPER; roundRect(c, -bw / 2, -54, bw, bh, 16); c.fill();
    c.lineWidth = 5; c.strokeStyle = NAVY; c.stroke();
    c.lineWidth = 12; c.strokeStyle = NAVY; c.strokeText(stamp.text, 0, -10);
    c.fillStyle = stamp.col; c.fillText(stamp.text, 0, -10);
    if (stamp.sub) { c.font = FONT28; c.fillStyle = NAVY; c.fillText(stamp.sub, 0, 44); }
    c.globalAlpha = 1;
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function drawPips(c, bx) {
    const n = mult === 3 ? 5 : combo % 5;
    const y = groundY + 34;
    for (let i = 0; i < 5; i++) {
      place(c, bx + (i - 2) * 22, y, 0, 1, 1);
      starPath(c, 0, 0, 9, 4, 0);
      c.fillStyle = i < n ? (mult === 3 ? RED : GOLD) : 'rgba(29,43,83,0.35)';
      c.fill(); c.lineWidth = 2; c.strokeStyle = NAVY; c.stroke();
    }
    if (mult > 1) {
      const p = multPop > 0 && !RM ? 1 + multPop * 0.8 : 1;
      place(c, bx + 80, y - 2, -0.12, p, p);
      c.font = FONT34; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.lineWidth = 7; c.strokeStyle = NAVY; c.strokeText(mult === 3 ? 'x3' : 'x2', 0, 0);
      c.fillStyle = mult === 3 ? RED : GOLD; c.fillText(mult === 3 ? 'x3' : 'x2', 0, 0);
      c.textAlign = 'center';
    }
  }

  function drawHat(c, bx, tilt, sq, tt) {
    const stunned = bk.stun > 0;
    // shadow on the ground
    place(c, bx, groundY + 4, 0, 1, 1);
    c.beginPath(); c.ellipse(0, 0, 70, 10, 0, 0, TAU); c.fillStyle = 'rgba(29,43,83,0.35)'; c.fill();
    // hat, anchored at the bottom of the crown so squash keeps it on the ground
    const sy = 1 - sq * 0.045, sx = 1 + sq * 0.035;
    const baseY = groundY - 6;
    const co = Math.cos(tilt), si = Math.sin(tilt);
    // transform: translate(bx, baseY) rotate(tilt) scale(sx, sy) translate(0, -(baseY - mouthY))
    const lift = baseY - mouthY;
    c.setTransform(K * co * sx, K * si * sx, -K * si * sy, K * co * sy, E + K * (bx + si * sy * lift), F + K * (baseY - co * sy * lift));
    c.lineJoin = 'round'; c.lineCap = 'round';
    const flick = stunned && ((tt * 14) | 0) % 2 === 0;
    // hard offset shadow of the whole hat
    hatShape(c, 6, 6); c.fillStyle = NAVY; c.fill();
    // crown (the bowl hanging below the brim, because the hat is upside down)
    c.beginPath();
    c.moveTo(-54, 0); c.bezierCurveTo(-56, 40, -48, 84, -26, 92); c.quadraticCurveTo(0, 82, 26, 92); c.bezierCurveTo(48, 84, 56, 40, 54, 0); c.closePath();
    c.fillStyle = flick ? PAPER2 : TAN; c.fill(); c.lineWidth = 4.5; c.strokeStyle = NAVY; c.stroke();
    // crown crease shading
    c.beginPath(); c.moveTo(-30, 30); c.quadraticCurveTo(-36, 64, -24, 88); c.lineWidth = 3; c.strokeStyle = TAN_D; c.stroke();
    c.beginPath(); c.moveTo(32, 30); c.quadraticCurveTo(38, 64, 26, 88); c.stroke();
    // red hat band with a gold star
    c.beginPath(); c.moveTo(-55, 12); c.lineTo(55, 12); c.lineTo(54, 30); c.lineTo(-54, 30); c.closePath();
    c.fillStyle = RED; c.fill(); c.lineWidth = 3.5; c.strokeStyle = NAVY; c.stroke();
    starPath(c, 0, 21, 13, 5.5, 0); c.fillStyle = GOLD; c.fill(); c.lineWidth = 2.5; c.stroke();
    // brim: wide, curling up at both ends
    c.beginPath();
    c.moveTo(-98, -28); c.quadraticCurveTo(-92, 6, -50, 10); c.lineTo(50, 10); c.quadraticCurveTo(92, 6, 98, -28);
    c.quadraticCurveTo(84, -8, 52, -6); c.lineTo(-52, -6); c.quadraticCurveTo(-84, -8, -98, -28); c.closePath();
    c.fillStyle = flick ? PAPER : TAN_L; c.fill(); c.lineWidth = 4.5; c.strokeStyle = NAVY; c.stroke();
    // the opening
    c.beginPath(); c.ellipse(0, 1, 50, 9, 0, 0, TAU); c.fillStyle = '#6b3d22'; c.fill(); c.lineWidth = 3.5; c.stroke();
    // dizzy stars while stunned
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const ang = tt * 7 + i * TAU / 3;
        c.setTransform(K, 0, 0, K, E + K * (bx + Math.cos(ang) * 58), F + K * (mouthY - 36 + Math.sin(ang) * 12));
        starPath(c, 0, 0, 10, 4.5, ang); c.fillStyle = GOLD; c.fill(); c.lineWidth = 2.5; c.strokeStyle = NAVY; c.stroke();
      }
    }
  }
  function hatShape(c, ox, oy) {
    c.beginPath();
    c.moveTo(-98 + ox, -28 + oy); c.quadraticCurveTo(-92 + ox, 6 + oy, -54 + ox, 10 + oy);
    c.bezierCurveTo(-56 + ox, 40 + oy, -48 + ox, 84 + oy, -26 + ox, 92 + oy); c.quadraticCurveTo(ox, 82 + oy, 26 + ox, 92 + oy);
    c.bezierCurveTo(48 + ox, 84 + oy, 56 + ox, 40 + oy, 54 + ox, 10 + oy); c.quadraticCurveTo(92 + ox, 6 + oy, 98 + ox, -28 + oy);
    c.quadraticCurveTo(84 + ox, -8 + oy, 52 + ox, -6 + oy); c.lineTo(-52 + ox, -6 + oy); c.quadraticCurveTo(-84 + ox, -8 + oy, -98 + ox, -28 + oy); c.closePath();
  }

  // ---- engine + lifecycle ----
  const game = createGame(canvas, { step, render, resize });
  const onKey = (e) => {
    const d = e.type === 'keydown';
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { keyL = d; e.preventDefault && d && e.preventDefault(); }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { keyR = d; e.preventDefault && d && e.preventDefault(); }
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  // Before start() (the host's 3-2-1 countdown) draw a still frame, and keep it right on resize.
  const preview = () => { if (started || destroyed) return; game.resize(); render(game.ctx, 0, game.view); };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(preview) : null;
  ro && ro.observe(canvas);
  preview();
  if (!fontsReady && document.fonts) document.fonts.ready.then(() => { fontsReady = true; preview(); });
  hud();

  return {
    start() { if (started || destroyed) return; started = true; ro && ro.disconnect(); game.start(); },
    pause() { game.pause(); keyL = keyR = false; },
    resume() { game.resume(); },
    destroy() {
      destroyed = true; ro && ro.disconnect(); game.stop();
      window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey);
    },
    // dev hooks for the harness autoplay
    _debug: { get bk() { return bk; }, get items() { return items; }, get mouthY() { return mouthY; }, get t() { return t; }, W },
  };
}
