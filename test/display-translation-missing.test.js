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

/* eslint-disable no-underscore-dangle */

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {deferPromise} from '../ext/js/core/utilities.js';
import {EventDispatcher} from '../ext/js/core/event-dispatcher.js';
import {DisplayTranslation} from '../ext/js/display/display-translation.js';
import {setupDomTest} from './fixtures/dom-test.js';

vi.stubGlobal('chrome', {storage: {local: {get: () => Promise.resolve({}), set: () => Promise.resolve()}, onChanged: {addListener: () => {}}}});

/**
 * @param {string[]} installed
 * @param {{mode?: string, contentType?: string, disabled?: string, incomplete?: string}} [options]
 * @returns {DisplayTranslation}
 */
function make(installed, {mode = 'group', contentType = 'terms', disabled = '', incomplete = ''} = {}) {
    const display = Object.assign(new EventDispatcher(), {
        contentType,
        getOptions: () => ({dictionaries: installed.map((name) => ({name, enabled: name !== disabled})), general: {resultOutputMode: mode}, flibTranslation: {translationDictionary: 'ru', hostDictionary: 'en'}}),
        invokeContentOrigin: async () => ({}),
        getOptionsContext: () => ({}),
        application: {api: {getDictionaryInfo: () => Promise.resolve(installed.map((title) => ({title, revision: 'r', importSuccess: incomplete !== title})))}},
    });
    return new DisplayTranslation(/** @type {*} */ (display));
}

describe('DisplayTranslation — нет русского словаря', () => {
    /** @type {{teardown: (g: unknown) => unknown}} */
    let env;
    beforeEach(async () => {
        env = await setupDomTest();
        const entries = document.createElement('div');
        entries.id = 'dictionary-entries';
        document.body.appendChild(entries);
    });
    afterEach(async () => { await env.teardown(global); });

    test('a separate matching traps pair supports the switch without the base pair', async () => {
        expect(await make(['flibooster-traps-en', 'flibooster-traps-ru'])._shouldShowButton()).toBe(true);
        expect(await make(['flibooster-traps-ru'])._shouldShowButton()).toBe(false);
    });

    test('a disabled trap half does not activate the switch', async () => {
        const names = ['flibooster-traps-en', 'flibooster-traps-ru'];
        for (const disabled of names) {
            expect(await make(names, {incomplete: disabled})._shouldShowButton()).toBe(false);
            expect(await make(names, {disabled})._shouldShowButton()).toBe(false);
        }
    });

    test('a late release from a missing pair cannot hide the current translation button', async () => {
        const names = /** @type {string[]} */ ([]);
        const translation = make(names);
        const released = deferPromise();
        const started = deferPromise();
        translation._open = true;
        translation._ensureButton('RU');
        Object.assign(translation._display, {
            invokeContentOrigin: async (/** @type {string} */ action) => {
                if (action === 'frontendReleasePopupSize') {
                    started.resolve(null);
                    await released.promise;
                }
                return {width: 1000, height: 400, valid: true};
            },
        });
        const pending = translation._onContentUpdateComplete();
        await started.promise;
        names.push('flibooster-traps-en', 'flibooster-traps-ru');
        await translation._onContentUpdateComplete();
        expect(translation._button?.hidden).toBe(false);
        const layout = translation._layout;
        released.resolve(null);
        await pending;
        expect(translation._button?.hidden).toBe(false);
        expect(translation._layout).toBe(layout);
    });

    test('a repaired pair requires a fresh lookup before cached definitions can be paired', async () => {
        const translation = make(['flibooster-traps-en', 'flibooster-traps-ru']);
        const application = Object.assign(new EventDispatcher(), translation._display.application);
        const searchLast = vi.fn();
        Object.assign(translation._display, {application, searchLast, history: {clear: vi.fn()}});
        translation.prepare();
        const element = document.createElement('div');
        const definitions = [{dictionary: 'flibooster-traps-en'}, {dictionary: 'flibooster-traps-ru'}];
        translation._entries.set(element, /** @type {*} */ ({definitions}));
        application.trigger('databaseUpdated', {type: 'dictionary', cause: 'import'});
        await Promise.resolve();
        expect(searchLast).toHaveBeenCalledWith(false);
        expect(translation._trapsStrict).toBe(false);
    });

    test('disabled usage notes are removed from cached English results', () => {
        const translation = make([]);
        const options = translation._display.getOptions();
        if (!options) { throw new Error('Missing options'); }
        options.flibTranslation.trapsEnabled = false;
        translation._display.getOptions = () => options;
        const element = document.createElement('div');
        const item = document.createElement('div');
        item.className = 'definition-item';
        item.dataset.dictionary = 'flibooster-traps-en';
        element.appendChild(item);
        translation._hideTranslationSourceDefinitions(element);
        expect(element.contains(item)).toBe(false);
    });

    test('removing the pair clears an already open translation before further toggles', async () => {
        const translation = make([]);
        const entry = document.createElement('div');
        const cell = document.createElement('div');
        cell.className = 'translation-cell';
        entry.appendChild(cell);
        translation._entries.set(entry, /** @type {*} */ ({definitions: []}));
        translation._open = true;
        translation._trapsStrict = true;
        translation._ensureButton('RU');
        await translation._onContentUpdateComplete();
        expect(entry.querySelector('.translation-cell')).toBeNull();
        expect(translation._trapsStrict).toBe(false);
    });

    test('английский есть, русского нет — «missing»; есть оба или нет английского — нет', async () => {
        expect(await make(['en'])._isTranslationMissing()).toBe(true);
        expect(await make(['en', 'ru'])._isTranslationMissing()).toBe(false);
        expect(await make([])._isTranslationMissing()).toBe(false);
        expect(await make(['en'], {mode: 'split'})._isTranslationMissing()).toBe(false);
        expect(await make(['en'], {contentType: 'kanji'})._isTranslationMissing()).toBe(false);
    });

    test('переключатель «Перевод ⚠» недоступен; щелчок раскрывает и скрывает подсказку; «Не сейчас» закрывает', () => {
        const translation = make(['en']);
        translation._setMissingState(true);
        const button = /** @type {HTMLButtonElement} */ (document.querySelector('.fc-switch-missing'));
        expect(button.hasAttribute('aria-disabled')).toBe(false);
        expect(button.getAttribute('aria-controls')).toBe('fc-noru');
        expect(button.getAttribute('aria-label')).toBe('Перевод: русский словарь не установлен');
        expect(button.textContent).toBe('Перевод');
        button.click();
        expect(document.querySelector('.fc-noru')).not.toBeNull();
        expect(button.getAttribute('aria-expanded')).toBe('true');
        const install = /** @type {HTMLAnchorElement} */ (document.querySelector('.fc-noru a'));
        expect(install.getAttribute('href')).toBe('/settings.html#flib-dictionaries-provisioning');
        /** @type {HTMLButtonElement} */ (document.querySelector('.fc-noru button')).click();
        expect(document.querySelector('.fc-noru')).toBeNull();
        button.click();
        button.click();
        expect(document.querySelector('.fc-noru')).toBeNull();
    });

    test('словарь поставили — переключатель и подсказка уходят, повторный показ не плодит кнопки', () => {
        const translation = make(['en']);
        translation._setMissingState(true);
        /** @type {HTMLButtonElement} */ (document.querySelector('.fc-switch-missing')).click();
        translation._setMissingState(false);
        expect(/** @type {HTMLElement} */ (document.querySelector('.fc-switch-missing')).hidden).toBe(true);
        expect(document.querySelector('.fc-noru')).toBeNull();
        translation._setMissingState(true);
        expect(document.querySelectorAll('.fc-switch-missing')).toHaveLength(1);
    });
});

/* eslint-enable no-underscore-dangle */
