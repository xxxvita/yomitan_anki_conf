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

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {afterAll, afterEach, describe, expect, test} from 'vitest';
import {EventDispatcher} from '../ext/js/core/event-dispatcher.js';
import {setUiLanguage} from '../ext/js/i18n/ui-language.js';
import {FlibYoutubeHotkeysController} from '../ext/js/pages/settings/flib-youtube-hotkeys-controller.js';
import {setupDomTest} from './fixtures/dom-test.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const {document: page} = new JSDOM(fs.readFileSync(path.join(ROOT, 'ext/settings.html'), 'utf8')).window;
const SECTION = /** @type {HTMLElement} */ (page.querySelector('#flib-youtube-hotkeys'));

const env = await setupDomTest();
const {window, teardown} = env;
afterAll(() => teardown(global));

const DEFAULTS = {subtitleMode: 'KeyE', panel: 'KeyZ', abLoop: 'KeyA', lineLoop: 'KeyB', mute: 'KeyM', shadowKey: 'KeyS', shadowToggle: 'KeyR'};
const ACTIONS = Object.keys(DEFAULTS);

const flush = async () => {
    for (let i = 0; i < 10; ++i) { await Promise.resolve(); }
};

/** @type {Array<[string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]>} Window listeners a controller added. */
const windowListeners = [];

afterEach(() => {
    setUiLanguage('ru');
    // Each controller listens on window; a stale one would capture the next test's keys.
    for (const [type, listener, options] of windowListeners.splice(0)) { window.removeEventListener(type, listener, options); }
});

/**
 * The section of the real settings.html, with a fake SettingsController that keeps global.flibYoutube.hotkeys.
 * @param {{stored?: unknown, failWrite?: boolean | ((index: number) => boolean), holdWrites?: boolean}} [init]
 * @returns {Promise<Harness>}
 */
async function setup({stored = DEFAULTS, failWrite = false, holdWrites = false} = {}) {
    window.document.body.replaceChildren(window.document.importNode(SECTION, true));
    const store = {hotkeys: /** @type {unknown} */ (structuredClone(stored))};
    /** @type {Array<{path: string, value: unknown}>} */
    const writes = [];
    /** @type {Array<() => void>} Held writes, in order (holdWrites). */
    const held = [];
    const events = /** @type {EventDispatcher<import('settings-controller').Events>} */ (new EventDispatcher());
    const settingsController = /** @type {import('../ext/js/pages/settings/settings-controller.js').SettingsController} */ (/** @type {unknown} */ (Object.assign(events, {
        getGlobalSettings: async (/** @type {Array<{path: string}>} */ targets) => targets.map(() => ({result: structuredClone(store.hotkeys)})),
        setGlobalSetting: async (/** @type {string} */ settingPath, /** @type {unknown} */ value) => {
            const index = writes.length;
            writes.push({path: settingPath, value: structuredClone(value)});
            if (holdWrites) {
                await new Promise((resolve) => {
                    held.push(() => { resolve(void 0); });
                });
            }
            if (typeof failWrite === 'function' ? failWrite(index) : failWrite) { return [{error: {name: 'Error', message: 'storage full'}}]; }
            store.hotkeys = structuredClone(value);
            return [{result: value}];
        },
    })));
    const controller = new FlibYoutubeHotkeysController(settingsController);
    const add = window.addEventListener;
    window.addEventListener = (/** @type {string} */ type, /** @type {EventListenerOrEventListenerObject} */ listener, /** @type {boolean | AddEventListenerOptions | undefined} */ options) => {
        windowListeners.push([type, listener, options]);
        add.call(window, type, listener, options);
    };
    try {
        await controller.prepare();
    } finally {
        window.addEventListener = add;
    }
    const row = (/** @type {string} */ action) => /** @type {HTMLElement} */ (window.document.querySelector(`[data-flib-yt-hotkey="${action}"]`));
    const keyButton = (/** @type {string} */ action) => /** @type {HTMLButtonElement} */ (row(action).querySelector('.flib-yt-hotkey-key'));
    const resetButton = (/** @type {string} */ action) => /** @type {HTMLButtonElement} */ (row(action).querySelector('.flib-yt-hotkey-default'));
    const note = (/** @type {string} */ action) => /** @type {HTMLElement} */ (row(action).querySelector('.flib-yt-hotkey-note'));
    const keys = () => ACTIONS.map((a) => keyButton(a).textContent);
    /**
     * A key pressed while the focus is on the row's button.
     * @param {string} action
     * @param {KeyboardEventInit} init
     * @returns {{down: KeyboardEvent, up: KeyboardEvent}}
     */
    const press = (action, init) => {
        const down = new window.KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init});
        const up = new window.KeyboardEvent('keyup', {bubbles: true, cancelable: true, ...init});
        keyButton(action).dispatchEvent(down);
        keyButton(action).dispatchEvent(up);
        return {down, up};
    };
    /**
     * @param {string} action
     * @param {KeyboardEventInit} init
     * @returns {Promise<{down: KeyboardEvent, up: KeyboardEvent}>}
     */
    const rebind = async (action, init) => {
        keyButton(action).focus();
        keyButton(action).click();
        const events2 = press(action, init);
        await flush();
        return events2;
    };
    /** Lets the held writes finish, one by one, as they come. */
    const releaseWrites = async () => {
        for (let i = 0; i < 20; ++i) {
            await flush();
            const next = held.shift();
            if (typeof next === 'undefined') { continue; }
            next();
        }
        await flush();
    };
    return {store, writes, events, row, keyButton, resetButton, note, keys, press, rebind, releaseWrites};
}

/**
 * @typedef {object} Harness
 * @property {{hotkeys: unknown}} store
 * @property {Array<{path: string, value: unknown}>} writes
 * @property {EventDispatcher<import('settings-controller').Events>} events
 * @property {(action: string) => HTMLElement} row
 * @property {(action: string) => HTMLButtonElement} keyButton
 * @property {(action: string) => HTMLButtonElement} resetButton
 * @property {(action: string) => HTMLElement} note
 * @property {() => Array<?string>} keys
 * @property {(action: string, init: KeyboardEventInit) => {down: KeyboardEvent, up: KeyboardEvent}} press
 * @property {(action: string, init: KeyboardEventInit) => Promise<{down: KeyboardEvent, up: KeyboardEvent}>} rebind
 * @property {() => Promise<void>} releaseWrites
 */

describe('FlibYoutubeHotkeysController', () => {
    test('the seven rows of the spec, in order, each with its stored key as a Latin letter', async () => {
        const h = await setup({stored: {...DEFAULTS, lineLoop: 'KeyQ'}});
        expect([...window.document.querySelectorAll('[data-flib-yt-hotkey]')].map((n) => /** @type {HTMLElement} */ (n).dataset.flibYtHotkey)).toStrictEqual(ACTIONS);
        expect(h.keys()).toStrictEqual(['E', 'Z', 'A', 'Q', 'M', 'S', 'R']);
        // «По умолчанию» is there to press only where the key differs from it.
        expect(ACTIONS.filter((a) => !h.resetButton(a).disabled)).toStrictEqual(['lineLoop']);
    });

    test('a bad stored map shows checked (bad and repeated values as the defaults)', async () => {
        const h = await setup({stored: {...DEFAULTS, mute: 'KeyK', shadowToggle: 'KeyE', panel: 7}});
        expect(h.keys()).toStrictEqual(['E', 'Z', 'A', 'B', 'M', 'S', 'R']);
    });

    test('click → «Нажмите клавишу…» → the next letter is the row\'s: the whole map is written through the settings', async () => {
        const h = await setup();
        h.keyButton('lineLoop').focus();
        h.keyButton('lineLoop').click();
        expect(h.keyButton('lineLoop').textContent).toBe('Нажмите клавишу…');
        expect(h.keyButton('lineLoop').getAttribute('aria-pressed')).toBe('true');
        const {down, up} = h.press('lineLoop', {key: 'q', code: 'KeyQ'});
        await flush();
        expect(down.defaultPrevented).toBe(true);
        // The keyup is swallowed too: Space or Enter would otherwise click the focused button again.
        expect(up.defaultPrevented).toBe(true);
        expect(h.writes).toStrictEqual([{path: 'global.flibYoutube.hotkeys', value: {...DEFAULTS, lineLoop: 'KeyQ'}}]);
        expect(h.keyButton('lineLoop').textContent).toBe('Q');
        expect(h.keyButton('lineLoop').getAttribute('aria-pressed')).toBe('false');
        expect(h.note('lineLoop').hidden).toBe(true);
        expect(h.resetButton('lineLoop').disabled).toBe(false);
    });

    test('the key by its place, any layout: «у» on KeyE is E', async () => {
        const h = await setup({stored: {...DEFAULTS, subtitleMode: 'KeyX'}});
        await h.rebind('subtitleMode', {key: 'у', code: 'KeyE'});
        expect(h.store.hotkeys).toStrictEqual(DEFAULTS);
        expect(h.keyButton('subtitleMode').textContent).toBe('E');
    });

    test('Esc cancels (nothing written); Tab and leaving the button cancel too; a lone modifier waits for the letter', async () => {
        const h = await setup();
        await h.rebind('mute', {key: 'Escape', code: 'Escape'});
        expect(h.writes).toStrictEqual([]);
        expect(h.keyButton('mute').textContent).toBe('M');
        expect(h.note('mute').hidden).toBe(true);

        h.keyButton('mute').click();
        const tab = h.press('mute', {key: 'Tab', code: 'Tab'});
        expect(tab.down.defaultPrevented).toBe(false); // the focus moves on
        expect(h.keyButton('mute').textContent).toBe('M');

        h.keyButton('mute').focus();
        h.keyButton('mute').click();
        h.keyButton('mute').blur();
        expect(h.keyButton('mute').textContent).toBe('M');

        h.keyButton('mute').focus();
        h.keyButton('mute').click();
        h.press('mute', {key: 'Shift', code: 'ShiftLeft', shiftKey: true});
        expect(h.keyButton('mute').textContent).toBe('Нажмите клавишу…');
        h.press('mute', {key: 'x', code: 'KeyX'});
        await flush();
        expect(h.keyButton('mute').textContent).toBe('X');
    });

    test.each([
        [{key: 'f', code: 'KeyF'}, 'F занята YouTube: полный экран'],
        [{key: 'g', code: 'KeyG'}, 'G — выбор участка в панели, её не переназначить'],
        [{key: 'k', code: 'KeyK'}, 'K занята YouTube'],
        [{key: 'p', code: 'KeyP'}, 'P занята YouTube'],
        [{key: '1', code: 'Digit1'}, 'Нужна латинская буква A–Z'],
        [{key: ' ', code: 'Space'}, 'Нужна латинская буква A–Z'],
        [{key: 'Q', code: 'KeyQ', shiftKey: true}, 'Без Ctrl, Alt, Shift и ⌘ — только буква'],
        [{key: 'q', code: 'KeyQ', ctrlKey: true}, 'Без Ctrl, Alt, Shift и ⌘ — только буква'],
        [{key: 'q', code: 'KeyQ', altKey: true}, 'Без Ctrl, Alt, Shift и ⌘ — только буква'],
        [{key: 'q', code: 'KeyQ', metaKey: true}, 'Без Ctrl, Alt, Shift и ⌘ — только буква'],
        [{key: 'z', code: 'KeyZ'}, 'Z уже занята: панель'],
    ])('refused with a reason under the row: %o', async (init, message) => {
        const h = await setup();
        await h.rebind('lineLoop', init);
        expect(h.writes).toStrictEqual([]);
        expect(h.keyButton('lineLoop').textContent).toBe('B');
        expect(h.note('lineLoop').hidden).toBe(false);
        expect(h.note('lineLoop').textContent).toBe(message);
        expect(h.note('lineLoop').classList.contains('refused')).toBe(true);
        // The next attempt starts clean.
        h.keyButton('lineLoop').click();
        expect(h.note('lineLoop').hidden).toBe(true);
    });

    test('M stays allowed; the row\'s own key again writes nothing', async () => {
        const h = await setup({stored: {...DEFAULTS, mute: 'KeyX'}});
        await h.rebind('mute', {key: 'm', code: 'KeyM'});
        expect(h.store.hotkeys).toStrictEqual(DEFAULTS);
        await h.rebind('mute', {key: 'm', code: 'KeyM'});
        expect(h.writes).toHaveLength(1);
    });

    test('«По умолчанию» puts the default back; refused when another row holds it now', async () => {
        const h = await setup({stored: {...DEFAULTS, panel: 'KeyQ', subtitleMode: 'KeyZ'}});
        h.resetButton('panel').click();
        await flush();
        expect(h.writes).toStrictEqual([]);
        expect(h.note('panel').textContent).toBe('Z уже занята: режим субтитров');
        h.resetButton('subtitleMode').click();
        await flush();
        expect(h.store.hotkeys).toStrictEqual({...DEFAULTS, panel: 'KeyQ'});
        h.resetButton('panel').click();
        await flush();
        expect(h.store.hotkeys).toStrictEqual(DEFAULTS);
        expect(h.note('panel').hidden).toBe(true);
        expect(ACTIONS.every((a) => h.resetButton(a).disabled)).toBe(true);
    });

    test('one row waits at a time: clicking another row moves the wait; clicking the same row again stops it', async () => {
        const h = await setup();
        h.keyButton('abLoop').click();
        h.keyButton('mute').click();
        expect(h.keyButton('abLoop').textContent).toBe('A');
        expect(h.keyButton('mute').textContent).toBe('Нажмите клавишу…');
        h.keyButton('mute').click();
        expect(h.keyButton('mute').textContent).toBe('M');
        // No row waits: keys are the page's as usual.
        const {down} = h.press('mute', {key: 'q', code: 'KeyQ'});
        expect(down.defaultPrevented).toBe(false);
        await flush();
        expect(h.writes).toStrictEqual([]);
    });

    test('two quick rebinds while the first write is on its way: the second is checked against the first, both are kept', async () => {
        const h = await setup({holdWrites: true});
        await h.rebind('lineLoop', {key: 'q', code: 'KeyQ'});
        expect(h.keyButton('lineLoop').textContent).toBe('Q');
        // Q is the line loop's already, though not written yet.
        await h.rebind('abLoop', {key: 'q', code: 'KeyQ'});
        expect(h.note('abLoop').textContent).toBe('Q уже занята: повтор строки');
        await h.rebind('abLoop', {key: 'w', code: 'KeyW'});
        await h.releaseWrites();
        expect(h.writes.map((w) => w.value)).toStrictEqual([
            {...DEFAULTS, lineLoop: 'KeyQ'},
            {...DEFAULTS, lineLoop: 'KeyQ', abLoop: 'KeyW'},
        ]);
        expect(h.store.hotkeys).toStrictEqual({...DEFAULTS, lineLoop: 'KeyQ', abLoop: 'KeyW'});
        expect(h.keys()).toStrictEqual(['E', 'Z', 'W', 'Q', 'M', 'S', 'R']);
    });

    test('an options change read while a write is on its way does not undo the change in memory', async () => {
        const h = await setup({holdWrites: true});
        await h.rebind('lineLoop', {key: 'q', code: 'KeyQ'});
        h.events.trigger('optionsChanged', /** @type {import('settings-controller').EventArgument<'optionsChanged'>} */ (/** @type {unknown} */ ({})));
        await flush();
        expect(h.keyButton('lineLoop').textContent).toBe('Q');
        await h.releaseWrites();
        expect(h.store.hotkeys).toStrictEqual({...DEFAULTS, lineLoop: 'KeyQ'});
    });

    test('the first of two quick writes fails: its row goes back, the second is kept', async () => {
        const h = await setup({holdWrites: true, failWrite: (index) => index === 0});
        await h.rebind('lineLoop', {key: 'q', code: 'KeyQ'});
        await h.rebind('abLoop', {key: 'w', code: 'KeyW'});
        await h.releaseWrites();
        expect(h.note('lineLoop').textContent).toBe('Не сохранилось: storage full');
        // The second write went with the whole map of its turn: the line loop already back on B.
        expect(h.writes[1].value).toStrictEqual({...DEFAULTS, abLoop: 'KeyW'});
        expect(h.store.hotkeys).toStrictEqual({...DEFAULTS, abLoop: 'KeyW'});
        expect(h.keys()).toStrictEqual(['E', 'Z', 'W', 'B', 'M', 'S', 'R']);
    });

    test('a failed write says so under the row and keeps the old key', async () => {
        const h = await setup({failWrite: true});
        await h.rebind('lineLoop', {key: 'q', code: 'KeyQ'});
        expect(h.keyButton('lineLoop').textContent).toBe('B');
        expect(h.note('lineLoop').textContent).toBe('Не сохранилось: storage full');
    });

    test('a change from elsewhere (another settings tab, a backup) is shown; the language switch translates the note', async () => {
        const h = await setup();
        await h.rebind('lineLoop', {key: 'k', code: 'KeyK'});
        h.store.hotkeys = {...DEFAULTS, shadowToggle: 'KeyW'};
        h.events.trigger('optionsChanged', /** @type {import('settings-controller').EventArgument<'optionsChanged'>} */ (/** @type {unknown} */ ({})));
        await flush();
        expect(h.keyButton('shadowToggle').textContent).toBe('W');
        setUiLanguage('en');
        h.events.trigger('uiLanguageChanged', {});
        expect(h.note('lineLoop').textContent).toBe('K is taken by YouTube');
    });
});
