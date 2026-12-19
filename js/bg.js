// bg.js — the retro "national park poster" background on #bg: cream paper, slowly turning sunburst rays,
// a gold sun, navy star motifs, layered mountain silhouettes with a halftone band, and paper grain.
// Owner: shell.   startBg(), bgPause(true|false) (mini-games pause it while their canvas covers the screen)
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = { paper: '#f6efe0', ray: '#eee2c6', sun: '#f2b632', navy: '#1d2b53', sky: '#8fb8d8', skyD: '#6f9cc4', teal: '#3f8f8a', red: '#d63a3a' };
let cv, g, w = 1, h = 1, dpr = 1, raf = 0, paused = false, t0 = 0, lastDraw = 0;
let stars = [], grain = null, ridge = null;

function makeGrain() {
  const c = document.createElement('canvas'); c.width = c.height = 220;
  const x = c.getContext('2d'); const d = x.createImageData(220, 220);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.random();
    d.data[i] = 29; d.data[i + 1] = 43; d.data[i + 2] = 83; d.data[i + 3] = v < 0.5 ? 0 : (v - 0.5) * 46;
  }
  x.putImageData(d, 0, 0);
  return g.createPattern(c, 'repeat');
}

function starPath(ctx, x, y, r, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2, rr = i % 2 ? r * 0.42 : r;
    ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

// static foreground (mountains, halftone, grain) is pre-rendered once per resize
function renderRidge() {
  const c = document.createElement('canvas'); c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const base = h * 0.86;
  const peaks = (y0, amp, seed, step) => {
    const pts = [];
    for (let px = -40, i = 0; px <= w + 40; px += step, i++) {
      const n = Math.sin(i * 1.7 + seed) * 0.5 + Math.sin(i * 0.63 + seed * 2) * 0.5;
      pts.push([px, y0 - (i % 2 ? amp * (0.55 + 0.45 * n) : amp * 0.15 * (1 + n))]);
    }
    return pts;
  };
  const layer = (pts, fill, outline) => {
    x.beginPath(); x.moveTo(-40, h + 10);
    for (const [px, py] of pts) x.lineTo(px, py);
    x.lineTo(w + 40, h + 10); x.closePath();
    x.fillStyle = fill; x.fill();
    if (outline) { x.lineWidth = 3; x.strokeStyle = C.navy; x.lineJoin = 'round'; x.stroke(); }
  };
  const step = Math.max(70, w / 9);
  layer(peaks(base - h * 0.01, h * 0.11, 1.3, step), C.sky, true);
  // snow caps on the far range
  layer(peaks(base + h * 0.05, h * 0.07, 4.1, step * 0.8), C.skyD, true);
  layer(peaks(base + h * 0.1, h * 0.04, 2.2, step * 1.3), C.teal, true);
  // foreground navy band with a halftone fade
  x.fillStyle = C.navy; x.fillRect(0, base + h * 0.12, w, h);
  x.fillStyle = 'rgba(246,239,224,.16)';
  for (let yy = base + h * 0.12 + 8; yy < h; yy += 9) {
    const r = Math.max(0.3, 2.2 - ((yy - base - h * 0.14) / (h * 0.06)) * 1.6);
    for (let xx = ((yy / 9) % 2) * 4.5; xx < w; xx += 9) { x.beginPath(); x.arc(xx, yy, r, 0, 6.283); x.fill(); }
  }
  // red + paper stripe along the top of the band (flag hint)
  x.fillStyle = C.red; x.fillRect(0, base + h * 0.12, w, 6);
  x.fillStyle = C.paper; x.fillRect(0, base + h * 0.12 + 6, w, 4);
  x.fillStyle = C.red; x.fillRect(0, base + h * 0.12 + 10, w, 6);
  return c;
}

function resize() {
  dpr = Math.min(2, devicePixelRatio || 1);
  w = innerWidth; h = innerHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  grain = makeGrain();
  ridge = renderRidge();
  const n = Math.round(Math.min(26, (w * h) / 50000));
  stars = Array.from({ length: n }, (_, i) => ({ x: Math.random(), y: 0.05 + Math.random() * 0.55, r: 5 + Math.random() * 9, p: Math.random() * 6.28, rot: Math.random() * 0.6 - 0.3, red: i % 4 === 0 }));
  draw(performance.now());
}

function draw(now) {
  const t = (now - t0) / 1000, rm = RM();
  g.fillStyle = C.paper; g.fillRect(0, 0, w, h);

  // sunburst rays
  const cx = w / 2, cy = h * 0.42, R = Math.hypot(w, h);
  const rays = 28, rot = rm ? 0 : t * 0.025;
  g.fillStyle = C.ray;
  for (let i = 0; i < rays; i += 2) {
    const a0 = rot + (i / rays) * Math.PI * 2, a1 = rot + ((i + 1) / rays) * Math.PI * 2;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R); g.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R); g.closePath(); g.fill();
  }
  // soft sun
  const sr = Math.min(w, h) * 0.2;
  g.fillStyle = 'rgba(242,182,50,.28)'; g.beginPath(); g.arc(cx, cy, sr * 1.35, 0, 6.283); g.fill();
  g.fillStyle = 'rgba(242,182,50,.35)'; g.beginPath(); g.arc(cx, cy, sr, 0, 6.283); g.fill();

  // star motifs (flat navy / red, little wiggle)
  for (const s of stars) {
    const wob = rm ? 0 : Math.sin(t * 1.3 + s.p) * 0.12;
    g.fillStyle = s.red ? C.red : C.navy;
    g.globalAlpha = 0.85;
    starPath(g, s.x * w, s.y * h + (rm ? 0 : Math.sin(t * 0.8 + s.p) * 3), s.r, s.rot + wob);
    g.fill();
  }
  g.globalAlpha = 1;

  if (ridge) g.drawImage(ridge, 0, 0, w, h);
  if (grain) { g.fillStyle = grain; g.fillRect(0, 0, w, h); }
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  if (paused || document.hidden) return;
  if (now - lastDraw < 40) return;   // ~25fps is plenty for a slow background
  lastDraw = now;
  draw(now);
}

export function startBg() {
  cv = document.getElementById('bg'); g = cv.getContext('2d');
  t0 = performance.now();
  addEventListener('resize', resize);
  resize();
  raf = requestAnimationFrame(loop);
}
export function bgPause(p) { paused = !!p; if (!p) lastDraw = 0; }
