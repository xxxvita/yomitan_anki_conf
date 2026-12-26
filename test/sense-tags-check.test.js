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

import {describe, expect, test} from 'vitest';
import {checkSenseTags} from '../dev/sense-tags-check.js';

const registry = new Map([['f1011.1', {expression: 'house tour', status: 'active'}], ['f1011.2', {expression: 'house tour', status: 'closed'}]]);
const check = (/** @type {string} */ value, text = 'house <b>tour</b>') => checkSenseTags(`<p>A <span data-flib-sense="${value}">${text}</span></p>`, registry);

describe('checkSenseTags', () => {
    test('shows the words and the article', () => {
        expect(check('f1011.1')).toStrictEqual({errors: [], found: ['house tour -> f1011.1 house tour']});
        expect(check('f1011.0').errors).toStrictEqual([]);
    });
    test.each([
        ['f1011.2', 'is closed'],
        ['f1011.3', 'not in the registry'],
        ['1011.1', 'wrong'],
        ['f1011.1 f1011.1', 'repeated'],
        ['', 'wrong'],
    ])('%j: %s', (value, message) => {
        const {errors} = check(value);
        expect(errors.length).toBe(1);
        expect(errors[0]).toContain(message);
    });
    test('an empty tag', () => { expect(check('f1011.1', '').errors.length).toBe(1); });
});
