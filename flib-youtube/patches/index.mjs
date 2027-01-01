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

/**
 * The menu's «A-B» (the hidden row's A-B button: the copy's loop off, or on over the current [A, B]) and the key A
 * (spec «Клавиша A и понятные ошибки перевода» item 1) run this one expression in PlayerPage.
 */
const TOGGLE_AB = '() => (ws.looping ? ws.stopLoop() : ws.setABLoop(ws.rangeStart, ws.rangeEnd))';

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
        abOn={ws.looping} onToggleAB={${TOGGLE_AB}}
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
    // No AUD lane in the extension (spec «Дорожки AUD в расширении нет», owner 2026-11-30): the timeline has one
    // lane, SUB, taller by AUD's height (normal mode and full screen); the site keeps both. The lane model is
    // flib-youtube/src/yt/lanes.ts.
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: '  const theme = useMemo(() => buildDuskPlayerTheme(variant), [variant])',
        replace: '  const theme = useMemo(() => ytSubOnlyTheme(buildDuskPlayerTheme(variant)), [variant])',
        requires: ['useMemo', 'buildDuskPlayerTheme', 'variant'],
        builds: ['panel'],
        why: 'no AUD lane: the SUB lane (bar.height) and its boxes (cueBlocks.height, tracks.subtitles.height) are taller by what AUD took, so the panel keeps its height and the cue boxes get the room',
    },
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: "import { buildDuskPlayerTheme, type DuskVariant } from './theme/dusk'\n",
        replace: "import { buildDuskPlayerTheme, type DuskVariant } from './theme/dusk'\nimport { subOnlyTheme as ytSubOnlyTheme } from '../../../../../../flib-youtube/src/yt/lanes'\n",
        requires: ['buildDuskPlayerTheme', 'DuskVariant'],
        builds: ['panel'],
        why: 'no AUD lane: import of the theme with the taller SUB lane',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `    const audTop = th.bar.height + 6;
    const audH   = 30;
    const youTop = audTop + audH + 6;
    const youH   = 24;
    return { audTop, audH, youTop, youH };`,
        replace: `    const { audTop, audH, youTop, youH } = ytLaneBands(th.bar.height);
    return { audTop, audH, youTop, youH };`,
        requires: ['trackBands', 'th'],
        builds: ['panel'],
        why: 'no AUD lane: the bands every reader takes from trackBands (G-drag commit and live overlay, the committed selection, mute regions, the YOU lane): YOU right under SUB, and the band the copy draws its mute regions in (key M; tracks.aud is the only kind the site makes) is a thin strip at the bar\'s bottom under the SUB boxes',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: '          height: th.bar.height + 6 + 30 + (youTrackVisible ? 6 + 24 : 0) + 4,',
        replace: '          height: ytBarBoxHeight(th.bar.height, youTrackVisible),',
        requires: ['barRef'],
        builds: ['panel'],
        why: 'no AUD lane: the bar box has no room for it (with the taller SUB lane its height is the copy\'s own, so the fit under the player does not change)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `              {/* ── Track 2 · AUD (audio waveform + EN pill, locked to EN) ── */}
              <div
                title="Original audio (EN — locked for now)"`,
        replace: `              {/* flib-youtube: no AUD lane (waveform, speech groups, dub combos) */}
              {false && (<div
                title="Original audio (EN — locked for now)"`,
        requires: ['speechSegments', 'WaveformCanvas', 'groupOverlappingSegments'],
        builds: ['panel'],
        why: 'no AUD lane: its box is not rendered (start; on YouTube it held no waveform, the gateway has none, and no dub combos)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `                })()}
              </div>

              {wavePill && (`,
        replace: `                })()}
              </div>)}

              {wavePill && (`,
        requires: ['wavePill', 'waveformModeLabel'],
        builds: ['panel'],
        why: 'no AUD lane: its box is not rendered (end)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `                <TrackLabel
                  n={2}
                  top={audTop + audH / 2 - 7}
                  label="AUD"
                  audioState={muted ? 'off' : 'on'}
                  onClick={onToggleMute}
                  onContextMenu={handleCycleWaveform}
                  title={(muted
                    ? 'Звук видео выключен — клик: включить'
                    : 'Звук видео включён — клик: выключить')
                    + ' · ' + t('player.waveformHint', { mode: waveformModeLabel(waveformMode) })}
                  testid="aud-track-toggle"
                />
`,
        replace: '',
        requires: ['TrackLabel'],
        builds: ['panel'],
        why: 'no AUD lane: no «2 AUD» label in the gutter (its click muted the video, YouTube\'s own mute does that; its right-click cycled the waveform the gateway does not have)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "import { exerciseAbRange } from './exercise-workspace';\n",
        replace: "import { exerciseAbRange } from './exercise-workspace';\nimport { barBoxHeight as ytBarBoxHeight, laneBands as ytLaneBands } from '../../../../../../flib-youtube/src/yt/lanes';\n",
        requires: ['exerciseAbRange'],
        builds: ['panel'],
        why: 'no AUD lane: import of the lane bands and the bar box height',
    },
    {
        file: 'player/workspace/track-selection.ts',
        find: '    aud: touches(bands.audTop, bands.audH),',
        replace: '    aud: false, // flib-youtube: no AUD lane',
        requires: ['rectToTracks', 'touches', 'bands'],
        builds: ['panel'],
        why: 'no AUD lane: «G»-drag never selects it (its band is only where the mute regions are drawn); with no YOU lane either it selects nothing',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: '  const youTrackVisible = youTrackForceShown || hasUserResponses || hasRecordings;',
        replace: '  const youTrackVisible = false; // flib-youtube: the YOU lane is never shown in the extension',
        requires: ['youTrackVisible', 'rectToTracks'],
        builds: ['panel'],
        why: 'no YOU lane either (owner 2026-11-30): the YOU lane is never shown in the extension, its room goes to the SUB boxes; this only hides the lane (the shadowing card keeps its mic, audio and attempt list): the one flag every YOU reader takes is off (the bar box height, «G»-drag hit testing via youVisible, the lane, its separator, its gutter label, its «◉ YOU» button), even with shadow attempts, recordings or the store\'s force-show',
    },
    // The SUB boxes in two rows in normal mode (spec «Боксы реплик в две дорожки», owner 2026-11-30, designer's
    // variant C): pills alternating between two rows of the SUB lane, no text, the whole lane height clickable; full
    // screen keeps the copy's boxes. The geometry and the theme are flib-youtube/src/yt/lanes.ts (cueRowsTheme),
    // the mode is fs-store.ts, the row tones, hover and glow layer.css.
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: '  const theme = useMemo(() => ytSubOnlyTheme(buildDuskPlayerTheme(variant)), [variant])',
        replace: '  const ytFullscreen = ytUseFullscreen() // flib-youtube: the SUB boxes are in two rows in normal mode only\n  const theme = useMemo(() => ytCueRowsTheme(ytSubOnlyTheme(buildDuskPlayerTheme(variant)), ytFullscreen), [variant, ytFullscreen])',
        requires: ['useMemo', 'buildDuskPlayerTheme', 'variant'],
        builds: ['panel'],
        why: 'SUB boxes in two rows (owner 2026-11-30): in normal mode the theme gives the boxes the row height, the pill radius, no text and offsetLevel 1 (the copy\'s alternation); in YouTube\'s full screen (data-yt-fs, read through the layer\'s store, so the panel re-renders when it changes, never remounts) the theme is the AUD patch\'s one, the boxes as before',
    },
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: "import { subOnlyTheme as ytSubOnlyTheme } from '../../../../../../flib-youtube/src/yt/lanes'\n",
        replace: "import { subOnlyTheme as ytSubOnlyTheme } from '../../../../../../flib-youtube/src/yt/lanes'\nimport { cueRowsTheme as ytCueRowsTheme } from '../../../../../../flib-youtube/src/yt/lanes'\nimport { useYtFullscreen as ytUseFullscreen } from '../../../../../../flib-youtube/src/yt/fs-store'\n",
        builds: ['panel'],
        why: 'SUB boxes in two rows: import of the theme of the rows and of the full-screen state',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: '          if (th.cueBlocks.offsetLevel === 1) laneOffset = (i % 2) * (th.cueBlocks.height + 2);',
        replace: '          if (th.cueBlocks.offsetLevel === 1) laneOffset = ytCueLaneOffset(th, i); // flib-youtube: thin pills in the two halves of the lane',
        requires: ['laneOffset', 'th'],
        builds: ['panel'],
        why: 'SUB boxes in two rows: thin pills centred in the two halves of the SUB lane, odd cues BELOW the even ones (the design\'s order and proportion); the copy\'s alternation puts them a row above `tracks.subtitles.y`, over the exercise stripe and its separator, which are placed from that y',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `          return (
            <div
              key={i}
              data-cue
              onClick={(e) => { e.stopPropagation(); onCueClick?.(i, e.shiftKey, xToTime(e.clientX), e.ctrlKey); }}
              onContextMenu={onCueContextMenu ? (e) => { e.preventDefault(); e.stopPropagation(); onCueContextMenu(i, e.clientX, e.clientY); } : undefined}
`,
        replace: `          const ytHit = ytCueHitBand(th);
          return (
            <React.Fragment key={i}>
            {ytHit !== null && (
              <div
                data-yt-cue-hit=""
                aria-hidden
                onClick={(e) => { e.stopPropagation(); onCueClick?.(i, e.shiftKey, xToTime(e.clientX), e.ctrlKey); }}
                onContextMenu={onCueContextMenu ? (e) => { e.preventDefault(); e.stopPropagation(); onCueContextMenu(i, e.clientX, e.clientY); } : undefined}
                style={{ position: 'absolute', top: ytHit.top, height: ytHit.height, left: \`\${clamped.left}%\`, width: \`\${clamped.width}%\`, pointerEvents: 'auto', cursor: 'pointer' }}
              />
            )}
            <div
              key={i}
              data-cue
              data-yt-cue-row={ytHit !== null ? i % 2 : undefined}
              data-yt-cue-state={ytHit === null ? undefined : isActive ? 'on' : inRange ? 'range' : 'idle'}
              onClick={(e) => { e.stopPropagation(); onCueClick?.(i, e.shiftKey, xToTime(e.clientX), e.ctrlKey); }}
              onContextMenu={onCueContextMenu ? (e) => { e.preventDefault(); e.stopPropagation(); onCueContextMenu(i, e.clientX, e.clientY); } : undefined}
`,
        requires: ['React', 'onCueClick', 'onCueContextMenu', 'xToTime', 'clamped', 'isActive', 'inRange', 'th'],
        builds: ['panel'],
        why: 'SUB boxes in two rows (start of the box): right before each pill a transparent box over the whole SUB lane in the cue\'s time span (cueHitBand) with the pill\'s own click and right-click, so a click above or below the pill acts on the cue; the pills (z-index 1, layer.css) stay above every such box where cues overlap in time; the pill names its row and its state (idle, in A-B, current; always present, so its attributes keep their order) for layer.css (odd row tone, hover, glow). Full screen (no band): only the box, as before',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: `                : ''}
            </div>
          );
        })}

        {/* Rubber-band overlay */}`,
        replace: `                : ''}
            </div>
            </React.Fragment>
          );
        })}

        {/* Rubber-band overlay */}`,
        requires: ['React'],
        builds: ['panel'],
        why: 'SUB boxes in two rows (end of the box and its click band)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "    if (tgt.closest('[data-cue]')) return;\n    // Shadow-exercise blocks (Track 1 top stripe) own their own click",
        replace: "    if (tgt.closest('[data-cue], [data-yt-cue-hit]')) return;\n    // Shadow-exercise blocks (Track 1 top stripe) own their own click",
        builds: ['panel'],
        why: 'SUB boxes in two rows: a press on a cue\'s click band is a press on the cue, so the bar starts no rubber-band or Shift-seek there (the click then goes to the cue, as from the pill); «G»-drag still starts anywhere (its check comes first)',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "import { barBoxHeight as ytBarBoxHeight, laneBands as ytLaneBands } from '../../../../../../flib-youtube/src/yt/lanes';\n",
        replace: "import { barBoxHeight as ytBarBoxHeight, laneBands as ytLaneBands } from '../../../../../../flib-youtube/src/yt/lanes';\nimport { cueHitBand as ytCueHitBand, cueLaneOffset as ytCueLaneOffset } from '../../../../../../flib-youtube/src/yt/lanes';\n",
        builds: ['panel'],
        why: 'SUB boxes in two rows: import of the pills\' lane offset and the click band',
    },
    // No time in normal mode (spec «Тесное окно: FB открывает шторку, шкалы времени нет», owner 2026-11-30): no ruler,
    // no time row, no time tag on the playhead; the bar comes up under the panel's top padding. Full screen keeps them.
    // The theme is flib-youtube/src/yt/lanes.ts (noTimeTheme), the mode fs-store.ts (the two rows' patch reads it).
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: 'const theme = useMemo(() => ytCueRowsTheme(ytSubOnlyTheme(buildDuskPlayerTheme(variant)), ytFullscreen), [variant, ytFullscreen])',
        replace: 'const theme = useMemo(() => ytNoTimeTheme(ytCueRowsTheme(ytSubOnlyTheme(buildDuskPlayerTheme(variant)), ytFullscreen), ytFullscreen), [variant, ytFullscreen])',
        requires: ['useMemo', 'buildDuskPlayerTheme', 'variant'],
        builds: ['panel'],
        why: 'no time ruler in normal mode (owner 2026-11-30: «всё равно ничего не видно на ней — убрать время, поднять боксы»): the theme has timeRuler.visible false (the copy renders no ruler: its 18 px, its -2 margin and the 10 px gap under it leave the panel, so the bar sits right under the top padding and the fit\'s scale grows), ytNoTime (the time row patch) and a line playhead instead of the needle (no diamond, no time tag above the bar, where the ruler was); full screen (data-yt-fs through the layer\'s store) keeps the theme of the two rows\' patch',
    },
    {
        file: 'player/workspace/WorkspacePanel.tsx',
        find: "import { cueRowsTheme as ytCueRowsTheme } from '../../../../../../flib-youtube/src/yt/lanes'\n",
        replace: "import { cueRowsTheme as ytCueRowsTheme } from '../../../../../../flib-youtube/src/yt/lanes'\nimport { noTimeTheme as ytNoTimeTheme } from '../../../../../../flib-youtube/src/yt/lanes'\n",
        requires: [], // the import line only
        builds: ['panel'],
        why: 'no time ruler in normal mode: import of the theme without time',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: '      {th.bar.height > 30 && !th.timeRuler?.visible && (',
        replace: '      {th.bar.height > 30 && !th.timeRuler?.visible && ytShowsTimeRow(th) && (',
        requires: ['th'],
        builds: ['panel'],
        why: 'no time ruler in normal mode: the copy shows its time row (view start, current time, range length, zoom, view end) when the theme has no ruler; with the ruler off for the same reason (noTimeTheme\'s ytNoTime) the row stays hidden, so the freed height leaves the panel; full screen has the ruler and no row, as before',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "            position: 'absolute', top: -28,\n            left: `${tooltip.pct}%`, transform: 'translateX(-50%)',",
        replace: "            position: 'absolute', top: ytDragTooltipTop(th) ?? -28,\n            left: `${tooltip.pct}%`, transform: ytDragTooltipTop(th) === null ? 'translateX(-50%)' : 'translate(-50%, -50%)',",
        requires: ['tooltip', 'th'],
        builds: ['panel'],
        why: 'no time ruler in normal mode: the drag tooltip (the time while A, Б or the playhead is dragged) stood 28 px above the bar, over the ruler\'s band; with the band gone it would stand over the video and YouTube\'s controls, so in normal mode it is centred inside the bar, in the gap between the two rows of pills (dragTooltipTop); full screen keeps the copy\'s place',
    },
    {
        file: 'player/workspace/WorkspacePanelThemed.tsx',
        find: "import { cueHitBand as ytCueHitBand, cueLaneOffset as ytCueLaneOffset } from '../../../../../../flib-youtube/src/yt/lanes';\n",
        replace: "import { cueHitBand as ytCueHitBand, cueLaneOffset as ytCueLaneOffset } from '../../../../../../flib-youtube/src/yt/lanes';\nimport { dragTooltipTop as ytDragTooltipTop, showsTimeRow as ytShowsTimeRow } from '../../../../../../flib-youtube/src/yt/lanes';\n",
        requires: [], // the import line only
        builds: ['panel'],
        why: 'no time ruler in normal mode: import of the time row\'s check and the drag tooltip\'s place',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: '  const [timelineCollapsed, setTimelineCollapsed] = useState(prefersCoarsePointer)',
        replace: '  const [timelineCollapsed, setTimelineCollapsed] = useState(false) // flib-youtube: never starts collapsed',
        requires: ['useState'],
        builds: ['panel'],
        why: 'the panel never starts collapsed (review 2026-11-30): the site starts with the timeline collapsed on coarse pointers, and on YouTube a collapsed panel hides everything under the player (Z), with no way back without a keyboard',
    },
    {
        file: 'player/hooks/useHotkeys.ts',
        find: '  seek?: (t: number) => void\n}',
        replace: '  seek?: (t: number) => void\n  /** flib-youtube: A — the menu\'s «A-B» toggle (PlayerPage passes the same handler as the menu). */\n  onToggleAB?: () => void\n}',
        builds: ['panel'],
        why: 'key A toggles A-B (owner 2026-11-30): the hook\'s option for it',
    },
    {
        file: 'player/hooks/useHotkeys.ts',
        find: "      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {",
        replace: "      if (e.code === 'KeyA' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {\n        e.preventDefault()\n        latest.current.onToggleAB?.()\n        return\n      }\n      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {",
        requires: ['latest'],
        builds: ['panel'],
        why: 'key A toggles A-B (owner 2026-11-30): in the copy\'s own key handler, so it has the copy\'s guards (no adapter yet, typing in a field: nothing) and reaches it through the key gate (env/hotkeys.ts isPanelKey: plain A) like B, Z, S, R, in normal mode and in full screen',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: 'onToggleFullscreen: () => fsRef.current?.toggleFullscreen() })',
        replace: `onToggleFullscreen: () => fsRef.current?.toggleFullscreen(), onToggleAB: ${TOGGLE_AB} })`,
        requires: ['ws'],
        builds: ['panel'],
        why: 'key A toggles A-B (owner 2026-11-30): the same handler as the menu\'s «A-B» (TOGGLE_AB, the LeftRail props patch)',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: '<div className="player-note">Субтитры недоступны для этого видео.</div>}',
        replace: '<div className="player-note">{ytNoSubtitlesNote(videoId) ?? \'Субтитры недоступны для этого видео.\'}</div>}',
        requires: ['videoId'],
        builds: ['panel'],
        why: 'a video without an English track (owner 2026-12-27: YouTube\'s automatic translation of a Russian video was on, and the panel said «try later»): the panel says what is missing',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "import { useSubtitles",
        replace: "import { noSubtitlesNote as ytNoSubtitlesNote } from '../../../../../flib-youtube/src/env/player-captions'\nimport { useSubtitles",
        requires: [], // the import line only
        builds: ['panel'],
        why: 'import of the note for a video without an English track',
    },
    {
        file: 'adapter/IFrameAdapter.ts',
        find: `let ytApiPromise: Promise<void> | null = null
function loadYTApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve()
  if (ytApiPromise) return ytApiPromise
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve() }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    document.head.appendChild(s)
  })
  return ytApiPromise
}`,
        replace: `function loadYTApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve()
  return Promise.reject(new Error('flib-youtube: window.YT is not installed'))
}`,
        builds: ['panel'],
        why: 'no remote code in the package (Chrome Web Store refused 0.9.1 on 2026-12-28): the site loads YouTube\'s IFrame API script here; the panel never did, because installFakeYT (env/yt-fake.ts) puts its own window.YT first, but the stores refuse the branch itself',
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
