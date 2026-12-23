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

import {parseJson} from '../ext/js/core/json.js';
import {findQuoteCodes, parseSenseCodes, parseSenseList} from '../ext/js/data/flib-sense-code.js';

/** As much text around a word as the extension reads. */
const CONTEXT = 600;
const MAX_LIST_LENGTH = 1_000_000;
const MAX_ITEMS = 5000;
const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

/**
 * Checks a list of meaning codes (docs/development/sense-codes.md) with the code the extension itself uses.
 * @param {string} json The list as it stands on the page.
 * @param {string} text The text of the page the list is about.
 * @param {?Map<string, {expression: string, status: string}>} registry Codes of the dictionary, if given.
 * @returns {{errors: string[], found: string[]}} `found` has one line per item for reading by eye.
 */
export function checkSenseList(json, text, registry) {
    /** @type {string[]} */
    const errors = [];
    /** @type {string[]} */
    const found = [];
    /** @type {unknown} */
    let data;
    try {
        data = parseJson(json);
    } catch (e) {
        return {errors: ['the list is not JSON'], found};
    }
    const items = typeof data === 'object' && data !== null ? /** @type {{items?: unknown}} */ (data).items : null;
    if (!Array.isArray(items)) { return {errors: ['no "items" array'], found}; }
    if (json.length > MAX_LIST_LENGTH) { errors.push(`the list is longer than ${MAX_LIST_LENGTH} characters: the extension drops all of it`); }
    if (items.length > MAX_ITEMS) { errors.push(`more than ${MAX_ITEMS} items: the extension drops the rest`); }
    const all = parseSenseList(json);
    const words = [...text.matchAll(WORD_PATTERN)].map(({0: word, index}) => ({word: word.toLowerCase().replace(/’/g, '\''), index}));
    const around = (/** @type {number} */ index) => /** @type {const} */ ([text.slice(Math.max(0, index - CONTEXT), index), text.slice(index, index + CONTEXT)]);

    for (const [i, item] of /** @type {unknown[]} */ (items).entries()) {
        const name = `item ${i}`;
        const own = parseSenseList(JSON.stringify({items: [item]}));
        if (own.length === 0) {
            errors.push(`${name}: refused by the extension (fields, quote length, "at" not on a word start, or no valid code): ${JSON.stringify(item)?.slice(0, 200)}`);
            continue;
        }
        const {quote, at, codes} = /** @type {{quote: string, at: number, codes: unknown[]}} */ (item);
        const valid = parseSenseCodes(codes.filter((code) => typeof code === 'string').join(' '));
        if (valid.length !== codes.length) { errors.push(`${name}: some codes are wrong, repeated or over the limit of 8: ${JSON.stringify(codes)}`); }
        const first = own[0].after.match(WORD_PATTERN)?.[0];
        const places = words.filter(({word, index}) => word === first && findQuoteCodes(own, ...around(index)).length > 0);
        if (places.length === 0) { errors.push(`${name}: the quote is not in the text: ${JSON.stringify(quote)}`); }
        if (places.length > 1) { errors.push(`${name}: the quote fits ${places.length} places, make it longer: ${JSON.stringify(quote)}`); }
        if (places.some(({index}) => findQuoteCodes(all, ...around(index)).join(' ') !== valid.join(' '))) {
            errors.push(`${name}: another item gives different codes to the same word: ${JSON.stringify(quote)}`);
        }
        const names = valid.map((code) => {
            if (registry === null) { return code; }
            const entry = registry.get(code.endsWith('.0') ? code.replace(/0$/, '1') : code);
            if (typeof entry === 'undefined') {
                errors.push(`${name}: ${code} is not in the registry`);
            } else if (entry.status !== 'active' && !code.endsWith('.0')) {
                errors.push(`${name}: ${code} is closed`);
            }
            return `${code} ${entry?.expression ?? '?'}`;
        });
        found.push(`${quote.slice(0, at)}[${quote.slice(at)}] -> ${names.join(', ')}`);
    }
    return {errors, found};
}
