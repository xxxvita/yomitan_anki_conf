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
// `data-yt-fs` on the layer's container while YouTube is in full screen with its player: the fullscreen
// element is <html> (or #movie_player itself), i.e. contains #movie_player. The layer's CSS reads the flag.

/**
 * @returns Stops tracking and removes the flag.
 */
export function trackYoutubeFullscreen(container: HTMLElement, doc: Document): () => void {
    const update = () => {
        const fs = doc.fullscreenElement;
        const player = doc.getElementById('movie_player');
        if (fs && player && fs.contains(player)) {
            container.dataset.ytFs = '';
        } else {
            delete container.dataset.ytFs;
        }
    };
    doc.addEventListener('fullscreenchange', update);
    update();
    return () => {
        doc.removeEventListener('fullscreenchange', update);
        delete container.dataset.ytFs;
    };
}
