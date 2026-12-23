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

import {log} from '../core/log.js';

/*
 * Постоянный код значения из нашего словаря: `f<выражение>.<значение>`,
 * например f1011.2. В статье словаря он стоит у значения (data-sc-sense).
 * На странице код стоит в атрибуте data-flib-sense у тега вокруг слова или
 * всего выражения. Текст может быть любым: субтитры, описание под роликом,
 * статья. Правила для того, кто ставит теги: docs/development/sense-codes.md.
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

/**
 * То же, но карточка важнее подсказки: при любой ошибке кодов нет, а карточка открывается.
 * @param {Range} range
 * @returns {string[]}
 */
export function getPageSenseCodes(range) {
    try {
        return getSenseCodes(range);
    } catch (e) {
        log.warn(e);
        return [];
    }
}
