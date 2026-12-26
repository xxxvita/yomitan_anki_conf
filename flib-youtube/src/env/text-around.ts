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
// The words on the left and right of a subtitle line, for the meaning asked with «?» (ext/js/dom/text-around.js).
// The page holds only the current line, its neighbours are in the cues. The card's content script fires
// `flib-text-around` on the word it looks up; the answer is two attributes on the line, set at that moment.
import type {SubtitleCue} from '../yt/translate-store';

const EVENT = 'flib-text-around';
const BEFORE = 'data-flib-before';
const AFTER = 'data-flib-after';
const SIDE_CHARS = 200;
/** The word's span, its line, the plate: the line is at most this far above the word. */
const MAX_UP = 6;
/** A short line ("okay") is trusted only this near to the playback time: the same words stand all over a video. */
const NEAR_SECONDS = 5;
const SHORT_LINE_WORDS = 4;

const norm = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * @param cues
 * @param text The line as the page shows it.
 * @param time Playback time in seconds: a repeated line is the one nearest to it.
 */
export function findCue(cues: readonly SubtitleCue[], text: string, time: number): number {
    const wanted = norm(text);
    let best = -1;
    let bestGap = Infinity;
    if (wanted === '') { return best; }
    const short = wanted.split(' ').length < SHORT_LINE_WORDS;
    for (let i = 0; i < cues.length; ++i) {
        const c = cues[i];
        if (norm(c.text_en) !== wanted) { continue; }
        const gap = time < c.start ? c.start - time : Math.max(0, time - c.end);
        if (gap < bestGap && (gap <= NEAR_SECONDS || !short)) {
            best = i;
            bestGap = gap;
        }
    }
    return best;
}

/** Whole neighbouring lines until there are SIDE_CHARS characters. */
export function sidesOf(cues: readonly SubtitleCue[], index: number): {before: string, after: string} {
    let before = '';
    for (let i = index - 1; i >= 0 && before.length < SIDE_CHARS; --i) { before = `${norm(cues[i].text_en)} ${before}`; }
    let after = '';
    for (let i = index + 1; i < cues.length && after.length < SIDE_CHARS; ++i) { after += ` ${norm(cues[i].text_en)}`; }
    return {before: before.trim(), after: after.trim()};
}

/**
 * @param doc
 * @param isOurs The panel's own elements: nothing outside them is answered.
 * @param getCues The cues of the video in the panel; undefined while there are none.
 * @returns Stops answering.
 */
export function installTextAround(doc: Document, isOurs: (node: Node) => boolean, getCues: () => readonly SubtitleCue[] | undefined): () => void {
    let last: Element | null = null;
    const forget = () => {
        last?.removeAttribute(BEFORE);
        last?.removeAttribute(AFTER);
        last = null;
    };
    const onAsk = (event: Event) => {
        forget();
        const word = event.target;
        if (!(word instanceof Element) || !isOurs(word)) { return; }
        const cues = getCues() ?? [];
        const time = doc.querySelector<HTMLVideoElement>('#movie_player video')?.currentTime ?? 0;
        let holder: Element = word;
        let sides = {before: '', after: ''};
        let node: Element | null = word;
        for (let i = 0; node !== null && isOurs(node) && i < MAX_UP; ++i) {
            const index = findCue(cues, node.textContent ?? '', time);
            if (index >= 0) {
                holder = node;
                // The outermost match: the word itself may equal another line of the video.
                sides = sidesOf(cues, index);
            }
            node = node.parentElement;
        }
        // Empty attributes too: without them the card would read the panel's buttons as neighbouring text.
        holder.setAttribute(BEFORE, sides.before);
        holder.setAttribute(AFTER, sides.after);
        last = holder;
    };
    doc.addEventListener(EVENT, onAsk);
    return () => {
        doc.removeEventListener(EVENT, onAsk);
        forget();
    };
}
