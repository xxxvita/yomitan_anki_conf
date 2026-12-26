/*
 * Copyright (C) 2026  Flib-club Authors (fork of Yomitan)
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

import {afterEach, beforeEach, describe, expect, test} from 'vitest';
import {TextSourceRange} from '../ext/js/dom/text-source-range.js';
import {getTextAround} from '../ext/js/dom/text-around.js';
import {setupDomTest} from './fixtures/dom-test.js';

describe('getTextAround', () => {
    /** @type {{teardown: (g: unknown) => unknown}} */
    let env;
    beforeEach(async () => { env = await setupDomTest(); });
    afterEach(async () => { await env.teardown(global); });

    /**
     * @param {string} html
     * @param {string} word
     * @param {{text: string, offset: number}} sentence
     * @param {string} [host]
     * @returns {?{before: string, after: string}}
     * @throws {Error} The word is not on the page.
     */
    const around = (html, word, sentence, host = 'example.com') => {
        document.body.replaceChildren(new DOMParser().parseFromString(html, 'text/html').body);
        const root = document.body;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            const at = (node.nodeValue ?? '').indexOf(word);
            if (at < 0) { continue; }
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + word.length);
            return getTextAround(TextSourceRange.create(range), sentence, false, host);
        }
        throw new Error('no such word');
    };

    test('the sentences on both sides, an emoji does not shift them', () => {
        expect(around('<p>😀 He called me. I go on now. It is new.</p>', 'go on', {text: 'I go on now.', offset: 2})).toStrictEqual({before: '😀 He called me.', after: 'It is new.'});
    });
    test('the panel answers by attributes; other sites are not told what is looked up', () => {
        document.body.addEventListener('flib-text-around', (e) => {
            const parent = /** @type {Element} */ (e.target).parentElement;
            parent?.setAttribute('data-flib-before', 'line one');
            parent?.setAttribute('data-flib-after', '');
        });
        const html = '<div><span>go on</span></div><p>Play</p>';
        expect(around(html, 'go on', {text: 'go on', offset: 0})).toStrictEqual({before: '', after: 'Play'});
        expect(around(html, 'go on', {text: 'go on', offset: 0}, 'www.youtube.com')).toStrictEqual({before: 'line one', after: ''});
    });
    test('an emoji inside the sentence: the offset counts characters, not UTF-16 units', () => {
        expect(around('<p>Hi.</p><p>😀 I go on now.</p>', 'go on', {text: '😀 I go on now.', offset: 4})).toStrictEqual({before: 'Hi.', after: ''});
    });
    test('a draft in an editor stays on the device', () => {
        expect(around('<div contenteditable="true"><p>my pin is 1234.</p><p>go on</p></div>', 'go on', {text: 'go on', offset: 0})).toBeNull();
    });
    test('YouTube\'s own captions and a lonely sentence: nothing', () => {
        expect(around('<div class="html5-video-player"><p>Play</p><span>go on</span></div>', 'go on', {text: 'go on', offset: 0})).toBeNull();
        expect(around('<p>go on</p>', 'go on', {text: 'go on', offset: 0})).toBeNull();
    });
    test('a sentence that is not there: nothing', () => {
        expect(around('<p>He is. go on now</p>', 'go on', {text: 'other go on', offset: 6})).toBeNull();
    });
});
