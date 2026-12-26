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

import {parseSenseCodes} from '../data/flib-sense-code.js';
import {translate} from '../i18n/ui-language.js';

/*
 * Статья открывается на значении, в котором слово стоит в этом месте страницы.
 * Код приходит от страницы (frontend.js → state.senseCodes), значения с кодами —
 * из нашего словаря.
 *
 * ⚠️ Узлы НЕ переставляются: колонка перевода сопоставляет значения по порядку
 * (gloss-pairing.js), и номер обязан остаться прежним. Первым значение ставит
 * только CSS (`order`, flib-card.css). Остальные значения всегда видны:
 * разметка роликов иногда ошибается.
 */

/**
 * @param {Element} entry Узел статьи.
 * @param {string[]} codes
 * @param {{likely?: boolean, title?: string}} [options] `likely` — значение помечается, но остаётся на своём месте.
 * @returns {?HTMLElement} Первое отмеченное значение.
 */
export function markSenseHere(entry, codes, {likely = false, title = ''} = {}) {
    /** @type {?HTMLElement} */
    let first = null;
    for (const item of /** @type {NodeListOf<HTMLElement>} */ (entry.querySelectorAll('li[data-sc-sense]'))) {
        const code = item.dataset.scSense ?? '';
        if (codes.includes(code)) {
            item.classList.add(likely ? 'fc-sense-likely' : 'fc-sense-here');
            const label = createNote('fc-sense-here-label', likely ? 'sense.likely' : 'sense.here');
            if (title !== '') { label.title = title; }
            // Колонка перевода уже собрана: английская половина лежит в своей ячейке сетки.
            (item.querySelector(':scope > .fc-gloss-en') ?? item).prepend(label);
            first ??= item;
            continue;
        }
        const list = item.parentElement;
        if (list !== null && codes.includes(code.replace(/\.\d+$/, '.0')) && list.querySelector('.fc-sense-none') === null) {
            // Внутри списка, но не <li>: пары «значение — перевод» считают только <li>.
            list.prepend(createNote('fc-sense-none', 'sense.notExpression'));
        }
    }
    return first;
}

/**
 * Убирает пометки, поставленные раньше: ответ Толмача приходит на уже показанную карточку.
 * @param {ParentNode} root
 */
export function clearSenseMarks(root) {
    for (const node of root.querySelectorAll('.fc-sense-here-label, .fc-sense-none')) { node.remove(); }
    for (const item of root.querySelectorAll('.fc-sense-here, .fc-sense-likely')) { item.classList.remove('fc-sense-here', 'fc-sense-likely'); }
}

/**
 * Разные коды значений в статьях.
 * @param {Iterable<Element>} entries
 * @returns {Set<string>}
 */
export function getEntrySenseCodes(entries) {
    /** @type {Set<string>} */
    const codes = new Set();
    for (const entry of entries) {
        for (const item of /** @type {NodeListOf<HTMLElement>} */ (entry.querySelectorAll('li[data-sc-sense]'))) { codes.add(item.dataset.scSense ?? ''); }
    }
    codes.delete('');
    return codes;
}

/**
 * @param {string} className
 * @param {string} key
 * @returns {HTMLElement}
 */
function createNote(className, key) {
    const node = document.createElement('div');
    node.className = `${className} scan-disable`;
    node.textContent = translate(key);
    return node;
}

export class DisplaySenseHere {
    /**
     * @param {import('./display.js').Display} display
     */
    constructor(display) {
        /** @type {import('./display.js').Display} */
        this._display = display;
        /** @type {?HTMLElement} */
        this._target = null;
    }

    /** */
    prepare() {
        this._display.on('contentUpdateStart', () => { this._target = null; });
        this._display.on('contentUpdateEntry', ({element}) => {
            const codes = this._getCodes();
            if (codes.length === 0) { return; }
            const target = markSenseHere(element, codes);
            this._target ??= target;
        });
        this._display.on('contentUpdateComplete', () => {
            // Перевод мог забрать отмеченный узел в свою колонку.
            if (this._target !== null && !this._target.isConnected) { this._target = document.querySelector('.fc-sense-here'); }
            // Наша статья может стоять ниже длинной чужой.
            if (this._target !== null && this._target.getBoundingClientRect().top > window.innerHeight) {
                this._target.scrollIntoView({block: 'center'});
            }
        });
    }

    /** @returns {string[]} */
    _getCodes() {
        const {state} = this._display.history;
        if (typeof state !== 'object' || state === null) { return []; }
        const {senseCodes} = /** @type {import('display').HistoryState} */ (state);
        return Array.isArray(senseCodes) ? parseSenseCodes(senseCodes.join(' ')) : [];
    }
}
