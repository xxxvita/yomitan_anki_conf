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
// «Мой маршрут» of the YouTube panel. The route is read by the background (action flibYoutubeRouteClip,
// the extension's personal key through the gateway); the page only learns the kind of the answer.
// The layer's entry installs the deps (`installMyRoute`); YtRail reads them (`getMyRoute`) and calls
// `openMyRoute`, so no patch of the copy's PlayerPage is needed.
import {YOUTUBE_ORIGIN} from '../constants';

export type RouteClipAnswer = {kind: 'clip', videoId: string} | {kind: 'site'} | {kind: 'error'};
export type MyRouteResult = 'navigated' | 'same' | 'site' | 'error';

export type MyRouteDeps = {
    /** The video of this tab; null when it is not a watch page. */
    currentVideoId: string | null,
    fetchClip: () => Promise<RouteClipAnswer>,
    /** A full load of the URL in this tab (`location.assign`): the layer remounts cleanly. */
    go: (url: string) => void,
    /** Opens a site path in a new tab. */
    openSite: (path: string) => void,
};

const VIDEO_ID = /^[\w-]{11}$/;

export async function openMyRoute(deps: MyRouteDeps): Promise<MyRouteResult> {
    let answer: RouteClipAnswer;
    try {
        answer = await deps.fetchClip();
    } catch {
        return 'error';
    }
    switch (answer?.kind) {
        case 'clip':
            if (typeof answer.videoId !== 'string' || !VIDEO_ID.test(answer.videoId)) { return 'error'; }
            if (answer.videoId === deps.currentVideoId) { return 'same'; }
            deps.go(`${YOUTUBE_ORIGIN}/watch?v=${answer.videoId}`);
            return 'navigated';
        case 'site':
            deps.openSite('/app/route');
            return 'site';
        default:
            return 'error';
    }
}

let installed: MyRouteDeps | null = null;

/** Installs (or, with null, removes) the deps `YtRail` uses; the layer's entry owns them. */
export function installMyRoute(deps: MyRouteDeps | null): void { installed = deps; }

export function getMyRoute(): MyRouteDeps | null { return installed; }
