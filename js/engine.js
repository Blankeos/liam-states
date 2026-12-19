// engine.js — shared loop + canvas + input for the mini-games. Owner: shell.
//
// const g = createGame(canvas, {
//   step(dt),            // fixed-step simulation (dt = STEP seconds); keep prev/curr state for interpolation
//   render(ctx, alpha, view),   // draw; alpha in [0,1) = how far between the last two steps (lerp prev→curr)
//   resize(view),        // optional; view = { w, h, dpr } in CSS pixels
// });
// g.start(); g.pause(); g.resume(); g.stop(); g.paused; g.time (sim seconds since start, excluding pauses)
// g.timeScale = 1       // slow-mo multiplier (sim speed)
// g.input               // { down, x, y, dx, dy, tapped }  pointer in CSS px relative to the canvas;
//                       // tapped is true for exactly one step after a tap. dx/dy accumulate between steps.
// lerp(a, b, t), clamp(v, lo, hi), rand(lo, hi), easeOutBack(t) helpers exported too.
//
// Rules: simulation only in step(); render() must only interpolate + draw (never mutate sim state).
// The loop auto-pauses when the page is hidden. Pixel ratio is capped at 2 for iPad performance.

export const STEP = 1 / 120;
const MAX_FRAME = 0.1;

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const rand = (lo, hi) => lo + Math.random() * (hi - lo);
export const easeOutBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createGame(canvas, hooks) {
  const ctx = canvas.getContext('2d');
  const view = { w: 1, h: 1, dpr: 1 };
  const input = { down: false, x: 0, y: 0, dx: 0, dy: 0, tapped: false, _tap: false, _downAt: 0, _sx: 0, _sy: 0 };
  let raf = 0, last = 0, acc = 0, running = false, paused = false;
  const g = { ctx, view, input, timeScale: 1, time: 0, get paused() { return paused; }, get running() { return running; } };

  function resize() {
    const r = canvas.getBoundingClientRect();
    view.w = Math.max(1, r.width); view.h = Math.max(1, r.height);
    view.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    hooks.resize && hooks.resize(view);
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;

  function pos(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  const onDown = (e) => {
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    const [x, y] = pos(e);
    input.down = true; input.x = x; input.y = y; input._sx = x; input._sy = y; input._downAt = performance.now();
    e.preventDefault();
  };
  const onMove = (e) => {
    const [x, y] = pos(e);
    if (input.down) { input.dx += x - input.x; input.dy += y - input.y; }
    input.x = x; input.y = y;
  };
  const onUp = (e) => {
    if (!input.down) return;
    input.down = false;
    const [x, y] = pos(e);
    if (performance.now() - input._downAt < 300 && Math.hypot(x - input._sx, y - input._sy) < 14) input._tap = true;
  };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });

  function frame(now) {
    raf = requestAnimationFrame(frame);
    let dt = Math.min(MAX_FRAME, (now - last) / 1000);
    last = now;
    if (!paused) {
      acc += dt * g.timeScale;
      while (acc >= STEP) {
        input.tapped = input._tap; input._tap = false;
        hooks.step(STEP);
        g.time += STEP;
        input.dx = 0; input.dy = 0; input.tapped = false;
        acc -= STEP;
        if (!running) return;
      }
    }
    hooks.render(ctx, paused ? 0 : acc / STEP, view);
  }
  const onVis = () => { if (document.hidden && running && !paused) g.pause(); };
  document.addEventListener('visibilitychange', onVis);

  g.start = () => {
    if (running) return;
    running = true; paused = false; acc = 0; g.time = 0;
    resize(); ro && ro.observe(canvas);
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  g.pause = () => { if (running) { paused = true; input.down = false; } };
  g.resume = () => { if (running && paused) { paused = false; last = performance.now(); } };
  g.stop = () => {
    running = false;
    cancelAnimationFrame(raf);
    ro && ro.disconnect();
    canvas.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    document.removeEventListener('visibilitychange', onVis);
  };
  g.resize = resize;
  return g;
}

/** "12.34" style stopwatch text from ms (tabular; pair with font-variant-numeric: tabular-nums). */
export function fmtTime(ms) {
  ms = Math.max(0, ms);
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
  return (m ? m + ':' + String(s).padStart(2, '0') : String(s)) + '.' + String(cs).padStart(2, '0');
}
