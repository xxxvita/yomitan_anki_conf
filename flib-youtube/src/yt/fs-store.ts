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
// YouTube's full screen as React state, for the copy's components the panel build changes by mode (the plates'
// slot, PlateSlot.tsx; the cue boxes' theme, the WorkspacePanel patch in patches/index.mjs). The source is the
// layer's own flag, `data-yt-fs` on #flib-yt-root (fs-flag.ts), the same one every CSS rule of the modes reads, so
// the components and the CSS switch together.
//
// One pair of observers serves every subscriber (they are made on the first subscription and dropped with the
// last): the tree observer watches the whole YouTube document (the root node can be replaced when the layer is
// hidden and shown again) and must not run once per component.
import {useSyncExternalStore} from 'react';

const ROOT_ID = 'flib-yt-root';
const FS_FLAG = 'data-yt-fs';
const COMPACT_FLAG = 'data-yt-compact';

const listeners = new Set<() => void>();
let stopObserving: (() => void) | null = null;

function notify(): void {
    for (const listener of [...listeners]) { listener(); }
}

function observe(): () => void {
    let watched: HTMLElement | null = null;
    const attributes = new MutationObserver(notify);
    const attach = () => {
        const root = document.getElementById(ROOT_ID);
        if (root === watched) { return; }
        attributes.disconnect();
        watched = root;
        if (root !== null) { attributes.observe(root, {attributes: true, attributeFilter: [FS_FLAG, COMPACT_FLAG]}); }
        notify();
    };
    const tree = new MutationObserver(attach);
    tree.observe(document.documentElement, {childList: true, subtree: true});
    attach();
    return () => {
        tree.disconnect();
        attributes.disconnect();
    };
}

/**
 * useSyncExternalStore's subscribe: `listener` is called when the flag may have changed.
 * @param listener
 * @returns Unsubscribes.
 */
export function subscribeYtFullscreen(listener: () => void): () => void {
    listeners.add(listener);
    if (stopObserving === null) { stopObserving = observe(); }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && stopObserving !== null) {
            stopObserving();
            stopObserving = null;
        }
    };
}

/**
 * @returns Whether YouTube is in full screen with its player now (`data-yt-fs` on the layer's root).
 */
export function isYtFullscreen(): boolean {
    return document.getElementById(ROOT_ID)?.hasAttribute(FS_FLAG) === true;
}

/**
 * @returns Whether YouTube is in full screen with its player; the component re-renders when that changes.
 */
export function useYtFullscreen(): boolean {
    return useSyncExternalStore(subscribeYtFullscreen, isYtFullscreen, () => false);
}

/** Small videos reuse the full-screen plate stack without switching the timeline to full screen. */
export function useStackedPlates(): boolean {
    return useSyncExternalStore(subscribeYtFullscreen, () => {
        const root = document.getElementById(ROOT_ID);
        return root !== null && (root.hasAttribute(FS_FLAG) || root.hasAttribute(COMPACT_FLAG));
    }, () => false);
}
