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
// The arithmetic of the timeline that fits under the player (spec «Дорожка помещается под плеером»), apart
// from fit.ts so that the copy can import it through a build patch (patches/index.mjs) without the layer's
// observers.

/** Below this the timeline is unreadable (owner, 2026-11-29): with less room the panel goes past the window's edge. */
export const FIT_FLOOR = 0.5;

/**
 * The scale of the timeline: the room it has over its natural (unscaled) height, never above 1 (no upscaling),
 * never below FIT_FLOOR. No natural height (nothing to scale) or no number: 1.
 * @param free The room for the scaled part, px.
 * @param natural Its unscaled height, px.
 */
export function fitScale(free: number, natural: number): number {
    if (!Number.isFinite(natural) || natural <= 0 || Number.isNaN(free)) { return 1; }
    return Math.min(1, Math.max(FIT_FLOOR, free / natural));
}

/**
 * How many viewport px one px of `el`'s own layout is: 1 normally, the CSS zoom of the fitted timeline
 * inside it. Under standardized CSS zoom (Chrome 128+, Firefox 126+) getBoundingClientRect() and pointer
 * clientX/clientY are viewport px, while offsetWidth and the px of inline styles are the element's own; code
 * that turns a pointer distance into a style length divides by this.
 * @param el
 */
export function localScale(el: Element | null | undefined): number {
    if (el === null || el === undefined || !('offsetWidth' in el)) { return 1; }
    const own = (el as HTMLElement).offsetWidth;
    if (!(own > 0)) { return 1; }
    const ratio = el.getBoundingClientRect().width / own;
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}
