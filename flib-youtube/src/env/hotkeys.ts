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
// Hotkeys of the copied player win over YouTube's while the panel is shown (spec §3 item 10).
//
// The copy listens for keys on `document` and `window`, in both phases (useHotkeys.ts:157,
// WorkspacePanelThemed.tsx:404/427, useTrackSelection.ts:29-31, TranslateMenu.tsx:26,
// RegionMenu.tsx:22, TrackCombo.tsx:126, FullscreenContainer.tsx:73, LeftRail.tsx:86), and React
// listens on its root and portal containers (the copy's onKeyDown props). YouTube listens on nodes
// of the same DOM. Stopping the event anywhere would starve the copy as well, so:
//
// 1. The key gate (installKeyGate) is the FIRST keydown/keyup/keypress listener on `window` in the
//    capture phase: keys.js, a tiny script of the extension's isolated world registered at
//    `document_start`, installs it before any page script runs. Nothing in a DOM dispatch comes
//    before the first window-capture listener, so no YouTube listener - window or document, capture
//    or bubble - can precede it.
// 2. The gate also replaces `addEventListener` / `removeEventListener` of `window` and `document`
//    (own properties, in the isolated world only: page scripts have their own wrappers of these
//    nodes and never see them; the copy's react-dom root and portal nodes are added with track()).
//    Every key listener of the extension's world is still registered with the DOM as it was given
//    (the copy's behind a thin wrapper, for F below), and also noted in a registry.
// 3. On a panel key (isPanelKey: the copy's own guards) while the panel is shown and the focus is
//    not in a text field, the arbiter stops the event right there (stopImmediatePropagation - the
//    page never sees it) and replays it to the registry along the event's path, in DOM order:
//    capture listeners from window inwards, then bubble listeners from the target outwards;
//    stopPropagation ends the path after the current node, stopImmediatePropagation at once;
//    preventDefault acts on the real event (the default action - page scroll, button activation -
//    is still the browser's to skip). The copy thus receives the same event object as on the site:
//    target, key, modifiers, defaultPrevented, document.activeElement. Only currentTarget and
//    eventPhase are window/capture during the replay; nothing in the copy reads them.
//    A panel key typed into a field of a shadow root (another extension's overlay) is not intercepted and the
//    copy's listeners skip it too (isShadowTyping): the copy would see only the host and take the key.
// Any other key passes untouched to every listener of both worlds, with one exception: a plain F
// (keydown/keyup, no modifiers) while the panel is mounted is YouTube's full screen alone. It is not
// intercepted, and listeners the extension added while the panel was mounted (the copy's) skip it.
// Listeners added before the panel mounted (Yomitan's) still get it; one Yomitan adds while the
// panel is mounted is taken for the copy's and skips plain F too (Yomitan binds no plain F).
//
// The layout of the panel's keys (spec «Горячие клавиши панели: E и раздел переназначения» item 7): the extension's
// settings bind each panel action to a Latin letter (`KeyboardEvent.code`, so any keyboard layout works); the map
// comes from the background (setHotkeyMap). The copy is not changed and still matches its default codes, so a bound
// key is replayed to it with the default code (and key) of its action: the arbiter shadows `code` / `key` on the
// event object itself for the replay (an own property over the prototype getter, removed right after) - the copy
// gets the real event (target, modifiers, preventDefault) under its own code. If the browser does not let the event be
// shadowed (the code still reads the pressed one), the arbiter says so in the page console ([flib-youtube] hotkeys,
// codes only) and swallows the key (it is already stopped): replayed under the pressed code, the copy would run the
// action that code has by default, not the bound one. A default code bound to no action is not a panel key: YouTube gets it in native
// dispatch. hideFromPanel keeps it (without Ctrl/Alt/Meta) only from the listeners registered while the panel was
// mounted - the copy's, and any Yomitan adds meanwhile - unless the focus is in a field the copy sees (it skips the key
// itself there); listeners registered before the mount (Yomitan's own hotkeys of the page) still get it unchanged.
// Yomitan's listeners are in the gate's registry too, so a bound key replayed to the copy reaches them under the
// action's default code as well: a bare-letter Yomitan hotkey on that default letter would fire on the bound key (the
// default bindings use modifiers; a user's bare-letter binding is the case). The subtitle mode (E by default) is the
// layer's own action: the menu (yt/YtRail.tsx) claims it (claimLayerHotkey); the arbiter calls it and the copy never
// sees the key.
//
// Limitation: without keys.js (the panel injected into a tab that was open before the beta was
// switched on), the panel installs the gate itself, late; a YouTube window-capture listener
// registered before that still sees panel keys (no other YouTube listener does), and key listeners
// the extension registered before it are not replayed. The next page load has keys.js.

import {FLIB_YOUTUBE_DEFAULT_HOTKEYS, FLIB_YOUTUBE_HOTKEY_ACTIONS, isLetterCode, normalizeFlibYoutubeHotkeys, sameFlibYoutubeHotkeys} from '../../../ext/js/data/flib-youtube-hotkeys.js';

const KEY_TYPES: ReadonlySet<string> = new Set(['keydown', 'keyup', 'keypress']);
const GATE_KEY = '__flibYtKeyGate';

type AddFn = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => void;
type RemoveFn = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => void;

type ListenerRecord = {
    type: string,
    listener: EventListenerOrEventListenerObject,
    capture: boolean,
    passive: boolean,
    once: boolean,
    removed: boolean,
    /** Registered while the panel was mounted: the copy's (see KeyGate.isPanelRegistration). */
    panel: boolean,
    /** What the DOM holds: the listener itself, or (`once`, panel) a wrapper. */
    native: EventListenerOrEventListenerObject,
};

export type KeyGate = {
    /** Decides about each key event first; null: every key event passes. */
    arbiter: ((e: KeyboardEvent) => void) | null,
    /** Asked when a key listener is added: true marks it as the panel's (the copy's). */
    isPanelRegistration: (() => boolean) | null,
    /** True: a key event the panel's listeners must not get in native dispatch (F, owned by YouTube). */
    hideFromPanel: ((e: Event) => boolean) | null,
    /** Notes key listeners added to `target` from now on (react-dom root and portal containers). */
    track(target: EventTarget): void,
    /** Runs the noted listeners of the event's path, in DOM order, for an event already stopped. */
    replay(e: Event): void,
    /** Tests only: removes the gate and the wrappers of window and document. Pages keep the gate. */
    dispose(): void,
};

export type HotkeyArbiter = {
    /** Uninstalls the arbiter (keys go to YouTube again); the gate stays, passive. */
    (): void,
    /** See KeyGate.track; call before react-dom registers its listeners on the node. */
    track(target: EventTarget): void,
};

const isGate = (x: unknown): x is KeyGate => typeof x === 'object' && x !== null && typeof (x as KeyGate).replay === 'function' && typeof (x as KeyGate).track === 'function';

function report(win: Window, error: unknown): void {
    const reportError = (win as unknown as {reportError?: (e: unknown) => void}).reportError;
    if (typeof reportError === 'function') {
        reportError.call(win, error);
    } else {
        console.error(error);
    }
}

function callListener(listener: EventListenerOrEventListenerObject, thisArg: EventTarget, e: Event): void {
    if (typeof listener === 'function') {
        listener.call(thisArg, e);
    } else {
        listener.handleEvent(e);
    }
}

/**
 * Installs the key gate on `win`, once per window (keys.js and the panel share it).
 */
export function installKeyGate(win: Window): KeyGate {
    const holder = win as unknown as Record<string, unknown>;
    const existing = holder[GATE_KEY];
    if (isGate(existing)) { return existing; }

    const proto = (win as unknown as {EventTarget: typeof EventTarget}).EventTarget.prototype;
    const records = new WeakMap<EventTarget, ListenerRecord[]>();
    const tracked = new WeakSet<EventTarget>();
    // The methods each wrapped node had (in a browser: EventTarget.prototype's).
    const originals = new WeakMap<EventTarget, {add: AddFn, remove: RemoveFn}>();
    const unwrap: Array<() => void> = [];
    const nativeAdd = (node: EventTarget) => originals.get(node)?.add ?? proto.addEventListener as AddFn;
    const nativeRemove = (node: EventTarget) => originals.get(node)?.remove ?? proto.removeEventListener as RemoveFn;
    // A window in an event path is `win` in a browser; jsdom under vitest gives its inner Window object.
    const keyOf = (node: EventTarget): EventTarget => (node !== win && (node as Partial<Window>).document === win.document ? win : node);

    const drop = (target: EventTarget, record: ListenerRecord) => {
        record.removed = true;
        const list = records.get(target);
        const i = list === undefined ? -1 : list.indexOf(record);
        if (list !== undefined && i >= 0) { list.splice(i, 1); }
    };
    const find = (target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, capture: boolean) => records.get(target)?.find((r) => r.type === type && r.listener === listener && r.capture === capture);

    const wrap = (target: EventTarget) => {
        const own = target as unknown as Record<string, unknown>;
        const before = {
            add: Object.getOwnPropertyDescriptor(target, 'addEventListener'),
            remove: Object.getOwnPropertyDescriptor(target, 'removeEventListener'),
        };
        const add0 = target.addEventListener as AddFn;
        const remove0 = target.removeEventListener as RemoveFn;
        originals.set(target, {add: add0, remove: remove0});
        const self = (thisArg: unknown): EventTarget => (thisArg === undefined || thisArg === null ? target : thisArg as EventTarget);
        function addEventListener(this: unknown, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void {
            const node = self(this);
            if (!KEY_TYPES.has(type) || listener === null || (typeof listener !== 'function' && typeof listener !== 'object')) {
                nativeAdd(node).call(node, type, listener, options);
                return;
            }
            const opts = typeof options === 'object' && options !== null ? options : null;
            const capture = typeof options === 'boolean' ? options : Boolean(opts?.capture);
            const signal = opts?.signal;
            // The DOM ignores an aborted signal and a duplicate (type, listener, capture).
            if (signal?.aborted === true || find(node, type, listener, capture) !== undefined) { return; }
            const record: ListenerRecord = {
                type, listener, capture,
                passive: Boolean(opts?.passive),
                once: Boolean(opts?.once),
                removed: false,
                panel: gate.isPanelRegistration?.() === true,
                native: listener,
            };
            if (record.once || record.panel) {
                record.native = function keyListener(this: EventTarget, e: Event) {
                    if (record.once) { drop(node, record); }
                    if (record.panel && gate.hideFromPanel?.(e) === true) { return; }
                    callListener(listener, this, e);
                };
            }
            nativeAdd(node).call(node, type, record.native, options);
            let list = records.get(node);
            if (list === undefined) {
                list = [];
                records.set(node, list);
            }
            list.push(record);
            signal?.addEventListener('abort', () => { drop(node, record); }, {once: true});
        }
        function removeEventListener(this: unknown, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
            const node = self(this);
            if (!KEY_TYPES.has(type) || listener === null) {
                nativeRemove(node).call(node, type, listener, options);
                return;
            }
            const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
            const record = find(node, type, listener, capture);
            if (record === undefined) {
                nativeRemove(node).call(node, type, listener, options);
                return;
            }
            drop(node, record);
            nativeRemove(node).call(node, type, record.native, capture);
        }
        const descriptor = {configurable: true, writable: true, enumerable: false};
        Object.defineProperty(target, 'addEventListener', {...descriptor, value: addEventListener});
        Object.defineProperty(target, 'removeEventListener', {...descriptor, value: removeEventListener});
        const restore = (name: string, mine: unknown, descriptor: PropertyDescriptor | undefined) => {
            if (own[name] !== mine) { return; } // patched over since: leave it
            if (descriptor === undefined) {
                delete own[name];
            } else {
                Object.defineProperty(target, name, descriptor);
            }
        };
        return () => {
            restore('addEventListener', addEventListener, before.add);
            restore('removeEventListener', removeEventListener, before.remove);
        };
    };

    const track = (target: EventTarget) => {
        if (tracked.has(target)) { return; }
        tracked.add(target);
        const undo = wrap(target);
        if (target === win || target === win.document) { unwrap.push(undo); }
    };

    const replay = (e: Event) => {
        const path = e.composedPath();
        let stopped = false;
        let immediate = false;
        const own = e as unknown as Record<string, unknown>;
        const define = (name: string, value: () => void) => { Object.defineProperty(e, name, {configurable: true, writable: true, value}); };
        define('stopPropagation', () => { stopped = true; });
        define('stopImmediatePropagation', () => { stopped = true; immediate = true; });
        const invoke = (pathNode: EventTarget, capture: boolean) => {
            const node = keyOf(pathNode);
            const list = records.get(node);
            if (list === undefined) { return; }
            immediate = false;
            for (const record of list.filter((r) => r.type === e.type && r.capture === capture)) {
                if (record.removed) { continue; }
                if (record.once) {
                    drop(node, record);
                    nativeRemove(node).call(node, record.type, record.native, record.capture);
                }
                if (record.passive) { define('preventDefault', () => { /* passive listener */ }); }
                try {
                    callListener(record.listener, node, e);
                } catch (error) {
                    report(win, error);
                } finally {
                    if (record.passive) { delete own.preventDefault; }
                }
                if (immediate) { return; }
            }
        };
        try {
            // Capture: window inwards to the target; then bubble: the target outwards (DOM order at target).
            for (let i = path.length - 1; i >= 0 && !stopped; i--) { invoke(path[i], true); }
            for (let i = 0; i < path.length && !stopped; i++) {
                if (i > 0 && !e.bubbles) { break; }
                invoke(path[i], false);
            }
        } finally {
            delete own.stopPropagation;
            delete own.stopImmediatePropagation;
        }
    };

    const onKey = (e: Event) => {
        const arbiter = gate.arbiter;
        if (arbiter !== null) { arbiter(e as KeyboardEvent); }
    };

    const gate: KeyGate = {
        arbiter: null,
        isPanelRegistration: null,
        hideFromPanel: null,
        track,
        replay,
        dispose: () => {
            for (const type of KEY_TYPES) { nativeRemove(win).call(win, type, onKey, true); }
            for (const undo of unwrap.splice(0)) { undo(); }
            if (holder[GATE_KEY] === gate) { delete holder[GATE_KEY]; }
        },
    };

    // First window-capture listener (when installed at document_start), before the wrappers exist.
    const winAdd = win.addEventListener as AddFn;
    for (const type of KEY_TYPES) { winAdd.call(win, type, onKey, true); }
    track(win);
    track(win.document);
    Object.defineProperty(win, GATE_KEY, {configurable: true, writable: true, enumerable: false, value: gate});
    return gate;
}

/** Tests only: removes the gate of `win`, if any. */
export function uninstallKeyGate(win: Window): void {
    const gate = (win as unknown as Record<string, unknown>)[GATE_KEY];
    if (isGate(gate)) { gate.dispose(); }
}

// ---------- the layout of the panel's keys ----------

export type HotkeyAction = 'subtitleMode' | 'panel' | 'abLoop' | 'lineLoop' | 'mute' | 'shadowKey' | 'shadowToggle';
export type HotkeyMap = Readonly<Record<HotkeyAction, string>>;

export const HOTKEY_ACTIONS = FLIB_YOUTUBE_HOTKEY_ACTIONS as readonly HotkeyAction[];
export const DEFAULT_HOTKEYS = FLIB_YOUTUBE_DEFAULT_HOTKEYS as HotkeyMap;
const DEFAULT_CODES: ReadonlySet<string> = new Set(Object.values(DEFAULT_HOTKEYS));

/** A valid map from anything (ext/js/data/flib-youtube-hotkeys.js: a bad or repeated value -> the action's default). */
export function normalizeHotkeyMap(raw: unknown): HotkeyMap {
    return normalizeFlibYoutubeHotkeys(raw) as HotkeyMap;
}

let hotkeyMap: HotkeyMap = DEFAULT_HOTKEYS;
const hotkeyMapListeners = new Set<() => void>();

/** The layout in force (the menu's tooltips, the arbiter). */
export function getHotkeyMap(): HotkeyMap {
    return hotkeyMap;
}

/** Takes the layout the background sent (checked again here); listeners hear of a change. */
export function setHotkeyMap(raw: unknown): void {
    const next = normalizeHotkeyMap(raw);
    if (sameFlibYoutubeHotkeys(next, hotkeyMap)) { return; }
    hotkeyMap = next;
    for (const listener of [...hotkeyMapListeners]) { listener(); }
}

/** For useSyncExternalStore: `listener` runs after each change of the layout. */
export function subscribeHotkeyMap(listener: () => void): () => void {
    hotkeyMapListeners.add(listener);
    return () => { hotkeyMapListeners.delete(listener); };
}

/**
 * The code the copy must see for a pressed `code`: the default code of the action bound to it; `code` itself when it
 * is neither bound nor a default code (Space, the arrows, G, Esc, any other key); null when it is the default code of
 * an action bound to another key and no action is bound to it (then it is not a panel key: YouTube's).
 */
export function remapCode(code: string, map: HotkeyMap = hotkeyMap): string | null {
    for (const action of HOTKEY_ACTIONS) {
        if (map[action] === code) { return DEFAULT_HOTKEYS[action]; }
    }
    return DEFAULT_CODES.has(code) ? null : code;
}

/** The key a default code stands for (the copy matches codes; a replayed event still says what it is). */
function keyOfCode(code: string, shift: boolean): string {
    const letter = code.slice(3);
    return shift ? letter : letter.toLowerCase();
}

/**
 * Whether the copy's player (or, for the subtitle mode, the layer) takes this key event as a hotkey: the guards of
 * useHotkeys.ts:85-153, useTrackSelection.ts:20-21 (G) and WorkspacePanelThemed.tsx:388/412 (Esc, Delete), applied to
 * the code of the action the pressed key is bound to (remapCode). F stays YouTube's.
 * A is the panel's A-B toggle (patches/index.mjs adds it to useHotkeys.ts; neither YouTube nor the site binds it);
 * E is the layer's subtitle mode, plain only.
 */
export function isPanelKey(e: KeyboardEvent, map: HotkeyMap = hotkeyMap): boolean {
    const {key, ctrlKey, metaKey, altKey, shiftKey} = e;
    if (key === ' ') { return !ctrlKey && !metaKey; }
    if (key === 'ArrowLeft' || key === 'ArrowRight') { return true; }
    const code = remapCode(e.code, map);
    if (code === null || code === 'KeyF') { return false; }
    if (code === 'KeyB' || code === 'KeyM') { return !ctrlKey && !metaKey && !altKey; }
    if (code === 'KeyZ' || code === 'KeyS' || code === 'KeyR' || code === 'KeyA' || code === 'KeyE') { return !ctrlKey && !metaKey && !altKey && !shiftKey; }
    if (key === 'g' || key === 'G') { return !ctrlKey && !metaKey && !altKey; }
    return key === 'Escape' || key === 'Delete';
}

/**
 * A letter key whose meaning the layout changed (bound to another action than its default, or a default bound to
 * none), without Ctrl, Alt or Meta (the copy ignores those itself; Shift it does not, for B and M): the copy must not
 * see it under its own code in native dispatch.
 */
function isRemappedLetter(e: Event): boolean {
    const {code, ctrlKey, metaKey, altKey} = e as KeyboardEvent;
    return isLetterCode(code) && remapCode(code) !== code && !ctrlKey && !metaKey && !altKey;
}

/** keydown/keyup of F without modifiers: what the copy would take as its full-screen key (useHotkeys.ts:134). */
function isPlainF(e: Event): boolean {
    if (e.type !== 'keydown' && e.type !== 'keyup') { return false; }
    const k = e as KeyboardEvent;
    return k.code === 'KeyF' && !k.ctrlKey && !k.metaKey && !k.altKey && !k.shiftKey;
}

/** The copy's rule (useHotkeys.ts:55-59), applied to the focused element and to the event's origin. */
function isTypingTarget(node: unknown): boolean {
    if (typeof node !== 'object' || node === null || typeof (node as Element).tagName !== 'string') { return false; }
    const el = node as HTMLElement;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true;
}

/** The shadow root of `el`, open or closed when the extension's API can see a closed one (Chrome's chrome.dom, Firefox). */
function shadowRootOf(el: Element): ShadowRoot | null {
    if (el.shadowRoot !== null) { return el.shadowRoot; }
    const firefox = (el as Element & {openOrClosedShadowRoot?: ShadowRoot | null}).openOrClosedShadowRoot;
    if (firefox !== undefined) { return firefox; }
    const dom = (globalThis as {chrome?: {dom?: {openOrClosedShadowRoot?: (el: HTMLElement) => ShadowRoot | null}}}).chrome?.dom;
    if (typeof dom?.openOrClosedShadowRoot === 'function' && typeof (el as HTMLElement).focus === 'function') {
        try { return dom.openOrClosedShadowRoot(el as HTMLElement); } catch { return null; }
    }
    return null;
}

/** Whether the extension's world can see a closed shadow root at all (else a focused custom element may hide one). */
function seesClosedRoots(el: Element): boolean {
    if ('openOrClosedShadowRoot' in el) { return true; }
    const dom = (globalThis as {chrome?: {dom?: {openOrClosedShadowRoot?: unknown}}}).chrome?.dom;
    return typeof dom?.openOrClosedShadowRoot === 'function';
}

function deepActiveElement(doc: Document): Element | null {
    let active = doc.activeElement;
    for (let root = active === null ? null : shadowRootOf(active); root?.activeElement; root = shadowRootOf(active as Element)) {
        active = root.activeElement;
    }
    return active;
}

/**
 * Whether a key event comes from typing in a field the copy cannot see: an input, textarea or contenteditable inside a
 * shadow root (another extension's overlay, a page widget). The copy checks `document.activeElement` (useHotkeys.ts:79),
 * which is then only the shadow host, and would take the key (preventDefault: the letter is not typed). A focused
 * custom element whose closed root this world cannot inspect counts as possibly typing. A field of the light DOM (the
 * copy's own search, YouTube's) is not this: the copy sees it and ignores the key itself.
 */
function isShadowTyping(doc: Document, e: Event): boolean {
    const shallow = doc.activeElement;
    if (isTypingTarget(shallow)) { return false; }
    const deep = deepActiveElement(doc);
    if (deep !== shallow && isTypingTarget(deep)) { return true; }
    const origin = e.composedPath()[0];
    if (origin !== e.target && isTypingTarget(origin)) { return true; }
    // A focused custom element with no root we can see may hold a closed one with the field.
    return deep === shallow && shallow !== null && shallow.tagName.includes('-') && shallow.shadowRoot === null && !seesClosedRoots(shallow);
}

/**
 * The bound key could not be handed to the copy under its default code: said once per page for each pressed / expected
 * pair (never silent, never a flood).
 */
const unshadowedReported = new Set<string>();
function reportUnshadowed(pressed: string, expected: string): void {
    const pair = `${pressed}>${expected}`;
    if (unshadowedReported.has(pair)) { return; }
    unshadowedReported.add(pair);
    console.error(`[flib-youtube] hotkeys: the event kept code ${pressed}, the copy expects ${expected}`);
}

/** The layer's own hotkey actions (the menu's subtitle mode, yt/YtRail.tsx). */
const layerHotkeys = new Map<HotkeyAction, () => void>();

/**
 * The layer's action for a hotkey (only `subtitleMode`: the copy has no such key): while claimed, its bound key
 * (plain, the panel shown, not typing) runs `run` on keydown (not on auto-repeat) and nobody else gets the key.
 * Unclaimed, the key is not intercepted. The last claim wins.
 * @returns release()
 */
export function claimLayerHotkey(action: HotkeyAction, run: () => void): () => void {
    layerHotkeys.set(action, run);
    return () => { if (layerHotkeys.get(action) === run) { layerHotkeys.delete(action); } };
}

/** The layer's open overlay that takes Escape (the menu's sheet, yt/YtRail.tsx); null: none. */
let escapeOwner: (() => void) | null = null;

/**
 * While a layer overlay is open, Escape is its alone: the arbiter stops it before YouTube and does not replay it
 * to the copy, and calls `onEscape` on keydown. One owner at a time (the last claim wins).
 * @returns release(): gives Escape back (a no-op once another owner has claimed it).
 */
export function claimEscape(onEscape: () => void): () => void {
    escapeOwner = onEscape;
    return () => { if (escapeOwner === onEscape) { escapeOwner = null; } };
}

/**
 * Makes the copy's hotkeys the panel's alone while `isPanelActive()` (the copy is mounted).
 * Install before the copy registers its listeners; call track() on the react-dom root and portal
 * containers before rendering into them.
 */
export function installHotkeyArbiter(win: Window, isPanelActive: () => boolean): HotkeyArbiter {
    const gate = installKeyGate(win); // keys.js installed it at document_start; else it starts now
    const arbiter = (e: KeyboardEvent) => {
        if (!isPanelActive()) { return; }
        const owner = escapeOwner;
        if (owner !== null && e.key === 'Escape') {
            e.stopImmediatePropagation();
            if (e.type === 'keydown') {
                e.preventDefault();
                owner();
            }
            return;
        }
        const map = hotkeyMap;
        if (!isPanelKey(e, map)) { return; }
        // Typing in a field (YouTube's search or comments, the copy's search, a field in a shadow root): the copy
        // ignores it (hideFromPanel for a field it cannot see) and YouTube gets it, as without the panel.
        if (isTypingTarget(deepActiveElement(win.document)) || isTypingTarget(e.composedPath()[0]) || isShadowTyping(win.document, e)) { return; }
        const code = isLetterCode(e.code) ? remapCode(e.code, map) : e.code;
        if (code === DEFAULT_HOTKEYS.subtitleMode) {
            const run = layerHotkeys.get('subtitleMode');
            if (run === undefined) { return; } // no menu to act: the key is YouTube's (hideFromPanel keeps it from the copy)
            e.stopImmediatePropagation();
            if (e.type === 'keydown') {
                e.preventDefault();
                if (!e.repeat) { run(); }
            }
            return;
        }
        e.stopImmediatePropagation();
        if (code === null || code === e.code) {
            gate.replay(e);
            return;
        }
        // A bound key: the copy gets the event under its action's default code (see the header).
        const shadow = (name: string, value: string) => { Object.defineProperty(e, name, {configurable: true, enumerable: true, writable: false, value}); };
        try {
            try {
                shadow('code', code);
                shadow('key', keyOfCode(code, e.shiftKey));
            } catch {
                // Checked below: the code still reads the pressed one.
            }
            // Not shadowed: the copy would read the pressed code and run another action (A-B on B, the line loop on Q:
            // B unshadowed is the copy's line loop). The event is already stopped, so the key is swallowed.
            if (e.code !== code) {
                reportUnshadowed(e.code, code);
                return;
            }
            gate.replay(e);
        } finally {
            // Whatever was set goes; deleteProperty never throws (a non-configurable property stays, as it was).
            Reflect.deleteProperty(e, 'code');
            Reflect.deleteProperty(e, 'key');
        }
    };
    // F belongs to YouTube (spec §3.10): it is not intercepted, and the copy's own listeners - the
    // ones added while the panel is mounted - do not get a plain F (useHotkeys.ts:134 would also
    // toggle full screen, through env/fullscreen.ts, and the two toggles would cancel out). The
    // copy's ⛶ button still goes through the redirect. With modifiers the copy ignores F anyway.
    // A panel key typed into a field of a shadow root goes to the page untouched, and the copy's own listeners do not
    // get it either (they would see only the shadow host and take it: isShadowTyping).
    const isPanelRegistration = () => isPanelActive();
    // A letter the layout remapped (isRemappedLetter) is not the copy's under its own code either: it never sees it in
    // native dispatch (the arbiter replays it under the action's code when it is the panel's) - except while the focus
    // is in a field the copy sees, where the copy skips keys itself and the field's own handlers stay intact.
    const hideFromPanel = (e: Event) => {
        if (!isPanelActive()) { return false; }
        if (isPlainF(e)) { return true; }
        if (!KEY_TYPES.has(e.type)) { return false; }
        if (isPanelKey(e as KeyboardEvent) && isShadowTyping(win.document, e)) { return true; }
        return isRemappedLetter(e) && !isTypingTarget(win.document.activeElement);
    };
    gate.arbiter = arbiter;
    gate.isPanelRegistration = isPanelRegistration;
    gate.hideFromPanel = hideFromPanel;
    const uninstall = () => {
        if (gate.arbiter === arbiter) { gate.arbiter = null; }
        if (gate.isPanelRegistration === isPanelRegistration) { gate.isPanelRegistration = null; }
        if (gate.hideFromPanel === hideFromPanel) { gate.hideFromPanel = null; }
    };
    return Object.assign(uninstall, {track: (target: EventTarget) => { gate.track(target); }});
}
