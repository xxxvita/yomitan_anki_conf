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
import {Backend} from '../ext/js/background/backend.js';
import {FLIB_YOUTUBE_TRANSLATE_MAX_LINES, FlibYoutubeTranslate} from '../ext/js/background/flib-youtube-translate.js';
import {createFlibError} from '../ext/js/comm/flib-gateway-client.js';
import {FLIB_SENTENCE_MAX_CHARS} from '../ext/js/data/flib-pos.js';

/* eslint-disable no-underscore-dangle */

// eslint-disable-next-line jsdoc/no-undefined-types
/** @typedef {chrome.runtime.MessageSender} Sender */
const YT = /** @type {Sender} */ ({url: 'https://www.youtube.com/watch?v=abc', tab: {id: 1, incognito: false, url: 'https://www.youtube.com/watch?v=abc'}});

/**
 * @param {(key: string, sender?: Sender) => Promise<string>} [translate]
 * @param {boolean} [enabled]
 * @returns {{fn: import('vitest').Mock<(key: string, sender?: Sender) => Promise<string>>, service: FlibYoutubeTranslate}}
 */
function make(translate = async (key) => `RU:${key}`, enabled = true) {
    const fn = vi.fn(translate);
    return {fn, service: new FlibYoutubeTranslate({translate: fn, isEnabled: () => enabled, contribute: async () => {}})};
}

describe('flibYoutubeTranslateLines', () => {
    test('the gate: beta off or a sender that is not youtube.com is refused, nothing is translated', async () => {
        const off = make(void 0, false);
        await expect(off.service.translateLines({lines: ['Hi']}, YT)).rejects.toThrow(/beta is off/);
        const on = make();
        for (const url of ['https://example.com/', 'https://m.youtube.com/watch?v=abc', 'http://www.youtube.com/watch?v=abc', 'chrome-extension://abc/popup.html']) {
            await expect(on.service.translateLines({lines: ['Hi']}, /** @type {Sender} */ ({url})), url).rejects.toThrow(/not https:\/\/www\.youtube\.com/);
        }
        expect(off.fn).not.toHaveBeenCalled();
        expect(on.fn).not.toHaveBeenCalled();
    });

    test('at most 20 lines, strings only', async () => {
        expect(FLIB_YOUTUBE_TRANSLATE_MAX_LINES).toBe(20);
        const {service, fn} = make();
        const lines = Array.from({length: 20}, (_, i) => `line ${i}`);
        expect((await service.translateLines({lines}, YT)).results).toHaveLength(20);
        await expect(service.translateLines({lines: [...lines, 'one more']}, YT)).rejects.toThrow(/at most 20/);
        await expect(service.translateLines({lines: ['a', 7]}, YT)).rejects.toThrow(/at most 20/);
        await expect(service.translateLines({}, YT)).rejects.toThrow(/at most 20/);
        expect(fn).toHaveBeenCalledTimes(20);
    });

    test('lines are normalized; empty and too long ones get their own error without a request', async () => {
        const {service, fn} = make();
        const answer = await service.translateLines({lines: ['  Hi  there \n', '   ', 'x'.repeat(FLIB_SENTENCE_MAX_CHARS + 1), 'Bye']}, YT);
        expect(answer).toEqual({results: [{ru: 'RU:Hi there'}, {error: 'flib_word_empty'}, {error: 'flib_sentence_too_long'}, {ru: 'RU:Bye'}]});
        expect(fn.mock.calls.map((c) => c[0])).toEqual(['Hi there', 'Bye']);
        expect(fn.mock.calls[0][1]).toBe(YT);
    });

    test.each([
        'llm_quota_exhausted',
        'flib_key_missing',
        'flib_key_invalid',
        'flib_service_unavailable',
        'flib_timeout',
        // A refusal of the key or the request repeats on every line: 403 with any body code, llm_rejected (400, 402).
        'flib_key_revoked',
        'flib_key_expired',
        'flib_forbidden',
        'llm_rejected',
        'flib_http_error',
    ])('%s stops at once: what is translated, and the code; no retry', async (code) => {
        const {service, fn} = make(async (key) => {
            if (key === 'two') { throw createFlibError(code, 429); }
            return `RU:${key}`;
        });
        expect(await service.translateLines({lines: ['one', 'two', 'three']}, YT)).toEqual({results: [{ru: 'RU:one'}], stopCode: code});
        expect(fn).toHaveBeenCalledTimes(2);
    });

    test('an error that is no flib error stops too (counted as the gateway not answering)', async () => {
        const {service, fn} = make(async () => { throw new Error('boom'); });
        expect(await service.translateLines({lines: ['one', 'two']}, YT)).toEqual({results: [], stopCode: 'flib_service_unavailable'});
        expect(fn).toHaveBeenCalledTimes(1);
    });

    test('a rate limit stops with its Retry-After', async () => {
        const {service} = make(async () => { throw createFlibError('flib_rate_limited', 429, {retryAfterSec: 7}); });
        expect(await service.translateLines({lines: ['one', 'two']}, YT)).toEqual({results: [], stopCode: 'flib_rate_limited', retryAfterSec: 7});
    });

    test('a 403 stops with its reason code and stopStatus 403 (the page says the key has no right to it); no other status goes', async () => {
        const reason = make(async () => { throw createFlibError('youtube_translate_forbidden', 403, {reason: 'youtube_translate_forbidden'}); });
        expect(await reason.service.translateLines({lines: ['one']}, YT)).toEqual({results: [], stopCode: 'youtube_translate_forbidden', stopStatus: 403});
        const refused = make(async () => { throw createFlibError('llm_rejected', 402); });
        expect(await refused.service.translateLines({lines: ['one']}, YT)).toEqual({results: [], stopCode: 'llm_rejected'});
    });

    test('a line the model cannot answer gets its error and the next lines go on', async () => {
        const {service} = make(async (key) => {
            if (key === 'two') { throw createFlibError('llm_bad_answer', 200); }
            return `RU:${key}`;
        });
        expect(await service.translateLines({lines: ['one', 'two', 'three']}, YT)).toEqual({results: [{ru: 'RU:one'}, {error: 'llm_bad_answer'}, {ru: 'RU:three'}]});
    });
});

describe('Backend._translateSentenceCached (shared by flibSentenceTranslate and flibYoutubeTranslateLines)', () => {
    /**
     * @param {?string} cached
     * @returns {{translateSentence: import('vitest').Mock, read: import('vitest').Mock, write: import('vitest').Mock, ctx: object}}
     */
    function context(cached) {
        const translateSentence = vi.fn(async () => ({translation: 'Свежий.'}));
        const read = vi.fn(async () => cached);
        const write = vi.fn(async () => {});
        return {translateSentence, read, write, ctx: {_flibGateway: {translateSentence}, _readFlibSentenceCache: read, _writeFlibSentenceCache: write}};
    }
    const call = async (/** @type {object} */ ctx, /** @type {string} */ key, /** @type {boolean} */ allowed) => await Backend.prototype._translateSentenceCached.call(/** @type {*} */ (ctx), key, allowed);

    test('a cache hit makes no request', async () => {
        const c = context('Из кэша.');
        expect(await call(c.ctx, 'Hi there', true)).toBe('Из кэша.');
        expect(c.translateSentence).not.toHaveBeenCalled();
        expect(c.write).not.toHaveBeenCalled();
    });

    test('a miss asks the gateway and keeps the answer', async () => {
        const c = context(null);
        expect(await call(c.ctx, 'Hi there', true)).toBe('Свежий.');
        expect(c.translateSentence).toHaveBeenCalledWith('Hi there');
        expect(c.write).toHaveBeenCalledWith('Hi there', 'Свежий.');
    });

    test('without the cache (incognito): neither read nor written', async () => {
        const c = context('Из кэша.');
        expect(await call(c.ctx, 'Hi there', false)).toBe('Свежий.');
        expect(c.read).not.toHaveBeenCalled();
        expect(c.write).not.toHaveBeenCalled();
    });
});

/* eslint-enable no-underscore-dangle */
