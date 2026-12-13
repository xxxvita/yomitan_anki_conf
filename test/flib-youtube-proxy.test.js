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
import {FlibYoutubeProxy, handleFlibYoutubeProxy} from '../ext/js/background/flib-youtube-proxy.js';
import {FLIB_SITE_URL} from '../ext/js/data/flib-host.js';

const YT = {url: 'https://www.youtube.com/watch?v=abc'};

/**
 * @param {string} path
 * @param {Partial<import('../ext/js/background/flib-youtube-proxy.js').ProxyRequest>} [extra]
 * @returns {import('../ext/js/background/flib-youtube-proxy.js').ProxyRequest}
 */
const req = (path, extra = {}) => ({action: 'flibYoutubeFetch', path, method: 'GET', headers: {}, body: null, ...extra});

/** @returns {import('vitest').Mock} */
const okFetch = () => vi.fn(async () => new Response('{"ok":true}', {status: 202, statusText: 'Accepted', headers: {'Retry-After': '3', 'X-Subtitle-Source': 'yt'}}));

describe('handleFlibYoutubeProxy', () => {
    test.each([
        null,
        '',
        'https://www.youtube.com.evil.example/',
        'http://www.youtube.com/',
        'https://music.youtube.com/',
        'https://evil.example/https://www.youtube.com/',
        'chrome-extension://abc/popup.html',
    ])('sender %s -> 403, no network', async (url) => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req('/api/session'), {url: /** @type {string | undefined} */ (url)}, f);
        expect(res.status).toBe(403);
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        '/api/access',
        '/api/me/route/start',
        '/api/other',
        '/api/youtube/subtitles/extra',
        // «Перевести» goes through the background with the personal key (flibYoutubeTranslateLines), not the site's BFF.
        '/api/youtube/subtitles/translate',
        '/api/youtube',
        '/api/examplesX',
        '/api/session/x',
        '/api/',
        '/other',
        'api/session',
    ])('path %s outside the allowlist -> 403, no network', async (path) => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req(path), YT, f);
        expect(res.status).toBe(403);
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        '/api/video/abc',
        '/api/video/abc?probe=1',
    ])('%s -> 404, no network', async (path) => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req(path), YT, f);
        expect(res.status).toBe(404);
        expect(f).not.toHaveBeenCalled();
    });

    test('telemetry -> 204, no network', async () => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req('/api/telemetry/events', {method: 'POST', body: '[]'}), YT, f);
        expect(res.status).toBe(204);
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        '/api/youtube/subtitles/../session',
        '/api/session/..',
        '/api//session',
        '/api/session?x=//a',
        '/api/session\\x',
        '/api/session?u=https://x',
        '/api/session@evil.example',
        '/api/session?a=b@c',
        '/api/session#frag',
        '/api/session?a=\r',
        '/api/session\n',
        '/api/https://evil.example/',
        '//evil.example/api/session',
        'https://evil.example/api/session',
    ])('malformed path %j -> 403, no network', async (path) => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req(path), YT, f);
        expect(res.status).toBe(403);
        expect(f).not.toHaveBeenCalled();
    });

    test.each([
        ['/api/youtube/subtitles?v=abc', 'GET'],
        ['/api/examples?word=a%20b&kind=x', 'GET'],
        ['/api/feedback/video', 'POST'],
        ['/api/session', 'DELETE'],
    ])('allowed %s %s goes to flib.club with credentials omit', async (path, method) => {
        const f = okFetch();
        const headers = {'content-type': 'application/json'};
        const body = method === 'POST' ? '{"verdict":"like"}' : null;
        const res = await handleFlibYoutubeProxy(req(path, {method, headers, body}), YT, f);
        expect(f).toHaveBeenCalledTimes(1);
        expect(f).toHaveBeenCalledWith(FLIB_SITE_URL + path, {method, headers, body, credentials: 'omit'});
        expect(res.status).toBe(202);
        expect(res.statusText).toBe('Accepted');
        expect(res.body).toBe('{"ok":true}');
        const map = new Map(res.headers.map(([k, v]) => [k.toLowerCase(), v]));
        expect(map.get('retry-after')).toBe('3');
        expect(map.get('x-subtitle-source')).toBe('yt');
        expect(map.get('content-type')).toContain('text/plain');
    });

    test('non-string body -> 400, no network', async () => {
        const f = okFetch();
        const bad = /** @type {import('../ext/js/background/flib-youtube-proxy.js').ProxyRequest} */ (/** @type {unknown} */ ({...req('/api/feedback/video', {method: 'POST'}), body: {a: 1}}));
        const res = await handleFlibYoutubeProxy(bad, YT, f);
        expect(res.status).toBe(400);
        expect(f).not.toHaveBeenCalled();
    });

    test('unsupported method -> 403, no network', async () => {
        const f = okFetch();
        const res = await handleFlibYoutubeProxy(req('/api/session', {method: 'PATCH'}), YT, f);
        expect(res.status).toBe(403);
        expect(f).not.toHaveBeenCalled();
    });

    test('network failure -> status 0', async () => {
        const f = vi.fn(async () => { throw new TypeError('fail'); });
        const res = await handleFlibYoutubeProxy(req('/api/session'), YT, f);
        expect(res.status).toBe(0);
    });
});

describe('FlibYoutubeProxy: only while the beta is on (I1)', () => {
    test('beta off -> 403 for every path, no network', async () => {
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => false});
        for (const path of ['/api/youtube/subtitles?v=abc', '/api/feedback/video', '/api/telemetry/events', '/api/video/x']) {
            const res = await proxy.handle(req(path, {method: 'POST', body: '{}'}), {...YT, tabId: 1});
            expect(res.status).toBe(403);
        }
        expect(f).not.toHaveBeenCalled();
    });

    test('beta on -> the same checks as handleFlibYoutubeProxy', async () => {
        let enabled = true;
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => enabled});
        expect((await proxy.handle(req('/api/session'), {...YT, tabId: 1})).status).toBe(202);
        expect((await proxy.handle(req('/api/session'), {url: 'https://evil.example/', tabId: 1})).status).toBe(403);
        enabled = false;
        expect((await proxy.handle(req('/api/session'), {...YT, tabId: 1})).status).toBe(403);
        expect(f).toHaveBeenCalledTimes(1);
    });
});

describe('FlibYoutubeProxy: /api/feedback/video at most 5 per minute per tab (I2)', () => {
    const feedback = () => req('/api/feedback/video', {method: 'POST', body: '{"video_id":"abc","verdict":"flag","anon_id":"x"}'});

    test('automatic playback errors stay local and do not use the manual feedback quota', async () => {
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => true});
        const body = JSON.stringify({verdict: 'unplayable', video_id: 'abc', anon_id: 'x', comment: 'embed-error:100 firefox'});
        for (let i = 0; i < 8; i++) {
            const result = await proxy.handle(req('/api/feedback/video', {method: 'POST', body}), YT);
            expect(result.status).toBe(204);
        }
        expect(f).not.toHaveBeenCalled();
        for (const verdict of ['like', 'dislike', 'flag', 'like', 'dislike']) {
            const vote = req('/api/feedback/video', {method: 'POST', body: JSON.stringify({verdict})});
            expect((await proxy.handle(vote, YT)).status).toBe(202);
        }
        expect(f).toHaveBeenCalledTimes(5);
        expect((await proxy.handle(feedback(), YT)).status).toBe(429);
    });

    test.each([null, '{', 'null', '[]', '{}', '{"verdict":"automatic"}', '{"verdict":["like"]}'])('invalid feedback %j stays local', async (body) => {
        const f = okFetch();
        const response = await handleFlibYoutubeProxy(req('/api/feedback/video?v=abc', {method: 'POST', body}), YT, f);
        expect(response.status).toBe(400);
        expect(f).not.toHaveBeenCalled();
    });

    test('the 6th request within a minute gets a local 429, no network; another tab has its own limit', async () => {
        let now = 1_000_000;
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => true, now: () => now});
        for (let i = 0; i < 5; i++) {
            expect((await proxy.handle(feedback(), {...YT, tabId: 7})).status).toBe(202);
            now += 1000;
        }
        const over = await proxy.handle(feedback(), {...YT, tabId: 7});
        expect(over.status).toBe(429);
        expect(f).toHaveBeenCalledTimes(5);
        // Other paths are not limited.
        expect((await proxy.handle(req('/api/session'), {...YT, tabId: 7})).status).toBe(202);
        // Another tab.
        expect((await proxy.handle(feedback(), {...YT, tabId: 8})).status).toBe(202);
        expect(f).toHaveBeenCalledTimes(7);
    });

    test('a refused request does not count; after a minute the window has room again', async () => {
        let now = 0;
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => true, now: () => now});
        for (let i = 0; i < 5; i++) { await proxy.handle(feedback(), {...YT, tabId: 1}); }
        for (let i = 0; i < 20; i++) { expect((await proxy.handle(feedback(), {...YT, tabId: 1})).status).toBe(429); }
        now += 60_000;
        expect((await proxy.handle(feedback(), {...YT, tabId: 1})).status).toBe(202);
        expect(f).toHaveBeenCalledTimes(6);
    });

    test('requests refused before the network (bad sender, bad body) do not count', async () => {
        const f = okFetch();
        const proxy = new FlibYoutubeProxy({fetchImpl: f, isEnabled: () => true, now: () => 0});
        const bad = /** @type {import('../ext/js/background/flib-youtube-proxy.js').ProxyRequest} */ (/** @type {unknown} */ ({...feedback(), body: {a: 1}}));
        for (let i = 0; i < 10; i++) { await proxy.handle(bad, {...YT, tabId: 1}); }
        for (let i = 0; i < 10; i++) { await proxy.handle(feedback(), {url: 'https://evil.example/', tabId: 1}); }
        expect((await proxy.handle(feedback(), {...YT, tabId: 1})).status).toBe(202);
    });
});
