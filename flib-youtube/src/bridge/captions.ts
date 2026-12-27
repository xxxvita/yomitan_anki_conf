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
// Reads the English captions of the open video from YouTube's own player, for videos our subtitle
// base does not have. Runs in the page world, on request of the layer (`readCaptions`).
//
// The caption URL listed in the player response answers 200 with an empty body: the text comes only
// for the request the player signs itself. So the player is asked to turn its English track on, the
// address of the request it makes is taken from Resource Timing, and the same address is read once
// more, as json3. Nothing leaves youtube.com and the page.
//
// Facts this relies on (measured 2026-12-24, an ordinary browser window, 4 videos of 4):
// - no caption request is made before the video starts (state CUED) or during an ad: we wait;
// - the player asks once per load of the track; the body can be empty: the track is turned off and on.

export type CaptionLine = {start: number, end: number, text: string};
export type CaptionsResult =
    | {ok: true, asr: boolean, cues: CaptionLine[]}
    /** no_english: the video has no English track; empty: the player got no text. */
    | {ok: false, reason: 'no_english' | 'empty'};

export type CaptionTrackInfo = {languageCode: string, kind: string};

type Fn = (...args: unknown[]) => unknown;
type CaptionPlayer = HTMLElement & Partial<Record<
    'getVideoData' | 'getPlayerState' | 'getPlayerResponse' | 'getOption' | 'setOption' | 'loadModule' | 'unloadModule', Fn>>;

const POLL_MS = 250;
/** Without a request of the player (or after an empty answer): turn the track off and on. */
const RETOGGLE_MS = 4000;
/**
 * The player turns the viewer's own captions on a moment after the start; the panel turns them off and remembers
 * that they were on. Our track must not come before that, or the choice is lost.
 */
const SETTLE_MS = 1500;
/** Counted only while the video can load captions (started, no ad). */
const GIVE_UP_MS = 15000;
/** States in which the player has started the video: ENDED, PLAYING, PAUSED, BUFFERING. */
const STARTED = new Set([0, 1, 2, 3]);
/** YouTube's memory of the viewer's caption choice; our track must not change it for the next videos. */
const CHOICE_KEYS = ['yt-player-caption-sticky-language', 'yt-player-caption-persistence'];
const HIDE_ID = 'flib-yt-hide-captions';

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Authored English first (plain `en`, then regional), then the automatic one. */
export function pickEnglishTrack(tracks: unknown): CaptionTrackInfo | null {
    if (!Array.isArray(tracks)) { return null; }
    const english: CaptionTrackInfo[] = [];
    for (const t of tracks) {
        if (!isRec(t) || typeof t.languageCode !== 'string' || !/^en(?:-|$)/i.test(t.languageCode)) { continue; }
        english.push({languageCode: t.languageCode, kind: typeof t.kind === 'string' ? t.kind : ''});
    }
    const authored = english.filter((t) => t.kind !== 'asr');
    return authored.find((t) => t.languageCode.toLowerCase() === 'en') ?? authored[0] ?? english[0] ?? null;
}

/** The player's own signed request for this video's track, or null (a translated track never fits). */
export function isTrackRequest(url: string, videoId: string, track: CaptionTrackInfo): boolean {
    if (!url.includes('/api/timedtext')) { return false; }
    try {
        const u = new URL(url);
        const q = u.searchParams;
        return u.origin === 'https://www.youtube.com' && u.pathname === '/api/timedtext' && q.get('v') === videoId &&
            q.get('lang') === track.languageCode && (q.get('kind') === 'asr') === (track.kind === 'asr') &&
            q.has('pot') && !q.get('tlang');
    } catch {
        return false;
    }
}

/**
 * json3 -> lines in seconds. Automatic lines overlap (YouTube rolls two of them up the screen):
 * a line ends where the next one starts, so that a repeat of one line does not play its neighbour.
 */
export function parseJson3(body: string): CaptionLine[] {
    let data: unknown;
    try { data = JSON.parse(body); } catch { return []; }
    if (!isRec(data) || !Array.isArray(data.events)) { return []; }
    const lines: CaptionLine[] = [];
    for (const e of data.events) {
        if (!isRec(e) || !Array.isArray(e.segs)) { continue; }
        const start = num(e.tStartMs);
        const duration = num(e.dDurationMs);
        if (start === null || start < 0 || duration === null || duration <= 0) { continue; }
        const text = e.segs.map((s: unknown) => (isRec(s) && typeof s.utf8 === 'string' ? s.utf8 : '')).join('')
            .replace(/[\u200B\u200E\u200F\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        if (text !== '') { lines.push({start: start / 1000, end: (start + duration) / 1000, text}); }
    }
    lines.sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < lines.length; ++i) {
        const next = lines[i + 1].start;
        if (next > lines[i].start && next < lines[i].end) { lines[i].end = next; }
    }
    return lines;
}

export type CaptionChoice = {keep(): void, putBack(): void};

/** Keeps the viewer's stored caption choice over a change of the player's track by us. */
export function createCaptionChoice(win: Window): CaptionChoice {
    let kept: Array<[string, string | null]> = [];
    return {
        keep: () => {
            try { kept = CHOICE_KEYS.map((key) => [key, win.localStorage.getItem(key)]); } catch { kept = []; }
        },
        putBack: () => {
            try {
                for (const [key, value] of kept) {
                    if (value === null) { win.localStorage.removeItem(key); } else { win.localStorage.setItem(key, value); }
                }
            } catch { /* no storage */ }
        },
    };
}

export type CaptionReader = {
    /** Reads once; a new read or cancel() drops the previous one without an answer. */
    read(videoId: string, done: (result: CaptionsResult) => void): void,
    cancel(): void,
    /** Our own track is on: the panel's «unload the captions» must wait, and is not the user's choice. */
    busy(): boolean,
};

type Deps = {
    getPlayer: () => HTMLElement | null,
    /** Called before our track is turned on: remembers whether YouTube's captions were on. */
    onBeforeLoad: () => void,
    /** The page is still at this video (its address changes before the player does). */
    isCurrent: (videoId: string) => boolean,
};

export function createCaptionReader(win: Window, {getPlayer, onBeforeLoad, isCurrent}: Deps): CaptionReader {
    /** Ends the running read: timers, observer, our track. */
    let end: (() => void) | null = null;
    let loaded = false;

    const invoke = (p: CaptionPlayer | null, name: keyof CaptionPlayer & string, ...args: unknown[]): unknown => {
        try {
            const fn = p?.[name as keyof CaptionPlayer];
            return typeof fn === 'function' ? (fn as Fn).apply(p, args) : undefined;
        } catch {
            return undefined;
        }
    };
    const player = () => getPlayer() as CaptionPlayer | null;

    const choice = createCaptionChoice(win);

    /** While our track is on, YouTube would draw it over the video. */
    const hideCaptions = (hidden: boolean) => {
        const doc = win.document;
        doc.getElementById(HIDE_ID)?.remove();
        if (!hidden) { return; }
        const style = doc.createElement('style');
        style.id = HIDE_ID;
        style.textContent = '#movie_player .ytp-caption-window-container{visibility:hidden!important}';
        (doc.head ?? doc.documentElement).append(style);
    };

    const cancel = () => { end?.(); };

    const read = (videoId: string, done: (result: CaptionsResult) => void) => {
        cancel();
        let ended = false;
        let track: CaptionTrackInfo | null = null;
        let eligibleMs = 0;
        let sinceToggle = 0;
        let fetching = false;
        const abort = new AbortController();
        const seen = new Set<string>();
        const urls: string[] = [];
        const collect = (name: string) => {
            if (name.includes('/api/timedtext') && !seen.has(name)) { seen.add(name); urls.push(name); }
        };
        let observer: PerformanceObserver | null = null;

        const stop = () => {
            if (ended) { return; }
            ended = true;
            end = null;
            win.clearInterval(timer);
            win.removeEventListener('pagehide', stop);
            abort.abort();
            observer?.disconnect();
            if (loaded) {
                loaded = false;
                invoke(player(), 'unloadModule', 'captions');
                hideCaptions(false);
                choice.putBack();
            }
        };
        const finish = (result: CaptionsResult) => {
            if (ended) { return; }
            stop();
            done(result);
        };
        const turnOn = () => {
            const p = player();
            if (track === null || p === null) { return; }
            sinceToggle = 0;
            invoke(p, 'loadModule', 'captions');
            invoke(p, 'setOption', 'captions', 'track', track.kind === 'asr' ? {languageCode: track.languageCode, kind: 'asr'} : {languageCode: track.languageCode});
            // At once, for other tabs; and again at the end, since the player also writes it later.
            choice.putBack();
        };
        const fetchText = async (url: string) => {
            fetching = true;
            let cues: CaptionLine[] = [];
            try {
                const u = new URL(url);
                u.searchParams.set('fmt', 'json3');
                const response = await win.fetch(u.href, {credentials: 'include', signal: abort.signal});
                if (response.ok) { cues = parseJson3(await response.text()); }
            } catch { /* counted as an empty answer */ }
            fetching = false;
            if (cues.length > 0) { finish({ok: true, asr: track?.kind === 'asr', cues}); }
        };
        const tick = () => {
            // Gone to another video: our track must not meet it, or it passes for the viewer's choice.
            if (loaded && !isCurrent(videoId)) { finish({ok: false, reason: 'empty'}); return; }
            const p = player();
            if (p === null || p.classList.contains('ad-showing')) { return; }
            const data = invoke(p, 'getVideoData');
            const state = invoke(p, 'getPlayerState');
            if (!isRec(data) || data.video_id !== videoId || typeof state !== 'number' || !STARTED.has(state)) { return; }
            if (track === null) {
                const response = invoke(p, 'getPlayerResponse');
                if (isRec(response) && isRec(response.videoDetails) && response.videoDetails.videoId === videoId) {
                    const list = isRec(response.captions) && isRec(response.captions.playerCaptionsTracklistRenderer) ?
                        response.captions.playerCaptionsTracklistRenderer.captionTracks :
                        null;
                    track = pickEnglishTrack(list);
                    // No list at all may be one that is not there yet: looked at again until the player settles.
                    const known = Array.isArray(list) && list.length > 0;
                    if (track === null && (known || eligibleMs >= SETTLE_MS)) { finish({ok: false, reason: 'no_english'}); return; }
                }
            }
            if (track !== null && !loaded && eligibleMs >= SETTLE_MS) {
                onBeforeLoad();
                choice.keep();
                loaded = true;
                hideCaptions(true);
                turnOn();
            }
            eligibleMs += POLL_MS;
            sinceToggle += POLL_MS;
            // Before the check of the running request: one that hangs must not hold the read.
            if (eligibleMs >= GIVE_UP_MS) { finish({ok: false, reason: 'empty'}); return; }
            if (fetching) { return; }
            if (track !== null) {
                const wanted = track;
                let url: string | undefined;
                // The newest request first; each address is read once.
                while ((url = urls.pop()) !== undefined) {
                    if (isTrackRequest(url, videoId, wanted)) { void fetchText(url); return; }
                }
            }
            if (loaded && sinceToggle >= RETOGGLE_MS) {
                invoke(p, 'unloadModule', 'captions');
                turnOn();
            }
        };
        // Not performance.getEntries alone: its buffer (250) is full on a watch page.
        try {
            const Observer = (win as unknown as typeof globalThis).PerformanceObserver;
            observer = new Observer((list) => { for (const e of list.getEntries()) { collect(e.name); } });
            observer.observe({type: 'resource', buffered: true});
        } catch { /* no observer: the read ends as empty */ }
        const timer = win.setInterval(tick, POLL_MS);
        win.addEventListener('pagehide', stop);
        end = stop;
        tick();
    };

    return {read, cancel, busy: () => loaded};
}
