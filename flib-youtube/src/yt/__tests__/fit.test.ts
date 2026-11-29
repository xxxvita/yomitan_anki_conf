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
// The timeline fitted under the player: the scale (spec «Дорожка помещается под плеером»: at most 1, at least
// 0.5), the zoom of an element, and what the layer module leaves on the container.
import {afterEach, describe, expect, it} from 'vitest';
import {FIT_ATTR, FIT_PROP, RAIL_HEIGHT_PROP, railGrid, standardZoom, startFit} from '../fit';
import {FIT_FLOOR, fitScale, localScale} from '../fit-math';

describe('fitScale', () => {
    it('is 1 when the room is at least the natural height (no upscaling)', () => {
        expect(fitScale(205, 205)).toBe(1);
        expect(fitScale(800, 205)).toBe(1);
    });

    it('is the ratio between the floor and 1', () => {
        expect(fitScale(123, 205)).toBeCloseTo(0.6, 10);
        expect(fitScale(150, 200)).toBe(0.75);
    });

    it('floors at 0.5 for little, no or negative room', () => {
        expect(FIT_FLOOR).toBe(0.5);
        expect(fitScale(20, 205)).toBe(0.5);
        expect(fitScale(0, 205)).toBe(0.5);
        expect(fitScale(-300, 205)).toBe(0.5);
        expect(fitScale(Number.NEGATIVE_INFINITY, 205)).toBe(0.5);
    });

    it('is 1 with nothing to scale or no number', () => {
        expect(fitScale(100, 0)).toBe(1);
        expect(fitScale(-100, 0)).toBe(1);
        expect(fitScale(100, -5)).toBe(1);
        expect(fitScale(Number.NaN, 205)).toBe(1);
        expect(fitScale(100, Number.NaN)).toBe(1);
        expect(fitScale(Number.POSITIVE_INFINITY, 205)).toBe(1);
    });
});

describe('localScale', () => {
    /**
     * @param visual getBoundingClientRect().width
     * @param own offsetWidth
     */
    function box(visual: number, own: number): HTMLElement {
        const el = document.createElement('div');
        Object.defineProperty(el, 'offsetWidth', {value: own});
        el.getBoundingClientRect = () => ({width: visual, height: 0, x: 0, y: 0, top: 0, left: 0, right: visual, bottom: 0, toJSON: () => ({})});
        return el;
    }

    it('is viewport px per own px', () => {
        expect(localScale(box(600, 1200))).toBe(0.5);
        expect(localScale(box(900, 900))).toBe(1);
    });

    it('is 1 without an element or a layout box', () => {
        expect(localScale(null)).toBe(1);
        expect(localScale(undefined)).toBe(1);
        expect(localScale(box(0, 0))).toBe(1);
        expect(localScale(box(0, 100))).toBe(1);
    });
});

describe('railGrid', () => {
    it('one column when the panel is tall enough for every item', () => {
        expect(railGrid(385, 8)).toEqual({rows: 8, cols: 1});
        expect(railGrid(1000, 8)).toEqual({rows: 8, cols: 1});
    });

    it('wraps into columns top to bottom', () => {
        expect(railGrid(118.5, 8)).toEqual({rows: 2, cols: 4});
        expect(railGrid(150, 8)).toEqual({rows: 3, cols: 3});
        expect(railGrid(221, 8)).toEqual({rows: 5, cols: 2});
    });

    it('keeps at least one row and one item', () => {
        expect(railGrid(30, 8)).toEqual({rows: 1, cols: 8});
        expect(railGrid(Number.NaN, 8)).toEqual({rows: 1, cols: 8});
        expect(railGrid(300, 0)).toEqual({rows: 1, cols: 1});
    });
});

describe('startFit', () => {
    afterEach(() => { document.body.replaceChildren(); });

    it('keeps nothing where zoom is not standardized (jsdom has no layout)', () => {
        expect(standardZoom(document)).toBe(false);
        const container = document.createElement('div');
        document.body.append(container);
        const stop = startFit(container, document);
        expect(container.hasAttribute(FIT_ATTR)).toBe(false);
        stop();
    });

    it('stop() removes the attribute and the properties', () => {
        const container = document.createElement('div');
        const main = document.createElement('div');
        main.className = 'player-main';
        container.append(main);
        const player = document.createElement('div');
        player.id = 'movie_player';
        document.body.append(player, container);
        const stop = startFit(container, document, {zoomWorks: true});
        // jsdom: every rectangle is 0, the window 768 px tall -> plenty of room, nothing to scale.
        expect(container.hasAttribute(FIT_ATTR)).toBe(true);
        expect(container.style.getPropertyValue(FIT_PROP)).toBe('1');
        expect(container.style.getPropertyValue(RAIL_HEIGHT_PROP)).toBe('0px');
        stop();
        expect(container.hasAttribute(FIT_ATTR)).toBe(false);
        expect(container.style.getPropertyValue(FIT_PROP)).toBe('');
        expect(container.style.getPropertyValue(RAIL_HEIGHT_PROP)).toBe('');
    });

    it('does nothing in full screen', () => {
        const container = document.createElement('div');
        container.setAttribute('data-yt-fs', '');
        const main = document.createElement('div');
        main.className = 'player-main';
        container.append(main);
        const player = document.createElement('div');
        player.id = 'movie_player';
        document.body.append(player, container);
        const stop = startFit(container, document, {zoomWorks: true});
        expect(container.hasAttribute(FIT_ATTR)).toBe(false);
        expect(container.style.getPropertyValue(FIT_PROP)).toBe('');
        stop();
    });
});
