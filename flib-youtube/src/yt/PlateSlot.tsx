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
// renders them, in the stage's .overlay over the video, inside a stack (the same column, EN above RU) held
// at the bottom of the overlay: the stage ends at the top of our panel there (stage.ts), so the plates sit
// just above it and never overlap each other. The copy's drag is off in both (spec «Решения строителя»).
import {useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject} from 'react';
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

// `data-yt-fs` lives on #flib-yt-root (fs-flag.ts). The layer creates the container before it mounts the
// copy, but the node can be replaced (the layer is hidden and shown again): the observer therefore watches
// the document for the root's arrival or replacement and re-attaches its attribute observer to the new node.
function subscribeFs(listener: () => void): () => void {
    let watched: HTMLElement | null = null;
    const attributes = new MutationObserver(listener);
    const attach = () => {
        const root = findRoot();
        if (root === watched) { return; }
        attributes.disconnect();
        watched = root;
        if (root !== null) { attributes.observe(root, {attributes: true, attributeFilter: ['data-yt-fs']}); }
        listener();
    };
    const tree = new MutationObserver(attach);
    tree.observe(document.documentElement, {childList: true, subtree: true});
    attach();
    return () => { tree.disconnect(); attributes.disconnect(); };
}

function getFs(): boolean {
    return findRoot()?.hasAttribute('data-yt-fs') === true;
}

function stop(event: {stopPropagation: () => void}): void {
    event.stopPropagation();
}

/** Native capture listener on a node that holds the plates: the copy's drag (onMouseDown) never starts. */
function useNoDrag(): RefObject<HTMLDivElement> {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const node = ref.current;
        if (node === null) { return; }
        node.addEventListener('mousedown', stop, true);
        return () => { node.removeEventListener('mousedown', stop, true); };
    }, []);
    return ref;
}

/**
 * Full screen: the plates in place, in one column at the bottom of the stage's .overlay (plates.css).
 */
function YtPlateStack({children, mode}: {children?: ReactNode, mode: SubtitleMode}) {
    const ref = useNoDrag();
    return (
        <div ref={ref} className="flib-yt-plates-fs" data-testid="yt-plate-stack" data-sub-mode={mode}>{children}</div>
    );
}

/**
 * The band under the player the plates are shown in.
 */
export function YtPlateBand() {
    const ref = useRef<HTMLDivElement | null>(null);
    // Registered once per mount (a callback ref would be called again by every re-render of the page).
    // The plates are React children of the slot, not of the band, so React's own capture prop below never
    // sees their events (React bubbles through its tree); the native capture listener on the node does.
    useLayoutEffect(() => {
        const node = ref.current;
        if (node === null) { return; }
        node.addEventListener('mousedown', stop, true);
        setBand(node);
        return () => {
            node.removeEventListener('mousedown', stop, true);
            if (getBand() === node) { setBand(null); }
        };
    }, []);
    return (
        <div ref={ref} className="flib-yt-plates" data-testid="yt-plate-band" onMouseDownCapture={stop} />
    );
}

/**
 * Renders the plates into the band; in YouTube's full screen in place in a stack; without a band in place.
 */
export function YtPlateSlot({children, mode = 'l2l1'}: {children?: ReactNode, mode?: SubtitleMode}) {
    const fullscreen = useSyncExternalStore(subscribeFs, getFs, () => false);
    const band = useSyncExternalStore(subscribeBand, getBand, () => null);
    // The band reserves the height of the lines the mode shows (plates.css reads data-sub-mode).
    useLayoutEffect(() => {
        if (band === null) { return; }
        band.dataset.subMode = mode;
    }, [band, mode]);
    if (fullscreen) { return <YtPlateStack mode={mode}>{children}</YtPlateStack>; }
    if (band !== null) { return createPortal(children, band); }
    return <>{children}</>;
}
