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

import {afterAll, beforeEach, describe, expect, test} from 'vitest';
import {getPageSenseCodes, getSenseCodes, parseSenseCodes} from '../ext/js/data/flib-sense-code.js';
import {DisplaySenseHere, clearSenseMarks, getEntrySenseCodes, markSenseHere} from '../ext/js/display/display-sense-here.js';
import {pairGlosses, wrapGlossItem} from '../ext/js/display/gloss-pairing.js';
import {setupDomTest} from './fixtures/dom-test.js';

const env = await setupDomTest();
afterAll(async () => { await env.teardown(global); });
beforeEach(() => { document.body.textContent = ''; });

/**
 * @param {(?string)[]} codes
 * @returns {HTMLElement}
 */
function article(codes) {
    const root = document.createElement('div');
    const list = document.createElement('ol');
    list.dataset.scContent = 'glosses';
    for (const [i, code] of codes.entries()) {
        const item = document.createElement('li');
        if (code !== null) { item.dataset.scSense = code; }
        const text = document.createElement('div');
        text.textContent = `text ${i + 1}`;
        item.append(text);
        list.append(item);
    }
    root.append(list);
    return root;
}

describe('flib-sense-code', () => {
    test.each([
        ['f1011.2', ['f1011.2']],
        [' f1011.10  f1011.1\nf1011.10 ', ['f1011.10', 'f1011.1']],
        ['f1011.0', ['f1011.0']],
        ['1011.2 f1011 f1011.01 f1011.2"x F1011.2', []],
        ['', []],
        [null, []],
        [5, []],
    ])('parseSenseCodes(%j)', (value, expected) => { expect(parseSenseCodes(value)).toStrictEqual(expected); });

    test('reads the code of the word the text starts with, not of its neighbour', () => {
        const line = document.createElement('p');
        for (const [word, code] of [['a', 'f1002.1'], ['house', 'f1011.1'], ['tour', '']]) {
            const span = document.createElement('span');
            if (code !== '') { span.dataset.flibSense = code; }
            span.textContent = `${word} `;
            line.append(span);
        }
        document.body.append(line);
        const [a, house, tour] = [...line.children].map(({firstChild}) => /** @type {Text} */ (firstChild));
        /**
         * @param {Node} start
         * @param {number} from
         * @param {Node} end
         * @param {number} to
         * @returns {string[]}
         */
        const codes = (start, from, end, to) => {
            const range = document.createRange();
            range.setStart(start, from);
            range.setEnd(end, to);
            return getSenseCodes(range);
        };
        expect(codes(a, 1, tour, 4)).toStrictEqual(['f1011.1']);
        expect(codes(a, 2, tour, 4)).toStrictEqual(['f1011.1']);
        expect(codes(house, 0, house, 5)).toStrictEqual(['f1011.1']);
        expect(codes(a, 0, house, 5)).toStrictEqual(['f1002.1']);
        expect(codes(house, 5, tour, 4)).toStrictEqual([]);
        expect(codes(line, 1, line, 2)).toStrictEqual(['f1011.1']);
        expect(codes(a, 1, a, 2)).toStrictEqual([]);
    });
});

describe('codes for ordinary text', () => {
    test('a tag may hold the whole expression, inside any other tags', () => {
        const p = document.createElement('p');
        p.innerHTML = 'I match her energy. <a href="#">They <em class="x" data-flib-sense="f3251.1">match <b>her</b> energy</em> too</a>';
        document.body.append(p);
        const codes = (/** @type {Node} */ start, /** @type {number} */ from, /** @type {Node} */ end, /** @type {number} */ to) => {
            const range = document.createRange();
            range.setStart(start, from);
            range.setEnd(end, to);
            return getPageSenseCodes(range);
        };
        const em = /** @type {Element} */ (p.querySelector('em'));
        const they = /** @type {Text} */ (p.querySelector('a')?.firstChild);
        expect(codes(/** @type {Text} */ (em.firstChild), 0, /** @type {Text} */ (em.lastChild), 7)).toStrictEqual(['f3251.1']);
        expect(codes(they, 4, /** @type {Text} */ (em.lastChild), 7)).toStrictEqual(['f3251.1']);
        expect(codes(/** @type {Text} */ (p.firstChild), 2, /** @type {Text} */ (p.firstChild), 18)).toStrictEqual([]);
    });

    test('no code for a range whose word the page has already replaced', () => {
        const p = document.createElement('p');
        p.innerHTML = '<span data-flib-sense="f1011.1">match</span> her <style>x</style><b data-flib-sense="f1011.2">energy</b>';
        document.body.append(p);
        const range = document.createRange();
        range.setStart(p, 0);
        expect(getPageSenseCodes(range)).toStrictEqual([]);
        range.setStart(/** @type {Text} */ (p.childNodes[1]), 4);
        range.setEnd(p, 4);
        expect(getPageSenseCodes(range)).toStrictEqual(['f1011.2']);
        range.setStart(p, 3);
        expect(getPageSenseCodes(range)).toStrictEqual(['f1011.2']);
    });
});

describe('markSenseHere', () => {
    test('marks the meaning and keeps the order and the translation pairs', () => {
        const en = article(['f1011.1', 'f1011.2']);
        const target = markSenseHere(en, ['f1011.2']);
        const items = [...en.querySelectorAll('li')];
        expect(items.map((li) => li.dataset.scSense)).toStrictEqual(['f1011.1', 'f1011.2']);
        expect(items.map((li) => li.classList.contains('fc-sense-here'))).toStrictEqual([false, true]);
        expect(target).toBe(items[1]);
        expect(pairGlosses(en, article(['f1011.1', 'f1011.2']))?.map(({en: li, ru}) => li.dataset.scSense === ru.dataset.scSense)).toStrictEqual([true, true]);
        expect(wrapGlossItem(items[1]).querySelector('.fc-sense-here-label')).not.toBeNull();
    });

    test('does nothing for an unknown code, a near code or an article without codes', () => {
        for (const root of [article(['f1011.1', 'f1011.10']), article([null, null])]) {
            const before = root.innerHTML;
            expect(markSenseHere(root, ['f1011.3', 'f101.1'])).toBeNull();
            expect(root.innerHTML).toBe(before);
        }
    });

    test('says once that the words are not the expression here', () => {
        const root = article(['f1011.1', 'f1011.2']);
        expect(markSenseHere(root, ['f1011.0'])).toBeNull();
        expect(root.querySelectorAll('.fc-sense-none').length).toBe(1);
        expect(root.querySelector('.fc-sense-here')).toBeNull();
        expect(pairGlosses(root, article(['f1011.1', 'f1011.2']))?.length).toBe(2);
    });
});

describe('DisplaySenseHere', () => {
    test('takes the codes of the card that is open now', () => {
        /** @type {Map<string, (details: unknown) => void>} */
        const handlers = new Map();
        const display = {history: {state: /** @type {unknown} */ ({senseCodes: ['f1011.2']})}, on: (/** @type {string} */ name, /** @type {(details: unknown) => void} */ handler) => { handlers.set(name, handler); }};
        new DisplaySenseHere(/** @type {import('../ext/js/display/display.js').Display} */ (/** @type {unknown} */ (display))).prepare();
        const show = () => {
            const element = article(['f1011.1', 'f1011.2']);
            handlers.get('contentUpdateStart')?.({});
            handlers.get('contentUpdateEntry')?.({element});
            handlers.get('contentUpdateComplete')?.({});
            return element.querySelectorAll('.fc-sense-here').length;
        };
        expect(show()).toBe(1);
        for (const state of [{}, null, {senseCodes: 'f1011.2'}, {senseCodes: [null, {}]}]) {
            display.history.state = state;
            expect(show()).toBe(0);
        }
    });
});

describe('marks put on a card that is already shown', () => {
    test('the label goes into the English cell of the translation column; a second answer replaces the first', () => {
        const root = article(['f2000.1', 'f2000.2']);
        const [first, second] = root.querySelectorAll('li');
        const cell = document.createElement('div');
        cell.className = 'fc-gloss-en';
        cell.append(...second.childNodes);
        second.append(cell);
        expect(markSenseHere(root, ['f2000.2'], {likely: true, title: '75'})).toBe(second);
        expect(cell.firstElementChild?.className).toContain('fc-sense-here-label');
        expect(second.className).toBe('fc-sense-likely');
        clearSenseMarks(root);
        expect(root.querySelectorAll('.fc-sense-here-label, .fc-sense-likely')).toHaveLength(0);
        markSenseHere(root, ['f2000.1']);
        expect(first.className).toBe('fc-sense-here');
        expect([...root.querySelectorAll('li')]).toStrictEqual([first, second]);
        expect([...getEntrySenseCodes([root])]).toStrictEqual(['f2000.1', 'f2000.2']);
    });
});
