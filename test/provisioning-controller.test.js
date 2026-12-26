/*
 * Copyright (C) 2025  Yomitan Authors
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

import {afterEach, describe, expect, test, vi} from 'vitest';
import {setupDomTest} from './fixtures/dom-test.js';
import {setUiLanguage} from '../ext/js/i18n/ui-language.js';
import {describeDictionaryNotice, describeProvisioningStatus, runDictionaryProvisioning, setupDictionaryProvisioningButton} from '../ext/js/pages/common/provisioning-controller.js';

describe('describeProvisioningStatus', () => {
    test('downloading shows «Загружаю словари Flib… (1 из 2)» with a percentage', () => {
        expect(describeProvisioningStatus({state: 'downloading', index: 1, count: 2, title: 'wty-en-en', loaded: 50, total: 200}))
            .toEqual({text: 'Загружаю словари Flib… (1 из 2)', progress: 25, retry: false, running: true, error: false});
    });
    test('importing hands the progress bar to the import flow', () => {
        const view = describeProvisioningStatus({state: 'importing', index: 2, count: 2, title: 'flibooster-en-ru', replace: false});
        expect(view.text.startsWith('Загружаю словари Flib… (2 из 2)')).toBe(true);
        expect(view.progress).toBe('external');
        expect(view.running).toBe(true);
    });
    test('importing a replacement says «обновляю»', () => {
        expect(describeProvisioningStatus({state: 'importing', index: 1, count: 2, title: 'wty-en-en', replace: true}).text).toBe('Загружаю словари Flib… (1 из 2): обновляю wty-en-en');
    });
    test('installed', () => {
        expect(describeProvisioningStatus({state: 'installed'})).toMatchObject({text: 'Словари установлены', running: false, retry: false, error: false});
    });
    test('unavailable is quiet and offers a retry', () => {
        expect(describeProvisioningStatus({state: 'unavailable'})).toEqual({text: 'Словари временно недоступны, попробуйте позже', progress: 'hidden', retry: true, running: false, error: false});
    });
    test('failed is an error with the reason and a retry', () => {
        const view = describeProvisioningStatus({state: 'failed', message: 'версии словарей не совпадают'});
        expect(view).toMatchObject({retry: true, running: false, error: true});
        expect(view.text).toContain('версии словарей не совпадают');
    });
    test('a zero-length total does not divide by zero', () => {
        expect(describeProvisioningStatus({state: 'downloading', index: 1, count: 1, title: 'x', loaded: 0, total: 0}).progress).toBe(0);
    });
});

test.each([false, true])('welcome uses the active profile after base installation, enabled=%s', async (enabled) => {
    const {teardown} = await setupDomTest('ext/welcome.html');
    const current = {flibTranslation: {trapsEnabled: enabled}};
    const optionsGet = vi.fn(async () => current);
    const controller = {
        application: {api: {optionsGet}},
        getOptions: async () => ({flibTranslation: {trapsEnabled: !enabled}}),
        preventPageExit: () => ({end: () => {}}),
    };
    const get = vi.fn(async () => ({flibDictionariesProvisioned: true, flibTrapsProvisioned: true}));
    vi.stubGlobal('chrome', {storage: {local: {get}}});
    try {
        await runDictionaryProvisioning(/** @type {*} */ (controller), /** @type {*} */ ({}));
        expect(optionsGet).toHaveBeenCalledWith({current: true});
        expect(get).toHaveBeenCalledTimes(enabled ? 2 : 1);
    } finally {
        vi.unstubAllGlobals();
        await teardown(global);
    }
});

describe('describeDictionaryNotice', () => {
    const base = {publishedAt: '2026-12-27T10:00:00Z', size: 190_400_000, whatsNew: {ru: 'Новые статьи.', en: 'New entries.'}};
    test('an update names the date, the size and what is new', () => {
        expect(describeDictionaryNotice({...base, state: 'update'})).toStrictEqual({
            text: 'Есть новая версия словаря от 27 декабря 2026 г. Скачать 191 МБ.',
            whatsNew: 'Что нового: Новые статьи.',
            dot: true,
            updateButton: true,
        });
    });
    test('current, absent and unavailable are quiet', () => {
        expect(describeDictionaryNotice({...base, state: 'current', size: 0})).toStrictEqual({text: 'У вас последняя версия.', whatsNew: '', dot: false, updateButton: false});
        expect(describeDictionaryNotice({...base, state: 'not-installed'})).toMatchObject({text: 'Не установлено. Скачать 191 МБ.', dot: false, updateButton: false});
        expect(describeDictionaryNotice(null)).toStrictEqual({text: 'Не удалось проверить, есть ли новая версия. Установленные словари работают.', whatsNew: '', dot: false, updateButton: false});
    });
    test('an unfinished installation invites to finish it', () => {
        expect(describeDictionaryNotice({...base, state: 'incomplete'})).toMatchObject({text: 'Установка не закончена. Нажмите кнопку, чтобы её завершить.', dot: false, updateButton: false});
    });
    test('no text about news, no line', () => {
        expect(describeDictionaryNotice({...base, state: 'update', whatsNew: null}).whatsNew).toBe('');
    });
});

describe('settings page looks for a new dictionary', () => {
    const REVISION = 'r2';
    const BASE = 'https://pub-5cf47e052a1b41d0ad8c4ddf5fc03c1e.r2.dev/dictionaries/';
    /**
     * @param {string[]} titles
     * @param {string} prefix
     * @param {string} revision
     * @returns {{[key: string]: unknown}}
     */
    const manifest = (titles, prefix, revision) => ({
        schema: 1,
        revision,
        published_at: '2026-12-27T10:00:00Z',
        whats_new: {ru: '<b>Новые</b> статьи', en: 'New entries'},
        dictionaries: titles.map((title) => ({title, file: `${title}.zip`, url: `${BASE}${prefix}${revision}/${title}.zip`, size: 5_000_000, sha256: 'a'.repeat(64)})),
    });
    const PAIR = ['wty-en-en', 'flibooster-en-ru'];
    const TRAPS = ['flibooster-traps-en', 'flibooster-traps-ru'];
    /** @type {?() => Promise<void>} */
    let cleanup = null;
    afterEach(async () => {
        vi.unstubAllGlobals();
        await cleanup?.();
        cleanup = null;
    });

    /**
     * @param {{installed: {title: string, revision: string, importSuccess?: boolean}[], fetch?: (url: string) => Promise<Response>, locked?: boolean}} options
     * @returns {Promise<{state: {installed: {title: string, revision: string, importSuccess?: boolean}[]}, lock: {held: boolean}, settle: () => Promise<void>, fetchMock: import('vitest').Mock<(url: string) => Promise<Response>>, text: (id: string) => string, emit: (name: string) => Promise<void>, dot: () => boolean}>}
     */
    async function open({installed, fetch = async (url) => new Response(JSON.stringify(url.includes('/traps/') ? manifest(TRAPS, 'traps/', 't1') : manifest(PAIR, '', REVISION))), locked = false}) {
        const {teardown} = await setupDomTest('ext/settings.html');
        cleanup = async () => { await teardown(global); };
        /** @type {Map<string, (() => void)[]>} */
        const listeners = new Map();
        const fetchMock = vi.fn(fetch);
        vi.stubGlobal('fetch', fetchMock);
        vi.stubGlobal('chrome', {storage: {local: {get: async () => ({}), set: async () => {}, remove: async () => {}}}});
        const lock = {held: false};
        vi.stubGlobal('navigator', {locks: {
            request: async (/** @type {*} */ _name, /** @type {*} */ _options, /** @type {(value: *) => Promise<*>} */ callback) => await callback(locked ? null : {}),
            query: async () => ({held: lock.held ? [{name: 'flib-dictionary-provisioning'}] : []}),
        }});
        const state = {installed};
        /**
         * @param {string} name
         * @param {() => void} listener
         */
        const on = (name, listener) => { listeners.set(name, [...(listeners.get(name) ?? []), listener]); };
        const controller = {
            application: {api: {getDictionaryInfo: async () => state.installed}, on},
            on,
            preventPageExit: () => ({end: () => {}}),
            trigger: () => {},
        };
        setupDictionaryProvisioningButton(/** @type {*} */ (controller), /** @type {*} */ ({}));
        const settle = async () => {
            await new Promise((resolve) => { setTimeout(resolve, 20); });
        };
        await settle();
        /**
         * @param {string} id
         * @returns {string}
         */
        const text = (id) => document.querySelector(id)?.textContent ?? '';
        return {
            state,
            lock,
            settle,
            fetchMock,
            text,
            /** @param {string} name */
            emit: async (name) => {
                for (const listener of listeners.get(name) ?? []) { listener(); }
                await settle();
            },
            dot: () => /** @type {HTMLElement} */ (document.querySelector('#flib-dictionaries-update-dot')).hidden === false,
        };
    }
    /**
     * @param {string[]} titles
     * @param {string} revision
     * @returns {{title: string, revision: string, importSuccess: boolean}[]}
     */
    const rows = (titles, revision) => titles.map((title) => ({title, revision, importSuccess: true}));

    test('an old pair: text, news as plain text, dot, «Обновить»; nothing is downloaded', async () => {
        const page = await open({installed: rows(PAIR, 'r1')});
        expect(page.text('#flib-dictionaries-status')).toContain('Есть новая версия словаря от 27 декабря 2026');
        expect(page.text('#flib-dictionaries-news')).toBe('Что нового: <b>Новые</b> статьи');
        expect(document.querySelector('#flib-dictionaries-news b')).toBeNull();
        expect(page.dot()).toBe(true);
        expect(page.text('#flib-dictionaries-button')).toBe('Обновить');
        expect(page.fetchMock.mock.calls.map(([url]) => url)).toStrictEqual([`${BASE}latest.json`]);
    });
    test('the current pair: no dot, the usual button', async () => {
        const page = await open({installed: rows(PAIR, REVISION)});
        expect(page.text('#flib-dictionaries-status')).toBe('У вас последняя версия.');
        expect(page.dot()).toBe(false);
        expect(page.text('#flib-dictionaries-button')).not.toBe('Обновить');
    });
    test('pitfalls are asked about only when installed, and an old one lights the same dot', async () => {
        const page = await open({installed: [...rows(PAIR, REVISION), ...rows(TRAPS, 't0')]});
        expect(page.fetchMock).toHaveBeenCalledTimes(2);
        expect(page.text('#flib-traps-status')).toContain('Есть новая версия');
        expect(page.dot()).toBe(true);
    });
    test('no network: a calm line, no dot', async () => {
        const page = await open({installed: rows(PAIR, 'r1'), fetch: async () => { throw new TypeError('offline'); }});
        expect(page.text('#flib-dictionaries-status')).toContain('Не удалось проверить');
        expect(document.querySelector('#flib-dictionaries-status')?.classList.contains('danger-text')).toBe(false);
        expect(page.dot()).toBe(false);
    });
    test('updated in another tab: the dot goes out', async () => {
        const page = await open({installed: rows(PAIR, 'r1')});
        page.state.installed = rows(PAIR, REVISION);
        await page.emit('databaseUpdated');
        expect(page.dot()).toBe(false);
        expect(page.text('#flib-dictionaries-news')).toBe('');
        expect(page.text('#flib-dictionaries-status')).toBe('У вас последняя версия.');
        expect(page.text('#flib-dictionaries-button')).not.toBe('Обновить');
    });
    test('the server moved on and another tab installed that: the old answer is not used', async () => {
        let published = REVISION;
        const page = await open({installed: rows(PAIR, REVISION), fetch: async () => new Response(JSON.stringify(manifest(PAIR, '', published)))});
        published = 'r3';
        page.state.installed = rows(PAIR, 'r3');
        await page.emit('databaseUpdated');
        expect(page.dot()).toBe(false);
        expect(page.text('#flib-dictionaries-status')).toBe('У вас последняя версия.');
    });
    test('updated here, then another dictionary changes: the dot does not come back', async () => {
        const page = await open({installed: rows(PAIR, 'r1')});
        page.state.installed = rows(PAIR, REVISION);
        /** @type {HTMLButtonElement} */ (document.querySelector('#flib-dictionaries-button')).click();
        await page.settle();
        expect(page.text('#flib-dictionaries-status')).toBe('Словари установлены, обновлений нет');
        expect(page.dot()).toBe(false);
        await page.emit('databaseUpdated');
        expect(page.dot()).toBe(false);
        expect(page.text('#flib-dictionaries-button')).not.toBe('Обновить');
    });
    test('another tab is installing: silence until it ends, then one check', async () => {
        const page = await open({installed: rows(PAIR, 'r1')});
        const before = page.text('#flib-dictionaries-status');
        page.lock.held = true;
        page.state.installed = [...rows(['wty-en-en'], REVISION), {title: 'flibooster-en-ru', revision: REVISION, importSuccess: false}];
        await page.emit('databaseUpdated');
        await page.emit('databaseUpdated');
        expect(page.text('#flib-dictionaries-status')).toBe(before);
        page.lock.held = false;
        page.state.installed = rows(PAIR, REVISION);
        await new Promise((resolve) => { setTimeout(resolve, 1100); });
        expect(page.text('#flib-dictionaries-status')).toBe('У вас последняя версия.');
        expect(page.fetchMock).toHaveBeenCalledTimes(2);
    });
    test('answers out of order: the latest question wins', async () => {
        /** @type {((value: Response) => void)[]} */
        const answers = [];
        const page = await open({installed: rows(PAIR, 'r1'), fetch: async () => await new Promise((resolve) => { answers.push(resolve); })});
        page.state.installed = rows(PAIR, REVISION);
        await page.emit('databaseUpdated');
        const body = JSON.stringify(manifest(PAIR, '', REVISION));
        answers[1](new Response(body));
        await page.settle();
        page.state.installed = rows(PAIR, 'r1');
        answers[0](new Response(body));
        await page.settle();
        expect(page.dot()).toBe(false);
    });
    test('the network drops after an answer: the known update stays', async () => {
        let online = true;
        const page = await open({installed: rows(PAIR, 'r1'),
            fetch: async () => {
                if (!online) { throw new TypeError('offline'); }
                return new Response(JSON.stringify(manifest(PAIR, '', REVISION)));
            }});
        online = false;
        await page.emit('databaseUpdated');
        expect(page.dot()).toBe(true);
        expect(page.text('#flib-dictionaries-status')).toContain('Есть новая версия');
    });
    test('the interface language changes: line, button and news follow', async () => {
        const page = await open({installed: rows(PAIR, 'r1')});
        try {
            setUiLanguage('en');
            await page.emit('uiLanguageChanged');
            expect(page.text('#flib-dictionaries-status')).toBe('A new dictionary version is available (December 27, 2026). Download 10 MB.');
            expect(page.text('#flib-dictionaries-news')).toBe('What is new: New entries');
            expect(page.text('#flib-dictionaries-button')).toBe('Update');
        } finally {
            setUiLanguage('ru');
        }
    });
    test('a failed update keeps its message, the dot and the button', async () => {
        const page = await open({installed: rows(PAIR, 'r1'), fetch: async (url) => (url.endsWith('latest.json') ? new Response(JSON.stringify(manifest(PAIR, '', REVISION))) : new Response(null, {status: 500}))});
        /** @type {HTMLButtonElement} */ (document.querySelector('#flib-dictionaries-button')).click();
        await page.settle();
        const message = page.text('#flib-dictionaries-status');
        expect(message).toContain('Не удалось установить словари Flib');
        await page.emit('databaseUpdated');
        expect(page.text('#flib-dictionaries-status')).toBe(message);
        expect(page.dot()).toBe(true);
        expect(page.text('#flib-dictionaries-button')).toBe('Обновить');
    });
    test('a check that answers during an update is dropped, the busy message stays', async () => {
        /** @type {((value: Response) => void)[]} */
        const answers = [];
        const page = await open({installed: rows(PAIR, 'r1'), locked: true, fetch: async () => await new Promise((resolve) => { answers.push(resolve); })});
        /** @type {HTMLButtonElement} */ (document.querySelector('#flib-dictionaries-button')).click();
        await page.settle();
        for (const answer of answers) { answer(new Response(JSON.stringify(manifest(PAIR, '', REVISION)))); }
        await page.settle();
        expect(answers).toHaveLength(2);
        expect(page.text('#flib-dictionaries-status')).toBe('Словари Flib уже устанавливаются в другой вкладке');
        expect(page.dot()).toBe(true);
    });
});
