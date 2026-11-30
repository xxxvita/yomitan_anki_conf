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
import {describe, expect, it, vi} from 'vitest';
import {openMyRoute, type RouteClipAnswer} from '../my-route';

function setup(answer: RouteClipAnswer | Error, currentVideoId: string | null = 'stndClipA01') {
    const deps = {
        currentVideoId,
        fetchClip: vi.fn(async () => { if (answer instanceof Error) { throw answer; } return answer; }),
        go: vi.fn<(url: string) => void>(),
        openSite: vi.fn<(path: string) => void>(),
    };
    return deps;
}

describe('openMyRoute', () => {
    it('a clip with another id: navigates this tab to its watch page', async () => {
        const d = setup({kind: 'clip', videoId: 'stndClipB02'});
        expect(await openMyRoute(d)).toBe('navigated');
        expect(d.go).toHaveBeenCalledExactlyOnceWith('https://www.youtube.com/watch?v=stndClipB02');
        expect(d.openSite).not.toHaveBeenCalled();
    });
    it('the same id: nothing navigates', async () => {
        const d = setup({kind: 'clip', videoId: 'stndClipA01'});
        expect(await openMyRoute(d)).toBe('same');
        expect(d.go).not.toHaveBeenCalled();
        expect(d.openSite).not.toHaveBeenCalled();
    });
    it('site: opens /app/route in a new tab', async () => {
        const d = setup({kind: 'site'});
        expect(await openMyRoute(d)).toBe('site');
        expect(d.openSite).toHaveBeenCalledExactlyOnceWith('/app/route');
        expect(d.go).not.toHaveBeenCalled();
    });
    it('error: no navigation and nothing opened', async () => {
        const d = setup({kind: 'error'});
        expect(await openMyRoute(d)).toBe('error');
        expect(d.go).not.toHaveBeenCalled();
        expect(d.openSite).not.toHaveBeenCalled();
    });
    it('a rejected request (background unreachable) is an error, not an exception', async () => {
        const d = setup(new Error('Extension context invalidated'));
        expect(await openMyRoute(d)).toBe('error');
        expect(d.go).not.toHaveBeenCalled();
    });
    it('a malformed answer is an error', async () => {
        const d = setup({kind: 'clip', videoId: 'x y'} as RouteClipAnswer);
        expect(await openMyRoute(d)).toBe('error');
        expect(d.go).not.toHaveBeenCalled();
    });
    it('no current video id (not a watch page): any clip navigates', async () => {
        const d = setup({kind: 'clip', videoId: 'stndClipB02'}, null);
        expect(await openMyRoute(d)).toBe('navigated');
    });
});
