// Q dev check: paste into the console (or agent-browser eval) on the quiz screen.
// Reports overflow: cards/bar outside the viewport, labels or prompt that don't fit their slots.
(() => {
  const vw = innerWidth, vh = innerHeight, bad = [];
  const scr = document.getElementById('screen-quiz');
  const r = (e) => e.getBoundingClientRect();
  for (const e of scr.querySelectorAll('.qz-card, .qz-stats, .qz-names, .qz-next, .qz-prompt')) {
    const b = r(e);
    if (b.left < -0.5 || b.top < 60 || b.right > vw + 0.5 || b.bottom > vh + 0.5) bad.push(`${e.className} out ${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.right)},${Math.round(b.bottom)}`);
  }
  for (const e of scr.querySelectorAll('.qz-name, .qz-prompt')) {
    if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) bad.push(`${e.className} text overflow "${e.textContent}" ${e.scrollWidth}/${e.clientWidth} ${e.scrollHeight}/${e.clientHeight}`);
  }
  const g = scr.querySelector('.qz-grid');
  const cards = [...scr.querySelectorAll('.qz-card')].map(r);
  const rows = new Set(cards.map((b) => Math.round(b.top))).size;
  return JSON.stringify({ vw, vh, mode: scr.querySelector('.qz').dataset.mode, cols: g.style.getPropertyValue('--cols'), rows, cw: g.style.getPropertyValue('--cw'), docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight], bad });
})()
