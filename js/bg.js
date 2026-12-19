// bg.js — the USA background on #bg: a deep-blue-to-sky gradient with drifting twinkly stars and
// gently waving red/white flag stripes along the bottom. Owner: shell.
//   startBg(), bgPause(true|false) (mini-games pause it while their own canvas covers the screen)
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let cv, g, w = 1, h = 1, dpr = 1, raf = 0, paused = false, t0 = 0, lastDraw = 0;
let stars = [];

function resize() {
  dpr = Math.min(2, devicePixelRatio || 1);
  w = innerWidth; h = innerHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = Math.round(Math.min(90, (w * h) / 14000));
  stars = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random() * 0.75, r: 3 + Math.random() * 7, s: 0.004 + Math.random() * 0.01, p: Math.random() * 6.28, rot: Math.random() * 6.28 }));
  draw(performance.now());
}

function starPath(x, y, r, rot) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r;
    g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

function draw(now) {
  const t = (now - t0) / 1000;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1f3f9a'); sky.addColorStop(0.45, '#3d7bff'); sky.addColorStop(1, '#9fd2ff');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);

  // soft glow
  const glow = g.createRadialGradient(w * 0.5, h * 0.2, 0, w * 0.5, h * 0.2, Math.max(w, h) * 0.6);
  glow.addColorStop(0, 'rgba(255,255,255,.22)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow; g.fillRect(0, 0, w, h);

  // drifting stars
  const rm = RM();
  for (const s of stars) {
    const x = ((s.x + (rm ? 0 : t * s.s * 0.2)) % 1.05) * w - 10;
    const y = s.y * h + (rm ? 0 : Math.sin(t * 0.6 + s.p) * 6);
    const tw = rm ? 0.8 : 0.55 + 0.45 * Math.sin(t * 2 + s.p);
    g.globalAlpha = 0.35 + 0.5 * tw;
    g.fillStyle = '#fff';
    starPath(x, y, s.r * (0.85 + 0.15 * tw), s.rot + (rm ? 0 : t * 0.2));
    g.fill();
  }
  g.globalAlpha = 1;

  // waving stripes along the bottom
  const band = Math.max(70, h * 0.2), y0 = h - band, n = 7, sh = band / n;
  for (let i = 0; i < n; i++) {
    g.fillStyle = i % 2 ? '#ffffff' : '#ff4d5e';
    g.beginPath();
    const yy = y0 + i * sh;
    g.moveTo(0, h);
    for (let x = 0; x <= w + 20; x += 20) {
      const wave = Math.sin(x / 140 - (rm ? 0 : t * 1.4) + i * 0.15) * (8 + i * 1.2) * (0.6 + 0.4 * (x / w));
      g.lineTo(x, yy + wave);
    }
    g.lineTo(w, h); g.closePath(); g.fill();
  }
  // gentle shade so content on top stays readable
  const fade = g.createLinearGradient(0, y0 - 40, 0, h);
  fade.addColorStop(0, 'rgba(29,43,83,0)'); fade.addColorStop(1, 'rgba(29,43,83,.18)');
  g.fillStyle = fade; g.fillRect(0, y0 - 40, w, band + 40);
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  if (paused || document.hidden) return;
  if (now - lastDraw < 32) return;   // ~30fps is plenty for a background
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
