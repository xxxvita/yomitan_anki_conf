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
// The functions of the panel's menu (spec «Нижняя строка кнопок уходит в меню» item 3, the designer's variant A):
// what there is, how it is grouped in the sheet «Все функции», which are pinned to the quick panel by default and
// how the pins are kept. No React here: YtRail.tsx renders it.
// Since spec «Тесное окно: FB открывает шторку, шкалы времени нет» and the owner's correction of the same day («одна
// шторка», 2026-11-30) the quick panel's logo cell is the sheet's only opener (no «⋯» cell), the site link it was is
// in the sheet's header, and the freed cell is a seventh pin.

/** The menu's functions, only real ones: each can be pinned to the quick panel. */
export type MenuId = 'subs' | 'translate' | 'ab' | 'shadow' | 'fit' | 'route' | 'chat' | 'settings';

/** What the quick panel's logo cell does: it opens and closes the sheet «Все функции» (its only opener). */
export const LOGO_ACTION = 'sheet' as const;

/** choice: a value of several (the subtitle mode); toggle: on/off; action: runs once. */
export type MenuKind = 'choice' | 'toggle' | 'action';

export const MENU_KIND: Readonly<Record<MenuId, MenuKind>> = {
    subs: 'choice',
    translate: 'action',
    ab: 'toggle',
    shadow: 'toggle',
    fit: 'action',
    route: 'action',
    chat: 'toggle',
    settings: 'toggle',
};

export type MenuGroupId = 'subs' | 'playback' | 'practice' | 'other';

/** The sheet's groups (columns) and their functions, in order (builder's decision, spec item 3). */
export const MENU_GROUPS: ReadonlyArray<{id: MenuGroupId, items: readonly MenuId[]}> = [
    {id: 'subs', items: ['subs', 'translate']},
    {id: 'playback', items: ['ab', 'fit']},
    {id: 'practice', items: ['shadow', 'chat']},
    {id: 'other', items: ['route', 'settings']},
];

export const MENU_IDS: readonly MenuId[] = MENU_GROUPS.flatMap((g) => g.items);

/** The quick panel has 8 cells: the logo and up to seven pinned functions (owner's correction: no «⋯» cell). */
export const MAX_PINS = 7;

/**
 * Pinned by default, in this order (builder's decision, spec item 3; «Настройки субтитров» took the freed seventh
 * place). A set stored before (six) stays as it is.
 */
export const DEFAULT_PINS: readonly MenuId[] = ['route', 'subs', 'translate', 'ab', 'shadow', 'fit', 'settings'];

/** The layer's storage key (beside `yt:railCollapsed` of the previous menu). */
export const PINS_KEY = 'yt:quickPins';

const isMenuId = (x: unknown): x is MenuId => typeof x === 'string' && (MENU_IDS as readonly string[]).includes(x);

/**
 * The pins kept in storage: a JSON array of ids. Unknown ids (a "site" pin among them: the site link is no function)
 * and repeats are dropped, at most MAX_PINS are kept.
 * Nothing stored, or not an array: the defaults. An empty array is a choice (everything unpinned) and stays.
 * @param raw
 */
export function parsePins(raw: string | null): MenuId[] {
    if (raw === null) { return [...DEFAULT_PINS]; }
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return [...DEFAULT_PINS];
    }
    if (!Array.isArray(value)) { return [...DEFAULT_PINS]; }
    const pins: MenuId[] = [];
    for (const x of value) {
        if (isMenuId(x) && !pins.includes(x) && pins.length < MAX_PINS) { pins.push(x); }
    }
    return pins;
}

/**
 * Pins or unpins `id`. An eighth pin is refused (the pins stay as they are).
 * @param pins
 * @param id
 */
export function togglePin(pins: readonly MenuId[], id: MenuId): {pins: MenuId[], refused: boolean} {
    if (!isMenuId(id)) { return {pins: [...pins], refused: true}; }
    if (pins.includes(id)) { return {pins: pins.filter((p) => p !== id), refused: false}; }
    if (pins.length >= MAX_PINS) { return {pins: [...pins], refused: true}; }
    return {pins: [...pins, id], refused: false};
}

/** The copy's subtitle modes (player/components/SettingsDrawer.tsx SUBTITLE_MODE_OPTIONS). */
export type SubtitleMode = 'l2' | 'l2l1' | 'hidden';

/** The round of the subtitle mode (spec «Горячие клавиши панели» item 1): EN -> EN+RU -> hidden -> EN. */
export const SUBTITLE_CYCLE: readonly SubtitleMode[] = ['l2', 'l2l1', 'hidden'];

/**
 * The mode after `current` in the round, over the modes the clip has (`available`, the menu's `modes`): one that is
 * not there is skipped (no EN+RU: EN -> hidden -> EN). An unknown or unavailable current goes to the first.
 * @param available
 * @param current
 */
export function nextSubtitleMode(available: readonly SubtitleMode[], current: SubtitleMode | undefined): SubtitleMode | undefined {
    return nextValue(SUBTITLE_CYCLE.filter((m) => available.includes(m)), current);
}

/**
 * The value after `current` in `values`, from the first again after the last (the quick cell of a choice).
 * An unknown current value goes to the first.
 * @param values
 * @param current
 */
export function nextValue<T>(values: readonly T[], current: T | undefined): T | undefined {
    if (values.length === 0) { return undefined; }
    const at = current === undefined ? -1 : values.indexOf(current);
    return values[(at + 1) % values.length];
}
