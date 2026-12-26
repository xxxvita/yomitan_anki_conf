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

import {JSDOM} from 'jsdom';
import {SENSE_ATTRIBUTE, parseSenseCodes} from '../ext/js/data/flib-sense-code.js';

/**
 * Checks the tags with meaning codes in a page (docs/development/sense-codes.md).
 * @param {string} html
 * @param {Map<string, {expression: string, status: string}>} registry Codes of the dictionary.
 * @returns {{errors: string[], found: string[]}} `found` has one line per tag for reading by eye.
 */
export function checkSenseTags(html, registry) {
    /** @type {string[]} */
    const errors = [];
    /** @type {string[]} */
    const found = [];
    for (const element of new JSDOM(html).window.document.querySelectorAll(`[${SENSE_ATTRIBUTE}]`)) {
        const value = element.getAttribute(SENSE_ATTRIBUTE) ?? '';
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
        const name = `"${text.slice(0, 60)}" ${value}`;
        const codes = parseSenseCodes(value);
        if (text === '') { errors.push(`${name}: the tag has no text`); }
        if (codes.length === 0 || codes.join(' ') !== value.trim().replace(/\s+/g, ' ')) {
            errors.push(`${name}: wrong, repeated or more than 8 codes`);
        }
        const names = codes.map((code) => {
            // Code .0 ("not this expression") is not in the registry: the article is known by its first meaning.
            const none = code.endsWith('.0');
            const entry = registry.get(none ? code.replace(/0$/, '1') : code);
            if (typeof entry === 'undefined') {
                errors.push(`${name}: ${code} is not in the registry`);
            } else if (entry.status !== 'active' && !none) {
                errors.push(`${name}: ${code} is closed`);
            }
            return `${code} ${entry?.expression ?? '?'}`;
        });
        found.push(`${text} -> ${names.join(', ')}`);
    }
    return {errors, found};
}
