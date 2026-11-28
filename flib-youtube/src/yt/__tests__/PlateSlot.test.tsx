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
// @vitest-environment jsdom
import {createElement, useState, type ReactNode} from 'react';
import {act, cleanup, fireEvent, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {YtPlateBand, YtPlateSlot} from '../PlateSlot';

function Plates({onDown, onClick}: {onDown?: () => void, onClick?: () => void}): ReactNode {
    return createElement('div', {'data-testid': 'plate', onMouseDown: onDown}, createElement('span', {'data-testid': 'word', onClick}, 'coffee'));
}

function App({onDown, onClick}: {onDown?: () => void, onClick?: () => void}): ReactNode {
    const [n, setN] = useState(0);
    return createElement('div', {'data-testid': 'page'},
        createElement('div', {'data-testid': 'overlay'},
            createElement(YtPlateSlot, {mode: 'l2l1'}, createElement(Plates, {onDown, onClick}))),
        createElement(YtPlateBand),
        createElement('button', {'data-testid': 'rerender', onClick: () => { setN(n + 1); }}, String(n)));
}

describe('YtPlateSlot', () => {
    let root: HTMLElement;
    beforeEach(() => {
        root = document.createElement('div');
        root.id = 'flib-yt-root';
        document.body.append(root);
    });
    afterEach(() => {
        cleanup();
        root.remove();
    });

    it('without the flag the plates render inside the band, not in place', () => {
        const {getByTestId} = render(createElement(App));
        const band = getByTestId('yt-plate-band');
        expect(band.contains(getByTestId('plate'))).toBe(true);
        expect(getByTestId('overlay').contains(getByTestId('plate'))).toBe(false);
        expect(band.className).toBe('flib-yt-plates');
        expect(band.dataset.subMode).toBe('l2l1');
    });

    it('with the flag the plates render in place', async () => {
        root.dataset.ytFs = '';
        const {getByTestId} = render(createElement(App));
        expect(getByTestId('overlay').contains(getByTestId('plate'))).toBe(true);
        expect(getByTestId('yt-plate-band').contains(getByTestId('plate'))).toBe(false);
    });

    it('toggling the flag moves the plates (re-created in the new parent), the words stay clickable, page state stays', async () => {
        const onClick = vi.fn();
        const {getByTestId} = render(createElement(App, {onClick}));
        fireEvent.click(getByTestId('rerender'));
        const before = getByTestId('plate');
        fireEvent.click(getByTestId('rerender'));
        expect(getByTestId('plate')).toBe(before); // a re-render of the page does not re-create the plates
        await act(async () => { root.dataset.ytFs = ''; await Promise.resolve(); });
        const inPlace = getByTestId('plate');
        expect(inPlace).not.toBe(before);
        expect(getByTestId('overlay').contains(inPlace)).toBe(true);
        fireEvent.click(getByTestId('word'));
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(getByTestId('rerender').textContent).toBe('2');
        await act(async () => { delete root.dataset.ytFs; await Promise.resolve(); });
        expect(getByTestId('yt-plate-band').contains(getByTestId('plate'))).toBe(true);
        fireEvent.click(getByTestId('word'));
        expect(onClick).toHaveBeenCalledTimes(2);
    });

    it('a mousedown inside the band does not reach the plate, a click does', () => {
        const onDown = vi.fn();
        const onClick = vi.fn();
        const {getByTestId} = render(createElement(App, {onDown, onClick}));
        fireEvent.mouseDown(getByTestId('word'));
        expect(onDown).not.toHaveBeenCalled();
        fireEvent.click(getByTestId('word'));
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('in full screen the plates are in one stack in the overlay (EN above RU at its bottom, plates.css), with the mode', () => {
        root.dataset.ytFs = '';
        const {getByTestId} = render(createElement(App));
        const stack = getByTestId('yt-plate-stack');
        expect(stack.className).toBe('flib-yt-plates-fs');
        expect(stack.dataset.subMode).toBe('l2l1');
        expect(getByTestId('overlay').contains(stack)).toBe(true);
        expect(stack.contains(getByTestId('plate'))).toBe(true);
    });

    it('in full screen too a mousedown does not reach the plate (the copy\'s drag is off), a click does', () => {
        root.dataset.ytFs = '';
        const onDown = vi.fn();
        const onClick = vi.fn();
        const {getByTestId} = render(createElement(App, {onDown, onClick}));
        fireEvent.mouseDown(getByTestId('word'));
        expect(onDown).not.toHaveBeenCalled();
        fireEvent.click(getByTestId('word'));
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('a root that appears or is replaced after the subscription is followed', async () => {
        root.remove();
        const {getByTestId} = render(createElement(App));
        expect(getByTestId('yt-plate-band').contains(getByTestId('plate'))).toBe(true);
        const fresh = document.createElement('div');
        fresh.id = 'flib-yt-root';
        fresh.dataset.ytFs = '';
        await act(async () => { document.body.append(fresh); await Promise.resolve(); });
        expect(getByTestId('overlay').contains(getByTestId('plate'))).toBe(true);
        fresh.remove();
        document.body.append(root);
    });

    it('without a band the plates stay in place', () => {
        const {getByTestId} = render(createElement('div', {'data-testid': 'overlay'}, createElement(YtPlateSlot, {mode: 'l2'}, createElement(Plates))));
        expect(getByTestId('overlay').contains(getByTestId('plate'))).toBe(true);
    });
});
