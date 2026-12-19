// store.js — everything saved on the device (localStorage), plus a tiny event bus.
// Owner: shell. Other modules only use the exported functions; never touch localStorage keys directly.
//
//   coins()                      current coin total
//   addCoins(n)                  +n (emits 'coins' with { total, delta })
//   spend(n) -> boolean          false (and no change) if not enough coins
//   isUnlocked(gameId)           Alaska is always unlocked
//   unlock(gameId)               emits 'unlock'
//   best(gameId) -> number|null  best time (ms) or best score
//   submitBest(gameId, value, lowerIsBetter) -> boolean   true when it's a new record (and saves it)
//   stat(key) / bumpStat(key, n) misc counters (quiz streak record, answered, correct…)
//   flags() -> [{ id, name, data, thumb, updated }]   creator gallery, newest first
//   saveFlag(flag) -> flag       insert or update by id (id auto-made if missing)
//   deleteFlag(id)
//   draft() / setDraft(obj|null)   the flag creator's unsaved draft (survives reloads)
//   settings() / setSetting(key, value)   { music: true, sfx: true, musicVol, sfxVol, labels: false }
//   on(event, fn) -> off()       events: 'coins', 'unlock', 'best', 'flags', 'settings'

const KEY = 'liam-states-v1';
const FREE = new Set(['alaska']);

const DEFAULTS = () => ({
  coins: 0,
  unlocked: ['alaska'],
  best: {},
  stats: {},
  flags: [],
  settings: { music: true, sfx: true, musicVol: 0.7, sfxVol: 0.9, labels: false },
});

let S = load();
const subs = new Map();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS();
    const d = JSON.parse(raw);
    const base = DEFAULTS();
    return { ...base, ...d, settings: { ...base.settings, ...(d.settings || {}) }, best: d.best || {}, stats: d.stats || {}, flags: Array.isArray(d.flags) ? d.flags : [] };
  } catch (_) { return DEFAULTS(); }
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) { /* full or private mode */ } }, 60);
}
function emit(ev, data) { (subs.get(ev) || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); }

export function on(ev, fn) {
  if (!subs.has(ev)) subs.set(ev, new Set());
  subs.get(ev).add(fn);
  return () => subs.get(ev).delete(fn);
}

export function coins() { return S.coins; }
export function addCoins(n) {
  n = Math.round(n) || 0;
  if (!n) return S.coins;
  S.coins = Math.max(0, S.coins + n);
  save();
  emit('coins', { total: S.coins, delta: n });
  return S.coins;
}
export function spend(n) {
  if (S.coins < n) return false;
  S.coins -= n;
  save();
  emit('coins', { total: S.coins, delta: -n });
  return true;
}

export function isUnlocked(id) { return FREE.has(id) || S.unlocked.includes(id); }
export function unlock(id) {
  if (isUnlocked(id)) return;
  S.unlocked.push(id);
  save();
  emit('unlock', { id });
}

export function best(id) { return S.best[id] ?? null; }
export function submitBest(id, value, lowerIsBetter = false) {
  const cur = S.best[id];
  const better = cur == null || (lowerIsBetter ? value < cur : value > cur);
  if (better) { S.best[id] = value; save(); emit('best', { id, value }); }
  return better;
}

export function stat(k) { return S.stats[k] || 0; }
export function bumpStat(k, n = 1) { S.stats[k] = (S.stats[k] || 0) + n; save(); return S.stats[k]; }
export function setStat(k, v) { S.stats[k] = v; save(); return v; }

export function flags() { return [...S.flags].sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
export function saveFlag(f) {
  const flag = { ...f, id: f.id || ('f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), updated: Date.now() };
  const i = S.flags.findIndex((x) => x.id === flag.id);
  if (i >= 0) S.flags[i] = flag; else S.flags.push(flag);
  save();
  emit('flags', { id: flag.id });
  return flag;
}
export function deleteFlag(id) {
  S.flags = S.flags.filter((f) => f.id !== id);
  save();
  emit('flags', { id });
}

export function draft() { return S.draft || null; }
export function setDraft(d) { S.draft = d || null; save(); }

export function settings() { return S.settings; }
export function setSetting(k, v) { S.settings[k] = v; save(); emit('settings', { key: k, value: v }); }

/** Dev helper: window.__store.reset() / .give(5000) */
export function _reset() { S = DEFAULTS(); save(); emit('coins', { total: 0, delta: 0 }); }
if (typeof window !== 'undefined') window.__store = { reset: _reset, give: addCoins, get state() { return S; } };
