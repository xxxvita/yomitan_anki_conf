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
import {AUD_LANE_PX, barBoxHeight, laneBands, subOnlyTheme} from '../lanes';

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
