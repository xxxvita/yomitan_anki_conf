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
import {DEFAULT_PINS, LOGO_ACTION, MAX_PINS, MENU_GROUPS, MENU_IDS, MENU_KIND, nextSubtitleMode, nextValue, parsePins, togglePin, type MenuId} from '../menu-model';

describe('menu model', () => {
    it('has the spec\'s eight functions in four groups (no site row: the link is in the sheet\'s header), and their kinds', () => {
        expect(MENU_GROUPS.map((g) => [g.id, [...g.items]])).toEqual([
            ['subs', ['subs', 'translate']],
            ['playback', ['ab', 'fit']],
            ['practice', ['shadow', 'chat']],
            ['other', ['route', 'settings']],
        ]);
        expect(MENU_IDS).toEqual(['subs', 'translate', 'ab', 'fit', 'shadow', 'chat', 'route', 'settings']);
        expect(MENU_KIND).toEqual({subs: 'choice', translate: 'action', ab: 'toggle', shadow: 'toggle', fit: 'action', route: 'action', chat: 'toggle', settings: 'toggle'});
    });

    it('the logo opens the sheet (its only opener: spec «Тесное окно», the owner\'s correction «одна шторка»)', () => {
        expect(LOGO_ACTION).toBe('sheet');
    });

    it('the site link is no function: not pinnable, an untyped caller cannot pin it', () => {
        expect(MENU_IDS).not.toContain('site');
        expect(DEFAULT_PINS).not.toContain('site');
        expect(togglePin(['route'], 'site' as unknown as MenuId)).toEqual({pins: ['route'], refused: true});
    });

    it('pins seven by default (the freed «⋯» cell: «Настройки субтитров» after the six), in the spec\'s order', () => {
        expect(MAX_PINS).toBe(7);
        expect([...DEFAULT_PINS]).toEqual(['route', 'subs', 'translate', 'ab', 'shadow', 'fit', 'settings']);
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

        it('drops a stored "site" pin (the site link is not pinnable)', () => {
            expect(parsePins('["site","chat","site","route"]')).toEqual(['chat', 'route']);
            expect(parsePins('["site"]')).toEqual([]);
        });

        it('keeps at most seven', () => {
            expect(parsePins(JSON.stringify(MENU_IDS))).toEqual(MENU_IDS.slice(0, 7));
        });

        it('a set of six stored before stays as it is (no seventh added)', () => {
            const six = ['route', 'subs', 'translate', 'ab', 'shadow', 'fit'];
            expect(parsePins(JSON.stringify(six))).toEqual(six);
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

        it('refuses an eighth pin and leaves the pins as they are', () => {
            const seven = [...DEFAULT_PINS];
            expect(togglePin(seven, 'chat')).toEqual({pins: seven, refused: true});
            expect(togglePin(seven, 'fit')).toEqual({pins: seven.filter((p) => p !== 'fit'), refused: false});
            expect(togglePin(['route', 'subs', 'translate', 'ab', 'shadow', 'fit'], 'chat')).toEqual({pins: ['route', 'subs', 'translate', 'ab', 'shadow', 'fit', 'chat'], refused: false});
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

    it('nextSubtitleMode (the key E): EN -> EN+RU -> hidden -> EN over the available modes', () => {
        const all = ['l2', 'l2l1', 'hidden'] as const;
        expect(nextSubtitleMode(all, 'l2')).toBe('l2l1');
        expect(nextSubtitleMode(all, 'l2l1')).toBe('hidden');
        expect(nextSubtitleMode(all, 'hidden')).toBe('l2');
        // The order is the cycle's, whatever order the modes come in.
        expect(nextSubtitleMode(['hidden', 'l2l1', 'l2'], 'l2')).toBe('l2l1');
        expect(nextSubtitleMode(['hidden', 'l2l1', 'l2'], 'hidden')).toBe('l2');
    });

    it('nextSubtitleMode without EN+RU skips it; from hidden goes to EN; an unknown or unavailable current goes to the first', () => {
        const noRu = ['l2', 'hidden'] as const;
        expect(nextSubtitleMode(noRu, 'l2')).toBe('hidden');
        expect(nextSubtitleMode(noRu, 'hidden')).toBe('l2');
        expect(nextSubtitleMode(noRu, 'l2l1')).toBe('l2');
        expect(nextSubtitleMode(noRu, undefined)).toBe('l2');
        expect(nextSubtitleMode(['l2l1', 'hidden'], 'hidden')).toBe('l2l1');
        expect(nextSubtitleMode(['hidden'], 'hidden')).toBe('hidden');
        expect(nextSubtitleMode([], 'l2')).toBeUndefined();
    });
});
