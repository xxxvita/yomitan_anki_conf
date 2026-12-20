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

/*
 * Постоянный код значения из нашего словаря: `f<выражение>.<значение>`,
 * например f1011.2. Страница с субтитрами ставит его на слово в атрибуте
 * data-flib-sense, статья словаря — у значения (data-sc-sense).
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
 * Коды слова, с которого начинается найденный текст.
 * ⚠️ Начало диапазона — граница слова, и оно часто стоит ПЕРЕД пробелом, то
 * есть в конце предыдущего слова (в плеере пробел лежит внутри его <span>).
 * Поэтому берётся первая непробельная буква, а не startContainer.
 * @param {Range} range
 * @returns {string[]}
 */
export function getSenseCodes(range) {
    const {startContainer, startOffset, endContainer, endOffset, commonAncestorContainer: root} = range;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    /** @type {?Node} */
    let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
    for (; node !== null; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) { continue; }
        const text = node.nodeValue ?? '';
        const from = node === startContainer ? startOffset : 0;
        const to = node === endContainer ? endOffset : text.length;
        if (text.slice(from, to).trim() === '') { continue; }
        const element = node.parentElement?.closest(`[${SENSE_ATTRIBUTE}]`);
        return parseSenseCodes(element?.getAttribute(SENSE_ATTRIBUTE));
    }
    return [];
}
