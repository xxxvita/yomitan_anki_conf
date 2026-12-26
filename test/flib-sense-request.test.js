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
import {SENSE_BODY_MAX_BYTES, buildSenseRequest, cutLeft, cutRight, parseSenseAnswer, splitHit} from '../ext/js/data/flib-sense-request.js';

/**
 * @param {string} sentence
 * @param {string} original
 * @param {Partial<import('../ext/js/data/flib-sense-request.js').SenseSource>} [more]
 * @returns {?import('flib-gateway').SenseRequest}
 */
function build(sentence, original, more = {}) {
    return buildSenseRequest({headword: original, original, sentence, offset: sentence.indexOf(original), ...more});
}

/**
 * @param {?import('flib-gateway').SenseRequest} body
 * @returns {string}
 */
const join = (body) => (body?.segments ?? []).map(([text]) => text).join('');

describe('splitHit', () => {
    test.each([
        ['hook up with', 'hook you up with', [['hook', 1], [' you ', 0], ['up with', 1]]],
        ['hook up with', 'hooked them all up with', [['hooked', 1], [' them all ', 0], ['up with', 1]]],
        ['match someone\'s energy', 'match her energy', [['match', 1], [' her ', 0], ['energy', 1]]],
        ['hook up with', 'hooked up with', [['hooked up with', 1]]],
        ['take off', 'take off', [['take off', 1]]],
        ['walk', 'walking', [['walking', 1]]],
        ['go on', 'something else here', [['something else here', 1]]],
    ])('%s in «%s»', (headword, original, expected) => {
        expect(splitHit(headword, original)).toStrictEqual(expected);
        expect(splitHit(headword, original).map(([text]) => text).join('')).toBe(original);
    });
});

describe('cutLeft, cutRight', () => {
    test('whole words only', () => {
        expect(cutLeft('one two three', 7)).toBe(' three');
        expect(cutLeft('one two three', 5)).toBe('three');
        expect(cutRight('one two three', 5)).toBe('one ');
        expect(cutRight('one two three', 3)).toBe('one');
        expect(cutLeft('unbroken', 3)).toBe('');
        expect(cutRight('unbroken', 3)).toBe('');
        expect(cutLeft('short', 50)).toBe('short');
    });
});

describe('buildSenseRequest', () => {
    test('sentence and the words around it', () => {
        expect(build('So I can hook you up with a phone.', 'hook you up with', {headword: 'hook up with', before: 'He called me.', after: 'It is new.'})).toStrictEqual({
            v: 1,
            expression: 'hook up with',
            segments: [['He called me. So I can ', 0], ['hook', 1], [' you ', 0], ['up with', 1], [' a phone. It is new.', 0]],
        });
    });
    test('the place under the mouse, not the first one', () => {
        const sentence = 'Go on, I said, go on!';
        expect(buildSenseRequest({headword: 'go on', original: 'go on', sentence, offset: 15})?.segments).toStrictEqual([['Go on, I said, ', 0], ['go on', 1], ['!', 0]]);
    });
    test('an emoji before the word; a space inside the found text is not a word', () => {
        expect(buildSenseRequest({headword: 'go on', original: 'go on', sentence: '😀 I go on.', offset: 4})?.segments).toStrictEqual([['😀 I ', 0], ['go on', 1], ['.', 0]]);
        expect(buildSenseRequest({headword: 'go on', original: ' go on ', sentence: 'I go on.', offset: 1})).toBeNull();
        expect(buildSenseRequest({headword: 'go on', original: ' go on', sentence: 'I go on.', offset: 1})?.segments).toStrictEqual([['I ', 0], ['go on', 1], ['.', 0]]);
    });
    test('the words are not where the sentence says: no request', () => {
        expect(buildSenseRequest({headword: 'go on', original: 'go on', sentence: 'We go home', offset: 3})).toBeNull();
        expect(buildSenseRequest({headword: 'go on', original: 'go on', sentence: 'go on', offset: -1})).toBeNull();
        expect(buildSenseRequest({headword: ' ', original: 'go on', sentence: 'go on', offset: 0})).toBeNull();
    });
    test('200 characters on each side at most, whole words', () => {
        const words = 'word '.repeat(100);
        const [first, , last] = /** @type {import('flib-gateway').SenseRequest} */ (build('We go on now', 'go on', {before: words, after: words})).segments;
        expect(first[0].length).toBeLessThanOrEqual(204);
        expect(first[0].length).toBeGreaterThan(180);
        expect(first[0].startsWith('word ')).toBe(true);
        expect(last[0].endsWith(' word')).toBe(true);
    });
    test('a very long sentence is cut around the expression, without the text beyond it', () => {
        const long = `${'left '.repeat(200)}go on${' right'.repeat(200)}`;
        const text = join(build(long, 'go on', {before: 'BEFORE', after: 'AFTER'}));
        expect(text.length).toBeLessThan(620);
        expect(text).not.toMatch(/BEFORE|AFTER/);
    });
    test('the limit is in bytes: the text around gives way, the sentence stays', () => {
        const sentence = `${'я'.repeat(500)} go on ${'я'.repeat(90)}`;
        const smile = '😀 '.repeat(200);
        const body = build(sentence, 'go on', {before: smile, after: smile});
        expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(SENSE_BODY_MAX_BYTES);
        expect(join(body)).toContain(sentence);
        expect(build(`${'"'.repeat(5000)} go on`, 'go on', {headword: 'x'.repeat(5000)})).toBeNull();
    });
    test('brackets, quotes and line breaks in the text stay as they are', () => {
        const sentence = 'She said "[[go on]]"\nand left';
        expect(join(build(sentence, 'go on'))).toBe(sentence);
    });
});

describe('parseSenseAnswer', () => {
    test('a meaning with its confidence', () => {
        expect(parseSenseAnswer({v: 1, status: 'sense', codes: ['f4346.1'], confidence: 95.6, level: 'sure'})).toStrictEqual({status: 'sense', codes: ['f4346.1'], confidence: 96, level: 'sure'});
    });
    test('an unknown level is the careful one', () => {
        expect(parseSenseAnswer({status: 'sense', codes: ['f4346.1'], confidence: 200, level: 'new'})).toStrictEqual({status: 'sense', codes: ['f4346.1'], confidence: null, level: 'likely'});
    });
    test('not an expression', () => {
        expect(parseSenseAnswer({status: 'not_expression', codes: ['f4346.0'], confidence: 91}).status).toBe('not_expression');
    });
    test.each([[null], ['text'], [{}], [{status: 'unknown_expression'}], [{status: 'later'}], [{status: 'sense'}], [{status: 'sense', codes: ['bad', 5, 'f4346.0']}]])('%j → unsure', (value) => {
        expect(parseSenseAnswer(value).status).toBe('unsure');
    });
});
