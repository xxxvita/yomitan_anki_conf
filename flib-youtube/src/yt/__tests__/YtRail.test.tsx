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
// @vitest-environment jsdom
import {StrictMode, createElement} from 'react';
import {cleanup, fireEvent, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createSyncStorage} from '../../env/storage';

type Rail = typeof import('../YtRail');

const MODES = [
    {value: 'l2' as const, label: 'EN', testId: 'rail-sub-mode-en'},
    {value: 'l2l1' as const, label: 'EN + RU', testId: 'rail-sub-mode-enru'},
    {value: 'hidden' as const, label: 'Выкл', testId: 'rail-sub-mode-off'},
];

describe('YtRail', () => {
    let storage: Storage;
    let YtRail: Rail['YtRail'];

    beforeEach(async () => {
        storage = createSyncStorage({backend: null, prefix: 'flibYt:'});
        (globalThis as unknown as {__flibYtLocalStorage: Storage}).__flibYtLocalStorage = storage;
        vi.resetModules();
        ({YtRail} = await import('../YtRail'));
    });
    afterEach(() => { cleanup(); });

    const mount = (props: Parameters<Rail['YtRail']>[0] = {}) => render(createElement(StrictMode, null, createElement(YtRail, {modes: MODES, ...props})));

    it('is collapsed by default', () => {
        const {getByTestId} = mount();
        expect(getByTestId('left-rail').parentElement?.className).toMatch(/\bmini\b/);
    });

    it('persists the state under yt:railCollapsed and restores it', () => {
        const first = mount();
        fireEvent.click(first.getByTestId('rail-collapse'));
        expect(first.getByTestId('left-rail').parentElement?.className).not.toMatch(/\bmini\b/);
        expect(storage.getItem('yt:railCollapsed')).toBe('false');
        first.unmount();
        const second = mount();
        expect(second.getByTestId('left-rail').parentElement?.className).not.toMatch(/\bmini\b/);
        fireEvent.click(second.getByTestId('rail-collapse'));
        expect(storage.getItem('yt:railCollapsed')).toBe('true');
        expect(second.getByTestId('left-rail').parentElement?.className).toMatch(/\bmini\b/);
    });

    it('mode buttons call onMode and mirror the mode in aria-pressed', () => {
        const onMode = vi.fn();
        const {getByTestId} = mount({mode: 'l2l1', onMode});
        expect(getByTestId('rail-sub-mode-en').getAttribute('aria-pressed')).toBe('false');
        expect(getByTestId('rail-sub-mode-enru').getAttribute('aria-pressed')).toBe('true');
        expect(getByTestId('rail-sub-mode-off').getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(getByTestId('rail-sub-mode-off'));
        expect(onMode).toHaveBeenCalledWith('hidden');
        fireEvent.click(getByTestId('rail-sub-mode-en'));
        expect(onMode).toHaveBeenLastCalledWith('l2');
    });

    it('chat and settings call their handlers and show their state', () => {
        const onToggleChat = vi.fn();
        const onToggleSettings = vi.fn();
        const {getByTestId, rerender} = mount({onToggleChat, onToggleSettings, chatOpen: true, settingsOpen: false});
        expect(getByTestId('rail-chat').className).toMatch(/is-active/);
        expect(getByTestId('rail-chat').getAttribute('aria-pressed')).toBe('true');
        expect(getByTestId('rail-settings').className).not.toMatch(/is-active/);
        expect(getByTestId('rail-settings').getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(getByTestId('rail-chat'));
        fireEvent.click(getByTestId('rail-settings'));
        expect(onToggleChat).toHaveBeenCalledTimes(1);
        expect(onToggleSettings).toHaveBeenCalledTimes(1);
        rerender(createElement(YtRail, {modes: MODES, chatOpen: false, settingsOpen: true}));
        expect(getByTestId('rail-settings').className).toMatch(/is-active/);
    });

    it('my route is rendered disabled until it is wired, enabled with a handler', () => {
        const first = mount();
        expect((first.getByTestId('rail-my-route') as HTMLButtonElement).disabled).toBe(true);
        first.unmount();
        const onMyRoute = vi.fn();
        const second = mount({onMyRoute});
        fireEvent.click(second.getByTestId('rail-my-route'));
        expect(onMyRoute).toHaveBeenCalledTimes(1);
    });

    it('has no home, notifications or improved subtitles', () => {
        const {container} = mount();
        const text = container.textContent ?? '';
        for (const word of ['Главная', 'Уведомления', 'Улучшенные субтитры']) { expect(text).not.toContain(word); }
        for (const id of ['rail-home', 'rail-notifications', 'rail-pipeline']) { expect(container.querySelector(`[data-testid="${id}"]`)).toBeNull(); }
    });

    it('collapsed items carry their label as title; expanded ones do not', () => {
        const {container, getByTestId} = mount();
        const items = [...container.querySelectorAll<HTMLButtonElement>('nav button')];
        expect(items).toHaveLength(6);
        for (const b of items) { expect(b.title).toBe(b.getAttribute('aria-label')); }
        expect(getByTestId('rail-sub-mode-enru').title).toBe('EN + RU');
        fireEvent.click(getByTestId('rail-collapse'));
        for (const b of container.querySelectorAll<HTMLButtonElement>('nav button')) { expect(b.title).toBe(''); }
    });
});
