// main.js — boot, router, HUD, start screen. Owner: shell.
//
// SCREEN MODULE CONTRACT (quiz.js, games.js, creator.js):
//   export default function create(api) -> { el: HTMLElement (a <section class="screen">), enter(params, dir), leave(dir) }
//   - el is appended to #app once; the router adds/removes .active and the transition classes.
//   - enter() is called each time it becomes active; leave() when it stops being active (stop loops, timers, music).
//   - api: { go(id, params), back(), hud({ back: bool, coins: bool }), modal(html, buttons) -> Promise<value>,
//            store, sound, fx, icon, coinIcon(), states, bgPause(bool) }
//   Screen ids: 'start', 'quiz', 'games', 'game' (mini-game host, params { id }), 'creator'.
import * as store from './store.js';
import * as sound from './sound.js';
import * as fx from './fx.js';
import * as states from './states.js';
import { icon } from './icons.js';
import { startBg, bgPause } from './bg.js';
import uisfx from './uisfx.js';

const app = document.getElementById('app');
const screens = new Map();        // id -> { el, enter, leave }
const loaders = {
  quiz: () => import('./quiz.js'),
  games: () => import('./games.js'),
  game: () => import('./games.js').then((m) => ({ default: m.createHost })),
  creator: () => import('./creator.js'),
};
let current = null;
const history = [];

export function coinIcon() {
  return '<svg class="coin-svg" viewBox="0 0 40 40" aria-hidden="true"><circle cx="21.5" cy="21.5" r="16.5" fill="#1d2b53"/><circle cx="19" cy="19" r="16.5" fill="#f2b632" stroke="#1d2b53" stroke-width="3"/><circle cx="19" cy="19" r="11.5" fill="none" stroke="#1d2b53" stroke-width="1.6" stroke-dasharray="2.2 2.2"/><path d="M19 11.2l2.3 4.8 5.2.6-3.9 3.5 1.1 5.1-4.7-2.6-4.7 2.6 1.1-5.1-3.9-3.5 5.2-.6z" fill="#d63a3a" stroke="#1d2b53" stroke-width="1.5" stroke-linejoin="round"/></svg>';
}

// ---------------------------------------------------------------- HUD
const hudEl = {
  back: document.getElementById('hud-back'),
  coins: document.getElementById('hud-coins'),
  coinN: document.querySelector('#hud-coins .coin-n'),
  music: document.getElementById('hud-music'),
  sfx: document.getElementById('hud-sfx'),
};
hudEl.back.innerHTML = icon('arrow-left');
document.querySelector('#hud-coins .coin-ic').innerHTML = coinIcon();
let shownCoins = store.coins();
hudEl.coinN.textContent = shownCoins;
store.on('coins', ({ total }) => countTo(total));
let countRaf = 0;
function countTo(target) {
  cancelAnimationFrame(countRaf);
  const from = shownCoins, t0 = performance.now(), dur = Math.min(600, 80 + Math.abs(target - from) * 2);
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    shownCoins = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
    hudEl.coinN.textContent = shownCoins;
    if (k < 1) countRaf = requestAnimationFrame(tick);
  };
  countRaf = requestAnimationFrame(tick);
}
function paintToggles() {
  const s = store.settings();
  hudEl.music.innerHTML = icon(s.music ? 'music-notes' : 'music-off');
  hudEl.sfx.innerHTML = icon(s.sfx ? 'speaker-high' : 'sfx-off');
  hudEl.music.classList.toggle('off', !s.music); hudEl.music.setAttribute('aria-pressed', String(!!s.music));
  hudEl.sfx.classList.toggle('off', !s.sfx); hudEl.sfx.setAttribute('aria-pressed', String(!!s.sfx));
}
hudEl.music.addEventListener('click', () => { sound.setMusicOn(!store.settings().music); paintToggles(); });
hudEl.sfx.addEventListener('click', () => { sound.setSfxOn(!store.settings().sfx); paintToggles(); });
hudEl.back.addEventListener('click', () => back());
paintToggles();

function hud({ back: showBack = true, coins: showCoins = true } = {}) {
  hudEl.back.classList.toggle('hide', !showBack);
  hudEl.coins.classList.toggle('hide', !showCoins);
}

// ---------------------------------------------------------------- modal
function modal(html, buttons = [{ label: 'OK', value: true, cls: 'btn-lime' }]) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal panel">${html}<div class="row"></div></div>`;
    const row = back.querySelector('.row');
    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = `btn btn-md ${b.cls || 'btn-white'}`;
      el.innerHTML = b.label;
      el.addEventListener('click', () => { back.remove(); resolve(b.value); });
      row.appendChild(el);
    }
    document.body.appendChild(back);
  });
}

// ---------------------------------------------------------------- router
const api = { go, back, hud, modal, store, sound, fx, icon, coinIcon, states, bgPause };

async function getScreen(id) {
  if (screens.has(id)) return screens.get(id);
  let s;
  if (id === 'start') s = createStart();
  else {
    try {
      const m = await loaders[id]();
      s = m.default(api);
    } catch (e) {
      console.error('screen failed', id, e);
      fx.toast('Oops, that part is still being built!');
      return null;
    }
  }
  if (!s.el.parentNode) app.appendChild(s.el);
  screens.set(id, s);
  return s;
}

async function show(id, params = {}, dir = 'fwd') {
  const next = await getScreen(id);
  if (!next) return false;
  const prev = current;
  if (prev && prev.s === next) { try { next.enter(params, dir); } catch (e) { console.error(e); } return true; }
  if (prev) {
    try { prev.s.leave && prev.s.leave(dir); } catch (e) { console.error(e); }
    const el = prev.s.el;
    el.classList.add(dir === 'back' ? 'back-leaving' : 'leaving');
    el.classList.remove('active');
    setTimeout(() => el.classList.remove('leaving', 'back-leaving'), 500);
  }
  next.el.classList.remove('leaving', 'back-leaving');
  if (dir === 'back') next.el.classList.add('back-in');
  // force a frame so the transition runs from the start pose
  void next.el.offsetWidth;
  next.el.classList.add('active');
  setTimeout(() => next.el.classList.remove('back-in'), 520);
  hud({ back: id !== 'start', coins: true });
  current = { id, s: next, params };
  try { next.enter(params, dir); } catch (e) { console.error(e); }
  if (prev) uisfx.whoosh(dir === 'back');
  return true;
}

export async function go(id, params = {}) {
  if (current) history.push({ id: current.id, params: current.params });
  const ok = await show(id, params, 'fwd');
  if (!ok) history.pop();
}
export function back() {
  const prev = history.pop() || { id: 'start', params: {} };
  show(prev.id, prev.params, 'back');
}

// ---------------------------------------------------------------- start screen
function createStart() {
  const el = document.createElement('section');
  el.className = 'screen';
  el.id = 'screen-start';
  const word = (txt, colors, cls) => `<span class="${cls}">${[...txt].map((ch, i) => ch === ' ' ? '<span class="sp"></span>' : `<span class="ch" style="--i:${i};--c:${colors[i % colors.length]}">${ch}</span>`).join('')}</span>`;
  const PARADE = ['TX', 'CA', 'AK', 'NY', 'FL', 'CO', 'HI'];
  const TILT = [-6, 4, -3, 5, -4, 3, -5];
  el.innerHTML = `
    <div class="start-wrap">
      <h1 class="title" aria-label="US States Puzzles and Games">
        <span class="eyebrow">${icon('star')} ALL 50 STATES ${icon('star')}</span>
        ${word('US STATES', ['#d63a3a', '#f6efe0', '#8fb8d8', '#f2b632'], 'l1')}
        <span class="l2 ribbon">PUZZLES &amp; GAMES</span>
      </h1>
      <div class="flag-parade" aria-hidden="true">${PARADE.map((a, i) => `<img src="${states.flagUrl(a)}" alt="" style="--i:${i};--r:${TILT[i]}deg" width="112" height="75">`).join('')}</div>
      <div class="start-buttons">
        <button class="btn btn-red btn-xl" data-go="quiz" data-sfx="primary">${icon('play-fill')} PLAY</button>
        <div class="start-row">
          <button class="btn btn-navy btn-lg" data-go="games" data-sfx="primary">${icon('game-controller')} GAMES</button>
          <button class="btn btn-gold btn-lg" data-go="creator" data-sfx="primary">${icon('paint-bucket')} CREATE</button>
        </div>
      </div>
    </div>`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) go(b.dataset.go);
  });
  return {
    el,
    enter() { sound.music('menu'); bgPause(false); },
    leave() {},
  };
}

// ---------------------------------------------------------------- pressed state for every bevel button
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest && e.target.closest('.btn, .btn-icon');
  if (!b || b.disabled) return;
  b.classList.add('pressed');
  const up = () => { b.classList.remove('pressed'); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
}, { capture: true });

// first gesture unlocks iOS audio
const unlock = () => { sound.unlockAudio(); removeEventListener('pointerdown', unlock, true); };
addEventListener('pointerdown', unlock, true);

// ---------------------------------------------------------------- boot
startBg();
uisfx.install(document);
states.preloadFlags();
document.fonts && document.fonts.ready.then(() => document.body.classList.add('fonts-ready'));
show('start');
if ('serviceWorker' in navigator && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1' && !location.search.includes('nosw')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.__app = { go, back, api };
