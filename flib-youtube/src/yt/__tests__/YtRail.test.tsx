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
import {act, cleanup, fireEvent, render, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createSyncStorage} from '../../env/storage';

type Rail = typeof import('../YtRail');
type Props = Parameters<Rail['YtRail']>[0];

const MODES = [
    {value: 'l2' as const, label: 'EN', testId: 'rail-sub-mode-en'},
    {value: 'l2l1' as const, label: 'EN + RU', testId: 'rail-sub-mode-enru'},
    {value: 'hidden' as const, label: 'Скрыть', testId: 'rail-sub-mode-off'},
];

/** Every handler of the copy, as the PlayerPage patch passes them. */
function handlers() {
    return {
        onMode: vi.fn(),
        onToggleChat: vi.fn(),
        onToggleSettings: vi.fn(),
        onTranslate: vi.fn(),
        onToggleAB: vi.fn(),
        onToggleShadow: vi.fn(),
        onFit: vi.fn(),
    };
}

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

    const element = (props: Props = {}) => createElement(StrictMode, null, createElement(YtRail, {modes: MODES, mode: 'l2', ...props}));
    const mount = (props: Props = {}) => render(element(props));
    const quickIds = (r: ReturnType<typeof mount>) => [...r.getByTestId('menu-quick').children].map((el) => (el as HTMLElement).dataset.testid);
    const sheetOpen = (r: ReturnType<typeof mount>) => r.getByTestId('menu-sheet').getAttribute('data-open') === 'true';

    describe('quick panel', () => {
        it('logo, the six default pins in order, «⋯» last', () => {
            const r = mount(handlers());
            expect(quickIds(r)).toEqual(['quick-logo', 'quick-route', 'quick-subs', 'quick-translate', 'quick-ab', 'quick-shadow', 'quick-fit', 'quick-more']);
        });

        it('the subtitle cell shows the mode and cycles EN → EN+RU → Скрыть → EN', () => {
            const h = handlers();
            const r = mount({...h, mode: 'l2'});
            const cell = r.getByTestId('quick-subs');
            expect(cell.textContent).toBe('EN');
            expect(cell.className).toMatch(/\bis-choice\b/);
            fireEvent.click(cell);
            expect(h.onMode).toHaveBeenLastCalledWith('l2l1');
            r.rerender(element({...h, mode: 'l2l1'}));
            expect(cell.textContent).toBe('EN+RU');
            fireEvent.click(cell);
            expect(h.onMode).toHaveBeenLastCalledWith('hidden');
            r.rerender(element({...h, mode: 'hidden'}));
            expect(cell.textContent).toBe('Скрыть');
            fireEvent.click(cell);
            expect(h.onMode).toHaveBeenLastCalledWith('l2');
        });

        it('toggles show the copy\'s state; actions call the copy\'s handlers; disabled and titles mirror the row', () => {
            const h = handlers();
            const r = mount({...h, abOn: true, shadowOn: true, translateDisabled: true, translateTitle: 'Переводчик занят — подождите 5 с'});
            const ab = r.getByTestId('quick-ab');
            expect(ab.className).toMatch(/\bis-on\b/);
            expect(ab.getAttribute('aria-pressed')).toBe('true');
            expect(ab.title).toBe('A-B повтор: выкл · A'); // A is the menu's «A-B» (useHotkeys.ts patch)
            const translate = r.getByTestId('quick-translate') as HTMLButtonElement;
            expect(translate.disabled).toBe(true);
            expect(translate.title).toBe('Переводчик занят — подождите 5 с');
            // A running session can always stop, whatever the access; R is the pill's own hotkey.
            const shadow = r.getByTestId('quick-shadow') as HTMLButtonElement;
            expect(shadow.disabled).toBe(false);
            expect(shadow.title).toBe('Стоп Шадоуинг · R');
            fireEvent.click(ab);
            fireEvent.click(shadow);
            fireEvent.click(r.getByTestId('quick-fit'));
            expect(h.onToggleAB).toHaveBeenCalledTimes(1);
            expect(h.onToggleShadow).toHaveBeenCalledTimes(1);
            expect(h.onFit).toHaveBeenCalledTimes(1);
            expect(r.getByTestId('quick-fit').title).toBe('Fit to range');

            r.rerender(element({...h, abOn: false, shadowOn: false, translateDisabled: false}));
            expect(ab.className).not.toMatch(/\bis-on\b/);
            expect(ab.title).toBe('A-B повтор: вкл · A');
            expect(translate.title).toBe('Перевести');
            fireEvent.click(translate);
            expect(h.onTranslate).toHaveBeenCalledTimes(1);
            // No Shadowing access (no session, no flib:access): the start is locked, with the pill's title and no key.
            expect(shadow.disabled).toBe(true);
            expect(shadow.title).not.toMatch(/· R$/);
            expect(shadow.title.length).toBeGreaterThan(0);
            // No A-B handler: the item is disabled and names no key.
            r.rerender(element({...h, onToggleAB: undefined}));
            expect((ab as HTMLButtonElement).disabled).toBe(true);
            expect(ab.title).toBe('A-B повтор: вкл');
        });

        it('the plural label of «Перевести» (an A-B window of several blocks)', () => {
            const r = mount({...handlers(), translatePlural: true});
            expect(r.getByTestId('quick-translate').getAttribute('aria-label')).toBe('Перевести блоки субтитров');
        });

        it('takes the copy\'s theme variables', () => {
            const r = mount({variant: 'indigo'});
            expect(r.getByTestId('left-rail').style.getPropertyValue('--surface').toLowerCase()).toBe('#120f22');
        });
    });

    describe('sheet «Все функции»', () => {
        it('«⋯» opens it with four groups and all eight functions; focus moves in and back to «⋯» on close', async () => {
            const r = mount(handlers());
            const more = r.getByTestId('quick-more');
            expect(sheetOpen(r)).toBe(false);
            fireEvent.click(more);
            expect(sheetOpen(r)).toBe(true);
            expect(more.getAttribute('aria-expanded')).toBe('true');
            const groups = [...r.getByTestId('menu-sheet').querySelectorAll('section')];
            expect(groups.map((g) => g.querySelector('h3')?.textContent)).toEqual(['Субтитры', 'Воспроизведение', 'Практика', 'Прочее']);
            expect(groups.map((g) => [...g.querySelectorAll('[data-testid^="sheet-row-"]')].map((row) => (row as HTMLElement).dataset.testid))).toEqual([
                ['sheet-row-subs', 'sheet-row-translate'],
                ['sheet-row-ab', 'sheet-row-fit'],
                ['sheet-row-shadow', 'sheet-row-chat'],
                ['sheet-row-route', 'sheet-row-settings', 'sheet-row-site'],
            ]);
            expect(r.getByTestId('menu-sheet').textContent).toContain('Закрепите до 6 штук в быстрой панели');
            await waitFor(() => { expect(document.activeElement).toBe(r.getByTestId('menu-sheet')); });
            fireEvent.click(r.getByTestId('sheet-close'));
            expect(sheetOpen(r)).toBe(false);
            expect(document.activeElement).toBe(more);
        });

        it('the logo opens and closes it as «⋯» does: aria-expanded, focus in and back to the logo, Esc not passed on, a click outside', async () => {
            const r = mount(handlers());
            const logo = r.getByTestId('quick-logo');
            expect(logo.tagName).toBe('BUTTON');
            expect(logo.getAttribute('href')).toBeNull();
            expect(logo.getAttribute('aria-haspopup')).toBe('dialog');
            expect(logo.getAttribute('aria-expanded')).toBe('false');
            expect(logo.getAttribute('aria-label')).toBe('FLIBOOSTER — все функции');
            fireEvent.click(logo);
            expect(sheetOpen(r)).toBe(true);
            expect(logo.getAttribute('aria-expanded')).toBe('true');
            expect(r.getByTestId('quick-more').getAttribute('aria-expanded')).toBe('true');
            await waitFor(() => { expect(document.activeElement).toBe(r.getByTestId('menu-sheet')); });
            // Esc: closed, not passed on, focus back on the logo (the opener), not on «⋯».
            const later = vi.fn();
            document.addEventListener('keydown', later);
            fireEvent.keyDown(r.getByTestId('menu-sheet'), {key: 'Escape'});
            document.removeEventListener('keydown', later);
            expect(sheetOpen(r)).toBe(false);
            expect(later).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(logo);
            // The logo again closes it; a press on the logo is no click outside (it would close, then reopen).
            fireEvent.click(logo);
            expect(sheetOpen(r)).toBe(true);
            fireEvent.pointerDown(logo);
            expect(sheetOpen(r)).toBe(true);
            fireEvent.click(logo);
            expect(sheetOpen(r)).toBe(false);
            expect(document.activeElement).toBe(logo);
            // A click outside closes it.
            fireEvent.click(logo);
            const outside = document.createElement('button');
            document.body.append(outside);
            fireEvent.pointerDown(outside);
            expect(sheetOpen(r)).toBe(false);
            outside.remove();
        });

        it('the site link is the last row of «Прочее»: a new tab to the site, no switch, no pin; the sheet closes', () => {
            const r = mount(handlers());
            fireEvent.click(r.getByTestId('quick-logo'));
            const row = r.getByTestId('sheet-row-site');
            expect(row.closest('section')?.getAttribute('data-testid')).toBe('sheet-group-other');
            const link = r.getByTestId('rail-site') as HTMLAnchorElement;
            expect(link.tagName).toBe('A');
            expect(link.getAttribute('href')).toBe('https://flib.club');
            expect(link.target).toBe('_blank');
            expect(link.rel).toBe('noopener noreferrer');
            expect(link.textContent).toBe('Сайт Flib-club');
            expect(row.querySelector('.yt-menu-pin, [role="switch"], kbd')).toBeNull();
            expect(r.queryByTestId('pin-site')).toBeNull();
            fireEvent.click(link);
            expect(sheetOpen(r)).toBe(false);
        });

        it('closes on Esc (not passed on) and on a click outside, not on a click inside', () => {
            const r = mount(handlers());
            fireEvent.click(r.getByTestId('quick-more'));
            fireEvent.pointerDown(r.getByTestId('sheet-row-fit'));
            expect(sheetOpen(r)).toBe(true);
            const outside = document.createElement('button');
            document.body.append(outside);
            fireEvent.pointerDown(outside);
            expect(sheetOpen(r)).toBe(false);
            outside.remove();

            fireEvent.click(r.getByTestId('quick-more'));
            const later = vi.fn();
            document.addEventListener('keydown', later);
            fireEvent.keyDown(r.getByTestId('menu-sheet'), {key: 'Escape'});
            document.removeEventListener('keydown', later);
            expect(sheetOpen(r)).toBe(false);
            expect(later).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(r.getByTestId('quick-more'));
        });

        it('closes when Z hides the whole panel (data-yt-collapsed on the container); the logo names the key', async () => {
            const root = document.createElement('div');
            root.id = 'flib-yt-root';
            document.body.append(root);
            const r = render(element(handlers()), {container: root});
            expect(r.getByTestId('quick-logo').title).toBe('FLIBOOSTER — все функции · Z — спрятать/показать панель');
            // The sheet's header says it too (the logo goes with the panel).
            expect(r.getByTestId('sheet-hint').textContent).toBe('Закрепите до 6 штук в быстрой панели · Z — спрятать/показать панель');
            fireEvent.click(r.getByTestId('quick-more'));
            expect(sheetOpen(r)).toBe(true);
            root.dataset.ytCollapsed = '';
            await waitFor(() => { expect(sheetOpen(r)).toBe(false); });
            delete root.dataset.ytCollapsed;
            await new Promise((resolve) => { setTimeout(resolve, 0); });
            expect(sheetOpen(r), 'Z again: the panel comes back with the sheet closed').toBe(false);
            r.unmount();
            root.remove();
        });

        it('rows: the segmented control sets the mode, switches toggle, an action row runs', () => {
            const h = handlers();
            const r = mount({...h, chatOpen: true});
            fireEvent.click(r.getByTestId('quick-more'));
            fireEvent.click(r.getByTestId('rail-sub-mode-off'));
            expect(h.onMode).toHaveBeenLastCalledWith('hidden');
            expect(r.getByTestId('rail-sub-mode-en').getAttribute('aria-checked')).toBe('true');
            expect(r.getByTestId('rail-chat').getAttribute('aria-checked')).toBe('true');
            expect(r.getByTestId('rail-settings').getAttribute('aria-checked')).toBe('false');
            fireEvent.click(r.getByTestId('rail-settings'));
            expect(h.onToggleSettings).toHaveBeenCalledTimes(1);
            // A click on a toggle row's label toggles it as well, once.
            fireEvent.click(r.getByTestId('sheet-row-chat').querySelector('.yt-menu-row-label') as Element);
            expect(h.onToggleChat).toHaveBeenCalledTimes(1);
            fireEvent.click(r.getByTestId('rail-fit'));
            expect(h.onFit).toHaveBeenCalledTimes(1);
        });

        it('pin and unpin change the quick panel and are kept under yt:quickPins; a seventh pin is refused with a note', () => {
            const r = mount(handlers());
            fireEvent.click(r.getByTestId('quick-more'));
            fireEvent.click(r.getByTestId('pin-chat'));
            expect(r.getByTestId('menu-toast').textContent).toBe('Быстрых мест 6 — сначала открепите одно');
            expect(r.queryByTestId('quick-chat')).toBeNull();
            fireEvent.click(r.getByTestId('pin-fit'));
            expect(r.queryByTestId('quick-fit')).toBeNull();
            expect(r.getByTestId('pin-fit').getAttribute('aria-pressed')).toBe('false');
            fireEvent.click(r.getByTestId('pin-chat'));
            expect(quickIds(r)).toEqual(['quick-logo', 'quick-route', 'quick-subs', 'quick-translate', 'quick-ab', 'quick-shadow', 'quick-chat', 'quick-more']);
            expect(JSON.parse(storage.getItem('yt:quickPins') ?? 'null')).toEqual(['route', 'subs', 'translate', 'ab', 'shadow', 'chat']);
            expect(r.getByTestId('pin-chat').title).toBe('Убрать из быстрых');
            expect(r.getByTestId('pin-settings').title).toBe('Закрепить в быстрых');
            r.unmount();
            const again = mount(handlers());
            expect(quickIds(again)).toEqual(['quick-logo', 'quick-route', 'quick-subs', 'quick-translate', 'quick-ab', 'quick-shadow', 'quick-chat', 'quick-more']);
        });

        it('stored pins are validated: unknown ids and the site link dropped, at most six', () => {
            storage.setItem('yt:quickPins', JSON.stringify(['settings', 'home', 'site', 'chat', 'chat']));
            expect(quickIds(mount(handlers()))).toEqual(['quick-logo', 'quick-settings', 'quick-chat', 'quick-more']);
        });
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
        const btn = (r: ReturnType<typeof mount>) => r.getByTestId('quick-route') as HTMLButtonElement;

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
            expect((r.getByTestId('rail-my-route') as HTMLButtonElement).disabled).toBe(true);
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
        it('site: opens /app/route from the sheet\'s row too, no note; the sheet closes', async () => {
            const deps = await install({kind: 'site'});
            const r = mount();
            fireEvent.click(r.getByTestId('quick-more'));
            fireEvent.click(r.getByTestId('rail-my-route'));
            await waitFor(() => { expect(deps.openSite).toHaveBeenCalledWith('/app/route'); });
            expect(r.queryByTestId('rail-route-note')).toBeNull();
            expect(sheetOpen(r)).toBe(false);
        });
    });

    it('has no home, notifications, improved subtitles, Диктант or Пазлы', () => {
        const {container} = mount(handlers());
        const text = container.textContent ?? '';
        for (const word of ['Главная', 'Уведомления', 'Улучшенные субтитры', 'Диктант', 'Пазлы']) { expect(text).not.toContain(word); }
        for (const id of ['rail-home', 'rail-notifications', 'rail-pipeline']) { expect(container.querySelector(`[data-testid="${id}"]`)).toBeNull(); }
    });

    it('English texts with the copy\'s locale', async () => {
        const i18n = await import('flib-site/player/i18n');
        act(() => { i18n.setLocale('en'); });
        try {
            const r = mount(handlers());
            expect(r.getByTestId('quick-more').title).toBe('All functions');
            expect(r.getByTestId('quick-translate').getAttribute('aria-label')).toBe('Translate');
            expect(r.getByTestId('quick-route').title).toBe('My route');
            expect(r.getByTestId('quick-logo').title).toBe('FLIBOOSTER — all functions · Z — hide/show the panel');
            expect(r.getByTestId('rail-site').textContent).toBe('Flib-club site');
        } finally {
            act(() => { i18n.setLocale('ru'); });
        }
    });
});
