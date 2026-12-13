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
// Full screen of the copy -> YouTube's own full screen. The copy's ⛶ button and F key call
// `requestFullscreen` on its own `.fs-root` (FullscreenContainer.tsx:83-101). The layer swallows that
// one call (a browser API, not site code) and asks the page-world bridge to press YouTube's own
// full screen button instead: <html> becomes the fullscreen element, so the player AND the panel
// (both inside it) stay visible. The promise never settles (see below). Element.prototype is patched
// in the extension's isolated world only: page scripts never see it, and every other element goes
// to the original method.

export type FullscreenRedirect = {
    /** The element the copy wants in full screen instead (`.fs-root` inside the layer's container). */
    isSource: (el: Element) => boolean,
    /** Toggles YouTube's full screen (the bridge command); called synchronously in the user's gesture. */
    request: () => void,
};

/**
 * @returns Undoes the patch (only if nobody patched over it since).
 */
export function installFullscreenRedirect(win: Window, {isSource, request}: FullscreenRedirect): () => void {
    const proto = (win as unknown as {Element: typeof Element}).Element.prototype;
    const original = proto.requestFullscreen;
    // No Fullscreen API: leave the copy's own fallback alone.
    if (typeof original !== 'function') { return () => { /* nothing installed */ }; }
    const had = Object.prototype.hasOwnProperty.call(proto, 'requestFullscreen');
    function requestFullscreen(this: Element, options?: FullscreenOptions): Promise<void> {
        if (!isSource(this)) { return original.call(this, options); }
        request();
        // Never settles, so the copy's catch (FullscreenContainer.tsx:91-93) cannot enter its pseudo
        // mode, which pushes onto YouTube's history (pushState, later history.back()). The copy
        // stays in mode 'off' and the next ⛶ / F simply asks again.
        return new Promise<void>(() => { /* never settles */ });
    }
    proto.requestFullscreen = requestFullscreen;
    return () => {
        if (proto.requestFullscreen !== requestFullscreen) { return; }
        if (had) {
            proto.requestFullscreen = original;
        } else {
            delete (proto as Partial<Element>).requestFullscreen;
        }
    };
}
