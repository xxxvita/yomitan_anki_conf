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
// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {findCue, installTextAround, sidesOf} from '../text-around';

const cue = (start: number, text: string) => ({start, end: start + 2, text_en: text, text_ru: ''});
const cues = [cue(0, 'He called me.'), cue(2, 'I can hook\nyou up'), cue(4, 'with a phone.'), cue(20, 'He called me.')];

describe('text around a subtitle line', () => {
    let stop = () => {};
    beforeEach(() => {
        document.body.innerHTML = '<div id="movie_player"><video></video></div><div id="panel"><div class="line"><span>I</span> <span>can</span> <span id="w">hook</span> <span>you</span> <span>up</span></div><button id="b">Play</button></div><p id="out">text</p>';
        stop = installTextAround(document, (node) => document.getElementById('panel')?.contains(node) === true, () => cues);
    });
    afterEach(() => { stop(); });
    const ask = (id: string) => { document.getElementById(id)?.dispatchEvent(new Event('flib-text-around', {bubbles: true})); };
    const line = () => document.querySelector('.line');

    it('puts the neighbouring lines on the line of the word', () => {
        ask('w');
        expect(line()?.getAttribute('data-flib-before')).toBe('He called me.');
        expect(line()?.getAttribute('data-flib-after')).toBe('with a phone. He called me.');
    });
    it('a line that is not in the cues, a button: empty, and the old answer is gone', () => {
        ask('w');
        ask('b');
        expect(line()?.hasAttribute('data-flib-before')).toBe(false);
        expect(document.getElementById('b')?.getAttribute('data-flib-before')).toBe('');
    });
    it('answers nothing outside the panel, and nothing after stop', () => {
        ask('out');
        expect(document.getElementById('out')?.hasAttribute('data-flib-before')).toBe(false);
        stop();
        ask('w');
        expect(line()?.hasAttribute('data-flib-before')).toBe(false);
    });
    it('a repeated line is the one nearest to the playback time', () => {
        expect(findCue(cues, 'He called me.', 1)).toBe(0);
        expect(findCue(cues, 'He called me.', 19)).toBe(3);
        expect(findCue(cues, ' ', 0)).toBe(-1);
    });
    it('a word that equals a far line of the video: the line it stands in wins', () => {
        const all = [cue(0, 'that is okay with me'), cue(2, 'near'), cue(300, 'far'), cue(302, 'okay'), cue(304, 'away')];
        stop();
        stop = installTextAround(document, (node) => document.querySelector('.line')?.contains(node) === true, () => all);
        document.body.innerHTML = '<div class="line"><span>that is</span> <span id="w">okay</span> <span>with me</span></div>';
        ask('w');
        expect(line()?.getAttribute('data-flib-after')).toBe('near far okay away');
        document.body.innerHTML = '<div class="line"><span id="w">okay</span> <span>then</span></div>';
        ask('w');
        expect(document.getElementById('w')?.getAttribute('data-flib-after')).toBe('');
    });
    it('no more lines than needed', () => {
        const many = Array.from({length: 100}, (_, i) => cue(i * 2, `line number ${i}`));
        const {before, after} = sidesOf(many, 50);
        expect(before.length).toBeGreaterThanOrEqual(200);
        expect(before.length).toBeLessThan(230);
        expect(before.endsWith('line number 49')).toBe(true);
        expect(after.startsWith('line number 51')).toBe(true);
    });
});
