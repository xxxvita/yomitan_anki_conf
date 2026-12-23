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

import {parseJson} from '../core/json.js';
import {log} from '../core/log.js';
import {DOMTextScanner} from '../dom/dom-text-scanner.js';

/*
 * Постоянный код значения из нашего словаря: `f<выражение>.<значение>`,
 * например f1011.2. В статье словаря он стоит у значения (data-sc-sense).
 * На странице код слова берётся из двух мест, и текст может быть любым —
 * субтитры, описание под роликом, статья:
 *   1. атрибут data-flib-sense на слове;
 *   2. список: <script type="application/json" data-flib-senses>
 *      {"items": [{"quote": "you match her energy", "at": 4, "codes": ["f3012.1"]}]}
 *      `at` — с какой буквы цитаты начинается слово. Нужен там, где слова не
 *      обёрнуты в элементы. Страница читается только вокруг найденного слова.
 * ⚠️ Код — строка: f1011.10 и f1011.1 разные.
 * `f<выражение>.0` — «слова стоят рядом, но это не выражение».
 */

export const SENSE_ATTRIBUTE = 'data-flib-sense';

/** У слова обычно один код; больше нескольких — чужая или битая разметка. */
const MAX_CODES = 8;
const CODE_PATTERN = /^f[1-9]\d{3,8}\.(?:0|[1-9]\d{0,4})$/;

/**
 * @param {unknown} value Коды через пробел.
 * @returns {string[]} Только верные коды, без повторов, в порядке страницы.
 */
export function parseSenseCodes(value) {
    if (typeof value !== 'string') { return []; }
    return [...new Set(value.slice(0, 500).split(/\s+/).filter((code) => CODE_PATTERN.test(code)))].slice(0, MAX_CODES);
}

/**
 * Первая непробельная буква диапазона.
 * ⚠️ Начало диапазона — граница слова, и оно часто стоит ПЕРЕД пробелом, то
 * есть в конце предыдущего слова (в плеере пробел лежит внутри его <span>).
 * Поэтому берётся первая непробельная буква, а не startContainer.
 * @param {Range} range
 * @returns {?{node: Text, offset: number}}
 */
function getFirstLetter(range) {
    // Страница сменила строку, пока шёл поиск: слова под диапазоном уже нет.
    if (range.collapsed) { return null; }
    const {startContainer, startOffset, endContainer, endOffset, commonAncestorContainer: root} = range;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    /** @type {?Node} */
    let node = null;
    if (startContainer.nodeType === Node.TEXT_NODE) {
        walker.currentNode = startContainer;
        node = startContainer;
    } else {
        node = walker.nextNode();
    }
    for (; node !== null; node = walker.nextNode()) {
        const position = range.comparePoint(node, 0);
        if (position > 0) { return null; }
        if (position < 0 && node !== startContainer) { continue; }
        const text = node.nodeValue ?? '';
        const from = node === startContainer ? startOffset : 0;
        const to = node === endContainer ? endOffset : text.length;
        const index = text.slice(from, to).search(/[^\s\u200B-\u200D\u2060\u00AD]/);
        if (index < 0 || node.parentElement?.closest('script, style, noscript, template, [hidden]')) { continue; }
        return {node: /** @type {Text} */ (node), offset: from + index};
    }
    return null;
}

/**
 * Коды из атрибута слова, с которого начинается найденный текст.
 * @param {Range} range
 * @returns {string[]}
 */
export function getSenseCodes(range) {
    const element = getFirstLetter(range)?.node.parentElement?.closest(`[${SENSE_ATTRIBUTE}]`);
    return parseSenseCodes(element?.getAttribute(SENSE_ATTRIBUTE));
}

/** Элемент со списком кодов для обычного текста страницы. */
export const SENSE_LIST_SELECTOR = 'script[type="application/json"][data-flib-senses]';

/** Страница чужая: объём списка и цитаты ограничен. */
const MAX_LISTS = 10;
const MAX_LIST_LENGTH = 1_000_000;
const MAX_ITEMS = 5000;
const MAX_QUOTE_LENGTH = 300;
/** Короче этого цитата не отличает одно место от другого. */
const MIN_QUOTE_LENGTH = 8;

/**
 * @typedef {object} SenseQuote
 * @property {string} before Текст цитаты до слова, пробел в конце сохранён.
 * @property {string} after Текст цитаты от слова.
 * @property {string[]} codes
 */

/**
 * Перенос строки, лишний пробел и вид апострофа не должны мешать узнать цитату.
 * @param {string} text
 * @returns {string}
 */
function normalizeQuote(text) {
    const letters = text.toLowerCase().replace(/[\u200B-\u200D\u2060\u00AD]+/g, '').replace(/\s+/g, ' ');
    return letters.replace(/[‘’]/g, '\'').replace(/[“”]/g, '"');
}

/**
 * Стоит ли между двумя кусками граница слова.
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function isWordBoundary(left, right) {
    return !/[\p{L}\p{N}]$/u.test(left) || !/^[\p{L}\p{N}]/u.test(right);
}

/**
 * @param {string} json
 * @returns {SenseQuote[]} Только верные записи; битый список — пустой.
 */
export function parseSenseList(json) {
    if (json.length > MAX_LIST_LENGTH) { return []; }
    /** @type {unknown} */
    let data;
    try {
        data = parseJson(json);
    } catch (e) {
        return [];
    }
    /** @type {unknown} */
    const items = typeof data === 'object' && data !== null ? /** @type {{items?: unknown}} */ (data).items : null;
    if (!Array.isArray(items)) { return []; }
    /** @type {SenseQuote[]} */
    const quotes = [];
    for (const item of /** @type {unknown[]} */ (items.slice(0, MAX_ITEMS))) {
        if (typeof item !== 'object' || item === null) { continue; }
        const {quote, at, codes} = /** @type {{quote?: unknown, at?: unknown, codes?: unknown}} */ (item);
        if (typeof quote !== 'string' || quote.length > MAX_QUOTE_LENGTH) { continue; }
        if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at >= quote.length) { continue; }
        if (!Array.isArray(codes)) { continue; }
        const validCodes = parseSenseCodes(codes.slice(0, MAX_CODES).filter((code) => typeof code === 'string').join(' '));
        const before = normalizeQuote(quote.slice(0, at)).trimStart();
        const after = normalizeQuote(quote.slice(at)).trimEnd();
        // `at` указывает на начало слова: не на пробел и не в середину.
        if (validCodes.length === 0 || !/^[\p{L}\p{N}]/u.test(after) || !isWordBoundary(before, after) || before.length + after.length < MIN_QUOTE_LENGTH) { continue; }
        quotes.push({before, after, codes: validCodes});
    }
    return quotes;
}

/**
 * Коды слова по тексту вокруг него. Цитаты разной длины могут подойти обе:
 * верна самая длинная, а при равных длинах коды складываются.
 * @param {SenseQuote[]} quotes
 * @param {string} before Текст страницы до слова.
 * @param {string} after Текст страницы от слова.
 * @returns {string[]}
 */
export function findQuoteCodes(quotes, before, after) {
    const pageBefore = normalizeQuote(before);
    const pageAfter = normalizeQuote(after);
    let longest = 0;
    /** @type {Set<string>} */
    const codes = new Set();
    for (const quote of quotes) {
        const length = quote.before.length + quote.after.length;
        if (length < longest || (length === longest && codes.size >= MAX_CODES)) { continue; }
        if (!pageBefore.endsWith(quote.before) || !pageAfter.startsWith(quote.after)) { continue; }
        // «run» из цитаты — не «running» на странице.
        if (!isWordBoundary(pageBefore.slice(0, pageBefore.length - quote.before.length), quote.before + quote.after)) { continue; }
        if (!isWordBoundary(quote.after, pageAfter.slice(quote.after.length))) { continue; }
        if (length > longest) { codes.clear(); }
        for (const code of quote.codes) { codes.add(code); }
        longest = length;
    }
    return [...codes].slice(0, MAX_CODES);
}

/**
 * Коды слова из списков страницы. Списки разбираются при каждом показе
 * карточки: страница могла их сменить вместе с роликом.
 * @param {Range} range
 * @returns {string[]}
 */
export function getListedSenseCodes(range) {
    const lists = [...document.querySelectorAll(SENSE_LIST_SELECTOR)].slice(0, MAX_LISTS);
    if (lists.length === 0) { return []; }
    const quotes = lists.flatMap((list) => parseSenseList(list.textContent ?? ''));
    if (quotes.length === 0) { return []; }
    const first = getFirstLetter(range);
    if (first === null) { return []; }
    // Запас вдвое: пробелы и переносы в цитату не входят.
    const length = MAX_QUOTE_LENGTH * 2;
    const before = new DOMTextScanner(first.node, first.offset).seek(-length).content;
    const after = new DOMTextScanner(first.node, first.offset).seek(length).content;
    return findQuoteCodes(quotes, before, after);
}

/**
 * Коды слова из всех источников страницы. Метка на самом слове точнее списка.
 * Карточка важнее подсказки: при любой ошибке кодов нет, а карточка открывается.
 * @param {Range} range
 * @returns {string[]}
 */
export function getPageSenseCodes(range) {
    try {
        const codes = getSenseCodes(range);
        return codes.length > 0 ? codes : getListedSenseCodes(range);
    } catch (e) {
        log.warn(e);
        return [];
    }
}
