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

import {toStringOffset} from '../data/flib-sense-request.js';

/*
 * Текст страницы слева и справа от предложения: по нему Толмач выбирает значение.
 * Остаётся в памяти карточки, пока пользователь не нажмёт «?».
 *
 * Плеер держит на странице одну реплику, соседних в DOM нет. Поэтому слово
 * спрашивают событием TEXT_AROUND_EVENT, а тот, кто знает соседний текст, ставит
 * на предка слова атрибуты BEFORE_ATTRIBUTE и AFTER_ATTRIBUTE (сайт может
 * держать их всегда). Атрибуты, а не detail события: они видны из любого мира.
 */

export const TEXT_AROUND_EVENT = 'flib-text-around';

export const BEFORE_ATTRIBUTE = 'data-flib-before';

export const AFTER_ATTRIBUTE = 'data-flib-after';

const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'youtube.com']);
const SIDE_CHARS = 200;
/** Соседних абзацев с каждой стороны: дальше обычно уже меню и подписи. */
const SIDE_PARAGRAPHS = 2;

/**
 * @param {string} text
 * @param {'before'|'after'} side
 * @returns {string}
 */
function nearest(text, side) {
    const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    const taken = side === 'before' ? lines.slice(-SIDE_PARAGRAPHS) : lines.slice(0, SIDE_PARAGRAPHS);
    const joined = taken.join(' ');
    return side === 'before' ? joined.slice(-SIDE_CHARS - 50) : joined.slice(0, SIDE_CHARS + 50);
}

/**
 * @param {import('text-source').TextSource} textSource Найденный текст.
 * @param {{text: string, offset: number}} sentence Предложение вокруг него.
 * @param {boolean} layoutAwareScan
 * @param {string} [host] Сайт, на котором стоит слово.
 * @returns {?{before: string, after: string}} `null` — рядом ничего нет.
 */
export function getTextAround(textSource, sentence, layoutAwareScan, host = window.location.hostname) {
    const range = /** @type {{range?: Range}} */ (textSource).range;
    const element = range?.startContainer.parentElement ?? null;
    // Поле ввода: рядом чужой текст страницы, а выше — черновик пользователя. Наружу не идёт ни то, ни другое.
    if (element === null || /** @type {{imposterSourceElement?: ?Element}} */ (textSource).imposterSourceElement || element.closest('[contenteditable]:not([contenteditable=false]), textarea, input') !== null) { return null; }
    // ⚠️ Только там, где стоит наша панель: событие на любом сайте показало бы ему, какие слова ищут.
    if (YOUTUBE_HOSTS.has(host)) { element.dispatchEvent(new Event(TEXT_AROUND_EVENT, {bubbles: true})); }
    const holder = element.closest(`[${BEFORE_ATTRIBUTE}], [${AFTER_ATTRIBUTE}]`);
    if (holder !== null) {
        return clean(nearest(holder.getAttribute(BEFORE_ATTRIBUTE) ?? '', 'before'), nearest(holder.getAttribute(AFTER_ATTRIBUTE) ?? '', 'after'));
    }
    // Родные субтитры YouTube: рядом с ними только кнопки плеера.
    if (element.closest('.html5-video-player') !== null) { return null; }
    const source = textSource.clone();
    const extent = sentence.text.length + SIDE_CHARS;
    const startLength = source.setStartOffset(extent, layoutAwareScan);
    source.setEndOffset(extent, true, layoutAwareScan);
    const text = source.text();
    // Длина слева приходит в знаках Юникода, а строка мерится в UTF-16.
    const start = [...text].slice(0, startLength).join('').length;
    const offset = toStringOffset(sentence.text, sentence.offset);
    const left = text.slice(0, start);
    const right = text.slice(start);
    const head = sentence.text.slice(0, offset);
    const tail = sentence.text.slice(offset);
    if (!left.endsWith(head) || !right.startsWith(tail)) { return null; }
    return clean(nearest(left.slice(0, left.length - head.length), 'before'), nearest(right.slice(tail.length), 'after'));
}

/**
 * @param {string} before
 * @param {string} after
 * @returns {?{before: string, after: string}}
 */
function clean(before, after) {
    return before === '' && after === '' ? null : {before, after};
}
