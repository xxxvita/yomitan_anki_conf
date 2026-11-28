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
        why: 'the left menu of the YouTube panel carries the subtitle modes, chat and settings (the top bar is hidden)',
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
