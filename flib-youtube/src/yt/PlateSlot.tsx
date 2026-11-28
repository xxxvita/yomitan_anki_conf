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
// The EN/RU plates of the YouTube panel in normal mode (patches/index.mjs wraps the copy's two plates in
// <YtPlateSlot> and renders <YtPlateBand/> after PlayerRoot). Normal mode: the plates are portaled into
// the band under the player, so they never cover YouTube's video. In YouTube's full screen
// (`data-yt-fs` on #flib-yt-root, fs-flag.ts) the band is not shown and the plates stay where the copy
// renders them, in the stage's .overlay over the video.
import {useLayoutEffect, useSyncExternalStore, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import './plates.css';

type SubtitleMode = 'l2' | 'l2l1' | 'hidden';

// The band node, registered by YtPlateBand (a module store: the slot sits in another subtree).
let bandNode: HTMLElement | null = null;
const bandListeners = new Set<() => void>();

function setBand(node: HTMLElement | null): void {
    if (bandNode === node) { return; }
    bandNode = node;
    for (const listener of [...bandListeners]) { listener(); }
}

function subscribeBand(listener: () => void): () => void {
    bandListeners.add(listener);
    return () => { bandListeners.delete(listener); };
}

function getBand(): HTMLElement | null {
    return bandNode;
}

function findRoot(): HTMLElement | null {
    return document.getElementById('flib-yt-root');
}

function subscribeFs(listener: () => void): () => void {
    const root = findRoot();
    if (root === null) { return () => {}; }
    const observer = new MutationObserver(listener);
    observer.observe(root, {attributes: true, attributeFilter: ['data-yt-fs']});
    return () => { observer.disconnect(); };
}

function getFs(): boolean {
    return findRoot()?.hasAttribute('data-yt-fs') === true;
}

function stop(event: {stopPropagation: () => void}): void {
    event.stopPropagation();
}

/**
 * The band under the player the plates are shown in.
 */
export function YtPlateBand() {
    const ref = (node: HTMLDivElement | null) => {
        setBand(node);
        if (node !== null) { node.addEventListener('mousedown', stop, true); }
    };
    // The plates are React children of the slot, not of the band, so React's own capture prop below never
    // sees their events (React bubbles through its tree); the native capture listener on the node does.
    return (
        <div ref={ref} className="flib-yt-plates" data-testid="yt-plate-band" onMouseDownCapture={stop} />
    );
}

/**
 * Renders the plates into the band; in YouTube's full screen, or without a band, in place.
 */
export function YtPlateSlot({children, mode = 'l2l1'}: {children?: ReactNode, mode?: SubtitleMode}) {
    const fullscreen = useSyncExternalStore(subscribeFs, getFs, () => false);
    const band = useSyncExternalStore(subscribeBand, getBand, () => null);
    // The band reserves the height of the lines the mode shows (plates.css reads data-sub-mode).
    useLayoutEffect(() => {
        if (band === null) { return; }
        band.dataset.subMode = mode;
    }, [band, mode]);
    if (!fullscreen && band !== null) { return createPortal(children, band); }
    return <>{children}</>;
}
