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

/*
 * «Nothing is lost» (spec §6 item 5): one scenario, run step by step on two sides, and the DOM under
 * the player compared after every step.
 * - Extension: the real extension (./ext after `npm run build:libs`) on the offline YouTube stand
 *   (flib-youtube-stand-util.js); the video is driven through the stand's player API.
 * - Site: the copied PlayerPage in an ordinary page of a browser without the extension
 *   (test/flib-youtube/parity/site-harness.tsx, built by buildFlibYoutubeParityHarness), served as
 *   https://flib.club/__parity/; its window.YT is fed by a stub bridge the spec drives.
 * Both see the same subtitles (the stand's fixtures), the same storage at mount and the same video
 * time at every step: before each snapshot the video is paused at the step's exact time on both.
 *
 * Compared: the `.player-page` subtree, and the portal subtree (document.body's portaled children
 * on the site, #flib-yt-portals on youtube.com). Normalization, and nothing more: resource URLs ->
 * `<asset>`, `--php` rounded to 0.1 %, the `@keyframes` name prefix, and the timeline's lanes (the
 * extension has no AUD lane, its SUB lane is taller: spec «Дорожки AUD в расширении нет»; its SUB boxes are
 * pills in two rows: spec «Боксы реплик в две дорожки»; it has no time ruler and no playhead time tag: spec «Тесное
 * окно»; the panel-only patches: the site's side is turned into the panel's lanes by the exact expected changes,
 * see `toPanelLanes`).
 *
 *   PW_DISABLE_TS_ESM=1 bwrap --dev-bind / / --unshare-net npx playwright test -c playwright.flib-youtube.config.js flib-youtube-parity
 *
 * FLIB_PARITY_DUMP=<dir> writes both normalized snapshots of every step there.
 */

import {chromium, test as base} from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {PARITY_HARNESS_OUTDIR, buildFlibYoutubeParityHarness} from '../../dev/build-flib-youtube.js';
import {KEYFRAMES_PREFIX} from '../../dev/flib-css-scope.js';
import {
    VIDEO_A,
    VIEWPORT,
    clickInMenuSheet,
    enableBeta,
    findChromium,
    fixture,
    launchStand,
    openStand,
    root,
    serveFile,
    serveFlib,
    showPanel,
} from './flib-youtube-stand-util.js';

const DUMP = process.env.FLIB_PARITY_DUMP ?? null;
const HARNESS_ORIGIN = 'https://flib.club';
const HARNESS_URL = `${HARNESS_ORIGIN}/__parity/index.html`;
const SITE_FONTS = path.join(root, 'vendor', 'flib-site', 'web', 'public', 'fonts');
const STORAGE_PREFIX = 'flibYt:';

/** @typedef {import('./flib-youtube-stand-util.js').Stand} Stand */
/** @typedef {import('@playwright/test').Page} Page */

/**
 * @typedef {object} Side
 * @property {string} name
 * @property {Page} page
 * @property {string} scope Selector of the node the copy is rendered into.
 * @property {string|null} portals Id of the portal node; null: the copy portals into <body> (the site).
 * @property {(expression: string) => Promise<unknown>} evaluate In the world the copy runs in.
 * @property {(seconds: number) => Promise<void>} pauseAt Pauses the video at exactly `seconds`.
 */

/**
 * The harness page: the site's index.html shape (#root), the harness bundle.
 * @returns {string}
 */
function harnessHtml() {
    return [
        '<!DOCTYPE html>',
        '<html lang="ru">',
        '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>flib.club parity harness</title>',
        '<link rel="stylesheet" href="/__parity/harness.css"></head>',
        '<body><div id="root"></div><script src="/__parity/harness.js"></script></body>',
        '</html>',
    ].join('');
}

/**
 * https://flib.club/* for the harness browser: the page, its bundle, the site's /fonts and the
 * stand's /api (the same fixtures the extension's background gets).
 * @param {import('@playwright/test').Route} route
 * @param {URL} url
 * @returns {Promise<void>}
 */
async function serveHarness(route, url) {
    if (url.origin !== HARNESS_ORIGIN) {
        await route.abort('internetdisconnected');
        return;
    }
    if (url.pathname === '/__parity/index.html') {
        await route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: harnessHtml()});
        return;
    }
    const own = /^\/__parity\/([\w.-]+)$/.exec(url.pathname);
    if (own !== null && fs.existsSync(path.join(PARITY_HARNESS_OUTDIR, own[1]))) {
        const ext = path.extname(own[1]);
        /** @type {Record<string, string>} */
        const types = {'.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff'};
        await serveFile(route, path.join(PARITY_HARNESS_OUTDIR, own[1]), types[ext] ?? 'application/octet-stream');
        return;
    }
    const font = /^\/fonts\/([\w.-]+\.woff2)$/.exec(url.pathname);
    if (font !== null && fs.existsSync(path.join(SITE_FONTS, font[1]))) {
        await serveFile(route, path.join(SITE_FONTS, font[1]), 'font/woff2');
        return;
    }
    await serveFlib(route, url);
}

// ---------------------------------------------------------------------------------------------
// Normalization: exactly the three differences the spec allows.

/**
 * @param {string} html
 * @param {string} extensionId
 * @returns {string}
 */
function normalize(html, extensionId) {
    return html
        // 1. Resource URLs: the extension's files / the harness bundle's files.
        .replaceAll(new RegExp(`chrome-extension://${extensionId}/lib/flib-youtube/[\\w./-]+`, 'g'), '<asset>')
        .replaceAll(/(?:https:\/\/flib\.club)?\/__parity\/[\w.-]+/g, '<asset>')
        // 2. The playhead variable, rounded to 0.1 %.
        .replaceAll(/--php:\s*(-?[\d.]+(?:e-?\d+)?)%/g, (_, /** @type {string} */ n) => `--php: ${(Math.round(Number.parseFloat(n) * 10) / 10).toFixed(1)}%`)
        // 3. The `@keyframes` name prefix the panel build gives the copy's stylesheet keyframes
        //    (dev/flib-css-scope.js, `flibyt-`); the site has none.
        .replaceAll(new RegExp(`(?<![\\w-])${KEYFRAMES_PREFIX}(?=[\\w-])`, 'g'), '');
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {string|null} The first differing fragment of both, or null when equal.
 */
function firstDifference(a, b) {
    if (a === b) { return null; }
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) { ++i; }
    const from = Math.max(0, i - 240);
    return `at ${i} of ${a.length}/${b.length}\n  site:      …${a.slice(from, i + 240)}…\n  extension: …${b.slice(from, i + 240)}…`;
}


// ---------------------------------------------------------------------------------------------
// Snapshots

/**
 * The normalized `.player-page` and portal HTML of one side, once its DOM has settled: unchanged
 * over at least two animation frames and 600 ms (four of the copy's 150 ms clock polls).
 * @param {Side} side
 * @param {string} extensionId
 * @returns {Promise<{page: string, portals: string}>}
 */
async function settledSnapshot(side, extensionId) {
    const raw = await side.page.evaluate(async ({scope, portals, cueTexts}) => {
        const portalNodes = () => (portals === null ?
            // The site: what the copy portaled into <body> (everything but #root and the bundle).
            [...document.body.children].filter((el) => el.id !== 'root' && el.tagName !== 'SCRIPT') :
            [...(document.getElementById(portals)?.children ?? [])]);
        // 4. The lanes (owner 2026-11-30, panel build only; flib-youtube/src/yt/lanes.ts). The site's side is
        //    turned into what the panel must show, by the exact expected deltas, and then compared like the
        //    rest; the extension's side is not touched:
        //    - the AUD box and its gutter label are removed;
        //    - SUB box height and line height + AUD (subOnlyTheme: 6 + 30 px);
        //    - the SUB gutter label (bar.height / 2 - 11) + AUD / 2;
        //    - the lane separator under SUB (bar.height + 2; the node right before the AUD box) + AUD;
        //    - a mute region (site: trackBands' AUD band, bar.height + 6, 30 px tall) -> laneBands' strip
        //      (bar.height + AUD + 4 - 6, 6 px tall): top + 28, height 6.
        //    The Track 1 separator and everything else stay as the copy renders them.
        // 5. The SUB boxes in two rows (owner 2026-11-30, panel build only; lanes.ts cueRowsTheme, the box patch):
        //    each site box (its cue index from its text, its state from its fill) becomes the panel's pill:
        //    - right before it the cue's click band: the whole lane (top 12, 80 px) at the box's left and width;
        //    - attributes data-yt-cue-row (index % 2) and data-yt-cue-state (idle / range / on);
        //    - top + the pill's shift in the lane (cueRows(12, 80): pills of 22 px centred in the two 39 px halves,
        //      tops 20 and 61), height and line height 22, radius 11, no text (font size 0, no padding), no gloss;
        //    - the fill: the state's variable; the border's colour: none / the A-B colour at .9 / the accent.
        //    The form of the style text is the copy's own (its updates happen at the same moments on both sides:
        //    each state has its own fill and border on both), so the values are replaced in place.
        //    .workspace-lift gets the fills' variables after the theme's own; the copy's thin midline across the bar
        //    (bar.trackColor) is transparent.
        // 6. No time in normal mode (owner 2026-11-30, panel build only; lanes.ts noTimeTheme, the time row patch):
        //    - the ruler (the column's child above the bar: 18 px tall, margin-bottom -2 px, m:ss labels) is removed;
        //    - the copy's time row stays absent (the site has a ruler, so it has none either: checked);
        //    - the needle playhead becomes a line: its diamond (rotate(45deg), top -22 px) and its time tag (top -44 px,
        //      mm:ss.mmm) are removed, its stem (top -16 px) starts at the bar's top (0 px).
        const AUD = 6 + 30;
        const PILL_H = 22;
        const PILL_SHIFT = [8, 49];
        /** @type {(hex: string) => number[]} */
        const rgbOf = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
        /** @type {(hex: string, a: number) => string} lanes.ts alpha(): the form the panel writes. */
        const alpha = (hex, a) => `rgba(${rgbOf(hex).join(',')},${a})`;
        /** @type {(css: string) => string} A colour as the browser serializes it in a style. */
        const serialized = (css) => {
            const probe = document.createElement('div');
            probe.style.color = css;
            return probe.style.color;
        };
        const toPanelRows = (/** @type {Element} */ page) => {
            const lift = /** @type {HTMLElement|null} */ (page.querySelector('.workspace-lift'));
            if (lift === null) { return; }
            const accent = lift.style.getPropertyValue('--accent').trim();
            const range = lift.style.getPropertyValue('--region-shadow').trim();
            const vars = {
                '--yt-cue-idle': alpha(accent, 0.45),
                '--yt-cue-idle-odd': alpha(accent, 0.28),
                '--yt-cue-range': alpha(range, 0.7),
                '--yt-cue-range-odd': alpha(range, 0.5),
                '--yt-cue-on': accent,
                '--yt-cue-hover': accent,
                '--yt-cue-glow': alpha(accent, 0.5),
            };
            lift.setAttribute('style', `${lift.getAttribute('style') ?? ''} ${Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' ')}`);
            const firstCue = page.querySelector('[data-workspace-bar] [data-cue]');
            for (const node of firstCue?.parentElement?.children ?? []) {
                const st = /** @type {HTMLElement} */ (node).style;
                if (st.top.startsWith('calc(50%') && st.transform === 'translateY(-50%)') { st.background = 'transparent'; }
            }
            const border = {idle: 'transparent', range: serialized(alpha(range, 0.9)), on: serialized(accent)};
            for (const el of page.querySelectorAll('[data-workspace-bar] [data-cue]')) {
                const box = /** @type {HTMLElement} */ (el);
                const index = cueTexts.indexOf(box.textContent ?? '');
                if (index < 0) { throw new Error(`parity: no cue index for the site's box «${box.textContent}»`); }
                // The copy's fills (dusk.ts): idle accent .22 -> .10, in A-B .30 -> .16, current .55 -> .32.
                const top = /rgba\([^)]*, ([\d.]+)\) 0%/.exec(box.style.background)?.[1];
                /** @type {Record<string, 'idle' | 'range' | 'on'>} */
                const states = {0.22: 'idle', 0.3: 'range', 0.55: 'on'};
                const state = typeof top === 'string' ? states[top] : void 0;
                if (typeof state === 'undefined') { throw new Error(`parity: unknown state of the site's box: ${box.style.background}`); }
                const style = (box.getAttribute('style') ?? '')
                    .replace(/(^|; )top: ([\d.]+)px/, (_, pre, v) => `${pre}top: ${Number(v) + PILL_SHIFT[index % 2]}px`)
                    .replace(/(^|; )height: [\d.]+px/, `$1height: ${PILL_H}px`)
                    .replace(/line-height: [\d.]+px/, `line-height: ${PILL_H}px`)
                    .replace(/background: linear-gradient\((?:[^()]|\([^()]*\))*\)/, `background: var(--yt-cue-${state})`)
                    .replaceAll(/1px solid (?:rgba?\([^)]*\)|transparent)/g, `1px solid ${border[state]}`)
                    .replace(/border-radius: 8px/, `border-radius: ${PILL_H / 2}px`)
                    .replace(/font-size: 11px/, 'font-size: 0px')
                    .replace(/padding: 0px 4px/, 'padding: 0px')
                    .replace(/ box-shadow: [^;]*;/, '');
                const pill = document.createElement('div');
                pill.dataset.cue = box.dataset.cue ?? '';
                pill.dataset.ytCueRow = String(index % 2);
                pill.dataset.ytCueState = state;
                pill.setAttribute('style', style);
                const band = document.createElement('div');
                band.dataset.ytCueHit = '';
                band.setAttribute('aria-hidden', 'true');
                band.setAttribute('style', `position: absolute; top: 12px; height: ${80}px; left: ${box.style.left}; width: ${box.style.width}; pointer-events: auto; cursor: pointer;`);
                box.replaceWith(band, pill);
            }
        };
        const toPanelTime = (/** @type {Element} */ page) => {
            const column = page.querySelector('[data-workspace-bar]');
            if (column === null) { return; }
            const track = [...column.children].find((c) => c.querySelector('[data-cue]') !== null);
            if (typeof track === 'undefined') { throw new Error('parity: no bar in the site\'s timeline'); }
            const above = [...column.children].slice(0, [...column.children].indexOf(track));
            const ruler = /** @type {HTMLElement|undefined} */ (above[0]);
            if (above.length !== 1 || typeof ruler === 'undefined' || ruler.style.height !== '18px' || ruler.style.marginBottom !== '-2px' || !/\d\d:\d\d/.test(ruler.textContent ?? '')) {
                throw new Error(`parity: the site's ruler is not where expected (${above.length} nodes above the bar)`);
            }
            ruler.remove();
            if ([...column.children].some((c) => /** @type {HTMLElement} */ (c).style.justifyContent === 'space-between')) { throw new Error('parity: the site shows a time row next to its ruler'); }
            const kids = /** @type {HTMLElement[]} */ ([...track.children]);
            const diamond = kids.filter((d) => d.style.transform === 'translateX(-50%) rotate(45deg)' && d.style.top === '-22px');
            const tag = kids.filter((d) => d.style.top === '-44px' && /^\d\d:\d\d\.\d{3}$/.test(d.textContent ?? ''));
            const stem = kids.filter((d) => d.style.top === '-16px' && d.style.left === 'var(--php, 0%)');
            if (diamond.length !== 1 || tag.length !== 1 || stem.length !== 1) { throw new Error(`parity: the site's needle playhead is not as expected (${diamond.length}/${tag.length}/${stem.length})`); }
            diamond[0].remove();
            tag[0].remove();
            stem[0].style.top = '0px';
        };
        const toPanelLanes = (/** @type {Element} */ page) => {
            const px = (/** @type {Element} */ el, /** @type {string} */ prop, /** @type {(v: number) => number} */ f) => {
                const st = /** @type {HTMLElement} */ (el).style;
                st.setProperty(prop, `${f(Number.parseFloat(st.getPropertyValue(prop)))}px`);
            };
            for (const box of page.querySelectorAll('[data-workspace-bar] div[title^="Original audio"]')) {
                if (box.previousElementSibling !== null) { px(box.previousElementSibling, 'top', (v) => v + AUD); }
                box.remove();
            }
            for (const el of page.querySelectorAll('[data-testid="aud-track-toggle"]')) { el.remove(); }
            for (const el of page.querySelectorAll('[data-cue]')) {
                px(el, 'height', (v) => v + AUD);
                px(el, 'line-height', (v) => v + AUD);
            }
            const sub = page.querySelector('[data-testid="track-label-gutter"] > *');
            if (sub !== null) { px(sub, 'top', (v) => v + AUD / 2); }
            for (const el of page.querySelectorAll('[data-testid="mute-region"]')) {
                px(el, 'top', (v) => v + AUD - 2 - 6);
                px(el, 'height', () => 6);
            }
            toPanelRows(page);
            toPanelTime(page);
            return page;
        };
        const read = () => {
            const page = document.querySelector(`${scope} .player-page`);
            const html = page === null ? '' : (portals === null ? toPanelLanes(/** @type {Element} */ (page.cloneNode(true))).outerHTML : page.outerHTML);
            return {page: html, portals: portalNodes().map((el) => el.outerHTML).join('')};
        };
        /** @type {() => Promise<number>} The frame's timestamp. */
        const frame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });
        const minMs = 600;
        const start = await frame();
        let last = read();
        let stableSince = start;
        let stableFrames = 0;
        for (let now = start; now - start < 15000; now = await frame()) {
            const next = read();
            if (next.page === last.page && next.portals === last.portals) {
                ++stableFrames;
                if (stableFrames >= 2 && now - stableSince >= minMs) { return next; }
            } else {
                last = next;
                stableSince = now;
                stableFrames = 0;
            }
        }
        throw new Error('the DOM did not settle in 15 s');
    }, {scope: side.scope, portals: side.portals, cueTexts: CUE_TEXTS});
    return {page: normalize(raw.page, extensionId), portals: normalize(raw.portals, extensionId)};
}

// ---------------------------------------------------------------------------------------------
// Deterministic inputs. The copy names a new mute region `${Date.now()}-${Math.random() hex}`
// (player/hooks/useMuteRegions.ts:20). That is an input of the copy, like the video time: during
// the step that creates one, both sides get the same frozen Date.now and the same seeded
// Math.random, in the world the copy runs in (the site: the page; youtube.com: the extension's
// isolated world, reached over CDP). Outside that step both are the real ones.

const DETERMINISM = `(() => {
    if (globalThis.__parityDet) { return true; }
    const now = Date.now.bind(Date);
    const random = Math.random.bind(Math);
    const det = {frozen: null, seed: null};
    Date.now = () => (det.frozen === null ? now() : det.frozen);
    Math.random = () => {
        if (det.seed === null) { return random(); }
        det.seed = (det.seed + 0x6D2B79F5) | 0;
        let t = det.seed;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    globalThis.__parityDet = det;
    return true;
})()`;

/**
 * @param {number|null} frozen
 * @param {number|null} seed
 * @returns {string}
 */
const setDeterminism = (frozen, seed) => `(() => { globalThis.__parityDet.frozen = ${JSON.stringify(frozen)}; globalThis.__parityDet.seed = ${JSON.stringify(seed)}; return true; })()`;

/**
 * Evaluates expressions in the extension's isolated world of the page's main frame (the world of
 * the panel bundle: the one where `__flibYtPanelStarted` is true).
 * @param {Page} page
 * @returns {Promise<(expression: string) => Promise<unknown>>}
 */
async function panelWorld(page) {
    const cdp = await page.context().newCDPSession(page);
    /** @type {Array<{id: number, auxData?: {type?: string, frameId?: string}}>} */
    const contexts = [];
    cdp.on('Runtime.executionContextCreated', ({context}) => { contexts.push(context); });
    await cdp.send('Runtime.enable');
    const {frameTree} = await cdp.send('Page.getFrameTree');
    const evaluate = async (/** @type {number} */ contextId, /** @type {string} */ expression) => {
        const reply = await cdp.send('Runtime.evaluate', {contextId, expression, returnByValue: true});
        if (reply.exceptionDetails) { throw new Error(`panel world: ${reply.exceptionDetails.text}`); }
        return /** @type {unknown} */ (reply.result.value);
    };
    for (const context of contexts) {
        if (context.auxData?.type !== 'isolated' || context.auxData.frameId !== frameTree.frame.id) { continue; }
        if (await evaluate(context.id, 'globalThis.__flibYtPanelStarted === true') === true) {
            return async (expression) => await evaluate(context.id, expression);
        }
    }
    throw new Error('no isolated world with the panel');
}

// ---------------------------------------------------------------------------------------------
// The scenario (task brief, step 1), plus the RegionMenu for the portal subtree. Each step acts
// the same way on both sides; then both are paused at `at`, the step's video time.

/**
 * @param {Side} side
 * @param {string} selector
 * @returns {import('@playwright/test').Locator}
 */
function q(side, selector) {
    return side.page.locator(`${side.scope} ${selector}`).first();
}

/**
 * A real mouse click at a point of the element (fractions of its box).
 * @param {Side} side
 * @param {import('@playwright/test').Locator} locator
 * @param {{button?: 'left'|'right', fx?: number, fy?: number}} [options]
 */
async function clickAt(side, locator, {button = 'left', fx = 0.5, fy = 0.5} = {}) {
    const box = await locator.boundingBox();
    if (box === null) { throw new Error(`${side.name}: the element to click has no box`); }
    await side.page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, {button});
}

/**
 * Clicks the mode button as a user reaches it: the site's top bar, and on youtube.com the segmented control in
 * the left menu's sheet (the top bar is hidden there). The DOM under `.player-page` is compared as it is, so the
 * check reads the top bar's button (hidden or not) on both sides.
 * @param {Side} side
 * @param {'enru' | 'off'} suffix
 */
async function clickMode(side, suffix) {
    await (side.scope === '#flib-yt-root' ? clickInMenuSheet(side.page, `rail-sub-mode-${suffix}`) : q(side, `[data-testid="sub-mode-${suffix}"]`).click());
}

const CUES = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues;
/** The text the copy prints in each SUB box (WorkspacePanelThemed: tags out, 80 characters): the site box's cue index. */
const CUE_TEXTS = /** @type {{cues: Array<{text_en: string}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues.map((c) => c.text_en.replace(/<[^>]*>/g, ' ').trim().slice(0, 80));
const BOX = 4; // the 5th SUB box
const BOX_START = CUES[BOX].start;

/**
 * @param {number} t
 * @returns {string} The copy's time display at `t` of the 1:00 clip.
 */
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')} / 1:00`;

/**
 * @typedef {object} Step
 * @property {string} name
 * @property {number} at The video time both sides are paused at before the snapshot.
 * @property {(side: Side) => Promise<void>} [act]
 * @property {(side: Side) => Promise<void>} check What the step did (both sides; also the explicit wait).
 * @property {boolean} [deterministic] Frozen Date.now and seeded Math.random during `act`.
 * @property {string} [align] Before `act`, the site's #root is moved so that this element of the copy
 *   is at the same viewport point as on youtube.com (the copy opens menus at the click's clientX/Y).
 */

/** @type {Step[]} */
const SCENARIO = [
    ...[0, 12.3, 47].map((t) => ({
        name: `video time ${t}`,
        at: t,
        check: async (/** @type {Side} */ side) => { await expect(q(side, '[data-testid="time"]')).toHaveText(clock(t)); },
    })),
    {
        name: 'click the 5th SUB box',
        at: BOX_START,
        act: async (side) => { await clickAt(side, side.page.locator(`${side.scope} [data-cue]`).nth(BOX)); },
        check: async (side) => {
            await expect(q(side, '[data-workspace-bar]')).toHaveAttribute('data-ab-start', String(CUES[BOX].start));
            await expect(q(side, '[data-workspace-bar]')).toHaveAttribute('data-ab-end', String(CUES[BOX].end));
            await expect(q(side, '[data-testid="time"]')).toHaveText(clock(BOX_START));
        },
    },
    {
        name: 'Ctrl+wheel over the timeline (zoom)',
        at: BOX_START,
        act: async (side) => {
            const box = await q(side, '[data-workspace-bar]').boundingBox();
            if (box === null) { throw new Error(`${side.name}: no timeline`); }
            await side.page.mouse.move(box.x + box.width * 0.3, box.y + 30);
            await side.page.keyboard.down('Control');
            await side.page.mouse.wheel(0, -400);
            await side.page.keyboard.up('Control');
        },
        // xToTime at 30 % of the bar is 18 s at the start: zoomed in, cue 0 (0-5 s) leaves the view.
        check: async (side) => { await expect(side.page.locator(`${side.scope} [data-cue]`)).not.toHaveCount(CUES.length); },
    },
    {
        name: 'drag handle B',
        at: BOX_START,
        act: async (side) => {
            const box = await q(side, '[data-handle="right"]').boundingBox();
            if (box === null) { throw new Error(`${side.name}: no handle B`); }
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            await side.page.mouse.move(x, y);
            await side.page.mouse.down();
            await side.page.mouse.move(x + 20, y, {steps: 4});
            await side.page.mouse.move(x + 40, y, {steps: 4});
            await side.page.mouse.up();
        },
        check: async (side) => {
            await expect(q(side, '[data-workspace-bar]')).not.toHaveAttribute('data-ab-end', String(CUES[BOX].end));
        },
    },
    {
        name: 'A-B on',
        at: BOX_START,
        // On youtube.com the row with the A-B pill is hidden: the left menu's A-B runs the same toggle.
        act: async (side) => { await q(side, side.scope === '#flib-yt-root' ? '[data-testid="quick-ab"]' : '[data-loop-active]').click(); },
        check: async (side) => { await expect(q(side, '[data-loop-active]')).toHaveAttribute('data-loop-active', 'true'); },
    },
    {
        // EN+RU is the copy's default mode: the click keeps it.
        name: 'mode EN+RU',
        at: BOX_START,
        act: async (side) => { await clickMode(side, 'enru'); },
        check: async (side) => { await expect(q(side, '[data-testid="sub-mode-enru"]')).toHaveClass(/\bis-active\b/); },
    },
    {
        name: 'mode Hide',
        at: BOX_START,
        act: async (side) => { await clickMode(side, 'off'); },
        check: async (side) => { await expect(q(side, '[data-testid="sub-mode-off"]')).toHaveClass(/\bis-active\b/); },
    },
    // No «right-click the AUD track» (the waveform mode): youtube.com has no AUD lane (owner 2026-11-30).
    {
        name: 'key m (mute region over A-B)',
        at: BOX_START,
        deterministic: true,
        act: async (side) => { await side.page.keyboard.press('m'); },
        check: async (side) => { await expect(side.page.locator(`${side.scope} [data-testid="mute-region"]`)).toHaveCount(1); },
    },
    {
        name: 'key z (timeline hidden)',
        at: BOX_START,
        act: async (side) => { await side.page.keyboard.press('z'); },
        check: async (side) => { await expect(side.page.locator(`${side.scope} [data-workspace-bar]`)).toHaveCount(0); },
    },
    {
        name: 'key z again (timeline back)',
        at: BOX_START,
        act: async (side) => { await side.page.keyboard.press('z'); },
        check: async (side) => { await expect(side.page.locator(`${side.scope} [data-testid="mute-region"]`)).toHaveCount(1); },
    },
    {
        // Beyond the brief's list: a portaled menu (RegionMenu), to compare the portal subtree.
        name: 'right-click the mute region (RegionMenu, portaled)',
        at: BOX_START,
        align: '[data-testid="mute-region"]',
        // 2 px under the region's top edge on both sides (a 6 px strip on youtube.com, the AUD lane on the site):
        // the copy opens the menu at the click's point.
        act: async (side) => {
            const box = await q(side, '[data-testid="mute-region"]').boundingBox();
            if (box === null) { throw new Error(`${side.name}: the mute region has no box`); }
            await side.page.mouse.click(box.x + box.width / 2, box.y + 2, {button: 'right'});
        },
        check: async (side) => {
            await expect(side.page.locator('[data-testid="region-menu"]')).toHaveCount(1);
            await expect(side.page.locator(`${side.scope} [data-testid="region-menu"]`)).toHaveCount(0);
        },
    },
    {
        name: 'Escape closes the RegionMenu',
        at: BOX_START,
        act: async (side) => { await side.page.keyboard.press('Escape'); },
        check: async (side) => { await expect(side.page.locator('[data-testid="region-menu"]')).toHaveCount(0); },
    },
];

/**
 * Moves the site's #root (position: relative, left/top; no transform, which would change where the
 * copy's fixed elements are placed) so that `selector` is where it is on youtube.com.
 * @param {Side} site
 * @param {Side} ext
 * @param {string} selector
 */
async function alignSite(site, ext, selector) {
    const delta = async () => {
        const e = await q(ext, selector).boundingBox();
        const s = await q(site, selector).boundingBox();
        if (e === null || s === null) { throw new Error(`align: ${selector} has no box`); }
        return {dx: e.x - s.x, dy: e.y - s.y};
    };
    await site.page.evaluate(({dx, dy}) => {
        const el = /** @type {HTMLElement} */ (document.getElementById('root'));
        el.style.position = 'relative';
        el.style.left = `${(Number.parseFloat(el.style.left) || 0) + dx}px`;
        el.style.top = `${(Number.parseFloat(el.style.top) || 0) + dy}px`;
    }, await delta());
    const after = await delta();
    expect(Math.max(Math.abs(after.dx), Math.abs(after.dy))).toBeLessThan(0.5);
}

// ---------------------------------------------------------------------------------------------

const test = base.extend(/** @type {import('@playwright/test').Fixtures<{stand: Stand, harness: Page}>} */ ({
    // eslint-disable-next-line no-empty-pattern
    stand: async ({}, use) => {
        const stand = await launchStand();
        await use(stand);
        await stand.context.close();
    },
    // A browser without the extension: the site's page as on flib.club.
    // eslint-disable-next-line no-empty-pattern
    harness: async ({}, use) => {
        await buildFlibYoutubeParityHarness();
        const browser = await chromium.launch({executablePath: findChromium(), headless: true});
        const context = await browser.newContext({viewport: VIEWPORT});
        await context.route(/^https?:\/\//, async (route) => { await serveHarness(route, new URL(route.request().url())); });
        const page = await context.newPage();
        await use(page);
        await browser.close();
    },
}));
const expect = test.expect;

test.describe('flib-youtube DOM parity with the site', () => {
    test('the same scenario gives the same DOM under the player', async ({stand, harness}) => {
        test.setTimeout(240 * 1000);
        // Extension: beta on, the stand paused at 0, the panel shown.
        await enableBeta(stand);
        const page = await openStand(stand);
        await page.evaluate(() => {
            window.stand.player.pauseVideo();
            window.stand.player.seekTo(0, true);
        });
        await showPanel(stand, page);
        const player = await page.evaluate(() => {
            const p = window.stand.player;
            return {
                duration: p.getDuration(),
                rate: p.getPlaybackRate(),
                rates: p.getAvailablePlaybackRates(),
                muted: p.isMuted(),
                volume: p.getVolume(),
                loadedFraction: p.getVideoLoadedFraction(),
            };
        });
        const storage = /** @type {Record<string, string>} */ (await stand.ext.evaluate(async (prefix) => {
            const all = await chrome.storage.local.get(null);
            return Object.fromEntries(Object.entries(all).filter(([k, v]) => k.startsWith(prefix) && typeof v === 'string'));
        }, STORAGE_PREFIX));

        // Site: the same player values and the same storage.
        await harness.goto(HARNESS_URL);
        await harness.evaluate(async (init) => { await window.parityHarness.mount(init); }, {
            entry: `/player?v=${VIDEO_A}`,
            snapshot: {...player, videoId: VIDEO_A, currentTime: 0, state: 2},
            storage,
        });
        await expect(harness.locator('#root [data-cue]')).toHaveCount(CUES.length);

        // The copy renders at the same width on both sides: #root takes the width of the extension's
        // container (YouTube's column), so the rail, the panel and the timeline get the same pixels.
        const width = await page.evaluate(() => document.getElementById('flib-yt-root')?.getBoundingClientRect().width ?? 0);
        expect(width).toBeGreaterThan(0);
        await harness.evaluate((w) => { /** @type {HTMLElement} */ (document.getElementById('root')).style.width = `${w}px`; }, width);
        // The menu: on youtube.com a 240 px quick panel (yt-rail.css, scoped to the extension's container), on the
        // site unstyled. The menu is outside the compared .player-page, but its width is the timeline's: the
        // site's menu gets the same width, so the timeline gets the same pixels.
        const railWidth = await page.evaluate(() => document.querySelector('#flib-yt-root [data-testid="left-rail"]')?.getBoundingClientRect().width ?? 0);
        expect(railWidth).toBeGreaterThan(0);
        await harness.addStyleTag({content: `#root [data-testid="left-rail"] { width: ${railWidth}px !important; }`});
        await Promise.all([page, harness].map((p) => p.evaluate(async () => { await document.fonts.ready; })));

        const extWorld = await panelWorld(page);
        await extWorld(DETERMINISM);
        await harness.evaluate(DETERMINISM);

        /** @type {Side} */
        const site = {
            name: 'site',
            page: harness,
            scope: '#root',
            portals: null,
            evaluate: async (expression) => await harness.evaluate(expression),
            pauseAt: async (t) => { await harness.evaluate((s) => { window.parityHarness.pauseAt(s); }, t); },
        };
        /** @type {Side} */
        const ext = {
            name: 'extension',
            page,
            scope: '#flib-yt-root',
            portals: 'flib-yt-portals',
            evaluate: extWorld,
            pauseAt: async (t) => {
                await page.evaluate((s) => {
                    window.stand.player.pauseVideo();
                    window.stand.player.seekTo(s, true);
                }, t);
                await expect.poll(() => page.evaluate(() => ({paused: window.stand.video.paused, t: window.stand.video.currentTime}))).toEqual({paused: true, t});
            },
        };

        /** @type {string[]} */
        const results = [];
        /** @type {string|null} */
        let failure = null;
        let previous = '';
        for (const [i, step] of SCENARIO.entries()) {
            const frozen = Date.now();
            if (step.align) { await alignSite(site, ext, step.align); }
            // A failed check is reported with the step, after the DOM comparison: it shows what differs.
            const checks = await Promise.all([site, ext].map(async (side) => {
                if (step.deterministic) { await side.evaluate(setDeterminism(frozen, 0x5eed)); }
                try {
                    if (step.act) { await step.act(side); }
                } finally {
                    if (step.deterministic) { await side.evaluate(setDeterminism(null, null)); }
                }
                await side.pauseAt(step.at);
                try {
                    await step.check(side);
                    return null;
                } catch (e) {
                    return `the check failed on the ${side.name} side: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`;
                }
            }));
            const [a, b] = await Promise.all([settledSnapshot(site, stand.extensionId), settledSnapshot(ext, stand.extensionId)]);
            if (DUMP !== null) {
                fs.mkdirSync(DUMP, {recursive: true});
                const file = `${String(i).padStart(2, '0')}-${step.name.replaceAll(/[^\w]+/g, '_')}`;
                fs.writeFileSync(path.join(DUMP, `${file}.site.html`), `${a.page}\n<!-- portals -->\n${a.portals}\n`);
                fs.writeFileSync(path.join(DUMP, `${file}.ext.html`), `${b.page}\n<!-- portals -->\n${b.portals}\n`);
            }
            /** @type {string|null} */
            let diff = null;
            if (a.page.length === 0 || b.page.length === 0) {
                diff = `no .player-page (site ${a.page.length} chars, extension ${b.page.length} chars)`;
            } else if (i > 0 && step.name !== 'mode EN+RU' && `${a.page}${a.portals}` === previous) {
                diff = 'the step changed nothing on the site';
            } else {
                const pageDiff = firstDifference(a.page, b.page);
                const portalDiff = firstDifference(a.portals, b.portals);
                diff = pageDiff !== null ? `.player-page ${pageDiff}` : (portalDiff !== null ? `portals ${portalDiff}` : null);
            }
            const checkFailures = checks.filter((c) => c !== null);
            if (checkFailures.length > 0) { diff = `${checkFailures.join('; ')}${diff === null ? '' : `\n${diff}`}`; }
            previous = `${a.page}${a.portals}`;
            results.push(`${diff === null ? 'PASS' : 'FAIL'}  ${i}. ${step.name}`);
            if (diff !== null) {
                console.log(`step ${i} «${step.name}»: ${diff}`);
                failure ??= `step ${i} «${step.name}»: ${diff}`;
            }
        }
        console.log(`parity steps:\n${results.join('\n')}`);
        // What each side asked the site's /api (the extension through its background proxy).
        const siteApi = await harness.evaluate(() => [...window.parityHarness.requests]);
        const extApi = stand.net.filter((r) => r.url.startsWith('https://flib.club/api/')).map((r) => `${r.method} ${r.url.slice('https://flib.club'.length)} ${r.status}`);
        console.log(`/api requests:\n  site:      ${siteApi.join(', ')}\n  extension: ${extApi.join(', ')}`);
        expect(failure).toBeNull();
    });
});
