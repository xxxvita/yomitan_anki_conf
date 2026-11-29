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
// YouTube's own bottom bar in full screen: hidden while our panel is shown (its progress strip does the job).
// YouTube's #columns (our container's ancestor) in full screen: shown again while the container has data-yt-fs.
import {afterEach, describe, expect, it} from 'vitest';
import {FS_CHROME_STYLE_ID, syncYoutubeChrome} from '../fs-chrome';

const html = document.documentElement;
const flush = async () => { await new Promise((r) => { setTimeout(r, 0); }); };

function page(): {container: HTMLElement, playerPage: HTMLElement, showPanel: () => void, hidePanel: () => void} {
    const container = document.createElement('div');
    container.id = 'flib-yt-root';
    document.body.append(container);
    // The copy's page (its workspace goes into the container below, as with Z).
    const playerPage = document.createElement('div');
    playerPage.className = 'player-page';
    container.append(playerPage);
    let bar: HTMLElement | null = null;
    return {
        container,
        playerPage,
        // The copy's timeline workspace (Z / timelineCollapsed mounts and unmounts it).
        showPanel: () => {
            bar = document.createElement('div');
            bar.setAttribute('data-workspace-bar', '');
            const lift = document.createElement('div');
            lift.append(bar);
            container.append(lift);
        },
        hidePanel: () => { bar?.parentElement?.remove(); bar = null; },
    };
}

afterEach(() => {
    document.body.replaceChildren();
    delete html.dataset.flibYtFsPanel;
    delete html.dataset.flibYtFs;
    document.getElementById(FS_CHROME_STYLE_ID)?.remove();
});

describe('syncYoutubeChrome', () => {
    it('sets the attribute only in full screen with the panel shown', async () => {
        const {container, showPanel, hidePanel} = page();
        const stop = syncYoutubeChrome(container, document);
        expect(html.dataset.flibYtFsPanel).toBeUndefined();
        showPanel();
        await flush();
        expect(html.dataset.flibYtFsPanel, 'panel without full screen').toBeUndefined();
        container.dataset.ytFs = '';
        await flush();
        expect(html.dataset.flibYtFsPanel).toBe('');
        expect(container.dataset.ytFsPanel).toBe('');
        hidePanel(); // Z
        await flush();
        expect(html.dataset.flibYtFsPanel, 'full screen, panel hidden').toBeUndefined();
        expect(container.dataset.ytFsPanel).toBeUndefined();
        showPanel(); // Z again
        await flush();
        expect(html.dataset.flibYtFsPanel).toBe('');
        stop();
    });

    it('data-yt-collapsed on the container while the copy\'s page has no workspace (Z), in any mode, not while loading; written only on a change; stop removes it', async () => {
        const {container, playerPage, showPanel, hidePanel} = page();
        playerPage.remove(); // the copy is still loading: nothing rendered
        const stop = syncYoutubeChrome(container, document);
        expect(container.dataset.ytCollapsed, 'loading').toBeUndefined();
        container.append(playerPage);
        await flush();
        expect(container.dataset.ytCollapsed, 'the page without its workspace').toBe('');
        showPanel();
        await flush();
        expect(container.dataset.ytCollapsed, 'normal mode, panel shown').toBeUndefined();
        let writes = 0;
        const watch = new MutationObserver((records) => { writes += records.length; });
        watch.observe(container, {attributes: true, attributeFilter: ['data-yt-collapsed']});
        hidePanel(); // Z
        await flush();
        expect(container.dataset.ytCollapsed, 'normal mode, Z').toBe('');
        container.append(document.createElement('span')); // another change under the container
        await flush();
        watch.disconnect();
        expect(writes, 'one write for one change').toBe(1);
        showPanel(); // Z again
        await flush();
        expect(container.dataset.ytCollapsed).toBeUndefined();
        container.dataset.ytFs = '';
        hidePanel();
        await flush();
        expect(container.dataset.ytCollapsed, 'full screen, Z').toBe('');
        stop();
        expect(container.dataset.ytCollapsed, 'stop clears it').toBeUndefined();
        showPanel();
        hidePanel();
        await flush();
        expect(container.dataset.ytCollapsed, 'nothing follows after stop').toBeUndefined();
    });

    it('is set at once when started in full screen with the panel shown', () => {
        const {container, showPanel} = page();
        showPanel();
        container.dataset.ytFs = '';
        const stop = syncYoutubeChrome(container, document);
        expect(html.dataset.flibYtFsPanel).toBe('');
        stop();
    });

    it('is removed when full screen ends', async () => {
        const {container, showPanel} = page();
        showPanel();
        container.dataset.ytFs = '';
        const stop = syncYoutubeChrome(container, document);
        delete container.dataset.ytFs;
        await flush();
        expect(html.dataset.flibYtFsPanel).toBeUndefined();
        expect(container.dataset.ytFsPanel).toBeUndefined();
        stop();
    });

    it('owns one stylesheet that hides .ytp-chrome-bottom under the attribute; stop removes it and the attribute', async () => {
        const {container, showPanel} = page();
        showPanel();
        container.dataset.ytFs = '';
        const stop = syncYoutubeChrome(container, document);
        const style = document.getElementById(FS_CHROME_STYLE_ID);
        expect(style?.tagName).toBe('STYLE');
        expect(style?.textContent).toContain('[data-flib-yt-fs-panel]');
        expect(style?.textContent).toContain('.ytp-chrome-bottom');
        expect(document.querySelectorAll(`#${FS_CHROME_STYLE_ID}`)).toHaveLength(1);
        stop();
        expect(document.getElementById(FS_CHROME_STYLE_ID)).toBeNull();
        expect(html.dataset.flibYtFsPanel).toBeUndefined();
        expect(container.dataset.ytFsPanel).toBeUndefined();
        // Nothing follows the container after stop.
        delete container.dataset.ytFs;
        container.dataset.ytFs = '';
        await flush();
        expect(html.dataset.flibYtFsPanel).toBeUndefined();
    });

    it('data-flib-yt-fs follows the full-screen flag alone, the panel shown or hidden by Z', async () => {
        const {container, showPanel, hidePanel} = page();
        const stop = syncYoutubeChrome(container, document);
        expect(html.dataset.flibYtFs).toBeUndefined();
        container.dataset.ytFs = '';
        await flush();
        expect(html.dataset.flibYtFs, 'full screen, no panel yet').toBe('');
        showPanel();
        await flush();
        expect(html.dataset.flibYtFs).toBe('');
        hidePanel(); // Z
        await flush();
        expect(html.dataset.flibYtFs, 'full screen, panel hidden by Z').toBe('');
        delete container.dataset.ytFs;
        await flush();
        expect(html.dataset.flibYtFs, 'full screen over').toBeUndefined();
        container.dataset.ytFs = '';
        await flush();
        expect(html.dataset.flibYtFs).toBe('');
        stop();
        expect(html.dataset.flibYtFs, 'stop clears it').toBeUndefined();
        delete container.dataset.ytFs;
        container.dataset.ytFs = '';
        await flush();
        expect(html.dataset.flibYtFs, 'nothing follows after stop').toBeUndefined();
    });

    it('is set at once when started in full screen without the panel', () => {
        const {container} = page();
        container.dataset.ytFs = '';
        const stop = syncYoutubeChrome(container, document);
        expect(html.dataset.flibYtFs).toBe('');
        expect(html.dataset.flibYtFsPanel).toBeUndefined();
        stop();
    });

    it('the stylesheet shows YouTube\'s #columns again under data-flib-yt-fs (YouTube hides it in full screen)', () => {
        const {container} = page();
        const stop = syncYoutubeChrome(container, document);
        expect(document.getElementById(FS_CHROME_STYLE_ID)?.textContent).toContain('html[data-flib-yt-fs] ytd-watch-flexy[fullscreen] #columns.ytd-watch-flexy { display: flex !important; }');
        stop();
    });

    it('a stylesheet left by a dead instance is replaced, not doubled', () => {
        const stale = document.createElement('style');
        stale.id = FS_CHROME_STYLE_ID;
        document.head.append(stale);
        const {container} = page();
        const stop = syncYoutubeChrome(container, document);
        expect(document.querySelectorAll(`#${FS_CHROME_STYLE_ID}`)).toHaveLength(1);
        stop();
        expect(document.getElementById(FS_CHROME_STYLE_ID)).toBeNull();
    });
});
