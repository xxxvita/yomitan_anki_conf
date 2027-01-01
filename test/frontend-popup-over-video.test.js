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

import {afterAll, afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {setupDomTest} from './fixtures/dom-test.js';
import {Frontend} from '../ext/js/app/frontend.js';

const {window, teardown} = await setupDomTest();
const {document} = window;

/* eslint-disable no-underscore-dangle */
// The popup over a video frame of another site (owner 2026-12-30): prototype methods over a plain `this`.

/** @type {{action: string, argument: string, key: string, modifiers: string[], scopes: string[], enabled: boolean}} */
const CLOSE = {action: 'close', argument: '', key: 'Escape', modifiers: [], scopes: ['popup'], enabled: true};

/**
 * @typedef {object} FakeFrontend
 * @property {?(() => void)} _endPopupDrag
 * @property {{inputs: {hotkeys: (typeof CLOSE)[]}}} _options
 * @property {{container: ?HTMLElement, isVisibleSync: () => boolean, clearAutoPlayTimer: import('vitest').Mock, hide: import('vitest').Mock}} _popup
 * @property {import('vitest').Mock} _stopClearSelectionDelayed
 * @property {{clearSelection: import('vitest').Mock}} _textScanner
 * @property {(passive: boolean) => void} _clearSelection
 */

/**
 * @param {FakeFrontend} frontend
 * @returns {Frontend}
 */
function asFrontend(frontend) {
    return /** @type {Frontend} */ (/** @type {unknown} */ (frontend));
}

/**
 * @param {(typeof CLOSE)[]} [hotkeys]
 * @returns {FakeFrontend & {container: HTMLElement}}
 */
function createFrontend(hotkeys = [CLOSE]) {
    const container = document.createElement('iframe');
    container.style.left = '100px';
    container.style.top = '100px';
    document.body.appendChild(container);
    /** @type {FakeFrontend & {container: HTMLElement}} */
    const frontend = {
        container,
        _endPopupDrag: null,
        _options: {inputs: {hotkeys}},
        _popup: {container, isVisibleSync: vi.fn(() => true), clearAutoPlayTimer: vi.fn(), hide: vi.fn()},
        _stopClearSelectionDelayed: vi.fn(),
        _textScanner: {clearSelection: vi.fn()},
        _clearSelection: (passive) => { Frontend.prototype._clearSelection.call(asFrontend(frontend), passive); },
    };
    return frontend;
}

/**
 * @param {string} type
 * @param {number} x
 * @param {number} buttons
 */
function pointer(type, x, buttons) {
    window.dispatchEvent(new window.MouseEvent(type, {clientX: x, clientY: 0, buttons}));
}

const shields = () => document.querySelectorAll('div').length;

afterAll(() => teardown(global));
beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { pointer('pointerup', 0, 0); });

describe('drag of the popup', () => {
    /**
     * @param {FakeFrontend} frontend
     */
    const begin = async (frontend) => { await Frontend.prototype._onApiBeginPopupDrag.call(asFrontend(frontend), {pointerId: 1, clientX: 0, clientY: 0}); };

    test('a shield covers the page until the release', async () => {
        const frontend = createFrontend();
        const {container} = frontend;
        await begin(frontend);
        expect(shields()).toBe(1);
        const shield = /** @type {HTMLElement} */ (container.nextElementSibling);
        expect(shield.style.position).toBe('fixed');
        pointer('pointermove', 50, 1);
        expect(container.style.left).toBe('150px');
        pointer('pointerup', 50, 0);
        expect(shields()).toBe(0);
        expect(container.style.pointerEvents).toBe('');
        pointer('pointermove', 90, 1);
        expect(container.style.left).toBe('150px');
    });

    test('a missed release ends the drag at the first move without a button', async () => {
        const frontend = createFrontend();
        await begin(frontend);
        pointer('pointermove', 50, 0);
        expect(frontend.container.style.left).toBe('100px');
        expect(shields()).toBe(0);
    });

    test('a second begin leaves one shield and restores the page styles', async () => {
        const frontend = createFrontend();
        await begin(frontend);
        await begin(frontend);
        expect(shields()).toBe(1);
        pointer('pointerup', 0, 0);
        expect(shields()).toBe(0);
        expect(frontend.container.style.pointerEvents).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    test('ends although the page stops the pointer events', async () => {
        const frontend = createFrontend();
        /** @param {Event} e */
        const stop = (e) => { e.stopPropagation(); };
        document.body.addEventListener('pointerup', stop);
        await begin(frontend);
        document.body.dispatchEvent(new window.MouseEvent('pointerup', {bubbles: true}));
        document.body.removeEventListener('pointerup', stop);
        expect(shields()).toBe(0);
    });

    test('closing the popup ends the drag', async () => {
        const frontend = createFrontend();
        await begin(frontend);
        frontend._clearSelection(false);
        expect(shields()).toBe(0);
    });
});

describe('the close key while the page has the focus', () => {
    /**
     * @param {FakeFrontend} frontend
     * @param {KeyboardEventInit} [init]
     * @returns {{closed: boolean, taken: boolean}}
     */
    const press = (frontend, init = {}) => {
        const e = new window.KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', cancelable: true, ...init});
        Frontend.prototype._onPageKeyDown.call(asFrontend(frontend), e);
        return {closed: frontend._popup.hide.mock.calls.length > 0, taken: e.defaultPrevented};
    };
    const no = {closed: false, taken: false};

    test('closes a visible popup and keeps the key from the page', () => {
        const frontend = createFrontend();
        expect(press(frontend)).toEqual({closed: true, taken: true});
        expect(frontend._popup.hide).toHaveBeenCalledWith(true);
    });

    test('a hidden popup leaves the key to the page', () => {
        const frontend = createFrontend();
        frontend._popup.isVisibleSync = () => false;
        expect(press(frontend)).toEqual(no);
    });

    test('follows the settings: disabled, another key, modifiers', () => {
        expect(press(createFrontend([{...CLOSE, enabled: false}]))).toEqual(no);
        expect(press(createFrontend([{...CLOSE, key: 'KeyQ'}]))).toEqual(no);
        expect(press(createFrontend([{...CLOSE, key: 'KeyQ'}]), {key: 'q', code: 'KeyQ'})).toEqual({closed: true, taken: true});
        expect(press(createFrontend(), {shiftKey: true})).toEqual(no);
        expect(press(createFrontend([{...CLOSE, modifiers: ['shift']}]), {shiftKey: true})).toEqual({closed: true, taken: true});
    });

    test('a letter typed into a field of the page stays text; Esc still closes', () => {
        const input = document.body.appendChild(document.createElement('input'));
        /**
         * @param {string} code
         * @param {string} key
         * @returns {{closed: boolean, taken: boolean}}
         */
        const type = (code, key) => {
            const frontend = createFrontend([{...CLOSE, key: code}]);
            /** @param {KeyboardEvent} e */
            const listener = (e) => { Frontend.prototype._onPageKeyDown.call(asFrontend(frontend), e); };
            window.addEventListener('keydown', listener, true);
            const e = new window.KeyboardEvent('keydown', {key, code, cancelable: true, bubbles: true});
            input.dispatchEvent(e);
            window.removeEventListener('keydown', listener, true);
            return {closed: frontend._popup.hide.mock.calls.length > 0, taken: e.defaultPrevented};
        };
        expect(type('KeyQ', 'q')).toEqual(no);
        expect(type('Escape', 'Escape')).toEqual({closed: true, taken: true});
    });

    test('our video in full screen keeps the popup', () => {
        const frontend = createFrontend();
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, value: frontend.container});
        const result = press(frontend);
        Reflect.deleteProperty(document, 'fullscreenElement');
        expect(result).toEqual(no);
    });

    test('ignores text composition and popups without a container here', () => {
        expect(press(createFrontend(), {isComposing: true})).toEqual(no);
        const frontend = createFrontend();
        frontend._popup.container = null;
        frontend._popup.isVisibleSync = () => { throw new Error('Not supported on PopupProxy'); };
        expect(press(frontend)).toEqual(no);
    });
});
/* eslint-enable no-underscore-dangle */
