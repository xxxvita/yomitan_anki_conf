/*
 * Copyright (C) 2026  Flib-club Authors (fork of Yomitan)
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

import {getFlibErrorCode} from '../comm/flib-gateway-client.js';
import {currentRouteVideoId} from '../data/flib-route-clip.js';
import {isYoutubeSender} from './flib-youtube-proxy.js';

/*
 * «Мой маршрут» панели на youtube.com. Маршрут читается здесь, в фоне, личным ключом расширения через
 * шлюз (GET /v1/route/state): у страницы YouTube нет ни ключа, ни cookie сайта. Странице уходит
 * только вид ответа, не состояние маршрута:
 *   {kind: 'clip', videoId} — текущий ролик маршрута с YouTube;
 *   {kind: 'site'}          — нет ключа, ключ не годится (401/403), ось маршрута выключена (404),
 *                             маршрут не начат или текущий ролик не с YouTube;
 *   {kind: 'error'}         — сеть, таймаут, 5xx и прочее временное.
 * Правила: бета включена, отправитель — https://www.youtube.com (isYoutubeSender).
 */

/** @typedef {{kind: 'clip', videoId: string} | {kind: 'site'} | {kind: 'error'}} RouteClipAnswer */

/**
 * @param {unknown} error
 * @returns {boolean} Ответ шлюза значит «идите на сайт», а не «попробуйте позже».
 */
function isSiteError(error) {
    const code = getFlibErrorCode(error);
    if (code === 'flib_key_missing' || code === 'flib_key_invalid') { return true; }
    const status = /** @type {{status?: unknown}} */ (/** @type {{data?: unknown}} */ (error)?.data ?? {}).status;
    return status === 401 || status === 403 || status === 404;
}

export class FlibYoutubeRoute {
    /**
     * @param {{gateway: {getRouteState: (options?: {signal?: AbortSignal}) => Promise<unknown>}, isEnabled: () => boolean}} details
     */
    constructor({gateway, isEnabled}) {
        /** @type {{getRouteState: (options?: {signal?: AbortSignal}) => Promise<unknown>}} */
        this._gateway = gateway;
        /** @type {() => boolean} */
        this._isEnabled = isEnabled;
    }

    /**
     * @param {{url?: string}|undefined} sender
     * @returns {Promise<RouteClipAnswer>}
     * @throws {Error} Бета выключена или отправитель не youtube.com.
     */
    async getClip(sender) {
        if (!this._isEnabled()) { throw new Error('flibYoutubeRouteClip: the beta is off'); }
        if (!isYoutubeSender(sender?.url)) { throw new Error('flibYoutubeRouteClip: sender is not https://www.youtube.com'); }
        /** @type {unknown} */
        let state;
        try {
            state = await this._gateway.getRouteState();
        } catch (e) {
            return isSiteError(e) ? {kind: 'site'} : {kind: 'error'};
        }
        const videoId = currentRouteVideoId(state);
        return videoId === null ? {kind: 'site'} : {kind: 'clip', videoId};
    }
}
