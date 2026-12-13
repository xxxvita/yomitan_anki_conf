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
// The state behind «Перевести» of the YouTube panel (yt/translate-api.ts, the swap of the copy's translate-api.ts),
// apart from it so that the layer's entry can install it without evaluating any module of the copy (the copy loads
// on the first show()): the background call, and the cues of the copy's own subtitle answers (the entry's proxy hands
// every answer to rememberSubtitles()).

/** The answer of the background's flibYoutubeTranslateLines. */
export type TranslateLinesAnswer = {
    results: Array<{ru?: unknown, error?: unknown}>,
    stopCode?: string,
    retryAfterSec?: number,
    /** 403: the gateway refused the key's right (the code is then the reason from the 403 body). */
    stopStatus?: number,
};

/**
 * The name of the error the layer's background call throws when the background sent no reply at all (no `result`,
 * no `error`): an empty sendResponse() of a background whose prepare failed, or an action it has no handler for
 * (entry.tsx call(); yt/translate-api.ts isNoReplyError).
 */
export const NO_REPLY_ERROR = 'FlibNoReplyError';

/**
 * What lets the background contribute the translated lines to the gateway's shared subtitle base: the video and,
 * parallel to the lines, each line's cue in the parsed EN track (its index in subtitlesOf(videoId), its times in ms).
 */
export type TranslateContribution = {
    videoId: string,
    cues: Array<{seg_index: number, from_ms: number, to_ms: number}>,
};

export type TranslateDeps = {
    translateLines: (lines: string[], contribution?: TranslateContribution) => Promise<TranslateLinesAnswer>,
};

export type SubtitleCue = {start: number, end: number, text_en: string, text_ru: string};

/** Subtitle responses kept (videos of this tab's life; the copy only asks for the current one). */
const KEEP_VIDEOS = 4;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

const subtitles = new Map<string, SubtitleCue[]>();
let deps: TranslateDeps | null = null;

export function getTranslateLines(): TranslateDeps | null { return deps; }

export function subtitlesOf(videoId: string): SubtitleCue[] | undefined { return subtitles.get(videoId); }

/** Installs (or, with null, removes) the background call; the layer's entry owns it. */
export function installTranslateLines(next: TranslateDeps | null): void { deps = next; }

/**
 * Keeps the cues of a subtitle answer of the layer's proxy (the copy's GET /api/youtube/subtitles?v=<id>, 200).
 * Anything else is ignored.
 * @param method
 * @param path The copy's relative URL.
 * @param status
 * @param body
 */
export function rememberSubtitles(method: string, path: string, status: unknown, body: unknown): void {
    if (method !== 'GET' || status !== 200 || typeof body !== 'string') { return; }
    const [pathname, query = ''] = path.split('?', 2);
    if (pathname !== '/api/youtube/subtitles') { return; }
    const videoId = new URLSearchParams(query.split('#', 1)[0]).get('v');
    if (videoId === null || videoId === '') { return; }
    let value: unknown;
    try { value = JSON.parse(body); } catch { return; }
    const raw = isRecord(value) ? value.cues : null;
    if (!Array.isArray(raw)) { return; }
    const cues: SubtitleCue[] = [];
    for (const c of raw) {
        if (!isRecord(c) || typeof c.start !== 'number' || typeof c.end !== 'number') { continue; }
        cues.push({start: c.start, end: c.end, text_en: typeof c.text_en === 'string' ? c.text_en : '', text_ru: typeof c.text_ru === 'string' ? c.text_ru : ''});
    }
    subtitles.delete(videoId);
    subtitles.set(videoId, cues);
    while (subtitles.size > KEEP_VIDEOS) { subtitles.delete(subtitles.keys().next().value as string); }
}
