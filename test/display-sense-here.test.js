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
import {findQuoteCodes, getPageSenseCodes, getSenseCodes, parseSenseCodes, parseSenseList} from '../ext/js/data/flib-sense-code.js';
import {DisplaySenseHere, markSenseHere} from '../ext/js/display/display-sense-here.js';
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
    const quote = 'I always match her energy';
    const list = (/** @type {unknown[]} */ ...items) => JSON.stringify({items});

    test.each([
        ['not json', '{'],
        ['no items', '{}'],
        ['null', 'null'],
        ['bad fields', list(null, 5, {quote: 5, at: 0, codes: ['f1011.1']}, {quote, at: -1, codes: ['f1011.1']}, {quote, at: 1.5, codes: ['f1011.1']}, {quote, at: 99, codes: ['f1011.1']}, {quote, at: 9}, {quote, at: 9, codes: ['x']})],
        ['a quote too short to tell places apart', list({quote: 'go on', at: 0, codes: ['f1011.1']})],
        ['a quote too long', list({quote: 'a'.repeat(301), at: 0, codes: ['f1011.1']})],
    ])('parseSenseList refuses %s', (_, json) => { expect(parseSenseList(json)).toStrictEqual([]); });

    test('the words around decide, not the word alone', () => {
        const quotes = parseSenseList(list({quote, at: 9, codes: ['f3012.1']}, {quote: 'they match her energy', at: 5, codes: ['f3012.2']}));
        expect(findQuoteCodes(quotes, 'Hi. I always ', 'match her energy, really')).toStrictEqual(['f3012.1']);
        expect(findQuoteCodes(quotes, 'and they\n ', 'match  her\nenergy')).toStrictEqual(['f3012.2']);
        expect(findQuoteCodes(quotes, 'You ', 'match her energy')).toStrictEqual([]);
        expect(findQuoteCodes(quotes, 'I always match ', 'her energy')).toStrictEqual([]);
    });

    test('a quote ends and starts at whole words', () => {
        const run = parseSenseList(list({quote: 'she said run', at: 9, codes: ['f1011.1']}));
        expect(findQuoteCodes(run, 'she said ', 'running shoes')).toStrictEqual([]);
        expect(findQuoteCodes(run, 'she said ', 'run!')).toStrictEqual(['f1011.1']);
        const he = parseSenseList(list({quote: 'he can match her', at: 7, codes: ['f1011.1']}));
        expect(findQuoteCodes(he, 'she can ', 'match her')).toStrictEqual([]);
        expect(findQuoteCodes(he, 'he can ', 'match her')).toStrictEqual(['f1011.1']);
        const here = parseSenseList(list({quote: 'he is now here today', at: 10, codes: ['f1011.1']}));
        expect(findQuoteCodes(here, 'he is now', 'here today')).toStrictEqual([]);
        expect(findQuoteCodes(here, 'he is now\n', 'here today')).toStrictEqual(['f1011.1']);
        expect(parseSenseList(list({quote: 'match her energy', at: 2, codes: ['f1011.1']}, {quote: 'match her energy', at: 5, codes: ['f1011.1']}))).toStrictEqual([]);
    });

    test('a hostile list neither throws nor hangs', () => {
        /** @type {unknown} */
        let deep = [];
        for (let i = 0; i < 5000; ++i) { deep = [deep]; }
        expect(parseSenseList(list({quote, at: 9, codes: [{toString: 1, valueOf: 1}, deep]}))).toStrictEqual([]);
        const codes = Array.from({length: 8}, (_, i) => `f1011.${i + 1}`);
        const quotes = Array.from({length: 50000}, () => ({before: 'a a a a a a a ', after: 'a', codes}));
        const start = Date.now();
        expect(findQuoteCodes(quotes, 'a '.repeat(300), 'a')).toStrictEqual(codes);
        expect(Date.now() - start).toBeLessThan(1000);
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

    test('the longest quote wins, equal ones are joined', () => {
        const quotes = parseSenseList(list({quote: 'match her energy', at: 0, codes: ['f3012.2']}, {quote, at: 9, codes: ['f3012.1']}, {quote, at: 9, codes: ['f4000.1']}));
        expect(findQuoteCodes(quotes, 'I always ', 'match her energy')).toStrictEqual(['f3012.1', 'f4000.1']);
    });

    test('reads plain page text, also across elements; a label on the word is stronger', () => {
        const script = document.createElement('script');
        script.type = 'application/json';
        script.dataset.flibSenses = '';
        script.textContent = list({quote: 'you can’t match her energy', at: 10, codes: ['f3012.1']});
        const p = document.createElement('p');
        const link = document.createElement('a');
        link.textContent = 'match her';
        p.append('Description: you can\'t ', link, ' energy today');
        document.body.append(script, p);
        const text = /** @type {Text} */ (p.firstChild);
        const range = document.createRange();
        range.setStart(/** @type {Text} */ (link.firstChild), 0);
        range.setEnd(/** @type {Text} */ (link.firstChild), 5);
        expect(getPageSenseCodes(range)).toStrictEqual(['f3012.1']);
        // The scan range may start at the space before the word.
        range.setStart(text, text.data.length - 1);
        expect(getPageSenseCodes(range)).toStrictEqual(['f3012.1']);
        link.dataset.flibSense = 'f3012.2';
        expect(getPageSenseCodes(range)).toStrictEqual(['f3012.2']);
        delete link.dataset.flibSense;
        script.remove();
        expect(getPageSenseCodes(range)).toStrictEqual([]);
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
