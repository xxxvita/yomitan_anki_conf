/*
 * Copyright (C) 2026  Flib-club Authors (fork of Yomitan)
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

import {describe, expect, test, vi} from 'vitest';
import {currentRouteVideoId} from '../ext/js/data/flib-route-clip.js';
import {FlibYoutubeRoute} from '../ext/js/background/flib-youtube-route.js';
import {createFlibError} from '../ext/js/comm/flib-gateway-client.js';

const YT = {url: 'https://www.youtube.com/watch?v=abc'};

/**
 * @param {Array<[string, boolean]>} clips
 * @returns {unknown}
 */
const stateOf = (clips) => ({route_id: 'x', view: {planned_day: {date: '2026-11-28', clips: clips.map(([puzzle_id, delivered]) => ({puzzle_id, delivered}))}}});

describe('currentRouteVideoId', () => {
    test('the last delivered clip is current (the 2nd of three)', () => {
        expect(currentRouteVideoId(stateOf([['youtube::AAAAAAAAAAA', true], ['youtube::BBBBBBBBBBB', true], ['youtube::CCCCCCCCCCC', false]]))).toBe('BBBBBBBBBBB');
    });
    test('a delivered clip after an undelivered one still counts (last delivered, not first undelivered)', () => {
        expect(currentRouteVideoId(stateOf([['youtube::AAAAAAAAAAA', true], ['youtube::BBBBBBBBBBB', false], ['youtube::CCCCCCCCCCC', true]]))).toBe('CCCCCCCCCCC');
    });
    test('a last delivered words:: puzzle is not a YouTube clip', () => {
        expect(currentRouteVideoId(stateOf([['youtube::AAAAAAAAAAA', true], ['words::abc', true]]))).toBeNull();
    });
    test.each([[null], [''], ['2026-11-2'], ['28.11.2026'], ['2026-11-28T00:00:00Z'], [20261128]])('a planned day with the date %j is no day (as the gateway parser)', (date) => {
        const state = /** @type {{view: {planned_day: Record<string, unknown>}}} */ (stateOf([['youtube::AAAAAAAAAAA', true]]));
        if (date === null) {
            delete state.view.planned_day.date;
        } else {
            state.view.planned_day.date = date;
        }
        expect(currentRouteVideoId(state)).toBeNull();
    });
    test('no delivered entry', () => {
        expect(currentRouteVideoId(stateOf([['youtube::AAAAAAAAAAA', false]]))).toBeNull();
        expect(currentRouteVideoId(stateOf([]))).toBeNull();
    });
    test('an id that is not 11 characters', () => {
        expect(currentRouteVideoId(stateOf([['youtube::short', true]]))).toBeNull();
        expect(currentRouteVideoId(stateOf([['youtube::AAAAAAAAAAAA', true]]))).toBeNull();
    });
    test('malformed input', () => {
        for (const bad of [null, void 0, 5, 'x', [], {}, {view: null}, {view: {}}, {view: {planned_day: {clips: 'x'}}}, {view: {planned_day: {clips: [null, 3, {puzzle_id: 7, delivered: true}]}}}]) {
            expect(currentRouteVideoId(bad)).toBeNull();
        }
    });
});

describe('FlibYoutubeRoute', () => {
    /**
     * @param {() => Promise<unknown>} getRouteState
     * @param {boolean} [enabled]
     * @returns {FlibYoutubeRoute}
     */
    const make = (getRouteState, enabled = true) => new FlibYoutubeRoute({gateway: {getRouteState}, isEnabled: () => enabled});

    test('200 with a YouTube current clip -> clip', async () => {
        const get = vi.fn(async () => stateOf([['youtube::stndClipB02', true]]));
        expect(await make(get).getClip(YT)).toEqual({kind: 'clip', videoId: 'stndClipB02'});
    });
    test('200 without a YouTube current clip -> site', async () => {
        expect(await make(async () => stateOf([['words::a', true]])).getClip(YT)).toEqual({kind: 'site'});
        expect(await make(async () => ({route_id: null})).getClip(YT)).toEqual({kind: 'site'});
    });
    test.each([
        ['flib_key_missing', null], ['flib_key_invalid', 401], ['flib_forbidden', 403], ['flib_key_revoked', 403], ['flib_http_error', 404],
    ])('%s (%s) -> site', async (code, status) => {
        expect(await make(async () => { throw createFlibError(code, status); }).getClip(YT)).toEqual({kind: 'site'});
    });
    test.each([
        ['flib_network', null],
        ['flib_timeout', null],
        ['flib_service_unavailable', 503],
        ['flib_http_error', 500],
        ['flib_http_error', 502],
        ['flib_rate_limited', 429],
        ['flib_bad_response', 200],
    ])('%s (%s) -> error', async (code, status) => {
        expect(await make(async () => { throw createFlibError(code, status); }).getClip(YT)).toEqual({kind: 'error'});
    });
    test('a thrown non-flib error -> error', async () => {
        expect(await make(async () => { throw new Error('boom'); }).getClip(YT)).toEqual({kind: 'error'});
    });
    test('sender gate: only https://www.youtube.com; the gateway is not asked otherwise', async () => {
        const get = vi.fn(async () => stateOf([['youtube::stndClipB02', true]]));
        const route = make(get);
        for (const sender of [void 0, {}, {url: 'https://flib.club/player'}, {url: 'https://www.youtube.com.evil.example/'}, {url: 'http://www.youtube.com/'}, {url: 'chrome-extension://x/info.html'}]) {
            await expect(route.getClip(sender)).rejects.toThrow(/sender/);
        }
        expect(get).not.toHaveBeenCalled();
    });
    test('beta gate: off -> throws, the gateway is not asked', async () => {
        const get = vi.fn(async () => stateOf([]));
        await expect(make(get, false).getClip(YT)).rejects.toThrow(/beta/);
        expect(get).not.toHaveBeenCalled();
    });
});
