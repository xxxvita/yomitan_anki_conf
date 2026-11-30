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

const YOUTUBE_PUZZLE = /^youtube::([\w-]{11})$/;
const PLANNED_DAY_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Текущий ролик маршрута из тела `GET /v1/route/state` шлюза: правило BFF сайта (cabinet_route_view.go,
 * parseView + цикл CurrentPuzzleID): день без даты `YYYY-MM-DD` — не день; в `view.planned_day.clips` (порядок шлюза) текущий — ПОСЛЕДНИЙ
 * элемент с `delivered === true`. Это YouTube-ролик, только если его `puzzle_id` — `youtube::<id>`.
 * @param {unknown} state Разобранное тело ответа (любое значение: мусор даёт null).
 * @returns {?string} Id ролика YouTube; null — нет дня, нет выданного ролика или он не с YouTube.
 */
export function currentRouteVideoId(state) {
    const view = asRecord(asRecord(state)?.view);
    const day = asRecord(view?.planned_day);
    // As Go's parseView: a planned day whose date is not YYYY-MM-DD is no day.
    if (typeof day?.date !== 'string' || !PLANNED_DAY_DATE.test(day.date)) { return null; }
    const clips = day.clips;
    if (!Array.isArray(clips)) { return null; }
    /** @type {?string} */
    let current = null;
    for (const clip of clips) {
        const record = asRecord(clip);
        if (record === null || typeof record.puzzle_id !== 'string' || record.puzzle_id === '') { continue; }
        if (record.delivered === true) { current = record.puzzle_id; }
    }
    if (current === null) { return null; }
    const match = YOUTUBE_PUZZLE.exec(current);
    return match === null ? null : match[1];
}

/**
 * @param {unknown} value
 * @returns {?Record<string, unknown>}
 */
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : null;
}
