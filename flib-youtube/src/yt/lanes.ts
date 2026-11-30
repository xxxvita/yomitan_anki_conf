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
// second lane AUD is not there, its height goes to the SUB lane; the third lane YOU is never shown either (a panel
// patch keeps the copy's `youTrackVisible` false; it only hides the lane). The copy imports this through build
// patches (patches/index.mjs, panel build only); the site keeps its lanes.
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

// ── The SUB boxes in two rows (spec «Боксы реплик в две дорожки», owner 2026-11-30; designer's variant C) ──
// Normal mode only: consecutive cues alternate between two rows of pills inside the SUB lane, so two cues with no
// pause between them never touch; no text, pill radius half the height; the odd row paler, the current cue solid
// accent with a soft glow, the hovered one solid accent. Full screen keeps the copy's boxes (one row, text).
// The copy already alternates rows with `cueBlocks.offsetLevel: 1`; the panel's patch of its `laneOffset` takes
// `cueLaneOffset` (thin pills centred in the two halves of the lane, the second row BELOW the first, as in the
// design: the copy's own puts it above the lane, over the exercise stripe and its separator, both placed from
// `tracks.subtitles.y`). Colours are the theme's (`--accent`,
// `--region-shadow`), so every variant works; layer.css picks the row's tone, the hover and the glow
// (`data-yt-cue-row`, `data-yt-cue-state`: the box patch). A transparent box over the whole lane height under each
// pill (`cueHitBand`, the patch renders it right before the pill) makes a click anywhere in the lane within the
// cue's time a click on the cue.

/** The room between the two row halves of the lane, px of the bar. */
export const CUE_ROW_GAP_PX = 2;

/** The design's pill: 12 px in a 44 px track (variant C), the share of the lane a pill is tall. */
const PILL_SHARE = 12 / 44;

/**
 * The two rows of cue pills in a SUB lane, px of the bar:
 * - `height`: the pill (border included), the design's share of the lane, at most a row half;
 * - `radius`: half of it;
 * - `tops`: each row's pill top, the pill centred in its half of the lane (the halves 2 px apart);
 * - `laneTop`, `laneHeight`: the lane (the click band of every cue).
 */
export type CueRows = {height: number, radius: number, tops: [number, number], laneTop: number, laneHeight: number};

/**
 * The rows of a SUB lane `laneHeight` px tall from `laneTop` (px of the bar; the fit zooms the whole bar, so the
 * rows hold at every scale). Null when the lane has no room for two rows: a theme whose cues are underlines
 * (height <= 2, the copy's `isUnderline`), or a lane under 8 px; such a theme keeps its cues as they are.
 * @param laneTop
 * @param laneHeight
 */
export function cueRows(laneTop: number, laneHeight: number): CueRows | null {
    if (laneHeight <= 2) { return null; }
    const half = Math.floor((laneHeight - CUE_ROW_GAP_PX) / 2);
    if (half < 3) { return null; }
    const height = Math.min(half, Math.max(3, Math.round(laneHeight * PILL_SHARE)));
    const inset = Math.floor((half - height) / 2);
    return {height, radius: height / 2, tops: [laneTop + inset, laneTop + half + CUE_ROW_GAP_PX + inset], laneTop, laneHeight};
}

/**
 * How far below the lane top the pill of cue `index` is (even cues in the first row, odd ones in the second).
 * @param index
 * @param rows
 */
export function cueRowShift(index: number, rows: CueRows): number {
    return rows.tops[index % 2] - rows.laneTop;
}

/** The part of the copy's PlayerTheme the rows change (player/workspace/theme/player-theme.ts, `cueBlocks`). */
export type CueRowsTheme = {
    cssVars?: Record<string, string>;
    bar: {trackColor: string};
    /** The rows (cueRowsTheme in normal mode): the panel's patches of the pills and their click bands read it. */
    ytCueRows?: CueRows;
    cueBlocks: {
        height: number;
        bgIdle: string;
        bgInRange: string;
        bgActive: string;
        borderIdle: string;
        borderInRange: string;
        borderActive: string;
        borderStyleIdle: 'solid' | 'dashed' | 'none';
        borderRadius: number;
        fontSize: number;
        offsetLevel: 0 | 1 | 2;
        glossy: boolean;
    };
    tracks: {subtitles: {y: number, color: string}};
};

/**
 * `color` at `a` opacity: rgba() for #rrggbb (the palettes of dusk.ts), color-mix() for anything else.
 * @param color
 * @param a
 */
function alpha(color: string, a: number): string {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
    if (m === null) { return `color-mix(in srgb, ${color} ${Math.round(a * 100)}%, transparent)`; }
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

/**
 * The theme with the SUB boxes in two rows (normal mode) or as it is (`fullscreen`; a lane with no room for two
 * rows). Takes subOnlyTheme's theme: the SUB lane is `tracks.subtitles.y` .. + `cueBlocks.height`.
 * - `ytCueRows`: the rows (cueRows), for the patches: each pill's top (cueRowShift), the click band (cueHitBand).
 * - `bar.trackColor`: transparent: the copy's thin line across the middle of the bar would run between the rows.
 * - `cueBlocks`: the pill height, its radius, no text (fontSize 0), offsetLevel 1, no gloss; the fills name CSS
 *   variables, so layer.css can change them per row and on hover (the inline style keeps them); the borders are
 *   plain colours (none idle, a ring of the A-B colour .9 in A-B, accent when current). Each state has its own fill
 *   and its own border, as in the copy's theme, so the copy's inline style changes at the same moments on the panel
 *   and on the site (the DOM parity check relies on it).
 * - `cssVars` (on .workspace-lift, the copy spreads them there): the fills' values from the theme's accent and A-B
 *   colour. Idle: accent .45, the odd row .28 (the design); in A-B: the A-B colour .70 / .50; current: solid accent
 *   with a glow of accent .5; hover: solid accent.
 * The theme given is not changed.
 * @param theme
 * @param fullscreen
 */
export function cueRowsTheme<T extends CueRowsTheme>(theme: T, fullscreen: boolean): T {
    if (fullscreen) { return theme; }
    const rows = cueRows(theme.tracks.subtitles.y, theme.cueBlocks.height);
    if (rows === null) { return theme; }
    const vars = theme.cssVars ?? {};
    const accent = vars['--accent'] ?? theme.tracks.subtitles.color;
    const range = vars['--region-shadow'] ?? accent;
    return {
        ...theme,
        ytCueRows: rows,
        bar: {...theme.bar, trackColor: 'transparent'},
        cssVars: {
            ...vars,
            '--yt-cue-idle': alpha(accent, 0.45),
            '--yt-cue-idle-odd': alpha(accent, 0.28),
            '--yt-cue-range': alpha(range, 0.7),
            '--yt-cue-range-odd': alpha(range, 0.5),
            '--yt-cue-on': accent,
            '--yt-cue-hover': accent,
            '--yt-cue-glow': alpha(accent, 0.5),
        },
        cueBlocks: {
            ...theme.cueBlocks,
            height: rows.height,
            borderRadius: rows.radius,
            fontSize: 0,
            offsetLevel: 1,
            glossy: false,
            bgIdle: 'var(--yt-cue-idle)',
            bgInRange: 'var(--yt-cue-range)',
            bgActive: 'var(--yt-cue-on)',
            borderIdle: 'transparent',
            borderInRange: alpha(range, 0.9),
            borderActive: accent,
            borderStyleIdle: 'solid',
        },
    };
}

/**
 * The band of the bar a click hits a cue in when its pills are in two rows (cueRowsTheme's theme): the whole SUB
 * lane, both rows and the gap. Null otherwise (full screen: the box is the lane already).
 * @param theme
 */
export function cueHitBand(theme: CueRowsTheme): {top: number, height: number} | null {
    const rows = theme.ytCueRows;
    if (theme.cueBlocks.offsetLevel !== 1 || typeof rows === 'undefined') { return null; }
    return {top: rows.laneTop, height: rows.laneHeight};
}

/**
 * The copy's `laneOffset` for cue `index` (its box top is `tracks.subtitles.y - laneOffset`): the pill's row in
 * cueRowsTheme's theme; the copy's own alternation (a row and 2 px above) for any other theme with offsetLevel 1.
 * @param theme
 * @param index
 */
export function cueLaneOffset(theme: CueRowsTheme, index: number): number {
    const rows = theme.ytCueRows;
    if (typeof rows === 'undefined') { return (index % 2) * (theme.cueBlocks.height + 2); }
    return theme.tracks.subtitles.y - (rows.laneTop + cueRowShift(index, rows));
}

// ── No time in normal mode (spec «Тесное окно: FB открывает шторку, шкалы времени нет», owner 2026-11-30) ──
// Under the player the copy's time ruler is unreadable at the fitted scale and takes the cue rows' height: in normal
// mode the timeline has no ruler (labels and ticks), no time row (the copy draws one under the bar when there is no
// ruler) and no time tag on the playhead (YouTube's own player shows the time). The freed height leaves the panel:
// the bar comes right under the panel's top padding, the natural height drops, the fit's scale grows. The playhead
// line, the A/Б seals (on the bar's top edge, as before), their drags, the region menu and the clicks stay. Full
// screen keeps everything as it is.

/** The part of the copy's PlayerTheme the timeline without time changes (player/theme/player-theme.ts). */
export type NoTimeTheme = {
    playhead: {shape: string};
    timeRuler?: {visible: boolean};
    /** The timeline has no time (noTimeTheme in normal mode): the panel's patch of the time row reads it. */
    ytNoTime?: boolean;
};

/**
 * The theme of the timeline without time (normal mode) or as it is (`fullscreen`):
 * - `timeRuler.visible` false: the copy renders no ruler (nor its ticks);
 * - `ytNoTime`: the panel's patch of the copy's time row (shown when there is no ruler) keeps it hidden too;
 * - a `needle` playhead becomes a `line`: the needle's head is the diamond and the time tag above the bar (-22 and
 *   -44 px), which sat over the ruler's band and with it gone would stand over the video (over YouTube's own
 *   controls); a line runs over the bar alone (top 0), with the same drag handle. Other shapes are kept.
 * The theme given is not changed.
 * @param theme
 * @param fullscreen
 */
export function noTimeTheme<T extends NoTimeTheme>(theme: T, fullscreen: boolean): T {
    if (fullscreen) { return theme; }
    const next: NoTimeTheme = {
        ...theme,
        ytNoTime: true,
        playhead: theme.playhead.shape === 'needle' ? {...theme.playhead, shape: 'line'} : theme.playhead,
    };
    if (typeof theme.timeRuler !== 'undefined') { next.timeRuler = {...theme.timeRuler, visible: false}; }
    return next as T;
}

/**
 * Whether the copy may show its time row under the bar (it does when the theme has no ruler): not when the timeline
 * has no time (noTimeTheme in normal mode).
 * @param theme
 */
export function showsTimeRow(theme: NoTimeTheme): boolean {
    return theme.ytNoTime !== true;
}

/**
 * Where the copy's drag tooltip (the time while A, Б or the playhead is dragged) stands, px of the bar, centred on
 * that height; null: the copy's own place, 28 px above the bar (full screen). In normal mode that place is over the
 * video (the ruler's band is gone, as with the needle's head), so the tooltip stands inside the bar: in the gap
 * between the two rows of pills, else in the middle of the SUB lane (owner's correction, item 4: «внутри панели»).
 * @param theme
 */
export function dragTooltipTop(theme: NoTimeTheme & CueRowsTheme): number | null {
    if (theme.ytNoTime !== true) { return null; }
    const rows = theme.ytCueRows;
    if (typeof rows !== 'undefined') { return (rows.tops[0] + rows.height + rows.tops[1]) / 2; }
    return theme.tracks.subtitles.y + theme.cueBlocks.height / 2;
}
