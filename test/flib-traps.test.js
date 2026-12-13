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

import {expect, test, vi} from 'vitest';
import {Backend} from '../ext/js/background/backend.js';
import {createAnkiNoteData} from '../ext/js/data/anki-note-data-creator.js';

const en = 'flibooster-traps-en';
const ru = 'flibooster-traps-ru';

/* eslint-disable no-underscore-dangle */
test('only grouped lookup with an enabled English host includes trap translations', () => {
    for (const [mode, host, allowed, trapsEnabled = true] of /** @type {const} */ ([['merge', true, false, false], ['group', true, false, false], ['group', true, true], ['group', false, false], ['split', true, false], ['merge', true, false]])) {
        const options = /** @type {import('settings').ProfileOptions} */ (/** @type {unknown} */ ({
            general: {mainDictionary: trapsEnabled ? 'other' : en},
            flibTranslation: {trapsEnabled},
            scanning: {},
            translation: {textReplacements: {groups: []}},
            dictionaries: [{name: en, enabled: host}, {name: ru, enabled: true}, {name: 'other', enabled: true}],
        }));
        const result = Backend.prototype._getTranslatorFindTermsOptions(mode, {}, options);
        expect(result.enabledDictionaryMap.has(en)).toBe(host && trapsEnabled);
        expect(result.enabledDictionaryMap.has(ru)).toBe(allowed);
        expect(result.enabledDictionaryMap.has('other')).toBe(true);
    }
});

test('Anki receives the English note and unchanged regular definitions, without mutating popup data', () => {
    const entry = {
        type: 'term',
        headwords: [{term: 'actually', reading: '', sources: []}],
        definitions: [en, ru, 'other'].map((dictionary) => ({dictionary, sequences: [1], tags: [], entries: [dictionary]})),
    };
    const data = createAnkiNoteData('glossary', /** @type {*} */ ({
        dictionaryEntry: entry, context: {url: ''}, resultOutputMode: 'group', dictionaryStylesMap: new Map(),
    }));
    const term = /** @type {import('anki-templates').TermDictionaryEntry} */ (data.definition);
    expect(term.definitions?.map((d) => d.glossary)).toEqual([[en], ['other']]);
    expect(entry.definitions).toHaveLength(3);
});
/* eslint-enable no-underscore-dangle */

test('upgraded profiles request the missing source only when enabled and outside its backoff', async () => {
    const store = {flibDictionariesProvisioned: true};
    vi.stubGlobal('chrome', {storage: {local: {get: async () => store}}});
    try {
        // eslint-disable-next-line no-underscore-dangle
        const pending = Backend.prototype._isProvisioningPending.bind(Backend.prototype);
        expect(await pending(false)).toBe(false);
        expect(await pending(true)).toBe(true);
        Object.assign(store, {flibTrapsRetryAfter: Date.now() + 10000});
        expect(await pending(true)).toBe(false);
        Object.assign(store, {flibTrapsRetryAfter: 0, flibTrapsProvisioned: true});
        expect(await pending(true)).toBe(false);
    } finally {
        vi.unstubAllGlobals();
    }
});

/* eslint-disable no-underscore-dangle */
test('a stale DB read cannot drop a disabled trap title after a no-op replacement', async () => {
    const entry = {name: en, enabled: false};
    const profile = {id: 'p', options: {dictionaries: [entry]}};
    const getDictionaryInfo = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{title: en}]);
    const backend = /** @type {Backend} */ (/** @type {unknown} */ ({
        _dictionaryDatabase: {getDictionaryInfo},
        _settingsGeneration: 0,
        _getOptionsFull: () => ({profiles: [profile]}),
        _canSenderReadFlibSecrets: () => true,
        _saveOptions: vi.fn(),
    }));
    vi.stubGlobal('chrome', {storage: {local: {get: async () => ({})}}});
    try {
        const source = 'test';
        const ensure = Backend.prototype._onApiEnsureDictionarySettings.call(backend, {newDictionariesEnabled: true, source}, {});
        const request = {title: en, styles: '', preferred: {p: {entry: /** @type {*} */ (entry), index: 0}}, enabledProfileIds: ['p'], setMainDictionaryIfEmpty: false};
        expect(await Backend.prototype._onApiReconcileDictionarySettings.call(backend, {request, source}, {})).toBe(false);
        expect(await ensure).toBe(false);
        expect(getDictionaryInfo).toHaveBeenCalledTimes(2);
        expect(profile.options.dictionaries).toEqual([entry]);
    } finally {
        vi.unstubAllGlobals();
    }
});
/* eslint-enable no-underscore-dangle */
