// fx.js — juice on the DOM overlay (#fx). Owner: shell. All respect prefers-reduced-motion.
//   coinBurst(fromEl|{x,y}, n = 10, value = 100)  coins fly from a point to the HUD coin counter,
//                                   then store.addCoins(value) happens when they land (returns Promise)
//   confetti(n = 120, { x, y } = center-top)
//   shake(el = #app, strength = 1)
//   flash(color = '#fff', ms = 200)
//   bigText(text, { color, sub, ms }) slam-in outlined callout ("CORRECT!", "NEW RECORD!")
//   toast(html, ms = 1800)
//   floatText(text, {x, y}, color)  small "+100" style text that floats up and fades
import * as store from './store.js';
import { sfx } from './sound.js';

const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const layer = () => document.getElementById('fx');
const COLORS = ['#ff4d5e', '#3d8bff', '#ffd23f', '#ffffff', '#7ce35b', '#ff8fc2'];

function pointOf(src) {
  if (!src) return { x: innerWidth / 2, y: innerHeight / 2 };
  if (src.getBoundingClientRect) { const r = src.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  return src;
}

export function coinBurst(from, n = 10, value = 100) {
  const L = layer(); const a = pointOf(from);
  const target = document.querySelector('#hud-coins .coin-ic') || document.getElementById('hud-coins');
  const b = pointOf(target);
  if (RM() || !L) { store.addCoins(value); sfx('coin'); return Promise.resolve(); }
  const per = Math.floor(value / n), rem = value - per * n;
  let landed = 0;
  return new Promise((done) => {
    for (let i = 0; i < n; i++) {
      const c = document.createElement('div');
      c.className = 'fx-coin';
      L.appendChild(c);
      const sx = a.x + (Math.random() - 0.5) * 40, sy = a.y + (Math.random() - 0.5) * 30;
      const mx = sx + (Math.random() - 0.5) * 220, my = sy - 80 - Math.random() * 120;
      const delay = i * 45;
      const anim = c.animate([
        { transform: `translate(${sx}px, ${sy}px) scale(.4)`, opacity: 0 },
        { transform: `translate(${mx}px, ${my}px) scale(1.15)`, opacity: 1, offset: 0.35 },
        { transform: `translate(${b.x}px, ${b.y}px) scale(.6)`, opacity: 1 },
      ], { duration: 750 + Math.random() * 150, delay, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'both' });
      anim.onfinish = () => {
        c.remove();
        store.addCoins(per + (i === n - 1 ? rem : 0));
        sfx('coin', { i });
        bump(target);
        if (++landed === n) done();
      };
    }
  });
}
function bump(el) { if (!el || RM()) return; el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 180, easing: 'ease-out' }); }

export function confetti(n = 120, at) {
  const L = layer(); if (!L || RM()) return;
  const p = at || { x: innerWidth / 2, y: innerHeight * 0.25 };
  for (let i = 0; i < n; i++) {
    const d = document.createElement('div');
    d.className = 'fx-conf';
    d.style.background = COLORS[i % COLORS.length];
    if (i % 5 === 0) d.classList.add('star');
    L.appendChild(d);
    const ang = Math.random() * Math.PI * 2, sp = 200 + Math.random() * 420;
    const dx = Math.cos(ang) * sp, dy = Math.sin(ang) * sp - 260;
    const rot = (Math.random() - 0.5) * 1080;
    const anim = d.animate([
      { transform: `translate(${p.x}px, ${p.y}px) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${p.x + dx}px, ${p.y + dy}px) rotate(${rot / 2}deg)`, opacity: 1, offset: 0.4 },
      { transform: `translate(${p.x + dx * 1.2}px, ${p.y + dy + innerHeight * 0.9}px) rotate(${rot}deg)`, opacity: 0 },
    ], { duration: 1800 + Math.random() * 1200, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' });
    anim.onfinish = () => d.remove();
  }
}

export function shake(el = document.getElementById('app'), s = 1) {
  if (!el) return;
  const k = RM() ? 0.25 : 1;
  const a = 10 * s * k;
  el.animate([
    { transform: 'translate(0,0)' }, { transform: `translate(${-a}px, ${a * 0.3}px)` }, { transform: `translate(${a * 0.8}px, ${-a * 0.2}px)` },
    { transform: `translate(${-a * 0.5}px, 0)` }, { transform: `translate(${a * 0.3}px, 0)` }, { transform: 'translate(0,0)' },
  ], { duration: 360, easing: 'ease-out' });
}

export function flash(color = '#fff', ms = 200) {
  const L = layer(); if (!L) return;
  const f = document.createElement('div');
  f.className = 'fx-flash'; f.style.background = color;
  L.appendChild(f);
  f.animate([{ opacity: RM() ? 0.25 : 0.7 }, { opacity: 0 }], { duration: ms, easing: 'ease-out' }).onfinish = () => f.remove();
}

export function bigText(text, { color = '#ffd23f', sub = '', ms = 1300 } = {}) {
  const L = layer(); if (!L) return Promise.resolve();
  const w = document.createElement('div');
  w.className = 'fx-big';
  w.innerHTML = `<div class="fx-big-t" style="--c:${color}">${text}</div>${sub ? `<div class="fx-big-s">${sub}</div>` : ''}`;
  L.appendChild(w);
  const rm = RM();
  const a = w.animate(rm
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
    : [
      { transform: 'scale(2.6) rotate(-8deg)', opacity: 0 },
      { transform: 'scale(.92) rotate(2deg)', opacity: 1, offset: 0.12 },
      { transform: 'scale(1.04) rotate(-1deg)', opacity: 1, offset: 0.22 },
      { transform: 'scale(1) rotate(0)', opacity: 1, offset: 0.8 },
      { transform: 'scale(1.3)', opacity: 0 },
    ], { duration: ms, easing: 'ease-out', fill: 'forwards' });
  return new Promise((r) => { a.onfinish = () => { w.remove(); r(); }; });
}

export function toast(html, ms = 1800) {
  const L = layer(); if (!L) return;
  const t = document.createElement('div');
  t.className = 'fx-toast'; t.innerHTML = html;
  L.appendChild(t);
  t.animate([
    { transform: 'translate(-50%, -30px)', opacity: 0 }, { transform: 'translate(-50%, 0)', opacity: 1, offset: 0.12 },
    { transform: 'translate(-50%, 0)', opacity: 1, offset: 0.85 }, { transform: 'translate(-50%, -20px)', opacity: 0 },
  ], { duration: ms, easing: 'ease-out', fill: 'forwards' }).onfinish = () => t.remove();
}

export function floatText(text, at, color = '#ffd23f') {
  const L = layer(); if (!L) return;
  const p = pointOf(at);
  const t = document.createElement('div');
  t.className = 'fx-float'; t.textContent = text; t.style.color = color;
  t.style.left = p.x + 'px'; t.style.top = p.y + 'px';
  L.appendChild(t);
  t.animate([{ transform: 'translate(-50%, -50%) scale(.6)', opacity: 0 }, { transform: 'translate(-50%, -120%) scale(1.1)', opacity: 1, offset: 0.25 }, { transform: 'translate(-50%, -260%) scale(1)', opacity: 0 }],
    { duration: 1000, easing: 'ease-out', fill: 'forwards' }).onfinish = () => t.remove();
}
