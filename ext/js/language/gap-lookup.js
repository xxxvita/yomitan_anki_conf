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

/**
 * Expressions with a gap ("match her energy" for "match someone's energy").
 *
 * A dictionary marks such an expression with a hidden row: expression = the left part and " *"
 * ("match *"), reading = the whole pattern with the longest gap in words ("match *1 energy"),
 * glossary = one form-of item [headword, ["insertion"]]. The translator looks these rows up by the
 * first words of the scanned text and checks the rest of the pattern here.
 */

/** Longest left part, in words, that a key is made for. */
export const GAP_MAX_LEFT_WORDS = 4;

/** Longest allowed gap, in words. */
export const GAP_MAX_WORDS = 6;

/** Inflection rule name shown for a match with a gap. */
export const GAP_INFLECTION_RULE = 'insertion';

/** Past forms and forms of be/have that suffix rules cannot undo. */
const IRREGULAR_FORMS = new Map(Object.entries({
    be: 'am is are was were been being \'m \'re',
    have: 'has had having',
    do: 'does did done doing',
    get: 'got gotten',
    go: 'goes went gone going',
    take: 'took taken',
    make: 'made',
    give: 'gave given',
    come: 'came',
    keep: 'kept',
    feel: 'felt',
    find: 'found',
    bring: 'brought',
    buy: 'bought',
    think: 'thought',
    leave: 'left',
    lose: 'lost',
    run: 'ran',
    say: 'said',
    tell: 'told',
    put: 'put',
    let: 'let',
    set: 'set',
    cut: 'cut',
    hit: 'hit',
    hold: 'held',
    send: 'sent',
    spend: 'spent',
    build: 'built',
    pay: 'paid',
    lay: 'laid',
    sell: 'sold',
    stand: 'stood',
    understand: 'understood',
    sit: 'sat',
    see: 'saw seen',
    know: 'knew known',
    show: 'shown',
    throw: 'threw thrown',
    grow: 'grew grown',
    blow: 'blew blown',
    draw: 'drew drawn',
    fall: 'fell fallen',
    break: 'broke broken',
    speak: 'spoke spoken',
    wake: 'woke woken',
    choose: 'chose chosen',
    drive: 'drove driven',
    write: 'wrote written',
    ride: 'rode ridden',
    rise: 'rose risen',
    eat: 'ate eaten',
    forget: 'forgot forgotten',
    begin: 'began begun',
    drink: 'drank drunk',
    sing: 'sang sung',
    swim: 'swam swum',
    win: 'won',
    meet: 'met',
    catch: 'caught',
    teach: 'taught',
    fight: 'fought',
    seek: 'sought',
    sleep: 'slept',
    sweep: 'swept',
    lead: 'led',
    feed: 'fed',
    hear: 'heard',
    mean: 'meant',
    stick: 'stuck',
    hang: 'hung',
    shake: 'shook shaken',
    wear: 'wore worn',
    tear: 'tore torn',
    hide: 'hid hidden',
    bite: 'bit bitten',
    become: 'became',
    bend: 'bent',
    bleed: 'bled',
    burn: 'burnt',
    creep: 'crept',
    deal: 'dealt',
    dig: 'dug',
    dream: 'dreamt',
    flee: 'fled',
    fly: 'flew flown',
    forgive: 'forgave forgiven',
    freeze: 'froze frozen',
    kneel: 'knelt',
    lean: 'leant',
    leap: 'leapt',
    learn: 'learnt',
    lend: 'lent',
    light: 'lit',
    prove: 'proven',
    ring: 'rang rung',
    shine: 'shone',
    shoot: 'shot',
    shrink: 'shrank shrunk',
    sink: 'sank sunk',
    slide: 'slid',
    speed: 'sped',
    spin: 'spun',
    spring: 'sprang sprung',
    steal: 'stole stolen',
    strike: 'struck',
    string: 'strung',
    swear: 'swore sworn',
    swing: 'swung',
    weep: 'wept',
    withdraw: 'withdrew withdrawn',
}).flatMap(([base, forms]) => forms.split(' ').map((form) => [form, base])));

const SENTENCE_END_PATTERN = /[.!?;:…]/;
/** A comma right before the next word is a part of a number (3,500). */
const PAUSE_PATTERN = /,(?!$)|[()[\]—–]|\s-\s/;
const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{N}'’$%-]*/gu;

/** Words that start a new clause: "get home when he's done" is not "get something done". */
const CLAUSE_WORDS = new Set(['when', 'while', 'if', 'because', '\'cause', 'until', 'unless', 'since', 'although', 'though']);
/** A subject with its verb inside the gap starts a new clause too: "get out he's done". */
const CLAUSE_CONTRACTION_PATTERN = /^(?:i|you|he|she|it|we|they|there|that)'(?:s|m|re|ve|ll|d)$/;

/**
 * @typedef {object} GapToken
 * @property {string} word The word, lowercased, with ’ written as '.
 * @property {number} start Offset of the word in the text.
 * @property {number} end Offset in the text just after the word.
 * @property {boolean} comma Whether a comma, a bracket or a dash stands between the previous word and this one.
 */

/**
 * @typedef {object} GapPattern
 * @property {string[]} left
 * @property {string[]} right
 * @property {number} max
 */

/**
 * @param {string} word
 * @returns {string}
 */
function normalizeWord(word) {
    return word.toLowerCase().replace(/’/g, '\'').replace(/['-]+$/, '');
}

/**
 * Splits text into words up to the first sentence end.
 * Quotes between words are ignored, a comma or a bracket is marked on the word after it.
 * @param {string} text
 * @returns {GapToken[]}
 */
export function tokenizeGapText(text) {
    /** @type {GapToken[]} */
    const tokens = [];
    let last = 0;
    for (const m of text.matchAll(WORD_PATTERN)) {
        const index = /** @type {number} */ (m.index);
        if (tokens.length > 0 && SENTENCE_END_PATTERN.test(text.substring(last, index))) { break; }
        const word = normalizeWord(m[0]);
        if (word.length === 0) { continue; }
        const raw = m[0].replace(/['’-]+$/, '');
        tokens.push({word, start: index, end: index + raw.length, comma: tokens.length > 0 && PAUSE_PATTERN.test(text.substring(last, index))});
        last = index + m[0].length;
    }
    return tokens;
}

/**
 * @param {string} reading
 * @returns {?GapPattern}
 */
export function parseGapPattern(reading) {
    const parts = reading.trim().split(/\s+/);
    const gaps = parts.filter((part) => part.startsWith('*'));
    if (gaps.length !== 1) { return null; }
    const m = /^\*([1-9])$/.exec(gaps[0]);
    if (m === null) { return null; }
    const max = Number(m[1]);
    if (max > GAP_MAX_WORDS) { return null; }
    const index = parts.indexOf(gaps[0]);
    const left = parts.slice(0, index).map(normalizeWord);
    const right = parts.slice(index + 1).map(normalizeWord);
    if (left.length === 0 || right.length === 0) { return null; }
    return {left, right, max};
}

/** Contractions whose verb part can stand for the first word of a pattern (I'm, there's, we've). */
const CONTRACTION_BASES = new Map([['\'m', 'be'], ['\'re', 'be'], ['\'s', 'be'], ['\'ve', 'have']]);

/** Words after which 's is "is", not a possessive. */
const IS_SUBJECTS = new Set(['it', 'he', 'she', 'that', 'this', 'there', 'here', 'what', 'who', 'where', 'how', 'when', 'everything', 'something', 'nothing', 'everyone', 'everybody', 'someone', 'nobody']);

/**
 * Base forms of a regular English verb or noun form, by suffix only.
 * A base must keep at least three letters, so short words do not turn into "be" or "do" (bed, beer).
 * @param {string} word
 * @returns {string[]}
 */
function getRegularBases(word) {
    /** @type {string[]} */
    const bases = [];
    const add = (/** @type {string} */ stem, /** @type {string} */ tail = '') => {
        if (stem.length + tail.length >= 3) { bases.push(stem + tail); }
    };
    const doubled = (/** @type {string} */ stem) => stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !/[aeiou]/.test(stem[stem.length - 1]);
    for (const [suffix, tails] of /** @type {[string, string[]][]} */ ([['ies', ['y']], ['ied', ['y']], ['es', ['']], ['s', ['']], ['ing', ['', 'e']], ['ed', ['', 'e']]])) {
        if (!word.endsWith(suffix) || word.length - suffix.length < 2) { continue; }
        const stem = word.substring(0, word.length - suffix.length);
        for (const tail of tails) { add(stem, tail); }
        if ((suffix === 'ing' || suffix === 'ed') && doubled(stem)) { add(stem.substring(0, stem.length - 1)); }
    }
    return bases;
}

/**
 * The word itself and the forms a pattern's first word may have under it:
 * irregular verb forms, regular -s/-es/-ies/-ing/-ed forms, "an" for "a", and the verb of a contraction (I'm -> be).
 * @param {string} word Normalized word.
 * @returns {string[]}
 */
export function getGapFirstWordForms(word) {
    const forms = new Set([word]);
    const irregular = IRREGULAR_FORMS.get(word);
    if (typeof irregular === 'string') { forms.add(irregular); }
    if (word === 'an') { forms.add('a'); }
    const apostrophe = word.lastIndexOf('\'');
    if (apostrophe > 0) {
        const base = CONTRACTION_BASES.get(word.substring(apostrophe));
        // "mom's friend" is not "mom is friend".
        if (typeof base === 'string' && (!word.endsWith('\'s') || IS_SUBJECTS.has(word.substring(0, apostrophe)))) { forms.add(base); }
    }
    for (const base of getRegularBases(word)) { forms.add(base); }
    return [...forms];
}

/**
 * Keys of the hidden rows that may start at the first word: "w1 *", "w1 w2 *" and so on.
 * Only left parts that still leave room for a gap word and a right word.
 * @param {GapToken[]} tokens
 * @param {Set<string>} firstWordForms
 * @returns {string[]}
 */
export function getGapLookupKeys(tokens, firstWordForms) {
    /** @type {string[]} */
    const keys = [];
    const longest = Math.min(GAP_MAX_LEFT_WORDS, tokens.length - 2);
    for (const form of firstWordForms) {
        for (let n = 1; n <= longest; ++n) {
            keys.push([form, ...tokens.slice(1, n).map(({word}) => word), '*'].join(' '));
        }
    }
    return keys;
}

/**
 * @param {GapToken[]} tokens
 * @param {Set<string>} firstWordForms
 * @param {GapPattern} pattern
 * @returns {?number} Offset in the text just after the right part, or null.
 */
export function matchGapPattern(tokens, firstWordForms, pattern) {
    const {left, right, max} = pattern;
    if (tokens.length < left.length + 1 + right.length) { return null; }
    if (!firstWordForms.has(left[0])) { return null; }
    for (let i = 1; i < left.length; ++i) {
        if (tokens[i].word !== left[i]) { return null; }
    }
    // "the more you read, the more you know": such a pattern spans two clauses by itself.
    const twoClauses = left.join(' ') === right.join(' ');
    if (!twoClauses && tokens.slice(1, left.length).some(({comma}) => comma)) { return null; }
    for (let gap = 1; gap <= max; ++gap) {
        const start = left.length + gap;
        if (start + right.length > tokens.length) { break; }
        if (!twoClauses) {
            const {word, comma} = tokens[start - 1];
            // "how far I've come": the contraction alone may fill the gap.
            const newClause = CLAUSE_CONTRACTION_PATTERN.test(tokens[left.length].word) ? gap > 1 : CLAUSE_CONTRACTION_PATTERN.test(word);
            if (comma || tokens[start].comma || CLAUSE_WORDS.has(word) || newClause) { break; }
        }
        let ok = true;
        for (let i = 0; i < right.length; ++i) {
            if (tokens[start + i].word !== right[i]) {
                ok = false;
                break;
            }
        }
        if (ok) { return tokens[start + right.length - 1].end; }
    }
    return null;
}

/**
 * Is the matched text just the headword itself (same words), so the match is not an insertion?
 * @param {string} text
 * @param {string} headword
 * @returns {boolean}
 */
export function isGapHeadwordText(text, headword) {
    const a = tokenizeGapText(text).map(({word}) => word);
    const b = tokenizeGapText(headword).map(({word}) => word);
    return a.length === b.length && a.every((word, i) => word === b[i]);
}
