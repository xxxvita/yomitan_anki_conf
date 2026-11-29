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
import {cleanup, fireEvent, render, waitFor} from '@testing-library/react';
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

    it('the button row\'s functions call the copy\'s handlers and mirror its state (Перевести, A-B, Шадоуинг, Fit)', () => {
        const onTranslate = vi.fn();
        const onToggleAB = vi.fn();
        const onToggleShadow = vi.fn();
        const onFit = vi.fn();
        const props = {onTranslate, onToggleAB, onToggleShadow, onFit, translateDisabled: true, translateTitle: 'Переводчик занят — подождите 5 с', abOn: true, shadowOn: true};
        const {getByTestId, rerender} = mount(props);
        const translate = getByTestId('rail-translate') as HTMLButtonElement;
        expect(translate.disabled).toBe(true);
        expect(translate.title).toBe('Переводчик занят — подождите 5 с');
        expect(getByTestId('rail-ab').getAttribute('aria-pressed')).toBe('true');
        expect(getByTestId('rail-ab').title).toBe('A-B повтор: выкл');
        // A running session can always stop, whatever the access.
        expect((getByTestId('rail-shadow') as HTMLButtonElement).disabled).toBe(false);
        expect(getByTestId('rail-shadow').title).toBe('Стоп Шадоуинг');
        fireEvent.click(getByTestId('rail-ab'));
        fireEvent.click(getByTestId('rail-shadow'));
        fireEvent.click(getByTestId('rail-fit'));
        expect(onToggleAB).toHaveBeenCalledTimes(1);
        expect(onToggleShadow).toHaveBeenCalledTimes(1);
        expect(onFit).toHaveBeenCalledTimes(1);
        rerender(createElement(YtRail, {modes: MODES, ...props, translateDisabled: false, translateTitle: undefined, abOn: false, shadowOn: false}));
        fireEvent.click(getByTestId('rail-translate'));
        expect(onTranslate).toHaveBeenCalledTimes(1);
        expect(getByTestId('rail-ab').title).toBe('A-B повтор: вкл');
        // No Shadowing access (no session, no flib:access): the start is locked, as the pill's.
        expect((getByTestId('rail-shadow') as HTMLButtonElement).disabled).toBe(true);
    });

    describe('my route', () => {
        const install = async (answer: unknown, currentVideoId: string | null = 'stndClipA01') => {
            const {installMyRoute} = await import('../my-route');
            const deps = {
                currentVideoId,
                fetchClip: vi.fn(async () => answer as {kind: 'site'}),
                go: vi.fn(),
                openSite: vi.fn(),
            };
            installMyRoute(deps);
            return deps;
        };
        const btn = (r: ReturnType<typeof mount>) => r.getByTestId('rail-my-route') as HTMLButtonElement;

        it('is disabled until the entry installs it', () => {
            expect(btn(mount()).disabled).toBe(true);
        });
        it('another clip: navigates; the item is disabled while the request runs', async () => {
            const deps = await install({kind: 'clip', videoId: 'stndClipB02'});
            let release: (v: {kind: 'site'}) => void = () => { /* set below */ };
            deps.fetchClip.mockImplementation(async () => await new Promise<{kind: 'site'}>((resolve) => { release = resolve; }));
            const r = mount();
            expect(btn(r).disabled).toBe(false);
            fireEvent.click(btn(r));
            await waitFor(() => { expect(btn(r).disabled).toBe(true); });
            release({kind: 'clip', videoId: 'stndClipB02'} as unknown as {kind: 'site'});
            await waitFor(() => { expect(deps.go).toHaveBeenCalledWith('https://www.youtube.com/watch?v=stndClipB02'); });
            await waitFor(() => { expect(btn(r).disabled).toBe(false); });
        });
        it('the same clip: a note, no navigation', async () => {
            const deps = await install({kind: 'clip', videoId: 'stndClipA01'});
            const r = mount();
            fireEvent.click(btn(r));
            await waitFor(() => { expect(r.getByTestId('rail-route-note').textContent).toBe('Это текущий ролик маршрута'); });
            expect(deps.go).not.toHaveBeenCalled();
        });
        it('an error: a note, no navigation', async () => {
            const deps = await install({kind: 'error'});
            const r = mount();
            fireEvent.click(btn(r));
            await waitFor(() => { expect(r.getByTestId('rail-route-note').textContent).toBe('Маршрут недоступен, попробуйте позже'); });
            expect(deps.go).not.toHaveBeenCalled();
            expect(deps.openSite).not.toHaveBeenCalled();
        });
        it('site: opens /app/route, no note', async () => {
            const deps = await install({kind: 'site'});
            const r = mount();
            fireEvent.click(btn(r));
            await waitFor(() => { expect(deps.openSite).toHaveBeenCalledWith('/app/route'); });
            expect(r.queryByTestId('rail-route-note')).toBeNull();
        });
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
