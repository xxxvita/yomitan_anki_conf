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
        settingsOpen={drawerOpen} onToggleSettings={() => setDrawerOpen(o => !o)} />`,
        requires: ['LeftRail', 'railDrawer', 'closeRailDrawer', 'shownMode', 'SUBTITLE_MODE_OPTIONS', 'TOPBAR_MODE_TESTID', 't', 'requestMode', 'videoChat', 'drawerOpen', 'setDrawerOpen'],
        why: 'the left menu of the YouTube panel carries the subtitle modes, chat and settings (the top bar is hidden)',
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
        why: 'normal mode: the EN/RU plates go into a band under the player (in YouTube full screen they stay in the stage)',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: '        </PlayerRoot>\n',
        replace: '        </PlayerRoot>\n        <YtPlateBand />\n',
        requires: ['PlayerRoot'],
        why: 'the band under the player that holds the plates (PlateSlot.tsx)',
    },
    {
        file: 'pages/PlayerPage.tsx',
        find: "import { LeftRail } from '../player/components/LeftRail'\n",
        replace: "import { LeftRail } from '../player/components/LeftRail'\nimport { YtPlateBand, YtPlateSlot } from '../../../../../flib-youtube/src/yt/PlateSlot'\n",
        requires: ['LeftRail'],
        why: 'imports of the plate band and slot',
    },
];

/** @type {import('../../dev/flib-youtube-patches.js').ModuleSwap[]} */
export const swaps = [
    {
        file: 'player/components/LeftRail.tsx',
        with: 'flib-youtube/src/yt/YtRail.tsx',
        why: 'the left menu of the YouTube panel has other items than the site\'s (no home, notifications; modes, chat, settings)',
    },
];
