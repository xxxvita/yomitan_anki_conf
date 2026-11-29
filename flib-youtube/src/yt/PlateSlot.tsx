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
// The EN/RU plates of the YouTube panel (patches/index.mjs wraps the copy's two plates in <YtPlateSlot>).
// Normal mode: the slot renders them in place with no wrapper, so the copy places them in the stage's .overlay
// over the video and drags them exactly as on the site (spec «Правка по живой проверке (2026-11-29)»: our
// subtitles live only over the picture, never in the panel). In YouTube's full screen (`data-yt-fs` on
// #flib-yt-root, fs-flag.ts) they go into a stack (one column, EN above RU) held at the bottom of the overlay:
// the stage ends at the top of our panel there (stage.ts), so the plates sit just above it and never overlap
// each other. The copy's drag is off in full screen only.
import {useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject} from 'react';
import './plates.css';

type SubtitleMode = 'l2' | 'l2l1' | 'hidden';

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
 * In YouTube's full screen the plates in a stack; otherwise in place, as the copy renders them.
 */
export function YtPlateSlot({children, mode = 'l2l1'}: {children?: ReactNode, mode?: SubtitleMode}) {
    const fullscreen = useSyncExternalStore(subscribeFs, getFs, () => false);
    if (fullscreen) { return <YtPlateStack mode={mode}>{children}</YtPlateStack>; }
    return <>{children}</>;
}
