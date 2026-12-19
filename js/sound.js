// sound.js — the ONLY way game code makes sound. Safe no-ops until audio.js loads (or if it fails).
// Owner: shell (facade). audio.js (owner: audio agent) implements the engine behind it.
//
//   music(name)   'menu' | 'quiz' | 'games' | 'alaska' | 'texas' | 'california' | 'creator' | null (stop)
//   sfx(name, opts)  see SFX NAMES in CONTRACT.md, e.g. sfx('coin'), sfx('correct'), sfx('record')
//   unlockAudio()    call on the first user gesture (main.js does this)
//   setMusicOn(b) / setSfxOn(b) / setMusicVolume(v) / setSfxVolume(v)
//   timeWarp(k)      optional slow-mo hint (0.25..1) for music filtering
//   pauseMusic() / resumeMusic()   freeze the music during a game's pause overlay
import * as store from './store.js';

let A = null;
const ready = import('./audio.js').then((m) => { A = m.audio || m.default || null; applySettings(); }).catch((e) => { console.warn('audio unavailable', e); A = null; });
let wantMusic = null;

function call(fn, ...args) { try { if (A && typeof A[fn] === 'function') return A[fn](...args); } catch (e) { console.warn('audio.' + fn, e); } return undefined; }
function applySettings() {
  const s = store.settings();
  call('setMusicOn', !!s.music); call('setSfxOn', !!s.sfx);
  call('setMusicVolume', s.musicVol); call('setSfxVolume', s.sfxVol);
  if (wantMusic !== null) call('playMusic', wantMusic);
}

export function unlockAudio() { call('unlock'); ready.then(() => { call('unlock'); applySettings(); }); }
export function music(name) { wantMusic = name; if (name == null) call('stopMusic'); else call('playMusic', name); }
export function sfx(name, opts) { return call('sfx', name, opts || {}); }
export function timeWarp(k) { call('setTimeWarp', k); }
export function pauseMusic() { call('pauseMusic'); }
export function resumeMusic() { call('resumeMusic'); }
export function setMusicOn(b) { store.setSetting('music', !!b); call('setMusicOn', !!b); }
export function setSfxOn(b) { store.setSetting('sfx', !!b); call('setSfxOn', !!b); }
export function setMusicVolume(v) { store.setSetting('musicVol', v); call('setMusicVolume', v); }
export function setSfxVolume(v) { store.setSetting('sfxVol', v); call('setSfxVolume', v); }
export const audioReady = ready;
