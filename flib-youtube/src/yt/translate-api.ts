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
// the proxy to rememberSubtitles(). linesInWindow() picks the cues the copy itself picked for that window (its
// includedIdx), never an overlapping neighbour; at most MAX_LINES go per press. Lines that already have RU in the
// corpus are not sent (the copy shows those itself).
//
// What the copy's union has no words for goes as optional fields its switch ignores, read by the PlayerPage
// patches (part E, one design for every press): `error.message` (quota, no key, key refused, unavailable) and, on
// ok, `wanted` / `sent` / `stop`, from which ytTranslateNote() makes the one toast of an incomplete translation.
// Every text, the copy's busy toasts included, is ytTranslateText() in the copy's locale (menu-text.ts).
//
// The shared subtitle base (owner 2026-11-30): with the lines go the video id and each line's cue in the parsed EN
// track (contributionOf); the background then contributes the RU it translated to the gateway, so the next subtitle
// fetch shows it for everyone. The EN track's own timings, never re-derived ones: the gateway attaches RU by overlap.
//
// Why a press failed also goes to the page's console, as a code only (never a subtitle line):
// `[flib-youtube] translate: <stop code | error name>` (spec «Клавиша A и понятные ошибки перевода» item 2).
import {getLocale} from 'flib-site/player/i18n';
import {menuText, type MenuText} from './menu-text';
import {getTranslateLines, NO_REPLY_ERROR, subtitlesOf, type SubtitleCue, type TranslateContribution} from './translate-store';

export {installTranslateLines, rememberSubtitles, type SubtitleCue, type TranslateContribution, type TranslateDeps, type TranslateLinesAnswer} from './translate-store';

export interface TranslateRespCue {
    en: string;
    ru: string;
    start: number;
    end: number;
}

/** ok: how many lines needed a translation, how many were sent (at most MAX_LINES) and translated, why it stopped. */
export type TranslateResult =
    | {status: 'ok', cues: TranslateRespCue[], source: string, wanted?: number, sent?: number, stop?: string}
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
/** The copy's cap of the A-B window (translate-window.ts TRANSLATE_WINDOW_MAX_MS). */
export const TRANSLATE_WINDOW_MAX_MS = 120000;

type TextKey = {[K in keyof MenuText]: MenuText[K] extends string ? K : never}[keyof MenuText];

/**
 * A text of the layer in the copy's current locale, `{name}` filled from `params`. Also used by the PlayerPage
 * patches (the copy's busy toasts, the fallback of a failed press), so the EN locale gets English there too.
 * @param key
 * @param params
 */
export function ytTranslateText(key: TextKey, params: Record<string, string | number> = {}): string {
    let text: string = menuText(getLocale() === 'en' ? 'en' : 'ru')[key];
    for (const [name, value] of Object.entries(params)) { text = text.split(`{${name}}`).join(String(value)); }
    return text;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * The cues the copy itself picked for [fromMs, toMs] (translate-window.ts: the window spans the selected cues, the
 * current line or the A-B lines, from the first start to the last end, at most 2 minutes): the cues that start in
 * the window and end in it, plus, when the 2-minute cap cut the window, the one it cut. A neighbour that only
 * overlaps (rolling auto-captions start the next line before the current one ends) is not the copy's and is not
 * sent. Only the ones that need a translation: EN text and no RU in the corpus. Not capped here (MAX_LINES).
 * @param cues
 * @param fromMs
 * @param toMs
 */
export function linesInWindow(cues: readonly SubtitleCue[], fromMs: number, toMs: number): SubtitleCue[] {
    const capped = toMs - fromMs >= TRANSLATE_WINDOW_MAX_MS;
    return cues.filter((c) => {
        const s = Math.round(c.start * 1000);
        const e = Math.round(c.end * 1000);
        return s >= fromMs && s < toMs && (e <= toMs || capped) && c.text_en.trim() !== '' && c.text_ru.trim() === '';
    });
}

const retryOf = (answer: Record<string, unknown>): number => (typeof answer.retryAfterSec === 'number' && Number.isFinite(answer.retryAfterSec)
    ? Math.min(TRANSLATE_MAX_RETRY_SEC, Math.max(1, Math.round(answer.retryAfterSec)))
    : TRANSLATE_DEFAULT_RETRY_SEC);

/** The page's console line of a failed press: the code alone. */
function warnCode(code: string): void {
    console.warn('[flib-youtube] translate:', code);
}

/**
 * Why the background stopped, as a toast says it. The codes first (a refused, revoked or expired key comes with
 * status 403 too: flib_key_invalid, flib_key_revoked, flib_key_expired); then any other 403: the key has no right to
 * the translation (flib_forbidden, or an unknown reason code of the 403 body, which the background passes as the
 * stop code with `stopStatus: 403`).
 * @param answer
 */
function stopText(answer: Record<string, unknown>): string {
    switch (answer.stopCode) {
        case 'llm_quota_exhausted': return ytTranslateText('translateQuota');
        case 'flib_key_missing': return ytTranslateText('translateKeyMissing');
        case 'flib_key_invalid':
        case 'flib_key_revoked': return ytTranslateText('translateKeyInvalid');
        case 'flib_key_expired': return ytTranslateText('translateKeyExpired');
        case 'flib_rate_limited': return ytTranslateText('translateRetry', {s: retryOf(answer)});
        case 'llm_rejected': return ytTranslateText('translateRejected');
        case 'flib_forbidden': return ytTranslateText('translateForbidden');
        default: return ytTranslateText(answer.stopStatus === 403 ? 'translateForbidden' : 'translateUnavailable');
    }
}

/**
 * The background did not answer, whatever the cause: its prepare failed (Backend._onMessageWrapper answers with an
 * empty sendResponse()), the service worker was stopped mid-request, an action it has no handler for (api-map:
 * no callback), or this content script outlived its extension (an update or reload). The page cannot tell these
 * apart, so one text says what helps in each: reload the page or the extension. Chrome's texts, measured in the
 * stand's Chromium where they could be: «A listener indicated an asynchronous response by returning true, but the
 * message channel closed before a response was received», «The message port closed before a response was
 * received.», and «Extension context invalidated.» for an orphaned content script.
 */
const NO_ANSWER_TEXT = /message (?:port|channel) closed before a response was received|Extension context invalidated/;

/**
 * Whether the background call failed without an answer of the background: an empty reply (entry.tsx call() names its
 * error NO_REPLY_ERROR) or one of Chrome's rejections above.
 * @param error
 */
export function isNoReplyError(error: unknown): boolean {
    if (!isRecord(error)) { return false; }
    return error.name === NO_REPLY_ERROR || (typeof error.message === 'string' && NO_ANSWER_TEXT.test(error.message));
}

/**
 * The copy's result for the background's answer about `sent`.
 * @param sent What was sent, in order.
 * @param answer
 * @param wanted How many lines of the window needed a translation (more than `sent` when capped at MAX_LINES).
 */
export function mapAnswer(sent: readonly SubtitleCue[], answer: unknown, wanted: number = sent.length): TranslateResult {
    if (!isRecord(answer) || !Array.isArray(answer.results)) {
        warnCode('bad_answer');
        return {status: 'error', message: ytTranslateText('translateUnavailable')};
    }
    const results = answer.results as unknown[];
    const cues: TranslateRespCue[] = [];
    sent.forEach((line, i) => {
        const r = results[i];
        const ru = isRecord(r) && typeof r.ru === 'string' ? r.ru.trim() : '';
        if (ru !== '') { cues.push({en: line.text_en, ru, start: line.start, end: line.end}); }
    });
    const stopped = typeof answer.stopCode === 'string';
    if (stopped) { warnCode(answer.stopCode as string); }
    if (cues.length > 0) {
        const result: TranslateResult = {status: 'ok', cues, source: 'gpt', wanted, sent: sent.length};
        if (stopped) { result.stop = stopText(answer); }
        return result;
    }
    switch (answer.stopCode) {
        case 'flib_rate_limited':
            return {status: 'busy', retryAfterSec: retryOf(answer), kind: '429'};
        case 'flib_service_unavailable':
        case 'flib_timeout':
            return {status: 'busy', retryAfterSec: TRANSLATE_DEFAULT_RETRY_SEC, kind: '503'};
        default:
            return {status: 'error', message: stopped ? stopText(answer) : ytTranslateText('translateUnavailable')};
    }
}

/**
 * The one toast after a translation that did not cover the whole selection (PlayerPage patch, in place of the
 * copy's «Переведены первые K из N блоков»): how many lines were translated of those that needed it, and why not
 * all: the 20-line cap, the 2-minute cap of the A-B window (`truncatedCount`, the copy's), the reason the
 * background stopped (limit, key, the wait of a rate limit). '' when everything was translated; null for a result
 * that is not this module's (the parity build: the copy's own toast stays).
 * @param res
 * @param truncatedCount
 */
export function ytTranslateNote(res: unknown, truncatedCount: number): string | null {
    if (!isRecord(res) || res.status !== 'ok' || typeof res.wanted !== 'number' || !Array.isArray(res.cues)) { return null; }
    const done = res.cues.length;
    const capped = typeof res.sent === 'number' && res.sent < res.wanted;
    if (done >= res.wanted && truncatedCount <= 0) { return ''; }
    const parts = [ytTranslateText('translateDone', {done, all: res.wanted})];
    if (capped) { parts.push(ytTranslateText('translateCap', {max: MAX_LINES})); }
    if (truncatedCount > 0) { parts.push(ytTranslateText('translateWindowCut')); }
    if (typeof res.stop === 'string' && res.stop !== '') { parts.push(res.stop); }
    return parts.join('; ');
}

/**
 * The contribution of the lines sent: `seg_index` is the cue's index in the parsed EN track (`cues`, the array of
 * subtitlesOf), the times its own start and end in whole ms.
 * @param videoId
 * @param cues subtitlesOf(videoId).
 * @param sent Cues of `cues` (the same objects), in the order of the lines.
 */
export function contributionOf(videoId: string, cues: readonly SubtitleCue[], sent: readonly SubtitleCue[]): TranslateContribution {
    return {
        videoId,
        cues: sent.map((c) => ({seg_index: cues.indexOf(c), from_ms: Math.round(c.start * 1000), to_ms: Math.round(c.end * 1000)})),
    };
}

/**
 * The copy's entry point (player/translate-api.ts), same signature.
 * @param videoId
 * @param fromMs
 * @param toMs
 */
export async function translateWindow(videoId: string, fromMs: number, toMs: number): Promise<TranslateResult> {
    const cues = subtitlesOf(videoId);
    const call = getTranslateLines();
    if (cues === undefined || call === null) {
        warnCode('not_ready');
        return {status: 'error', message: ytTranslateText('translateUnavailable')};
    }
    const lines = linesInWindow(cues, fromMs, toMs);
    if (lines.length === 0) { return {status: 'empty'}; }
    const sent = lines.slice(0, MAX_LINES);
    let answer: unknown;
    try {
        answer = await call.translateLines(sent.map((l) => l.text_en), contributionOf(videoId, cues, sent));
    } catch (error) {
        if (isNoReplyError(error)) {
            warnCode('no_reply');
            return {status: 'error', message: ytTranslateText('translateNoReply')};
        }
        warnCode(isRecord(error) && typeof error.name === 'string' && error.name !== '' ? error.name : 'error');
        return {status: 'error', message: ytTranslateText('translateUnavailable')};
    }
    return mapAnswer(sent, answer, lines.length);
}
