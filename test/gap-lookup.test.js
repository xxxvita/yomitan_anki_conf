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

import {describe, expect, test} from 'vitest';
import {getGapFirstWordForms, getGapLookupKeys, isGapHeadwordText, matchGapPattern, parseGapPattern, tokenizeGapText} from '../ext/js/language/gap-lookup.js';

/**
 * @param {string} text
 * @param {string} pattern
 * @param {string[]} [extraForms]
 * @returns {?string}
 */
function match(text, pattern, extraForms = []) {
    const tokens = tokenizeGapText(text);
    const parsed = parseGapPattern(pattern);
    if (parsed === null || tokens.length === 0) { return null; }
    const forms = new Set([...getGapFirstWordForms(tokens[0].word), ...extraForms]);
    const end = matchGapPattern(tokens, forms, parsed);
    return end === null ? null : text.substring(0, end);
}

describe('parseGapPattern', () => {
    test('reads left words, right words and the longest gap', () => {
        expect(parseGapPattern('match *1 energy')).toStrictEqual({left: ['match'], right: ['energy'], max: 1});
        expect(parseGapPattern('the more *6 the more')).toStrictEqual({left: ['the', 'more'], right: ['the', 'more'], max: 6});
    });
    test.each([
        '',
        'match energy',
        'match * energy',
        'match *0 energy',
        'match *7 energy',
        '*2 energy',
        'match *2',
        'a *1 b *1 c',
        'match *x energy',
    ])('refuses %j', (reading) => {
        expect(parseGapPattern(reading)).toBeNull();
    });
});

describe('tokenizeGapText', () => {
    test('lowercases, keeps apostrophes, ignores commas and quotes', () => {
        const tokens = tokenizeGapText('The more you’re here, "the more"');
        expect(tokens.map(({word}) => word)).toStrictEqual(['the', 'more', 'you\'re', 'here', 'the', 'more']);
    });
    test('ends are character offsets after the word, without punctuation', () => {
        const text = 'match her energy.';
        const tokens = tokenizeGapText(text);
        expect(text.substring(0, tokens[2].end)).toBe('match her energy');
    });
    test('stops after a sentence end', () => {
        expect(tokenizeGapText('get it. Then done').map(({word}) => word)).toStrictEqual(['get', 'it']);
        expect(tokenizeGapText('get it? done').map(({word}) => word)).toStrictEqual(['get', 'it']);
        expect(tokenizeGapText('get it; done').map(({word}) => word)).toStrictEqual(['get', 'it']);
        expect(tokenizeGapText('get it… done').map(({word}) => word)).toStrictEqual(['get', 'it']);
    });
    test('skips leading spaces and keeps offsets in the original text', () => {
        const text = '  get it done';
        const tokens = tokenizeGapText(text);
        expect(tokens[0].word).toBe('get');
        expect(text.substring(0, tokens[2].end)).toBe('  get it done');
    });
    test('empty and punctuation-only text', () => {
        expect(tokenizeGapText('')).toStrictEqual([]);
        expect(tokenizeGapText(' , ')).toStrictEqual([]);
    });
});

describe('getGapFirstWordForms', () => {
    test('irregular verbs give the base form', () => {
        expect(getGapFirstWordForms('got')).toContain('get');
        expect(getGapFirstWordForms('was')).toContain('be');
        expect(getGapFirstWordForms('had')).toContain('have');
        expect(getGapFirstWordForms('took')).toContain('take');
        expect(getGapFirstWordForms('going')).toContain('go');
        expect(getGapFirstWordForms('struck')).toContain('strike');
        expect(getGapFirstWordForms('frozen')).toContain('freeze');
    });
    test('the word itself is always a form', () => {
        expect(getGapFirstWordForms('match')).toContain('match');
    });
    test('regular -s, -es, -ies, -ing and -ed forms give the base', () => {
        expect(getGapFirstWordForms('gets')).toContain('get');
        expect(getGapFirstWordForms('matches')).toContain('match');
        expect(getGapFirstWordForms('tries')).toContain('try');
        expect(getGapFirstWordForms('matching')).toContain('match');
        expect(getGapFirstWordForms('making')).toContain('make');
        expect(getGapFirstWordForms('getting')).toContain('get');
        expect(getGapFirstWordForms('matched')).toContain('match');
        expect(getGapFirstWordForms('used')).toContain('use');
        expect(getGapFirstWordForms('planned')).toContain('plan');
    });
    test('short words do not turn into be or do', () => {
        expect(getGapFirstWordForms('bed')).not.toContain('be');
        expect(getGapFirstWordForms('beer')).not.toContain('be');
        expect(getGapFirstWordForms('dog')).not.toContain('do');
        expect(getGapFirstWordForms('its')).not.toContain('it');
    });
    test('an stands for a, and a contraction for its verb', () => {
        expect(getGapFirstWordForms('an')).toContain('a');
        expect(getGapFirstWordForms('i\'m')).toContain('be');
        expect(getGapFirstWordForms('there\'s')).toContain('be');
        expect(getGapFirstWordForms('they\'re')).toContain('be');
        expect(getGapFirstWordForms('we\'ve')).toContain('have');
    });
});

describe('getGapLookupKeys', () => {
    test('one key per left length and first-word form, leaving room for a gap and a right word', () => {
        const tokens = tokenizeGapText('got it done');
        expect(getGapLookupKeys(tokens, new Set(['got', 'get'])).sort()).toStrictEqual(['get *', 'got *']);
    });
    test('at most four left words', () => {
        const tokens = tokenizeGapText('a b c d e f g h');
        const keys = getGapLookupKeys(tokens, new Set(['a']));
        expect(keys).toStrictEqual(['a *', 'a b *', 'a b c *', 'a b c d *']);
    });
    test('fewer than three words give no key', () => {
        expect(getGapLookupKeys(tokenizeGapText('get done'), new Set(['get']))).toStrictEqual([]);
    });
});

describe('matchGapPattern', () => {
    test('finds an insertion within the allowed gap', () => {
        expect(match('match her energy and more', 'match *1 energy')).toBe('match her energy');
        expect(match('The more you participate, the more opportunities', 'the more *6 the more')).toBe('The more you participate, the more');
    });
    test('a gap longer than allowed does not match', () => {
        expect(match('match the vibe and energy', 'match *1 energy')).toBeNull();
    });
    test('an empty gap does not match', () => {
        expect(match('gain clarity now', 'gain *3 clarity')).toBeNull();
    });
    test('the shortest gap wins when the right part repeats', () => {
        expect(match('the more I eat the more I want the more', 'the more *6 the more')).toBe('the more I eat the more');
    });
    test('the right part must end on a word boundary', () => {
        expect(match('match her energetic mood', 'match *1 energy')).toBeNull();
    });
    test('a sentence end inside the gap stops the match', () => {
        expect(match('get it. Then done', 'get *5 done')).toBeNull();
    });
    test('a new clause inside the gap stops the match', () => {
        expect(match('get out, he is done', 'get *5 done')).toBeNull();
        expect(match('get home when he\'s done', 'get *5 done')).toBeNull();
        expect(match('get your hair and makeup done', 'get *5 done')).toBe('get your hair and makeup done');
        expect(match('put 3,500 aside', 'put *4 aside')).toBe('put 3,500 aside');
        expect(match('how far I\'ve come', 'how far *1 come')).toBe('how far I\'ve come');
        expect(match('get out he\'s done', 'get *5 done')).toBeNull();
        expect(match('mom\'s friend is left', 'be *3 left')).toBeNull();
    });
    test('an inflected first word matches through its forms', () => {
        expect(match('gets things done', 'get *5 done', ['get'])).toBe('gets things done');
        expect(match('got it done', 'get *5 done')).toBe('got it done');
    });
    test('the other left words must match exactly', () => {
        expect(match('cannot really recommend it enough', 'cannot recommend *5 enough')).toBeNull();
        expect(match('cannot recommend it enough', 'cannot recommend *5 enough')).toBe('cannot recommend it enough');
    });
    test('a first word that is not a form of the pattern does not match', () => {
        expect(match('catch her energy', 'match *1 energy')).toBeNull();
    });
    test('the beer on the left is not "be left"', () => {
        expect(match('beer on the left', 'be *3 left')).toBeNull();
        expect(match('bed on the left', 'be *3 left')).toBeNull();
    });
    test('contractions and "an" match patterns starting with be, have and a', () => {
        expect(match('I\'m almost done', 'be *1 done')).toBe('I\'m almost done');
        expect(match('there\'s nothing left', 'be *2 left')).toBe('there\'s nothing left');
        expect(match('an extra boost of hydration', 'a *2 boost of hydration')).toBe('an extra boost of hydration');
    });
    test('the right part cut off by the end of the text does not match', () => {
        expect(match('the more you participate, the', 'the more *6 the more')).toBeNull();
    });
});

describe('isGapHeadwordText', () => {
    test('the headword as written is not an insertion', () => {
        expect(isGapHeadwordText('match someone’s energy', 'match someone\'s energy')).toBe(true);
        expect(isGapHeadwordText('Match someone\'s energy', 'match someone\'s energy')).toBe(true);
        expect(isGapHeadwordText('match her energy', 'match someone\'s energy')).toBe(false);
    });
});
