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
// «Перевести» of the YouTube panel (owner 2026-11-29): replaces the copy's player/translate-api.ts (a module swap,
// patches/index.mjs), same export and result type. The copy's version asks the site's BFF
// (/api/youtube/subtitles/translate, a subtitle daemon); this one sends the window's EN lines to the extension's
// background (action flibYoutubeTranslateLines), which translates them with the user's personal key on the path of
// the Anki translation (sentence cache, gateway chat completions, the same prompt). PlayerPage consumes the result
// as before: it matches the cues by time, fills RU, turns on EN+RU and shows its toasts.
//
// The lines: PlayerPage passes only the window [fromMs, toMs]. The cue texts come from the same subtitle response
// the copy parsed (GET /api/youtube/subtitles?v=<id>, through the layer's proxy): the entry hands every answer of
// the proxy to rememberSubtitles(), so the window resolves to exactly the copy's cues (same times, same texts),
// without a patch of PlayerPage's call site. Lines that already have RU in the corpus are not sent (the copy shows
// those itself).
//
// The two results the copy's union has no words for go as optional fields its switch ignores, read by the
// PlayerPage patches (part E, one design for every failed press): `error.message` (quota, no key, key refused,
// unavailable) and `ok.note` (stopped midway: how many lines were translated). Texts in the copy's locale.
import {getLocale} from 'flib-site/player/i18n';
import {getTranslateLines, subtitlesOf, type SubtitleCue} from './translate-store';

export {installTranslateLines, rememberSubtitles, type SubtitleCue, type TranslateDeps, type TranslateLinesAnswer} from './translate-store';

export interface TranslateRespCue {
    en: string;
    ru: string;
    start: number;
    end: number;
}

export type TranslateResult =
    | {status: 'ok', cues: TranslateRespCue[], source: string, note?: string}
    | {status: 'empty'}
    | {status: 'busy', retryAfterSec: number, kind: '429' | '503'}
    | {status: 'not_in_corpus'}
    | {status: 'forbidden'}
    | {status: 'error', message?: string};

/** The background's cap (ext/js/background/flib-youtube-translate.js FLIB_YOUTUBE_TRANSLATE_MAX_LINES). */
export const MAX_LINES = 20;
/** As the copy's translate-api.ts: busy without a Retry-After, and the ceiling of one. */
export const TRANSLATE_DEFAULT_RETRY_SEC = 5;
export const TRANSLATE_MAX_RETRY_SEC = 3600;
const TEXT = {
    ru: {
        quota: 'Лимит ИИ на месяц исчерпан',
        keyMissing: 'Нужен личный ключ (Настройки расширения → Личный ключ)',
        keyInvalid: 'Личный ключ не принят',
        unavailable: 'Перевод сейчас недоступен',
        partial: 'Переведено {done} из {all}',
    },
    en: {
        quota: 'The monthly AI limit is used up',
        keyMissing: 'A personal key is needed (extension settings → Personal key)',
        keyInvalid: 'The personal key was not accepted',
        unavailable: 'Translation is unavailable right now',
        partial: 'Translated {done} of {all}',
    },
} as const;

type Locale = keyof typeof TEXT;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * The cues of [fromMs, toMs] (the copy's rule, translate-window.ts windowForIndices) that need a translation:
 * EN text and no RU in the corpus; at most MAX_LINES.
 * @param cues
 * @param fromMs
 * @param toMs
 */
export function linesInWindow(cues: readonly SubtitleCue[], fromMs: number, toMs: number): SubtitleCue[] {
    return cues.filter((c) => {
        const s = Math.round(c.start * 1000);
        const e = Math.round(c.end * 1000);
        return e > fromMs && s < toMs && c.text_en.trim() !== '' && c.text_ru.trim() === '';
    }).slice(0, MAX_LINES);
}

/**
 * The copy's result for the background's answer about `lines`.
 * @param lines What was sent, in order.
 * @param answer
 * @param locale
 */
export function mapAnswer(lines: readonly SubtitleCue[], answer: unknown, locale: Locale): TranslateResult {
    const text = TEXT[locale];
    if (!isRecord(answer) || !Array.isArray(answer.results)) { return {status: 'error', message: text.unavailable}; }
    const results = answer.results as unknown[];
    const cues: TranslateRespCue[] = [];
    lines.forEach((line, i) => {
        const r = results[i];
        const ru = isRecord(r) && typeof r.ru === 'string' ? r.ru.trim() : '';
        if (ru !== '') { cues.push({en: line.text_en, ru, start: line.start, end: line.end}); }
    });
    if (cues.length > 0) {
        const result: TranslateResult = {status: 'ok', cues, source: 'gpt'};
        if (cues.length < lines.length) { result.note = text.partial.replace('{done}', String(cues.length)).replace('{all}', String(lines.length)); }
        return result;
    }
    const retry = typeof answer.retryAfterSec === 'number' && Number.isFinite(answer.retryAfterSec)
        ? Math.min(TRANSLATE_MAX_RETRY_SEC, Math.max(1, Math.round(answer.retryAfterSec)))
        : TRANSLATE_DEFAULT_RETRY_SEC;
    switch (answer.stopCode) {
        case 'flib_rate_limited':
            return {status: 'busy', retryAfterSec: retry, kind: '429'};
        case 'flib_service_unavailable':
        case 'flib_timeout':
            return {status: 'busy', retryAfterSec: TRANSLATE_DEFAULT_RETRY_SEC, kind: '503'};
        case 'llm_quota_exhausted':
            return {status: 'error', message: text.quota};
        case 'flib_key_missing':
            return {status: 'error', message: text.keyMissing};
        case 'flib_key_invalid':
            return {status: 'error', message: text.keyInvalid};
        default:
            return {status: 'error', message: text.unavailable};
    }
}

/**
 * The copy's entry point (player/translate-api.ts), same signature.
 * @param videoId
 * @param fromMs
 * @param toMs
 */
export async function translateWindow(videoId: string, fromMs: number, toMs: number): Promise<TranslateResult> {
    const locale: Locale = getLocale() === 'en' ? 'en' : 'ru';
    const cues = subtitlesOf(videoId);
    const call = getTranslateLines();
    if (cues === undefined || call === null) { return {status: 'error', message: TEXT[locale].unavailable}; }
    const lines = linesInWindow(cues, fromMs, toMs);
    if (lines.length === 0) { return {status: 'empty'}; }
    let answer: unknown;
    try {
        answer = await call.translateLines(lines.map((l) => l.text_en));
    } catch {
        return {status: 'error', message: TEXT[locale].unavailable};
    }
    return mapAnswer(lines, answer, locale);
}
