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

import {ExtensionError} from '../../core/extension-error.js';
import {toError} from '../../core/to-error.js';
import {
    FLIB_YOUTUBE_DEFAULT_HOTKEYS,
    FLIB_YOUTUBE_HOTKEY_ACTIONS,
    hotkeyLabel,
    hotkeyRefusal,
    normalizeFlibYoutubeHotkeys,
} from '../../data/flib-youtube-hotkeys.js';
import {translate} from '../../i18n/ui-language.js';

const SETTING_PATH = 'global.flibYoutube.hotkeys';
/** Клавиши-модификаторы сами по себе: ждём букву дальше. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'Hyper', 'Super', 'CapsLock', 'Fn']);

/** @type {Record<FlibYoutubeHotkeyRefusal, string>} */
const REFUSAL_MESSAGE = {
    notLetter: 'settings.flibYoutubeHotkeyRefusedNotLetter',
    modifier: 'settings.flibYoutubeHotkeyRefusedModifier',
    fullscreen: 'settings.flibYoutubeHotkeyRefusedFullscreen',
    pinned: 'settings.flibYoutubeHotkeyRefusedPinned',
    youtube: 'settings.flibYoutubeHotkeyRefusedYoutube',
    taken: 'settings.flibYoutubeHotkeyRefusedTaken',
};

/** Short names of the rows for «{key} уже занята: {action}». */
/** @type {Record<import('settings').FlibYoutubeHotkeyAction, string>} */
const SHORT_NAME = {
    subtitleMode: 'settings.flibYoutubeHotkeyShortSubtitleMode',
    panel: 'settings.flibYoutubeHotkeyShortPanel',
    abLoop: 'settings.flibYoutubeHotkeyShortAbLoop',
    lineLoop: 'settings.flibYoutubeHotkeyShortLineLoop',
    mute: 'settings.flibYoutubeHotkeyShortMute',
    shadowKey: 'settings.flibYoutubeHotkeyShortShadowKey',
    shadowToggle: 'settings.flibYoutubeHotkeyShortShadowToggle',
};

/**
 * @typedef {'notLetter'|'modifier'|'fullscreen'|'pinned'|'youtube'|'taken'} FlibYoutubeHotkeyRefusal
 */

/**
 * @typedef {object} Row
 * @property {import('settings').FlibYoutubeHotkeyAction} action
 * @property {HTMLButtonElement} key Кнопка с буквой: нажатие ждёт новую клавишу.
 * @property {HTMLButtonElement} reset «По умолчанию».
 * @property {HTMLElement} note Пояснение отказа или ошибки записи.
 */

/**
 * @typedef {{kind: 'refusal', reason: FlibYoutubeHotkeyRefusal, code: string} | {kind: 'error', reason: string}} Note
 */

/**
 * Раздел «Горячие клавиши панели YouTube» (спека 2026-11-28, раздел «Горячие клавиши панели: E и раздел
 * переназначения», пункты 3–5): семь строк действие → буква.
 *
 * Состояние (D2): `_map` — раскладка: читается из настроек при подготовке и при optionsChanged (если своих записей
 * в пути нет), своё изменение входит в неё сразу, до записи (следующее переназначение проверяется уже по нему; при
 * неудаче записи строка возвращается к прежней клавише и раскладка перечитывается); `_writes` / `_pendingWrites` —
 * записи идут строго по очереди, каждая со всей раскладкой на момент своей очереди; `_capturing` — строка, ждущая клавишу (одна за раз); `_notes` — пояснение
 * у строки (отказ или ошибка записи), чтобы перевести его при смене языка. Источник истины — настройки:
 * пишется вся раскладка разом через SettingsController (global.flibYoutube.hotkeys), фон проверяет её ещё раз и
 * отдаёт вкладкам YouTube.
 *
 * Нажатие на букву строки → «Нажмите клавишу…» → следующая клавиша: Esc отменяет; Tab и уход фокуса тоже
 * (клавиатура не запирается); модификатор сам по себе — ждём дальше; буква с модификатором, не буква, F, G, клавиши
 * YouTube и клавиша другой строки — отказ с пояснением у строки; иначе назначается.
 */
export class FlibYoutubeHotkeysController {
    /**
     * @param {import('./settings-controller.js').SettingsController} settingsController
     */
    constructor(settingsController) {
        /** @type {import('./settings-controller.js').SettingsController} */
        this._settingsController = settingsController;
        /** @type {import('settings').GlobalFlibYoutubeHotkeys} */
        this._map = {...FLIB_YOUTUBE_DEFAULT_HOTKEYS};
        /** @type {?import('settings').FlibYoutubeHotkeyAction} */
        this._capturing = null;
        /** @type {Map<import('settings').FlibYoutubeHotkeyAction, Note>} */
        this._notes = new Map();
        /** @type {Row[]} */
        this._rows = [];
        /** @type {Promise<void>} The writes of the map, one after another. */
        this._writes = Promise.resolve();
        /** @type {number} Writes not finished yet: a read of the settings meanwhile is older than the map in memory. */
        this._pendingWrites = 0;
        /** @type {?string} The code whose keyup still belongs to the capture (Space would click the focused button). */
        this._swallowKeyUp = null;
        /** @type {(e: KeyboardEvent) => void} */
        this._onKeyDownBind = this._onKeyDown.bind(this);
        /** @type {(e: KeyboardEvent) => void} */
        this._onKeyUpBind = this._onKeyUp.bind(this);
    }

    /** */
    async prepare() {
        const section = document.querySelector('#flib-youtube-hotkeys');
        if (section === null) { return; }
        for (const action of FLIB_YOUTUBE_HOTKEY_ACTIONS) {
            const node = section.querySelector(`[data-flib-yt-hotkey="${action}"]`);
            if (node === null) { throw new Error(`flib-youtube hotkeys: no row for ${action}`); }
            const row = {
                action,
                key: /** @type {HTMLButtonElement} */ (node.querySelector('.flib-yt-hotkey-key')),
                reset: /** @type {HTMLButtonElement} */ (node.querySelector('.flib-yt-hotkey-default')),
                note: /** @type {HTMLElement} */ (node.querySelector('.flib-yt-hotkey-note')),
            };
            row.key.addEventListener('click', () => { this._onKeyClick(action); }, false);
            row.key.addEventListener('blur', () => { this._onKeyBlur(action); }, false);
            row.reset.addEventListener('click', () => { void this._onResetClick(action); }, false);
            this._rows.push(row);
        }
        // Capture on window: the key is the row's alone (no page shortcut, no button activation by Space/Enter).
        window.addEventListener('keydown', this._onKeyDownBind, true);
        window.addEventListener('keyup', this._onKeyUpBind, true);
        this._settingsController.on('optionsChanged', () => { void this._load(); });
        this._settingsController.on('uiLanguageChanged', () => { this._render(); });
        await this._load();
    }

    // Private

    /** Reads the map from the settings (checked: a bad or repeated value shows as the action's default). */
    async _load() {
        try {
            const [response] = await this._settingsController.getGlobalSettings([{path: SETTING_PATH}]);
            // A write of this page still on its way is newer than what was read.
            if (typeof response?.error === 'undefined' && this._pendingWrites === 0) { this._map = normalizeFlibYoutubeHotkeys(response?.result); }
        } catch (_) {
            // The defaults stay shown; a later options change reads again.
        }
        this._render();
    }

    /**
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     */
    _onKeyClick(action) {
        if (this._capturing === action) {
            this._stopCapture();
            return;
        }
        this._notes.delete(action);
        this._capturing = action;
        this._render();
    }

    /**
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     */
    _onKeyBlur(action) {
        if (this._capturing === action) { this._stopCapture(); }
    }

    /** */
    _stopCapture() {
        this._capturing = null;
        this._render();
    }

    /**
     * @param {KeyboardEvent} e
     */
    _onKeyDown(e) {
        const action = this._capturing;
        if (action === null) { return; }
        if (e.key === 'Tab') {
            this._stopCapture(); // focus moves on as usual
            return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        this._swallowKeyUp = e.code;
        if (e.key === 'Escape') {
            this._stopCapture();
            return;
        }
        if (MODIFIER_KEYS.has(e.key) || e.repeat) { return; }
        this._capturing = null;
        if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) {
            this._refuse(action, 'modifier', e.code);
            return;
        }
        void this._assign(action, e.code);
    }

    /**
     * @param {KeyboardEvent} e
     */
    _onKeyUp(e) {
        if (this._swallowKeyUp === null || e.code !== this._swallowKeyUp) { return; }
        this._swallowKeyUp = null;
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    /**
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     */
    async _onResetClick(action) {
        if (this._capturing !== null) { this._capturing = null; }
        await this._assign(action, FLIB_YOUTUBE_DEFAULT_HOTKEYS[action]);
    }

    /**
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     * @param {string} code
     */
    async _assign(action, code) {
        const reason = hotkeyRefusal(action, code, this._map);
        if (reason !== null) {
            this._refuse(action, reason, code);
            return;
        }
        this._notes.delete(action);
        if (this._map[action] === code) {
            this._render();
            return;
        }
        // The map in memory takes the change at once: the next rebind is checked against it, even while this write is
        // still on its way. Writes go one after another, each with the whole map as it is when its turn comes.
        const previous = this._map[action];
        this._map = {...this._map, [action]: code};
        this._render();
        ++this._pendingWrites;
        const run = this._writes.then(async () => { await this._write(action, code, previous); });
        this._writes = run;
        await run;
    }

    /**
     * Never throws.
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     * @param {string} code What this write was for.
     * @param {string} previous The row's key before it.
     */
    async _write(action, code, previous) {
        let failed = false;
        try {
            const [response] = await this._settingsController.setGlobalSetting(SETTING_PATH, {...this._map});
            if (typeof response?.error !== 'undefined') { throw ExtensionError.deserialize(response.error); }
        } catch (e) {
            failed = true;
            this._notes.set(action, {kind: 'error', reason: toError(e).message});
            // Back to the old key, unless the row changed again or another row took the old key meanwhile.
            const heldByOther = FLIB_YOUTUBE_HOTKEY_ACTIONS.some((other) => other !== action && this._map[other] === previous);
            if (this._map[action] === code && !heldByOther) { this._map = {...this._map, [action]: previous}; }
        } finally {
            --this._pendingWrites;
        }
        // After a failure with nothing else on its way, show what the settings really hold.
        if (failed && this._pendingWrites === 0) {
            await this._load();
        } else {
            this._render();
        }
    }

    /**
     * @param {import('settings').FlibYoutubeHotkeyAction} action
     * @param {FlibYoutubeHotkeyRefusal} reason
     * @param {string} code
     */
    _refuse(action, reason, code) {
        this._notes.set(action, {kind: 'refusal', reason, code});
        this._render();
    }

    /**
     * @param {Note} note
     * @returns {string}
     */
    _noteText(note) {
        if (note.kind === 'error') { return translate('settings.flibYoutubeHotkeySaveFailed', {reason: note.reason}); }
        const holder = FLIB_YOUTUBE_HOTKEY_ACTIONS.find((other) => this._map[other] === note.code);
        return translate(REFUSAL_MESSAGE[note.reason], {
            key: hotkeyLabel(note.code),
            action: typeof holder === 'undefined' ? '' : translate(SHORT_NAME[holder]),
        });
    }

    /** */
    _render() {
        for (const {action, key, reset, note} of this._rows) {
            const capturing = this._capturing === action;
            key.textContent = capturing ? translate('settings.flibYoutubeHotkeyPress') : hotkeyLabel(this._map[action]);
            key.setAttribute('aria-pressed', capturing ? 'true' : 'false');
            reset.disabled = this._map[action] === FLIB_YOUTUBE_DEFAULT_HOTKEYS[action];
            const current = this._notes.get(action);
            note.hidden = typeof current === 'undefined';
            note.textContent = typeof current === 'undefined' ? '' : this._noteText(current);
            note.classList.toggle('refused', typeof current !== 'undefined');
        }
    }
}
