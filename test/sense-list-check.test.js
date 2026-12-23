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

import {readFileSync} from 'node:fs';
import {describe, expect, test} from 'vitest';
import {checkSenseList} from '../dev/sense-list-check.js';

const text = 'In this video we did a house tour of our flat.\nThen a house tour of a castle, and we did a house tour again.';
const registry = new Map([['f1011.1', {expression: 'house tour', status: 'active'}], ['f1011.2', {expression: 'house tour', status: 'closed'}]]);
const check = (/** @type {unknown[]} */ ...items) => checkSenseList(JSON.stringify({items}), text, registry).errors;

describe('checkSenseList', () => {
    test('a correct list has no errors', () => {
        expect(check({quote: 'did a house tour of our flat', at: 6, codes: ['f1011.1']}, {quote: 'a house tour of a castle', at: 2, codes: ['f1011.0']})).toStrictEqual([]);
    });
    test.each([
        ['refused', {quote: 'house tour of our', at: 2, codes: ['f1011.1']}],
        ['refused', {quote: 'house tour of our', at: 0, codes: ['1011.1']}],
        ['some codes', {quote: 'house tour of our', at: 0, codes: ['f1011.1', 'x']}],
        ['not in the text', {quote: 'house tour of my', at: 0, codes: ['f1011.1']}],
        ['fits 2 places', {quote: 'we did a house tour', at: 9, codes: ['f1011.1']}],
        ['is closed', {quote: 'house tour of our', at: 0, codes: ['f1011.2']}],
        ['not in the registry', {quote: 'house tour of our', at: 0, codes: ['f9999.1']}],
    ])('%s: %j', (message, item) => {
        const errors = check(item);
        expect(errors.length).toBe(1);
        expect(errors[0]).toContain(message);
    });
    test('two items may not disagree about one word', () => {
        const errors = check({quote: 'house tour of our', at: 0, codes: ['f1011.1']}, {quote: 'did a house tour of our', at: 6, codes: ['f1011.0']});
        expect(errors.length).toBe(1);
        expect(errors[0]).toContain('item 0: another item');
    });
    test('the example in the document passes', () => {
        const doc = readFileSync(new URL('../docs/development/sense-codes.md', import.meta.url), 'utf8');
        const block = (/** @type {string} */ name) => new RegExp(`<!-- ${name} -->\\s+\`\`\`\\w+\\n([\\s\\S]*?)\\n\`\`\``).exec(doc)?.[1] ?? '';
        const result = checkSenseList(block('example-list'), block('example-text'), null);
        expect(result.errors).toStrictEqual([]);
        expect(result.found.length).toBe(3);
    });
});
