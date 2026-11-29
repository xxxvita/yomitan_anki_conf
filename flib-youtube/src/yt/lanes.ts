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
// The lanes of the YouTube panel's timeline (spec «Дорожки AUD в расширении нет», owner 2026-11-30): the copy's
// second lane AUD is not there, its height goes to the SUB lane; nor is its third lane YOU (the user's voice: no
// recording or playback in the extension; a panel patch keeps the copy's `youTrackVisible` false). The copy imports this through build patches
// (patches/index.mjs, panel build only); the site keeps its lanes.
//
// The copy's bar (WorkspacePanelThemed.tsx) is `bar.height` of SUB, then a 6 px gap and AUD 30 px, then (when it
// has content) a 6 px gap and YOU 24 px, then 4 px for the separators; `trackBands` gives AUD and YOU their bands.

/** What the copy's bar spends on AUD: the gap above it and the lane. */
export const AUD_LANE_PX = 6 + 30;

/** The copy's YOU lane: the gap above it and the lane. */
const YOU_GAP_PX = 6;
const YOU_LANE_PX = 24;

/** The copy's room under the last lane (track separators). */
const BOTTOM_PX = 4;

/** The strip under the SUB boxes where the copy's mute regions (key M) are drawn, px. */
const MUTE_STRIP_PX = 6;

/** The part of the copy's PlayerTheme that sets the SUB lane's height. */
export type SubLaneTheme = {
    bar: {height: number};
    cueBlocks: {height: number};
    tracks: {subtitles: {height: number}};
};

/**
 * The theme with the SUB lane taller by what AUD took: the bar and the SUB boxes (the copy draws every box
 * `cueBlocks.height` tall from `tracks.subtitles.y`). A theme whose cues are underlines (height <= 2, the copy's
 * `isUnderline`) keeps them. The theme given is not changed.
 * @param theme
 */
export function subOnlyTheme<T extends SubLaneTheme>(theme: T): T {
    const grow = (h: number): number => (h > 2 ? h + AUD_LANE_PX : h);
    return {
        ...theme,
        bar: {...theme.bar, height: theme.bar.height + AUD_LANE_PX},
        cueBlocks: {...theme.cueBlocks, height: grow(theme.cueBlocks.height)},
        tracks: {...theme.tracks, subtitles: {...theme.tracks.subtitles, height: grow(theme.tracks.subtitles.height)}},
    };
}

/**
 * The copy's `trackBands` without the AUD lane, for a bar whose SUB lane is `barHeight` (subOnlyTheme's).
 * - `aud*`: no lane. The copy still draws its mute regions there (`tracks.aud` is the only kind the site makes),
 *   so it is the thin strip at the bottom of the bar, under the SUB boxes; «G»-drag never selects it (the
 *   panel's track-selection patch).
 * - `you*`: where YOU would be, right under the SUB lane. The panel never shows YOU (`youTrackVisible` is false),
 *   so nothing is drawn or hit-tested there; the copy's code still reads the fields.
 * @param barHeight
 */
export function laneBands(barHeight: number): {audTop: number, audH: number, youTop: number, youH: number} {
    return {
        audTop: barHeight + BOTTOM_PX - MUTE_STRIP_PX,
        audH: MUTE_STRIP_PX,
        youTop: barHeight + YOU_GAP_PX,
        youH: YOU_LANE_PX,
    };
}

/**
 * The height of the copy's bar box without the AUD lane: SUB, YOU when shown (never in the panel), the room under
 * the lanes. With subOnlyTheme's `barHeight` it equals the copy's own box (AUD's height went to SUB), so the panel's
 * natural height and the fit under the player do not change.
 * @param barHeight
 * @param youVisible
 */
export function barBoxHeight(barHeight: number, youVisible: boolean): number {
    return barHeight + (youVisible ? YOU_GAP_PX + YOU_LANE_PX : 0) + BOTTOM_PX;
}
