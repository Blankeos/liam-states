// G-pilot.js — dev autopilot for Alaska. In the app's console:  await import('/dev/G-pilot.js')
// Solves every level (dev/G-solve.mjs) and steers the comet along the solver's path through the real game.
// window.__alaskaPilotOff() turns it off. Pass ?pilotSlow to fly at a slower "kid" speed.
import { solve } from './G-solve.mjs';
import { LEVELS } from '../js/games/alaska.js';

const speed = location.search.includes('pilotSlow') ? 230 : 330;
const plans = LEVELS.map((_, i) => solve(i, { speed, margin: 8 }));
console.log('[G-pilot] plans', plans.map((p) => (p.ok ? p.time.toFixed(2) + 's' : 'FAIL')).join(' '));
globalThis.__alaskaPilot = (io) => {
  const p = plans[io.level];
  if (!p || !p.ok) return false;
  const f = io.t / p.dt, i = Math.min(p.path.length - 1, Math.floor(f)), j = Math.min(p.path.length - 1, i + 1), k = f - Math.floor(f);
  io.tx = p.path[i][0] + (p.path[j][0] - p.path[i][0]) * k;
  io.ty = p.path[i][1] + (p.path[j][1] - p.path[i][1]) * k;
  return true;
};
globalThis.__alaskaPilotOff = () => { delete globalThis.__alaskaPilot; };
export default plans;
