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
// stop() removes both attributes and the stylesheet (hide, another video, beta off: entry.tsx unmount).

export const FS_CHROME_STYLE_ID = 'flib-yt-fs-chrome';

const CSS = 'html[data-flib-yt-fs-panel] #movie_player .ytp-chrome-bottom { display: none !important; }';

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
    const clear = () => {
        delete html.dataset.flibYtFsPanel;
        delete container.dataset.ytFsPanel;
    };
    const update = () => {
        if (container.hasAttribute('data-yt-fs') && container.querySelector('[data-workspace-bar]') !== null) {
            html.dataset.flibYtFsPanel = '';
            container.dataset.ytFsPanel = '';
        } else {
            clear();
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
        style.remove();
    };
}
