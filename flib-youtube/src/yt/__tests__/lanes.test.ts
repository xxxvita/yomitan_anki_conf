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
// The timeline's lanes without AUD (spec «Дорожки AUD в расширении нет»): the SUB lane takes AUD's height, the
// panel keeps its height, the mute regions keep a strip under the SUB boxes, «G»-drag never selects AUD.
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {describe, expect, it} from 'vitest';
import {buildDuskPlayerTheme, type DuskVariant} from 'flib-site/player/workspace/theme/dusk';
import {applyPatches} from '../../../../dev/flib-youtube-patches.js';
import {patches} from '../../../patches/index.mjs';
import {AUD_LANE_PX, CUE_ROW_GAP_PX, barBoxHeight, cueHitBand, dragTooltipTop, cueLaneOffset, cueRows, cueRowShift, cueRowsTheme, laneBands, noTimeTheme, showsTimeRow, subOnlyTheme} from '../lanes';

const VARIANTS: DuskVariant[] = ['site', 'refined', 'indigo', 'mono', 'original'];

/** The copy's bar box (WorkspacePanelThemed.tsx: SUB, gap + AUD, gap + YOU when shown, separators). */
const copyBox = (barHeight: number, youVisible: boolean): number => barHeight + 6 + 30 + (youVisible ? 6 + 24 : 0) + 4;

describe('subOnlyTheme', () => {
    it.each(VARIANTS)('%s: the SUB lane and its boxes are taller by AUD (gap 6 + lane 30), the rest as the copy', (variant) => {
        const site = buildDuskPlayerTheme(variant);
        const before = JSON.stringify(site);
        const panel = subOnlyTheme(site);
        expect(AUD_LANE_PX).toBe(36);
        expect(panel.bar.height).toBe(site.bar.height + 36);
        expect(panel.cueBlocks.height).toBe(site.cueBlocks.height + 36);
        expect(panel.tracks.subtitles.height).toBe(site.tracks.subtitles.height + 36);
        expect(panel.tracks.subtitles.y).toBe(site.tracks.subtitles.y);
        expect({...panel, bar: site.bar, cueBlocks: site.cueBlocks, tracks: site.tracks}).toEqual(site);
        expect(JSON.stringify(site), 'the given theme is not changed').toBe(before);
    });

    it('keeps underline cues (height <= 2, the copy\'s isUnderline) as they are', () => {
        const site = buildDuskPlayerTheme('site');
        const underline = {...site, cueBlocks: {...site.cueBlocks, height: 2}, tracks: {...site.tracks, subtitles: {...site.tracks.subtitles, height: 2}}};
        const panel = subOnlyTheme(underline);
        expect(panel.cueBlocks.height).toBe(2);
        expect(panel.tracks.subtitles.height).toBe(2);
        expect(panel.bar.height).toBe(site.bar.height + 36);
    });
});

describe('barBoxHeight and laneBands', () => {
    it.each(VARIANTS)('%s: the bar box is the copy\'s own height, with and without YOU (the fit does not change)', (variant) => {
        const site = buildDuskPlayerTheme(variant);
        const panel = subOnlyTheme(site);
        expect(barBoxHeight(panel.bar.height, false)).toBe(copyBox(site.bar.height, false));
        expect(barBoxHeight(panel.bar.height, true)).toBe(copyBox(site.bar.height, true));
    });

    it.each(VARIANTS)('%s: the mute-region strip is under the SUB boxes, inside the box; YOU under it, inside the box with YOU', (variant) => {
        const panel = subOnlyTheme(buildDuskPlayerTheme(variant));
        const b = laneBands(panel.bar.height);
        const boxesBottom = panel.tracks.subtitles.y + panel.cueBlocks.height;
        expect(b.audH).toBeGreaterThanOrEqual(4);
        expect(b.audTop).toBeGreaterThanOrEqual(boxesBottom);
        expect(b.audTop + b.audH).toBeLessThanOrEqual(barBoxHeight(panel.bar.height, false));
        expect(b.youTop).toBeGreaterThanOrEqual(b.audTop + b.audH);
        expect(b.youTop + b.youH).toBeLessThanOrEqual(barBoxHeight(panel.bar.height, true));
        expect(b.youH).toBe(24);
    });
});

describe('the panel patch of track-selection.ts', () => {
    type Bands = {audTop: number, audH: number, youTop: number, youH: number, youVisible: boolean};
    type RectToTracks = (top: number, bottom: number, bands: Bands) => {you: boolean, aud: boolean};
    const file = 'player/workspace/track-selection.ts';
    const siteSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'flib-site', 'web', 'src');
    const load = async (build: 'panel' | 'parity'): Promise<RectToTracks> => {
        const own = patches.filter((p) => p.file === file && (typeof p.builds === 'undefined' || p.builds.includes(build)));
        const text = applyPatches(file, fs.readFileSync(path.join(siteSrc, file), 'utf8'), own);
        const {code} = await esbuild.transform(text, {loader: 'ts', format: 'esm'});
        const mod = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as {rectToTracks: RectToTracks};
        return mod.rectToTracks;
    };

    it('«G»-drag never selects AUD on the panel, YOU still; the parity build (the site) keeps AUD', async () => {
        const bands = {...laneBands(96), youVisible: true};
        const panel = await load('panel');
        const site = await load('parity');
        // Any rectangle: over the SUB lane, the mute strip, YOU, all of the bar, a line.
        for (const [top, bottom] of [[0, 90], [94, 100], [90, 98], [0, 200], [95, 95], [-50, 500]]) {
            expect(panel(top, bottom, bands).aud, `[${top}, ${bottom}]`).toBe(false);
        }
        expect(panel(100, 120, bands).you).toBe(true);
        expect(panel(100, 120, {...bands, youVisible: false}).you).toBe(false);
        expect(site(66, 80, {audTop: 66, audH: 30, youTop: 102, youH: 24, youVisible: false})).toEqual({aud: true, you: false});
    });
});

describe('the panel patches of WorkspacePanelThemed.tsx', () => {
    const file = 'player/workspace/WorkspacePanelThemed.tsx';
    const siteSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'flib-site', 'web', 'src');
    const patched = (build: 'panel' | 'parity'): string => applyPatches(file, fs.readFileSync(path.join(siteSrc, file), 'utf8'), patches.filter((p) => p.file === file && (typeof p.builds === 'undefined' || p.builds.includes(build))));

    it('the panel has no YOU lane (one flag, even with attempts, recordings or force-show) and no AUD box or label; the site keeps both', () => {
        const panel = patched('panel');
        const site = patched('parity');
        expect(panel).toMatch(/^ {2}const youTrackVisible = false;/m);
        expect(panel).not.toMatch(/youTrackVisible = youTrackForceShown/);
        expect(panel).not.toMatch(/label="AUD"/);
        expect(panel).toMatch(/\{false && \(<div\n\s+title="Original audio/);
        expect(site).toMatch(/const youTrackVisible = youTrackForceShown \|\| hasUserResponses \|\| hasRecordings;/);
        expect(site).toMatch(/label="AUD"/);
    });
});

// The SUB boxes in two rows (spec «Боксы реплик в две дорожки», owner 2026-11-30, designer's variant C).
describe('cueRows and cueRowShift', () => {
    it('the panel\'s SUB lane (80 px from 12): thin pills of 22 px (the design\'s 12 / 44), centred in the two 39 px halves 2 px apart', () => {
        const rows = cueRows(12, 80);
        expect(rows).toEqual({height: 22, radius: 11, tops: [20, 61], laneTop: 12, laneHeight: 80});
        expect(CUE_ROW_GAP_PX).toBe(2);
    });

    it.each([[20, 5], [21, 6], [44, 12], [80, 22], [81, 22], [116, 32]])('lane %i px: pills of %i px, each centred in its half, inside the lane', (lane, height) => {
        const rows = cueRows(0, lane);
        expect(rows?.height).toBe(height);
        if (rows === null) { return; }
        const half = Math.floor((lane - CUE_ROW_GAP_PX) / 2);
        const centres = [half / 2, half + CUE_ROW_GAP_PX + half / 2];
        for (const r of [0, 1]) {
            expect(Math.abs(rows.tops[r] + rows.height / 2 - centres[r]), `row ${r} centred`).toBeLessThanOrEqual(0.5);
        }
        expect(rows.tops[0]).toBeGreaterThanOrEqual(0);
        expect(rows.tops[1]).toBeGreaterThanOrEqual(half + CUE_ROW_GAP_PX);
        expect(rows.tops[0] + rows.height).toBeLessThanOrEqual(half);
        expect(rows.tops[1] + rows.height).toBeLessThanOrEqual(lane);
        expect(rows.radius).toBe(rows.height / 2);
    });

    it('underline cues (lane height <= 2, the copy\'s isUnderline) and lanes with no room for two rows keep their cues', () => {
        for (const lane of [0, 1, 2, 7]) { expect(cueRows(12, lane), String(lane)).toBeNull(); }
        expect(cueRows(12, 8)?.height).toBe(3);
    });

    it('even cues in the first row, odd ones in the second (from the lane top)', () => {
        const rows = cueRows(12, 80);
        if (rows === null) { throw new Error('no rows'); }
        expect([0, 1, 2, 3, 13].map((i) => cueRowShift(i, rows))).toEqual([8, 49, 8, 49, 49]);
    });

    it('at every scale of the fit (0.5 .. 1, the whole bar zoomed) both rows stay in the lane above the mute strip, at least 4 visible px apart', () => {
        const panel = subOnlyTheme(buildDuskPlayerTheme('site'));
        const rows = cueRows(panel.tracks.subtitles.y, panel.cueBlocks.height);
        if (rows === null) { throw new Error('no rows'); }
        const strip = laneBands(panel.bar.height).audTop;
        for (let s = 0.5; s <= 1.0001; s += 0.05) {
            const v = (px: number): number => px * s;
            expect(v(rows.tops[0]), `scale ${s}: below the lane top`).toBeGreaterThanOrEqual(v(panel.tracks.subtitles.y));
            expect(v(rows.tops[1]) - v(rows.tops[0] + rows.height), `scale ${s}: rows apart by at least 4 visible px`).toBeGreaterThanOrEqual(4);
            expect(v(rows.tops[1] + rows.height), `scale ${s}: inside the lane`).toBeLessThanOrEqual(v(rows.laneTop + rows.laneHeight));
            expect(v(rows.tops[1] + rows.height), `scale ${s}: above the mute strip`).toBeLessThanOrEqual(v(strip));
            expect(v(rows.height), `scale ${s}: a pill at least 10 visible px tall`).toBeGreaterThanOrEqual(10);
        }
    });
});

describe('cueRowsTheme', () => {
    it.each(VARIANTS)('%s, normal mode: pills of the row height in two rows, no text, no gloss; fills from the theme\'s accent and A-B colour', (variant) => {
        const sub = subOnlyTheme(buildDuskPlayerTheme(variant));
        const before = JSON.stringify(sub);
        const panel = cueRowsTheme(sub, false);
        const accent = String(sub.cssVars?.['--accent']);
        const range = String(sub.cssVars?.['--region-shadow']);
        const rgba = (hex: string, a: number): string => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
        expect(panel.cueBlocks).toEqual({
            ...sub.cueBlocks,
            height: 22,
            borderRadius: 11,
            fontSize: 0,
            offsetLevel: 1,
            glossy: false,
            bgIdle: 'var(--yt-cue-idle)',
            bgInRange: 'var(--yt-cue-range)',
            bgActive: 'var(--yt-cue-on)',
            borderIdle: 'transparent',
            borderInRange: rgba(range, 0.9),
            borderActive: accent,
            borderStyleIdle: 'solid',
        });
        expect(panel.cssVars).toEqual({
            ...sub.cssVars,
            '--yt-cue-idle': rgba(accent, 0.45),
            '--yt-cue-idle-odd': rgba(accent, 0.28),
            '--yt-cue-range': rgba(range, 0.7),
            '--yt-cue-range-odd': rgba(range, 0.5),
            '--yt-cue-on': accent,
            '--yt-cue-hover': accent,
            '--yt-cue-glow': rgba(accent, 0.5),
        });
        // Each state has its own fill and its own border (the copy's style changes when the site's does).
        const c = panel.cueBlocks;
        expect(new Set([c.bgIdle, c.bgInRange, c.bgActive]).size).toBe(3);
        expect(new Set([c.borderIdle, c.borderInRange, c.borderActive]).size).toBe(3);
        // The rows for the patches; the copy's midline (bar.trackColor) gone; the rest of the theme is subOnlyTheme's.
        expect(panel.ytCueRows).toEqual(cueRows(12, 80));
        expect(panel.bar).toEqual({...sub.bar, trackColor: 'transparent'});
        const {ytCueRows: _rows, ...rest} = panel;
        expect({...rest, bar: sub.bar, cueBlocks: sub.cueBlocks, cssVars: sub.cssVars}).toEqual(sub);
        // Both rows inside the SUB lane, above the mute strip, under the exercise stripe's separator (y - 1).
        const y = panel.tracks.subtitles.y;
        expect(y).toBe(sub.tracks.subtitles.y);
        // The copy draws a pill at y - laneOffset (cueLaneOffset), its height cueBlocks.height.
        const tops = [0, 1].map((i) => y - cueLaneOffset(panel, i));
        expect(tops).toEqual([20, 61]);
        expect(tops[0]).toBeGreaterThanOrEqual(y);
        expect(tops[1] + panel.cueBlocks.height).toBeLessThanOrEqual(y + sub.cueBlocks.height);
        expect(tops[1] + panel.cueBlocks.height).toBeLessThanOrEqual(laneBands(panel.bar.height).audTop);
        expect(JSON.stringify(sub), 'the given theme is not changed').toBe(before);
    });

    it.each(VARIANTS)('%s, full screen: the theme as it is (the copy\'s boxes: one row, 80 px, text)', (variant) => {
        const sub = subOnlyTheme(buildDuskPlayerTheme(variant));
        expect(cueRowsTheme(sub, true)).toBe(sub);
        expect(sub.cueBlocks).toMatchObject({height: 80, offsetLevel: 0, fontSize: 11, borderRadius: 8, glossy: true});
        expect(sub.bar.trackColor, 'full screen keeps the copy\'s midline').not.toBe('transparent');
    });

    it('a theme whose cues are underlines (height <= 2) keeps them in normal mode too', () => {
        const site = buildDuskPlayerTheme('site');
        const underline = subOnlyTheme({...site, cueBlocks: {...site.cueBlocks, height: 2}, tracks: {...site.tracks, subtitles: {...site.tracks.subtitles, height: 2}}});
        expect(cueRowsTheme(underline, false)).toBe(underline);
        expect(cueHitBand(underline)).toBeNull();
    });

    it('a colour that is not #rrggbb is mixed with transparent instead', () => {
        const sub = subOnlyTheme(buildDuskPlayerTheme('site'));
        const odd = cueRowsTheme({...sub, cssVars: {...sub.cssVars, '--accent': 'oklch(0.76 0.11 62)'} as Record<string, string>}, false);
        expect(odd.cssVars?.['--yt-cue-idle']).toBe('color-mix(in srgb, oklch(0.76 0.11 62) 45%, transparent)');
        expect(odd.cssVars?.['--yt-cue-on']).toBe('oklch(0.76 0.11 62)');
    });
});

describe('cueHitBand', () => {
    it('two rows: the whole SUB lane (both rows and the gap); full screen: none (the box is the lane)', () => {
        const sub = subOnlyTheme(buildDuskPlayerTheme('site'));
        expect(cueHitBand(cueRowsTheme(sub, false))).toEqual({top: 12, height: 80});
        expect(cueHitBand(cueRowsTheme(sub, true))).toBeNull();
    });

    it('cueLaneOffset of a theme without rows is the copy\'s own alternation (a row and 2 px above)', () => {
        const sub = subOnlyTheme(buildDuskPlayerTheme('site'));
        const copyRows = {...sub, cueBlocks: {...sub.cueBlocks, offsetLevel: 1 as const}};
        expect([0, 1, 2].map((i) => cueLaneOffset(copyRows, i))).toEqual([0, 82, 0]);
    });
});

describe('the panel patches of the two rows', () => {
    const siteSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'flib-site', 'web', 'src');
    const patched = (file: string, build: 'panel' | 'parity'): string => applyPatches(file, fs.readFileSync(path.join(siteSrc, file), 'utf8'), patches.filter((p) => p.file === file && (typeof p.builds === 'undefined' || p.builds.includes(build))));

    it('the click band has exactly the pill\'s click and right-click; the bar starts nothing on it; the site has none of it', () => {
        const file = 'player/workspace/WorkspacePanelThemed.tsx';
        const panel = patched(file, 'panel');
        const site = patched(file, 'parity');
        const hit = panel.slice(panel.indexOf('data-yt-cue-hit=""'), panel.indexOf('style={{ position: \'absolute\', top: ytHit.top'));
        const box = panel.slice(panel.indexOf('              data-cue\n'), panel.indexOf('              style={{\n                position: \'absolute\',\n                top: th.tracks.subtitles.y - laneOffset'));
        const handlers = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter((l) => /^on(Click|ContextMenu)=/.test(l));
        expect(handlers(hit)).toHaveLength(2);
        expect(handlers(hit)).toEqual(handlers(box));
        expect(panel).toMatch(/if \(tgt\.closest\('\[data-cue\], \[data-yt-cue-hit\]'\)\) return;\n {4}\/\/ Shadow-exercise blocks/);
        expect(panel).toMatch(/laneOffset = ytCueLaneOffset\(th, i\);/);
        for (const name of ['data-yt-cue-hit', 'data-yt-cue-row', 'data-yt-cue-state', 'ytCueLaneOffset', 'ytCueHitBand']) {
            expect(site, name).not.toContain(name);
        }
        expect(site).toMatch(/laneOffset = \(i % 2\) \* \(th\.cueBlocks\.height \+ 2\);/);
    });

    it('the theme follows the full-screen state on the panel; the site builds its theme as before', () => {
        const file = 'player/workspace/WorkspacePanel.tsx';
        const panel = patched(file, 'panel');
        expect(panel).toMatch(/const ytFullscreen = ytUseFullscreen\(\)/);
        // (noTimeTheme wraps it, below.)
        expect(panel).toMatch(/useMemo\(\(\) => ytNoTimeTheme\(ytCueRowsTheme\(ytSubOnlyTheme\(buildDuskPlayerTheme\(variant\)\), ytFullscreen\), ytFullscreen\), \[variant, ytFullscreen\]\)/);
        expect(patched(file, 'parity')).toMatch(/const theme = useMemo\(\(\) => buildDuskPlayerTheme\(variant\), \[variant\]\)/);
    });
});

describe('noTimeTheme (spec «Тесное окно»: no time ruler in normal mode)', () => {
    const panelTheme = (variant: DuskVariant, fullscreen: boolean) => cueRowsTheme(subOnlyTheme(buildDuskPlayerTheme(variant)), fullscreen);

    it.each(VARIANTS)('%s, normal mode: no ruler, no time row, a line playhead; the rest as the two rows\' theme', (variant) => {
        const rows = panelTheme(variant, false);
        const before = JSON.stringify(rows);
        expect(rows.timeRuler?.visible, 'the copy has a ruler').toBe(true);
        expect(rows.playhead.shape, 'the copy\'s needle (diamond and time tag above the bar)').toBe('needle');
        expect(showsTimeRow(rows)).toBe(true);
        const panel = noTimeTheme(rows, false);
        expect(panel.timeRuler).toEqual({...rows.timeRuler, visible: false});
        expect(panel.playhead).toEqual({...rows.playhead, shape: 'line'});
        expect(panel.ytNoTime).toBe(true);
        expect(showsTimeRow(panel)).toBe(false);
        const {ytNoTime: _flag, ...rest} = panel;
        expect({...rest, timeRuler: rows.timeRuler, playhead: rows.playhead}).toEqual(rows);
        expect(JSON.stringify(rows), 'the given theme is not changed').toBe(before);
    });

    it.each(VARIANTS)('%s, full screen: the theme as it is (ruler, needle with its time tag)', (variant) => {
        const rows = panelTheme(variant, true);
        expect(noTimeTheme(rows, true)).toBe(rows);
        expect(showsTimeRow(rows)).toBe(true);
    });

    it.each(VARIANTS)('%s: the drag tooltip stands in the gap between the pill rows in normal mode, at the copy\'s place in full screen', (variant) => {
        const normal = noTimeTheme(panelTheme(variant, false), false);
        const rows = cueRows(12, 80);
        if (rows === null) { throw new Error('no rows'); }
        expect(normal.ytCueRows).toEqual(rows);
        const top = dragTooltipTop(normal);
        expect(top).toBe(51.5);
        // Its centre between the first row's bottom and the second row's top: inside the bar.
        expect(top).toBeGreaterThan(rows.tops[0] + rows.height);
        expect(top).toBeLessThan(rows.tops[1]);
        expect(dragTooltipTop(noTimeTheme(panelTheme(variant, true), true))).toBeNull();
    });

    it('the drag tooltip without pill rows: the middle of the SUB lane', () => {
        const sub = subOnlyTheme(buildDuskPlayerTheme('site'));
        expect(dragTooltipTop(noTimeTheme(sub, false))).toBe(sub.tracks.subtitles.y + sub.cueBlocks.height / 2);
    });

    it('keeps other playhead shapes, and a theme without a ruler gets none', () => {
        const rows = panelTheme('site', false);
        const ribbon = {...rows, playhead: {...rows.playhead, shape: 'ribbon' as const}, timeRuler: undefined};
        const panel = noTimeTheme(ribbon, false);
        expect(panel.playhead.shape).toBe('ribbon');
        expect('timeRuler' in panel && typeof panel.timeRuler !== 'undefined').toBe(false);
        expect(showsTimeRow(panel)).toBe(false);
    });

    it('the panel patches: the theme memo takes it by mode; the time row is gated by it; the site has neither', () => {
        const siteSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'flib-site', 'web', 'src');
        const patched = (file: string, build: 'panel' | 'parity'): string => applyPatches(file, fs.readFileSync(path.join(siteSrc, file), 'utf8'), patches.filter((p) => p.file === file && (typeof p.builds === 'undefined' || p.builds.includes(build))));
        const panel = patched('player/workspace/WorkspacePanel.tsx', 'panel');
        expect(panel).toMatch(/useMemo\(\(\) => ytNoTimeTheme\(ytCueRowsTheme\(ytSubOnlyTheme\(buildDuskPlayerTheme\(variant\)\), ytFullscreen\), ytFullscreen\), \[variant, ytFullscreen\]\)/);
        const themed = 'player/workspace/WorkspacePanelThemed.tsx';
        expect(patched(themed, 'panel')).toContain('{th.bar.height > 30 && !th.timeRuler?.visible && ytShowsTimeRow(th) && (');
        const site = patched(themed, 'parity');
        expect(site).toContain('{th.bar.height > 30 && !th.timeRuler?.visible && (');
        expect(site).not.toContain('ytShowsTimeRow');
        expect(patched(themed, 'panel')).toContain("position: 'absolute', top: ytDragTooltipTop(th) ?? -28,");
        expect(site).toContain("position: 'absolute', top: -28,");
        expect(site).not.toContain('ytDragTooltipTop');
        expect(patched('player/workspace/WorkspacePanel.tsx', 'parity')).not.toContain('ytNoTimeTheme');
        // Every patch of this change is panel-only, says why and names what it requires.
        const own = patches.filter((p) => /no time ruler in normal mode/.test(p.why));
        expect(own).toHaveLength(5);
        for (const p of own) {
            expect(p.builds, p.why).toEqual(['panel']);
            expect(Array.isArray(p.requires), p.why).toBe(true);
        }
    });
});
