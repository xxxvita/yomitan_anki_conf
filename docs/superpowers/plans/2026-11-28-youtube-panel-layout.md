# YouTube Panel Layout (design round 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **2026-11-29:** полоса плашек под плеером (`YtPlateBand`) снята после живой проверки владельца, см. раздел «Правка по живой проверке» в спеке. Задачи про полосу ниже описывают отменённый дизайн.

**Goal:** Put the useful payload (EN/RU plates and the track) right under YouTube's player, move the copy's top-bar controls into a collapsed left menu, and show plates over the video in YouTube's full screen, all without editing the verbatim copy.

**Architecture:** The copy stays byte-identical. YouTube-only differences are build-time patches: exact find/replace edits and whole-module replacements, applied by an esbuild plugin. The build fails when a patch no longer matches. Layer components (`YtRail`, `YtPlateSlot`, `YtPlateBand`) live in `flib-youtube/src/yt/`. A `data-yt-fs` flag on `#flib-yt-root` switches the layout between normal mode and YouTube's full screen (`<html>` is the fullscreen element on youtube.com).

**Tech Stack:** TypeScript/TSX (React 18 copy), esbuild, vitest (`flib-youtube/vitest.config.ts`), Playwright offline stand (Chrome for Testing 149).

**Spec:** `docs/superpowers/specs/2026-11-28-youtube-panel-layout-design.md`. Base spec: `docs/superpowers/specs/2026-11-27-youtube-panel-beta1-design.md`.

## Global Constraints

- `vendor/flib-site/` is never edited by hand. `node dev/flib-site-sync.js --check` must print identical.
- Every patch has: a copy file path relative to `vendor/flib-site/web/src`, an exact `find` string that occurs exactly once, `replace`, and a one-line `why` naming the spec item. Zero or several matches fail the build, and the error names the patch and the file.
- Every new JS/TS file carries the repo's GPL-3.0-or-later header (eslint-plugin-header).
- Layer storage keys use the `flibYt:` prefix only (background storage actions accept nothing else).
- The left menu's collapsed state key is `flibYt:railCollapsed`, default collapsed. The pending route key is `flibYt:pendingRoute`, valid for 120 s and only for its own video id.
- Route clip entry is `/player?v=<id>&rp=<puzzle>` with `rp === 'youtube::' + id` (`player/route-events/route-mode.ts`, `site/cabinet/route/day-model.ts:208`).
- YouTube full screen = `document.fullscreenElement` non-null and containing `#movie_player`. The copy's ⛶ / F go through YouTube's own fullscreen button (`.ytp-fullscreen-button`), clicked by the MAIN-world bridge.
- Run the stand only as: `PW_DISABLE_TS_ESM=1 bwrap --dev-bind / / --unshare-net npx playwright test -c playwright.flib-youtube.config.js`. Never contact 127.0.0.1:8765/8777. No broad `pkill`.
- Commits: stage files by name. The message ends with exactly `Claude-Session: https://claude.ai/code/session_01SB7EQ7SYtfvh46DQa89BsG`. No Co-Authored-By trailer (owner rule).
- Never touch `HANDOFF*.md`, `.claude/`, `dev/card-shot/`, `docs/HANDOFF.md`.
- Public texts never name "Chad" or "LingQ".

## Review Focus

1. **Two-line plates in the band.** EN and RU both wrap to two lines. Their rectangles must not intersect, and the track must stay below the band. The band must not shrink between cues, so the track does not jump. → test in Task 5.
2. **Esc out of full screen.** Esc exits YouTube's full screen without our button. `data-yt-fs` must go, plates must return to the band, YouTube's bar must be visible again, and our panel must be back in flow. → test in Task 6.
3. **A stale or foreign pending route.** «Мой маршрут» stored a pending route, then the user went to a different video or came back after more than 120 s. The copy must open without `rp`. → unit test in Task 4.
4. **Z in full screen.** The panel hides, YouTube's bottom bar comes back, and plates drop to the area above YouTube's bar. Z again restores everything. → test in Task 6.
5. **Mode switch from the collapsed rail.** «Скрыть» removes both plates, EN+RU shows RU, and the active button shows `aria-pressed="true"`. Mode switches made while the route first-pass gate is active still go through `requestMode` (the copy's gate), not a direct `setMode`. → test in Task 3.

---

### Task 1: Build-time patch mechanism

**Files:**

- Create: `flib-youtube/patches/index.mjs` (the patch list; empty array plus the type JSDoc in this task)
- Create: `dev/flib-youtube-patches.js` (`applyPatches`, `createPatchPlugin`)
- Modify: `dev/build-flib-youtube.js` (add the patch plugin to the panel build AND the parity harness build, before `createPanelPlugin`)
- Test: `test/dev/flib-youtube-patches.test.js` (root vitest picks up `test/**`; check `vitest.config.js` include and put it where the root config runs it)

**Interfaces:**

- Produces:

  - `export type Patch = {file: string, find: string, replace: string, why: string}`, as JSDoc typedef in `dev/flib-youtube-patches.js`.
  - `export type ModuleSwap = {file: string, with: string, why: string}`: `file` is relative to `vendor/flib-site/web/src`; `with` is an absolute path or a path relative to the repo.
  - `flib-youtube/patches/index.mjs` exports `patches: Patch[]` and `swaps: ModuleSwap[]`.
  - `applyPatches(file: string, text: string, patches: Patch[]): string` throws `Error` whose message contains the patch's `why`, its `file`, and the match count, when the count ≠ 1.
  - `createPatchPlugin({siteSrc: string, patches: Patch[], swaps: ModuleSwap[]}): import('esbuild').Plugin`. It patches `.ts/.tsx` files under `siteSrc` in `onLoad` and redirects swapped modules in `onResolve`. Both a relative import of the swapped file from inside the copy and a `flib-site/...` alias import resolve to `with`. At `onEnd` it fails the build if any patch or swap was never applied (a file that was never loaded = a stale patch).

- [ ] **Step 1: Write failing tests.** `applyPatches` replaces a single match. It throws on 0 matches and on 2 matches, and the message includes `why` and `file`. It leaves files that no patch names untouched. The plugin test builds a tiny tree with esbuild into memory (`write:false`): a swapped module is replaced; an unused patch fails the build with its `why`.
- [ ] **Step 2: Run** `npx vitest run test/dev/flib-youtube-patches.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `dev/flib-youtube-patches.js` and the empty `flib-youtube/patches/index.mjs`. Wire the plugin into both builds in `dev/build-flib-youtube.js`. It must come first in `plugins`, because esbuild runs the first matching `onLoad`, and the CSS `onLoad` of the panel plugin filters only `.css`.
- [ ] **Step 4: Run** the new test, `npm run test:flib-youtube`, and `node dev/build-flib-youtube.js && node dev/build-flib-youtube.js --parity`. Expected: PASS, and both builds succeed with no patches.
- [ ] **Step 5: Add one line** in `BUILDING.md` under the flib-youtube section: YouTube-only changes are build patches in `flib-youtube/patches/`, the copy stays verbatim, and a sync that breaks a patch fails the build.
- [ ] **Step 6: Commit** `feat(flib-youtube): build-time patches over the verbatim copy`.

### Task 2: YouTube full screen and the `data-yt-fs` flag

**Files:**

- Modify: `flib-youtube/src/bridge/protocol.ts` (command `{name: 'fullscreen'}`: validator and union)
- Modify: `flib-youtube/src/bridge/main-world.ts` (on `fullscreen`, click `#movie_player .ytp-fullscreen-button`; if there is none, call `document.documentElement.requestFullscreen()`; when already in full screen, `document.exitFullscreen()`)
- Modify: `flib-youtube/src/env/fullscreen.ts` (for `.fs-root`, send the bridge command and return a promise that never settles, as the refused-request path already does; keep the `isSource` contract)
- Create: `flib-youtube/src/fs-flag.ts` (`trackYoutubeFullscreen`)
- Modify: `flib-youtube/src/entry.tsx` (install the flag tracker with the container; stop it on unmount/stop)
- Modify: `test/flib-youtube/stand/watch.html` (a `.ytp-fullscreen-button` inside `#movie_player`'s `.ytp-chrome-bottom` that toggles `document.documentElement.requestFullscreen()`; the page F key does the same with `<html>`, not `#movie_player`)
- Modify: `test/playwright/flib-youtube.spec.js` (rewrite the "F twice" test)
- Test: `flib-youtube/src/__tests__/fs-flag.test.ts`, plus extensions of the existing protocol and fullscreen tests

**Interfaces:**

- Produces:

  - `trackYoutubeFullscreen(container: HTMLElement, doc: Document): () => void`. It sets `container.dataset.ytFs = ''` while `doc.fullscreenElement` contains `#movie_player`, removes it otherwise, and re-evaluates on `fullscreenchange`.
  - Bridge command name `'fullscreen'`.

- [ ] **Step 1: Write failing unit tests.**
  - `parseCommand({name:'fullscreen'})` returns the command.
  - The fullscreen redirect sends `{name:'fullscreen'}` for `.fs-root` and never calls the original `requestFullscreen` on it.
  - `trackYoutubeFullscreen` sets the flag when `fullscreenElement` is `<html>` and clears it on exit; with `fullscreenElement` = an element not containing `#movie_player`, there is no flag.
- [ ] **Step 2: Run** `npm run test:flib-youtube`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the protocol command, the main-world handler, the redirect change, `fs-flag.ts`, and the entry wiring. The main-world click must happen synchronously on receipt of the message: the user's activation from the keydown/click is still valid, because it is per window.
- [ ] **Step 4: Update the stand.** Change `watch.html` as listed above. Rewrite the stand test as follows:
  - F twice gives `document.fullscreenElement === document.documentElement`, then `null`;
  - the panel's `[data-testid="cb-fs-btn"]` gives `<html>` too;
  - `#flib-yt-root` has `data-yt-fs` exactly while in full screen;
  - `history.length` is unchanged.
- [ ] **Step 5: Run** the unit tests and the stand. Expected: PASS (all stand tests).
- [ ] **Step 6: Commit** `feat(flib-youtube): full screen is YouTube's own; the layer flags it`.

### Task 3: Left menu `YtRail`; no top bar or progress strip in normal mode

**Files:**

- Create: `flib-youtube/src/yt/YtRail.tsx`, `flib-youtube/src/yt/yt-rail.css`
- Modify: `flib-youtube/patches/index.mjs`:
  - swap `player/components/LeftRail.tsx` → `flib-youtube/src/yt/YtRail.tsx`;
  - patch `pages/PlayerPage.tsx` so that `<LeftRail drawerOpen={railDrawer} onDrawerClose={closeRailDrawer} />` also passes the props below.
- Modify: `flib-youtube/src/layer.css` (`#flib-yt-root:not([data-yt-fs])` hides `.video-topbar` and `.controls-bar`; write it in the already-scoped form that layer.css uses for rules naming the container itself)
- Test: `flib-youtube/src/yt/__tests__/YtRail.test.tsx`, plus a stand test

**Interfaces:**

- Consumes: patch types from Task 1.
- Produces: `YtRail` props. These are a superset of `LeftRailProps`, so the unpatched call still type-checks:
  ```ts
  type YtRailProps = {
    drawerOpen?: boolean;
    onDrawerClose?: () => void;
    mode?: SubtitleMode;
    modes?: Array<{ value: SubtitleMode; label: string; testId: string }>;
    onMode?: (m: SubtitleMode) => void;
    chatOpen?: boolean;
    onToggleChat?: () => void;
    settingsOpen?: boolean;
    onToggleSettings?: () => void;
    onMyRoute?: () => void; // wired in Task 4; until then the item is rendered disabled
  };
  ```
- The patch passes:

  - `mode={shownMode}`;
  - `modes={SUBTITLE_MODE_OPTIONS.map(m => ({value: m.value, label: t(m.labelKey), testId: 'rail-' + TOPBAR_MODE_TESTID[m.value]}))}`;
  - `onMode={requestMode}`;
  - `chatOpen={videoChat.state.open}` and `onToggleChat={videoChat.toggleOpen}`;
  - `settingsOpen={drawerOpen}` and `onToggleSettings={() => setDrawerOpen(o => !o)}`.

  Check that each name is in scope at the `<LeftRail` line. If one is declared after it, the patch must move only the JSX call site, never the declarations.

- Test ids: `left-rail` (kept), `rail-my-route`, `rail-<topbar mode testid>` per mode, `rail-chat`, `rail-settings`, `rail-collapse`.

- [ ] **Step 1: Write failing unit tests** (testing-library, as `mount.test.tsx` does).
  - Default collapsed: the root has class `mini`.
  - The collapsed state persists through `localStorage` key `flibYt:railCollapsed`; the layer's storage shim maps it.
  - Each mode button calls `onMode` with its value and has `aria-pressed` equal to `mode === value`.
  - Chat and settings call their handlers and show `is-active` / `aria-pressed` from the props.
  - No «Главная», «Уведомления» or «Улучшенные субтитры» items.
  - Collapsed items have `title` set to their label.
- [ ] **Step 2: Run** `npm run test:flib-youtube`. Expected: FAIL.
- [ ] **Step 3: Implement** `YtRail` with the copy's rail markup classes (`cab plv2`, `pl-rail`, `pl-nav`, `pl-ic`, `pl-l`, `pl-collapse`), so `player-v2.css` and the Dusk tokens style it in all four themes.
  - Icons: the route icon from `site/cabinet/cab-icons` (`CabI.route`), chat 💬, settings ⚙.
  - Mode badges: «EN», «EN+RU», «⦸».
  - Put only additions in `yt-rail.css` (badge text, active state).
  - Add the swap, the PlayerPage patch, and the layer.css rule.
- [ ] **Step 4: Write the stand test** «normal mode: no top bar or progress strip; collapsed rail switches modes, chat and settings».
  - `.video-topbar` and `.controls-bar` are not visible.
  - `[data-testid="left-rail"]` is visible and collapsed.
  - Clicking `rail-…-l2l1` shows `.subtitle-l1` during a cue; «⦸» removes both plates; clicking EN gives one plate.
  - `rail-settings` opens `.settings-drawer`; `rail-chat` opens `.video-chat-panel`.
- [ ] **Step 5: Run** the unit tests, the stand, and the parity spec. Expected: PASS. Parity also builds with the patches.
- [ ] **Step 6: Commit** `feat(flib-youtube): collapsed left menu holds the subtitle modes, chat and settings`.

### Task 4: «Мой маршрут» opens the route clip in this YouTube tab

**Files:**

- Create: `flib-youtube/src/yt/my-route.ts` (`openMyRoute`, `takePendingRoute`)
- Modify: `flib-youtube/src/yt/YtRail.tsx` (enable the item; busy and error states)
- Modify: `flib-youtube/patches/index.mjs` (if PlayerPage must pass `onMyRoute`, add it to the Task 3 patch; prefer YtRail calling `openMyRoute` itself with an injected `navigate` from context or a module setter that `entry.tsx` installs)
- Modify: `flib-youtube/src/entry.tsx` (`playerEntry` / mount uses `takePendingRoute(videoId)` to add `rp`; a same-video request remounts with `rp`)
- Modify: `test/playwright/flib-youtube-stand-util.js` and `test/flib-youtube/stand/fixtures/route-state.json` (stub `GET https://flib.club/api/me/route/state`)
- Test: `flib-youtube/src/yt/__tests__/my-route.test.ts`, plus a stand test

**Interfaces:**

- Consumes: `fetchRouteState` from `flib-site/site/cabinet/route/use-route-state`; `RouteState.current_puzzle_id`.
- Produces:

  - `openMyRoute(deps: {currentVideoId: string | null, fetchState: () => Promise<{result: ApiResult<RouteState>}>, go: (url: string) => void, remountWithRoute: (rp: string) => void, openSite: (path: string) => void, setPending: (p: {videoId: string, rp: string, at: number}) => void, now: () => number}): Promise<'navigated' | 'remounted' | 'site' | 'error'>`. The logic:
    - `current_puzzle_id` matches `/^youtube::([\w-]{11})$/` and the id differs from `currentVideoId` → `setPending` and `go('https://www.youtube.com/watch?v=' + id)`;
    - the same id → `remountWithRoute(rp)`;
    - not ok, no route, or another kind of puzzle → `openSite('/app/route')`, but only on a 401/403 or a missing route;
    - a network or 5xx error → `'error'` with no navigation.
  - `takePendingRoute(videoId: string, read: () => unknown, clear: () => void, now: number): string | null`. It returns `rp` only when the stored value is well-formed, has the same video id, and is at most 120 000 ms old. It always clears the stored value.

- [ ] **Step 1: Write failing unit tests.** Cover every branch of `openMyRoute`. For `takePendingRoute`, cover: a match; another video gives null; 120 001 ms gives null; malformed JSON gives null; it clears in all cases.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** `go` is `location.assign` (a full load, so the layer remounts cleanly). The host literal for youtube.com comes from `flib-youtube/src/constants.ts` (add it there if absent).
- [ ] **Step 4: Write the stand test.** With a stub route state of `current_puzzle_id: 'youtube::stndClipB02'` on clip A, clicking `rail-my-route` lands on `watch?v=stndClipB02`, and the copy is in route mode. Assert by a route-only node, e.g. `[data-testid="route-resume"]` or the route vote placement. Pick an observable that exists in the stand, and say which one in the report.
- [ ] **Step 5: Run** the unit tests and the stand. Expected: PASS.
- [ ] **Step 6: Commit** `feat(flib-youtube): «Мой маршрут» opens the route clip in the same tab`.

### Task 5: Plates in a band under the player (normal mode)

**Files:**

- Create: `flib-youtube/src/yt/PlateSlot.tsx` (`YtPlateBand`, `YtPlateSlot`, and a small context or module store holding the band node)
- Create: `flib-youtube/src/yt/plates.css`
- Modify: `flib-youtube/patches/index.mjs`. Patch `pages/PlayerPage.tsx`:
  - wrap the `<SubtitleOverlay … />` line and the `<SubtitleL1Overlay … />` line in `<YtPlateSlot>…</YtPlateSlot>` (one patch over both lines, which are adjacent);
  - insert `<YtPlateBand />` right after the closing `</PlayerRoot>`;
  - add the import line.
- Test: `flib-youtube/src/yt/__tests__/PlateSlot.test.tsx`, plus stand tests

**Interfaces:**

- Consumes: the `data-yt-fs` flag from Task 2. `YtPlateSlot` reads it through `useSyncExternalStore` over a MutationObserver on `#flib-yt-root`'s `data-yt-fs` attribute.
- Produces:

  - `YtPlateBand(): JSX.Element` renders `<div className="flib-yt-plates" data-testid="yt-plate-band" onMouseDownCapture={stop}>` and registers its node.
  - `YtPlateSlot({children}): JSX.Element | null`. Without the flag and with a band node, it returns `createPortal(children, bandNode)`; otherwise it returns `children` in place.

- [ ] **Step 1: Write failing unit tests.**
  - Without the flag, children render inside the band.
  - With the flag, they render in place.
  - Toggling the flag moves them without unmounting state that the copy keeps outside the plates. Assert that the plate node is re-created in the new parent and that the words stay clickable.
  - A mousedown inside the band does not reach a child's `onMouseDown`, but a click does.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** In `plates.css`, inside `.flib-yt-plates`:

  - `display: flex; flex-direction: column; align-items: center; gap: 6px;` plus padding;
  - `.subtitle-overlay` gets `position: static !important; left/top/right/bottom/transform: auto !important; max-width: 90%`;
  - `min-height` holds one EN line plus one RU line in `l2l1`, or one EN line in `l2`. Derive it from the copy's plate font-size and padding variables. Don't hard-code px if the copy exposes variables.

  Write the patches. If the band and the slot need the copy's `t()` or anything else, import from `flib-site/...`.

- [ ] **Step 4: Write stand tests.** In normal mode, with a cue active in EN+RU:
  - the band is below `#movie_player`'s bottom and above `[data-workspace-bar]`'s top;
  - EN's rect is above RU's and they don't intersect;
  - with the existing two-line fixture cue (stand screenshot 14 used one), the rects still don't intersect and the track top doesn't change between a two-line cue and the next cue (± 1 px);
  - a word click still opens the word window.
- [ ] **Step 5: Run** the unit tests, the stand, and parity. Expected: PASS.
- [ ] **Step 6: Commit** `feat(flib-youtube): EN/RU plates sit under the player, EN above RU`.

### Task 6: Full-screen layout: panel at the bottom, plates above it, Z

**Files:**

- Modify: `flib-youtube/src/layer.css` and `flib-youtube/src/yt/plates.css` (rules under `[data-yt-fs]`)
- Modify: `flib-youtube/src/stage.ts` (with the flag: the stage covers the whole player, with no control-bar gap, and its bottom is the top of our panel when the panel is shown, or the top of YouTube's bar when it is hidden; it measures `.player-page`'s fixed panel with the ResizeObserver it already has)
- Create: `flib-youtube/src/yt/fs-chrome.ts` (`syncYoutubeChrome`: sets `document.documentElement.dataset.flibYtFsPanel` while in full screen with our panel shown; one tiny unscoped stylesheet the layer injects hides `.ytp-chrome-bottom` under that attribute. Write it so the CSS scoper never touches it, e.g. a `<style>` element the layer owns and removes on stop)
- Modify: `flib-youtube/src/entry.tsx` (start and stop `syncYoutubeChrome`)
- Modify: `docs/AMO_SUBMISSION_NOTES.md` and `PRIVACY.md` only if they describe the beta's full screen or plate placement (the live checklist in the PR body is updated by the controller at the end)
- Test: `flib-youtube/src/__tests__/stage.test.ts`, `flib-youtube/src/yt/__tests__/fs-chrome.test.ts`, plus stand tests

**Interfaces:**

- Consumes: the flag (Task 2), the band and slot (Task 5), the copy's `timelineCollapsed`. "Panel shown" = `[data-workspace-bar]` exists in the container.
- Produces:

  - `syncYoutubeChrome(container: HTMLElement, doc: Document): () => void`.
  - With `data-yt-fs`: `.player-page` minus the rail is `position: fixed; left:0; right:0; bottom:0`. `.controls-bar` is visible, `.video-topbar` and `[data-testid="left-rail"]` are hidden, and the plates are stacked at the bottom of the stage's `.overlay`, EN above RU.

- [ ] **Step 1: Write failing unit tests.**
  - `stage.test.ts`: with the flag and a panel of height 300 on a viewport-sized player, the stage height is the player height − 300; with the panel collapsed, it is the player height − YouTube's bar.
  - `fs-chrome`: the attribute is set only with flag + panel, removed on exit and on stop, and the style element is removed on stop.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the CSS, `stage.ts`, `fs-chrome.ts` and the entry wiring.
- [ ] **Step 4: Write stand tests.** After YouTube's fullscreen button:
  - the panel is fixed at the viewport bottom;
  - `.controls-bar` is visible;
  - the plates are visible over the video, above the panel's top, EN above RU, not intersecting;
  - `.ytp-chrome-bottom` is hidden.
  - Press Z: the workspace bar is gone, `.ytp-chrome-bottom` is visible, and the plates' bottom is now above YouTube's bar and lower than before. Press Z again: everything is back.
  - Press Esc (`page.keyboard.press('Escape')` with full screen, or `document.exitFullscreen()` if the browser keeps the key): there is no `data-yt-fs`, the plates are back in the band, `.ytp-chrome-bottom` is visible, and the panel is back in flow.
- [ ] **Step 5: Run** all unit tests, the stand, parity, `node dev/flib-site-sync.js --check`, and `npm test`. Expected: PASS. Write the `npm test` output to a file and gate the commit on its exit code.
- [ ] **Step 6: Commit** `feat(flib-youtube): full screen shows the plates over the video above the panel`.
