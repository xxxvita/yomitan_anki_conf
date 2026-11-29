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
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MAX_LINES, installTranslateLines, linesInWindow, mapAnswer, rememberSubtitles, translateWindow, type SubtitleCue} from '../translate-api';

const cue = (start: number, end: number, en: string, ru = ''): SubtitleCue => ({start, end, text_en: en, text_ru: ru});
const LINES = [cue(1, 2, 'One.'), cue(2.5, 4, 'Two.'), cue(4.5, 6, 'Three.')];

describe('mapAnswer', () => {
    it('all translated: ok with en, ru and the times, source gpt, no note', () => {
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}, {ru: 'Два.'}, {ru: 'Три.'}]}, 'ru')).toEqual({
            status: 'ok', source: 'gpt',
            cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}, {en: 'Two.', ru: 'Два.', start: 2.5, end: 4}, {en: 'Three.', ru: 'Три.', start: 4.5, end: 6}],
        });
    });

    it('stopped midway: ok with what is translated and a note with the count', () => {
        const r = mapAnswer(LINES, {results: [{ru: 'Раз.'}], stopCode: 'llm_quota_exhausted'}, 'ru');
        expect(r).toEqual({status: 'ok', source: 'gpt', cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}], note: 'Переведено 1 из 3'});
        expect(mapAnswer(LINES, {results: [{ru: 'Раз.'}, {error: 'llm_bad_answer'}, {ru: 'Три.'}]}, 'en')).toMatchObject({status: 'ok', note: 'Translated 2 of 3'});
    });

    it('rate limited: busy 429 with its Retry-After (clamped), or 5 s without one', () => {
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited', retryAfterSec: 7}, 'ru')).toEqual({status: 'busy', kind: '429', retryAfterSec: 7});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited'}, 'ru')).toEqual({status: 'busy', kind: '429', retryAfterSec: 5});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_rate_limited', retryAfterSec: 99999}, 'ru')).toEqual({status: 'busy', kind: '429', retryAfterSec: 3600});
    });

    it('the gateway not answering: busy 503 for 5 s', () => {
        for (const stopCode of ['flib_service_unavailable', 'flib_timeout']) {
            expect(mapAnswer(LINES, {results: [], stopCode}, 'ru')).toEqual({status: 'busy', kind: '503', retryAfterSec: 5});
        }
    });

    it('quota, no key, key refused: an error with its own text, in both locales', () => {
        expect(mapAnswer(LINES, {results: [], stopCode: 'llm_quota_exhausted'}, 'ru')).toEqual({status: 'error', message: 'Лимит ИИ на месяц исчерпан'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_missing'}, 'ru')).toEqual({status: 'error', message: 'Нужен личный ключ (Настройки расширения → Личный ключ)'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'flib_key_invalid'}, 'ru')).toEqual({status: 'error', message: 'Личный ключ не принят'});
        expect(mapAnswer(LINES, {results: [], stopCode: 'llm_quota_exhausted'}, 'en')).toEqual({status: 'error', message: 'The monthly AI limit is used up'});
    });

    it('nothing translated otherwise, or a malformed answer: the unavailable error', () => {
        const unavailable = {status: 'error', message: 'Перевод сейчас недоступен'};
        expect(mapAnswer(LINES, {results: [{error: 'llm_rejected'}, {error: 'llm_bad_answer'}, {ru: '  '}]}, 'ru')).toEqual(unavailable);
        for (const bad of [null, 'x', {}, {results: 'x'}]) { expect(mapAnswer(LINES, bad, 'ru')).toEqual(unavailable); }
    });
});

describe('linesInWindow', () => {
    it('the copy\'s window rule; cues with corpus RU or without EN are not sent; at most 20', () => {
        const cues = [cue(0.4, 3.6, 'A', 'А'), cue(3.9, 7.8, 'B'), cue(8.1, 11.5, '  '), cue(11.9, 15.6, 'C')];
        expect(linesInWindow(cues, 3900, 15600).map((c) => c.text_en)).toEqual(['B', 'C']);
        expect(linesInWindow(cues, 7800, 8100)).toEqual([]);
        const many = Array.from({length: 30}, (_, i) => cue(i, i + 0.5, `L${i}`));
        expect(linesInWindow(many, 0, 60000)).toHaveLength(MAX_LINES);
    });
});

describe('translateWindow', () => {
    afterEach(() => { installTranslateLines(null); });
    const subtitleBody = JSON.stringify({cues: [{start: 1, end: 2, text_en: 'One.', text_ru: ''}, {start: 2.5, end: 4, text_en: 'Two.', text_ru: 'Два.'}]});

    it('sends the EN lines of the copy\'s own subtitle answer and maps the background\'s answer', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidAAAAAAAA', 200, subtitleBody);
        const translateLines = vi.fn(async () => ({results: [{ru: 'Раз.'}]}));
        installTranslateLines({translateLines});
        expect(await translateWindow('vidAAAAAAAA', 1000, 4000)).toEqual({status: 'ok', source: 'gpt', cues: [{en: 'One.', ru: 'Раз.', start: 1, end: 2}]});
        expect(translateLines).toHaveBeenCalledWith(['One.']);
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

    it('nothing to send: empty; no background or a failed call: the unavailable error', async () => {
        rememberSubtitles('GET', '/api/youtube/subtitles?v=vidCCCCCCCC', 200, subtitleBody);
        expect(await translateWindow('vidCCCCCCCC', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
        installTranslateLines({translateLines: vi.fn(async () => ({results: []}))});
        expect(await translateWindow('vidCCCCCCCC', 2500, 4000)).toEqual({status: 'empty'});
        installTranslateLines({translateLines: async () => { throw new Error('no service worker'); }});
        expect(await translateWindow('vidCCCCCCCC', 1000, 4000)).toEqual({status: 'error', message: 'Перевод сейчас недоступен'});
    });
});
