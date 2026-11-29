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
// The timeline fits under the player (spec «Дорожка помещается под плеером», owner 2026-11-29), normal mode
// only. The copy's `.workspace-lift` (ruler, lanes with the cue boxes, button row) is scaled with CSS `zoom`
// so that the panel ends at the window's bottom edge when the page is at its top:
//   free  = window height - the player's bottom in page coordinates (scrolling changes neither);
//   fixed = what of the panel does not scale (the gap under the player, the route block, .player-page's
//           bottom padding ...) = the panel's height - the timeline's current visual height;
//   scale = fitScale(free - fixed, the timeline's natural height) (fit-math.ts: at most 1, at least 0.5).
//
// Why zoom and not transform: with zoom the timeline takes its scaled height in the flow (no wrapper sized from
// JS) and its `width: auto` still fills the panel, so the track keeps its visible width; it makes no stacking
// context and no containing block. The copy's timeline math reads pointer x against getBoundingClientRect()
// (both viewport px) and stays right; the sites that mix viewport px with layout px are patched
// (patches/index.mjs, localScale) or have the scale lifted (the shadowing card, below). offsetHeight of the
// zoomed element is its own, unscaled height: the natural height is read from it. It still depends on the scale
// through the timeline's own width (its transport row wraps), so compute() settles a fixed point per frame.
//
// The scale goes into `--flib-yt-fit` on the container, the panel's height into `--flib-yt-rail-h` and the
// collapsed menu's grid for that height into `--flib-yt-rail-rows` / `--flib-yt-rail-cols` (yt-rail.css), and `data-yt-fit` (set with the first computation)
// marks that both are kept; layer.css and
// yt-rail.css apply them only without `data-yt-fs` (full screen: as before). While the copy's shadowing card is
// shown the scale is 1: the card docks onto the bar with the bar's viewport rectangle while the bar reserves
// room for it in its own px.
//
// Recomputed on: a size change of #movie_player (window, theater, mini player), of the panel or of the timeline
// (rail, Z, route block, settings row), the timeline or the shadowing card appearing or going, the full-screen
// flag, theater attributes, window resize. Never on scroll. Observers only schedule one computation per frame,
// so a write never re-enters a ResizeObserver callback.
//
// Browsers whose CSS zoom does not behave as standardized (Chrome before 128) are probed once: there nothing is
// kept and the panel looks as before.
import {fitScale} from './fit-math';

export const FIT_ATTR = 'data-yt-fit';
export const FIT_PROP = '--flib-yt-fit';
export const RAIL_HEIGHT_PROP = '--flib-yt-rail-h';
export const RAIL_ROWS_PROP = '--flib-yt-rail-rows';
export const RAIL_COLS_PROP = '--flib-yt-rail-cols';
/** The room for the expanded menu over the video: from the player's top to the panel's top, px. */
export const RAIL_ROOM_PROP = '--flib-yt-rail-room';
/** The height of one cell of the collapsed menu (player-v2.css: 44 px items); yt-rail.css uses the same. */
export const RAIL_CELL_HEIGHT = 44;
const RAIL = '[data-testid="left-rail"]';
const RAIL_ITEMS = ':scope > .pl-brand, :scope > .pl-nav > *, :scope > .pl-collapse';

const FS_FLAG = 'data-yt-fs';
const MAIN = '.player-main';
const LIFT = '.workspace-lift';
const SHADOW_CARD = '[data-testid="shadow-card"]';
const WATCH_ATTRIBUTES = ['theater', 'fullscreen', 'full-bleed-player'];

const probed = new WeakMap<Document, boolean>();

/**
 * Whether CSS zoom behaves as standardized in this document: a zoomed box reports its viewport size through
 * getBoundingClientRect() and its own size through offsetWidth.
 * @param doc
 */
export function standardZoom(doc: Document): boolean {
    const known = probed.get(doc);
    if (known !== undefined) { return known; }
    let ok = false;
    const host = doc.body ?? doc.documentElement;
    const el = doc.createElement('div');
    el.style.cssText = 'position:absolute;left:-10000px;top:0;width:200px;height:10px;zoom:0.5;visibility:hidden;pointer-events:none';
    try {
        host.append(el);
        const r = el.getBoundingClientRect();
        ok = el.offsetWidth === 200 && Math.abs(r.width - 100) < 0.5;
    } catch {
        ok = false;
    } finally {
        el.remove();
    }
    probed.set(doc, ok);
    return ok;
}

/**
 * The collapsed menu laid out in `height`: as many 44 px rows as fit (at least one), the columns its `items` need.
 * @param height px
 * @param items
 */
export function railGrid(height: number, items: number): {rows: number, cols: number} {
    const n = Math.max(1, Math.floor(items));
    const rows = Math.min(n, Math.max(1, Math.floor((Number.isFinite(height) ? height : 0) / RAIL_CELL_HEIGHT)));
    return {rows, cols: Math.ceil(n / rows)};
}

/**
 * One state of the fit: the timeline's scale and the collapsed menu's grid. The panel's height is not part of
 * it: it is measured, and the grid is derived from it.
 */
export type Fit = {scale: number, rows: number, cols: number};

/** Passes per frame to settle the fixed point (a 2-cycle is found in three). */
const MAX_PASSES = 5;
/** Below this two scales are the same state (the written value has 4 decimals). */
const SCALE_EPSILON = 0.0005;

function sameFit(a: Fit, b: Fit): boolean {
    return Math.abs(a.scale - b.scale) < SCALE_EPSILON && a.rows === b.rows && a.cols === b.cols;
}

/** The cycle's member with the lowest scale; among equal scales the one with fewer rows (more columns). */
function lowest(fits: readonly Fit[]): Fit | null {
    let low: Fit | null = null;
    for (const f of fits) {
        if (low === null || f.scale < low.scale - SCALE_EPSILON || (Math.abs(f.scale - low.scale) < SCALE_EPSILON && f.rows < low.rows)) { low = f; }
    }
    return low;
}

/**
 * The first phase of a computation: from `start`, each pass applies the candidate the panel asks for and
 * measures again. Settled: a measurement under the current state asks for it again. A candidate seen before
 * closes a cycle, and running out of passes ends the same way: the lowest scale seen wins (its grid is fitted
 * to the real height afterwards). The last candidate alone would be a scale computed under the previous layout
 * and never checked under its own, which can put the panel past the window's edge.
 * @param start The state written before (null: none).
 * @param propose What a measurement under `current` asks for (the height predicted for it).
 * @param apply Writes a state; height null: the panel's real height.
 * @param passes
 */
export function settleScale(
    start: Fit | null,
    propose: (current: Fit | null) => {fit: Fit, height: number},
    apply: (fit: Fit, height: number | null) => void,
    passes: number = MAX_PASSES,
): {state: Fit | null, settled: boolean} {
    let current = start;
    const seen: Fit[] = [];
    for (let pass = 0; pass < passes; pass++) {
        const next = propose(current);
        if (current !== null && sameFit(next.fit, current)) { return {state: current, settled: true}; }
        const at = seen.findIndex((f) => sameFit(f, next.fit));
        if (at >= 0) {
            const low = lowest(seen.slice(at));
            if (low !== null && low !== current) { apply(low, null); current = low; }
            return {state: current, settled: false};
        }
        seen.push(next.fit);
        apply(next.fit, next.height);
        current = next.fit;
    }
    // Out of passes without a repeat.
    const low = lowest(seen);
    if (low !== null && low !== current) { apply(low, null); current = low; }
    return {state: current, settled: false};
}

export type FitOptions = {
    /** Default: standardZoom(doc). */
    zoomWorks?: boolean,
};

/**
 * Keeps the timeline of the panel in `container` fitted under YouTube's player.
 * @returns stop(): the observers go, the attribute and the properties are removed.
 */
export function startFit(container: HTMLElement, doc: Document, options: FitOptions = {}): () => void {
    const win = doc.defaultView;
    if (win === null || !(options.zoomWorks ?? standardZoom(doc))) { return () => { /* not kept */ }; }
    const view: Window = win; // narrowed for compute(), a hoisted function
    let stopped = false;
    let raf = 0;
    /** The state last written (null: none yet). */
    let applied: Fit | null = null;
    let player: Element | null = null;
    let main: Element | null = null;
    let lift: Element | null = null;
    let shadow = false;

    const schedule = () => {
        if (stopped || raf !== 0) { return; }
        raf = win.requestAnimationFrame(compute);
    };
    const resize = new win.ResizeObserver(schedule);
    const follow = (node: Element | null, observed: Element | null): Element | null => {
        if (node !== observed) {
            if (observed !== null) { resize.unobserve(observed); }
            if (node !== null) { resize.observe(node); }
        }
        return node;
    };
    /** @returns Whether anything the computation reads was replaced. */
    const bind = (): boolean => {
        const nextShadow = container.querySelector(SHADOW_CARD) !== null;
        const before = [player, main, lift];
        player = follow(doc.getElementById('movie_player'), player);
        main = follow(container.querySelector(MAIN), main);
        lift = follow(container.querySelector(LIFT), lift);
        const changed = nextShadow !== shadow || before[0] !== player || before[1] !== main || before[2] !== lift;
        shadow = nextShadow;
        return changed;
    };

    /**
     * What a measurement of the panel as it is laid out now (under `current`) asks for. When the scale stays,
     * the grid comes from the panel's real height; when it changes, from the height predicted for the new
     * scale (it is checked by the next pass, measured under that state).
     */
    const candidate = (p: Element, m: Element, current: Fit | null): {fit: Fit, height: number} => {
        const liftEl = lift as HTMLElement | null;
        // The zoomed timeline's own height: unscaled, but it depends on its own width (visual width / scale),
        // because the copy's transport row wraps (WorkspacePanelThemed flexWrap) - see compute().
        const natural = liftEl !== null ? liftEl.offsetHeight : 0;
        const liftVisual = liftEl !== null ? liftEl.getBoundingClientRect().height : 0;
        const pr = p.getBoundingClientRect();
        const mr = m.getBoundingClientRect();
        const unscaled = mr.height - liftVisual; // the panel without its timeline
        const free = view.innerHeight - (pr.bottom + view.scrollY);
        const wanted = shadow ? 1 : fitScale(free - (mr.top - pr.bottom) - unscaled, natural);
        const keep = current !== null && Math.abs(wanted - current.scale) < SCALE_EPSILON;
        const scale = keep ? current.scale : wanted;
        const height = keep ? mr.height : unscaled + natural * scale;
        return {fit: {scale, ...railGrid(height, railItems())}, height};
    };
    const railItems = (): number => {
        const rail = container.querySelector(RAIL);
        return rail !== null ? rail.querySelectorAll(RAIL_ITEMS).length : 0;
    };
    /** Writes only what differs (a write that changes nothing would still be a style mutation). */
    const write = (f: Fit, height: number) => {
        const st = container.style;
        const set = (name: string, value: string) => { if (st.getPropertyValue(name) !== value) { st.setProperty(name, value); } };
        set(FIT_PROP, String(Math.round(f.scale * 10000) / 10000));
        set(RAIL_HEIGHT_PROP, `${Math.round(height * 100) / 100}px`);
        set(RAIL_ROWS_PROP, String(f.rows));
        set(RAIL_COLS_PROP, String(f.cols));
    };

    // The fixed point is settled inside one frame. The natural height depends on the scale (the transport row
    // wraps when the zoomed timeline's own width is small) and on the menu's grid (it takes the timeline's
    // width), so one measurement can ask for a state under which the next asks back for the first: a 2-cycle
    // that a write per frame would repeat forever (stand: 800-825 px tall windows at 1440 wide). Each pass
    // applies the candidate and forces layout by measuring again; the state is settled when a measurement
    // under it asks for the same scale and for the grid of the real height. A candidate seen before closes a
    // cycle: the lowest scale of the cycle wins (the larger natural height: the panel never overflows), and its
    // grid is then fitted to the real height with the scale held, by the same rule (a grid cycle keeps the
    // fewer rows: more columns narrow the timeline, which only makes the panel taller, so they still fit).
    // The intermediate writes of a frame are never painted nor seen by a ResizeObserver (it compares the final
    // size with the last one it reported), and the same inputs always end in the same state, so a recomputation
    // caused by our own final write ends on the same values. That recomputation is not free: under a state
    // settled by the fixed-point rule one measurement confirms it, but under a cycle's state it explores the
    // cycle again (in the 800-825 px band about 7 writes and forced layouts within the frame) before it ends
    // on the same values, unpainted and unseen by ResizeObserver.
    function compute(): void {
        raf = 0;
        if (stopped) { return; }
        bind();
        // Full screen: the CSS of the fit is off; leaving it changes the flag and the player's size (recomputed).
        if (container.hasAttribute(FS_FLAG) || player === null || main === null) { return; }
        // The attribute switches the panel's layout to the fitted one (the menu stops setting the panel's height);
        // set before the first measurement, in the same frame, so the unfitted layout is never measured or painted.
        if (!container.hasAttribute(FIT_ATTR)) { container.setAttribute(FIT_ATTR, ''); }
        const result = settleScale(applied, (cur) => candidate(player as Element, main as Element, cur), (fit, height) => {
            write(fit, height ?? (main as Element).getBoundingClientRect().height);
        });
        let current = result.state;
        const settled = result.settled;
        if (current === null) { return; }
        if (!settled) {
            // A cycle or no convergence: the scale is held, the grid follows the real height until it is stable.
            const grids: Fit[] = [];
            for (let pass = 0; pass < MAX_PASSES; pass++) {
                const fit: Fit = {scale: current.scale, ...railGrid(main.getBoundingClientRect().height, railItems())};
                if (sameFit(fit, current)) { break; }
                const at = grids.findIndex((f) => sameFit(f, fit));
                const pick: Fit = at >= 0 ? (lowest([...grids.slice(at), current]) ?? fit) : fit;
                grids.push(fit);
                write(pick, main.getBoundingClientRect().height);
                current = pick;
                if (at >= 0) { break; }
            }
        }
        applied = current;
        // The menu's box takes the panel's real height.
        const m = main.getBoundingClientRect();
        write(current, m.height);
        // Scroll-independent (both edges move with the page); the expanded menu never changes it.
        const room = `${Math.max(0, Math.round(m.top - player.getBoundingClientRect().top))}px`;
        if (container.style.getPropertyValue(RAIL_ROOM_PROP) !== room) { container.style.setProperty(RAIL_ROOM_PROP, room); }
    }

    const MO = win.MutationObserver;
    // The panel's nodes come and go with React (the timeline with Z, the shadowing card); only a replaced node
    // schedules work, so the plates changing with every cue cost three lookups.
    const tree = new MO((records) => {
        if (records.some((r) => r.type === 'attributes')) {
            bind();
            schedule();
        } else if (bind()) {
            schedule();
        }
    });
    tree.observe(container, {childList: true, subtree: true, attributes: true, attributeFilter: [FS_FLAG]});
    const watch = new MO(schedule);
    const flexy = doc.querySelector('ytd-watch-flexy');
    if (flexy !== null) { watch.observe(flexy, {attributes: true, attributeFilter: WATCH_ATTRIBUTES}); }
    win.addEventListener('resize', schedule, {passive: true});
    bind();
    compute();

    return () => {
        stopped = true;
        resize.disconnect();
        tree.disconnect();
        watch.disconnect();
        win.removeEventListener('resize', schedule);
        if (raf !== 0) { win.cancelAnimationFrame(raf); }
        container.removeAttribute(FIT_ATTR);
        container.style.removeProperty(FIT_PROP);
        container.style.removeProperty(RAIL_HEIGHT_PROP);
        container.style.removeProperty(RAIL_ROWS_PROP);
        container.style.removeProperty(RAIL_COLS_PROP);
        container.style.removeProperty(RAIL_ROOM_PROP);
    };
}
