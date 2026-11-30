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
// YouTube's full screen as React state (fs-store.ts): the plates' slot and the cue boxes' theme switch with the
// layer's `data-yt-fs` flag, live, through one shared pair of observers.
import {createElement} from 'react';
import {act, cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {isYtFullscreen, subscribeYtFullscreen, useYtFullscreen} from '../fs-store';

/** Lets the MutationObservers deliver. */
async function flush(): Promise<void> {
    await act(async () => { await Promise.resolve(); });
}

function Probe({id}: {id: string}) {
    return createElement('span', {'data-testid': id}, useYtFullscreen() ? 'fs' : 'normal');
}

describe('fs-store', () => {
    let root: HTMLElement;
    beforeEach(() => {
        root = document.createElement('div');
        root.id = 'flib-yt-root';
        document.body.append(root);
    });
    afterEach(() => {
        cleanup();
        document.getElementById('flib-yt-root')?.remove();
    });

    it('components follow the flag both ways without remounting', async () => {
        const {getByTestId} = render(createElement('div', null, createElement(Probe, {id: 'a'}), createElement(Probe, {id: 'b'})));
        const a = getByTestId('a');
        expect(a.textContent).toBe('normal');
        root.dataset.ytFs = '';
        await flush();
        expect(getByTestId('a').textContent).toBe('fs');
        expect(getByTestId('b').textContent).toBe('fs');
        expect(getByTestId('a'), 'the same node: re-rendered, not remounted').toBe(a);
        delete root.dataset.ytFs;
        await flush();
        expect(getByTestId('a').textContent).toBe('normal');
    });

    it('a replaced root node is followed (the layer hidden and shown again)', async () => {
        const {getByTestId} = render(createElement(Probe, {id: 'a'}));
        root.remove();
        const next = document.createElement('div');
        next.id = 'flib-yt-root';
        next.dataset.ytFs = '';
        document.body.append(next);
        await flush();
        expect(getByTestId('a').textContent).toBe('fs');
        delete next.dataset.ytFs;
        await flush();
        expect(getByTestId('a').textContent).toBe('normal');
    });

    it('one pair of observers for all subscribers, dropped with the last one', async () => {
        const Real = globalThis.MutationObserver;
        let made = 0;
        globalThis.MutationObserver = class extends Real {
            constructor(callback: MutationCallback) {
                super(callback);
                made += 1;
            }
        };
        try {
            const one = vi.fn();
            const two = vi.fn();
            const offOne = subscribeYtFullscreen(one);
            const offTwo = subscribeYtFullscreen(two);
            expect(made).toBe(2);
            root.dataset.ytFs = '';
            await Promise.resolve();
            expect(isYtFullscreen()).toBe(true);
            expect(one).toHaveBeenCalled();
            expect(two).toHaveBeenCalled();
            offOne();
            offTwo();
            one.mockClear();
            delete root.dataset.ytFs;
            await Promise.resolve();
            expect(one).not.toHaveBeenCalled();
            const offThree = subscribeYtFullscreen(vi.fn());
            expect(made, 'observers made again for a new first subscriber').toBe(4);
            offThree();
        } finally {
            globalThis.MutationObserver = Real;
        }
    });
});
