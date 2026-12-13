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

/*
 * Горячие клавиши панели субтитров на YouTube (спека 2026-11-28, раздел «Горячие клавиши панели: E и раздел
 * переназначения»): действие -> KeyboardEvent.code. Один источник для фона (проверяет то, что отдаёт слою),
 * страницы настроек (раздел переназначения) и слоя (flib-youtube/src/env/hotkeys.ts).
 *
 * Хранится в global.flibYoutube.hotkeys. Модификаторов в значении нет: только код буквы, поэтому Ctrl/Alt/Shift/Meta
 * назначить нельзя по построению (страница настроек отклоняет нажатие с ними).
 */

/**
 * Действия в порядке строк раздела настроек. Он же решает, какое из двух одинаковых значений уступает: позднее.
 * @type {ReadonlyArray<import('settings').FlibYoutubeHotkeyAction>}
 */
export const FLIB_YOUTUBE_HOTKEY_ACTIONS = Object.freeze(/** @type {import('settings').FlibYoutubeHotkeyAction[]} */ ([
    'subtitleMode', 'panel', 'abLoop', 'lineLoop', 'mute', 'shadowKey', 'shadowToggle',
]));

/**
 * Клавиши по умолчанию. Для действий копии сайта (все, кроме subtitleMode) это коды, по которым их ловит сама копия
 * (useHotkeys.ts; A — правка сборки): нажатая назначенная клавиша передаётся копии с этим кодом.
 * @type {Readonly<import('settings').GlobalFlibYoutubeHotkeys>}
 */
export const FLIB_YOUTUBE_DEFAULT_HOTKEYS = Object.freeze({
    subtitleMode: 'KeyE',
    panel: 'KeyZ',
    abLoop: 'KeyA',
    lineLoop: 'KeyB',
    mute: 'KeyM',
    shadowKey: 'KeyS',
    shadowToggle: 'KeyR',
});

/** Полный экран YouTube (правило F панели). */
const FULLSCREEN_CODE = 'KeyF';
/** G закреплена в панели: выбор участка протяжкой (useTrackSelection.ts). */
const PINNED_CODES = new Set(['KeyG']);
/** Клавиши YouTube, которые панель не забирает. */
const YOUTUBE_CODES = new Set(['KeyK', 'KeyJ', 'KeyL', 'KeyC', 'KeyT', 'KeyI', 'KeyN', 'KeyP']);
const LETTER_CODE = /^Key[A-Z]$/;

/**
 * @typedef {'notLetter'|'modifier'|'fullscreen'|'pinned'|'youtube'|'taken'} FlibYoutubeHotkeyRefusal
 */

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isLetterCode(value) {
    return typeof value === 'string' && LETTER_CODE.test(value);
}

/**
 * Буква клавиши для подписи: `KeyQ` -> `Q` (латиница: место на клавиатуре, не раскладка).
 * @param {string} code
 * @returns {string}
 */
export function hotkeyLabel(code) {
    return isLetterCode(code) ? code.slice(3) : code;
}

/**
 * Почему `code` нельзя назначить действию `action` при раскладке `map`; null — можно.
 * Занятой считается клавиша другого действия (своя клавиша действия — не помеха).
 * @param {import('settings').FlibYoutubeHotkeyAction} action
 * @param {unknown} code
 * @param {Readonly<Partial<Record<import('settings').FlibYoutubeHotkeyAction, unknown>>>} map
 * @returns {?FlibYoutubeHotkeyRefusal}
 */
export function hotkeyRefusal(action, code, map) {
    if (!isLetterCode(code)) { return 'notLetter'; }
    if (code === FULLSCREEN_CODE) { return 'fullscreen'; }
    if (PINNED_CODES.has(code)) { return 'pinned'; }
    if (YOUTUBE_CODES.has(code)) { return 'youtube'; }
    for (const other of FLIB_YOUTUBE_HOTKEY_ACTIONS) {
        if (other !== action && map[other] === code) { return 'taken'; }
    }
    return null;
}

/**
 * Действие, которому назначен `code` в `map`; null — никакому.
 * @param {Readonly<import('settings').GlobalFlibYoutubeHotkeys>} map
 * @param {string} code
 * @returns {?import('settings').FlibYoutubeHotkeyAction}
 */
export function hotkeyActionOf(map, code) {
    for (const action of FLIB_YOUTUBE_HOTKEY_ACTIONS) {
        if (map[action] === code) { return action; }
    }
    return null;
}

/**
 * Годная раскладка из того, что лежит в настройках. По действиям в порядке строк: негодное значение (не буква,
 * F, G, клавиша YouTube, отсутствует) или уже занятое более ранним действием заменяется клавишей по умолчанию.
 * Если и та занята (к примеру, {subtitleMode: KeyZ, panel: KeyZ}), повторов не избежать — тогда вся раскладка
 * по умолчанию.
 * @param {unknown} raw
 * @returns {import('settings').GlobalFlibYoutubeHotkeys}
 */
export function normalizeFlibYoutubeHotkeys(raw) {
    const source = /** @type {Record<string, unknown>} */ (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {});
    /** @type {Partial<import('settings').GlobalFlibYoutubeHotkeys>} */
    const result = {};
    /** @type {Set<string>} */
    const used = new Set();
    for (const action of FLIB_YOUTUBE_HOTKEY_ACTIONS) {
        const value = Object.prototype.hasOwnProperty.call(source, action) ? source[action] : void 0;
        let code = FLIB_YOUTUBE_DEFAULT_HOTKEYS[action];
        if (typeof value === 'string' && hotkeyRefusal(action, value, {}) === null && !used.has(value)) { code = value; }
        if (used.has(code)) { return {...FLIB_YOUTUBE_DEFAULT_HOTKEYS}; }
        used.add(code);
        result[action] = code;
    }
    return /** @type {import('settings').GlobalFlibYoutubeHotkeys} */ (result);
}

/**
 * @param {Readonly<import('settings').GlobalFlibYoutubeHotkeys>} a
 * @param {Readonly<import('settings').GlobalFlibYoutubeHotkeys>} b
 * @returns {boolean}
 */
export function sameFlibYoutubeHotkeys(a, b) {
    return FLIB_YOUTUBE_HOTKEY_ACTIONS.every((action) => a[action] === b[action]);
}
