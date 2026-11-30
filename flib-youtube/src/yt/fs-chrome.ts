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
// YouTube's own bottom bar (`.ytp-chrome-bottom`: progress bar and buttons) in YouTube's full screen. Our
// panel is pinned over the bottom of the video there (layer.css, `data-yt-fs`) and its progress strip does
// the bar's job, so the bar is hidden while the panel is shown; Z (the copy's timelineCollapsed) hides the
// panel and the bar comes back. "Panel shown" = the copy's timeline workspace is mounted
// (`[data-workspace-bar]` in the container).
//
// The state goes on <html> as `data-flib-yt-fs-panel`, read by one tiny stylesheet this module owns. It is a
// <style> element written here, not part of panel.css: the build scopes every rule of panel.css to the
// layer's nodes (dev/flib-css-scope.js), and this one names YouTube's nodes. The same state goes on the
// container as `data-yt-fs-panel` for layer.css (the rest of our panel goes when the workspace goes).
// In any mode, the container has `data-yt-collapsed` while the copy's page is there without its workspace (Z hid
// it; not while the copy is still loading): in normal mode
// layer.css then takes the whole panel under the player out of the flow (spec «Клавиша A ...», Z, owner
// 2026-11-30); in full screen the rules of `data-yt-fs-panel` already do it.
// stop() removes the attributes and the stylesheet (hide, another video, beta off: entry.tsx unmount).
//
// The same stylesheet keeps our container on screen in full screen. YouTube hides the page below the player
// there: `ytd-watch-flexy[fullscreen] #columns.ytd-watch-flexy { display: none; }` (measured on youtube.com,
// 2026-11-29), and our container sits in #primary-inner inside #columns, so the whole panel and the plates
// (which live in the container too) were display: none while `data-yt-fs` was set. While the container has
// `data-yt-fs` this module puts `data-flib-yt-fs` on <html>, whether the panel is shown or Z hid it (the
// plates need it either way), and the stylesheet gives #columns back its display. #columns then lies below
// the screen with no scroll (YouTube's body.no-scroll); our panel and the stage are fixed to the viewport
// (layer.css, stage.ts), so nothing else moves. YouTube's same rule for `[theater][i-max-theater-mode]` is
// not measured and not touched.

export const FS_CHROME_STYLE_ID = 'flib-yt-fs-chrome';

const CSS = [
    'html[data-flib-yt-fs-panel] #movie_player .ytp-chrome-bottom { display: none !important; }',
    'html[data-flib-yt-fs] ytd-watch-flexy[fullscreen] #columns.ytd-watch-flexy { display: flex !important; }',
].join('\n');

/**
 * @returns Stops following, removes the attributes and the stylesheet.
 */
export function syncYoutubeChrome(container: HTMLElement, doc: Document): () => void {
    const html = doc.documentElement;
    // A stylesheet left by a dead instance of the layer is replaced, never doubled.
    doc.getElementById(FS_CHROME_STYLE_ID)?.remove();
    const style = doc.createElement('style');
    style.id = FS_CHROME_STYLE_ID;
    style.textContent = CSS;
    (doc.head ?? html).append(style);
    const clearPanel = () => {
        delete html.dataset.flibYtFsPanel;
        delete container.dataset.ytFsPanel;
    };
    const clear = () => {
        delete html.dataset.flibYtFs;
        clearPanel();
    };
    const update = () => {
        const collapsed = container.querySelector('.player-page') !== null && container.querySelector('[data-workspace-bar]') === null;
        // Written only on a change (the menu's sheet watches the attribute).
        if (collapsed !== container.hasAttribute('data-yt-collapsed')) {
            if (collapsed) {
                container.dataset.ytCollapsed = '';
            } else {
                delete container.dataset.ytCollapsed;
            }
        }
        if (!container.hasAttribute('data-yt-fs')) {
            clear();
            return;
        }
        // Full screen: #columns stays shown whether or not the panel is (the plates live in the container too).
        html.dataset.flibYtFs = '';
        if (container.querySelector('[data-workspace-bar]') !== null) {
            html.dataset.flibYtFsPanel = '';
            container.dataset.ytFsPanel = '';
        } else {
            clearPanel();
        }
    };
    const win = doc.defaultView;
    const MO = win !== null ? win.MutationObserver : MutationObserver;
    const observer = new MO(update);
    // The flag (fs-flag.ts) on the container, the workspace anywhere under it.
    observer.observe(container, {attributes: true, attributeFilter: ['data-yt-fs'], childList: true, subtree: true});
    update();
    return () => {
        observer.disconnect();
        clear();
        delete container.dataset.ytCollapsed;
        style.remove();
    };
}
