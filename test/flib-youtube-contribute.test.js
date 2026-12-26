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

import {describe, expect, test, vi} from 'vitest';
import {FlibYoutubeContribute, FLIB_YT_CONTRIBUTED_KEY, FLIB_YT_CONTRIBUTED_MAX_MARKS, FLIB_YT_CONTRIBUTED_MAX_VIDEOS} from '../ext/js/background/flib-youtube-contribute.js';
import {FlibYoutubeTranslate} from '../ext/js/background/flib-youtube-translate.js';
import {FlibGatewayClient, createFlibError} from '../ext/js/comm/flib-gateway-client.js';
import {parseJson} from '../ext/js/core/json.js';

// eslint-disable-next-line jsdoc/no-undefined-types
/** @typedef {chrome.runtime.MessageSender} Sender */
const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const YT = /** @type {Sender} */ ({url: WATCH, tab: {id: 1, incognito: false, url: WATCH}});
const YT_INCOGNITO = /** @type {Sender} */ ({url: WATCH, tab: {id: 2, incognito: true, url: WATCH}});
const VIDEO = 'dQw4w9WgXcQ';
const KEY = `tpk_${'7'.repeat(32)}`;
const CONTRIBUTE_URL = 'https://gw.test/v1/youtube/subtitles/contribute';

/** @returns {Promise<void>} Lets the not-awaited contribution run to its end (no timers on its path). */
const settle = async () => {
    for (let i = 0; i < 5; ++i) {
        await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
};

/**
 * @returns {{data: Record<string, unknown>, get: import('vitest').Mock<(key: string) => Promise<Record<string, unknown>>>, set: import('vitest').Mock<(items: Record<string, unknown>) => Promise<void>>}}
 */
function makeStorage() {
    /** @type {Record<string, unknown>} */
    const data = {};
    return {
        data,
        get: vi.fn(async (key) => ({[key]: structuredClone(data[key])})),
        set: vi.fn(async (items) => { Object.assign(data, structuredClone(items)); }),
    };
}

/**
 * @typedef {object} Rig
 * @property {FlibYoutubeTranslate} service
 * @property {FlibYoutubeContribute} contribute
 * @property {Array<{url: string, init: RequestInit}>} requests Every fetch of the gateway client.
 * @property {() => Array<{video_id: string, lang: string, cues: Array<Record<string, unknown>>}>} bodies The contribute bodies.
 * @property {ReturnType<typeof makeStorage>} storage
 * @property {import('vitest').Mock} log
 * @property {import('vitest').Mock} translate
 */

/**
 * The real translate service, contribution and gateway client; only fetch, the translation and storage are fakes.
 * @param {object} [options]
 * @param {(key: string) => Promise<string>} [options.translate]
 * @param {(url: string) => Promise<Response>} [options.respond] The contribute endpoint's answer (default 202).
 * @param {ReturnType<typeof makeStorage>} [options.storage]
 * @param {boolean} [options.enabled]
 * @returns {Rig}
 */
function rig({translate = async (key) => `RU:${key}`, respond, storage = makeStorage(), enabled = true} = {}) {
    /** @type {Array<{url: string, init: RequestInit}>} */
    const requests = [];
    const answer = respond ?? (async () => new Response(JSON.stringify({run_id: 'r', status: 'approved', lines: 1}), {status: 202, headers: {'Content-Type': 'application/json'}}));
    const gateway = new FlibGatewayClient({
        fetch: async (input, init = {}) => {
            const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
            requests.push({url, init});
            return await answer(url);
        },
        getBase: () => 'https://gw.test',
        getKey: () => KEY,
    });
    const log = vi.fn();
    const contribute = new FlibYoutubeContribute({post: async (videoId, cues) => await gateway.contributeSubtitles(videoId, cues), storage, log: {log}});
    const translateFn = vi.fn(translate);
    const service = new FlibYoutubeTranslate({
        translate: translateFn,
        isEnabled: () => enabled,
        contribute: async (videoId, cues, options) => await contribute.contribute(videoId, cues, options),
    });
    const bodies = () => requests.filter((r) => r.url === CONTRIBUTE_URL).map((r) => /** @type {{video_id: string, lang: string, cues: Array<Record<string, unknown>>}} */ (parseJson(/** @type {string} */ (r.init.body))));
    return {service, contribute, requests, bodies, storage, log, translate: translateFn};
}

/**
 * @param {number} n
 * @param {number} [first] seg_index of the first line.
 * @returns {{lines: string[], videoId: string, cues: Array<{seg_index: number, from_ms: number, to_ms: number}>}}
 */
function press(n, first = 0) {
    return {
        lines: Array.from({length: n}, (_, i) => `Line ${first + i}.`),
        videoId: VIDEO,
        cues: Array.from({length: n}, (_, i) => ({seg_index: first + i, from_ms: (first + i) * 1000, to_ms: (first + i) * 1000 + 800})),
    };
}

describe('«Перевести» contributes its RU to the shared subtitle base', () => {
    test('one POST per press with the exact body: video_id, lang en, en "", the ru, integer ms, seg_index; only the translated lines', async () => {
        const r = rig({translate: async (key) => {
            if (key === 'Line 1.') { throw createFlibError('llm_bad_answer', 200); }
            return `RU:${key}`;
        }});
        const answer = await r.service.translateLines({...press(3), lines: ['Line 0.', 'Line 1.', '  Line   2. ']}, YT);
        expect(answer).toEqual({results: [{ru: 'RU:Line 0.'}, {error: 'llm_bad_answer'}, {ru: 'RU:Line 2.'}]});
        await settle();
        expect(r.bodies()).toEqual([{
            video_id: VIDEO,
            lang: 'en',
            source: 'ai_translate',
            model: 'gpt-4o-mini',
            cues: [
                {seg_index: 0, from_ms: 0, to_ms: 800, en: '', ru: 'RU:Line 0.'},
                {seg_index: 2, from_ms: 2000, to_ms: 2800, en: '', ru: 'RU:Line 2.'},
            ],
        }]);
        const post = r.requests.find((q) => q.url === CONTRIBUTE_URL);
        expect(post?.init.method).toBe('POST');
        expect(new Headers(post?.init.headers).get('Authorization')).toBe(`Bearer ${KEY}`);
    });

    test('a sentence-cache hit (the translate dep answering from the cache) is contributed too', async () => {
        const cache = new Map([['Line 0.', 'Из кэша.']]);
        const r = rig({translate: async (key) => cache.get(key) ?? `RU:${key}`});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.bodies()[0].cues).toEqual([{seg_index: 0, from_ms: 0, to_ms: 800, en: '', ru: 'Из кэша.'}]);
    });

    test.each([
        ['no videoId', {videoId: void 0}],
        ['a bad videoId', {videoId: 'not a video'}],
        ['a 12-character videoId', {videoId: `${VIDEO}x`}],
        ['no cues', {cues: void 0}],
        ['cues not parallel to the lines', {cues: press(2).cues.slice(0, 1)}],
        ['a fractional ms', {cues: [{seg_index: 0, from_ms: 0.5, to_ms: 800}, press(2).cues[1]]}],
        ['a negative seg_index', {cues: [{seg_index: -1, from_ms: 0, to_ms: 800}, press(2).cues[1]]}],
        ['a cue that is no object', {cues: [null, press(2).cues[1]]}],
        ['ms as a string', {cues: [{seg_index: 0, from_ms: '0', to_ms: 800}, press(2).cues[1]]}],
    ])('%s: no contribution, the translation unchanged', async (_name, patch) => {
        const plain = await rig().service.translateLines({lines: press(2).lines}, YT);
        const r = rig();
        expect(await r.service.translateLines({...press(2), ...patch}, YT)).toEqual(plain);
        await settle();
        expect(r.bodies()).toEqual([]);
        expect(r.translate).toHaveBeenCalledTimes(2);
    });

    test('the marker: a second press of the same lines makes no POST; new lines in it go alone', async () => {
        const r = rig();
        await r.service.translateLines(press(2), YT);
        await settle();
        await r.service.translateLines(press(2), YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        await r.service.translateLines(press(3), YT);
        await settle();
        expect(r.bodies()).toHaveLength(2);
        expect(r.bodies()[1].cues.map((c) => c.from_ms)).toEqual([2000]);
    });

    test('a translation stopped midway (stopCode): only the lines translated before it go', async () => {
        const r = rig({translate: async (key) => {
            if (key === 'Line 2.') { throw createFlibError('llm_quota_exhausted', 429); }
            return `RU:${key}`;
        }});
        const answer = await r.service.translateLines(press(4), YT);
        expect(answer).toEqual({results: [{ru: 'RU:Line 0.'}, {ru: 'RU:Line 1.'}], stopCode: 'llm_quota_exhausted'});
        await settle();
        expect(r.bodies().map((b) => b.cues.map((c) => c.seg_index))).toEqual([[0, 1]]);
    });

    test('nothing translated: no POST', async () => {
        const r = rig({translate: async () => { throw createFlibError('flib_key_missing'); }});
        await r.service.translateLines(press(2), YT);
        await settle();
        expect(r.requests).toEqual([]);
    });

    test.each([
        [403, JSON.stringify({error: 'subtitle enrichment not permitted for this key'})],
        [404, '404 page not found'],
    ])('%i: no further POST in this service worker life, other lines and videos included; the translation still works', async (status, body) => {
        const r = rig({respond: async () => new Response(body, {status})});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        const answer = await r.service.translateLines(press(2, 5), YT);
        expect(answer.results).toEqual([{ru: 'RU:Line 5.'}, {ru: 'RU:Line 6.'}]);
        await r.service.translateLines({...press(1), videoId: 'otherVideo1'}, YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        expect(r.storage.set).not.toHaveBeenCalled();
    });

    test.each([
        ['503', async () => new Response('busy', {status: 503, headers: {'Retry-After': '9'}})],
        ['500', async () => new Response('oops', {status: 500})],
        ['a network failure', async () => { throw new TypeError('Failed to fetch'); }],
    ])('%s: no retry and not marked, so the next press of the line contributes it', async (_name, failure) => {
        let fail = true;
        const r = rig({respond: async () => (fail ? await failure() : new Response('{}', {status: 202}))});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        expect(r.storage.set).not.toHaveBeenCalled();
        fail = false;
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.bodies()).toHaveLength(2);
        expect(r.storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['0:800']]]});
    });

    test('errors go to the service worker console as a code and a status only: no line, no key', async () => {
        const r = rig({respond: async () => new Response(JSON.stringify({error: 'subtitle enrichment not permitted for this key'}), {status: 403})});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.log.mock.calls).toEqual([['[flib-youtube] contribute:', 'flib_forbidden', 403]]);
        expect(JSON.stringify(r.log.mock.calls)).not.toMatch(/Line|RU:|tpk_/);
    });

    test('the translate answer resolves before the contribution completes: a contribute fetch that never answers does not block it', async () => {
        const r = rig({respond: () => new Promise(() => {})});
        const answer = await r.service.translateLines(press(2), YT);
        expect(answer).toEqual({results: [{ru: 'RU:Line 0.'}, {ru: 'RU:Line 1.'}]});
        await settle();
        expect(r.bodies()).toHaveLength(1);
    });

    test('concurrent presses on the same lines send them once (in-flight set)', async () => {
        /** @type {Array<() => void>} */
        const pending = [];
        const r = rig({respond: () => new Promise((resolve) => { pending.push(() => resolve(new Response('{}', {status: 202}))); })});
        await Promise.all([r.service.translateLines(press(2), YT), r.service.translateLines(press(2), YT)]);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        for (const release of pending) { release(); }
        await settle();
        await r.service.translateLines(press(2), YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
    });

    test('the gate is unchanged: beta off or a sender that is not youtube.com is refused, nothing goes', async () => {
        const off = rig({enabled: false});
        await expect(off.service.translateLines(press(1), YT)).rejects.toThrow(/beta is off/);
        const on = rig();
        await expect(on.service.translateLines(press(1), /** @type {Sender} */ ({url: 'https://example.com/'}))).rejects.toThrow(/not https:\/\/www\.youtube\.com/);
        await settle();
        expect(off.requests).toEqual([]);
        expect(on.requests).toEqual([]);
    });

    test('the marker persists in chrome.storage.local and is read back after a service worker restart', async () => {
        const storage = makeStorage();
        const first = rig({storage});
        await first.service.translateLines(press(2), YT);
        await settle();
        expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['0:800', '1000:1800']]]});
        const restarted = rig({storage});
        await restarted.service.translateLines(press(3), YT);
        await settle();
        expect(restarted.bodies().map((b) => b.cues.map((c) => c.from_ms))).toEqual([[2000]]);
        expect(storage.get).toHaveBeenCalledTimes(2); // once per service worker life
    });

    test('incognito: contributed, the marker kept in memory only (storage never written)', async () => {
        const r = rig();
        await r.service.translateLines(press(2), YT_INCOGNITO);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        await r.service.translateLines(press(2), YT_INCOGNITO);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        expect(r.storage.set).not.toHaveBeenCalled();
        // A normal tab's later press does not write the incognito marks either.
        await r.service.translateLines(press(1, 9), YT);
        await settle();
        expect(r.storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['9000:9800']]]});
    });

    test('a storage read that fails: contributed, marked in memory, the read retried next time', async () => {
        const storage = makeStorage();
        storage.get.mockRejectedValueOnce(new Error('quota'));
        const r = rig({storage});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(storage.set).not.toHaveBeenCalled();
        // The same line again: known from memory, nothing goes and nothing is read.
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
        expect(storage.get).toHaveBeenCalledTimes(1);
        // A new line: the read is retried and the marker written, without the memory-only mark.
        await r.service.translateLines(press(1, 4), YT);
        await settle();
        expect(r.bodies()).toHaveLength(2);
        expect(storage.get).toHaveBeenCalledTimes(2);
        expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['4000:4800']]]});
        expect(r.log.mock.calls).toEqual([['[flib-youtube] contribute:', 'storage_read_failed']]);
    });

    test('a failed first read over a stored marker: the later write keeps what was stored', async () => {
        const storage = makeStorage();
        storage.data[FLIB_YT_CONTRIBUTED_KEY] = {v: 2, videos: [['storedVid01', ['100:900']], [VIDEO, ['7000:7800']]]};
        storage.get.mockRejectedValueOnce(new Error('quota'));
        const r = rig({storage});
        await r.service.translateLines(press(1), YT);
        await settle();
        expect(storage.set).not.toHaveBeenCalled();
        // The stored line 7 is not sent again once the read works; line 8 is, and the write keeps the stored marks.
        await r.service.translateLines(press(2, 7), YT);
        await settle();
        expect(r.bodies().map((b) => b.cues.map((c) => c.from_ms))).toEqual([[0], [8000]]);
        expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [['storedVid01', ['100:900']], [VIDEO, ['7000:7800', '8000:8800']]]});
    });

    test('a zero-length cue (from_ms >= to_ms) leaves out only its line; the others go', async () => {
        const r = rig();
        const cues = [{seg_index: 0, from_ms: 0, to_ms: 800}, {seg_index: 1, from_ms: 1000, to_ms: 1000}, {seg_index: 2, from_ms: 3000, to_ms: 2000}, {seg_index: 3, from_ms: 3000, to_ms: 3800}];
        const answer = await r.service.translateLines({...press(4), cues}, YT);
        expect(answer.results).toHaveLength(4);
        await settle();
        expect(r.bodies().map((b) => b.cues.map((c) => c.seg_index))).toEqual([[0, 3]]);
    });

    test('two cues of one press with the same from_ms and different to_ms both go, and both are marked', async () => {
        const r = rig();
        const cues = [{seg_index: 0, from_ms: 5000, to_ms: 5400}, {seg_index: 1, from_ms: 5000, to_ms: 6200}];
        await r.service.translateLines({...press(2), cues}, YT);
        await settle();
        expect(r.bodies().map((b) => b.cues.map((c) => c.seg_index))).toEqual([[0, 1]]);
        expect(r.storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['5000:5400', '5000:6200']]]});
        await r.service.translateLines({...press(2), cues}, YT);
        await settle();
        expect(r.bodies()).toHaveLength(1);
    });

    test('a synchronous throw of contribute does not reach the translate answer', async () => {
        const service = new FlibYoutubeTranslate({
            translate: async (key) => `RU:${key}`,
            isEnabled: () => true,
            contribute: /** @type {import('../ext/js/background/flib-youtube-translate.js').ContributeFn} */ (/** @type {unknown} */ (() => { throw new Error('sync'); })),
        });
        expect(await service.translateLines(press(1), YT)).toEqual({results: [{ru: 'RU:Line 0.'}]});
        await settle();
    });
});

describe('FlibYoutubeContribute marker bounds', () => {
    test(`at most ${FLIB_YT_CONTRIBUTED_MAX_VIDEOS} videos (the least recently contributed evicted) and ${FLIB_YT_CONTRIBUTED_MAX_MARKS} marks per video (the oldest evicted)`, async () => {
        const storage = makeStorage();
        const post = vi.fn(async () => {});
        const c = new FlibYoutubeContribute({post, storage, log: {log: vi.fn()}});
        const id = (/** @type {number} */ i) => `video${String(i).padStart(6, '0')}`;
        for (let i = 0; i <= FLIB_YT_CONTRIBUTED_MAX_VIDEOS; ++i) {
            await c.contribute(id(i), [{seg_index: 0, from_ms: 0, to_ms: 10, ru: 'x'}], {persist: true});
        }
        await settle();
        const stored = /** @type {{videos: Array<[string, string[]]>}} */ (storage.data[FLIB_YT_CONTRIBUTED_KEY]);
        expect(stored.videos).toHaveLength(FLIB_YT_CONTRIBUTED_MAX_VIDEOS);
        expect(stored.videos[0][0]).toBe(id(1));
        expect(stored.videos.at(-1)?.[0]).toBe(id(FLIB_YT_CONTRIBUTED_MAX_VIDEOS));
        const many = Array.from({length: FLIB_YT_CONTRIBUTED_MAX_MARKS + 5}, (_, i) => ({seg_index: i, from_ms: i * 10, to_ms: i * 10 + 5, ru: 'x'}));
        await c.contribute(id(1), many, {persist: true});
        await settle();
        const after = /** @type {{videos: Array<[string, string[]]>}} */ (storage.data[FLIB_YT_CONTRIBUTED_KEY]);
        const marks = after.videos.at(-1)?.[1] ?? [];
        expect(after.videos.at(-1)?.[0]).toBe(id(1));
        expect(marks).toHaveLength(FLIB_YT_CONTRIBUTED_MAX_MARKS);
        expect(marks.includes('0:5')).toBe(false);
        expect(marks.at(-1)).toBe(`${(FLIB_YT_CONTRIBUTED_MAX_MARKS + 4) * 10}:${(FLIB_YT_CONTRIBUTED_MAX_MARKS + 4) * 10 + 5}`);
    });

    test('a malformed stored marker is ignored, not trusted', async () => {
        const storage = makeStorage();
        storage.data[FLIB_YT_CONTRIBUTED_KEY] = {v: 2, videos: [['bad', ['0:10']], [VIDEO, [0, '-1:5', '1.5', 'a:b']], 'x', [VIDEO, ['5:10']]]};
        const post = vi.fn(async () => {});
        const c = new FlibYoutubeContribute({post, storage, log: {log: vi.fn()}});
        await c.contribute(VIDEO, [{seg_index: 0, from_ms: 0, to_ms: 10, ru: 'x'}, {seg_index: 1, from_ms: 5, to_ms: 10, ru: 'y'}], {persist: true});
        expect(post).toHaveBeenCalledTimes(1);
        expect(/** @type {Array<Array<unknown>>} */ (post.mock.calls)[0][1]).toEqual([{seg_index: 0, from_ms: 0, to_ms: 10, ru: 'x'}]);
    });

    test.each([
        ['an unknown version', {v: 3, videos: [[VIDEO, ['0:10']]]}],
        ['no version', {videos: [[VIDEO, ['0:10']]]}],
        ['videos not an array', {v: 2, videos: {x: 1}}],
        ['not an object', 'v2:0:10'],
        ['a number', 7],
    ])('a stored marker with %s is never overwritten; marks stay in memory for this worker', async (_name, value) => {
        const storage = makeStorage();
        storage.data[FLIB_YT_CONTRIBUTED_KEY] = structuredClone(value);
        const post = vi.fn(async () => {});
        const log = vi.fn();
        const c = new FlibYoutubeContribute({post, storage, log: {log}});
        const cue = {seg_index: 0, from_ms: 0, to_ms: 10, ru: 'x'};
        await c.contribute(VIDEO, [cue], {persist: true});
        await c.contribute(VIDEO, [cue], {persist: true});
        await c.contribute(VIDEO, [{...cue, from_ms: 20, to_ms: 30}], {persist: true});
        await settle();
        expect(post).toHaveBeenCalledTimes(2);
        expect(storage.set).not.toHaveBeenCalled();
        expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual(value);
        expect(storage.get).toHaveBeenCalledTimes(1);
        expect(log.mock.calls).toEqual([['[flib-youtube] contribute:', 'storage_unreadable']]);
    });

    test('nothing stored (undefined or null) is a readable empty marker: written after a contribution', async () => {
        for (const value of [void 0, null]) {
            const storage = makeStorage();
            storage.data[FLIB_YT_CONTRIBUTED_KEY] = value;
            const c = new FlibYoutubeContribute({post: vi.fn(async () => {}), storage, log: {log: vi.fn()}});
            await c.contribute(VIDEO, [{seg_index: 0, from_ms: 0, to_ms: 10, ru: 'x'}], {persist: true});
            await settle();
            expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['0:10']]]});
        }
    });

    test('a v1 marker (from_ms numbers, the first format) is read: its lines are not sent again; the write is v2 and keeps them', async () => {
        const storage = makeStorage();
        storage.data[FLIB_YT_CONTRIBUTED_KEY] = {v: 1, videos: [[VIDEO, [0, 1000]]]};
        const post = vi.fn(async () => {});
        const c = new FlibYoutubeContribute({post, storage, log: {log: vi.fn()}});
        await c.contribute(VIDEO, [{seg_index: 0, from_ms: 0, to_ms: 800, ru: 'x'}, {seg_index: 1, from_ms: 1000, to_ms: 1800, ru: 'y'}, {seg_index: 2, from_ms: 2000, to_ms: 2800, ru: 'z'}], {persist: true});
        await settle();
        expect(/** @type {Array<Array<unknown>>} */ (post.mock.calls)[0][1]).toEqual([{seg_index: 2, from_ms: 2000, to_ms: 2800, ru: 'z'}]);
        expect(storage.data[FLIB_YT_CONTRIBUTED_KEY]).toEqual({v: 2, videos: [[VIDEO, ['0', '1000', '2000:2800']]]});
    });
});
