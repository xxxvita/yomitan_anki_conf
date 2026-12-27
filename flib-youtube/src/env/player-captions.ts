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
// Subtitles from YouTube's own player for videos our base does not have (bridge/captions.ts reads
// them in the page world). They stand in for the site's answer to GET /api/youtube/subtitles, so
// the copied player works with them as with ours. They stay in this tab: no request carries them,
// and lines translated from them are not contributed to the shared base (isFromPlayer).

import type {CaptionLine} from '../bridge/captions';
import type {BridgeClient} from './yt-fake';
import type {ProxyRequest, ProxyResponse} from './net';

const SUBTITLES_PATH = '/api/youtube/subtitles';
/** `X-Subtitle-Source` of such an answer. */
export const PLAYER_SOURCE = 'youtube_player';

/** Videos without English for which the site has nothing either, as fill() last answered. */
const noEnglish = new Set<string>();

/**
 * What the panel says under a video without subtitles (patches/index.mjs), or null for the copy's own words.
 * True for a video in another language and for one without any captions.
 */
export function noSubtitlesNote(videoId: string): string | null {
    return noEnglish.has(videoId) ?
        'У этого ролика нет английских субтитров. Автоперевод YouTube с другого языка плеер не использует.' :
        null;
}

export type PlayerCaptions = {
    /** The site's answer, or the player's captions in its place when the site has none. */
    fill(request: ProxyRequest, answer: ProxyResponse): Promise<ProxyResponse>,
    /** The subtitles of this video, as the panel shows them, came from YouTube's player. */
    isFromPlayer(videoId: string): boolean,
    /** Drops the running read; its request gets the site's own answer. */
    cancel(): void,
    dispose(): void,
};

function videoOf(request: ProxyRequest): string | null {
    if (request.method !== 'GET') { return null; }
    const [pathname, query = ''] = request.path.split('?', 2);
    if (pathname !== SUBTITLES_PATH) { return null; }
    const id = new URLSearchParams(query.split('#', 1)[0]).get('v');
    return id === null || id === '' ? null : id;
}

/** Whether the site has no English lines for the video now (none at all, or it cannot be reached). */
function hasNoEnglish(answer: ProxyResponse): boolean {
    if (answer.status !== 200) { return answer.status === 404 || answer.status === 0 || answer.status >= 500; }
    try {
        const {cues} = JSON.parse(answer.body) as {cues?: Array<{text_en?: unknown}>};
        return !Array.isArray(cues) || !cues.some((c) => typeof c?.text_en === 'string' && c.text_en.trim() !== '');
    } catch {
        return true;
    }
}

/**
 * The video has no English track: waiting for the site (503, «try later») is useless, so its answer is
 * «no subtitles». Not for its failures (it may have lines of its own), nor for Russian lines it did send.
 */
function answerNoEnglish(videoId: string, answer: ProxyResponse): ProxyResponse {
    if (answer.status !== 404 && answer.status !== 503) { return answer; }
    noEnglish.add(videoId);
    return {status: 404, statusText: 'Not Found', headers: [], body: ''};
}

function toAnswer(videoId: string, lines: CaptionLine[]): ProxyResponse {
    return {
        status: 200,
        statusText: 'OK',
        headers: [['content-type', 'application/json'], ['x-subtitle-source', PLAYER_SOURCE]],
        body: JSON.stringify({
            video_id: videoId,
            source_language: 'en',
            cues: lines.map(({start, end, text}) => ({start, end, text_en: text, text_ru: ''})),
        }),
    };
}

/**
 * @param isOpen The panel shows this video now: a late answer for the previous one must not stop its successor's read.
 */
export function createPlayerCaptions(bridge: BridgeClient, isOpen: (videoId: string) => boolean): PlayerCaptions {
    let nextId = 0;
    let running: {id: number, videoId: string, lines: Promise<CaptionLine[] | null>, settle: (lines: CaptionLine[] | null) => void} | null = null;
    /** Nothing came from the player for this video: the copy's retries of a 503 do not toggle its track again. */
    let failed: {videoId: string, noEnglish: boolean} | null = null;
    const fromPlayer = new Set<string>();
    const unsubscribe = bridge.onCaptions?.(({requestId, videoId, result}) => {
        if (running === null || running.id !== requestId || running.videoId !== videoId) { return; }
        if (!result.ok) { failed = {videoId, noEnglish: result.reason === 'no_english'}; }
        running.settle(result.ok ? result.cues : null);
    });

    const cancel = () => {
        failed = null;
        if (running === null) { return; }
        bridge.command({name: 'cancelCaptions'});
        running.settle(null);
    };

    const read = async (videoId: string): Promise<CaptionLine[] | null> => {
        // A late answer to an earlier request for the same video joins the read, it does not restart it.
        if (running !== null && running.videoId === videoId) { return await running.lines; }
        cancel();
        const id = ++nextId;
        let resolve: (lines: CaptionLine[] | null) => void = () => {};
        const lines = new Promise<CaptionLine[] | null>((r) => { resolve = r; });
        running = {id, videoId, lines, settle: (value) => { running = null; resolve(value); }};
        bridge.command({name: 'readCaptions', videoId, requestId: id});
        return await lines;
    };

    const withoutLines = (videoId: string, answer: ProxyResponse) => (
        failed !== null && failed.videoId === videoId && failed.noEnglish ? answerNoEnglish(videoId, answer) : answer
    );

    return {
        fill: async (request, answer) => {
            const videoId = videoOf(request);
            if (videoId === null) { return answer; }
            noEnglish.delete(videoId);
            if (!hasNoEnglish(answer)) {
                fromPlayer.delete(videoId);
                return answer;
            }
            if (unsubscribe === undefined || !isOpen(videoId)) { return answer; }
            if (failed?.videoId === videoId) { return withoutLines(videoId, answer); }
            const lines = await read(videoId);
            if (lines === null || lines.length === 0) { return withoutLines(videoId, answer); }
            fromPlayer.add(videoId);
            return toAnswer(videoId, lines);
        },
        isFromPlayer: (videoId) => fromPlayer.has(videoId),
        cancel,
        dispose: () => { cancel(); unsubscribe?.(); },
    };
}
