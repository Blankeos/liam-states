// creator.js — "Design your own state flag" (owner: C). Route id 'creator'.
// Two views: the My flags gallery (entry) and the editor (3:2 SVG flag, background layouts, shapes with
// move/resize/rotate handles + pinch, palette, undo/redo, name, save with an APPROVED stamp).
// Flag model (store.saveFlag data):
//   { v: 1, bg: { layout: 'solid'|'h2'|'h3'|'h5'|'h13'|'v3'|'diag'|'canton'|'nordic', colors: [hex…] },
//     shapes: [{ id, type, x, y, w, h, rot, color, text? }] }   in flag units (viewBox 0 0 300 200, x/y = centre)

const VW = 300, VH = 200;
const NS = 'http://www.w3.org/2000/svg';
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const f1 = (n) => Math.round(n * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT = "Bungee, 'Arial Black', sans-serif";
const HISTORY_MAX = 50;
const MIN_S = 14, MAX_W = 900, MAX_H = 600;

// ------------------------------------------------------------------ palette (content colours: bold flag classics)
const C = {
  red: '#d7263d', white: '#ffffff', navy: '#1b2a6b', royal: '#2459d6', sky: '#5ec2f0', gold: '#ffc629', orange: '#ff7d1a',
  green: '#1e9c4b', lime: '#8fd63b', purple: '#7b3fd9', pink: '#ff6fae', brown: '#8b5a2b', maroon: '#8e1c34', teal: '#15a39a', black: '#151515',
};
const PALETTE = [
  ['red', 'Red'], ['white', 'White'], ['navy', 'Navy'], ['royal', 'Royal blue'], ['sky', 'Sky blue'],
  ['gold', 'Gold'], ['orange', 'Orange'], ['green', 'Green'], ['lime', 'Lime'], ['purple', 'Purple'],
  ['pink', 'Pink'], ['brown', 'Brown'], ['maroon', 'Maroon'], ['teal', 'Teal'], ['black', 'Black'],
].map(([k, n]) => ({ hex: C[k], name: n }));
const isLight = (hex) => {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
};

// ------------------------------------------------------------------ geometry helpers
const R = (x, y, w, h) => `M${f1(x)} ${f1(y)}H${f1(x + w)}V${f1(y + h)}H${f1(x)}Z`;
const P = (...pts) => 'M' + pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L') + 'Z';
const stripes = (n, slots) => Array.from({ length: n }, (_, i) => ({ d: R(0, (i * VH) / n, VW, VH / n + (i < n - 1 ? 0.4 : 0)), slot: i % slots }));

const LAYOUTS = [
  { id: 'solid', name: 'Solid colour', slots: 1, def: [C.royal], paths: () => [{ d: R(0, 0, VW, VH), slot: 0 }] },
  { id: 'h2', name: '2 stripes', slots: 2, def: [C.white, C.red], paths: () => stripes(2, 2) },
  { id: 'h3', name: '3 stripes', slots: 3, def: [C.black, C.red, C.gold], paths: () => stripes(3, 3) },
  { id: 'h5', name: '5 stripes', slots: 2, def: [C.royal, C.white], paths: () => stripes(5, 2) },
  { id: 'h13', name: '13 stripes', slots: 2, def: [C.red, C.white], paths: () => stripes(13, 2) },
  { id: 'v3', name: 'Tricolour', slots: 3, def: [C.royal, C.white, C.red], paths: () => [0, 1, 2].map((i) => ({ d: R(i * 100, 0, 100 + (i < 2 ? 0.4 : 0), VH), slot: i })) },
  { id: 'diag', name: 'Diagonal band', slots: 3, def: [C.green, C.gold, C.royal], paths: () => [
    { d: R(0, 0, VW, VH), slot: 0 }, { d: P([VW, 0], [VW, VH], [0, VH]), slot: 2 },
    { d: P([0, 158], [236, 0], [VW, 0], [VW, 42], [64, VH], [0, VH]), slot: 1 }] },
  { id: 'canton', name: 'Canton and stripes', slots: 3, def: [C.red, C.white, C.navy], paths: () => [...stripes(7, 2), { d: R(0, 0, 124, (VH * 4) / 7), slot: 2 }] },
  { id: 'nordic', name: 'Nordic cross', slots: 3, def: [C.red, C.white, C.navy], paths: () => [
    { d: R(0, 0, VW, VH), slot: 0 }, { d: R(78, 0, 50, VH) + R(0, 75, VW, 50), slot: 1 }, { d: R(91, 0, 24, VH) + R(0, 88, VW, 24), slot: 2 }] },
];
const layoutById = (id) => LAYOUTS.find((l) => l.id === id) || LAYOUTS[0];

// shapes are drawn in a -50..50 unit box, then scaled to w × h (no strokes, so non-uniform scale is fine)
function starD() {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 19.1 : 50, a = -Math.PI / 2 + (i * Math.PI) / 5;
    d += (i ? 'L' : 'M') + f1(r * Math.cos(a)) + ' ' + f1(r * Math.sin(a) + 4.78);
  }
  return d + 'Z';
}
function sunD() {
  let d = 'M-29 0A29 29 0 1 0 29 0A29 29 0 1 0 -29 0Z';
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6 - Math.PI / 2, s = 0.15;
    d += P([35 * Math.cos(a - s), 35 * Math.sin(a - s)], [50 * Math.cos(a), 50 * Math.sin(a)], [35 * Math.cos(a + s), 35 * Math.sin(a + s)]);
  }
  return d;
}
function moonD() {
  const Ro = 50, r = 40, dd = 22, ix = (dd * dd + Ro * Ro - r * r) / (2 * dd), iy = Math.sqrt(Ro * Ro - ix * ix), sx = (Ro - ix) / 2;
  return `M${f1(ix + sx)} ${f1(-iy)}A${Ro} ${Ro} 0 1 0 ${f1(ix + sx)} ${f1(iy)}A${r} ${r} 0 1 1 ${f1(ix + sx)} ${f1(-iy)}Z`;
}
const HEART_D = 'M0 48C-14 36 -50 12 -50 -18C-50 -38 -36 -50 -22 -50C-11 -50 -3 -43 0 -34C3 -43 11 -50 22 -50C36 -50 50 -38 50 -18C50 12 14 36 0 48Z';
const SHAPES = [
  { id: 'star', name: 'Star', d: starD(), w: 64, h: 64, uni: true, cols: ['white', 'gold', 'red', 'navy'] },
  { id: 'circle', name: 'Circle', d: 'M-50 0A50 50 0 1 0 50 0A50 50 0 1 0 -50 0Z', w: 64, h: 64, uni: false, cols: ['white', 'gold', 'red', 'navy'] },
  { id: 'bar', name: 'Bar', d: R(-50, -50, 100, 100), w: 210, h: 34, uni: false, cols: ['white', 'gold', 'red', 'navy'] },
  { id: 'triangle', name: 'Triangle', d: 'M0 -50L50 50H-50Z', w: 84, h: 74, uni: false, cols: ['navy', 'red', 'gold', 'white'] },
  { id: 'diamond', name: 'Diamond', d: 'M0 -50L50 0L0 50L-50 0Z', w: 72, h: 92, uni: false, cols: ['gold', 'white', 'red', 'navy'] },
  { id: 'sun', name: 'Sun', d: sunD(), w: 82, h: 82, uni: true, cols: ['gold', 'orange', 'white', 'red'] },
  { id: 'moon', name: 'Moon', d: moonD(), w: 66, h: 66, uni: true, cols: ['white', 'gold', 'sky', 'navy'] },
  { id: 'heart', name: 'Heart', d: HEART_D, w: 66, h: 62, uni: true, cols: ['red', 'pink', 'white', 'gold'] },
  { id: 'text', name: 'State name', d: '', w: 0, h: 30, uni: true, cols: ['white', 'gold', 'navy', 'black'] },
];
const shapeDef = (t) => SHAPES.find((s) => s.id === t) || SHAPES[0];

// ------------------------------------------------------------------ text metrics (display font)
const mctx = document.createElement('canvas').getContext('2d');
let CAP = 0.72;
function measureFont() {
  mctx.font = `100px ${FONT}`;
  const m = mctx.measureText('H');
  if (m.actualBoundingBoxAscent > 10) CAP = m.actualBoundingBoxAscent / 100;
}
const fontReady = (document.fonts ? document.fonts.load(`100px Bungee`).catch(() => {}) : Promise.resolve()).then(measureFont);
const textEm = (t) => { mctx.font = `100px ${FONT}`; return Math.max(0.3, mctx.measureText(t).width / 100); };
const textFs = (h) => (h * 0.8) / CAP;
const shownText = (name) => (name || '').trim() || 'MY STATE';

// ------------------------------------------------------------------ markup (shared by editor, gallery, mini tiles)
function bgMarkup(bg, only = -1) {
  const L = layoutById(bg.layout);
  return L.paths().map((p) => `<path d="${p.d}" data-slot="${p.slot}" fill="${bg.colors[p.slot] || '#ccc'}"${only >= 0 && p.slot !== only ? ' opacity=".22"' : ''}/>`).join('');
}
function shapeInner(s) {
  if (s.type === 'text') {
    const fs = textFs(s.h);
    return `<rect x="${f1(-s.w / 2)}" y="${f1(-s.h / 2)}" width="${f1(s.w)}" height="${f1(s.h)}" fill="transparent"/>`
      + `<text x="0" y="${f1((CAP * fs) / 2)}" text-anchor="middle" font-family="${FONT}" font-size="${f1(fs)}" textLength="${f1(s.w)}" lengthAdjust="spacingAndGlyphs" fill="${s.color}">${esc(s.text || '')}</text>`;
  }
  return `<path d="${shapeDef(s.type).d}" transform="scale(${f1(s.w / 100)} ${f1(s.h / 100)})" fill="${s.color}"/>`;
}
const shapeTf = (s) => `translate(${f1(s.x)} ${f1(s.y)}) rotate(${f1(s.rot)})`;
function flagSVG(data, cls = '') {
  const shapes = (data.shapes || []).map((s) => `<g transform="${shapeTf(s)}">${shapeInner(s)}</g>`).join('');
  return `<svg class="${cls}" viewBox="0 0 ${VW} ${VH}" preserveAspectRatio="none" aria-hidden="true">${bgMarkup(data.bg)}${shapes}</svg>`;
}
const miniShape = (type, color) => type === 'text'
  ? null
  : `<svg viewBox="-56 -56 112 112" aria-hidden="true"><path d="${shapeDef(type).d}" fill="${color}"/></svg>`;

// PNG thumbnail (≤ 15 KB) drawn with canvas 2D from the same paths
async function makeThumb(data) {
  await fontReady;
  for (const [w, h] of [[180, 120], [150, 100], [120, 80]]) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.scale(w / VW, h / VH);
    for (const p of layoutById(data.bg.layout).paths()) { x.fillStyle = data.bg.colors[p.slot] || '#ccc'; x.fill(new Path2D(p.d)); }
    for (const s of data.shapes) {
      x.save(); x.translate(s.x, s.y); x.rotate((s.rot * Math.PI) / 180); x.fillStyle = s.color;
      if (s.type === 'text') {
        const fs = textFs(s.h); x.font = `${fs}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
        const nat = Math.max(1, x.measureText(s.text || '').width); x.scale(s.w / nat, 1); x.fillText(s.text || '', 0, (CAP * fs) / 2);
      } else { x.scale(s.w / 100, s.h / 100); x.fill(new Path2D(shapeDef(s.type).d)); }
      x.restore();
    }
    let url = c.toDataURL('image/png');
    if (url.length * 0.75 > 15000) { const wb = c.toDataURL('image/webp', 0.85); if (wb.startsWith('data:image/webp')) url = wb; }
    if (url.length * 0.75 > 15000) url = c.toDataURL('image/jpeg', 0.85);
    if (url.length * 0.75 <= 15000) return url;
  }
  return '';
}

const newId = (() => { let n = 0; return () => 's' + Date.now().toString(36) + (n++).toString(36); })();
const blankModel = () => ({ v: 1, bg: { layout: 'solid', colors: [C.royal] }, shapes: [] });
const cloneData = (d) => JSON.parse(JSON.stringify(d));

// ================================================================== screen
export default function create(api) {
  const { icon, store, sound, fx } = api;
  const sfx = (n, o) => sound.sfx(n, o);
  const iconBody = (name) => icon(name).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');

  const el = document.createElement('section');
  el.className = 'screen cr-screen';
  el.id = 'screen-creator';
  el.innerHTML = `
  <div class="cr-root">
    <div class="cr-view cr-gallery">
      <div class="cr-ghead"><h2 class="ribbon cr-title">${icon('flag-banner')} MY FLAGS</h2></div>
      <div class="cr-gscroll scroll"><div class="cr-grid"></div></div>
    </div>
    <div class="cr-view cr-editor">
      <div class="cr-bar">
        <button class="btn btn-paper btn-md cr-myflags" data-sfx="back" aria-label="My flags">${icon('images')}<span class="cr-lbl">MY FLAGS</span></button>
        <label class="cr-name"><span class="cr-name-ic">${icon('pencil-simple')}</span>
          <input type="text" maxlength="20" placeholder="NAME IT!" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" aria-label="Name your state">
          <span class="cr-count num">0/20</span></label>
        <div class="cr-hist">
          <button class="btn-icon cr-undo" aria-label="Undo">${icon('arrow-u-up-left')}</button>
          <button class="btn-icon cr-redo" aria-label="Redo">${icon('arrow-u-up-right')}</button>
          <button class="btn-icon cr-clear" aria-label="Clear">${icon('broom')}</button>
        </div>
        <button class="btn btn-green btn-md cr-save" data-sfx="primary" aria-label="Save">${icon('floppy-disk')}<span class="cr-lbl">SAVE</span></button>
      </div>
      <div class="cr-stage">
        <div class="cr-flagbox">
          <div class="cr-frame"></div>
          <svg class="cr-svg" viewBox="0 0 ${VW} ${VH}" aria-label="Your flag">
            <defs><clipPath id="cr-clip"><rect width="${VW}" height="${VH}"/></clipPath></defs>
            <g clip-path="url(#cr-clip)"><g class="cr-bg"></g><g class="cr-shapes"></g></g>
            <g class="cr-sel"></g>
          </svg>
          <div class="cr-fxl"></div>
          <div class="cr-stamp" aria-hidden="true">${stampSVG()}</div>
        </div>
      </div>
      <div class="cr-dock panel">
        <div class="cr-tabs">
          <button class="btn btn-paper cr-tab" data-tab="bg" data-sfx="select" aria-label="Stripes">${icon('paint-bucket')}<span class="cr-lbl">STRIPES</span></button>
          <button class="btn btn-paper cr-tab" data-tab="shapes" data-sfx="select" aria-label="Shapes">${icon('shapes')}<span class="cr-lbl">SHAPES</span></button>
        </div>
        <div class="cr-target">
          <div class="cr-slots cr-pane" data-pane="bg"></div>
          <div class="cr-tgt cr-pane" data-pane="shapes"><span class="cr-tgt-sw"></span><span class="cr-tgt-t"></span></div>
        </div>
        <div class="cr-tools">
          <div class="cr-strip cr-layouts cr-pane" data-pane="bg"></div>
          <div class="cr-strip cr-shapes-row cr-pane" data-pane="shapes"></div>
        </div>
        <div class="cr-palette"></div>
      </div>
      <div class="cr-mini" aria-hidden="true">
        <button class="btn-icon cr-m-color" data-act="color" aria-label="Colour"><span class="cr-m-sw"></span></button>
        <button class="btn-icon" data-act="dup" aria-label="Duplicate">${icon('copy')}</button>
        <button class="btn-icon" data-act="front" aria-label="Bring to front">${icon('selection-foreground')}</button>
        <button class="btn-icon" data-act="back" aria-label="Send to back">${icon('selection-background')}</button>
        <button class="btn-icon red" data-act="del" aria-label="Delete">${icon('trash')}</button>
      </div>
      <div class="cr-pop" aria-hidden="true"></div>
    </div>
  </div>`;

  const $ = (s) => el.querySelector(s);
  const root = $('.cr-root'), editorEl = $('.cr-editor'), gridEl = $('.cr-grid');
  const svg = $('.cr-svg'), bgG = $('.cr-bg'), shapesG = $('.cr-shapes'), selG = $('.cr-sel');
  const stage = $('.cr-stage'), flagbox = $('.cr-flagbox'), fxl = $('.cr-fxl'), stampEl = $('.cr-stamp');
  const nameIn = $('.cr-name input'), countEl = $('.cr-count');
  const undoB = $('.cr-undo'), redoB = $('.cr-redo'), saveB = $('.cr-save');
  const slotsEl = $('.cr-slots'), layoutsEl = $('.cr-layouts'), shapesRow = $('.cr-shapes-row'), palEl = $('.cr-palette');
  const tgtSw = $('.cr-tgt-sw'), tgtT = $('.cr-tgt-t');
  const mini = $('.cr-mini'), pop = $('.cr-pop');

  // ---------------------------------------------------------------- state
  let view = 'gallery';
  let cur = { id: null, name: '', data: blankModel() };
  let savedKey = '';
  let sel = null;            // selected shape id
  let tab = 'bg';
  let slot = 0;
  let pen = null;            // colour for new shapes picked with nothing selected
  let hist = [], fut = [];
  let draft = null;          // unsaved editor state kept when the HUD back button leaves the screen (also persisted via store.setDraft)
  let bgMemory = {};         // layout id -> colours the kid picked
  let saving = false;
  const nodes = new Map();   // shape id -> { g, inner, key }

  const M = () => cur.data;
  const snap = () => JSON.stringify(M());
  const dirtyKey = () => JSON.stringify({ n: cur.name.trim(), d: M() });
  const isDirty = () => dirtyKey() !== savedKey;
  const getSel = () => M().shapes.find((s) => s.id === sel) || null;

  // ---------------------------------------------------------------- static dock content
  palEl.innerHTML = PALETTE.map((p) => `<button class="btn-icon cr-sw" data-color="${p.hex}" data-sfx="none" aria-label="${p.name}" style="--sw-c:${p.hex};--sw-k:${isLight(p.hex) ? 'var(--navy)' : '#fff'}">${icon('check')}</button>`).join('');
  shapesRow.innerHTML = SHAPES.map((s) => `<button class="btn-icon cr-tile" data-shape="${s.id}" data-sfx="none" aria-label="Add ${s.name}">${s.id === 'text' ? `<span class="cr-tile-txt">ABC</span>` : miniShape(s.id, 'currentColor')}</button>`).join('');
  pop.innerHTML = PALETTE.map((p) => `<button class="btn-icon cr-sw" data-color="${p.hex}" data-sfx="none" aria-label="${p.name}" style="--sw-c:${p.hex};--sw-k:${isLight(p.hex) ? 'var(--navy)' : '#fff'}">${icon('check')}</button>`).join('');

  function renderLayouts() {
    layoutsEl.innerHTML = LAYOUTS.map((L) => {
      const cols = (M().bg.layout === L.id ? M().bg.colors : bgMemory[L.id]) || L.def;
      return `<button class="btn-icon cr-tile cr-lt${M().bg.layout === L.id ? ' on' : ''}" data-layout="${L.id}" data-sfx="none" aria-label="${L.name}">${flagSVG({ bg: { layout: L.id, colors: cols }, shapes: [] }, 'cr-lt-svg')}</button>`;
    }).join('');
  }
  function renderSlots() {
    const L = layoutById(M().bg.layout);
    let h = '';
    for (let i = 0; i < 3; i++) {
      const on = i < L.slots;
      h += `<button class="btn-icon cr-slot${on && i === slot ? ' on' : ''}" data-slot="${i}" data-sfx="select" aria-label="Colour ${i + 1}" ${on ? '' : 'tabindex="-1" style="visibility:hidden"'}>${on ? `<svg viewBox="0 0 ${VW} ${VH}" preserveAspectRatio="none" aria-hidden="true">${bgMarkup(M().bg, i)}</svg>` : ''}</button>`;
    }
    slotsEl.innerHTML = h;
  }
  function targetColor() {
    const s = getSel();
    if (s) return s.color;
    if (tab === 'bg') return M().bg.colors[slot];
    return pen;
  }
  function renderPaint() {
    const c = targetColor();
    palEl.querySelectorAll('.cr-sw').forEach((b) => b.classList.toggle('on', b.dataset.color === c));
    const s = getSel();
    if (s) {
      tgtSw.innerHTML = s.type === 'text' ? `<span style="color:${s.color}">A</span>` : miniShape(s.type, s.color);
      tgtSw.classList.toggle('dark', isLight(s.color));
      tgtT.textContent = 'Tap a colour to paint it';
    } else {
      tgtSw.innerHTML = pen ? `<span class="cr-tgt-dot" style="background:${pen}"></span>` : icon('hand-tap');
      tgtSw.classList.remove('dark');
      tgtT.textContent = pen ? 'New shapes get this colour' : 'Add a shape, then tap it';
    }
    const pc = pop.querySelectorAll('.cr-sw');
    pc.forEach((b) => b.classList.toggle('on', s && b.dataset.color === s.color));
  }
  function renderTabs() {
    el.querySelectorAll('.cr-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    el.querySelectorAll('.cr-pane').forEach((p) => p.classList.toggle('show', p.dataset.pane === tab));
  }

  // ---------------------------------------------------------------- flag rendering
  function renderBg() { bgG.innerHTML = bgMarkup(M().bg); }
  function renderShapes() {
    const seen = new Set();
    M().shapes.forEach((s, i) => {
      let n = nodes.get(s.id);
      if (!n) {
        const g = document.createElementNS(NS, 'g'); g.dataset.sid = s.id; g.setAttribute('class', 'cr-shape');
        const inner = document.createElementNS(NS, 'g'); g.appendChild(inner);
        n = { g, inner, key: '' }; nodes.set(s.id, n);
      }
      n.g.setAttribute('transform', shapeTf(s));
      const key = `${s.type}|${s.color}|${f1(s.w)}|${f1(s.h)}|${s.text || ''}`;
      if (key !== n.key) { n.inner.innerHTML = shapeInner(s); n.key = key; }
      if (shapesG.children[i] !== n.g) shapesG.insertBefore(n.g, shapesG.children[i] || null);
      seen.add(s.id);
    });
    for (const [id, n] of nodes) if (!seen.has(id)) { n.g.remove(); nodes.delete(id); }
  }
  let svgW = 1;
  function renderSel() {
    const s = getSel();
    if (!s) { selG.innerHTML = ''; hideMini(); return; }
    const k = VW / Math.max(1, svgW);
    const pad = 6 * k, hw = s.w / 2 + pad, hh = s.h / 2 + pad, ry = -hh - 38 * k, R0 = 17 * k, hit = 27 * k, sh = 2.5 * k, ic = R0 * 1.15;
    const knob = (h, x, y, fill, ico) => `<g data-h="${h}" class="cr-knob" transform="translate(${f1(x)} ${f1(y)})">
      <circle r="${f1(hit)}" fill="transparent"/>
      <circle cx="${f1(sh)}" cy="${f1(sh)}" r="${f1(R0)}" fill="#1d2b53"/>
      <circle r="${f1(R0)}" fill="${fill}" stroke="#1d2b53" stroke-width="3" vector-effect="non-scaling-stroke"/>
      <svg x="${f1(-ic / 2)}" y="${f1(-ic / 2)}" width="${f1(ic)}" height="${f1(ic)}" viewBox="0 0 256 256" fill="#1d2b53">${iconBody(ico)}</svg></g>`;
    selG.setAttribute('transform', shapeTf(s));
    selG.innerHTML = `
      <rect data-selbox="1" x="${f1(-hw)}" y="${f1(-hh)}" width="${f1(hw * 2)}" height="${f1(hh * 2)}" fill="transparent"/>
      <rect x="${f1(-hw)}" y="${f1(-hh)}" width="${f1(hw * 2)}" height="${f1(hh * 2)}" rx="${f1(3 * k)}" fill="none" stroke="#1d2b53" stroke-width="4" vector-effect="non-scaling-stroke" pointer-events="none"/>
      <rect x="${f1(-hw)}" y="${f1(-hh)}" width="${f1(hw * 2)}" height="${f1(hh * 2)}" rx="${f1(3 * k)}" fill="none" stroke="#fffaf0" stroke-width="2" stroke-dasharray="7 6" vector-effect="non-scaling-stroke" pointer-events="none" class="cr-ants"/>
      <line x1="0" y1="${f1(-hh)}" x2="0" y2="${f1(ry)}" stroke="#1d2b53" stroke-width="3" vector-effect="non-scaling-stroke" pointer-events="none"/>
      ${knob('rotate', 0, ry, '#f2b632', 'arrows-clockwise')}
      ${knob('resize', hw, hh, '#fffaf0', 'arrows-out-simple')}`;
  }
  function renderAll() {
    renderBg(); renderShapes(); renderSel(); renderLayouts(); renderSlots(); renderPaint(); renderTabs(); updateHist();
    placeMini();
  }
  function updateHist() { undoB.disabled = !hist.length; redoB.disabled = !fut.length; }

  // ---------------------------------------------------------------- history
  function change(fn) {
    const before = snap();
    fn();
    if (snap() !== before) { pushHist(before); }
    renderAll();
  }
  function pushHist(before) { hist.push(before); if (hist.length > HISTORY_MAX) hist.shift(); fut.length = 0; updateHist(); }
  function restore(str) {
    cur.data = JSON.parse(str);
    syncText(false);
    if (!getSel()) sel = null;
    const L = layoutById(M().bg.layout); if (slot >= L.slots) slot = 0;
    renderAll();
  }
  function undo() { if (!hist.length) return; fut.push(snap()); restore(hist.pop()); sfx('pop'); }
  function redo() { if (!fut.length) return; hist.push(snap()); restore(fut.pop()); sfx('pop'); }

  // ---------------------------------------------------------------- name + text shapes
  function textSize(s, text, keepStretch) {
    const fsOld = textFs(s.h);
    const stretch = keepStretch && s.text ? s.w / Math.max(1, textEm(s.text) * fsOld) : 1;
    s.text = text;
    s.w = textEm(text) * fsOld * stretch;
    if (s.w > 280) { const k = 280 / s.w; s.w *= k; s.h *= k; }
  }
  function syncText(keepStretch = true) {
    const t = shownText(cur.name);
    for (const s of M().shapes) if (s.type === 'text' && s.text !== t) textSize(s, t, keepStretch);
  }
  function setName(v) {
    cur.name = v.slice(0, 20);
    countEl.textContent = `${cur.name.length}/20`;
    syncText(true);
    renderShapes(); renderSel(); placeMini();
  }
  nameIn.addEventListener('input', () => setName(nameIn.value));
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameIn.blur(); });

  // ---------------------------------------------------------------- shapes actions
  function pickColor(def) {
    if (pen) return pen;
    const bgc = new Set(M().bg.colors);
    for (const k of def.cols) if (!bgc.has(C[k])) return C[k];
    return C[def.cols[0]];
  }
  function addShape(type) {
    const def = shapeDef(type);
    let x = VW / 2, y = type === 'text' ? VH * 0.78 : VH / 2;
    while (M().shapes.some((s) => Math.abs(s.x - x) < 2 && Math.abs(s.y - y) < 2) && y < VH - 20) { x += 12; y += 12; }
    const s = { id: newId(), type, x, y, w: def.w, h: def.h, rot: 0, color: pickColor(def) };
    if (type === 'text') { textSize(s, shownText(cur.name), false); }
    change(() => { M().shapes.push(s); sel = s.id; });
    popIn(s.id);
    sfx('place');
  }
  function duplicate() {
    const s = getSel(); if (!s) return;
    const c = { ...s, id: newId(), x: clamp(s.x + 16, 0, VW), y: clamp(s.y + 16, 0, VH) };
    change(() => { M().shapes.splice(M().shapes.indexOf(s) + 1, 0, c); sel = c.id; });
    popIn(c.id); sfx('place');
  }
  function reorder(front) {
    const s = getSel(); if (!s) return;
    change(() => { const a = M().shapes; a.splice(a.indexOf(s), 1); front ? a.push(s) : a.unshift(s); });
    sfx('pop');
    const n = nodes.get(s.id); if (n && !RM()) n.g.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 260 });
  }
  function removeSel() {
    const s = getSel(); if (!s) return;
    const pt = screenOf(s.x, s.y);
    change(() => { M().shapes = M().shapes.filter((x) => x !== s); sel = null; });
    ripple(pt, '#fffaf0', true);
    sfx('delete');
  }
  function paint(color) {
    const s = getSel();
    if (s) {
      if (s.color !== color) { change(() => { s.color = color; }); ripple(screenOf(s.x, s.y), color); sfx('paint'); }
      return;
    }
    if (tab === 'bg') {
      const bg = M().bg;
      if (bg.colors[slot] === color) return;
      change(() => { bg.colors[slot] = color; bgMemory[bg.layout] = [...bg.colors]; });
      ripple(slotCenter(slot), color); sfx('paint');
      return;
    }
    pen = pen === color ? null : color;
    renderPaint(); sfx('paint');
  }
  function setLayout(id) {
    const bg = M().bg;
    if (bg.layout === id) return;
    const L = layoutById(id);
    change(() => { bgMemory[bg.layout] = [...bg.colors]; bg.layout = id; bg.colors = [...(bgMemory[id] || L.def)]; if (slot >= L.slots) slot = 0; });
    ripple(screenOf(VW / 2, VH / 2), bg.colors[0]); sfx('paint');
  }
  function select(id, sound = true) {
    if (sel === id) return;
    sel = id;
    if (id && tab !== 'shapes') tab = 'shapes';
    closePop();
    renderSel(); renderPaint(); renderTabs(); placeMini();
    if (id && sound) sfx('pop');
  }

  // ---------------------------------------------------------------- juice
  function popIn(id) {
    const n = nodes.get(id); if (!n) return;
    if (RM()) return;
    const t0 = performance.now(), dur = 420;
    const ease = (t) => { const c1 = 2.2, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      n.inner.setAttribute('transform', t < 1 ? `scale(${f1(0.15 + 0.85 * ease(t))})` : '');
      if (t < 1) requestAnimationFrame(step); else n.inner.removeAttribute('transform');
    };
    requestAnimationFrame(step);
  }
  function screenOf(x, y) {
    const r = svg.getBoundingClientRect();
    return { x: r.left + (x * r.width) / VW, y: r.top + (y * r.height) / VH };
  }
  function slotCenter(i) {
    const ps = [...bgG.querySelectorAll(`[data-slot="${i}"]`)];
    if (!ps.length) return screenOf(VW / 2, VH / 2);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of ps) { const b = p.getBBox(); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height); }
    return screenOf((x0 + x1) / 2, (y0 + y1) / 2);
  }
  function ripple(pt, color, poof = false) {
    if (RM()) return;
    const fr = flagbox.getBoundingClientRect();
    const d = document.createElement('div');
    d.className = 'cr-ripple' + (poof ? ' poof' : '');
    d.style.left = pt.x - fr.left + 'px'; d.style.top = pt.y - fr.top + 'px';
    d.style.setProperty('--rc', color);
    const size = Math.hypot(fr.width, fr.height) * (poof ? 0.35 : 1.1);
    d.style.width = d.style.height = size + 'px';
    fxl.appendChild(d);
    d.animate([{ transform: 'translate(-50%,-50%) scale(.05)', opacity: 0.85 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }],
      { duration: poof ? 420 : 650, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => d.remove();
  }

  // ---------------------------------------------------------------- mini toolbar + colour popover
  let miniShown = false;
  function hideMini() { mini.classList.remove('show'); mini.setAttribute('aria-hidden', 'true'); miniShown = false; closePop(); }
  function placeMini() {
    const s = getSel();
    if (!s || gest || view !== 'editor') { hideMini(); return; }
    const er = editorEl.getBoundingClientRect();
    const k = VW / Math.max(1, svgW), pad = 6 * k, hw = s.w / 2 + pad, hh = s.h / 2 + pad, a = (s.rot * Math.PI) / 180;
    const pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh], [0, -hh - 55 * k]].map(([x, y]) => screenOf(s.x + x * Math.cos(a) - y * Math.sin(a), s.y + x * Math.sin(a) + y * Math.cos(a)));
    const top = Math.min(...pts.map((p) => p.y)) - er.top, bot = Math.max(...pts.map((p) => p.y)) - er.top;
    const cx = (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2 - er.left;
    const mw = mini.offsetWidth, mh = mini.offsetHeight;
    // keep it inside the stage when possible so it never hides the bar or the dock
    const sr = stage.getBoundingClientRect(), sTop = Math.max(4, sr.top - er.top), sBot = Math.min(er.height - 4, sr.bottom - er.top);
    const above = top - mh - 8, below = bot + 12;
    let y;
    if (above >= sTop) y = above;
    else if (below + mh <= sBot) y = below;
    else y = (top - sTop > sBot - bot) ? Math.max(sTop, Math.min(above, sBot - mh)) : Math.min(sBot - mh, Math.max(below, sTop));
    const x = clamp(cx - mw / 2, 4, er.width - mw - 4);
    mini.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    mini.querySelector('.cr-m-sw').style.background = s.color;
    if (!miniShown) { mini.classList.add('show'); mini.removeAttribute('aria-hidden'); miniShown = true; }
    if (pop.classList.contains('show')) placePop();
  }
  function placePop() {
    const er = editorEl.getBoundingClientRect(), mr = mini.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let y = mr.top - er.top - ph - 10;
    if (y < 4) y = mr.bottom - er.top + 10;
    if (y + ph > er.height - 4) y = Math.max(4, er.height - ph - 4);
    const x = clamp(mr.left - er.left + mr.width / 2 - pw / 2, 4, er.width - pw - 4);
    pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  function togglePop() {
    if (pop.classList.contains('show')) { closePop(); return; }
    renderPaint(); pop.classList.add('show'); pop.removeAttribute('aria-hidden'); placePop();
  }
  function closePop() { pop.classList.remove('show'); pop.setAttribute('aria-hidden', 'true'); }
  mini.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'color') togglePop();
    else if (a === 'dup') duplicate();
    else if (a === 'front') reorder(true);
    else if (a === 'back') reorder(false);
    else if (a === 'del') removeSel();
  });
  pop.addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) { paint(b.dataset.color); renderPaint(); } });

  // ---------------------------------------------------------------- dock events
  el.querySelector('.cr-dock').addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; if (tab === 'bg') select(null, false); renderTabs(); renderPaint(); return; }
    if (t.dataset.layout) { setLayout(t.dataset.layout); return; }
    if (t.classList.contains('cr-slot')) { slot = +t.dataset.slot; select(null, false); renderSlots(); renderPaint(); pulseSlot(slot); return; }
    if (t.dataset.shape) { addShape(t.dataset.shape); return; }
    if (t.dataset.color) { paint(t.dataset.color); }
  });
  function pulseSlot(i) {
    if (RM()) return;
    bgG.querySelectorAll(`[data-slot="${i}"]`).forEach((p) => p.animate([{ opacity: 1 }, { opacity: 0.45 }, { opacity: 1 }], { duration: 380 }));
  }
  undoB.addEventListener('click', undo);
  redoB.addEventListener('click', redo);
  $('.cr-clear').addEventListener('click', async () => {
    const ok = await api.modal(`<h3 class="display">START OVER?</h3><p>This wipes your flag clean. (You can still undo.)</p>`,
      [{ label: `${icon('broom')} CLEAR`, value: true, cls: 'btn-red' }, { label: 'KEEP IT', value: false, cls: 'btn-paper' }]);
    if (!ok) return;
    change(() => { cur.data.bg = { layout: 'solid', colors: [C.white] }; cur.data.shapes = []; sel = null; slot = 0; });
    ripple(screenOf(VW / 2, VH / 2), '#fffaf0'); sfx('delete');
  });
  saveB.addEventListener('click', () => save());
  $('.cr-myflags').addEventListener('click', () => toGallery());

  // ---------------------------------------------------------------- pointer gestures on the flag
  const ptrs = new Map();
  let gest = null; // { mode, s0, p0, l0, a0, before, moved, pid }
  const svgPt = (e) => { const r = svg.getBoundingClientRect(); return { x: ((e.clientX - r.left) * VW) / r.width, y: ((e.clientY - r.top) * VH) / r.height }; };
  const toLocal = (p, s) => { const dx = p.x - s.x, dy = p.y - s.y, a = (-s.rot * Math.PI) / 180; return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) }; };
  const normRot = (r) => { r = ((r + 180) % 360 + 360) % 360 - 180; const t = Math.round(r / 45) * 45; return Math.abs(r - t) < 4 ? (t === -180 ? 180 : t) : r; };
  const angle = (a, b) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  function startPinch() {
    const s = getSel(); if (!s) return;
    const [a, b] = [...ptrs.values()];
    gest = { mode: 'pinch', s0: { ...s }, d0: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), a0: angle(a, b), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, before: gest ? gest.before : snap(), moved: gest ? gest.moved : false };
  }
  function startMove(pid, p) {
    const s = getSel(); if (!s) return;
    gest = { mode: 'move', pid, s0: { ...s }, p0: p, before: gest ? gest.before : snap(), moved: gest ? gest.moved : false };
  }
  function scaleUni(s, s0, k) {
    k = clamp(k, MIN_S / Math.min(s0.w, s0.h), Math.min(MAX_W / s0.w, MAX_H / s0.h));
    s.w = s0.w * k; s.h = s0.h * k;
  }
  stage.addEventListener('pointerdown', (e) => {
    if (view !== 'editor' || saving || (e.pointerType === 'mouse' && e.button !== 0)) return;
    closePop();
    if (document.activeElement === nameIn) nameIn.blur();
    const p = svgPt(e);
    ptrs.set(e.pointerId, p);
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
    if (ptrs.size === 2) { if (getSel()) { startPinch(); hideMini(); } return; }
    if (ptrs.size > 2) return;
    const h = e.target.closest && e.target.closest('[data-h]');
    let sh = e.target.closest && e.target.closest('[data-sid]');
    const box = e.target.closest && e.target.closest('[data-selbox]');
    if (box) {
      // a different shape stacked above the selected one wins the tap
      const hit = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest && n.closest('[data-sid]')).find(Boolean);
      const si = M().shapes.findIndex((s) => s.id === sel);
      const hi = hit ? M().shapes.findIndex((s) => s.id === hit.dataset.sid) : -1;
      sh = hi > si ? hit : null;
    }
    const s = getSel();
    if (h && s) {
      const before = snap();
      if (h.dataset.h === 'resize') gest = { mode: 'resize', pid: e.pointerId, s0: { ...s }, l0: toLocal(p, s), before, moved: false };
      else gest = { mode: 'rotate', pid: e.pointerId, s0: { ...s }, a0: angle(s, p), before, moved: false };
      hideMini(); return;
    }
    if (sh) { select(sh.dataset.sid); startMove(e.pointerId, p); hideMini(); return; }
    if (box && s) { startMove(e.pointerId, p); hideMini(); return; }
    // empty space / background
    const bgp = e.target.closest && e.target.closest('.cr-bg [data-slot]');
    if (bgp) { const i = +bgp.dataset.slot; if (i !== slot) { slot = i; renderSlots(); } }
    select(null, false);
    renderPaint();
    if (bgp && tab === 'bg') pulseSlot(slot);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const p = svgPt(e);
    ptrs.set(e.pointerId, p);
    if (!gest) return;
    const s = getSel(); if (!s) { gest = null; return; }
    const g = gest, s0 = g.s0;
    if (g.mode === 'move' && e.pointerId === g.pid) {
      s.x = clamp(s0.x + p.x - g.p0.x, 0, VW); s.y = clamp(s0.y + p.y - g.p0.y, 0, VH);
    } else if (g.mode === 'resize' && e.pointerId === g.pid) {
      const l = toLocal(p, s0);
      if (shapeDef(s.type).uni) scaleUni(s, s0, Math.hypot(l.x, l.y) / Math.max(1, Math.hypot(g.l0.x, g.l0.y)));
      else { s.w = clamp(s0.w + 2 * (Math.abs(l.x) - Math.abs(g.l0.x)), MIN_S, MAX_W); s.h = clamp(s0.h + 2 * (Math.abs(l.y) - Math.abs(g.l0.y)), MIN_S, MAX_H); }
    } else if (g.mode === 'rotate' && e.pointerId === g.pid) {
      s.rot = normRot(s0.rot + angle(s0, p) - g.a0);
    } else if (g.mode === 'pinch' && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      scaleUni(s, s0, Math.hypot(b.x - a.x, b.y - a.y) / g.d0);
      s.rot = normRot(s0.rot + angle(a, b) - g.a0);
      s.x = clamp(s0.x + (a.x + b.x) / 2 - g.m0.x, 0, VW); s.y = clamp(s0.y + (a.y + b.y) / 2 - g.m0.y, 0, VH);
    } else return;
    g.moved = true;
    renderShapes(); renderSel();
  });
  function endPtr(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (!gest) return;
    if (gest.mode === 'pinch' && ptrs.size === 1) {
      const [pid, p] = [...ptrs.entries()][0];
      startMove(pid, p); return;
    }
    if (ptrs.size && gest.pid !== e.pointerId) return;
    const g = gest; gest = null;
    if (g.moved && snap() !== g.before) pushHist(g.before);
    renderSel(); placeMini();
  }
  stage.addEventListener('pointerup', endPtr);
  stage.addEventListener('pointercancel', endPtr);
  stage.addEventListener('lostpointercapture', endPtr);

  // ---------------------------------------------------------------- sizing (flag as large as fits)
  const ro = new ResizeObserver(() => fit());
  function fit() {
    if (view !== 'editor') return;
    const r = stage.getBoundingClientRect();
    const m = Math.max(8, Math.min(26, Math.min(r.width, r.height) * 0.045));
    const w = Math.max(60, Math.min(r.width - m * 2, ((r.height - m * 2) * VW) / VH));
    const fw = Math.floor(w), fh = Math.floor((w * VH) / VW);
    flagbox.style.width = fw + 'px'; flagbox.style.height = fh + 'px';
    svgW = fw;
    renderSel(); placeMini();
  }

  // ---------------------------------------------------------------- save + stamp
  function stampSVG() {
    const ink = '#c62f2f', halo = '#fffaf0';
    return `<svg viewBox="0 0 340 150" aria-hidden="true">
      <defs><filter id="cr-grunge" x="-4%" y="-6%" width="108%" height="112%">
        <feTurbulence type="fractalNoise" baseFrequency=".42" numOctaves="3" seed="4" result="n"/>
        <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -12 0 0 0 7.7" result="m"/>
        <feComposite in="SourceGraphic" in2="m" operator="in" result="s"/>
        <feTurbulence type="turbulence" baseFrequency=".05" numOctaves="2" seed="9" result="w"/>
        <feDisplacementMap in="s" in2="w" scale="4" xChannelSelector="R" yChannelSelector="G"/>
      </filter></defs>
      <rect x="8" y="8" width="324" height="134" rx="18" fill="${halo}" fill-opacity=".6" stroke="${halo}" stroke-opacity=".8" stroke-width="14"/>
      <g filter="url(#cr-grunge)">
        <rect x="8" y="8" width="324" height="134" rx="18" fill="none" stroke="${ink}" stroke-width="9"/>
        <rect x="21" y="21" width="298" height="108" rx="9" fill="none" stroke="${ink}" stroke-width="3"/>
        <svg x="34" y="44" width="62" height="62" viewBox="0 0 256 256" fill="${ink}">${iconBody('seal-check')}</svg>
        <text x="206" y="89" text-anchor="middle" font-family="${FONT}" font-size="40" fill="${ink}" textLength="200" lengthAdjust="spacingAndGlyphs">APPROVED</text>
        <text x="206" y="114" text-anchor="middle" font-family="${FONT}" font-size="14" fill="${ink}" letter-spacing="1.5">OFFICIAL STATE FLAG</text>
        <path d="${starPathAt(206, 46, 8)}${starPathAt(178, 47, 5)}${starPathAt(234, 47, 5)}" fill="${ink}"/>
      </g></svg>`;
  }
  function starPathAt(cx, cy, r) {
    let d = '';
    for (let i = 0; i < 10; i++) { const rr = i % 2 ? r * 0.4 : r, a = -Math.PI / 2 + (i * Math.PI) / 5; d += (i ? 'L' : 'M') + f1(cx + rr * Math.cos(a)) + ' ' + f1(cy + rr * Math.sin(a)); }
    return d + 'Z';
  }
  function playStamp() {
    return new Promise((done) => {
      stampEl.classList.add('show');
      const rm = RM();
      const kf = rm
        ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
        : [
          { transform: 'translate(-50%,-50%) rotate(-24deg) scale(2.8)', opacity: 0 },
          { transform: 'translate(-50%,-50%) rotate(-9deg) scale(.92)', opacity: 1, offset: 0.16 },
          { transform: 'translate(-50%,-50%) rotate(-11deg) scale(1.03)', opacity: 1, offset: 0.24 },
          { transform: 'translate(-50%,-50%) rotate(-10deg) scale(1)', opacity: 1, offset: 0.85 },
          { transform: 'translate(-50%,-50%) rotate(-10deg) scale(1.06)', opacity: 0 },
        ];
      const a = stampEl.animate(kf, { duration: 1700, easing: 'ease-out', fill: 'both' });
      setTimeout(() => {
        sfx('stamp');
        if (!rm) {
          flagbox.animate([{ transform: 'scale(1)' }, { transform: 'scale(.975) translateY(3px)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
          fx.confetti(40, screenOf(VW / 2, VH / 2));
        }
      }, 270);
      setTimeout(() => sfx('save'), 560);
      a.onfinish = () => { stampEl.classList.remove('show'); a.cancel(); done(); };
    });
  }
  async function save() {
    if (saving) return false;
    if (!cur.name.trim()) {
      fx.toast(`${icon('pencil-simple')} Give your state a name first!`);
      const nb = $('.cr-name');
      nb.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 360 });
      sfx('wrong');
      nameIn.focus();
      return false;
    }
    saving = true;
    select(null, false);
    const first = !cur.id;
    const data = cloneData(M());
    const thumb = await makeThumb(data);
    const saved = store.saveFlag({ id: cur.id || undefined, name: cur.name.trim(), data, thumb });
    cur.id = saved.id;
    savedKey = dirtyKey();
    const st = playStamp();
    if (first) setTimeout(() => fx.coinBurst(saveB, 6, 50), 520);
    await st;
    saving = false;
    return true;
  }

  // ---------------------------------------------------------------- views
  function setView(v) {
    view = v;
    root.classList.toggle('is-editor', v === 'editor');
    root.classList.toggle('is-gallery', v === 'gallery');
    if (v === 'editor') { requestAnimationFrame(fit); fit(); } else hideMini();
  }
  function openEditor(flag, st) {
    hist = []; fut = []; sel = null; slot = 0; pen = null; tab = 'bg'; bgMemory = {};
    nodes.forEach((n) => n.g.remove()); nodes.clear();
    if (st) {
      cur = st.cur; hist = st.hist; fut = st.fut; savedKey = st.savedKey; bgMemory = st.bgMemory || {}; tab = st.tab || 'bg';
    } else {
      cur = { id: flag ? flag.id : null, name: flag ? flag.name || '' : '', data: flag && flag.data ? cloneData(flag.data) : blankModel() };
      cur.data.shapes.forEach((s) => { if (!s.id) s.id = newId(); });
      savedKey = dirtyKey();
    }
    nameIn.value = cur.name; countEl.textContent = `${cur.name.length}/20`;
    el.querySelectorAll('.cr-strip').forEach((x) => { x.scrollLeft = 0; });
    setView('editor');
    renderAll();
    if (!st) fontReady.then(() => { if (view === 'editor') { syncText(true); renderShapes(); renderSel(); } });
  }
  async function toGallery() {
    if (saving) return;
    if (isDirty()) {
      const v = await api.modal(`<h3 class="display">SAVE YOUR FLAG?</h3><p>You changed things since your last save.</p>`, [
        { label: `${icon('floppy-disk')} SAVE`, value: 'save', cls: 'btn-green' },
        { label: "DON'T SAVE", value: 'drop', cls: 'btn-paper' },
        { label: 'KEEP EDITING', value: 'keep', cls: 'btn-sky' },
      ]);
      if (v === 'keep') return;
      if (v === 'save' && !(await save())) return;
    }
    showGallery();
  }
  function showGallery() {
    draft = null; store.setDraft && store.setDraft(null);
    renderGallery();
    setView('gallery');
  }

  function renderGallery() {
    const list = store.flags();
    const cards = list.map((fl, i) => {
      const tilt = [-1.6, 1.2, -0.8, 1.6, -1.2, 0.9][i % 6];
      const art = fl.data && fl.data.bg ? flagSVG(fl.data, 'cr-card-svg') : (fl.thumb ? `<img src="${fl.thumb}" alt="">` : '');
      return `<div class="cr-card" data-id="${esc(fl.id)}" style="--i:${i};--tilt:${tilt}deg">
        <button class="cr-card-flag" data-edit="${esc(fl.id)}" data-sfx="select" aria-label="Edit ${esc(fl.name || 'flag')}"><span class="cr-wave">${art}<span class="cr-sheen"></span></span></button>
        <div class="cr-card-name">${esc(fl.name || 'My state')}</div>
        <div class="cr-card-btns">
          <button class="btn btn-sky cr-edit" data-edit="${esc(fl.id)}" data-sfx="primary">${icon('pencil-simple')} EDIT</button>
          <button class="btn-icon red cr-del" data-del="${esc(fl.id)}" aria-label="Delete ${esc(fl.name || 'flag')}">${icon('trash')}</button>
        </div></div>`;
    }).join('');
    gridEl.innerHTML = `<button class="btn btn-gold cr-new" data-new="1" data-sfx="primary" aria-label="New flag">
        <span class="cr-new-badge">${icon('plus')}</span><span class="cr-new-t">NEW FLAG</span>
        <span class="cr-new-s">${list.length ? 'Design another one!' : 'Design your very own state flag!'}</span></button>${cards}`;
    gridEl.classList.toggle('empty', !list.length);
    requestAnimationFrame(fitNames);
  }
  const longestWord = (t) => Math.max(0, ...t.split(/\s+/).map((w) => textEm(w)));
  function fitNames() {
    gridEl.querySelectorAll('.cr-card-name').forEach((n) => {
      n.style.fontSize = '';
      let fs = parseFloat(getComputedStyle(n).fontSize), guard = 0;
      const tooBig = () => { const t = n.firstChild; const r = document.createRange(); r.selectNodeContents(n); const h = r.getBoundingClientRect().height; return h > fs * 1.15 * 2 + 2 || n.scrollWidth > n.clientWidth + 1 || (t && longestWord(n.textContent) * fs > n.clientWidth); };
      while (tooBig() && fs > 11 && guard++ < 20) { fs -= 1; n.style.fontSize = fs + 'px'; }
    });
  }
  gridEl.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.new) { openEditor(null); return; }
    if (t.dataset.edit) { const fl = store.flags().find((x) => x.id === t.dataset.edit); if (fl) openEditor(fl); return; }
    if (t.dataset.del) {
      const fl = store.flags().find((x) => x.id === t.dataset.del); if (!fl) return;
      const ok = await api.modal(`<div class="cr-modal-flag">${fl.data ? flagSVG(fl.data) : ''}</div><h3 class="display">DELETE “${esc(fl.name || 'this flag')}”?</h3><p>It will be gone for good.</p>`,
        [{ label: `${icon('trash')} DELETE`, value: true, cls: 'btn-red' }, { label: 'KEEP IT', value: false, cls: 'btn-paper' }]);
      if (!ok) return;
      const card = gridEl.querySelector(`.cr-card[data-id="${CSS.escape(fl.id)}"]`);
      sfx('delete');
      const finish = () => { store.deleteFlag(fl.id); renderGallery(); };
      if (card && !RM()) card.animate([{ transform: `rotate(var(--tilt)) scale(1)`, opacity: 1 }, { transform: 'rotate(14deg) scale(.2) translateY(40px)', opacity: 0 }], { duration: 380, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' }).onfinish = finish;
      else finish();
    }
  });

  // ---------------------------------------------------------------- keyboard (desktop nicety)
  function onKey(e) {
    if (view !== 'editor' || document.activeElement === nameIn || document.querySelector('.modal-back')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeSel(); }
    else if (e.key === 'Escape') select(null, false);
  }
  const onWinResize = () => { if (view === 'editor') fit(); else fitNames(); };

  setView('gallery');

  return {
    el,
    enter(params = {}) {
      sound.music('creator');
      api.hud({ back: true, coins: true });
      api.bgPause(false);
      addEventListener('keydown', onKey);
      addEventListener('resize', onWinResize);
      ro.observe(stage);
      const want = params.edit && store.flags().find((x) => x.id === params.edit);
      if (want) openEditor(want);
      else if (!draft && store.draft && store.draft()) draft = store.draft();
      if (want) { /* opened above */ }
      else if (draft) { const d = draft; draft = null; store.setDraft && store.setDraft(null); openEditor(null, d); fx.toast(`${icon('flag-banner')} Your flag was waiting for you!`); }
      else showGallery();
    },
    leave() {
      removeEventListener('keydown', onKey);
      removeEventListener('resize', onWinResize);
      ro.disconnect();
      ptrs.clear(); gest = null; hideMini();
      if (document.activeElement === nameIn) nameIn.blur();
      draft = view === 'editor' && isDirty() ? { cur: { id: cur.id, name: cur.name, data: cloneData(M()) }, hist: [...hist], fut: [...fut], savedKey, bgMemory: { ...bgMemory }, tab } : null;
      if (store.setDraft) store.setDraft(draft ? { ...draft, hist: [], fut: [] } : null);
    },
  };
}
