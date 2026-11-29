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
// zoomed element is its own, unscaled height: the natural height is read from it, with no feedback from the
// current scale.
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
    let lastScale = Number.NaN;
    let lastHeight = Number.NaN;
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

    function compute(): void {
        raf = 0;
        if (stopped) { return; }
        bind();
        // Full screen: the CSS of the fit is off; leaving it changes the flag and the player's size (recomputed).
        if (container.hasAttribute(FS_FLAG) || player === null || main === null) { return; }
        // The attribute switches the panel's layout to the fitted one (the menu stops setting the panel's height);
        // set before the first measurement, in the same frame, so the unfitted layout is never measured or painted.
        if (!container.hasAttribute(FIT_ATTR)) { container.setAttribute(FIT_ATTR, ''); }
        const liftEl = lift as HTMLElement | null;
        const natural = liftEl !== null ? liftEl.offsetHeight : 0;
        const liftVisual = liftEl !== null ? liftEl.getBoundingClientRect().height : 0;
        const p = player.getBoundingClientRect();
        const m = main.getBoundingClientRect();
        const unscaled = m.height - liftVisual; // the panel without its timeline
        const fixed = (m.top - p.bottom) + unscaled;
        const free = view.innerHeight - (p.bottom + view.scrollY);
        const scale = shadow ? 1 : fitScale(free - fixed, natural);
        const height = unscaled + natural * scale;
        const s = container.style;
        if (!(Math.abs(scale - lastScale) < 0.0005)) {
            lastScale = scale;
            s.setProperty(FIT_PROP, String(Math.round(scale * 10000) / 10000));
        }
        if (!(Math.abs(height - lastHeight) < 0.5)) {
            lastHeight = height;
            s.setProperty(RAIL_HEIGHT_PROP, `${Math.round(height * 100) / 100}px`);
        }
        // The collapsed menu's grid, given in rows and columns: a column-flow grid does not count the columns it
        // wraps into when its width is measured (Chrome: as many columns as items).
        const rail = container.querySelector(RAIL);
        const items = rail !== null ? rail.querySelectorAll(RAIL_ITEMS).length : 0;
        const {rows, cols} = railGrid(height, items);
        if (s.getPropertyValue(RAIL_ROWS_PROP) !== String(rows)) { s.setProperty(RAIL_ROWS_PROP, String(rows)); }
        if (s.getPropertyValue(RAIL_COLS_PROP) !== String(cols)) { s.setProperty(RAIL_COLS_PROP, String(cols)); }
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
    };
}
