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

import {getFlibErrorCode, VIDEO_ID_PATTERN} from '../comm/flib-gateway-client.js';
import {FLIB_SENTENCE_MAX_CHARS, normalizeSentenceKey} from '../data/flib-pos.js';
import {mayUseSentenceCache} from './flib-sentence-cache-policy.js';
import {isYoutubeSender} from './flib-youtube-proxy.js';

/*
 * «Перевести» панели на youtube.com (решение владельца 2026-11-29): строки субтитров переводятся
 * здесь, в фоне, личным ключом расширения тем же путём, что перевод фразы для Anki
 * (flibSentenceTranslate): общий кэш предложений, затем шлюз POST /v1/openai/chat/completions
 * с FLIB_TRANSLATE_SYSTEM_PROMPT. Тратит месячный лимит ИИ ключа.
 * Правила: бета включена, отправитель — https://www.youtube.com (isYoutubeSender), как у
 * flibYoutubeRouteClip.
 * - не больше FLIB_YOUTUBE_TRANSLATE_MAX_LINES строк за вызов (окно A-B в 2 мин — около 20 реплик);
 * - каждая строка нормализуется как в flibSentenceTranslate; пустая или длиннее
 *   FLIB_SENTENCE_MAX_CHARS не уходит в сеть, у неё своя ошибка;
 * - строки по одной, без повторов (таймаут не повторяется: шлюз мог списать запрос);
 * - любая ошибка, кроме ответа модели, который не разобрался (llm_bad_answer, дело в строке),
 *   останавливает перевод: ответ — то, что уже переведено, и код остановки. Отказ по ключу
 *   (403 с любым кодом, llm_rejected), лимит, частота, недоступность шлюза повторились бы на каждой
 *   следующей строке, а каждая попытка может стоить денег.
 * Странице уходят только переводы и коды ошибок; у отказа 403 ещё `stopStatus: 403` — по нему страница
 * отличает «перевод не входит в ключ» (код тогда — причина из тела 403) от прочих кодов.
 *
 * Вклад в общую базу субтитров (решение владельца 2026-11-30): если страница прислала `videoId` и `cues`
 * (тайминги реплик EN-дорожки, параллельно `lines`), строки, получившие RU в этом нажатии (из кэша
 * предложений тоже), уходят на шлюз одним запросом (FlibYoutubeContribute). Ответ странице его не ждёт и от
 * него не зависит. Негодный `videoId`, `cues` не той длины или не целые числа — без вклада вовсе; реплика
 * нулевой длины (from_ms >= to_ms) — без своей строки, остальные идут; перевод идёт как обычно. Отметки — в
 * памяти, если кэш предложений нельзя (инкогнито, mayUseSentenceCache).
 */

/** At most this many lines per call. */
export const FLIB_YOUTUBE_TRANSLATE_MAX_LINES = 20;

/** The only gateway error that belongs to the line itself (the model's answer did not parse): the next lines go on. */
const LINE_ERRORS = new Set(['llm_bad_answer']);

/** @typedef {{ru: string} | {error: string}} LineResult */
/** @typedef {{results: LineResult[], stopCode?: string, retryAfterSec?: number, stopStatus?: number}} TranslateLinesAnswer */
/** @typedef {{seg_index: number, from_ms: number, to_ms: number}} CueTiming */
/** @typedef {import('./flib-youtube-contribute.js').ContributionCue} ContributionCue */
/** @typedef {(videoId: string, cues: ContributionCue[], options: {persist: boolean}) => Promise<void>} ContributeFn */

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isNonNegativeInteger(value) {
    return Number.isSafeInteger(value) && /** @type {number} */ (value) >= 0;
}

/**
 * The contribution part of the params: an 11-character video id and one timing of non-negative integers per line;
 * anything else: null (no contribution). A timing with from_ms >= to_ms (a zero-length cue after rounding) is null
 * in `cues`: its line is left out, the others go.
 * @param {{videoId?: unknown, cues?: unknown}} params
 * @param {number} lineCount
 * @returns {?{videoId: string, cues: Array<?CueTiming>}}
 */
function readContribution(params, lineCount) {
    const {videoId, cues} = params;
    if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId) || !Array.isArray(cues) || cues.length !== lineCount) { return null; }
    /** @type {Array<?CueTiming>} */
    const timings = [];
    for (const cue of /** @type {unknown[]} */ (cues)) {
        if (typeof cue !== 'object' || cue === null) { return null; }
        const {seg_index: segIndex, from_ms: fromMs, to_ms: toMs} = /** @type {Record<string, unknown>} */ (cue);
        if (!isNonNegativeInteger(segIndex) || !isNonNegativeInteger(fromMs) || !isNonNegativeInteger(toMs)) { return null; }
        timings.push(fromMs < toMs ? {seg_index: segIndex, from_ms: fromMs, to_ms: toMs} : null);
    }
    return {videoId, cues: timings};
}

export class FlibYoutubeTranslate {
    /**
     * @param {{translate: (key: string, sender: chrome.runtime.MessageSender) => Promise<string>, isEnabled: () => boolean, contribute: ContributeFn}} details
     *   `translate`: one normalized line through the sentence cache and the gateway (Backend._translateSentenceCached);
     *   `contribute`: FlibYoutubeContribute.contribute (never rejects; not awaited).
     */
    constructor({translate, isEnabled, contribute}) {
        /** @type {(key: string, sender: chrome.runtime.MessageSender) => Promise<string>} */
        this._translate = translate;
        /** @type {() => boolean} */
        this._isEnabled = isEnabled;
        /** @type {ContributeFn} */
        this._contribute = contribute;
    }

    /**
     * @param {unknown} params `{lines: string[], videoId?: string, cues?: Array<{seg_index, from_ms, to_ms}>}`
     * @param {chrome.runtime.MessageSender} sender
     * @returns {Promise<TranslateLinesAnswer>}
     * @throws {Error} The beta is off, the sender is not youtube.com, or the lines are not an array of at most
     *   FLIB_YOUTUBE_TRANSLATE_MAX_LINES strings.
     */
    async translateLines(params, sender) {
        if (!this._isEnabled()) { throw new Error('flibYoutubeTranslateLines: the beta is off'); }
        if (!isYoutubeSender(sender?.url)) { throw new Error('flibYoutubeTranslateLines: sender is not https://www.youtube.com'); }
        const record = /** @type {{lines?: unknown, videoId?: unknown, cues?: unknown}} */ (params ?? {});
        const lines = record.lines;
        if (!Array.isArray(lines) || lines.length > FLIB_YOUTUBE_TRANSLATE_MAX_LINES || !lines.every((l) => typeof l === 'string')) {
            throw new Error(`flibYoutubeTranslateLines: lines must be at most ${FLIB_YOUTUBE_TRANSLATE_MAX_LINES} strings`);
        }
        const contribution = readContribution(record, lines.length);
        const answer = await this._translateAll(/** @type {string[]} */ (lines), sender);
        if (contribution !== null) {
            /** @type {ContributionCue[]} */
            const cues = [];
            for (let i = 0; i < answer.results.length; ++i) {
                const result = answer.results[i];
                const timing = contribution.cues[i];
                const ru = 'ru' in result && typeof result.ru === 'string' ? result.ru.trim() : '';
                if (timing !== null && ru !== '') { cues.push({...timing, ru}); }
            }
            if (cues.length > 0) {
                // Not awaited: the answer goes to the page first and does not depend on the contribution. Started in a
                // microtask, so even a synchronous throw of `contribute` cannot reach the answer.
                const {videoId} = contribution;
                const persist = mayUseSentenceCache(true, sender);
                void Promise.resolve().then(async () => await this._contribute(videoId, cues, {persist})).catch(() => {});
            }
        }
        return answer;
    }

    /**
     * @param {string[]} lines
     * @param {chrome.runtime.MessageSender} sender
     * @returns {Promise<TranslateLinesAnswer>}
     */
    async _translateAll(lines, sender) {
        /** @type {LineResult[]} */
        const results = [];
        for (const line of lines) {
            const key = normalizeSentenceKey(line);
            if (key === '') {
                results.push({error: 'flib_word_empty'});
                continue;
            }
            if (key.length > FLIB_SENTENCE_MAX_CHARS) {
                results.push({error: 'flib_sentence_too_long'});
                continue;
            }
            try {
                results.push({ru: await this._translate(key, sender)});
            } catch (e) {
                const code = getFlibErrorCode(e) ?? 'flib_service_unavailable';
                if (!LINE_ERRORS.has(code)) {
                    /** @type {TranslateLinesAnswer} */
                    const answer = {results, stopCode: code};
                    const data = /** @type {{data?: {retryAfterSec?: unknown, status?: unknown}}} */ (e).data;
                    if (typeof data?.retryAfterSec === 'number') { answer.retryAfterSec = data.retryAfterSec; }
                    if (data?.status === 403) { answer.stopStatus = 403; }
                    return answer;
                }
                results.push({error: code});
            }
        }
        return {results};
    }
}
