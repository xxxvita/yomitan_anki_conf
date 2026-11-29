/*
 * Copyright (C) 2023-2025  Yomitan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */
/**
 * Build-time changes of the YouTube panel over the verbatim copy in vendor/flib-site
 * (dev/flib-youtube-patches.js applies them; a patch that no longer matches fails the build).
 */

/** @type {import('../../dev/flib-youtube-patches.js').Patch[]} */
export const patches = [
    {
        file: 'pages/PlayerPage.tsx',
        find: '<LeftRail drawerOpen={railDrawer} onDrawerClose={closeRailDrawer} />',
        replace: `<LeftRail drawerOpen={railDrawer} onDrawerClose={closeRailDrawer}
        mode={shownMode}
        modes={SUBTITLE_MODE_OPTIONS.map(m => ({value: m.value, label: t(m.labelKey), testId: 'rail-' + TOPBAR_MODE_TESTID[m.value]}))}
        onMode={requestMode}
        chatOpen={videoChat.state.open} onToggleChat={videoChat.toggleOpen}
        settingsOpen={drawerOpen} onToggleSettings={() => setDrawerOpen(o => !o)}
        onTranslate={() => doTranslate(translateSelection, { flipMode: true })}
        translateDisabled={translateDisabled} translateTitle={translateTitle} translatePlural={translatePlural}
        abOn={ws.looping} onToggleAB={() => (ws.looping ? ws.stopLoop() : ws.setABLoop(ws.rangeStart, ws.rangeEnd))}
        shadowOn={shadowState.active} onToggleShadow={onToggleShadow}
        onFit={() => ws.fitToRange()} variant={variant} />`,
        requires: ['LeftRail', 'railDrawer', 'closeRailDrawer', 'shownMode', 'SUBTITLE_MODE_OPTIONS', 'TOPBAR_MODE_TESTID', 't', 'requestMode', 'videoChat', 'drawerOpen', 'setDrawerOpen', 'doTranslate', 'translateSelection', 'translateDisabled', 'translateTitle', 'translatePlural', 'ws', 'shadowState', 'onToggleShadow', 'variant'],
        why: 'the left menu of the YouTube panel carries the subtitle modes, chat and settings (the top bar is hidden) and the button row\'s Перевести, A-B, Шадоуинг and Fit (the row is hidden in normal mode): the same handlers and state PlayerPage gives the row (WorkspacePanel: onTranslate, onToggleLoop, shadowActive/onToggleShadow; its onFitToRange is ws.fitToRange) and the theme variant (the menu is outside .player-page, where usePlayerTheme puts the variables)',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: `          <SubtitleOverlay cues={cues} activeIndex={activeIndex} mode={shownMode} suppressed={inMuteRegion} onWordClick={onSubtitleWordClick} onPlateContextMenu={gateRuHidden ? undefined : (x, y) => openTranslateMenu(activeIndex, x, y)} onTranslateLine={gateRuHidden ? undefined : () => onTranslateLine(activeIndex, 'plate')} translateBusy={plateTranslateBusy} showCapsule={!gateRuHidden && plateShowCapsule} blur={gateBlur} onWordsRevealed={onWordsRevealed} />
          <SubtitleL1Overlay cues={cues} activeIndex={activeIndex} mode={shownMode} suppressed={inMuteRegion} ruByIndex={translatedRu} revealedByIndex={revealedByIndex} ruHidden={gateRuHidden} />`,
        replace: `          <YtPlateSlot mode={shownMode}>
          <SubtitleOverlay cues={cues} activeIndex={activeIndex} mode={shownMode} suppressed={inMuteRegion} onWordClick={onSubtitleWordClick} onPlateContextMenu={gateRuHidden ? undefined : (x, y) => openTranslateMenu(activeIndex, x, y)} onTranslateLine={gateRuHidden ? undefined : () => onTranslateLine(activeIndex, 'plate')} translateBusy={plateTranslateBusy} showCapsule={!gateRuHidden && plateShowCapsule} blur={gateBlur} onWordsRevealed={onWordsRevealed} />
          <SubtitleL1Overlay cues={cues} activeIndex={activeIndex} mode={shownMode} suppressed={inMuteRegion} ruByIndex={translatedRu} revealedByIndex={revealedByIndex} ruHidden={gateRuHidden} />
          </YtPlateSlot>`,
        requires: ['SubtitleOverlay', 'SubtitleL1Overlay', 'cues', 'activeIndex', 'shownMode', 'inMuteRegion', 'onSubtitleWordClick', 'gateRuHidden', 'openTranslateMenu', 'onTranslateLine', 'plateTranslateBusy', 'plateShowCapsule', 'gateBlur', 'onWordsRevealed', 'translatedRu', 'revealedByIndex'],
        why: 'in YouTube full screen the plates stand in one column above our panel; otherwise in place, as on the site',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "import { LeftRail } from '../player/components/LeftRail'\n",
        replace: "import { LeftRail } from '../player/components/LeftRail'\nimport { YtPlateSlot } from '../../../../../flib-youtube/src/yt/PlateSlot'\n",
        requires: ['LeftRail'],
        why: 'import of the plate slot',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `          const yTop = Math.min(d.y0, d.y1) - bar.top;
          const yBot = Math.max(d.y0, d.y1) - bar.top;`,
        replace: `          const ytS = ytLocalScale(barRef.current);
          const yTop = (Math.min(d.y0, d.y1) - bar.top) / ytS;
          const yBot = (Math.max(d.y0, d.y1) - bar.top) / ytS;`,
        requires: ['barRef'],
        why: 'the timeline fitted under the player is zoomed: the «G»-drag rectangle (viewport px) is compared with the track bands (the bar\'s own px), so it is divided by the zoom (1 on the site)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `          const yTop   = Math.min(gDragRect.y0, gDragRect.y1) - bar.top;
          const yBot   = Math.max(gDragRect.y0, gDragRect.y1) - bar.top;`,
        replace: `          const ytS = ytLocalScale(barRef.current);
          const yTop   = (Math.min(gDragRect.y0, gDragRect.y1) - bar.top) / ytS;
          const yBot   = (Math.max(gDragRect.y0, gDragRect.y1) - bar.top) / ytS;`,
        requires: ['barRef'],
        why: 'the live «G»-drag rectangle: the same conversion as on release (zoomed timeline under the player)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "import { rectToTracks } from './track-selection';\n",
        replace: "import { rectToTracks } from './track-selection';\nimport { localScale as ytLocalScale } from '../../../../../../flib-youtube/src/yt/fit-math';\n",
        why: 'import of the zoom of the fitted timeline (viewport px per px of the bar)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>",
        replace: "      <div data-yt-transport-row=\"\" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>",
        why: 'the button row under the timeline (transport, zoom, Fit, time, Шадоуинг, Перевести, Диктант, Пазлы, A-B, Закрыть) gets a name: layer.css hides it in normal mode (its Перевести, A-B, Шадоуинг and Fit are in the left menu), full screen keeps it',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "          if (!stale) showToast(res.kind === '429'\n            ? `Слишком часто — попробуйте через ${res.retryAfterSec} с`\n            : `Переводчик занят — попробуйте через ${res.retryAfterSec} с`)",
        replace: "          showToast(ytTranslateText(res.kind === '429' ? 'translateBusy429' : 'translateBusy503', { s: res.retryAfterSec }))",
        why: 'every failed «Перевести» says so on youtube.com: the busy toast (429/503) shows even when the answer is stale, in the copy\'s locale (the layer\'s texts, the copy\'s Russian wording)',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "dispatchTranslate({ type: 'forbidden' }); console.warn('[translate] forbidden — оператору выдать allow_youtube_translate на tpk BFF'); break",
        replace: "dispatchTranslate({ type: 'forbidden' }); showToast(ytTranslateText('translateUnavailable')); console.warn('[translate] forbidden — оператору выдать allow_youtube_translate на tpk BFF'); break",
        requires: ['showToast'],
        why: 'a forbidden «Перевести» shows a toast with the copy\'s own wording (its pill title for this state) instead of a console line only',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "dispatchTranslate({ type: 'error' }); console.warn('[translate] error'); break",
        replace: "dispatchTranslate({ type: 'error' }); showToast((res as { message?: string }).message ?? ytTranslateText('translateUnavailable')); console.warn('[translate] error'); break",
        requires: ['showToast'],
        why: 'a failed «Перевести» shows a toast instead of a console line only: the reason the layer\'s translate-api.ts gives (monthly AI limit, no personal key, key refused) or the copy\'s «Перевод сейчас недоступен»',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "            if (win.truncatedCount > 0) {\n              showToast(`Переведены первые ${win.includedIdx.length} из ${win.includedIdx.length + win.truncatedCount} блоков`)\n            }",
        replace: "            {\n              const ytNote = ytTranslateNote(res, win.truncatedCount)\n              if (ytNote !== null) { if (ytNote !== '') showToast(ytNote) }\n              else if (win.truncatedCount > 0) showToast(`Переведены первые ${win.includedIdx.length} из ${win.includedIdx.length + win.truncatedCount} блоков`)\n            }",
        why: 'one toast for an incomplete «Перевести» on youtube.com (still for a fresh answer only): how many lines were translated, and why not all: the 20-line cap, the 2-minute A-B cut (the copy\'s truncatedCount), the reason the background stopped with a rate limit\'s wait; a result of the site\'s module keeps the copy\'s own toast',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "import { translateWindow, type TranslateResult } from '../player/translate-api'\n",
        replace: "import { translateWindow, type TranslateResult } from '../player/translate-api'\nimport { ytTranslateNote, ytTranslateText } from '../../../../../flib-youtube/src/yt/translate-api'\n",
        why: 'import of the layer\'s translation texts and the note of an incomplete translation (the same module the swap gives as ../player/translate-api in the panel build)',
    },
    {
        file: 'player/hooks/useClearSelectionOutsidePlates.ts',
        find: "        if (ae?.tagName === 'IFRAME') {",
        replace: "        if (ae?.tagName === 'IFRAME' && ae.closest('#flib-yt-root') !== null) {",
        builds: ['panel'],
        why: 'on youtube.com the focused iframe after a window blur is not a player of ours (YouTube plays in a <video>) but a foreign one, Yomitan\'s card: blurring it tore the focus out of the card\'s fields, so F turned on YouTube\'s full screen and letters were not typed; only an iframe inside the panel is blurred (none on YouTube)',
    },
];

/** @type {import('../../dev/flib-youtube-patches.js').ModuleSwap[]} */
export const swaps = [
    {
        file: 'player/translate-api.ts',
        with: 'flib-youtube/src/yt/translate-api.ts',
        builds: ['panel'],
        why: 'on youtube.com «Перевести» translates through the extension\'s background with the personal key (flibYoutubeTranslateLines: sentence cache, gateway chat completions), not the site\'s BFF; the parity build keeps the site\'s module (its harness has no extension background)',
    },
    {
        file: 'player/components/LeftRail.tsx',
        with: 'flib-youtube/src/yt/YtRail.tsx',
        why: 'the left menu of the YouTube panel has other items than the site\'s (no home, notifications): a quick panel and the sheet «Все функции» with the subtitle mode, Перевести, A-B, Шадоуинг, Fit, my route, chat and settings',
    },
];
