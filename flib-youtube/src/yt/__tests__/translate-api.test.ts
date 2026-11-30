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
import {afterEach, beforeEach, describe, expect, it, vi, type MockInstance} from 'vitest';
import {NO_REPLY_ERROR} from '../translate-store';
import {MAX_LINES, contributionOf, installTranslateLines, isNoReplyError, linesInWindow, mapAnswer, rememberSubtitles, translateWindow, ytTranslateNote, ytTranslateText, type SubtitleCue} from '../translate-api';

const cue = (start: number, end: number, en: string, ru = ''): SubtitleCue => ({start, end, text_en: en, text_ru: ru});
const LINES = [cue(1, 2, 'One.'), cue(2.5, 4, 'Two.'), cue(4.5, 6, 'Three.')];

let warn: MockInstance<typeof console.warn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => { /* asserted */ }); });
afterEach(() => { warn.mockRestore(); });

describe('mapAnswer', () => {
    it('all translated: ok with en, ru and the times, source gpt, the counts', () => {
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}, {ru: 'Два.'}, {ru: 'Три.'}]})).toEqual({
            status: 'ok', source: 'gpt', wanted: 3, sent: 3,
            cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}, {en: 'Two.', ru: 'Два.', start: 2.5, end: 4}, {en: 'Three.', ru: 'Три.', start: 4.5, end: 6}],
        });
    });

    it('stopped midway: ok with what is translated and why it stopped (a rate limit with its wait)', () => {
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'llm_quota_exhausted'})).toEqual({status: 'ok', source: 'gpt', wanted: 3, sent: 3, cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}], stop: 'Лимит ИИ на месяц исчерпан'});
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'flib_rate_limited', retryAfterSec: 9})).toMatchObject({status: 'ok', stop: 'повторите через 9 с'});
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}, {error: 'llm_bad_answer'}, {ru: 'Три.'}]})).not.toHaveProperty('stop');
    });

    it('nothing translated and rate limited: busy 429 with its Retry-After (clamped), or 5 s without one', () => {
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited', retryAfterSec: 7})).toEqual({status: 'busy', kind: '429', retryAfterSec: 7});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited'})).toEqual({status: 'busy', kind: '429', retryAfterSec: 5});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited', retryAfterSec: 99999})).toEqual({status: 'busy', kind: '429', retryAfterSec: 3600});
    });

    it('the gateway not answering: busy 503 for 5 s', () => {
        for (const stopCode of ['flib_service_unavailable', 'flib_timeout']) {
            expect(mapAnswer(LINES, {results: [], stopCode})).toEqual({status: 'busy', kind: '503', retryAfterSec: 5});
        }
    });

    it('quota, no key, key refused: an error with its own text; any other stop: unavailable', () => {
        expect(mapAnswer(LINES, {results: [], stopCode: 'llm_quota_exhausted'})).toEqual({status: 'error', message: 'Лимит ИИ на месяц исчерпан'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_missing'})).toEqual({status: 'error', message: 'Нужен личный ключ (Настройки расширения → Личный ключ)'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_invalid'})).toEqual({status: 'error', message: 'Личный ключ не принят'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_http_error'})).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'some_reason', stopStatus: 400})).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
    });

    it('flib_forbidden or any reason code of a 403: the translation is not in the key', () => {
        const forbidden = {status: 'error', message: 'Перевод не входит в Ваш ключ'};
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_forbidden'})).toEqual(forbidden);
        expect(mapAnswer(LINES, {results: [], stopCode: 'youtube_translate_forbidden', stopStatus: 403})).toEqual(forbidden);
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'demo_forbidden', stopStatus: 403})).toMatchObject({status: 'ok', stop: 'Перевод не входит в Ваш ключ'});
        // A refused, revoked or expired key comes with status 403 as well: its code says more.
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_invalid', stopStatus: 403})).toEqual({status: 'error', message: 'Личный ключ не принят'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_revoked', stopStatus: 403})).toEqual({status: 'error', message: 'Личный ключ не принят'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_expired', stopStatus: 403})).toEqual({status: 'error', message: 'Срок действия ключа закончился'});
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'flib_key_expired', stopStatus: 403})).toMatchObject({status: 'ok', stop: 'Срок действия ключа закончился'});
    });

    it('llm_rejected: the gateway refused the request', () => {
        expect(mapAnswer(LINES, {results: [], stopCode: 'llm_rejected'})).toEqual({status: 'error', message: 'Шлюз отказал в запросе перевода'});
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'llm_rejected'})).toMatchObject({status: 'ok', stop: 'Шлюз отказал в запросе перевода'});
    });

    it('the stop code goes to the console, alone; a full translation says nothing', () => {
        mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'llm_rejected'});
        mapAnswer(LINES, {results: [], stopCode: 'youtube_translate_forbidden', stopStatus: 403});
        mapAnswer(LINES, null);
        expect(warn.mock.calls).toEqual([['[flib-youtube] translate:', 'llm_rejected'], ['[flib-youtube] translate:', 'youtube_translate_forbidden'], ['[flib-youtube] translate:', 'bad_answer']]);
        warn.mockClear();
        mapAnswer(LINES, {results: [{ru: 'Раз.'}, {ru: 'Два.'}, {ru: 'Три.'}]});
        expect(warn).not.toHaveBeenCalled();
    });

    it('nothing translated otherwise, or a malformed answer: the unavailable error', () => {
        const unavailable = {status: 'error', message: 'Перевод сейчас недоступен'};
        expect(mapAnswer(LINES, {results: [{error: 'llm_bad_answer'}, {error: 'llm_bad_answer'}, {ru: '  '}]})).toEqual(unavailable);
        for (const bad of [null, 'x', {}, {results: 'x'}]) { expect(mapAnswer(LINES, bad)).toEqual(unavailable); }
    });

    it('English with the copy\'s locale', async () => {
        const i18n = await import('flib-site/player/i18n');
        i18n.setLocale('en');
        try {
            expect(mapAnswer(LINES, {results: [], stopCode: 'llm_quota_exhausted'})).toEqual({status: 'error', message: 'The monthly AI limit is used up'});
            expect(ytTranslateText('translateBusy429', {s: 3})).toBe('Too often — try again in 3 s');
            expect(mapAnswer(LINES, {results: [], stopCode: 'flib_forbidden'})).toEqual({status: 'error', message: 'Translation is not included in your key'});
            expect(mapAnswer(LINES, {results: [], stopCode: 'llm_rejected'})).toEqual({status: 'error', message: 'The gateway refused the translation request'});
            expect(ytTranslateText('translateNoReply')).toBe('The extension\'s background did not answer — reload the page or the extension (chrome://extensions)');
            expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_expired', stopStatus: 403})).toEqual({status: 'error', message: 'The key has expired'});
        } finally {
            i18n.setLocale('ru');
        }
        expect(ytTranslateText('translateBusy503', {s: 5})).toBe('Переводчик занят — попробуйте через 5 с');
    });
});

describe('ytTranslateNote (the one toast of an incomplete translation)', () => {
    const ok = (done: number, wanted: number, sent = wanted, stop?: string) => ({status: 'ok', source: 'gpt', cues: Array.from({length: done}, () => ({})), wanted, sent, ...(stop === undefined ? {} : {stop})});
    it('everything translated: nothing to say; not this module\'s result: null (the copy\'s own toast)', () => {
        expect(ytTranslateNote(ok(3, 3), 0)).toBe('');
        expect(ytTranslateNote({status: 'ok', cues: [], source: ''}, 2)).toBeNull();
        expect(ytTranslateNote({status: 'busy'}, 0)).toBeNull();
    });
    it('partial, the 20-line cap, the 2-minute cut and the reason, in one toast', () => {
        expect(ytTranslateNote(ok(1, 3, 3, 'Лимит ИИ на месяц исчерпан'), 0)).toBe('Переведено 1 из 3; Лимит ИИ на месяц исчерпан');
        expect(ytTranslateNote(ok(20, 25, 20), 0)).toBe('Переведено 20 из 25; за раз не больше 20 строк');
        expect(ytTranslateNote(ok(4, 4), 3)).toBe('Переведено 4 из 4; окно A-B обрезано до 2 минут');
        expect(ytTranslateNote(ok(2, 25, 20, 'повторите через 7 с'), 1)).toBe('Переведено 2 из 25; за раз не больше 20 строк; окно A-B обрезано до 2 минут; повторите через 7 с');
    });
});

describe('linesInWindow', () => {
    it('the copy\'s pick for the current line: rolling auto-captions overlapping it are not sent (one press, one line)', () => {
        // Rolling captions: each line starts before the previous one ends.
        const rolling = [cue(10, 13, 'Before'), cue(12, 15, 'Current'), cue(14, 17, 'After')];
        expect(linesInWindow(rolling, 12000, 15000).map((c) => c.text_en)).toEqual(['Current']);
    });
    it('the A-B window: the lines from the first start to the last end; cues with corpus RU or without EN are not sent', () => {
        const cues = [cue(0.4, 3.6, 'A', 'А'), cue(3.9, 7.8, 'B'), cue(8.1, 11.5, '  '), cue(11.9, 15.6, 'C'), cue(15.2, 18, 'D')];
        expect(linesInWindow(cues, 400, 15600).map((c) => c.text_en)).toEqual(['B', 'C']);
        expect(linesInWindow(cues, 7800, 8100)).toEqual([]);
    });
    it('a window cut at 2 minutes keeps the line it cut (as the copy\'s includedIdx)', () => {
        const cues = [cue(0, 60, 'First'), cue(60, 119, 'Second'), cue(119.5, 130, 'Cut')];
        expect(linesInWindow(cues, 0, 120000).map((c) => c.text_en)).toEqual(['First', 'Second', 'Cut']);
        expect(linesInWindow(cues, 0, 119000).map((c) => c.text_en)).toEqual(['First', 'Second']);
    });
    it('not capped here: translateWindow sends at most 20', () => {
        const many = Array.from({length: 30}, (_, i) => cue(i, i + 0.5, `L${i}`));
        expect(linesInWindow(many, 0, 60000)).toHaveLength(30);
        expect(MAX_LINES).toBe(20);
    });
});

describe('translateWindow', () => {
    afterEach(() => { installTranslateLines(null); });
    const subtitleBody = JSON.stringify({cues: [{start: 1, end: 2, text_en: 'One.', text_ru: ''}, {start: 2.5, end: 4, text_en: 'Two.', text_ru: 'Два.'}]});

    it('sends the EN lines of the copy\'s own subtitle answer and maps the background\'s answer', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidAAAAAAAA', 200, subtitleBody);
        const translateLines = vi.fn(async () => ({results: [{ru: 'Раз.'}]}));
        installTranslateLines({translateLines});
        expect(await translateWindow('vidAAAAAAAA', 1000, 4000)).toEqual({status: 'ok', source: 'gpt', wanted: 1, sent: 1, cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}]});
        // With the contribution: the video and the line's cue in the parsed EN track (index, ms).
        expect(translateLines).toHaveBeenCalledWith(['One.'], {videoId: 'vidAAAAAAAA', cues: [{seg_index: 0, from_ms: 1000, to_ms: 2000}]});
    });

    it('the contribution: seg_index is the cue\'s index in the parsed EN track, times its own start and end in whole ms, parallel to the lines', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidGGGGGGGG', 200, JSON.stringify({cues: [
            {start: 0.5, end: 1, text_en: 'Has RU.', text_ru: 'Есть.'},
            {start: 'bad', end: 1, text_en: 'Dropped by the parser.'},
            {start: 1.0004, end: 2.4996, text_en: 'One.', text_ru: ''},
            {start: 2.5, end: 3, text_en: '  ', text_ru: ''},
            {start: 3.25, end: 3.75, text_en: 'Two.', text_ru: ''},
        ]}));
        const translateLines = vi.fn(async (lines: string[]) => ({results: lines.map(() => ({ru: 'x'}))}));
        installTranslateLines({translateLines});
        await translateWindow('vidGGGGGGGG', 500, 3750);
        expect(translateLines).toHaveBeenCalledWith(['One.', 'Two.'], {videoId: 'vidGGGGGGGG', cues: [{seg_index: 1, from_ms: 1000, to_ms: 2500}, {seg_index: 3, from_ms: 3250, to_ms: 3750}]});
    });

    it('contributionOf: the same cue objects of the track; at most the lines sent', () => {
        const track = [cue(0, 1, 'A'), cue(1, 2, 'B'), cue(2, 3, 'C')];
        expect(contributionOf('vidHHHHHHHH', track, [track[2], track[0]])).toEqual({videoId: 'vidHHHHHHHH', cues: [{seg_index: 2, from_ms: 2000, to_ms: 3000}, {seg_index: 0, from_ms: 0, to_ms: 1000}]});
        expect(contributionOf('vidHHHHHHHH', track, [])).toEqual({videoId: 'vidHHHHHHHH', cues: []});
    });

    it('only GET 200 answers of /api/youtube/subtitles are kept', async () => {
        const translateLines = vi.fn(async () => ({results: [{ru: 'x'}]}));
        installTranslateLines({translateLines});
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidBBBBBBBB', 404, subtitleBody);
        rememberSubtitles('POST', '/api/youtube/subtitles?v=vidBBBBBBBB', 200, subtitleBody);
        rememberSubtitles('GET', '/api/youtube/subtitles/translate?v=vidBBBBBBBB', 200, subtitleBody);
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidBBBBBBBB', 200, 'not json');
        expect(await translateWindow('vidBBBBBBBB', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
        expect(translateLines).not.toHaveBeenCalled();
    });

    it('at most 20 lines per press; the rest counts as wanted', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidDDDDDDDD', 200, JSON.stringify({cues: Array.from({length: 25}, (_, i) => ({start: i, end: i + 0.5, text_en: `L${i}`, text_ru: ''}))}));
        const translateLines = vi.fn(async (lines: string[]) => ({results: lines.map((l) => ({ru: `RU ${l}`}))}));
        installTranslateLines({translateLines});
        const r = await translateWindow('vidDDDDDDDD', 0, 30000);
        expect(translateLines.mock.calls[0][0]).toHaveLength(20);
        expect(r).toMatchObject({status: 'ok', wanted: 25, sent: 20});
        expect(ytTranslateNote(r, 0)).toBe('Переведено 20 из 25; за раз не больше 20 строк');
    });

    it('nothing to send: empty; no background or a failed call: the unavailable error', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidCCCCCCCC', 200, subtitleBody);
        expect(await translateWindow('vidCCCCCCCC', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
        installTranslateLines({translateLines: vi.fn(async () => ({results: []}))});
        expect(await translateWindow('vidCCCCCCCC', 2500, 4000)).toEqual({status: 'empty'});
        installTranslateLines({translateLines: async () => { throw new Error('no service worker'); }});
        expect(await translateWindow('vidCCCCCCCC', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
    });

    const noAnswer = {status: 'error', message: 'Фон расширения не ответил — перезагрузите страницу или расширение (chrome://extensions)'};
    const noReply = (): Error => Object.assign(new Error('flibYoutubeTranslateLines: no result'), {name: NO_REPLY_ERROR});

    it('the background did not answer (empty reply, closed message channel or port, orphaned content script): reload the page or the extension', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidEEEEEEEE', 200, subtitleBody);
        for (const error of [
            noReply(),
            new Error('A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'),
            new Error('The message port closed before a response was received.'),
            new Error('Extension context invalidated.'),
        ]) {
            installTranslateLines({translateLines: async () => { throw error; }});
            expect(await translateWindow('vidEEEEEEEE', 1000, 4000)).toEqual(noAnswer);
        }
        expect(warn.mock.calls).toEqual(Array.from({length: 4}, () => ['[flib-youtube] translate:', 'no_reply']));
    });

    it('any other rejection: unavailable, and only the error\'s name goes to the console', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidFFFFFFFF', 200, subtitleBody);
        for (const error of [new Error('flibYoutubeTranslateLines: the beta is off'), new TypeError('Failed to fetch'), 'boom']) {
            installTranslateLines({translateLines: async () => { throw error; }});
            expect(await translateWindow('vidFFFFFFFF', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
        }
        expect(warn.mock.calls).toEqual([['[flib-youtube] translate:', 'Error'], ['[flib-youtube] translate:', 'TypeError'], ['[flib-youtube] translate:', 'error']]);
        expect(JSON.stringify(warn.mock.calls)).not.toMatch(/One\.|beta is off|Failed/);
    });

    it('isNoReplyError: only the no-reply error and Chrome\'s three texts', () => {
        expect(isNoReplyError(noReply())).toBe(true);
        expect(isNoReplyError(new Error('The message port closed before a response was received.'))).toBe(true);
        expect(isNoReplyError(new Error('Extension context invalidated.'))).toBe(true);
        expect(isNoReplyError(new Error('flibYoutubeTranslateLines: no result'))).toBe(false);
        expect(isNoReplyError(new Error('Could not establish connection. Receiving end does not exist.'))).toBe(false);
        expect(isNoReplyError(null)).toBe(false);
        expect(isNoReplyError('The message port closed before a response was received.')).toBe(false);
    });
});
