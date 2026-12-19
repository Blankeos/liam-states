# US States Puzzles & Games — build contract

A kid's game for Liam (about 8), played on an **iPad in Safari** (also iPhone), installed with Add to Home Screen, and working **offline**.
It's a static site: vanilla ES modules, DOM + canvas, no framework, no build step, no runtime CDN.
The sibling project `~/Desktop/Projects/liam-marble-race` was built the same way; borrow from it freely.

Local dev: `python3 -m http.server 5180` in the repo root, then open http://localhost:5180/ (the service worker is skipped on localhost).
Screenshots: `agent-browser` with `set viewport 820 1180` (iPad portrait), `1180 820` (iPad landscape), or `390 844` (iPhone). Use your own `AGENT_BROWSER_SESSION` name.
Dev helpers in the browser console: `__store.give(5000)`, `__store.reset()`, `__app.go('games')`.

## Owners (only edit your own files; ask the integrator, i.e. the shell, for changes to shared files)

| Area | Files | Owner |
|---|---|---|
| Shell: router, HUD, start screen, store, fx, bg, engine, sound facade, PWA, deploy | index.html, css/style.css, js/main.js, js/store.js, js/fx.js, js/bg.js, js/engine.js, js/sound.js, js/states.js, js/icons.js, sw.js, manifest, deploy.sh | **S (shell/integrator)** |
| Flag quiz (Play) | js/quiz.js, css/quiz.css | **Q** |
| Games grid, unlocks, game host, Alaska | js/games.js, js/games/alaska.js, css/games.css | **G** |
| Texas + California mini-games | js/games/texas.js, js/games/california.js | **T** |
| Flag creator (Create) | js/creator.js, css/creator.css | **C** |
| Music + sound effects engine | js/audio.js (and js/uisfx.js tuning) | **A** |

Each agent may add dev pages and scripts under `dev/` prefixed with its letter (e.g. `dev/Q-quiz.html`).

## Screens and the router (js/main.js)

A screen module default-exports `create(api)`, which returns `{ el, enter(params, dir), leave(dir) }`.
- `el` is a `<section class="screen">`. The router appends it to `#app` once and handles the `.active` and transition classes. Content is centred in a column by default. Add the `full` class for edge-to-edge (no padding), e.g. a mini-game canvas.
- The screen's top padding already reserves room for the HUD (`--hud-h`). Don't put content under the HUD.
- `enter()` runs every time the screen becomes active: start music, reset state. `leave()` must stop loops, timers and listeners.
- Screen ids: `start`, `quiz`, `games`, `game` (mini-game host; games.js exports `createHost`, params `{ id }`), `creator`.
- `api` contains:
  - `go(id, params)` and `back()`. The HUD's red back button calls `back()`.
  - `hud({ back, coins })` shows or hides the HUD back button and the coin pill.
  - `modal(html, [{ label, value, cls }]) -> Promise<value>`
  - `store`, `sound`, `fx`, `icon`, `coinIcon()`, `states`, and `bgPause(bool)`: pause the background canvas while a full-screen game canvas covers it.

The HUD is fixed at the top: back button (left), coin pill, then 🎵 Music and 🔊 SFX toggles (right). It's always visible; screens never draw their own sound toggles.

## Shared modules
- **store.js**: `coins()`, `addCoins(n)`, `spend(n)`, `isUnlocked(id)`, `unlock(id)`, `best(id)`, `submitBest(id, value, lowerIsBetter)`, `stat/bumpStat/setStat`, `flags()`, `saveFlag(f)`, `deleteFlag(id)`, `settings()`, `setSetting(k, v)`, and `on(event, fn)` for the events `coins`, `unlock`, `best`, `flags` and `settings`. Never touch localStorage directly.
- **states.js**: `STATES` (50 × `{ abbr, name, color }`), `stateByAbbr`, `flagUrl(abbr)` (`flags/us/xx.webp`, 540×360, 3:2), `preloadFlags()`, `flagImg(abbr)` (decoded `<img>` for canvas use).
- **fx.js**: `coinBurst(fromEl, n, value)` (coins fly into the HUD pill and *it* adds the coins: don't call addCoins yourself when you use it), `confetti(n, at)`, `shake(el, s)`, `flash(color, ms)`, `bigText(text, { color, sub, ms }) -> Promise`, `toast(html)`, `floatText(text, at, color)`.
- **engine.js**: `createGame(canvas, { step(dt), render(ctx, alpha, view), resize(view) })` gives a fixed 120 Hz step with **render interpolation** (keep prev and curr positions and draw `lerp(prev, curr, alpha)`). It also has `start/pause/resume/stop`, `timeScale`, `time`, and `input` (`down, x, y, dx, dy, tapped`), plus helpers `lerp, clamp, rand, easeOutBack, easeInOut, reducedMotion, fmtTime(ms)`, and `STEP`.
- **sound.js** (the ONLY way to make sound): `music(name | null)`, `sfx(name, opts)`, `timeWarp(k)`.
- **icons.js**: `icon(name)` returns an inline Phosphor SVG string. To add Phosphor icons, run `node dev/add-icons.mjs name1 name2` (fill weight; `name:bold` for bold). Already included: play, pause, x, check, star, timer, trophy, coins, coin, lock, lock-open, game-controller, puzzle-piece, flag, flag-banner, paint-bucket, palette, trash, plus, minus, arrow-left, arrow-right, arrows-clockwise, house, heart, eye, eye-slash, text-aa, shooting-star, snowflake, paw-print, basket, mountains, map-pin, question, lightbulb, images, image, triangle, diamond, rectangle, circle, square, shapes, stack, sparkle, check-circle, seal-check, hand-tap, cursor-click, floppy-disk, pencil-simple, copy, confetti, medal, crown, fire, lightning, sun, music-notes, speaker-high, and more (see the P table).

## Music and SFX names (A implements them; everyone else calls `sound.music()` and `sound.sfx()`)
- music: `menu` (start, games grid), `quiz`, `alaska` (spacey night, driving), `texas` (country-ish hoedown), `california` (surf-rock), `creator` (calm, playful). `music(null)` stops.
- sfx (opts in parentheses):
  - Coins and answers: `coin` ({ i }: a quick pitch-walk as coins land), `correct`, `wrong` (soft "bonk", not harsh), `streak` ({ n }), `reveal`.
  - Unlocks and records: `unlock`, `locked`, `record` (NEW RECORD fanfare), `fanfare` (level or game complete).
  - Countdown: `countdown` ({ n: 3|2|1 }), `go`.
  - Alaska: `hit` (touched a star), `checkpoint`, `whoosh`, `boost`.
  - Texas: `catch` ({ i }), `miss`.
  - California: `jump`, `land`, `crash`, `pickup`.
  - Creator: `place`, `pop`, `stamp`, `save`, `delete`, `paint`.
- UI clicks, toggles and whooshes come from `uisfx.js`, installed globally: buttons get press/release sounds automatically. Set `data-sfx="primary|secondary|back|toggle|step|select|none"` on a button to pick its kind.

## VISUAL STYLE: retro Americana "national park poster / road-trip sticker" (Carlo, overrides earlier look notes)
This game must NOT look like the marble race (no glossy sky-cartoon, no gradient-gloss bevels).
- **Palette** (CSS vars in style.css):
  - `--navy #1d2b53` (ink and outlines; `--ink` = navy)
  - `--paper #f6efe0` (cream background for cards and panels) and `--paper-2 #ebe0c8`
  - `--red #d63a3a`, `--gold #f2b632` (accent), `--sky #8fb8d8` (muted sky blue)
  - plus `--green #4f8a5b`, `--rust #c8643b`, `--teal #3f8f8a`, sparingly
  - No neon and no glossy highlight gradients.
- **Texture:** subtle paper grain or halftone dots on backgrounds (the `.paper` / `.halftone` utility classes), with star motifs and soft sunburst rays. Flat colour areas, retro print feel.
- **Shapes:** sticker and badge cards have a thick navy outline (3–4px) and a HARD offset shadow `4px 4px 0 var(--navy)` (no blur). Corners are rounded but not pill-blobby (≈10–18px; buttons may be pill or rounded rect). Use ribbon or banner headers (`.ribbon`) for titles, and circular badges (`.badge-round`) for coins, medals and best scores.
- **Buttons:** flat sticker style (`.btn`): flat fill, navy 4px outline, a hard offset shadow `5px 5px 0 var(--navy)`. On press they translate INTO the shadow (`translate(5px,5px)`, shadow → 0). Same rule for `.btn-icon`. Never gradient-gloss.
- **Fonts:** **Bungee** (`var(--display)`; titles, buttons, big numbers, callouts: sign-like, arcade, all-caps feel) + **Rubik** 500–800 (`var(--font)`; UI and body). Both are self-hosted in /fonts. Lilita One and Nunito are NOT used in this game.
- **Icons:** one inline SVG set: Phosphor **bold** weight (the `icon()` default in this game) to fit the sticker look.
- **Motion:** joyful and lively, in poster style: wiggles, stamp-in (scale from big plus a slight rotate, landing with a thump), sticker peel or flip, and confetti in red, white, navy and gold. Reduced motion means no shakes, zooms or flashes.
- **Canvas games** use the same palette and a print feel: flat shapes, navy outlines, limited colours, halftone or grain overlays, and sunburst backdrops. No glossy gradients or bloom-heavy neon (a soft glow on the Alaska North Star and comet is fine, kept tasteful).

## Design rules (Carlo's standing feedback; non-negotiable)
1. **Flashy, joyful, polished.** It's a kid game, but not cheap-looking.
2. **Fonts:** Bungee (`var(--display)`) for titles, big numbers, callouts and button labels, and Rubik 500–800 (`var(--font)`) for everything else. Both are self-hosted.
3. **No emojis as UI icons.** Use `icon()` (Phosphor). Emojis are allowed only as game content, and there's hardly a reason for them here.
4. **Sticker buttons:** use `.btn` (+ `.btn-md|lg|xl`, colour `.btn-red|navy|gold|sky|paper|green`) and `.btn-icon`. Flat fill, a 4px navy outline, and a hard offset shadow `5px 5px 0 var(--navy)` on the same element. Pressed (handled globally with `.pressed`) translates into the shadow. Don't invent other button styles.
5. **No layout shifts.** Selected and unselected states are the same size (change colour, outline or box-shadow, never border width, padding or font weight). Changing numbers use `.num` (tabular-nums) with a min width. Reserve space for things that appear or disappear (visibility or opacity, not display:none, inside fixed slots). Tapping must never make other things jump.
6. **No overflow.** Long state names ("South Carolina", "Massachusetts", "North Dakota") must fit: wrap to 2 lines or shrink to fit, never spill out. There's no horizontal page scroll at any size: iPad portrait and landscape, iPhone portrait (390×844), and iPhone landscape (844×390).
7. **Touch targets ≥ 48px.** No hover-only behaviour. Use pointer events.
8. **Smooth:** canvas games use engine.js (fixed step + interpolation), cap the DPR at 2, and avoid per-frame allocations in hot loops. Respect `prefers-reduced-motion` with gentler shakes and flashes and no big zooms.
9. **Colours:** the poster palette above. Use navy outlines and cream paper panels (`.panel`).

## Game design (approved by Carlo)
- **Start screen:** title, flag parade, and PLAY (quiz), GAMES, CREATE.
- **Play = flag quiz (Q).** The prompt says "Find TEXAS!" (big, with the state name in the display font). 10 flag cards are shown: 1 correct and 9 wrong, all different states. Shuffle, and avoid the same correct state twice in a row.
  - Correct tap: the card pops and glows green, `fx.coinBurst(card, 10, 100)` gives **+100 coins**, `sfx('correct')`, and every card's name is revealed. The streak goes up (`sfx('streak', { n })` at 3, 5 and 10+, plus a bigText "3 IN A ROW!"). Then a short pause and the next question (or a big NEXT button).
  - Wrong tap: a gentle shake of that card plus `sfx('wrong')`. It greys out and shows its name ("That's Ohio"). The kid keeps trying, but the reward drops (+100 on the first try, +50 on the second, +25 after that). The streak resets. No harsh punishment.
  - Names stay hidden on cards until answered. A "Show names" helper toggle (store setting `labels`) shows them (easy mode).
  - The quiz is endless, with a streak counter and the best streak (stat `quizBestStreak`), and stats `quizCorrect` and `quizAnswered`.
  - Layout: on iPad portrait the 10 cards go in a 2×5 or 5×2 grid (3:2 flags); on landscape, 5×2. The prompt sits on top. Everything fits on screen without scrolling at all four sizes.
- **Games (G):** a grid of mini-game cards, each showing the state flag, the game title, best time or score, and a lock with **1000 coins** when locked.
  - Alaska is free. Tapping a locked card you can afford opens a confirm modal ("Unlock Texas for 1000 coins?"), then `store.spend`, `store.unlock`, an unlock animation (lock shakes and bursts open, confetti, `sfx('unlock')`) and the card becomes playable. If you can't afford it: `sfx('locked')`, a lock wiggle and a toast "You need 1000 coins: play the flag quiz to earn more!" with a progress bar of coins/1000.
  - GAME_LIST order: alaska, texas, california (+ room for more later).
- **Game host (G, `createHost`):** a full-screen screen with a canvas. It loads `js/games/<id>.js`, which default-exports a game def:
  ```js
  export default {
    id: 'texas', title: 'Lone Star Catch', state: 'TX', blurb: 'Catch the falling stars!',
    scoring: 'time' | 'score', lowerIsBetter: true|false, music: 'texas',
    mount(canvas, ctx) -> { start(), pause(), resume(), destroy() }
  }
  // ctx = { sound, fx, engine helpers, states, onFinish({ value, text, won }), onHud({ left, center, right }) }
  ```
  The host draws a small top HUD for games (exit X, the game title, a big tabular stopwatch or score, and a pause button), the 3-2-1-GO countdown (`sfx('countdown')`, `sfx('go')`), a pause overlay (Resume / Restart / Exit), and the results card: the value, the best, a NEW RECORD! celebration via `store.submitBest`, `sfx('record')` and confetti, plus Play again and Back to games buttons. The host hides the app HUD coin pill during play (`api.hud({ back: false, coins: false })`) but keeps the music/SFX toggles, and calls `api.bgPause(true)` while playing.
  - Each mini-game gives a small coin reward on finishing (e.g. +10 to +50 by performance) via `fx.coinBurst`.
- **Alaska: "Escape the Small Stars" (G).** Alaska's flag shows 8 gold stars (the Big Dipper and the North Star) on dark blue. The player steers a glowing little comet by dragging (relative drag, like a trackpad: no jumping to the finger) through a night sky full of drifting small gold stars, to reach the big **North Star** exit. A stopwatch speedrun.
  - Touching a small star: `sfx('hit')`, a quick flash, and you're sent back to the last checkpoint with a +2.0s penalty shown as floating "+2s".
  - There are 5 short levels (each about 10–25s), getting harder with more and faster stars and moving patterns (orbits, Big-Dipper-shaped formations, sweeping lines). Checkpoints are glowing rings. Between levels there's a short "LEVEL 2" title slam.
  - The total time over all 5 levels is the score (lowerIsBetter), and the best is saved. Show splits. Sky aurora and parallax. Big running timer.
- **Texas: "Lone Star Catch" (T).** A cowboy-hat basket slides along the bottom (drag), catching falling lone stars (Texas flag colours) for 45 seconds. Gold stars are +1, special big stars are +5, and tumbleweeds or cactus balls take 3 off and stun briefly. Combo multiplier. The score is the result (higher is better).
- **California: "Bear Run" (T).** An endless runner: the California grizzly runs right. Tap to jump, and double tap to double jump. Jump over cacti, rocks and logs, and collect gold poppies and stars. It speeds up over time. The distance plus pickups is the score (higher is better). Background: hills, a sunset and a red star.
- **Create = flag creator (C).** A flag canvas at 3:2, drawn as SVG. Pick a background (solid colour or a stripes layout: horizontal 2/3/5/13 stripes, vertical tricolour, a diagonal band, a canton, a nordic cross). Add shapes (star, circle, rectangle bar, triangle, diamond, sun, and text for the state name), pick their colours from a palette (12–16 kid-friendly colours), and move, resize and rotate them by touch (a selected shape shows handles; also pinch). Bring to front or back, duplicate, delete, undo/redo.
  - Name your state (text input, max 20 characters).
  - Save to "My flags" (store.saveFlag with `{ id, name, data, thumb }`, where `data` is a serializable JSON shape list and `thumb` a small PNG data URL ≤ 15 KB or an SVG string).
  - The gallery screen shows thumbnails with Edit and Delete (with confirm). Saving gives a stamp animation plus `sfx('save')`.
  - The first save of each new flag gives +50 coins (`fx.coinBurst`).
  - Everything fits at iPad and iPhone sizes, with the tool palette docked bottom (portrait) or left (landscape).

## Quality checklist before saying done
- No console errors. Test the screen end to end at 820×1180, 1180×820 and 390×844.
- Take a screenshot of each main state into `dev/shots/<LETTER>-*.png`. The integrator posts them.
- Report back: what's done, which files you touched, anything you couldn't do, and any change you need in a shared file.
