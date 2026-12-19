// quiz.js — Play: the flag quiz ("Find TEXAS!"). Owner: Q.
//
//   export default create(api) -> { el, enter, leave }   (route id 'quiz')
//
// One question = 1 target state + 9 different wrong states, shuffled into 10 flag cards.
// Targets come from a shuffled deck of all 50 (no repeats until the deck runs out, never twice in a row).
// Reward: +100 on the first try, +50 on the second, +25 after (fx.coinBurst adds the coins).
// Streak = questions in a row answered on the first try (a wrong tap resets it).
// Stats: quizAnswered (questions finished), quizCorrect (first-try correct), quizBestStreak.
// Setting `labels` = "Show names" easy mode. enter({ target: 'SC' }) asks that state first.
//
// Layout: JS picks the grid (5×2, or 2×5 with upright or sideways cards) and card width from the free space (ResizeObserver),
// and switches to a side column for the prompt and controls on short landscape screens (iPhone landscape).
// Card labels and the prompt shrink to fit inside fixed slots, so nothing moves when names appear.

const N = 10;
const AUTO_MS = 6500;           // auto-advance after a correct answer (NEXT skips it)
const HINT_AFTER = 3;           // wrong taps before the right card wiggles as a hint
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// card geometry for a given card width (px). Must match css/quiz.css.
const BORDER = 4, SHADOW = 5;
function dims(cw) {
  const pd = clamp(Math.round(cw * 0.045), 4, 10);
  const fs = clamp(Math.round(cw * 0.1 * 2) / 2, 11, 21);
  const flagH = (cw - 2 * BORDER - 2 * pd) * 2 / 3;
  const gapL = Math.round(pd * 0.6);
  const labH = Math.ceil(fs * 1.08 * 2);
  return { pd, fs, gapL, labH, h: 2 * BORDER + 2 * pd + flagH + gapL + labH };
}

/** Shrink el's font-size (from max) until its content fits its box. */
function fit(el, max, min = 9) {
  let fs = max;
  el.style.fontSize = fs + 'px';
  while (fs > min && (el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5)) {
    fs -= fs > 24 ? 1 : 0.5;
    el.style.fontSize = fs + 'px';
  }
  return fs;
}

export default function create(api) {
  const { store, sound, fx, icon, states } = api;
  const ic = (n) => icon(n);

  const el = document.createElement('section');
  el.className = 'screen';
  el.id = 'screen-quiz';
  el.innerHTML = `
    <div class="qz" data-mode="stack">
      <div class="qz-top">
        <h2 class="qz-prompt" aria-live="polite"><span class="qz-prompt-t"><span class="ribbon qz-rib"><span class="qz-find">Find</span><span class="qz-target"></span></span></span></h2>
      </div>
      <div class="qz-gridwrap"><div class="qz-grid" role="group" aria-label="Flags"><div class="qz-burst" aria-hidden="true"></div></div></div>
      <div class="qz-bar">
        <div class="qz-stats" role="group" aria-label="Streak">
          <span class="qz-stat qz-streak" title="Streak">${ic('fire')}<span class="qz-stat-l">STREAK</span><span class="num qz-n">0</span></span>
          <span class="qz-stat qz-best" title="Best streak">${ic('trophy')}<span class="qz-stat-l">BEST</span><span class="num qz-n">0</span></span>
        </div>
        <div class="qz-next-slot">
          <button class="btn btn-red btn-lg qz-next" type="button" data-sfx="primary" tabindex="-1"><span class="qz-next-fill" aria-hidden="true"></span><span class="qz-next-l">NEXT</span>${ic('arrow-right')}</button>
        </div>
        <button class="btn btn-md qz-names" type="button" data-sfx="toggle" aria-pressed="false" aria-label="Show names"><span class="qz-eye"></span><span class="qz-names-l">NAMES</span></button>
      </div>
    </div>`;

  const qz = el.querySelector('.qz');
  const wrap = el.querySelector('.qz-gridwrap');
  const grid = el.querySelector('.qz-grid');
  const top = el.querySelector('.qz-top');
  const prompt = el.querySelector('.qz-prompt');
  const promptT = el.querySelector('.qz-prompt-t');
  const targetEl = el.querySelector('.qz-target');
  const streakN = el.querySelector('.qz-streak .qz-n');
  const bestN = el.querySelector('.qz-best .qz-n');
  const nextBtn = el.querySelector('.qz-next');
  const nextSlot = el.querySelector('.qz-next-slot');
  const nextFill = el.querySelector('.qz-next-fill');
  const namesBtn = el.querySelector('.qz-names');
  const burst = el.querySelector('.qz-burst');

  // ---- the 10 cards (built once, refilled each question)
  const cards = [];
  for (let i = 0; i < N; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qz-card';
    b.dataset.sfx = 'none';
    b.style.setProperty('--i', i);
    b.innerHTML = `<span class="qz-flag"><img alt="" draggable="false" decoding="async"></span><span class="qz-name"><span class="qz-q" aria-hidden="true">???</span><span class="qz-name-t"></span></span><span class="qz-badge" aria-hidden="true"></span><span class="qz-sparks" aria-hidden="true"></span>`;
    grid.appendChild(b);
    cards.push({ el: b, img: b.querySelector('img'), name: b.querySelector('.qz-name'), nameT: b.querySelector('.qz-name-t'), badge: b.querySelector('.qz-badge'), sparks: b.querySelector('.qz-sparks'), state: null, wrong: false });
  }

  // ---- state
  let deck = [], last = null, target = null, tries = 0, answered = false, streak = 0;
  let labelFs = 14, timers = [], active = false, cardsIn = false;

  function nextTarget() {
    if (!deck.length) {
      deck = shuffle(states.STATES.map((s) => s.abbr));
      if (deck[deck.length - 1] === last) deck.unshift(deck.pop());   // popped from the end: avoid a repeat across decks
    }
    let a = deck.pop();
    if (a === last && deck.length) { const b = deck.pop(); deck.unshift(a); a = b; }   // never the same state twice in a row
    last = a;
    return states.stateByAbbr(a);
  }
  const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }

  // ---- layout
  // Only grids that divide 10 evenly: 5×2 (landscape) or 2×5 (portrait). In 2×5 the cards can also lie
  // sideways (flag left, name right) when that gives a bigger flag (iPad portrait). Score = flag width.
  let lastKey = '';
  function layout() {
    const vw = innerWidth, vh = innerHeight;
    const mode = (vw / vh > 1.5 && vh < 600) ? 'side' : 'stack';
    qz.dataset.mode = mode;
    qz.classList.toggle('narrow', mode === 'stack' && qz.clientWidth < 600);
    const bp = parseFloat(getComputedStyle(grid).paddingLeft) || 0;   // the board's padding
    const frame = 2 * bp + 2 * BORDER + 6;                              // + border + the board's offset shadow
    const W = wrap.clientWidth - frame, H = wrap.clientHeight - frame;
    if (W < 50 || H < 50) return;
    const key = `${mode}|${W}|${H}`;
    const g = clamp(Math.round(Math.min(W, H) * 0.022), 10, 18);
    let best = null;
    for (const c of [2, 5]) {
      const rows = N / c;
      // upright cards: flag on top, name below
      let cw = Math.min(300, Math.floor((W - (c - 1) * g - SHADOW) / c));
      while (cw > 40 && rows * dims(cw).h + (rows - 1) * g + SHADOW > H) cw--;
      const d = dims(cw);
      const up = { c, side: false, cw, ...d, flagW: cw - 2 * BORDER - 2 * d.pd };
      if (!best || up.flagW > best.flagW) best = up;
      // sideways cards: flag left, name right
      if (c === 2) {
        const maxW = Math.floor((W - g - SHADOW) / 2);
        let h = Math.min(220, Math.floor((H - (rows - 1) * g - SHADOW) / rows));
        for (; h > 40; h--) {
          const pd = clamp(Math.round(h * 0.06), 5, 10);
          const flagH = h - 2 * BORDER - 2 * pd, flagW = flagH * 1.5, gl = pd + 2;
          const minLab = Math.max(96, flagW * 0.55);
          if (2 * BORDER + 2 * pd + flagW + gl + minLab > maxW) continue;
          const lab = Math.min(flagW * 1.05, maxW - (2 * BORDER + 2 * pd + flagW + gl));
          const fs = clamp(Math.round(flagH * 0.16 * 2) / 2, 13, 26);
          const sd = { c, side: true, cw: Math.floor(2 * BORDER + 2 * pd + flagW + gl + lab), pd, fs, gapL: gl, labH: Math.floor(flagH), flagW };
          if (sd.flagW > best.flagW * 1.04) best = sd;
          break;
        }
      }
    }
    grid.classList.toggle('sideways', best.side);
    grid.style.setProperty('--cols', best.c);
    grid.style.setProperty('--cw', best.cw + 'px');
    grid.style.setProperty('--fw', best.flagW + 'px');
    grid.style.setProperty('--g', g + 'px');
    grid.style.setProperty('--pd', best.pd + 'px');
    grid.style.setProperty('--fs', best.fs + 'px');
    grid.style.setProperty('--gl', best.gapL + 'px');
    grid.style.setProperty('--lh', best.labH + 'px');
    grid.style.width = (best.c * best.cw + (best.c - 1) * g + 2 * bp + 2 * BORDER) + 'px';
    labelFs = best.fs;
    if (key !== lastKey) { lastKey = key; fitAll(); }
  }
  function fitAll() { cards.forEach(fitLabel); fitPrompt(); }
  function fitLabel(c) { fit(c.name, labelFs, 9); }
  function fitPrompt() {
    const max = parseFloat(getComputedStyle(top).fontSize) || 40;
    fit(prompt, max, 14);
  }
  const ro = new ResizeObserver(() => layout());
  ro.observe(el);
  ro.observe(wrap);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { lastKey = ''; layout(); });

  // ---- names toggle (easy mode)
  function paintNames() {
    const on = !!store.settings().labels;
    qz.classList.toggle('show-names', on);
    namesBtn.classList.toggle('btn-gold', on);
    namesBtn.classList.toggle('btn-paper', !on);
    namesBtn.setAttribute('aria-pressed', String(on));
    namesBtn.querySelector('.qz-eye').innerHTML = ic(on ? 'eye' : 'eye-slash');
  }
  namesBtn.addEventListener('click', () => { store.setSetting('labels', !store.settings().labels); });
  store.on('settings', ({ key }) => { if (key === 'labels') paintNames(); });
  paintNames();

  // ---- stats
  function paintStats(bump) {
    streakN.textContent = streak;
    bestN.textContent = store.stat('quizBestStreak');
    if (bump && !RM()) bump.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.45) rotate(-6deg)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  }

  // ---- questions
  function setCard(c, s) {
    c.state = s; c.wrong = false;
    c.el.className = 'qz-card';
    c.el.disabled = false;
    c.el.setAttribute('aria-label', 'Flag ' + (cards.indexOf(c) + 1));
    c.img.src = states.flagUrl(s.abbr);
    c.nameT.textContent = s.name;
    c.badge.innerHTML = '';
    c.sparks.innerHTML = '';
    c.el.getAnimations().forEach((a) => a.cancel());
  }

  function newQuestion(force) {
    clearTimers();
    answered = false; tries = 0;
    target = (force && states.stateByAbbr(force)) || nextTarget();
    last = target.abbr;
    const others = shuffle(states.STATES.filter((s) => s.abbr !== target.abbr)).slice(0, N - 1);
    const set = shuffle([target, ...others]);
    cards.forEach((c, i) => setCard(c, set[i]));
    qz.classList.remove('won');
    burst.classList.remove('on');
    targetEl.textContent = target.name.toUpperCase() + '!';
    promptT.setAttribute('aria-label', `Find ${target.name}!`);
    hideNext();
    layout();
    fitAll();
    slamPrompt();
    staggerIn();
  }

  function slamPrompt() {
    promptT.getAnimations().forEach((a) => a.cancel());
    if (RM()) { promptT.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 }); return; }
    promptT.animate([
      { transform: 'scale(2.3) rotate(-7deg)', opacity: 0 },
      { transform: 'scale(.92) rotate(1.5deg)', opacity: 1, offset: 0.55 },
      { transform: 'scale(1.05) rotate(-.5deg)', offset: 0.78 },
      { transform: 'none', opacity: 1 },
    ], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }

  function staggerIn() {
    cardsIn = true;
    const rm = RM();
    cards.forEach((c, i) => {
      const kf = rm
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
          { transform: `translateY(-18px) scale(1.25) rotate(${(i % 2 ? 1 : -1) * 6}deg)`, opacity: 0 },
          { transform: 'translateY(2px) scale(.96) rotate(0deg)', opacity: 1, offset: 0.7 },
          { transform: 'none', opacity: 1 },
        ];
      c.el.animate(kf, { duration: rm ? 200 : 380, delay: 120 + i * 40, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' });
    });
  }

  function goNext() {
    if (!answered) return;
    clearTimers();
    hideNext();
    const rm = RM();
    cards.forEach((c, i) => {
      c.el.disabled = true;
      c.el.animate(rm ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'scale(.7) rotate(4deg)', opacity: 0 }],
        { duration: 180, delay: i * 18, easing: 'ease-in', fill: 'forwards' });
    });
    later(newQuestion, 180 + N * 18 + 20);
  }

  function showNext() {
    nextSlot.classList.add('on');
    nextBtn.tabIndex = 0;
    nextFill.getAnimations().forEach((a) => a.cancel());
    nextFill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: AUTO_MS, easing: 'linear', fill: 'forwards' });
    if (!RM()) nextBtn.animate([{ transform: 'scale(.4) rotate(-10deg)', opacity: 0 }, { transform: 'scale(1.1) rotate(2deg)', opacity: 1, offset: 0.65 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'ease-out' });
    later(goNext, AUTO_MS);
  }
  function hideNext() {
    nextSlot.classList.remove('on');
    nextBtn.tabIndex = -1;
    nextFill.getAnimations().forEach((a) => a.cancel());
  }
  nextBtn.addEventListener('click', goNext);

  // ---- answering
  grid.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.qz-card');
    if (!b || b.disabled || answered) return;
    b.classList.add('pressed');
    const up = () => { b.classList.remove('pressed'); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.qz-card');
    if (!b || b.disabled || answered || !active) return;
    const c = cards.find((x) => x.el === b);
    if (!c || c.wrong) return;
    if (c.state.abbr === target.abbr) right(c); else wrong(c);
  });

  function wrong(c) {
    tries++;
    c.wrong = true;
    c.el.classList.add('is-wrong', 'revealed');
    c.el.disabled = true;
    c.el.setAttribute('aria-label', `That's ${c.state.name}`);
    c.nameT.innerHTML = `<span class="qz-thats">That's</span> ${esc(c.state.name)}`;
    c.badge.innerHTML = ic('x');
    fitLabel(c);
    sound.sfx('wrong');
    const a = RM() ? 3 : 9;
    c.el.animate([
      { transform: 'none' }, { transform: `translateX(${-a}px) rotate(-2deg)` }, { transform: `translateX(${a}px) rotate(2deg)` },
      { transform: `translateX(${-a * 0.6}px) rotate(-1deg)` }, { transform: `translateX(${a * 0.3}px)` }, { transform: 'none' },
    ], { duration: 420, easing: 'ease-out' });
    if (streak) { streak = 0; paintStats(streakN.parentNode); }
    if (tries >= HINT_AFTER) {
      const t = cards.find((x) => x.state.abbr === target.abbr);
      t.el.classList.add('hint');
    }
  }

  function right(c) {
    answered = true;
    clearTimers();
    const reward = tries === 0 ? 100 : tries === 1 ? 50 : 25;
    c.el.classList.remove('hint');
    c.el.classList.add('is-right');
    c.badge.innerHTML = ic('check');
    c.el.setAttribute('aria-label', `Yes! ${c.state.name}`);
    cards.forEach((x, i) => {
      x.el.disabled = x !== c;
      if (!x.el.classList.contains('revealed')) {
        x.el.classList.add('revealed');
        if (!RM()) x.nameT.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 80 + i * 35, easing: 'ease-out', fill: 'backwards' });
      }
      if (x !== c && !x.wrong) x.el.classList.add('is-other');
    });
    qz.classList.add('won');
    sound.sfx('correct');
    fx.coinBurst(c.el, 10, reward);
    const r = c.el.getBoundingClientRect();
    fx.floatText('+' + reward, { x: r.left + r.width / 2, y: r.top }, '#f2b632');
    pop(c);
    sparkle(c);
    showBurst(c);
    if (!RM()) promptT.animate([{ transform: 'none' }, { transform: 'scale(1.12) rotate(-2deg)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.34,1.56,.64,1)' });

    store.bumpStat('quizAnswered');
    if (tries === 0) {
      store.bumpStat('quizCorrect');
      streak++;
      const prevBest = store.stat('quizBestStreak');
      const newBest = streak > prevBest;
      if (newBest) store.setStat('quizBestStreak', streak);
      paintStats(streakN.parentNode);
      if (newBest) later(() => paintStats(bestN.parentNode), 200);
      if (streak === 3 || streak === 5 || (streak >= 10 && streak % 5 === 0)) {
        later(() => {
          sound.sfx('streak', { n: streak });
          fx.bigText(`${streak} IN A ROW!`, { color: '#f2b632', sub: newBest && prevBest >= 3 ? 'NEW BEST!' : '', ms: 1500 });
          if (!RM()) fx.confetti(70);
        }, 450);
      }
    }
    later(showNext, 500);
  }

  function pop(c) {
    if (RM()) return;
    c.el.animate([
      { transform: 'scale(1)' }, { transform: 'scale(1.14) rotate(-3deg)', offset: 0.3 },
      { transform: 'scale(.97) rotate(1deg)', offset: 0.6 }, { transform: 'scale(1.03)', offset: 0.8 }, { transform: 'scale(1)' },
    ], { duration: 620, easing: 'ease-out' });
  }

  function sparkle(c) {
    if (RM()) return;
    const COLS = ['#f2b632', '#fffaf0', '#d63a3a', '#f2b632', '#1d2b53'];
    const n = 14;
    let html = '';
    for (let i = 0; i < n; i++) html += `<span class="qz-spark" style="color:${COLS[i % COLS.length]};--s:${12 + Math.round(Math.random() * 12)}px"></span>`;
    c.sparks.innerHTML = html;
    const w = c.el.offsetWidth, h = c.el.offsetHeight;
    [...c.sparks.children].forEach((s, i) => {
      const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 0.55 + Math.random() * 0.35;
      const dx = Math.cos(ang) * w * dist, dy = Math.sin(ang) * h * dist * 1.15;
      const sc = 0.7 + Math.random() * 0.6, rot = (Math.random() - 0.5) * 300;
      s.animate([
        { transform: 'translate(-50%,-50%) scale(0) rotate(0deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${sc}) rotate(${rot / 2}deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy * 1.15 + 14}px)) scale(0) rotate(${rot}deg)`, opacity: 0 },
      ], { duration: 800 + Math.random() * 300, delay: i * 12, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'forwards' });
    });
  }

  function showBurst(c) {
    const size = Math.max(c.el.offsetWidth, c.el.offsetHeight) * 1.9;
    burst.style.width = burst.style.height = size + 'px';
    burst.style.left = (c.el.offsetLeft + c.el.offsetWidth / 2 - size / 2) + 'px';
    burst.style.top = (c.el.offsetTop + c.el.offsetHeight / 2 - size / 2) + 'px';
    burst.classList.add('on');
  }

  // ---- screen lifecycle
  return {
    el,
    enter(params = {}) {
      active = true;
      sound.music('quiz');
      paintNames();
      paintStats();
      lastKey = '';
      newQuestion(params.target);   // params.target: optional state abbr to ask first (dev / deep links)
    },
    leave() {
      active = false;
      clearTimers();
      hideNext();
    },
  };
}
