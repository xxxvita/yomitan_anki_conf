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
import {describe, expect, it} from 'vitest';
import {DEFAULT_PINS, MAX_PINS, MENU_GROUPS, MENU_IDS, MENU_KIND, nextValue, parsePins, togglePin} from '../menu-model';

describe('menu model', () => {
    it('has the spec\'s eight functions in four groups, and their kinds', () => {
        expect(MENU_GROUPS.map((g) => [g.id, [...g.items]])).toEqual([
            ['subs', ['subs', 'translate']],
            ['playback', ['ab', 'fit']],
            ['practice', ['shadow', 'chat']],
            ['other', ['route', 'settings']],
        ]);
        expect(MENU_IDS).toHaveLength(8);
        expect(MENU_KIND).toEqual({subs: 'choice', translate: 'action', ab: 'toggle', shadow: 'toggle', fit: 'action', route: 'action', chat: 'toggle', settings: 'toggle'});
    });

    it('pins six by default, in the spec\'s order', () => {
        expect(MAX_PINS).toBe(6);
        expect([...DEFAULT_PINS]).toEqual(['route', 'subs', 'translate', 'ab', 'shadow', 'fit']);
    });

    describe('parsePins', () => {
        it('nothing stored or unreadable: the defaults', () => {
            for (const raw of [null, '', 'not json', '{"a":1}', '42', 'null']) {
                expect(parsePins(raw), String(raw)).toEqual([...DEFAULT_PINS]);
            }
        });

        it('keeps known ids in their order; drops unknown ids, repeats and non-strings', () => {
            expect(parsePins('["chat","home",7,"chat","settings",null,"subs"]')).toEqual(['chat', 'settings', 'subs']);
        });

        it('keeps at most six', () => {
            expect(parsePins(JSON.stringify(MENU_IDS))).toEqual(MENU_IDS.slice(0, 6));
        });

        it('an empty list is a choice and stays empty', () => {
            expect(parsePins('[]')).toEqual([]);
        });
    });

    describe('togglePin', () => {
        it('unpins a pinned id, pins an unpinned one at the end', () => {
            expect(togglePin(['route', 'subs'], 'route')).toEqual({pins: ['subs'], refused: false});
            expect(togglePin(['route', 'subs'], 'chat')).toEqual({pins: ['route', 'subs', 'chat'], refused: false});
        });

        it('refuses a seventh pin and leaves the pins as they are', () => {
            const six = [...DEFAULT_PINS];
            expect(togglePin(six, 'chat')).toEqual({pins: six, refused: true});
            expect(togglePin(six, 'fit')).toEqual({pins: six.filter((p) => p !== 'fit'), refused: false});
        });
    });

    it('nextValue cycles and starts over', () => {
        const modes = ['l2', 'l2l1', 'hidden'];
        expect(nextValue(modes, 'l2')).toBe('l2l1');
        expect(nextValue(modes, 'l2l1')).toBe('hidden');
        expect(nextValue(modes, 'hidden')).toBe('l2');
        expect(nextValue(modes, undefined)).toBe('l2');
        expect(nextValue(modes, 'other')).toBe('l2');
        expect(nextValue([], 'l2')).toBeUndefined();
    });
});
