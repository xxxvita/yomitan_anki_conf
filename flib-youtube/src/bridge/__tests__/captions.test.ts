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
// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createCaptionReader, isTrackRequest, parseJson3, pickEnglishTrack, type CaptionsResult} from '../captions';
import {parseBridgeMessage, parseCommand} from '../protocol';

const ID = 'vidAAAAAAAA';
const url = (extra = '') => `https://www.youtube.com/api/timedtext?v=${ID}&lang=en&pot=P${extra}`;
const body = (...lines: Array<[number, number, string]>) => JSON.stringify({events: lines.map(([t, d, s]) => ({tStartMs: t, dDurationMs: d, segs: [{utf8: s}]}))});

describe('pickEnglishTrack', () => {
    it.each([
        ['authored before automatic', [{languageCode: 'en', kind: 'asr'}, {languageCode: 'en-GB'}], {languageCode: 'en-GB', kind: ''}],
        ['plain en before a regional one', [{languageCode: 'en-GB'}, {languageCode: 'en'}], {languageCode: 'en', kind: ''}],
        ['automatic when nothing else', [{languageCode: 'ru'}, {languageCode: 'en', kind: 'asr'}], {languageCode: 'en', kind: 'asr'}],
        ['no English', [{languageCode: 'ru'}, {languageCode: 'enm'}], null],
        ['no tracks at all', null, null],
        ['junk', [null, 5, {languageCode: 7}], null],
    ])('%s', (_name, tracks, expected) => { expect(pickEnglishTrack(tracks)).toEqual(expected); });
});

describe('isTrackRequest', () => {
    const en = {languageCode: 'en', kind: ''};
    it('only the signed request of this video, language and kind, never a translated one', () => {
        expect(isTrackRequest(url(), ID, en)).toBe(true);
        expect(isTrackRequest(url('&kind=asr'), ID, en)).toBe(false);
        expect(isTrackRequest(url('&kind=asr'), ID, {languageCode: 'en', kind: 'asr'})).toBe(true);
        expect(isTrackRequest(url('&tlang=ru'), ID, en)).toBe(false);
        expect(isTrackRequest(url(), 'other', en)).toBe(false);
        expect(isTrackRequest(url().replace('&pot=P', ''), ID, en)).toBe(false);
        expect(isTrackRequest(url().replace('www.youtube.com', 'evil.example'), ID, en)).toBe(false);
        expect(isTrackRequest('/api/timedtext', ID, en)).toBe(false);
    });
});

describe('parseJson3', () => {
    it('joins the segments; a rolling automatic line ends where the next one starts', () => {
        const events = [
            {tStartMs: 0, dDurationMs: 4000, segs: [{utf8: 'if'}, {utf8: ' we', tOffsetMs: 300}]},
            {tStartMs: 1900, dDurationMs: 2000, aAppend: 1, segs: [{utf8: '\n'}]},
            {tStartMs: 2000, dDurationMs: 3000, segs: [{utf8: ' are\ngiven '}]},
        ];
        expect(parseJson3(JSON.stringify({events}))).toEqual([{start: 0, end: 2, text: 'if we'}, {start: 2, end: 5, text: 'are given'}]);
    });
    it('two speakers at the same moment keep their ends; order by time; bad events are skipped', () => {
        expect(parseJson3(JSON.stringify({events: [
            {tStartMs: 5000, dDurationMs: 1000, segs: [{utf8: 'late'}]},
            {tStartMs: 1000, dDurationMs: 2000, segs: [{utf8: 'A'}]},
            {tStartMs: 1000, dDurationMs: 2000, segs: [{utf8: 'B'}]},
            {tStartMs: 1, segs: [{utf8: 'no duration'}]}, {dDurationMs: 5}, null, {tStartMs: 1, dDurationMs: 0, segs: [{utf8: 'x'}]},
        ]})).map((l) => [l.start, l.end, l.text])).toEqual([[1, 3, 'A'], [1, 3, 'B'], [5, 6, 'late']]);
    });
    it.each(['', '{', '[]', '{"events":5}'])('%j is no lines', (text) => { expect(parseJson3(text)).toEqual([]); });
});

describe('the messages', () => {
    const wrap = (captions: unknown) => ({source: 'flib-yt-bridge', v: 1, from: 'bridge', kind: 'captions', captions});
    it('an answer is copied field by field; a malformed one is dropped', () => {
        const good = {videoId: ID, requestId: 1, result: {ok: true, asr: false, cues: [{start: 0, end: 1, text: 'a', x: 1}]}};
        expect(parseBridgeMessage(wrap(good))).toMatchObject({kind: 'captions', captions: {videoId: ID, requestId: 1, result: {ok: true, asr: false, cues: [{start: 0, end: 1, text: 'a'}]}}});
        for (const result of [{ok: true, asr: false, cues: [{start: 2, end: 1, text: 'a'}]}, {ok: true, cues: []}, {ok: false, reason: 'x'}, null]) {
            expect(parseBridgeMessage(wrap({...good, result}))).toBeNull();
        }
        expect(parseBridgeMessage(wrap({...good, videoId: '<x>'}))).toBeNull();
    });
    it('the command needs a video id and a number', () => {
        expect(parseCommand({name: 'readCaptions', videoId: ID, requestId: 3})).toEqual({name: 'readCaptions', videoId: ID, requestId: 3});
        expect(parseCommand({name: 'readCaptions', videoId: 'a b', requestId: 3})).toBeNull();
        expect(parseCommand({name: 'readCaptions', videoId: ID})).toBeNull();
    });
});

/** The test window has no storage of its own here. */
function memoryStorage() {
    const data = new Map<string, string>();
    return {getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); }};
}

describe('createCaptionReader', () => {
    let localStorage = memoryStorage();
    let observers: Array<(names: string[]) => void> = [];
    const realObserver = window.PerformanceObserver;
    const realFetch = window.fetch;
    let results: CaptionsResult[] = [];
    let reader: ReturnType<typeof createCaptionReader> | null = null;

    beforeEach(() => {
        vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']});
        observers = [];
        results = [];
        window.PerformanceObserver = class {
            private cb: (names: string[]) => void;
            constructor(cb: (list: {getEntries(): Array<{name: string}>}) => void) { this.cb = (names) => { cb({getEntries: () => names.map((name) => ({name}))}); }; }
            observe() { observers.push(this.cb); }
            disconnect() { observers = observers.filter((o) => o !== this.cb); }
        } as unknown as typeof PerformanceObserver;
        localStorage = memoryStorage();
        Object.defineProperty(window, 'localStorage', {value: localStorage, configurable: true});
        localStorage.setItem('yt-player-caption-persistence', 'no');
    });
    afterEach(() => {
        reader?.cancel();
        vi.useRealTimers();
        window.PerformanceObserver = realObserver;
        window.fetch = realFetch;
        document.getElementById('movie_player')?.remove();
    });

    /** YouTube's player: a request is made when a track is chosen, unless `silent`. */
    function setup({state = 1, ad = false, tracks = [{languageCode: 'en'}] as unknown[], bodies = [body([0, 1000, 'Hello'])], silent = false} = {}) {
        const el = document.createElement('div');
        el.id = 'movie_player';
        el.classList.toggle('ad-showing', ad);
        const p = {state, videoId: ID, responseId: ID, current: true};
        let n = 0;
        const log: string[] = [];
        Object.assign(el, {
            getVideoData: () => ({video_id: p.videoId}),
            getPlayerState: () => p.state,
            getPlayerResponse: () => ({videoDetails: {videoId: p.responseId}, captions: {playerCaptionsTracklistRenderer: {captionTracks: tracks}}}),
            loadModule: () => { log.push('load'); },
            unloadModule: () => { log.push('unload'); },
            setOption: () => {
                localStorage.setItem('yt-player-caption-persistence', 'yes');
                localStorage.setItem('yt-player-caption-sticky-language', 'en');
                if (!silent) { for (const o of observers) { o([url(`&n=${++n}`)]); } }
            },
        });
        document.body.append(el);
        const fetched = vi.fn(async (_url: string) => new Response(bodies[Math.min(fetched.mock.calls.length, bodies.length) - 1] ?? ''));
        window.fetch = fetched as unknown as typeof fetch;
        const onBeforeLoad = vi.fn();
        reader = createCaptionReader(window, {getPlayer: () => document.getElementById('movie_player'), onBeforeLoad, isCurrent: () => p.current});
        return {el, p, log, fetched, onBeforeLoad, read: () => { reader?.read(ID, (r) => { results.push(r); }); }};
    }
    const pass = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
    const lines = () => results.map((r) => (r.ok ? r.cues.map((c) => c.text).join('/') : r.reason));

    it('reads the player\'s own address as json3, then leaves the player and the viewer\'s choice as they were', async () => {
        const t = setup();
        t.read();
        await pass(3000);
        expect(lines()).toEqual(['Hello']);
        expect(new URL(t.fetched.mock.calls[0][0]).searchParams.get('fmt')).toBe('json3');
        expect(t.log).toEqual(['load', 'unload']);
        expect(reader?.busy()).toBe(false);
        expect(document.getElementById('flib-yt-hide-captions')).toBeNull();
        expect(localStorage.getItem('yt-player-caption-persistence')).toBe('no');
        expect(localStorage.getItem('yt-player-caption-sticky-language')).toBeNull();
        expect(observers).toHaveLength(0);
    });
    it('hides YouTube\'s captions while its track is on, after a moment for the viewer\'s own to show', async () => {
        const t = setup({silent: true});
        t.read();
        await pass(500);
        expect(t.onBeforeLoad).not.toHaveBeenCalled();
        await pass(1500);
        expect(t.onBeforeLoad).toHaveBeenCalledTimes(1);
        expect(reader?.busy()).toBe(true);
        expect(document.getElementById('flib-yt-hide-captions')).not.toBeNull();
    });
    it('waits, however long, for the start of the video and the end of an ad', async () => {
        const t = setup({state: 5});
        t.read();
        await pass(60000);
        expect([results.length, t.log.length]).toEqual([0, 0]);
        t.p.state = 1;
        t.el.classList.add('ad-showing');
        await pass(60000);
        expect([results.length, t.log.length]).toEqual([0, 0]);
        t.el.classList.remove('ad-showing');
        await pass(3000);
        expect(lines()).toEqual(['Hello']);
    });
    it('does not take the tracks of the previous video while the page is changing', async () => {
        const t = setup();
        t.p.responseId = 'vidOLDOLDOL';
        t.read();
        await pass(2000);
        expect(t.log).toEqual([]);
        t.p.responseId = ID;
        await pass(3000);
        expect(lines()).toEqual(['Hello']);
    });
    it('an empty answer: the track is turned off and on; the next text is taken', async () => {
        const t = setup({bodies: ['', body([0, 1000, 'Second try'])]});
        t.read();
        await pass(8000);
        expect(lines()).toEqual(['Second try']);
        expect(t.log).toEqual(['load', 'unload', 'load', 'unload']);
    });
    it('gives up after 15 s and says so once; no English is said at once', async () => {
        const t = setup({silent: true});
        t.read();
        await pass(40000);
        expect(lines()).toEqual(['empty']);
        expect(reader?.busy()).toBe(false);
        document.getElementById('movie_player')?.remove();
        results = [];
        const none = setup({tracks: [{languageCode: 'ru'}]});
        none.read();
        await pass(300);
        expect(lines()).toEqual(['no_english']);
        expect(none.log).toEqual([]);
    });
    it('an empty track list may still fill: English that comes late is read, and only then is its absence said', async () => {
        const tracks: unknown[] = [];
        const late = setup({tracks});
        late.read();
        await pass(500);
        expect(lines()).toEqual([]);
        tracks.push({languageCode: 'en'});
        await pass(4000);
        expect(results.map((r) => r.ok)).toEqual([true]);
        document.getElementById('movie_player')?.remove();
        results = [];
        setup({tracks: []}).read();
        await pass(1000);
        expect(lines()).toEqual([]);
        await pass(1500);
        expect(lines()).toEqual(['no_english']);
    });
    it('a request that hangs does not hold the read; the tab closing or another video ends it, the choice is back', async () => {
        const hang = () => { window.fetch = vi.fn(async () => await new Promise<Response>(() => {})) as unknown as typeof fetch; };
        const clean = () => [reader?.busy(), document.getElementById('flib-yt-hide-captions'), localStorage.getItem('yt-player-caption-persistence'), localStorage.getItem('yt-player-caption-sticky-language')];
        const t = setup();
        hang();
        t.read();
        await pass(16000);
        expect(lines()).toEqual(['empty']);
        expect(clean()).toEqual([false, null, 'no', null]);
        t.read();
        await pass(2000);
        expect(reader?.busy()).toBe(true);
        window.dispatchEvent(new Event('pagehide'));
        expect(clean()).toEqual([false, null, 'no', null]);
        results = [];
        t.read();
        await pass(2000);
        t.p.current = false;
        await pass(300);
        expect(lines()).toEqual(['empty']);
        expect(clean()).toEqual([false, null, 'no', null]);
    });
    it('cancel() while the text is on its way: no answer, the player is left alone', async () => {
        const t = setup();
        let release: (r: Response) => void = () => {};
        window.fetch = vi.fn(async () => await new Promise<Response>((resolve) => { release = resolve; })) as unknown as typeof fetch;
        t.read();
        await pass(2000);
        reader?.cancel();
        release(new Response(body([0, 1000, 'late'])));
        await pass(1000);
        expect(results).toEqual([]);
        expect(t.log).toEqual(['load', 'unload']);
    });
});
