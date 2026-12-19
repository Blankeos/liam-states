// games.js — the Games grid (route 'games', default export) and the mini-game host (route 'game', createHost). Owner: G.
//
// ============================================================================ GAME DEF INTERFACE (final)
// A mini-game lives in js/games/<id>.js and default-exports a game def:
//
//   export default {
//     id: 'texas', title: 'Lone Star Catch', state: 'TX', blurb: 'Catch the falling stars!',
//     scoring: 'time' | 'score',      // 'time' values are milliseconds (shown with fmtTime), 'score' values are numbers
//     lowerIsBetter: true | false,
//     music: 'texas',                 // sound.music() name, started at GO
//     howTo: [{ icon: 'hand-pointing', text: 'Drag to steer' }, ...],   // OPTIONAL: lines on the intro card
//     mount(canvas, ctx) -> { start(), pause(), resume(), destroy() }
//   }
//
//   mount() is called while the intro card (and later the 3-2-1 countdown) is showing, so the game can draw an idle
//   scene behind it; start() is called at GO. Restart / Play again = destroy() then a fresh mount() on a new canvas.
//   The canvas fills the screen under the host's top bar and is resized by CSS (engine.js's ResizeObserver handles it).
//
//   ctx = {
//     sound, fx, states, store,                      // the shared modules
//     engine,                                        // the whole engine.js module (createGame, lerp, clamp, rand, fmtTime, STEP…)
//     createGame, lerp, clamp, rand, easeOutBack, easeInOut, reducedMotion, fmtTime, STEP,   // same helpers, spread
//     def, best,                                     // this game def, and the saved best (or null)
//     onHud({ left, center, right }),               // top-bar texts. center = the big number (stopwatch or score),
//                                                    // left / right = small side chips (e.g. 'LEVEL 2/5', 'x3').
//                                                    // Keys you leave out keep their value; '' or null hides a chip.
//     onFinish({ value, text, won, details, reward }),
//                                                    // value: number (ms for 'time'); text: optional display override;
//                                                    // won: false = not saved as a best (default true);
//                                                    // details: OPTIONAL [{ label, value }] rows (e.g. level splits);
//                                                    // reward: OPTIONAL coins 10..50 (default: 20, 35 on a new record).
//   }
// ============================================================================
import * as engine from './engine.js';
import { fmtTime } from './engine.js';

export const GAME_LIST = [
  { id: 'alaska', state: 'AK', title: 'Escape the Small Stars', scoring: 'time', tag: 'Dodge the stars, fly to the North Star!' },
  { id: 'texas', state: 'TX', title: 'Lone Star Catch', scoring: 'score', tag: 'Catch falling stars in your hat!' },
  { id: 'california', state: 'CA', title: 'Bear Run', scoring: 'score', tag: 'Jump, run and grab the poppies!' },
];
const PRICE = 1000;
const RM = () => engine.reducedMotion();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtVal = (scoring, v) => (v == null ? '' : scoring === 'time' ? fmtTime(v) : String(Math.round(v)));

// ============================================================================ GRID
export default function create(api) {
  const { store, sound, fx, icon, states } = api;
  const el = document.createElement('section');
  el.className = 'screen';
  el.id = 'screen-games';
  el.innerHTML = `
    <h2 class="g-head ribbon">${icon('game-controller')} GAMES</h2>
    <div class="g-grid scroll"></div>`;
  const grid = el.querySelector('.g-grid');
  const cards = new Map();
  let busy = false;          // an unlock is animating
  let lastToast = 0;

  for (const g of GAME_LIST) {
    const st = states.stateByAbbr(g.state);
    const b = document.createElement('button');
    b.className = 'gcard';
    b.dataset.id = g.id;
    b.dataset.sfx = 'primary';
    b.style.setProperty('--sc', st ? st.color : 'var(--navy)');
    b.innerHTML = `
      <div class="gc-flag">
        <img src="${states.flagUrl(g.state)}" alt="" width="540" height="360" draggable="false">
        <div class="gc-scrim"></div>
        <div class="gc-lock badge-round">${icon('lock')}</div>
      </div>
      <div class="gc-text">
        <div class="gc-state">${esc(st ? st.name : g.state)}</div>
        <div class="gc-title">${esc(g.title)}</div>
        <div class="gc-tag">${esc(g.tag || '')}</div>
        <div class="gc-foot">
          <div class="gc-slot">
            <div class="gc-best"><span class="gc-medal badge-round">${icon('trophy')}</span><span class="gc-bv"><small>BEST</small><b class="num"></b></span></div>
            <div class="gc-price"><span class="gc-coin">${api.coinIcon()}</span><b class="num">${PRICE}</b></div>
          </div>
          <div class="gc-go">
            <span class="gc-play">${icon('play-fill')}</span>
            <span class="gc-pl">${icon('lock')}</span>
          </div>
        </div>
      </div>`;
    b.addEventListener('click', () => onCard(g, b));
    grid.appendChild(b);
    cards.set(g.id, b);
  }

  function paint() {
    const c = store.coins();
    for (const g of GAME_LIST) {
      const b = cards.get(g.id);
      if (b.classList.contains('unlocking')) continue;
      const open = store.isUnlocked(g.id);
      b.classList.toggle('locked', !open);
      b.classList.toggle('afford', !open && c >= PRICE);
      const best = store.best(g.id);
      b.querySelector('.gc-bv b').textContent = best == null ? '—' : fmtVal(g.scoring, best);
      b.classList.toggle('nobest', best == null);
      b.setAttribute('aria-label', `${g.title}${open ? '' : ', locked, 1000 coins'}`);
    }
  }
  store.on('coins', paint);
  store.on('best', paint);
  store.on('unlock', paint);

  async function onCard(g, b) {
    if (busy) return;
    if (store.isUnlocked(g.id)) {
      api.go('game', { id: g.id });
      return;
    }
    const st = states.stateByAbbr(g.state);
    const name = st ? st.name : g.state;
    if (store.coins() < PRICE) { cantAfford(b); return; }
    busy = true;
    const ok = await api.modal(`
      <img class="g-modal-flag" src="${states.flagUrl(g.state)}" alt="" width="180" height="120">
      <h3 class="display">Unlock ${esc(name)}?</h3>
      <p>Spend <b class="g-cost"><span class="g-coin-sm">${api.coinIcon()}</span>${PRICE}</b> coins to play <b>${esc(g.title)}</b>.</p>`,
    [{ label: 'Not now', value: false, cls: 'btn-paper' }, { label: `${icon('lock-open')} Unlock!`, value: true, cls: 'btn-red' }]);
    if (!ok) { busy = false; return; }
    if (!store.spend(PRICE)) { busy = false; cantAfford(b); return; }
    b.classList.add('unlocking');
    store.unlock(g.id);
    await unlockAnim(b, g);
    b.classList.remove('unlocking');
    busy = false;
    paint();
  }

  function cantAfford(b) {
    sound.sfx('locked');
    const lock = b.querySelector('.gc-lock');
    lock.classList.remove('wiggle'); void lock.offsetWidth; lock.classList.add('wiggle');
    if (!RM()) fx.shake(b, 0.35);
    const now = performance.now();
    if (now - lastToast < 1500) return;
    lastToast = now;
    const c = store.coins(), pct = Math.min(100, Math.round((c / PRICE) * 100));
    fx.toast(`<div class="g-need"><div class="g-need-t">${icon('lock')} You need ${PRICE} coins: play the flag quiz to earn more!</div>
      <div class="g-need-bar"><div class="g-need-fill" style="width:${pct}%"></div><span class="num">${c} / ${PRICE}</span></div></div>`, 3000);
  }

  function unlockAnim(b, g) {
    const lock = b.querySelector('.gc-lock');
    const r = b.getBoundingClientRect();
    const at = { x: r.left + r.width / 2, y: r.top + r.height * 0.35 };
    return new Promise((done) => {
      if (RM()) {
        sound.sfx('unlock');
        b.classList.remove('unlocking', 'locked');
        fx.toast(`${icon('lock-open')} ${esc(g.title)} unlocked!`);
        return setTimeout(done, 300);
      }
      lock.classList.add('shaking');
      setTimeout(() => {
        sound.sfx('unlock');
        lock.innerHTML = icon('lock-open');
        lock.classList.remove('shaking');
        lock.classList.add('burst');
        b.classList.add('glow');
        b.classList.remove('locked');
        fx.confetti(90, at);
        fx.bigText('UNLOCKED!', { color: 'var(--gold)', sub: g.title, ms: 1500 });
      }, 650);
      setTimeout(() => {
        lock.classList.remove('burst');
        lock.innerHTML = icon('lock');
        done();
      }, 1500);
      setTimeout(() => b.classList.remove('glow'), 2600);
    });
  }

  return {
    el,
    enter() {
      sound.music('menu');
      api.bgPause(false);
      busy = false;
      paint();
    },
    leave() {},
  };
}

// ============================================================================ HOST
export function createHost(api) {
  const { store, sound, fx, icon, states } = api;
  const el = document.createElement('section');
  el.className = 'screen full';
  el.id = 'screen-game';
  el.innerHTML = `
    <div class="gh-stage"></div>
    <div class="gh-bar">
      <div class="gh-ctl">
        <button class="btn-icon red gh-exit" data-sfx="back" aria-label="Exit">${icon('x')}</button>
        <button class="btn-icon gh-pause" data-sfx="secondary" aria-label="Pause">${icon('pause')}</button>
      </div>
      <div class="gh-meter">
        <div class="gh-chip gh-left num"></div>
        <div class="gh-time"><span class="gh-cap"></span><b class="gh-val num">0.00</b></div>
        <div class="gh-chip gh-right num"></div>
      </div>
    </div>
    <div class="gh-ov gh-intro"><div class="panel gh-card"></div></div>
    <div class="gh-ov gh-count" aria-live="polite"><div class="gh-n"></div></div>
    <div class="gh-ov gh-paused"><div class="panel gh-card gh-pcard">
      <h3 class="gh-ribbon ribbon navy">PAUSED</h3>
      <div class="gh-btns">
        <button class="btn btn-red btn-lg" data-act="resume" data-sfx="primary">${icon('play-fill')} RESUME</button>
        <button class="btn btn-gold btn-md" data-act="restart">${icon('arrows-clockwise')} RESTART</button>
        <button class="btn btn-paper btn-md" data-act="exit" data-sfx="back">${icon('x')} EXIT</button>
      </div>
    </div></div>
    <div class="gh-ov gh-results"><div class="panel gh-card gh-rcard"></div></div>`;
  const $ = (s) => el.querySelector(s);
  const stage = $('.gh-stage'), bar = $('.gh-bar');
  const ov = { intro: $('.gh-intro'), count: $('.gh-count'), paused: $('.gh-paused'), results: $('.gh-results') };
  const hudEl = { left: $('.gh-left'), center: $('.gh-val'), right: $('.gh-right'), cap: $('.gh-cap') };
  const countN = $('.gh-n');

  let def = null, inst = null, canvas = null;
  let phase = 'idle';      // idle | loading | intro | count | play | paused | results
  let token = 0;           // bumps on every enter/leave/restart, cancels stale async work
  let countTimers = [];

  function showOv(name) {
    for (const k in ov) ov[k].classList.toggle('on', k === name);
    bar.classList.toggle('done', name === 'results');
  }
  function setHud({ left, center, right } = {}) {
    if (left !== undefined) setChip(hudEl.left, left);
    if (right !== undefined) setChip(hudEl.right, right);
    if (center !== undefined && center !== null) {
      const t = String(center);
      if (hudEl.center.textContent !== t) hudEl.center.textContent = t;
    }
  }
  function setChip(n, v) {
    const t = v == null ? '' : String(v);
    if (n.textContent !== t) n.textContent = t;
    n.classList.toggle('on', t !== '');
  }
  const zero = () => (def && def.scoring === 'time' ? fmtTime(0) : '0');

  function mountGame() {
    if (inst) { try { inst.destroy(); } catch (e) { console.error(e); } inst = null; }
    if (canvas) canvas.remove();
    canvas = document.createElement('canvas');
    canvas.className = 'gh-canvas';
    stage.appendChild(canvas);
    setHud({ left: '', right: '', center: zero() });
    const my = token;
    const ctx = {
      sound, fx, states, store, engine, ...engine, def, best: store.best(def.id),
      onHud: (h) => { if (my === token && h) setHud(h); },
      onFinish: (r) => { if (my === token) finish(r || {}); },
    };
    try { inst = def.mount(canvas, ctx); } catch (e) { console.error('game mount failed', e); inst = null; }
  }

  function introHtml() {
    const st = states.stateByAbbr(def.state);
    const best = store.best(def.id);
    const how = Array.isArray(def.howTo) && def.howTo.length
      ? `<ul class="gh-how">${def.howTo.map((h) => `<li><span class="gh-hi">${icon(h.icon || 'star')}</span><span>${esc(h.text)}</span></li>`).join('')}</ul>` : '';
    return `
      <div class="gh-i-a">
        <img class="gh-flag" src="${states.flagUrl(def.state)}" alt="" width="540" height="360">
        <div class="gh-state">${esc(st ? st.name : def.state)}</div>
        <h2 class="gh-title">${esc(def.title)}</h2>
        <p class="gh-blurb">${esc(def.blurb || '')}</p>
      </div>
      <div class="gh-i-b">
        ${how}
        <div class="gh-bestline"><span class="gc-medal badge-round">${icon('trophy')}</span>
          <span>${best == null ? 'No record yet. Set one!' : `Best: <b class="num">${fmtVal(def.scoring, best)}</b>`}</span></div>
        <button class="btn btn-red btn-xl gh-start" data-sfx="primary">${icon('play-fill')} START</button>
      </div>`;
  }

  function startCountdown() {
    const my = token;
    phase = 'count';
    showOv('count');
    bar.classList.remove('playing');
    const steps = [3, 2, 1, 0];
    countTimers.forEach(clearTimeout); countTimers = [];
    steps.forEach((n, i) => {
      countTimers.push(setTimeout(() => {
        if (my !== token) return;
        countN.textContent = n ? String(n) : 'GO!';
        countN.className = 'gh-n' + (n ? '' : ' go');
        void countN.offsetWidth;
        countN.classList.add('pop');
        if (n) sound.sfx('countdown', { n }); else sound.sfx('go');
        if (!n) {
          sound.music(def.music || null);
          phase = 'play';
          bar.classList.add('playing');
          try { inst && inst.start(); } catch (e) { console.error(e); }
        }
      }, i * 750));
    });
    countTimers.push(setTimeout(() => { if (my === token && phase === 'play') showOv(null); }, 3 * 750 + 650));
  }

  function pause() {
    if (phase !== 'play') return;
    phase = 'paused';
    try { inst && inst.pause(); } catch (e) { console.error(e); }
    musicPaused(true);
    showOv('paused');
  }
  function resume() {
    if (phase !== 'paused') return;
    phase = 'play';
    showOv(null);
    musicPaused(false);
    try { inst && inst.resume(); } catch (e) { console.error(e); }
  }
  let mPaused = false;
  function musicPaused(on) {
    if (on === mPaused) return;
    mPaused = on;
    const fn = on ? sound.pauseMusic : sound.resumeMusic;
    if (typeof fn === 'function') fn();
  }
  function restart() {
    musicPaused(false);
    token++;
    countTimers.forEach(clearTimeout);
    api.hud({ back: false, coins: false });
    mountGame();
    startCountdown();
  }
  function exit() { api.back(); }

  function finish({ value = 0, text, won = true, details, reward } = {}) {
    if (phase === 'results') return;
    phase = 'results';
    bar.classList.remove('playing');
    const record = won !== false && store.submitBest(def.id, value, !!def.lowerIsBetter);
    const best = store.best(def.id);
    const coins = Math.max(10, Math.min(50, Math.round(reward ?? (record ? 35 : 20))));
    const shown = text ?? fmtVal(def.scoring, value);
    const rows = Array.isArray(details) && details.length
      ? `<div class="gh-splits">${details.map((d) => `<div class="gh-split"><small>${esc(d.label)}</small><b class="num">${esc(d.value)}</b></div>`).join('')}</div>` : '';
    const card = ov.results.querySelector('.gh-card');
    card.innerHTML = `
      <div class="gh-r-a">
        <h3 class="gh-ribbon ribbon">${won === false ? 'NICE TRY!' : 'FINISHED!'}</h3>
        <div class="gh-r-label">${def.scoring === 'time' ? 'YOUR TIME' : 'YOUR SCORE'}</div>
        <div class="gh-r-val num">${esc(shown)}</div>
        <div class="gh-r-rec ${record ? 'on' : ''}">${icon('crown')} NEW RECORD!</div>
        <div class="gh-r-best"><span class="gc-medal badge-round">${icon('trophy')}</span>Best: <b class="num">${fmtVal(def.scoring, best)}</b></div>
      </div>
      <div class="gh-r-b">
        ${rows}
        <div class="gh-reward"><span class="gh-rc">${api.coinIcon()}</span><b class="num">+${coins}</b></div>
        <div class="gh-btns">
          <button class="btn btn-red btn-lg" data-act="again" data-sfx="primary">${icon('arrows-clockwise')} PLAY AGAIN</button>
          <button class="btn btn-paper btn-md" data-act="games" data-sfx="back">${icon('game-controller')} GAMES</button>
        </div>
      </div>`;
    showOv('results');
    api.hud({ back: false, coins: true });
    const my = token;
    if (record) {
      setTimeout(() => {
        if (my !== token) return;
        sound.sfx('record');
        fx.confetti(140);
        fx.bigText('NEW RECORD!', { color: 'var(--gold)', sub: shown, ms: 1600 });
      }, 350);
    } else {
      setTimeout(() => { if (my === token) sound.sfx('fanfare'); }, 250);
    }
    setTimeout(() => {
      if (my !== token) return;
      const chip = card.querySelector('.gh-reward');
      chip.classList.add('pop');
      fx.coinBurst(chip, Math.min(10, Math.max(5, Math.round(coins / 5))), coins);
    }, record ? 1500 : 700);
  }

  // ---- events
  $('.gh-exit').addEventListener('click', () => { if (phase === 'play') pause(); else exit(); });
  $('.gh-pause').addEventListener('click', () => { if (phase === 'play') pause(); else if (phase === 'paused') resume(); });
  ov.intro.addEventListener('click', (e) => { if (e.target.closest('.gh-start') && phase === 'intro') startCountdown(); });
  ov.paused.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'resume') resume();
    else if (a.dataset.act === 'restart') restart();
    else exit();
  });
  ov.results.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'again') restart(); else exit();
  });
  const onVis = () => { if (document.hidden) pause(); };
  const onKey = (e) => { if (e.key === 'Escape' || e.key === 'p') { if (phase === 'play') pause(); else if (phase === 'paused') resume(); } };

  return {
    el,
    async enter(params = {}) {
      const my = ++token;
      phase = 'loading';
      api.hud({ back: false, coins: false });
      api.bgPause(true);
      showOv(null);
      bar.classList.remove('playing', 'done');
      document.addEventListener('visibilitychange', onVis);
      addEventListener('keydown', onKey);
      const id = String(params.id || 'alaska').replace(/[^a-z0-9-]/gi, '');
      let mod;
      try { mod = await import(`./games/${id}.js`); } catch (e) {
        console.error('game failed to load', id, e);
        if (my !== token) return;
        fx.toast('Oops, that game is still being built!');
        api.back();
        return;
      }
      if (my !== token) return;
      def = mod.default;
      hudEl.cap.textContent = def.title;
      el.dataset.game = def.id;
      ov.intro.querySelector('.gh-card').innerHTML = introHtml();
      mountGame();
      phase = 'intro';
      showOv('intro');
    },
    leave() {
      musicPaused(false);
      token++;
      phase = 'idle';
      countTimers.forEach(clearTimeout); countTimers = [];
      document.removeEventListener('visibilitychange', onVis);
      removeEventListener('keydown', onKey);
      if (inst) { try { inst.destroy(); } catch (e) { console.error(e); } inst = null; }
      // keep the canvas until the leave transition ends, then drop it
      const c = canvas; canvas = null;
      setTimeout(() => { if (c && c !== canvas) c.remove(); }, 500);
      api.bgPause(false);
      sound.music('menu');
    },
  };
}
