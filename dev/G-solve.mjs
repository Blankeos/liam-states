// G-solve.mjs — proves every Alaska level is completable at "kid speed" without touching a star, and prints par times.
// Time-expanded BFS on a grid: each layer is DT seconds; the comet may move up to SPEED*DT units per layer.
// A cell is unsafe at a layer if any hazard comes within HIT + MARGIN of it at several sub-times in that layer.
//   node dev/G-solve.mjs [speed=330] [margin=6]
// Also exports solve() so dev/G-pilot.html can replay the path in the real game.
import { LEVELS, buildLevel, evalHaz, W, HIT, EXIT_R } from '../js/games/alaska.js';

export function solve(i, { speed = 330, margin = 6, cell = 10, dt = 1 / 15, maxT = 60 } = {}) {
  const L = buildLevel(i);
  const cols = Math.floor(W / cell) + 1, rows = Math.floor(L.h / cell) + 1, N = cols * rows;
  const reach = Math.floor((speed * dt) / cell + 1e-9 + 0.0001);
  const offs = [];
  const rr = (speed * dt) / cell;
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (dx * dx + dy * dy <= rr * rr + 1e-9) offs.push([dx, dy]);
  const layers = Math.ceil(maxT / dt);
  const parent = []; // per layer Int8 index into offs (or -1)
  let cur = new Uint8Array(N), danger = new Uint8Array(N);
  const hx = new Float32Array(L.n), hy = new Float32Array(L.n);
  const R = HIT + margin, Rc = Math.ceil(R / cell);
  const sc = Math.round(L.start[0] / cell), sr = Math.round(L.start[1] / cell);
  cur[sr * cols + sc] = 1;
  const goal = (c, r) => Math.hypot(c * cell - L.exit[0], r * cell - L.exit[1]) < EXIT_R - 4;
  const SUB = 4;
  for (let k = 1; k <= layers; k++) {
    danger.fill(0);
    for (let s = 0; s <= SUB; s++) {
      const t = (k - 1) * dt + (s / SUB) * dt;
      evalHaz(L, t, hx, hy);
      for (let h = 0; h < L.n; h++) {
        if (hx[h] < -500) continue;
        const c0 = Math.round(hx[h] / cell), r0 = Math.round(hy[h] / cell);
        for (let r = r0 - Rc; r <= r0 + Rc; r++) {
          if (r < 0 || r >= rows) continue;
          for (let c = c0 - Rc; c <= c0 + Rc; c++) {
            if (c < 0 || c >= cols) continue;
            const dx = c * cell - hx[h], dy = r * cell - hy[h];
            if (dx * dx + dy * dy < R * R) danger[r * cols + c] = 1;
          }
        }
      }
    }
    const next = new Uint8Array(N), par = new Int8Array(N).fill(-1);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!cur[r * cols + c]) continue;
      for (let o = 0; o < offs.length; o++) {
        const nc = c + offs[o][0], nr = r + offs[o][1];
        if (nc < 1 || nc >= cols - 1 || nr < 3 || nr >= rows - 3) continue;
        const ni = nr * cols + nc;
        if (danger[ni] || next[ni]) continue;
        next[ni] = 1; par[ni] = o;
      }
    }
    parent.push(par);
    cur = next;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (cur[r * cols + c] && goal(c, r)) {
        // reconstruct
        const path = [];
        let cc = c, rr2 = r;
        for (let kk = k; kk >= 1; kk--) {
          path.push([cc * cell, rr2 * cell]);
          const o = parent[kk - 1][rr2 * cols + cc];
          cc -= offs[o][0]; rr2 -= offs[o][1];
        }
        path.push([cc * cell, rr2 * cell]);
        path.reverse();
        return { ok: true, time: k * dt, path, dt };
      }
    }
    let any = false; for (let q = 0; q < N; q++) if (cur[q]) { any = true; break; }
    if (!any) return { ok: false, time: k * dt, reason: 'trapped' };
  }
  return { ok: false, time: maxT, reason: 'timeout' };
}

/** Closest a hazard ever comes to each spawn point (start + checkpoints) over 60 s. */
export function spawnSafety(i) {
  const L = buildLevel(i);
  const pts = [L.start, ...L.cps];
  const hx = new Float32Array(L.n), hy = new Float32Array(L.n);
  const min = pts.map(() => Infinity);
  for (let t = 0; t < 60; t += 1 / 60) {
    evalHaz(L, t, hx, hy);
    for (let h = 0; h < L.n; h++) pts.forEach((p, j) => { const d = Math.hypot(hx[h] - p[0], hy[h] - p[1]); if (d < min[j]) min[j] = d; });
  }
  return min;
}

if (typeof process !== 'undefined' && import.meta.url === `file://${process.argv[1]}`) {
  const speed = +(process.argv[2] || 330), margin = +(process.argv[3] || 6);
  let sum = 0;
  for (let i = 0; i < LEVELS.length; i++) {
    const t0 = Date.now();
    const r = solve(i, { speed, margin });
    const safe = spawnSafety(i).map((d) => d.toFixed(0)).join(',');
    sum += r.time;
    console.log(`L${i + 1} ${LEVELS[i].name.padEnd(16)} ${r.ok ? 'OK ' : 'FAIL'} ${r.time.toFixed(2)}s ${r.reason || ''} spawnMin=[${safe}] (${Date.now() - t0}ms)`);
  }
  console.log(`total ${sum.toFixed(1)}s at speed ${speed}, margin ${margin}`);
}
