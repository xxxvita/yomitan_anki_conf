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

import {describe, expect, test} from 'vitest';
import {
    FLIB_YOUTUBE_DEFAULT_HOTKEYS,
    FLIB_YOUTUBE_HOTKEY_ACTIONS,
    hotkeyActionOf,
    hotkeyLabel,
    hotkeyRefusal,
    normalizeFlibYoutubeHotkeys,
    sameFlibYoutubeHotkeys,
} from '../ext/js/data/flib-youtube-hotkeys.js';

const DEFAULTS = {subtitleMode: 'KeyE', panel: 'KeyZ', abLoop: 'KeyA', lineLoop: 'KeyB', mute: 'KeyM', shadowKey: 'KeyS', shadowToggle: 'KeyR'};

describe('panel hotkeys: defaults', () => {
    test('seven actions in the order of the settings rows, the defaults of the spec', () => {
        expect(FLIB_YOUTUBE_HOTKEY_ACTIONS).toStrictEqual(['subtitleMode', 'panel', 'abLoop', 'lineLoop', 'mute', 'shadowKey', 'shadowToggle']);
        expect({...FLIB_YOUTUBE_DEFAULT_HOTKEYS}).toStrictEqual(DEFAULTS);
        expect(Object.isFrozen(FLIB_YOUTUBE_DEFAULT_HOTKEYS)).toBe(true);
    });

    test('the label is the Latin letter of the code', () => {
        expect(hotkeyLabel('KeyQ')).toBe('Q');
        expect(hotkeyLabel('KeyE')).toBe('E');
        expect(hotkeyLabel('Digit1')).toBe('Digit1');
    });
});

describe('hotkeyRefusal', () => {
    test.each(/** @type {Array<[unknown, ?string]>} */ ([
        ['KeyQ', null],
        ['KeyM', null], // M stays allowed (the mute row's own default)
        ['KeyF', 'fullscreen'],
        ['KeyG', 'pinned'],
        ...['K', 'J', 'L', 'C', 'T', 'I', 'N', 'P'].map((c) => /** @type {[unknown, ?string]} */ ([`Key${c}`, 'youtube'])),
        ['Digit1', 'notLetter'],
        ['Space', 'notLetter'],
        ['keyq', 'notLetter'],
        ['KeyQQ', 'notLetter'],
        ['', 'notLetter'],
        [null, 'notLetter'],
        [7, 'notLetter'],
    ]))('%o -> %s', (code, reason) => {
        expect(hotkeyRefusal('mute', code, DEFAULTS)).toBe(reason);
    });

    test('a key of another row is taken; the row\'s own key is not', () => {
        expect(hotkeyRefusal('lineLoop', 'KeyA', DEFAULTS)).toBe('taken');
        expect(hotkeyRefusal('subtitleMode', 'KeyZ', DEFAULTS)).toBe('taken');
        expect(hotkeyRefusal('lineLoop', 'KeyB', DEFAULTS)).toBeNull();
    });
});

describe('normalizeFlibYoutubeHotkeys', () => {
    test('nothing stored or not an object: the defaults', () => {
        for (const raw of [void 0, null, 'KeyE', 5, [], ['KeyQ']]) {
            expect(normalizeFlibYoutubeHotkeys(raw), String(raw)).toStrictEqual(DEFAULTS);
        }
    });

    test('a valid remap is kept as it is', () => {
        const map = {...DEFAULTS, abLoop: 'KeyB', lineLoop: 'KeyQ', subtitleMode: 'KeyX'};
        expect(normalizeFlibYoutubeHotkeys(map)).toStrictEqual(map);
    });

    test('missing actions get their defaults; unknown fields are dropped', () => {
        expect(normalizeFlibYoutubeHotkeys({lineLoop: 'KeyQ', extra: 'KeyW'})).toStrictEqual({...DEFAULTS, lineLoop: 'KeyQ'});
    });

    test('a bad type, a non-letter, F, G and the YouTube keys fall back per action', () => {
        expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, subtitleMode: 5, panel: 'Digit1', abLoop: 'KeyF', lineLoop: 'KeyG', mute: 'KeyK', shadowKey: 'ctrl+KeyS', shadowToggle: {code: 'KeyQ'}})).toStrictEqual(DEFAULTS);
        for (const c of ['K', 'J', 'L', 'C', 'T', 'I', 'N', 'P']) {
            expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, mute: `Key${c}`}).mute, c).toBe('KeyM');
        }
    });

    test('modifiers cannot be stored: a value with one is not a letter code', () => {
        for (const value of ['Ctrl+KeyQ', 'Shift+KeyQ', 'KeyQ+Alt', 'Meta KeyQ']) {
            expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, lineLoop: value}).lineLoop, value).toBe('KeyB');
        }
    });

    test('a duplicate: the later action falls back to its default', () => {
        expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, lineLoop: 'KeyQ', shadowToggle: 'KeyQ'})).toStrictEqual({...DEFAULTS, lineLoop: 'KeyQ'});
        // The earlier row keeps a key that is a later row's default; the later row then takes a free key.
        expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, subtitleMode: 'KeyR', shadowToggle: 'KeyE'})).toStrictEqual({...DEFAULTS, subtitleMode: 'KeyR', shadowToggle: 'KeyE'});
    });

    test('a duplicate whose fallback is taken too: the whole map is the defaults (never two actions on one key)', () => {
        expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, subtitleMode: 'KeyZ', panel: 'KeyZ'})).toStrictEqual(DEFAULTS);
        expect(normalizeFlibYoutubeHotkeys({...DEFAULTS, subtitleMode: 'KeyR', shadowToggle: 'KeyF'})).toStrictEqual(DEFAULTS);
    });

    test('the result never has two actions on one key and every key passes the refusal check', () => {
        const codes = ['KeyA', 'KeyB', 'KeyE', 'KeyF', 'KeyQ', 'KeyZ', 'KeyR', 'Digit1'];
        let seed = 7;
        const pick = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return codes[seed % codes.length];
        };
        for (let i = 0; i < 300; ++i) {
            /** @type {Record<string, string>} */
            const raw = {};
            for (const action of FLIB_YOUTUBE_HOTKEY_ACTIONS) { raw[action] = pick(); }
            const map = normalizeFlibYoutubeHotkeys(raw);
            const values = Object.values(map);
            expect(new Set(values).size).toBe(values.length);
            for (const action of FLIB_YOUTUBE_HOTKEY_ACTIONS) { expect(hotkeyRefusal(action, map[action], map)).toBeNull(); }
        }
    });

    test('hotkeyActionOf and sameFlibYoutubeHotkeys', () => {
        const map = {...DEFAULTS, lineLoop: 'KeyQ'};
        expect(hotkeyActionOf(map, 'KeyQ')).toBe('lineLoop');
        expect(hotkeyActionOf(map, 'KeyB')).toBeNull();
        expect(sameFlibYoutubeHotkeys(map, {...map})).toBe(true);
        expect(sameFlibYoutubeHotkeys(map, DEFAULTS)).toBe(false);
    });
});
