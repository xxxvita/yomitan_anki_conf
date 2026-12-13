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
import {afterEach, describe, expect, it} from 'vitest';
import {trackYoutubeFullscreen} from '../fs-flag';

let fsElement: Element | null = null;
Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fsElement});
const setFs = (el: Element | null) => { fsElement = el; document.dispatchEvent(new Event('fullscreenchange')); };

afterEach(() => { fsElement = null; document.body.replaceChildren(); });

function page() {
    const player = document.createElement('div');
    player.id = 'movie_player';
    const container = document.createElement('div');
    document.body.append(player, container);
    return {player, container};
}

describe('trackYoutubeFullscreen', () => {
    it('flags the container while <html> (containing #movie_player) is the fullscreen element', () => {
        const {container} = page();
        const stop = trackYoutubeFullscreen(container, document);
        expect(container.dataset.ytFs).toBeUndefined();
        setFs(document.documentElement);
        expect(container.dataset.ytFs).toBe('');
        setFs(null);
        expect(container.dataset.ytFs).toBeUndefined();
        stop();
    });

    it('flags when #movie_player itself is the fullscreen element, and at once if already in full screen', () => {
        const {player, container} = page();
        fsElement = player;
        const stop = trackYoutubeFullscreen(container, document);
        expect(container.dataset.ytFs).toBe('');
        stop();
    });

    it('does not flag for an element that does not contain #movie_player', () => {
        const {container} = page();
        const stop = trackYoutubeFullscreen(container, document);
        setFs(container);
        expect(container.dataset.ytFs).toBeUndefined();
        stop();
    });

    it('stop removes the flag and the listener', () => {
        const {container} = page();
        const stop = trackYoutubeFullscreen(container, document);
        setFs(document.documentElement);
        stop();
        expect(container.dataset.ytFs).toBeUndefined();
        setFs(document.documentElement);
        expect(container.dataset.ytFs).toBeUndefined();
    });
});
