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

import {getFlibErrorCode} from '../comm/flib-gateway-client.js';
import {FLIB_SENTENCE_MAX_CHARS, normalizeSentenceKey} from '../data/flib-pos.js';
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
 */

/** At most this many lines per call. */
export const FLIB_YOUTUBE_TRANSLATE_MAX_LINES = 20;

/** The only gateway error that belongs to the line itself (the model's answer did not parse): the next lines go on. */
const LINE_ERRORS = new Set(['llm_bad_answer']);

/** @typedef {{ru: string} | {error: string}} LineResult */
/** @typedef {{results: LineResult[], stopCode?: string, retryAfterSec?: number, stopStatus?: number}} TranslateLinesAnswer */

export class FlibYoutubeTranslate {
    /**
     * @param {{translate: (key: string, sender: chrome.runtime.MessageSender) => Promise<string>, isEnabled: () => boolean}} details
     *   `translate`: one normalized line through the sentence cache and the gateway (Backend._translateSentenceCached).
     */
    constructor({translate, isEnabled}) {
        /** @type {(key: string, sender: chrome.runtime.MessageSender) => Promise<string>} */
        this._translate = translate;
        /** @type {() => boolean} */
        this._isEnabled = isEnabled;
    }

    /**
     * @param {unknown} params `{lines: string[]}`
     * @param {chrome.runtime.MessageSender} sender
     * @returns {Promise<TranslateLinesAnswer>}
     * @throws {Error} The beta is off, the sender is not youtube.com, or the lines are not an array of at most
     *   FLIB_YOUTUBE_TRANSLATE_MAX_LINES strings.
     */
    async translateLines(params, sender) {
        if (!this._isEnabled()) { throw new Error('flibYoutubeTranslateLines: the beta is off'); }
        if (!isYoutubeSender(sender?.url)) { throw new Error('flibYoutubeTranslateLines: sender is not https://www.youtube.com'); }
        const lines = /** @type {{lines?: unknown}} */ (params ?? {}).lines;
        if (!Array.isArray(lines) || lines.length > FLIB_YOUTUBE_TRANSLATE_MAX_LINES || !lines.every((l) => typeof l === 'string')) {
            throw new Error(`flibYoutubeTranslateLines: lines must be at most ${FLIB_YOUTUBE_TRANSLATE_MAX_LINES} strings`);
        }
        /** @type {LineResult[]} */
        const results = [];
        for (const line of /** @type {string[]} */ (lines)) {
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
