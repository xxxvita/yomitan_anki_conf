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
 * Offline YouTube stand (spec §6 item 6). The real extension (./ext with ext/lib/flib-youtube from
 * `npm run build:libs`) runs in Chromium on test/flib-youtube/stand/watch.html, served as
 * https://www.youtube.com/watch?v=<id>. flib.club answers from test/flib-youtube/stand/fixtures.
 * Every other http(s) request is aborted. Run (see playwright.flib-youtube.config.js):
 *
 *   PW_DISABLE_TS_ESM=1 bwrap --dev-bind / / --unshare-net npx playwright test -c playwright.flib-youtube.config.js
 *
 * FLIB_STAND_SHOTS=<dir> also saves the owner's screenshots there. FLIB_STAND_CHROMIUM=<path>
 * picks the browser; by default Playwright's own Chromium, or else the newest one in
 * ~/.cache/ms-playwright.
 */

import {test as base} from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {createDictionaryArchiveData} from '../../dev/dictionary-archive-util.js';
import {parseJson} from '../../dev/json.js';
import {
    STAND,
    VIDEO_A,
    VIDEO_B,
    WATCH_A,
    backend,
    enableBeta,
    fixture,
    launchStand,
    openStand,
    registeredFlibScripts,
    VIEWPORT,
    bffTranslateRequests,
    chatRequests,
    clickInMenuSheet,
    contributeRequests,
    closeMenuSheet,
    openMenuSheet,
    setGlobalSetting,
    setProfileSetting,
    setChatScenario,
    setContributeScenario,
    setPersonalKey,
    setRailMode,
    setRouteFixture,
    showPanel,
    waitPanelReady,
} from './flib-youtube-stand-util.js';

const SHOTS = process.env.FLIB_STAND_SHOTS ?? null;

/** @typedef {import('./flib-youtube-stand-util.js').Stand} Stand */

const test = base.extend(/** @type {import('@playwright/test').Fixtures<{stand: Stand}>} */ ({
    // eslint-disable-next-line no-empty-pattern
    stand: async ({}, use) => {
        const stand = await launchStand();
        await use(stand);
        await stand.context.close();
    },
}));
const expect = test.expect;

/**
 * Opens the YouTube section from the sidebar with Advanced off.
 * @param {Stand} stand
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openYoutubeSettings(stand) {
    const page = await stand.context.newPage();
    await page.goto(`chrome-extension://${stand.extensionId}/settings.html`);
    await expect(page.locator('#advanced-checkbox')).not.toBeChecked();
    await page.locator('.sidebar a[href="#flib-youtube"]').click();
    await expect(page.locator('#flib-youtube')).toBeInViewport();
    // The input is 0x0. Check the styled toggle the user sees.
    await expect(page.locator('label.toggle', {has: page.locator('input[data-setting="global.flibYoutube.beta"]')})).toBeInViewport();
    await expect(page.locator('select[data-setting="global.flibYoutube.theme"]')).toBeInViewport();
    await expect(page.locator('#flib-youtube-hotkeys')).toBeVisible();
    return page;
}

/** @param {Stand} stand */
async function disableBeta(stand) {
    await setGlobalSetting(stand, 'global.flibYoutube.beta', false);
    await expect.poll(() => registeredFlibScripts(stand)).toEqual([]);
}

/**
 * The beta toggle of settings.html, clicked like a user.
 * @param {import('@playwright/test').Page} settings
 * @param {boolean} on
 */
async function setBetaInSettings(settings, on) {
    const input = settings.locator('input[data-setting="global.flibYoutube.beta"]');
    if ((await input.isChecked()) !== on) {
        await settings.locator('label.toggle', {has: input}).click();
    }
    await expect(input).toBeChecked({checked: on});
}


/**
 * The action popup opened as a tab while the stand tab is the active one: the popup asks
 * chrome.tabs.query({active, currentWindow}) for the tab it acts on.
 * @param {Stand} stand
 * @param {import('@playwright/test').Page} standPage
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openActionPopup(stand, standPage) {
    const popup = await stand.context.newPage();
    await popup.goto('about:blank');
    await standPage.bringToFront();
    await popup.goto(`chrome-extension://${stand.extensionId}/action-popup.html`);
    await expect(popup.locator('.action-flib-youtube')).toBeVisible();
    return popup;
}

/**
 * Clicks «C» in the action popup and waits for its pressed state.
 * @param {import('@playwright/test').Page} popup
 * @param {boolean} pressed
 */
async function clickC(popup, pressed) {
    const button = popup.locator('.action-flib-youtube');
    await expect(button).toBeEnabled();
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(pressed));
}


/**
 * Imports a tiny EN-RU dictionary for Yomitan through the settings page (Yomitan's card on Shift + hover).
 * @param {Stand} stand
 */
async function importStandDictionary(stand) {
    await setProfileSetting(stand, 'general.language', 'en');
    const settings = await stand.context.newPage();
    await settings.goto(`chrome-extension://${stand.extensionId}/settings.html`);
    // The import input works once the settings controllers are up (the count is filled in).
    await expect(settings.locator('id=dictionaries')).toContainText('0 installed');
    const archive = await createDictionaryArchiveData(path.join(STAND, 'dictionary'), 'Stand EN-RU');
    await settings.locator('input[id="dictionary-import-file-input"]').setInputFiles({name: 'stand-en-ru.zip', mimeType: 'application/x-zip', buffer: Buffer.from(archive)});
    await expect(settings.locator('id=dictionaries')).toContainText('1 installed', {timeout: 60 * 1000});
    await settings.close();
}

/**
 * Opens Yomitan's card over the word `word` with Shift + hover and waits for the dictionary entry.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} word
 */
async function openYomitanCard(page, word) {
    const box = await word.boundingBox();
    if (box === null) { throw new Error('no word box'); }
    await page.mouse.move(box.x - 30, box.y - 40);
    await page.keyboard.down('Shift');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {steps: 4});
    await expect(page.locator('iframe.yomitan-popup')).toBeVisible({timeout: 10000});
    await expect(page.frameLocator('iframe.yomitan-popup').locator('body')).toContainText('кофе', {timeout: 10000});
    await page.keyboard.up('Shift');
}

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{t: number, paused: boolean, ad: boolean}>}
 */
async function video(page) {
    return await page.evaluate(() => ({t: window.stand.video.currentTime, paused: window.stand.video.paused, ad: window.stand.adShowing}));
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 * @returns {Promise<{x: number, y: number, width: number, height: number}>}
 */
async function rect(page, selector) {
    const r = await page.evaluate((s) => {
        const el = document.querySelector(s);
        if (el === null) { return null; }
        const b = el.getBoundingClientRect();
        return {x: b.x, y: b.y, width: b.width, height: b.height};
    }, selector);
    if (r === null) { throw new Error(`no ${selector}`); }
    return r;
}

/**
 * The rectangle the stage must have: #movie_player, ending at the top edge of YouTube's control bar
 * as it is laid out (I3, N1), whether YouTube shows or auto-hides the controls.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{x: number, y: number, width: number, height: number}>}
 */
async function expectedStage(page) {
    const player = await rect(page, '#movie_player');
    const barTop = await page.evaluate(() => {
        const bar = /** @type {HTMLElement|null} */ (document.querySelector('#movie_player .ytp-chrome-bottom'));
        return bar !== null && bar.offsetHeight > 0 ? bar.offsetTop : null;
    });
    return barTop === null ? player : {...player, height: barTop};
}

/**
 * The copied `.player-stage` lies exactly on #movie_player above its controls (±1 px); the EN plate is over the video.
 * @param {import('@playwright/test').Page} page
 * @param {string} where
 */
async function expectStageOnPlayer(page, where) {
    await expect.poll(async () => {
        const stage = await rect(page, '#flib-yt-root .player-stage');
        const want = await expectedStage(page);
        return Math.max(Math.abs(stage.x - want.x), Math.abs(stage.y - want.y), Math.abs(stage.width - want.width), Math.abs(stage.height - want.height));
    }, {message: `stage over the video (${where})`}).toBeLessThanOrEqual(1);
    // The EN plate is the copy's, in the stage's .overlay, drawn inside the video rectangle (spec «Правка по
    // живой проверке (2026-11-29)»). A playing video may be between two cues (no plate for a moment): polled again, not thrown.
    await expect.poll(async () => {
        if (await page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay--l2').count() === 0) { return 'no EN plate in the stage'; }
        const plate = await rect(page, '#flib-yt-root .subtitle-overlay--l2');
        const player = await rect(page, '#movie_player');
        return plate.x >= player.x - 1 && plate.x + plate.width <= player.x + player.width + 1 &&
        plate.y >= player.y - 1 && plate.y + plate.height <= player.y + player.height + 1;
    }, {message: `EN plate over the video (${where})`}).toBe(true);
}

/**
 * In YouTube's full screen our panel is on screen: `.player-page` has a box that ends at the bottom of the
 * viewport. YouTube hides #columns there (our container's ancestor; the stand repeats its rule) and
 * fs-chrome.ts brings it back; without that the panel and the plates are display: none. With `plates`,
 * the plate stack and the EN plate in it are visible too.
 * @param {import('@playwright/test').Page} page
 * @param {boolean} plates
 */
async function expectFsPanelOnScreen(page, plates) {
    await expect.poll(async () => await page.evaluate(() => {
        const el = document.querySelector('#flib-yt-root .player-page');
        if (el === null) { return 'no .player-page'; }
        const b = el.getBoundingClientRect();
        return {box: b.width > 0 && b.height > 0, atBottom: Math.round(b.bottom) === window.innerHeight};
    }), {message: 'our panel on screen at the bottom in full screen'}).toEqual({box: true, atBottom: true});
    if (plates) {
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"] .subtitle-overlay--l2')).toBeVisible();
    }
}

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>}
 */
async function plateEn(page) {
    return ((await page.locator('#flib-yt-root .subtitle-l2').textContent()) ?? '').trim();
}

/**
 * The EN text of the cue the stand's clock is in (fixture), or null between cues.
 * @param {string} videoId
 * @param {number} t
 * @returns {string|null}
 */
function cueTextAt(videoId, t) {
    const bundle = /** @type {{cues: Array<{start: number, end: number, text_en: string}>}} */ (fixture(`subtitles-${videoId}.json`));
    return bundle.cues.find((c) => t >= c.start && t < c.end)?.text_en ?? null;
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
async function shot(page, name) {
    if (SHOTS === null) { return; }
    fs.mkdirSync(SHOTS, {recursive: true});
    await page.screenshot({path: path.join(SHOTS, name)});
}

/**
 * @param {import('@playwright/test').Locator} locator
 * @param {string} name
 */
async function shotEl(locator, name) {
    if (SHOTS === null) { return; }
    fs.mkdirSync(SHOTS, {recursive: true});
    await locator.screenshot({path: path.join(SHOTS, name)});
}

/**
 * The action popup at its own size (it is a tab here, sized like the browser's popup).
 * @param {import('@playwright/test').Page} popup
 * @param {string} name
 */
async function shotPopup(popup, name) {
    if (SHOTS === null) { return; }
    // About the size Chrome gives the action popup.
    await popup.setViewportSize({width: 460, height: 340});
    await popup.waitForTimeout(200);
    await shot(popup, name);
}

/**
 * What is on top at the centre of the first `selector`: 'self' when it (or its child) is the hit.
 * `forcePointer` gives the element pointer-events for the probe (the toast has none; elementFromPoint skips such nodes).
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 * @param {boolean} [forcePointer]
 * @returns {Promise<string>}
 */
async function topAt(page, selector, forcePointer = false) {
    return await page.locator(selector).first().evaluate((el, force) => {
        const node = /** @type {HTMLElement} */ (el);
        const before = node.style.pointerEvents;
        if (force) { node.style.pointerEvents = 'auto'; }
        const b = node.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + Math.min(b.height / 2, 12));
        if (force) { node.style.pointerEvents = before; }
        if (hit === null) { return 'nothing'; }
        return node.contains(hit) ? 'self' : `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`;
    }, forcePointer);
}

/**
 * Seeks the stand through YouTube's own API (as a viewer using YouTube's controls).
 * @param {import('@playwright/test').Page} page
 * @param {number} t
 */
async function seekYoutube(page, t) {
    await page.evaluate((s) => { window.stand.player.seekTo(s, true); }, t);
}

/**
 * The menu's quick cell of a function that came from the copy's button row (hidden in normal mode; pinned by default).
 * @param {import('@playwright/test').Page} page
 * @param {'translate' | 'ab' | 'shadow' | 'fit'} id
 * @returns {import('@playwright/test').Locator}
 */
function menuControl(page, id) {
    return page.locator(`#flib-yt-root [data-testid="quick-${id}"]`);
}

/**
 * Clicks the SUB box of cue `index` (sets A-B to the cue and seeks to A), turns the A-B loop on and
 * sets the pause at B to `pause` seconds with the copy's own mini-scale.
 * @param {import('@playwright/test').Page} page
 * @param {number} index
 * @param {number} pause
 * @returns {Promise<{start: number, end: number}>} The cue (fixture).
 */
async function setupLoop(page, index, pause) {
    const cue = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues[index];
    await page.locator('#flib-yt-root [data-cue]').nth(index).click();
    const bar = page.locator('#flib-yt-root [data-workspace-bar]');
    await expect(bar).toHaveAttribute('data-ab-start', String(cue.start));
    await expect(bar).toHaveAttribute('data-ab-end', String(cue.end));
    // The copy's A-B pill (hidden in normal mode) mirrors the loop; the menu's A-B toggles it.
    const loop = page.locator('#flib-yt-root [data-loop-active]');
    if ((await loop.getAttribute('data-loop-active')) !== 'true') { await menuControl(page, 'ab').click(); }
    await expect(loop).toHaveAttribute('data-loop-active', 'true');
    if (pause > 0) {
        await page.locator('#flib-yt-root [data-testid="pause-at-b-add"]').click();
        const scale = page.locator('#flib-yt-root [data-testid="pause-at-b-scale"]');
        const box = await scale.boundingBox();
        if (box === null) { throw new Error('no pause scale'); }
        // 96 px = 2.5 s, snapped to 0.1 s.
        await page.mouse.click(box.x + Math.min((box.width * pause) / 2.5, box.width - 0.5), box.y + box.height / 2);
        await expect(page.locator('#flib-yt-root [data-testid="pause-at-b-pill"]')).toContainText(pause.toFixed(1));
    }
    return cue;
}

/**
 * Posts a layer command from the page itself (as a page script could) and returns how many bridge
 * snapshots arrived within `ms`: 0 means no page-world bridge is listening.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 * @param {number} [ms]
 * @returns {Promise<number>}
 */
async function probeBridge(page, name, ms = 400) {
    const before = await page.evaluate(() => window.standBridgeLog.snapshots);
    await page.evaluate((n) => { window.postMessage({source: 'flib-yt-bridge', v: 1, from: 'layer', kind: 'command', command: {name: n}}, location.origin); }, name);
    await page.waitForTimeout(ms);
    return (await page.evaluate(() => window.standBridgeLog.snapshots)) - before;
}

/**
 * Whether panel.css applies in the page: the z-index its rule gives the layer's portal node
 * ('1300'), on a probe node; 'auto' without the sheet.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>}
 */
async function panelCssProbe(page) {
    return await page.evaluate(() => {
        const el = document.createElement('div');
        el.id = 'flib-yt-portals';
        document.body.append(el);
        const z = getComputedStyle(el).zIndex;
        el.remove();
        return z;
    });
}

/**
 * Snapshots the bridge posts within `ms` (the tab must be in front: rAF).
 * @param {import('@playwright/test').Page} page
 * @param {number} ms
 * @returns {Promise<number>}
 */
async function snapshotsDuring(page, ms) {
    const before = await page.evaluate(() => window.standBridgeLog.snapshots);
    await page.waitForTimeout(ms);
    return (await page.evaluate(() => window.standBridgeLog.snapshots)) - before;
}

// ---------------------------------------------------------------------------------------------

test.describe('flib-youtube offline stand', () => {
    test('beta off: none of the panel code is loaded', async ({stand}) => {
        await disableBeta(stand);
        const page = await openStand(stand);
        await page.waitForTimeout(3000);
        expect(await page.locator('#flib-yt-root, #flib-yt-portals').count()).toBe(0);
        // No page-world bridge: nothing answers a command, not even one that starts polling.
        expect(await page.evaluate(() => window.standBridgeLog.snapshots)).toBe(0);
        expect(await probeBridge(page, 'requestSnapshot')).toBe(0);
        expect(await probeBridge(page, 'subscribe')).toBe(0);
        // No panel.css: its rules for the portal node would apply to a probe node.
        const probe = await page.evaluate(() => {
            const el = document.createElement('div');
            el.id = 'flib-yt-portals';
            document.body.append(el);
            const z = getComputedStyle(el).zIndex;
            el.remove();
            return z;
        });
        expect(probe).toBe('auto');
        // No request for the panel's files (fonts, assets) or through the panel's proxy.
        expect(stand.net.filter((r) => /lib\/flib-youtube\/|youtube\.com\/fonts\/|flib\.club/.test(r.url))).toEqual([]);
        // The popup has no «C» button.
        const popup = await stand.context.newPage();
        await popup.goto(`chrome-extension://${stand.extensionId}/action-popup.html`);
        await popup.waitForTimeout(500);
        await expect(popup.locator('.action-flib-youtube')).toBeHidden();
    });

    test('fresh install: the player is enabled, the panel stays closed until «C», the line follows the video', async ({stand}) => {
        expect(await backend(stand, 'flibYoutubeGetState')).toMatchObject({beta: true, panelVisible: false});
        await expect.poll(() => registeredFlibScripts(stand)).toHaveLength(3);
        const page = await openStand(stand);
        // M1: with the panel hidden the bridge is idle - no snapshot in 1.5 s while the video plays.
        await page.waitForTimeout(1500);
        expect(await page.evaluate(() => window.standBridgeLog.snapshots), 'idle bridge while hidden').toBe(0);
        // Positive control for the beta-off probes: the bridge is there and answers.
        expect(await probeBridge(page, 'requestSnapshot')).toBe(1);
        expect(await page.locator('#flib-yt-root').count()).toBe(0); // «C» not pressed yet
        const popup = await openActionPopup(stand, page);
        await expect(popup.locator('.action-flib-youtube')).toHaveAttribute('aria-pressed', 'false');
        await shotPopup(popup, '09-popup-closed.png');
        await clickC(popup, true);
        await shotPopup(popup, '09-popup-C.png');
        await page.bringToFront();
        await waitPanelReady(page);

        // Under the player: the container is the node right before #below, below #movie_player.
        expect(await page.evaluate(() => document.getElementById('below')?.previousElementSibling?.id)).toBe('flib-yt-root');
        const player = await rect(page, '#movie_player');
        const container = await rect(page, '#flib-yt-root');
        expect(container.y).toBeGreaterThanOrEqual(player.y + player.height - 1);
        expect(Math.abs(container.x - player.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(container.width - player.width)).toBeLessThanOrEqual(1);
        await expectStageOnPlayer(page, 'default');

        // The EN plate shows the fixture cue of the current time, and changes as the video plays.
        await seekYoutube(page, 3);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 3));
        await expect.poll(() => plateEn(page), {timeout: 8000}).toBe(cueTextAt(VIDEO_A, 4.5));
        // EN + RU.
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await page.waitForTimeout(400);
        await shot(page, '01-default.png');

        // EN only, then hidden.
        await setRailMode(page, 'en');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(0);
        await shot(page, '04-en-only.png');
        await setRailMode(page, 'off');
        await expect(page.locator('#flib-yt-root .subtitle-l2')).toHaveCount(0);
        await shot(page, '05-hidden-subs.png');

        // «C» again: the panel goes, the plates go.
        await openActionPopup(stand, page).then(async (p) => { await clickC(p, false); });
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
    });

    test('normal mode: no top bar or progress strip; the menu: quick panel (logo, seven pins), the sheet «Все функции», pins kept, modes, chat, settings', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const rail = page.locator('#flib-yt-root [data-testid="left-rail"]');
        await expect(rail).toBeVisible();
        await expect(page.locator('#flib-yt-root .video-topbar')).toBeHidden();
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeHidden();
        const quickIds = async () => await page.locator('#flib-yt-root [data-testid="menu-quick"] > *').evaluateAll((els) => els.map((el) => /** @type {HTMLElement} */ (el).dataset.testid));
        const DEFAULT_QUICK = ['quick-logo', 'quick-route', 'quick-subs', 'quick-translate', 'quick-ab', 'quick-shadow', 'quick-fit', 'quick-settings'];
        expect(await quickIds()).toEqual(DEFAULT_QUICK);
        // A fixed 240 px block as tall as the panel; the eight cells in a 4 x 2 grid inside it.
        const grid = await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const menu = /** @type {HTMLElement} */ (root.querySelector('[data-testid="left-rail"]')).getBoundingClientRect();
            const main = /** @type {HTMLElement} */ (root.querySelector('.player-main')).getBoundingClientRect();
            const cells = [...root.querySelectorAll('[data-testid="menu-quick"] > *')].map((el) => el.getBoundingClientRect());
            return {
                width: menu.width,
                height: menu.height,
                mainHeight: main.height,
                cols: new Set(cells.map((c) => Math.round(c.left))).size,
                rows: new Set(cells.map((c) => Math.round(c.top))).size,
                inside: cells.every((c) => c.width > 0 && c.left >= menu.left - 0.5 && c.right <= menu.right + 0.5 && c.top >= menu.top - 0.5 && c.bottom <= menu.bottom + 0.5),
            };
        });
        console.log(`MENU-QUICK ${JSON.stringify(grid)}`);
        expect(grid.width).toBe(240);
        expect(Math.abs(grid.height - grid.mainHeight), 'the menu is as tall as the panel').toBeLessThanOrEqual(1);
        expect([grid.cols, grid.rows, grid.inside]).toEqual([4, 2, true]);
        // Tooltips: the label (or the copy's title); the subtitle cell shows its value.
        await expect(page.locator('#flib-yt-root [data-testid="quick-route"]')).toHaveAttribute('title', 'Мой маршрут');
        await expect(page.locator('#flib-yt-root [data-testid="quick-route"]')).toBeEnabled();
        await expect(page.locator('#flib-yt-root [data-testid="quick-more"]'), 'no «⋯» cell').toHaveCount(0);
        await expect(page.locator('#flib-yt-root [data-testid="quick-settings"]')).toHaveAttribute('title', 'Настройки субтитров');
        await shot(page, 't3-rail.png');

        // The subtitle cell cycles EN -> EN+RU -> Скрыть -> EN (the copy's default is EN+RU).
        await seekYoutube(page, 16.5);
        const subs = page.locator('#flib-yt-root [data-testid="quick-subs"]');
        await expect(subs).toHaveText('EN+RU');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await subs.click();
        await expect(subs).toHaveText('Скрыть');
        await expect(page.locator('#flib-yt-root .subtitle-l2')).toHaveCount(0);
        await subs.click();
        await expect(subs).toHaveText('EN');
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(0);
        await subs.click();
        await expect(subs).toHaveText('EN+RU');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(1);

        // The sheet: four groups of the eight functions, over the video above the panel; focus inside.
        const sheet = page.locator('#flib-yt-root [data-testid="menu-sheet"]');
        await expect(sheet).toBeHidden();
        await openMenuSheet(page);
        expect(await sheet.locator('section').evaluateAll((els) => els.map((g) => [g.querySelector('h3')?.textContent, [...g.querySelectorAll('[data-testid^="sheet-row-"]')].map((r) => /** @type {HTMLElement} */ (r).dataset.testid)]))).toEqual([
            ['Субтитры', ['sheet-row-subs', 'sheet-row-translate']],
            ['Воспроизведение', ['sheet-row-ab', 'sheet-row-fit']],
            ['Практика', ['sheet-row-shadow', 'sheet-row-chat']],
            ['Прочее', ['sheet-row-route', 'sheet-row-settings']],
        ]);
        expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null), 'focus moves into the sheet').toBe('menu-sheet');
        const placed = await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const s = /** @type {HTMLElement} */ (root.querySelector('[data-testid="menu-sheet"]')).getBoundingClientRect();
            const menu = /** @type {HTMLElement} */ (root.querySelector('[data-testid="left-rail"]')).getBoundingClientRect();
            const player = /** @type {HTMLElement} */ (document.getElementById('movie_player')).getBoundingClientRect();
            return {left: s.left - menu.left, bottom: s.bottom - menu.top, width: s.width, height: s.height, top: s.top - player.top, playerWidth: player.width};
        });
        console.log(`MENU-SHEET ${JSON.stringify(placed)}`);
        expect(Math.abs(placed.left), 'the sheet starts at the menu\'s left edge').toBeLessThanOrEqual(0.5);
        expect(Math.abs(placed.bottom), 'the sheet stands on the panel\'s top edge').toBeLessThanOrEqual(0.5);
        expect(placed.width).toBe(Math.min(880, placed.playerWidth - 12));
        expect(placed.height).toBeLessThanOrEqual(300);
        expect(await topAt(page, '#flib-yt-root [data-testid="sheet-row-fit"]'), 'the sheet over the video').toBe('self');
        await shot(page, 't3-rail-open.png');

        // The segmented control sets a mode directly; the switches open the settings drawer and the chat.
        await sheet.locator('[data-testid="rail-sub-mode-off"]').click();
        await expect(subs).toHaveText('Скрыть');
        await sheet.locator('[data-testid="rail-sub-mode-enru"]').click();
        await expect(subs).toHaveText('EN+RU');
        await sheet.locator('[data-testid="rail-settings"]').click();
        await expect(page.locator('#flib-yt-root .settings-drawer')).toHaveClass(/open/);
        await expect(sheet.locator('[data-testid="rail-settings"]')).toHaveAttribute('aria-checked', 'true');
        await sheet.locator('[data-testid="rail-settings"]').click();
        await expect(page.locator('#flib-yt-root .settings-drawer')).not.toHaveClass(/open/);

        // Esc closes it; neither YouTube nor the copy gets the key; focus goes back to FB.
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveAttribute('data-open', 'false');
        await expect(sheet).toBeHidden();
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), keysBefore), 'Esc is the sheet\'s alone').toEqual([]);
        expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null), 'focus back on FB').toBe('quick-logo');
        // A click outside closes it.
        await openMenuSheet(page);
        await page.locator('#below h1').click();
        await expect(sheet).toHaveAttribute('data-open', 'false');
        // ✕ closes it.
        await openMenuSheet(page);
        await closeMenuSheet(page);

        // Pins: an eighth is refused with a note; unpin Fit, pin the chat; kept over a remount of the panel.
        await openMenuSheet(page);
        await sheet.locator('[data-testid="pin-chat"]').click();
        await expect(page.locator('#flib-yt-root [data-testid="menu-toast"]')).toHaveText('В меню под плеером 7 мест — сначала уберите одну функцию');
        expect(await quickIds()).toEqual(DEFAULT_QUICK);
        await sheet.locator('[data-testid="pin-fit"]').click();
        await sheet.locator('[data-testid="pin-chat"]').click();
        const PINNED = ['quick-logo', 'quick-route', 'quick-subs', 'quick-translate', 'quick-ab', 'quick-shadow', 'quick-settings', 'quick-chat'];
        expect(await quickIds()).toEqual(PINNED);
        await closeMenuSheet(page);
        await page.locator('#flib-yt-root [data-testid="quick-chat"]').click();
        await expect(page.locator('#flib-yt-root .video-chat-panel')).toHaveClass(/open/);
        await expect(page.locator('#flib-yt-root [data-testid="quick-chat"]')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#flib-yt-root [data-testid="quick-chat"]').click();
        await expect(page.locator('#flib-yt-root .video-chat-panel')).not.toHaveClass(/open/);
        await expect.poll(() => stand.ext.evaluate(async () => (await chrome.storage.local.get('flibYt:yt:quickPins'))['flibYt:yt:quickPins'])).toBe(JSON.stringify(['route', 'subs', 'translate', 'ab', 'shadow', 'settings', 'chat']));
        await backend(stand, 'flibYoutubeSetPanelVisible', {visible: false});
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
        await showPanel(stand, page);
        expect(await quickIds(), 'pins kept over a remount').toEqual(PINNED);
        await page.reload();
        await waitPanelReady(page);
        expect(await quickIds(), 'pins kept over a reload').toEqual(PINNED);
    });

    test('normal mode: no button row under the timeline; the menu\'s Перевести, A-B, Шадоуинг and Fit do what the row\'s buttons do', async ({stand}) => {
        await enableBeta(stand);
        await setPersonalKey(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const row = page.locator('#flib-yt-root [data-yt-transport-row]');
        await expect(row).toHaveCount(1); // mounted: its state and handlers are the copy's
        await expect(row).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-tour="player-dictation"]')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-tour="player-drill"]')).toBeHidden();
        const pill = {
            loop: page.locator('#flib-yt-root [data-loop-active]'),
            translate: page.locator('#flib-yt-root [data-testid="translate-pill"]'),
            fit: page.locator('#flib-yt-root [data-yt-transport-row] button', {hasText: /^Fit$/}),
            shadow: page.locator('#flib-yt-root [data-yt-transport-row] button', {hasText: /Шадоуинг/}),
        };

        // A-B: the menu toggles the copy's loop, both ways, and shows its state.
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        await page.locator('#flib-yt-root [data-cue]').nth(3).click();
        const cue3 = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues[3];
        await expect(bar).toHaveAttribute('data-ab-start', String(cue3.start));
        await expect(pill.loop).toHaveAttribute('data-loop-active', 'false');
        await expect(menuControl(page, 'ab')).toHaveAttribute('aria-pressed', 'false');
        await expect(menuControl(page, 'ab')).toHaveAttribute('title', `${await pill.loop.getAttribute('title') ?? ''} · A`);
        await menuControl(page, 'ab').click();
        await expect(pill.loop).toHaveAttribute('data-loop-active', 'true');
        await expect(menuControl(page, 'ab')).toHaveAttribute('aria-pressed', 'true');
        await expect(menuControl(page, 'ab')).toHaveAttribute('title', `${await pill.loop.getAttribute('title') ?? ''} · A`);
        await menuControl(page, 'ab').click();
        await expect(pill.loop).toHaveAttribute('data-loop-active', 'false');
        await expect(menuControl(page, 'ab')).toHaveAttribute('aria-pressed', 'false');

        // Fit: the view becomes the A-B range (cue 3) with the copy's margins, exactly as the row's Fit does.
        /** @returns {Promise<{count: number, widest: number, sig: string}>} The cue boxes drawn: how many, the widest one's share of the track, their places. */
        const view = async () => await page.evaluate(() => {
            const track = /** @type {HTMLElement} */ (document.querySelector('#flib-yt-root [data-workspace-bar]')).getBoundingClientRect();
            const boxes = [...document.querySelectorAll('#flib-yt-root [data-cue]')].map((el) => el.getBoundingClientRect());
            return {
                count: boxes.length,
                widest: Math.max(0, ...boxes.map((b) => Math.round((b.width / track.width) * 1000) / 1000)),
                sig: boxes.map((b) => `${Math.round(b.left)}:${Math.round(b.width)}`).join(' '),
            };
        });
        const before = await view();
        await menuControl(page, 'fit').click();
        await expect.poll(async () => (await view()).widest, {message: 'the menu\'s Fit zooms onto the A-B range'}).toBeGreaterThan(0.5);
        const byMenu = await view();
        console.log(`FIT-VIEW before ${before.count} boxes, widest ${before.widest}; after ${byMenu.count}, widest ${byMenu.widest}`);
        // Back out with the copy's own wheel (pan), then the row's hidden Fit: the same view.
        const box = await bar.boundingBox();
        if (box === null) { throw new Error('no bar'); }
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 300);
        await expect.poll(async () => (await view()).sig).not.toBe(byMenu.sig);
        await pill.fit.evaluate((el) => { /** @type {HTMLElement} */ (el).click(); });
        await expect.poll(async () => (await view()).sig, {message: 'the row\'s Fit gives the same view'}).toBe(byMenu.sig);

        // Перевести: mirrors the pill's disabled state and title; between two cues there is nothing to translate.
        await seekYoutube(page, 44.7);
        await expect.poll(() => pill.translate.isDisabled()).toBe(true);
        await expect(menuControl(page, 'translate')).toBeDisabled();
        // Cue 11 has no RU in the corpus: the menu sends the request and RU appears.
        await seekYoutube(page, 46);
        await expect(menuControl(page, 'translate')).toBeEnabled();
        await expect(menuControl(page, 'translate')).toHaveAttribute('title', await pill.translate.getAttribute('title') ?? '');
        // The background translates it with the personal key (the stand's gateway), never the site's BFF.
        await menuControl(page, 'translate').click();
        await expect.poll(() => chatRequests(stand)).toBe(1);
        expect(bffTranslateRequests(stand)).toBe(0);
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Попробуйте тот же приём со своим любимым сериалом/);

        // Шадоуинг: the stand's guest has no Shadowing access, so the copy's pill is locked; the menu says the same.
        const locked = await pill.shadow.isDisabled();
        console.log(`SHADOW-LOCKED ${locked} ${await pill.shadow.getAttribute('title')}`);
        expect(await menuControl(page, 'shadow').isDisabled(), 'menu Шадоуинг disabled exactly when the pill is').toBe(locked);
        await expect(menuControl(page, 'shadow')).toHaveAttribute('title', await pill.shadow.getAttribute('title') ?? '');
        await shot(page, 'menu-row-gone.png');
    });

    test('key A toggles A-B as the menu\'s «A-B» does, in normal mode and in full screen; not while typing in a field, not with modifiers; YouTube never gets it', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const loop = page.locator('#flib-yt-root [data-loop-active]');
        const ab = menuControl(page, 'ab');
        await page.locator('#flib-yt-root [data-cue]').nth(3).click();
        const cue3 = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues[3];
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toHaveAttribute('data-ab-start', String(cue3.start));
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await page.locator('#below h1').click(); // focus in the page, not in a field
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);

        // A: on, and the menu's item shows it exactly as after its own click; A again: off.
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await expect(ab).toHaveAttribute('aria-pressed', 'true');
        await expect(ab).toHaveAttribute('title', `${await loop.getAttribute('title') ?? ''} · A`);
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await expect(ab).toHaveAttribute('aria-pressed', 'false');
        // The menu and the key are one toggle: on by the menu, off by A.
        await ab.click();
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await page.locator('#below h1').click();
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        // Plain A never reached the page (the key gate) while the panel is shown.
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key).filter((k) => k === 'a'), keysBefore)).toEqual([]);
        // With a modifier: not the panel's (the page gets it), the loop stays off.
        for (const combo of ['Shift+A', 'Alt+a']) {
            await page.keyboard.press(combo);
            await page.waitForTimeout(200);
            await expect(loop).toHaveAttribute('data-loop-active', 'false');
        }

        // Typing «a» in YouTube's search field: the field gets it, the loop stays off, YouTube gets the key.
        const search = page.locator('#search');
        await search.click();
        await page.keyboard.type('aa');
        await page.waitForTimeout(300);
        await expect(search).toHaveValue('aa');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await expect(ab).toHaveAttribute('aria-pressed', 'false');
        await search.fill('');

        // Full screen (YouTube's ⛶): A toggles there too; the copy's row shows the loop.
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null)).toBe(true);
        await expect(loop).toBeVisible();
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
    });

    test('key E cycles the subtitle mode EN → EN+RU → hidden → EN on the plate; the tooltip says «· E»; not in a text field; any keyboard layout (key «у» on KeyE); YouTube never gets it', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await setRailMode(page, 'en');
        const subs = page.locator('#flib-yt-root [data-testid="quick-subs"]');
        const l2 = page.locator('#flib-yt-root .subtitle-l2');
        const l1 = page.locator('#flib-yt-root .subtitle-l1');
        await expect(subs).toHaveText('EN');
        await expect(subs).toHaveAttribute('title', 'Субтитры: EN · E');
        await page.locator('#below h1').click();
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);

        await page.keyboard.press('e');
        await expect(subs).toHaveText('EN+RU');
        await expect(subs).toHaveAttribute('title', 'Субтитры: EN+RU · E');
        await expect(l1).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await page.keyboard.press('e');
        await expect(subs).toHaveText('Скрыть');
        await expect(subs).toHaveAttribute('title', 'Субтитры: скрыты · E');
        await expect(l2).toHaveCount(0);
        await page.keyboard.press('e');
        await expect(subs).toHaveText('EN');
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(l1).toHaveCount(0);
        // The sheet's row says the same.
        await openMenuSheet(page);
        await expect(page.locator('#flib-yt-root [data-testid="sheet-row-subs"]')).toHaveAttribute('title', 'Субтитры: EN · E');
        await closeMenuSheet(page);
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).filter((k) => k.code === 'KeyE').length, keysBefore), 'YouTube got E').toBe(0);

        // Russian layout: the same place on the keyboard (a trusted key event with key «у», code KeyE).
        await page.locator('#below h1').click();
        const cdp = await stand.context.newCDPSession(page);
        const russianE = async () => {
            await cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'у', code: 'KeyE', windowsVirtualKeyCode: 69, nativeVirtualKeyCode: 69, text: 'у', unmodifiedText: 'у'});
            await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'у', code: 'KeyE', windowsVirtualKeyCode: 69, nativeVirtualKeyCode: 69});
        };
        await russianE();
        await expect(subs).toHaveText('EN+RU');
        await russianE();
        await expect(subs).toHaveText('Скрыть');
        await russianE();
        await expect(subs).toHaveText('EN');
        await cdp.detach();

        // With a modifier: not the panel's.
        for (const combo of ['Shift+E', 'Alt+e']) {
            await page.keyboard.press(combo);
            await page.waitForTimeout(200);
            await expect(subs).toHaveText('EN');
        }
        // Typing «e» in YouTube's search field: typed, the mode stays.
        const search = page.locator('#search');
        await search.click();
        await page.keyboard.type('ee');
        await page.waitForTimeout(300);
        await expect(search).toHaveValue('ee');
        await expect(subs).toHaveText('EN');
        await search.fill('');

        // Full screen: E cycles there too.
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null)).toBe(true);
        await page.keyboard.press('e');
        await expect(l1).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
    });

    test('remapped keys from the settings (live, no reload, no remount): Q is A-B, A is YouTube\'s again; X cycles the subtitles; the tooltips name the bound keys', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const loop = page.locator('#flib-yt-root [data-loop-active]');
        const ab = menuControl(page, 'ab');
        const subs = page.locator('#flib-yt-root [data-testid="quick-subs"]');
        await page.locator('#flib-yt-root [data-cue]').nth(3).click();
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        // The box click seeks the (paused) video to the cue: wait until it is there.
        const cue3 = /** @type {{cues: Array<{start: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues[3];
        await expect.poll(() => page.evaluate(() => window.stand.video.currentTime)).toBeCloseTo(cue3.start, 0);
        // The mount is marked: a remount would make a new #flib-yt-root without the mark.
        await page.evaluate(() => { /** @type {HTMLElement} */ (document.getElementById('flib-yt-root')).dataset.standMark = 'first'; });
        const timeBefore = await page.evaluate(() => window.stand.video.currentTime);

        // Inject the map the way the settings page writes it (global.flibYoutube.hotkeys), the tab stays open.
        await setGlobalSetting(stand, 'global.flibYoutube.hotkeys', {subtitleMode: 'KeyX', panel: 'KeyZ', abLoop: 'KeyQ', lineLoop: 'KeyB', mute: 'KeyM', shadowKey: 'KeyS', shadowToggle: 'KeyR'});
        await expect(ab).toHaveAttribute('title', `${await loop.getAttribute('title') ?? ''} · Q`);
        await expect(subs).toHaveAttribute('title', /· X$/);
        await expect(page.locator('#flib-yt-root')).toHaveAttribute('data-stand-mark', 'first');
        expect(Math.abs(await page.evaluate(() => window.stand.video.currentTime) - timeBefore), 'playback position kept').toBeLessThan(0.5);

        await page.locator('#below h1').click();
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);
        // Q: the A-B toggle now.
        await page.keyboard.press('q');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await page.keyboard.press('q');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        // A: bound to nothing, so the page gets it and the loop stays off.
        await page.keyboard.press('a');
        await page.waitForTimeout(300);
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        const log = await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.code), keysBefore);
        expect(log.filter((c) => c === 'KeyQ'), 'YouTube got Q').toEqual([]);
        expect(log.filter((c) => c === 'KeyA'), 'YouTube gets A').toEqual(['KeyA']);
        // X cycles the subtitle mode, E is the page's.
        const before = await subs.textContent();
        await page.keyboard.press('x');
        await expect(subs).not.toHaveText(before ?? '');
        const afterX = await subs.textContent();
        await page.keyboard.press('e');
        await page.waitForTimeout(300);
        await expect(subs).toHaveText(afterX ?? '');
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).filter((k) => k.code === 'KeyE').length, keysBefore)).toBe(1);

        // Back to the defaults: A toggles again at once.
        await setGlobalSetting(stand, 'global.flibYoutube.hotkeys', {subtitleMode: 'KeyE', panel: 'KeyZ', abLoop: 'KeyA', lineLoop: 'KeyB', mute: 'KeyM', shadowKey: 'KeyS', shadowToggle: 'KeyR'});
        await expect(ab).toHaveAttribute('title', `${await loop.getAttribute('title') ?? ''} · A`);
        await page.locator('#below h1').click();
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await expect(page.locator('#flib-yt-root')).toHaveAttribute('data-stand-mark', 'first');
    });

    test('A-B on B and the line loop on Q: B toggles A-B over the set range exactly once (the line loop does not run), Q loops the current line', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await setGlobalSetting(stand, 'global.flibYoutube.hotkeys', {subtitleMode: 'KeyE', panel: 'KeyZ', abLoop: 'KeyB', lineLoop: 'KeyQ', mute: 'KeyM', shadowKey: 'KeyS', shadowToggle: 'KeyR'});
        const loop = page.locator('#flib-yt-root [data-loop-active]');
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        await expect(menuControl(page, 'ab')).toHaveAttribute('title', /· B$/);
        const cues = /** @type {{cues: Array<{start: number, end: number, text_en: string}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues;
        // The range: cue 3 (a box click); the playhead then plays into cue 6 (the copy's current line follows the
        // playback), so the current line is not the range.
        await page.locator('#flib-yt-root [data-cue]').nth(3).click();
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[3].start));
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        const toCue6 = async () => {
            // Playing first (the copy follows the playhead from the player's snapshots), then the seek.
            await page.evaluate(() => { window.stand.player.playVideo(); });
            const playing = await page.evaluate(() => window.stand.video.currentTime);
            await expect.poll(() => page.evaluate(() => window.stand.video.currentTime)).toBeGreaterThan(playing + 0.2);
            await seekYoutube(page, cues[6].start + 0.3);
            await expect.poll(() => plateEn(page), {message: 'the current line is cue 6'}).toBe(cues[6].text_en);
            await page.evaluate(() => { window.stand.player.pauseVideo(); });
            await expect(bar).toHaveAttribute('data-ab-start', String(cues[3].start));
        };
        await toCue6();
        await page.locator('#below h1').click();

        // B: the A-B toggle over cue 3, once (twice would be off again; the line loop would move the range to cue 6).
        await page.keyboard.press('b');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await page.waitForTimeout(400);
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[3].start));
        await expect(bar).toHaveAttribute('data-ab-end', String(cues[3].end));
        await page.keyboard.press('b');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[3].start));

        // Q: the line loop, on the line under the playhead (cue 6).
        await toCue6();
        await page.locator('#below h1').click();
        await page.keyboard.press('q');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[6].start));
        await expect(bar).toHaveAttribute('data-ab-end', String(cues[6].end));
        // YouTube got neither key.
        expect(await page.evaluate(() => window.standKeyLog.filter((k) => k.code === 'KeyB' || k.code === 'KeyQ').length)).toBe(0);
    });

    test('settings: the section «Горячие клавиши панели YouTube» under the theme rebinds a key (Нажмите клавишу…, refusals explained, По умолчанию); the open panel takes it live', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        // The owner's screenshots in Russian.
        await setProfileSetting(stand, 'general.uiLanguage', 'ru');
        const settings = await openYoutubeSettings(stand);
        const section = settings.locator('#flib-youtube-hotkeys');
        await section.scrollIntoViewIfNeeded();
        await expect(section).toBeVisible();
        // Right under the theme.
        expect(await settings.evaluate(() => {
            const theme = document.querySelector('select[data-setting="global.flibYoutube.theme"]')?.closest('.settings-item');
            return theme?.nextElementSibling?.id ?? null;
        })).toBe('flib-youtube-hotkeys');
        const row = (/** @type {string} */ action) => section.locator(`[data-flib-yt-hotkey="${action}"]`);
        const keyOf = (/** @type {string} */ action) => row(action).locator('.flib-yt-hotkey-key');
        await expect(section.locator('.flib-yt-hotkey-key')).toHaveText(['E', 'Z', 'A', 'B', 'M', 'S', 'R']);
        await shotEl(section, 'hotkeys-01-settings-section.png');

        // Rebind the line loop: the row waits for a key.
        await keyOf('lineLoop').click();
        await expect(keyOf('lineLoop')).toHaveAttribute('aria-pressed', 'true');
        await expect(keyOf('lineLoop')).toHaveText(/…$/);
        await shotEl(section, 'hotkeys-02-rebind-in-progress.png');
        // F is refused, with the reason under the row.
        await settings.keyboard.press('f');
        await expect(row('lineLoop').locator('.flib-yt-hotkey-note')).toBeVisible();
        await expect(row('lineLoop').locator('.flib-yt-hotkey-note')).toHaveText(/F/);
        await expect(keyOf('lineLoop')).toHaveText('B');
        await shotEl(section, 'hotkeys-03-refusal.png');
        // Another row's key is refused too.
        await keyOf('lineLoop').click();
        await settings.keyboard.press('z');
        await expect(row('lineLoop').locator('.flib-yt-hotkey-note')).toHaveText(/Z/);
        // Esc cancels.
        await keyOf('lineLoop').click();
        await settings.keyboard.press('Escape');
        await expect(keyOf('lineLoop')).toHaveText('B');
        // Q is taken.
        await keyOf('lineLoop').click();
        await settings.keyboard.press('q');
        await expect(keyOf('lineLoop')).toHaveText('Q');
        await expect.poll(() => backend(stand, 'getSettings', {targets: [{path: 'global.flibYoutube.hotkeys', scope: 'global', optionsContext: null}]}).then((r) => /** @type {Array<{result: Record<string, string>}>} */ (r)[0].result.lineLoop)).toBe('KeyQ');

        // The open panel: Q loops the line now, without a reload.
        await page.bringToFront();
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const loop = page.locator('#flib-yt-root [data-loop-active]');
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await page.locator('#below h1').click();
        await page.keyboard.press('b');
        await page.waitForTimeout(300);
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await page.keyboard.press('q');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');

        // «По умолчанию» puts B back.
        await settings.bringToFront();
        await row('lineLoop').locator('.flib-yt-hotkey-default').click();
        await expect(keyOf('lineLoop')).toHaveText('B');
        await expect(row('lineLoop').locator('.flib-yt-hotkey-default')).toBeDisabled();
    });

    test('the panel\'s tooltip names the bound key (screenshot for the owner)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const subs = page.locator('#flib-yt-root [data-testid="quick-subs"]');
        await expect(subs).toHaveAttribute('title', 'Субтитры: EN+RU · E');
        await subs.hover();
        // A native title tooltip is not in a headless screenshot: the stand draws its text (the cell's real title)
        // under the cell for the picture only, then removes it.
        await page.evaluate(() => {
            const cell = /** @type {HTMLElement} */ (document.querySelector('#flib-yt-root [data-testid="quick-subs"]'));
            const b = cell.getBoundingClientRect();
            const tip = document.createElement('div');
            tip.id = 'stand-tooltip';
            tip.textContent = cell.title;
            Object.assign(tip.style, {position: 'fixed', left: `${b.left}px`, top: `${b.bottom + 4}px`, zIndex: '99999', font: '12px sans-serif', background: '#fff', color: '#000', border: '1px solid #767676', padding: '2px 6px', boxShadow: '1px 1px 3px rgba(0,0,0,.4)', whiteSpace: 'nowrap'});
            document.body.append(tip);
        });
        await shot(page, 'hotkeys-04-panel-tooltip.png');
        await page.evaluate(() => { document.getElementById('stand-tooltip')?.remove(); });
    });

    test('a coarse pointer (touch screen): the panel does not start collapsed, the menu and the timeline are there; the sheet names Z', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        const cdp = await stand.context.newCDPSession(page);
        await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});
        expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the emulation gives a coarse pointer').toBe(true);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeVisible();
        expect(await page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-collapsed'))).toBe(false);
        await openMenuSheet(page);
        await expect(page.locator('#flib-yt-root [data-testid="sheet-hint"]')).toContainText('Z — спрятать или показать панель');
        await cdp.detach();
    });

    test('a field in a shadow root (another extension\'s overlay, open or closed): «a» and «z» are typed, A-B and the panel stay, the page gets the keys', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const loop = page.locator('#flib-yt-root [data-loop-active]');
        await page.locator('#flib-yt-root [data-cue]').nth(3).click();
        await expect(loop).toHaveAttribute('data-loop-active', 'false');
        await page.evaluate(() => {
            const w = /** @type {{standClosedInput?: HTMLInputElement}} */ (/** @type {unknown} */ (window));
            const openHost = document.createElement('div');
            openHost.id = 'stand-open-host';
            const openInput = document.createElement('input');
            openInput.id = 'stand-open-input';
            openHost.attachShadow({mode: 'open'}).append(openInput);
            const closedHost = document.createElement('other-ext-overlay');
            const closedInput = document.createElement('input');
            closedHost.attachShadow({mode: 'closed'}).append(closedInput);
            w.standClosedInput = closedInput;
            document.body.append(openHost, closedHost);
        });
        /**
         * @param {string} which 'open' or 'closed'
         * @returns {Promise<string>} The field's value.
         */
        const typed = async (which) => await page.evaluate((w) => {
            if (w === 'open') {
                return /** @type {HTMLInputElement} */ (/** @type {ShadowRoot} */ (/** @type {HTMLElement} */ (document.getElementById('stand-open-host')).shadowRoot).getElementById('stand-open-input')).value;
            }
            return /** @type {{standClosedInput: HTMLInputElement}} */ (/** @type {unknown} */ (window)).standClosedInput.value;
        }, which);
        for (const which of ['open', 'closed']) {
            await page.evaluate((w) => {
                if (w === 'open') {
                    /** @type {HTMLInputElement} */ (/** @type {ShadowRoot} */ (/** @type {HTMLElement} */ (document.getElementById('stand-open-host')).shadowRoot).getElementById('stand-open-input')).focus();
                } else {
                    /** @type {{standClosedInput: HTMLInputElement}} */ (/** @type {unknown} */ (window)).standClosedInput.focus();
                }
            }, which);
            const keysBefore = await page.evaluate(() => window.standKeyLog.length);
            await page.keyboard.type('azaz');
            await page.waitForTimeout(300);
            expect(await typed(which), `${which} root: the letters are typed`).toBe('azaz');
            await expect(loop, `${which} root: A-B stays off`).toHaveAttribute('data-loop-active', 'false');
            await expect(page.locator('#flib-yt-root [data-workspace-bar]'), `${which} root: Z does not hide the panel`).toBeVisible();
            expect(await page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-collapsed'))).toBe(false);
            expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key).join(''), keysBefore), `${which} root: the page gets the keys`).toBe('azaz');
        }
        // Focus back in the page: A is the panel's again.
        await page.locator('#below h1').click();
        await page.keyboard.press('a');
        await expect(loop).toHaveAttribute('data-loop-active', 'true');
    });

    test('Z in normal mode hides the whole panel under the player (0 px, YouTube\'s title right under the player), the plates stay over the video; Z again brings it back at its height; the open sheet closes; full screen as before', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        /** @returns {Promise<{panel: number, gap: number, collapsed: boolean}>} The panel's in-flow height, #below's top minus the player's bottom. */
        const layout = async () => await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const player = /** @type {HTMLElement} */ (document.getElementById('movie_player'));
            const below = /** @type {HTMLElement} */ (document.querySelector('ytd-watch-flexy #below'));
            return {
                panel: Math.round(root.getBoundingClientRect().height * 10) / 10,
                gap: Math.round((below.getBoundingClientRect().top - player.getBoundingClientRect().bottom) * 10) / 10,
                collapsed: 'ytCollapsed' in root.dataset,
            };
        });
        /** @returns {Promise<boolean>} The EN plate is shown and lies inside the video's rectangle. */
        const plateOverVideo = async () => await page.evaluate(() => {
            const plate = document.querySelector('#flib-yt-root .subtitle-l2');
            const player = document.getElementById('movie_player');
            if (plate === null || player === null) { return false; }
            const p = plate.getBoundingClientRect();
            const v = player.getBoundingClientRect();
            const hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
            return p.width > 0 && p.height > 0 && p.top >= v.top && p.bottom <= v.bottom && hit !== null && plate.contains(hit);
        });
        const before = await layout();
        expect(before.collapsed).toBe(false);
        expect(before.panel).toBeGreaterThan(50);
        expect(Math.abs(before.gap - before.panel)).toBeLessThanOrEqual(1);
        expect(await plateOverVideo()).toBe(true);

        // Z with the menu's sheet open: everything goes, the sheet closes.
        await openMenuSheet(page);
        await page.keyboard.press('z');
        await expect.poll(async () => (await layout()).collapsed).toBe(true);
        const hidden = await layout();
        expect(hidden.panel).toBe(0);
        expect(Math.abs(hidden.gap)).toBeLessThanOrEqual(1);
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-testid="timeline-reopen"]')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toHaveCount(0);
        await expect(page.locator('#flib-yt-root [data-testid="menu-sheet"]')).not.toHaveAttribute('data-open', 'true');
        // The plates stay over the video, and follow it.
        expect(await plateOverVideo()).toBe(true);
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        // The fit (yt/fit.ts) settles on the 0 px panel: no write after settling, no error.
        const writes = await page.evaluate(async () => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const frame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });
            await frame();
            await frame();
            let n = 0;
            const mo = new MutationObserver((records) => { n += records.length; });
            mo.observe(root, {attributes: true, attributeFilter: ['style', 'data-yt-fit']});
            await new Promise((resolve) => { setTimeout(resolve, 600); });
            mo.disconnect();
            return n;
        });
        expect(writes, 'fit writes after settling on the hidden panel').toBe(0);
        expect(stand.consoleErrors.filter((l) => !l.includes('Failed to load resource'))).toEqual([]);
        await shot(page, 'z-normal-hidden.png');

        // Z again: the panel at its height, the sheet still closed.
        await page.locator('#below h1').click();
        await page.keyboard.press('z');
        await expect.poll(async () => (await layout()).collapsed).toBe(false);
        await expect.poll(async () => Math.abs((await layout()).panel - before.panel), {message: 'the panel comes back at its height'}).toBeLessThanOrEqual(1);
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-testid="menu-sheet"]')).not.toHaveAttribute('data-open', 'true');
        expect(await plateOverVideo()).toBe(true);

        // Full screen: Z hides our panel there and YouTube's bar comes back, as before; Z again: the panel.
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs-panel') ?? null)).toBe(true);
        const ytBar = page.locator('#movie_player .ytp-chrome-bottom');
        await expect(ytBar).toBeHidden();
        await page.keyboard.press('z');
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toHaveCount(0);
        await expect(ytBar).toBeVisible();
        expect(await plateOverVideo()).toBe(true);
        await page.keyboard.press('z');
        await expect(page.locator('#flib-yt-root [data-workspace-bar]')).toBeVisible();
        await expect(ytBar).toBeHidden();
    });

    test('normal mode: the plates are over the video in the stage, the timeline track starts right under the player; «Скрыть» shows no plates', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.scrollTo(0, 0); });
        /**
         * Every plate shown is in the stage's .overlay and inside #movie_player's rectangle.
         * @param {number} count
         */
        const expectPlatesOnVideo = async (count) => {
            const plates = page.locator('#flib-yt-root .subtitle-overlay');
            await expect(plates).toHaveCount(count);
            await expect(page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay')).toHaveCount(count);
            await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"]')).toHaveCount(0);
            const player = await rect(page, '#movie_player');
            for (let i = 0; i < count; i++) {
                const r = await plates.nth(i).evaluate((el) => {
                    const b = el.getBoundingClientRect();
                    return {x: b.x, y: b.y, width: b.width, height: b.height, cls: String(el.className)};
                });
                expect(r.width * r.height, `${r.cls}: has a box`).toBeGreaterThan(0);
                expect(r.x, `${r.cls}: inside the video (left)`).toBeGreaterThanOrEqual(player.x - 1);
                expect(r.y, `${r.cls}: inside the video (top)`).toBeGreaterThanOrEqual(player.y - 1);
                expect(r.x + r.width, `${r.cls}: inside the video (right)`).toBeLessThanOrEqual(player.x + player.width + 1);
                expect(r.y + r.height, `${r.cls}: inside the video (bottom)`).toBeLessThanOrEqual(player.y + player.height + 1);
            }
        };

        // EN + RU.
        await setRailMode(page, 'enru');
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await expectPlatesOnVideo(2);
        await expect(page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay--l2')).toHaveCount(1);
        await expect(page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay--l1')).toHaveCount(1);

        // The copy's timeline track ([data-workspace-bar]: the cue boxes, the copy's own selector for it) is the
        // first thing under the player, flush (spec «Дорожка помещается под плеером» item 1: layer.css drops the copy's
        // 16 px top padding of .player-page): no plates, no top bar, no progress strip, no gap between them.
        const player = await rect(page, '#movie_player');
        const track = await rect(page, '#flib-yt-root [data-workspace-bar]');
        const gap = track.y - (player.y + player.height);
        console.log(`TRACK-GAP ${gap}`);
        expect(gap, 'track starts under the player').toBeGreaterThanOrEqual(-1);
        expect(gap, 'track directly under the player').toBeLessThanOrEqual(1);
        await expect(page.locator('#flib-yt-root [data-workspace-bar] [data-cue]').first()).toBeVisible();

        // Word clicks reach the copy (the site's word window).
        await page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}).click();
        await expect(page.locator('[data-testid="word-popup"]')).toBeVisible();
        await page.locator('[data-testid="word-popup"] .wp-close').click();
        await page.waitForTimeout(150);
        await shot(page, 't5-plates-on-video.png');

        // EN only: one plate, on the video.
        await setRailMode(page, 'en');
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(0);
        await expectPlatesOnVideo(1);
        // «Скрыть» (the copy's hidden mode): no plates; the track stays where it was.
        await setRailMode(page, 'off');
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expect(page.locator('#flib-yt-root .subtitle-overlay')).toHaveCount(0);
        await expect(page.locator('#flib-yt-root .subtitle-l2')).toHaveCount(0);
        expect(Math.abs((await rect(page, '#flib-yt-root [data-workspace-bar]')).y - track.y), 'track does not move').toBeLessThanOrEqual(1);

        // Panel height at 1440x900 (report): the container's height and where the settings button is.
        await setRailMode(page, 'enru');
        const heights = await page.evaluate(() => ({
            container: document.getElementById('flib-yt-root')?.getBoundingClientRect().height,
            settingsBottom: document.querySelector('#flib-yt-root [data-testid="rail-settings"]')?.getBoundingClientRect().bottom,
            viewport: window.innerHeight,
        }));
        console.log(`PANEL-HEIGHT ${JSON.stringify(heights)}`);
    });

    test('normal mode: the timeline fits under the player (flush, scaled to the window, floor 0.5, no upscaling); clicks and drags land; the menu\'s cells and sheet fit; popovers unscaled', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await setRailMode(page, 'en');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        /** @typedef {{scale: number, zoom: string, panelTop: number, panelBottom: number, playerBottom: number, vh: number, track: number, room: number, natural: number, lift: number}} Fit */
        /** @returns {Promise<Fit>} */
        const fit = async () => await page.evaluate(() => {
            window.scrollTo(0, 0);
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const lift = /** @type {HTMLElement} */ (root.querySelector('.workspace-lift'));
            const r = root.getBoundingClientRect();
            return {
                scale: Number(root.style.getPropertyValue('--flib-yt-fit')),
                zoom: getComputedStyle(lift).zoom,
                panelTop: r.top,
                panelBottom: r.bottom,
                playerBottom: /** @type {HTMLElement} */ (document.getElementById('movie_player')).getBoundingClientRect().bottom,
                vh: window.innerHeight,
                track: /** @type {HTMLElement} */ (root.querySelector('[data-workspace-bar]')).getBoundingClientRect().width,
                // The width the timeline has in the panel (.fs-root, not zoomed); the menu's columns take the rest.
                room: /** @type {HTMLElement} */ (root.querySelector('.fs-root')).getBoundingClientRect().width,
                natural: lift.offsetHeight,
                lift: lift.getBoundingClientRect().height,
            };
        });
        /**
         * Waits until the scale is settled in the given range and returns the state.
         * @param {number} lo
         * @param {number} hi
         * @returns {Promise<Fit>}
         */
        const settled = async (lo, hi) => {
            await expect.poll(async () => {
                const f = await fit();
                return f.scale >= lo && f.scale <= hi && Math.abs(f.lift - f.natural * f.scale) < 1;
            }, {message: `scale in [${lo}, ${hi}]`}).toBe(true);
            await page.waitForTimeout(200);
            return await fit();
        };
        /**
         * The word window opened from the EN plate.
         * @returns {Promise<{x: number, y: number, width: number, height: number}>} Its box.
         */
        const wordWindow = async () => {
            await seekYoutube(page, 16.5);
            await page.evaluate(() => { window.stand.player.pauseVideo(); });
            await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
            await page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}).click();
            const popup = page.locator('[data-testid="word-popup"]');
            await expect(popup).toBeVisible();
            const box = await popup.boundingBox();
            await page.locator('[data-testid="word-popup"] .wp-close').click();
            await expect(popup).toHaveCount(0);
            if (box === null) { throw new Error('no word window'); }
            return box;
        };

        // Lots of room (1440x900): scale 1, never above; the panel starts right at the player's bottom.
        const roomy = await settled(1, 1);
        console.log(`FIT-ROOMY ${JSON.stringify(roomy)}`);
        expect(roomy.zoom).toBe('1');
        expect(Math.abs(roomy.panelTop - roomy.playerBottom), 'panel flush under the player').toBeLessThanOrEqual(1);
        expect(roomy.panelBottom, 'enough room: the panel ends above the window edge').toBeLessThanOrEqual(roomy.vh);
        const wordUnscaled = await wordWindow();

        // Little room (760 px tall, same player): the panel ends at the window's bottom edge, the track keeps its width.
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        const tight = await settled(0.5001, 0.9999);
        console.log(`FIT-TIGHT ${JSON.stringify(tight)}`);
        expect(Math.abs(tight.panelTop - tight.playerBottom), 'panel flush under the player').toBeLessThanOrEqual(1);
        expect(Math.abs(tight.panelBottom - tight.vh), 'panel ends at the window edge').toBeLessThanOrEqual(2);
        // The zoom keeps the track as wide as the room the panel gives it (the rest is the menu's 240 px).
        expect(Math.abs(roomy.track - roomy.room), 'unscaled track fills its room').toBeLessThanOrEqual(2);
        expect(Math.abs(tight.track - tight.room), 'visible track width unchanged by the zoom').toBeLessThanOrEqual(2);
        expect(Number(tight.zoom)).toBeCloseTo(tight.scale, 3);
        // A screenshot right after the resize may catch the timeline unpainted (headless compositor, measured): later.
        await page.waitForTimeout(1500);
        await shot(page, 't6-fit-tight.png');

        // The menu: every quick cell inside the panel's rectangle and the menu's box, on top.
        const cellsInside = async () => await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const panel = root.getBoundingClientRect();
            const box = /** @type {HTMLElement} */ (root.querySelector('[data-testid="left-rail"]')).getBoundingClientRect();
            return [...root.querySelectorAll('[data-testid="menu-quick"] > *')].map((el) => {
                const b = el.getBoundingClientRect();
                return {
                    id: /** @type {HTMLElement} */ (el).dataset.testid,
                    inside: b.width > 0 && b.height > 0 && b.left >= panel.left - 1 && b.right <= panel.right + 1 && b.top >= panel.top - 1 && b.bottom <= panel.bottom + 1,
                    inRail: b.left >= box.left - 0.5 && b.right <= box.right + 0.5 && b.top >= box.top - 0.5 && b.bottom <= box.bottom + 0.5,
                    hit: (() => { const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return h !== null && el.contains(h); })(),
                };
            });
        });
        /**
         * The sheet stands on the panel's top edge and stays inside the room up to the player's top, at most 300 px.
         * @param {string} name
         */
        const sheetInRoom = async (name) => {
            await openMenuSheet(page);
            const r = await page.evaluate(() => {
                window.scrollTo(0, 0);
                const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
                const sheetBox = /** @type {HTMLElement} */ (root.querySelector('[data-testid="menu-sheet"]')).getBoundingClientRect();
                const playerTop = /** @type {HTMLElement} */ (document.getElementById('movie_player')).getBoundingClientRect().top;
                return {top: sheetBox.top, bottom: sheetBox.bottom, height: sheetBox.height, playerTop, panelTop: root.getBoundingClientRect().top};
            });
            console.log(`SHEET-ROOM ${name} ${JSON.stringify(r)}`);
            expect(r.top, `${name}: the sheet below the player's top`).toBeGreaterThanOrEqual(r.playerTop - 0.5);
            expect(Math.abs(r.bottom - r.panelTop), `${name}: the sheet on the panel's top edge`).toBeLessThanOrEqual(0.5);
            expect(r.height, `${name}: at most 300 px`).toBeLessThanOrEqual(300);
            await shot(page, `t6-fit-sheet-${name}.png`);
            await closeMenuSheet(page);
        };
        const items = await cellsInside();
        console.log(`FIT-RAIL ${JSON.stringify(items)}`);
        expect(items).toHaveLength(8);
        expect(items.filter((i) => !i.inside || !i.inRail || !i.hit), 'quick cells inside the panel and the menu, on top').toEqual([]);

        // A click on the centre of a cue box sets A-B to that cue and seeks to it (the coordinate math under zoom).
        const cues = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues;
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        const box = await page.locator('#flib-yt-root [data-cue]').nth(3).boundingBox();
        if (box === null) { throw new Error('no cue box'); }
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[3].start));
        await expect(bar).toHaveAttribute('data-ab-end', String(cues[3].end));
        await expect.poll(async () => (await video(page)).t).toBeCloseTo(cues[3].start, 0);
        // A click on the track off the cue boxes at the x of cue 7's centre seeks there (±1 cue).
        const target = await page.locator('#flib-yt-root [data-cue]').nth(7).boundingBox();
        if (target === null) { throw new Error('no cue box'); }
        const x = target.x + target.width / 2;
        const y = await page.evaluate((cx) => {
            const root = /** @type {HTMLElement} */ (document.querySelector('#flib-yt-root [data-workspace-bar]'));
            const r = root.getBoundingClientRect();
            for (let cy = r.top + 1; cy < r.bottom; cy += 1) {
                const h = document.elementFromPoint(cx, cy);
                if (h !== null && root.contains(h) && h.closest('[data-cue], button, input, [data-handle], [data-no-gesture], [data-shadow-exercise]') === null) { return cy; }
            }
            return null;
        }, x);
        if (y === null) { throw new Error('no free spot on the track'); }
        await page.mouse.click(x, y);
        await expect.poll(async () => (await video(page)).t, {message: 'seek on the track lands on cue 7 (±1 cue)'}).toBeGreaterThanOrEqual(cues[6].start);
        expect((await video(page)).t).toBeLessThanOrEqual(cues[8].end);
        // «G»-drag: no AUD lane on youtube.com, so it selects nothing (the test «one lane, SUB (no AUD) …»).

        // The sheet opens over the video above the panel and does not change the panel's height.
        await openMenuSheet(page);
        const open = await fit();
        expect(Math.abs((open.panelBottom - open.panelTop) - (tight.panelBottom - tight.panelTop)), 'sheet open: same panel height').toBeLessThanOrEqual(1);
        await closeMenuSheet(page);
        await sheetInRoom('760');

        // The settings drawer and the chat open over the video at their own size, fully visible.
        for (const [button, panel] of [['rail-settings', '.settings-drawer'], ['rail-chat', '.video-chat-panel']]) {
            await clickInMenuSheet(page, button);
            await expect(page.locator(`#flib-yt-root ${panel}`)).toHaveClass(/open/);
            await page.waitForTimeout(300);
            const d = await rect(page, `#flib-yt-root ${panel}`);
            const player = await rect(page, '#movie_player');
            expect(d.width, `${panel}: own width`).toBeGreaterThanOrEqual(339);
            expect(d.height, `${panel}: over the video, not squeezed into the panel`).toBeGreaterThan(300);
            expect(d.y, `${panel}: inside the viewport`).toBeGreaterThanOrEqual(0);
            expect(d.x + d.width, `${panel}: at the video's right edge`).toBeLessThanOrEqual(player.x + player.width + 1);
            expect(d.y + d.height, `${panel}: over the video`).toBeLessThanOrEqual(player.y + player.height + 1);
            await shot(page, `t6-fit-${button}.png`);
            await clickInMenuSheet(page, button);
            await expect(page.locator(`#flib-yt-root ${panel}`)).not.toHaveClass(/open/);
        }

        // The word window is not scaled.
        const wordScaled = await wordWindow();
        expect(Math.abs(wordScaled.width - wordUnscaled.width), 'word window width').toBeLessThanOrEqual(2);
        expect(Math.abs(wordScaled.height - wordUnscaled.height), 'word window height').toBeLessThanOrEqual(2);

        // Very little room: the scale floors at 0.5 and the panel goes past the window's edge.
        await page.setViewportSize({width: VIEWPORT.width, height: 640});
        const floor = await settled(0.5, 0.5);
        console.log(`FIT-FLOOR ${JSON.stringify(floor)}`);
        expect(floor.panelBottom, 'floor: the panel goes past the window edge').toBeGreaterThan(floor.vh + 1);
        expect((await cellsInside()).filter((i) => !i.inRail), 'floor: every quick cell inside the menu').toEqual([]);
        await sheetInRoom('640');
        expect(Math.abs(floor.track - floor.room), 'visible track width unchanged by the zoom').toBeLessThanOrEqual(2);

        // Room again: back to 1.
        await page.setViewportSize(VIEWPORT);
        await settled(1, 1);
        // Scrolling never changes the scale.
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        const before = await settled(0.5001, 0.9999);
        await page.evaluate(() => { window.scrollBy(0, 300); });
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => Number(document.getElementById('flib-yt-root')?.style.getPropertyValue('--flib-yt-fit')))).toBe(before.scale);
        await page.setViewportSize(VIEWPORT);
    });

    test('the logo FB is the only opener of the sheet «Все функции» (focus in and back, Esc stays ours while open and is the copy\'s again once closed, a second press closes); the site link in the sheet\'s header opens a new tab; at the fit floor only the top row shows and FB is in it', async ({stand}) => {
        await enableBeta(stand);
        // The site's front page in the new tab: answered here, never by a live host.
        await stand.context.route((url) => url.hostname === 'flib.club' && url.pathname === '/', async (route) => {
            await route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html><title>flib.club</title><h1>flib.club</h1>'});
        });
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const logo = page.locator('#flib-yt-root [data-testid="quick-logo"]');
        const sheet = page.locator('#flib-yt-root [data-testid="menu-sheet"]');
        const focused = async () => await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
        await expect(logo).toHaveAttribute('title', 'FLIBOOSTER — все функции · Z — спрятать или показать панель');
        await expect(logo).toHaveAttribute('aria-expanded', 'false');
        expect(await logo.evaluate((el) => [el.tagName, el.getAttribute('href')]), 'a button, no longer a link').toEqual(['BUTTON', null]);

        // FB opens it, focus moves in.
        await logo.click();
        await expect(sheet).toHaveAttribute('data-open', 'true');
        await expect(sheet).toBeVisible();
        await expect(logo).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(focused, {message: 'focus moves into the sheet'}).toBe('menu-sheet');
        await page.waitForTimeout(350);
        expect(await topAt(page, '#flib-yt-root [data-testid="sheet-site"]'), 'the sheet over the video').toBe('self');
        await expect(page.locator('#flib-yt-root [data-testid="quick-more"]'), 'no «⋯» cell').toHaveCount(0);
        // Esc closes it, focus back on FB, the key reaches neither YouTube nor the copy.
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveAttribute('data-open', 'false');
        await expect(sheet).toBeHidden();
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), keysBefore), 'Esc is the sheet\'s alone').toEqual([]);
        expect(await focused(), 'focus back on FB').toBe('quick-logo');
        await expect(logo).toHaveAttribute('aria-expanded', 'false');
        // FB again opens it, FB once more closes it.
        await logo.click();
        await expect(sheet).toHaveAttribute('data-open', 'true');
        await logo.click();
        await expect(sheet).toHaveAttribute('data-open', 'false');
        await expect(sheet).toBeHidden();
        expect(await focused()).toBe('quick-logo');

        // The sheet closed, Esc is the copy's again (the sheet's claim was released): it closes the copy's RegionMenu.
        await setupLoop(page, 3, 0);
        await page.keyboard.press('m');
        const region = page.locator('#flib-yt-root [data-testid="mute-region"]');
        await expect(region).toHaveCount(1);
        const regionBox = await region.boundingBox();
        if (regionBox === null) { throw new Error('no mute region box'); }
        await page.mouse.click(regionBox.x + regionBox.width / 2, regionBox.y + regionBox.height / 2, {button: 'right'});
        const regionMenu = page.locator('[data-testid="region-menu"]');
        await expect(regionMenu).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(regionMenu, 'Esc reached the copy: its RegionMenu closed').toHaveCount(0);
        await expect(sheet).toHaveAttribute('data-open', 'false');

        // The site link: in the header next to the title, no site row; a new tab to the site, this tab stays.
        await logo.click();
        await expect(sheet).toHaveAttribute('data-open', 'true');
        await expect(sheet.locator('[data-testid="sheet-row-site"]')).toHaveCount(0);
        const siteLink = sheet.locator('.yt-menu-sheet-head [data-testid="sheet-site"]');
        await expect(siteLink).toHaveText('Сайт Flib-club ↗');
        await expect(siteLink).toBeVisible();
        expect(await siteLink.evaluate((el) => el.previousElementSibling?.textContent ?? null), 'next to the title').toBe('Все функции');
        const opened = stand.context.waitForEvent('page');
        await siteLink.click();
        const site = await opened;
        await site.waitForURL('https://flib.club/');
        await expect(site.locator('h1')).toHaveText('flib.club');
        expect(page.url()).toBe(WATCH_A);
        await expect(sheet).toHaveAttribute('data-open', 'false');
        await site.close();

        // The owner's window: the panel at the fit floor shows only the grid's top row (the bottom row is cut off); FB is
        // in it and opens the sheet.
        await page.setViewportSize({width: VIEWPORT.width, height: 680});
        await expect.poll(() => page.evaluate(() => Number(document.getElementById('flib-yt-root')?.style.getPropertyValue('--flib-yt-fit'))), {message: 'at the floor'}).toBe(0.5);
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await page.waitForTimeout(300);
        const cells = await page.evaluate(() => [...document.querySelectorAll('#flib-yt-root [data-testid="menu-quick"] > *')].map((el) => {
            const b = el.getBoundingClientRect();
            return {id: /** @type {HTMLElement} */ (el).dataset.testid, shown: b.bottom <= window.innerHeight + 0.5};
        }));
        console.log(`FB-FLOOR ${JSON.stringify(cells)}`);
        expect(cells.find((c) => c.id === 'quick-logo')?.shown, 'FB in the visible top row').toBe(true);
        expect(cells.filter((c) => c.shown).length, 'only the top row, as in the owner\'s window').toBe(4);
        await logo.click();
        await expect(sheet).toHaveAttribute('data-open', 'true');
        await expect(sheet).toBeVisible();
        await page.waitForTimeout(350);
        await shot(page, 'tight-sheet-from-fb.png');
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveAttribute('data-open', 'false');
        expect(await focused()).toBe('quick-logo');
        await page.setViewportSize(VIEWPORT);
    });

    test('normal mode: no time ruler, no time row, no time tag on the playhead; the bar right under the panel\'s top padding, the pills higher, the panel shorter, the fit larger; A and Б visible and draggable; full screen keeps the ruler and the tag', async ({stand}) => {
        // Measured on the build before this change (HEAD 5a85c1aa, the stand, 1440 wide): the panel's natural height,
        // the first even pill's top under the timeline's top (both in the timeline's own px) and the fit's scale in
        // the tight window (760 px tall).
        const BEFORE = {natural: 155, pillTop: 59, tightScale: 0.7782};
        // What the ruler took from the timeline's column: its 18 px, its -2 px margin and the column's 10 px gap.
        const RULER_ROOM = 18 - 2 + 10;
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const cue = await setupLoop(page, 3, 0);
        // The playhead in the middle of A-B, off both seals (its drag handle would cover a seal's centre).
        const mid = Math.round(((cue.start + cue.end) / 2) * 10) / 10;
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await seekYoutube(page, mid);
        await expect.poll(async () => (await video(page)).t).toBeCloseTo(mid, 1);
        await page.waitForTimeout(300);
        /** @typedef {{fs: boolean, scale: number, natural: number, padTop: number, borderTop: number, trackTop: number, trackInBar: number, pillTop: number, ruler: string[], timeRow: number, tags: string[], diamonds: number, handles: Array<{id: string, top: number, bottom: number, inPanel: boolean, onTop: boolean}>, posHandle: number, stem: number|null}} Geo */
        /** @returns {Promise<Geo>} */
        const geo = async () => await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const lift = /** @type {HTMLElement} */ (root.querySelector('.workspace-lift'));
            const bar = /** @type {HTMLElement} */ (root.querySelector('[data-workspace-bar]'));
            const scale = Number(getComputedStyle(lift).zoom) || 1;
            const liftBox = lift.getBoundingClientRect();
            const own = (/** @type {number} */ y) => (y - liftBox.top) / scale;
            const track = /** @type {HTMLElement} */ ([...bar.children].find((c) => c.querySelector('[data-cue]') !== null));
            const before = [];
            for (let el = track.previousElementSibling; el !== null; el = el.previousElementSibling) { before.push(el); }
            const pill = /** @type {HTMLElement} */ (root.querySelector('[data-workspace-bar] [data-cue]'));
            const handles = [...root.querySelectorAll('[data-handle="left"], [data-handle="right"]')].map((h) => {
                const b = h.getBoundingClientRect();
                const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                return {
                    id: /** @type {HTMLElement} */ (h).dataset.handle ?? '',
                    top: own(b.top),
                    bottom: own(b.bottom),
                    inPanel: b.top >= liftBox.top - 0.5 && b.bottom <= liftBox.bottom + 0.5,
                    onTop: hit !== null && h.contains(hit),
                };
            });
            const stem = [...track.children].find((c) => /** @type {HTMLElement} */ (c).style.left === 'var(--php, 0%)' && /** @type {HTMLElement} */ (c).style.zIndex === '4');
            return {
                fs: typeof root.dataset.ytFs === 'string',
                scale,
                natural: lift.offsetHeight,
                padTop: Number.parseFloat(getComputedStyle(bar).paddingTop),
                borderTop: Number.parseFloat(getComputedStyle(bar).borderTopWidth),
                trackTop: own(track.getBoundingClientRect().top),
                trackInBar: (track.getBoundingClientRect().top - bar.getBoundingClientRect().top) / scale,
                pillTop: own(pill.getBoundingClientRect().top),
                // The ruler: what stands above the track in the column (its labels are m:ss).
                ruler: before.map((el) => (el.textContent ?? '').trim()),
                // The copy's time row: a row of the column under the track with the view's times.
                timeRow: [...bar.children].filter((c) => /** @type {HTMLElement} */ (c).style.justifyContent === 'space-between').length,
                // The playhead's time tag (mm:ss.mmm) and its diamond.
                tags: [...track.querySelectorAll('div')].filter((d) => d.children.length === 0 && /^\d\d:\d\d\.\d{3}$/.test(d.textContent ?? '')).map((d) => d.textContent ?? ''),
                diamonds: [...track.querySelectorAll('div')].filter((d) => d.style.transform.includes('rotate(45deg)')).length,
                handles,
                posHandle: root.querySelectorAll('[data-workspace-bar] [data-handle="pos"]').length,
                stem: typeof stem === 'undefined' ? null : own(stem.getBoundingClientRect().top),
            };
        });

        // Roomy window (scale 1).
        await expect.poll(async () => (await geo()).scale).toBe(1);
        await page.waitForTimeout(300);
        const roomy = await geo();
        console.log(`NOTIME-ROOMY ${JSON.stringify(roomy)}`);
        expect(roomy.ruler, 'no ruler above the track').toEqual([]);
        expect(roomy.timeRow, 'no time row').toBe(0);
        expect(roomy.tags, 'no time tag on the playhead').toEqual([]);
        expect(roomy.diamonds, 'no needle head').toBe(0);
        expect(roomy.posHandle, 'the playhead\'s drag handle stays').toBe(1);
        expect(roomy.stem, 'the playhead line runs over the bar from its top').toBe(roomy.trackTop);
        expect(roomy.trackInBar, 'the track right under the top padding (and the panel\'s 1 px top border)').toBe(roomy.borderTop + roomy.padTop);
        expect(roomy.trackTop, 'the timeline starts with the bar\'s column').toBe(roomy.trackInBar);
        expect(roomy.padTop).toBe(12);
        expect(Math.abs((BEFORE.pillTop - roomy.pillTop) - RULER_ROOM), `pills higher by the ruler's room (${RULER_ROOM} px)`).toBeLessThanOrEqual(2);
        expect(Math.abs((BEFORE.natural - roomy.natural) - RULER_ROOM), 'the panel shorter by the ruler\'s room').toBeLessThanOrEqual(2);
        // A and Б: fully inside the panel and on top, on the bar's top edge as before (centred on it).
        expect(roomy.handles.map((h) => h.id)).toEqual(['left', 'right']);
        for (const h of roomy.handles) {
            expect(h.inPanel, `${h.id}: inside the panel`).toBe(true);
            expect(h.onTop, `${h.id}: not covered`).toBe(true);
            expect(Math.abs((h.top + h.bottom) / 2 - roomy.trackTop), `${h.id}: centred on the bar's top edge`).toBeLessThanOrEqual(1);
        }
        await shot(page, 'normal-roomy.png');

        /**
         * The copy's drag tooltip (the time while dragging) and the timeline's box; null: no tooltip.
         * @returns {Promise<{text: string, top: number, bottom: number, left: number, right: number, lift: {top: number, bottom: number, left: number, right: number}, shown: boolean}|null>}
         */
        const dragTip = async () => await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const lift = /** @type {HTMLElement} */ (root.querySelector('.workspace-lift')).getBoundingClientRect();
            const tip = [...root.querySelectorAll('[data-workspace-bar] div')].find((d) => {
                const st = /** @type {HTMLElement} */ (d).style;
                return st.fontFamily === 'monospace' && st.zIndex === '10' && st.pointerEvents === 'none' && /^\d+:\d\d/.test(d.textContent ?? '');
            });
            if (typeof tip === 'undefined') { return null; }
            const b = tip.getBoundingClientRect();
            const cs = getComputedStyle(tip);
            // (pointer-events: none: elementFromPoint never finds it; its z-index 10 is the highest in the bar.)
            return {text: tip.textContent ?? '', top: b.top, bottom: b.bottom, left: b.left, right: b.right, lift: {top: lift.top, bottom: lift.bottom, left: lift.left, right: lift.right}, shown: b.width > 0 && b.height > 0 && cs.visibility === 'visible' && Number(cs.opacity) === 1};
        });
        /**
         * Drags the handle `which` by `dx` px; checks the drag tooltip mid-drag: shown, inside the timeline.
         * @param {'left' | 'pos'} which
         * @param {number} dx
         * @param {string} where
         */
        const dragWithTip = async (which, dx, where) => {
            const h = await page.locator(`#flib-yt-root [data-workspace-bar] [data-handle="${which}"]`).first().boundingBox();
            if (h === null) { throw new Error(`no handle ${which}`); }
            const y = which === 'left' ? h.y + h.height / 2 : h.y + Math.min(h.height / 2, 30);
            await page.mouse.move(h.x + h.width / 2, y);
            await page.mouse.down();
            await page.mouse.move(h.x + h.width / 2 + dx / 2, y, {steps: 5});
            await page.mouse.move(h.x + h.width / 2 + dx, y, {steps: 5});
            const tip = await dragTip();
            await shot(page, `drag-tip-${where}-${which}.png`);
            await page.mouse.up();
            console.log(`DRAG-TIP ${where} ${which} ${JSON.stringify(tip)}`);
            expect(tip, `${where}, drag ${which}: the time tooltip is shown`).not.toBeNull();
            if (tip === null) { return; }
            expect(tip.top, `${where}, drag ${which}: tooltip inside the panel (top)`).toBeGreaterThanOrEqual(tip.lift.top - 0.5);
            expect(tip.bottom, `${where}, drag ${which}: tooltip inside the panel (bottom)`).toBeLessThanOrEqual(tip.lift.bottom + 0.5);
            expect(tip.left, `${where}, drag ${which}: tooltip inside the panel (left)`).toBeGreaterThanOrEqual(tip.lift.left - 0.5);
            expect(tip.right, `${where}, drag ${which}: tooltip inside the panel (right)`).toBeLessThanOrEqual(tip.lift.right + 0.5);
            expect(tip.shown, `${where}, drag ${which}: the tooltip is visible`).toBe(true);
        };

        // Drag A to the left: the range starts earlier; the time tooltip is inside the panel, not over the video.
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        const startBefore = Number(await bar.getAttribute('data-ab-start'));
        await dragWithTip('left', -40, 'roomy');
        await expect.poll(async () => Number(await bar.getAttribute('data-ab-start')), {message: 'drag A: the range starts earlier'}).toBeLessThan(startBefore);
        await expect.poll(dragTip, {message: 'the tooltip goes with the drag'}).toBeNull();

        // The playhead (A-B off, so it is not held in the range): dragging it moves the video's time; tooltip inside.
        await menuControl(page, 'ab').click();
        await expect(page.locator('#flib-yt-root [data-loop-active]')).toHaveAttribute('data-loop-active', 'false');
        const tBefore = (await video(page)).t;
        await dragWithTip('pos', 80, 'roomy');
        await expect.poll(async () => (await video(page)).t, {message: 'drag the playhead: the time moves on'}).toBeGreaterThan(tBefore + 2);

        // Tight window (760 px): the fit's scale is larger than before at the same window.
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        await expect.poll(async () => (await geo()).scale, {message: 'tight: zoomed'}).toBeLessThan(1);
        await page.waitForTimeout(500);
        const tight = await geo();
        const panel = await page.evaluate(() => {
            window.scrollTo(0, 0);
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            return {scale: Number(root.style.getPropertyValue('--flib-yt-fit')), bottom: root.getBoundingClientRect().bottom, vh: window.innerHeight};
        });
        console.log(`NOTIME-TIGHT ${JSON.stringify({...tight, fit: panel, before: BEFORE})}`);
        expect(tight.scale).toBeCloseTo(panel.scale, 3);
        expect(panel.scale, `larger than before (${BEFORE.tightScale})`).toBeGreaterThan(BEFORE.tightScale + 0.05);
        expect(Math.abs(panel.bottom - panel.vh), 'the panel ends at the window edge').toBeLessThanOrEqual(2);
        expect(Math.abs(tight.natural - roomy.natural), 'the natural height does not depend on the zoom').toBeLessThanOrEqual(1);
        expect(tight.ruler).toEqual([]);
        expect(tight.tags).toEqual([]);
        for (const h of tight.handles) {
            expect(h.inPanel, `tight, ${h.id}: inside the panel`).toBe(true);
            expect(h.onTop, `tight, ${h.id}: not covered`).toBe(true);
        }
        await dragWithTip('left', -20, 'tight');
        await page.waitForTimeout(1000);
        await shot(page, 'normal-tight.png');

        // Full screen: the ruler, the needle with its time tag, no time row, as before; the menu (FB) is hidden there.
        await page.setViewportSize(VIEWPORT);
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(async () => (await geo()).fs).toBe(true);
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeHidden();
        await expect.poll(async () => (await geo()).ruler.length, {message: 'full screen: the ruler'}).toBe(1);
        const full = await geo();
        console.log(`NOTIME-FS ${JSON.stringify(full)}`);
        expect(full.ruler[0], 'the ruler\'s m:ss labels').toMatch(/\d:\d\d/);
        expect(full.tags, 'the playhead\'s time tag').toHaveLength(1);
        expect(full.diamonds, 'the needle\'s diamond').toBe(1);
        expect(full.timeRow).toBe(0);
        expect(full.trackInBar - full.borderTop - full.padTop, 'the ruler\'s room above the track').toBe(RULER_ROOM);
        await page.waitForTimeout(500);
        await shot(page, 'fullscreen.png');
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(async () => (await geo()).fs).toBe(false);
        await expect.poll(async () => (await geo()).ruler, {message: 'normal mode again: no ruler'}).toEqual([]);
    });

    test('normal mode: the fit settles in the band where the button row used to wrap (window 800-840 px tall): no write after settling, the panel inside the window', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        // The copy's transport row wrapped (flexWrap) when the zoomed timeline's own width (visual width / scale) was
        // small, so the natural height depended on the scale (measured at 1440 wide: 239 px wrapped, 206 px in one
        // row). The row is hidden in normal mode now; the band stays checked for any other such dependency.
        /** @type {string[]} */
        const unstable = [];
        for (let height = 800; height <= 840; height += 5) {
            await page.setViewportSize({width: VIEWPORT.width, height});
            await page.evaluate(() => { window.scrollTo(0, 0); });
            await page.waitForTimeout(400);
            const sample = await page.evaluate(async () => {
                const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
                const prop = (/** @type {string} */ name) => root.style.getPropertyValue(name);
                const state = () => `${prop('--flib-yt-fit')}|${prop('--flib-yt-rail-h')}`;
                // Every write of the fit to the container's style, even one undone within the same frame.
                let writes = 0;
                const observer = new MutationObserver((records) => { writes += records.length; });
                observer.observe(root, {attributes: true, attributeFilter: ['style']});
                const states = new Set([state()]);
                for (let i = 0; i < 20; i++) {
                    await new Promise((r) => {
                        requestAnimationFrame(() => { r(null); });
                    });
                    states.add(state());
                }
                observer.disconnect();
                // Every quick cell of the menu lies fully inside the menu's box.
                const rail = /** @type {HTMLElement} */ (root.querySelector('[data-testid="left-rail"]')).getBoundingClientRect();
                const clipped = [...root.querySelectorAll('[data-testid="menu-quick"] > *')].filter((el) => {
                    const b = el.getBoundingClientRect();
                    return b.left < rail.left - 0.5 || b.right > rail.right + 0.5 || b.top < rail.top - 0.5 || b.bottom > rail.bottom + 0.5;
                }).map((el) => /** @type {HTMLElement} */ (el).dataset.testid ?? el.className);
                return {
                    states: [...states],
                    writes,
                    clipped,
                    scale: Number(prop('--flib-yt-fit')),
                    bottom: root.getBoundingClientRect().bottom,
                    vh: window.innerHeight,
                };
            });
            console.log(`FIT-BAND ${height} ${JSON.stringify(sample)}`);
            if (sample.states.length !== 1 || sample.writes !== 0) { unstable.push(`${height}: ${sample.states.join(' / ')}, ${sample.writes} writes`); }
            if (sample.clipped.length > 0) { unstable.push(`${height}: quick cells outside the menu: ${sample.clipped.join(', ')}`); }
            if (sample.scale > 0.5 && sample.bottom > sample.vh + 2) { unstable.push(`${height}: panel bottom ${sample.bottom} past ${sample.vh} at scale ${sample.scale}`); }
        }
        expect(unstable, 'the fit settles, the panel stays inside the window, the quick cells inside the menu').toEqual([]);
        await page.setViewportSize(VIEWPORT);
    });

    test('one lane, SUB (no AUD, no YOU even with shadow attempts), in normal mode and in full screen: the SUB boxes take AUD\'s height (normal mode: their click bands); a box click activates its cue; M marks a mute region under the boxes; «G»-drag selects nothing', async ({stand}) => {
        await enableBeta(stand);
        // Shadow attempts of this clip in the copy's storage (useShadowAttempts: `flib:shadow:<videoId>`): on the site
        // they are the content that shows the YOU lane; the panel never shows it.
        const attempts = [3, 4].map((cue, i) => ({id: `stand-${i}`, cue_index: cue, text: 'heard', marks: [], match_pct: 70 + i, audio_start_sec: 10 + i, audio_end_sec: 12 + i, created_at: '2026-11-30T00:00:00.000Z'}));
        const shadowKey = `flibYt:flib:shadow:${VIDEO_A}`;
        await stand.ext.evaluate(async ([key, value]) => { await chrome.storage.local.set({[key]: value}); }, [shadowKey, JSON.stringify(attempts)]);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        const cues = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues;
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        // The copy's SUB box: 44 px (theme cueBlocks.height); AUD took 6 + 30 px of the bar (trackBands).
        const SITE_BOX = 44;
        const AUD = 6 + 30;
        /**
         * The lanes as a viewer sees them, in the bar's own px (viewport px / the fit's zoom). `boxH` is the height the
         * SUB lane's boxes take: normal mode, the first cue's click band (its pills are thin, in two rows: the test
         * «normal mode: the SUB boxes are pills in two rows …»); full screen, the first box.
         * @returns {Promise<{labels: string[], audBox: number, audLabel: number, you: number, scale: number, boxH: number, boxBottom: number, barBottom: number, natural: number}>}
         */
        const lanes = async () => await page.evaluate(() => {
            window.scrollTo(0, 0);
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const lift = /** @type {HTMLElement} */ (root.querySelector('.workspace-lift'));
            const scale = Number(getComputedStyle(lift).zoom) || 1;
            const gutter = /** @type {HTMLElement} */ (root.querySelector('[data-testid="track-label-gutter"]'));
            const box = /** @type {HTMLElement} */ (root.querySelector('[data-workspace-bar] [data-yt-cue-hit]') ?? root.querySelector('[data-workspace-bar] [data-cue]')).getBoundingClientRect();
            const barBox = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (root.querySelector('[data-workspace-bar] [data-cue]')).parentElement).getBoundingClientRect();
            return {
                labels: [...gutter.querySelectorAll('*')].filter((el) => el.children.length === 0 && /^[A-Z]{3}$/.test(el.textContent?.trim() ?? '')).map((el) => el.textContent?.trim() ?? ''),
                audBox: root.querySelectorAll('[data-workspace-bar] div[title^="Original audio"]').length,
                audLabel: root.querySelectorAll('[data-testid="aud-track-toggle"]').length,
                // YOU: its gutter label, its «◉ YOU» button.
                you: root.querySelectorAll('[data-testid="you-track-toggle"]').length + [...root.querySelectorAll('[data-workspace-bar] button')].filter((b) => /YOU/.test(b.textContent ?? '')).length,
                scale,
                boxH: box.height / scale,
                boxBottom: (box.bottom - barBox.top) / scale,
                barBottom: (barBox.bottom - barBox.top) / scale,
                natural: lift.offsetHeight,
            };
        });
        /**
         * One lane in the current mode; the boxes are AUD's height taller than the site's.
         * @param {string} mode
         * @returns {Promise<{labels: string[], audBox: number, audLabel: number, you: number, scale: number, boxH: number, boxBottom: number, barBottom: number, natural: number}>} The lanes.
         */
        const expectOneLane = async (mode) => {
            const l = await lanes();
            console.log(`LANES ${mode} ${JSON.stringify(l)}`);
            expect(l.labels, `${mode}: the gutter labels only SUB`).toEqual(['SUB']);
            expect(l.audBox + l.audLabel, `${mode}: no AUD box, no AUD label`).toBe(0);
            expect(l.you, `${mode}: no YOU lane with shadow attempts`).toBe(0);
            expect(l.barBottom, `${mode}: the bar box is SUB and the strip under it only (no YOU room)`).toBeLessThanOrEqual(100.5);
            expect(l.boxH, `${mode}: the SUB box is AUD's height taller than the site's ${SITE_BOX} px`).toBeGreaterThanOrEqual(SITE_BOX + AUD - 1);
            expect(l.boxH).toBeLessThanOrEqual(SITE_BOX + AUD + 1);
            expect(l.boxBottom, `${mode}: the box inside the bar`).toBeLessThanOrEqual(l.barBottom);
            return l;
        };
        /**
         * A click on the centre of box `index` activates its cue: A-B on the cue, the video at its start.
         * @param {number} index
         */
        const clickBox = async (index) => {
            const box = await page.locator('#flib-yt-root [data-cue]').nth(index).boundingBox();
            if (box === null) { throw new Error('no cue box'); }
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(bar).toHaveAttribute('data-ab-start', String(cues[index].start));
            await expect(bar).toHaveAttribute('data-ab-end', String(cues[index].end));
            await expect.poll(async () => (await video(page)).t).toBeCloseTo(cues[index].start, 0);
        };
        /**
         * Key M over the A-B: one mute region, a strip under the SUB boxes inside the bar; its right-click opens the
         * copy's RegionMenu, whose «delete» removes it.
         * @param {string} mode
         */
        const muteRegion = async (mode) => {
            await page.keyboard.press('m');
            const region = page.locator('#flib-yt-root [data-testid="mute-region"]');
            await expect(region).toHaveCount(1);
            const r = await page.evaluate(() => {
                const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
                const scale = Number(getComputedStyle(/** @type {HTMLElement} */ (root.querySelector('.workspace-lift'))).zoom) || 1;
                const el = /** @type {HTMLElement} */ (root.querySelector('[data-testid="mute-region"]'));
                const barBox = /** @type {HTMLElement} */ (el.parentElement).getBoundingClientRect();
                const b = el.getBoundingClientRect();
                const boxes = [...root.querySelectorAll('[data-workspace-bar] [data-cue]')].map((c) => (c.getBoundingClientRect().bottom - barBox.top) / scale);
                return {top: (b.top - barBox.top) / scale, bottom: (b.bottom - barBox.top) / scale, height: b.height / scale, barBottom: (barBox.bottom - barBox.top) / scale, boxesBottom: Math.max(...boxes)};
            });
            console.log(`MUTE-REGION ${mode} ${JSON.stringify(r)}`);
            expect(r.height, `${mode}: the region is drawn`).toBeGreaterThan(3);
            expect(r.top, `${mode}: the region under the SUB boxes`).toBeGreaterThanOrEqual(r.boxesBottom);
            expect(r.bottom, `${mode}: the region inside the bar`).toBeLessThanOrEqual(r.barBottom + 0.5);
            const box = await region.boundingBox();
            if (box === null) { throw new Error('no mute region box'); }
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: 'right'});
            const menu = page.locator('[data-testid="region-menu"]');
            await expect(menu).toHaveCount(1);
            await menu.locator('[data-testid="region-menu-delete"]').click();
            await expect(region).toHaveCount(0);
        };
        /**
         * «G» + drag over the lane, across boxes 2..5: no track selection (the copy's overlay: solid border,
         * z-index 6), A-B unchanged.
         * @param {string} mode
         */
        const gDragSelectsNothing = async (mode) => {
            const ab = [await bar.getAttribute('data-ab-start'), await bar.getAttribute('data-ab-end')];
            const from = await page.locator('#flib-yt-root [data-cue]').nth(2).boundingBox();
            const to = await page.locator('#flib-yt-root [data-cue]').nth(5).boundingBox();
            if (from === null || to === null) { throw new Error('no cue box'); }
            await page.keyboard.down('g');
            await page.mouse.move(from.x + from.width / 2, from.y + 2);
            await page.mouse.down();
            await page.mouse.move(to.x + to.width / 2, to.y + to.height + 2, {steps: 6});
            await page.mouse.up();
            await page.keyboard.up('g');
            const selection = await page.evaluate(() => [...document.querySelectorAll('#flib-yt-root [data-workspace-bar] div')].filter((el) => {
                const st = /** @type {HTMLElement} */ (el).style;
                return st.zIndex === '6' && st.border.includes('solid') && st.pointerEvents === 'none';
            }).length);
            expect(selection, `${mode}: «G»-drag on the single lane selects no track`).toBe(0);
            expect([await bar.getAttribute('data-ab-start'), await bar.getAttribute('data-ab-end')], `${mode}: A-B unchanged`).toEqual(ab);
        };

        // Normal mode, roomy (scale 1) and tight (zoomed): one lane; the natural height does not depend on the zoom.
        const roomy = await expectOneLane('normal');
        expect(await stand.ext.evaluate(async (key) => (await chrome.storage.local.get(key))[key], shadowKey), 'the shadow attempts are still stored').toBe(JSON.stringify(attempts));
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        await expect.poll(async () => (await lanes()).scale, {message: 'tight: zoomed'}).toBeLessThan(1);
        const tight = await expectOneLane('normal, zoomed');
        expect(Math.abs(tight.natural - roomy.natural), 'the natural height does not depend on the zoom').toBeLessThanOrEqual(1);
        await clickBox(3);
        await muteRegion('normal, zoomed');
        await gDragSelectsNothing('normal, zoomed');
        await shot(page, 'aud-normal.png');
        await page.setViewportSize(VIEWPORT);

        // Full screen: the same single lane at scale 1.
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(true);
        await expect.poll(async () => (await lanes()).scale).toBe(1);
        await expectOneLane('full screen');
        await clickBox(6);
        await muteRegion('full screen');
        await gDragSelectsNothing('full screen');
        await shot(page, 'aud-fullscreen.png');
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(false);
    });

    test('normal mode: the SUB boxes are pills in two rows (designer\'s variant C): rows alternate inside the lane above the mute strip, no text, half-height radius; zero-gap cues apart; odd row paler, current glows, hover brighter, A-B distinct; the whole lane height clicks its cue, a gap seeks; at the fit\'s 0.5 too; full screen as before; four themes', async ({stand}) => {
        await enableBeta(stand);
        // The stand's clip with cues 3 and 4 touching (no pause between them): the copy's subtitles for VIDEO_A,
        // cue 4 starting where cue 3 ends. Answered before the stand's own route (Playwright: the last route first).
        const bundle = /** @type {{cues: Array<{start: number, end: number}>}} */ (fixture(`subtitles-${VIDEO_A}.json`));
        bundle.cues[4].start = bundle.cues[3].end;
        const cues = bundle.cues;
        await stand.context.route((url) => url.hostname === 'flib.club' && url.pathname === '/api/youtube/subtitles' && url.searchParams.get('v') === VIDEO_A, async (route) => {
            await route.fulfill({status: 200, headers: {'Content-Type': 'application/json', 'X-Subtitle-Source': 'composite'}, body: JSON.stringify(bundle)});
        });
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        // Cue 1 (odd row) is the current one.
        await seekYoutube(page, 5.5);
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        // The SUB lane of the panel's theme (lanes.ts): from tracks.subtitles.y 12 for the site's 44 px box + AUD's
        // 6 + 30; the mute-region strip at 94 (laneBands: the bar 96 + 4 - 6); the bar box 100.
        const LANE_TOP = 12;
        const LANE_BOTTOM = 12 + 44 + 36;
        const STRIP_TOP = 94;
        // The pills (cueRows(12, 80)): 22 px, the design's 12 / 44 of the lane, centred in the lane's two 39 px halves
        // 2 px apart: tops 20 and 61, centres 31 and 72.
        const ROW_STEP = 39 + 2;
        const FIRST_TOP = 20;

        /**
         * @typedef {{top: number, bottom: number, left: number, right: number, height: number, radius: number, font: string, text: string, bg: string, border: string, shadow: string, row: string|null, on: boolean, attrs: string}} CueBox
         */
        /**
         * Every SUB box in the bar's own px (viewport px / the fit's zoom) with its computed look; how many click bands.
         * @returns {Promise<{scale: number, boxes: CueBox[], bands: number, midline: string|null}>}
         */
        const geometry = async () => await page.evaluate(() => {
            window.scrollTo(0, 0);
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const scale = Number(getComputedStyle(/** @type {HTMLElement} */ (root.querySelector('.workspace-lift'))).zoom) || 1;
            const els = /** @type {HTMLElement[]} */ ([...root.querySelectorAll('[data-workspace-bar] [data-cue]')]);
            const barBox = /** @type {HTMLElement} */ (els[0].parentElement).getBoundingClientRect();
            const boxes = els.map((el) => {
                const b = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return {
                    top: (b.top - barBox.top) / scale,
                    bottom: (b.bottom - barBox.top) / scale,
                    left: b.left,
                    right: b.right,
                    height: b.height / scale,
                    radius: Number.parseFloat(cs.borderTopLeftRadius),
                    font: cs.fontSize,
                    text: el.textContent ?? '',
                    bg: cs.backgroundImage !== 'none' ? cs.backgroundImage : cs.backgroundColor,
                    border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
                    shadow: cs.boxShadow,
                    row: el.dataset.ytCueRow ?? null,
                    on: el.dataset.ytCueState === 'on',
                    attrs: el.getAttributeNames().join(','),
                };
            });
            // The copy's thin line across the middle of the bar (WorkspacePanelThemed «Thin track background»).
            const siblings = /** @type {HTMLElement} */ (els[0].parentElement).children;
            const midline = /** @type {HTMLElement[]} */ ([...siblings]).find((el) => el.style.top.startsWith('calc(50%') && el.style.transform === 'translateY(-50%)');
            return {scale, boxes, bands: root.querySelectorAll('[data-workspace-bar] [data-yt-cue-hit]').length, midline: typeof midline === 'undefined' ? null : getComputedStyle(midline).backgroundColor};
        });
        /**
         * @param {string} c
         * @returns {number} The alpha of an rgb()/rgba() colour.
         */
        const alphaOf = (c) => {
            const m = /rgba?\(([^)]+)\)/.exec(c);
            const parts = m === null ? [] : m[1].split(',').map(Number);
            return parts.length === 4 ? parts[3] : 1;
        };
        /**
         * Two rows in the lane: thin pills, alternating tops a lane half + 2 px apart, both rows inside the lane above
         * the mute strip and at least 4 visible px apart, no text, pill radius, no midline.
         * @param {string} where
         * @returns {Promise<{scale: number, boxes: CueBox[], bands: number, midline: string|null}>}
         */
        const expectTwoRows = async (where) => {
            const g = await geometry();
            const b = g.boxes;
            const h = b[0].height;
            console.log(`LANES-C ${where} scale ${g.scale} height ${h.toFixed(2)} tops ${b.slice(0, 4).map((x) => x.top.toFixed(2)).join(' ')} centres ${b.slice(0, 2).map((x) => ((x.top + x.bottom) / 2).toFixed(2)).join(' ')} visible gap ${((b[1].top - b[0].bottom) * g.scale).toFixed(2)} midline ${g.midline}`);
            expect(b).toHaveLength(14);
            expect(Math.abs(h - 22), `${where}: pills of 22 px`).toBeLessThanOrEqual(0.6);
            expect((b[1].top - b[0].bottom) * g.scale, `${where}: rows at least 4 visible px apart`).toBeGreaterThanOrEqual(4);
            expect(g.midline, `${where}: no midline between the rows`).toBe('rgba(0, 0, 0, 0)');
            expect(g.bands, `${where}: one click band per cue`).toBe(14);
            for (let i = 0; i < b.length; i++) {
                expect(b[i].row, `${where}: cue ${i} names its row`).toBe(String(i % 2));
                expect(Math.abs(b[i].height - h), `${where}: cue ${i} as tall as the others`).toBeLessThanOrEqual(0.6);
                expect(b[i].top, `${where}: cue ${i} below the lane top`).toBeGreaterThanOrEqual(LANE_TOP - 0.6);
                expect(b[i].bottom, `${where}: cue ${i} inside the lane`).toBeLessThanOrEqual(LANE_BOTTOM + 0.6);
                expect(b[i].bottom, `${where}: cue ${i} above the mute strip`).toBeLessThanOrEqual(STRIP_TOP);
                expect(b[i].text, `${where}: no text in cue ${i}`).toBe('');
                expect(b[i].font).toBe('0px');
                expect(Math.abs(b[i].radius - b[i].height / 2), `${where}: cue ${i} radius half its height`).toBeLessThanOrEqual(0.6);
                if (i > 0) { expect(Math.abs(Math.abs(b[i].top - b[i - 1].top) - ROW_STEP), `${where}: cues ${i - 1}, ${i} in the other row`).toBeLessThanOrEqual(1); }
            }
            expect(Math.abs(b[0].top - FIRST_TOP), `${where}: the first row centred in the lane's upper half`).toBeLessThanOrEqual(0.6);
            expect(b[1].top, `${where}: the second row below the first`).toBeGreaterThan(b[0].top);
            // Cues 3 and 4 touch in time: side by side on the x axis, in different rows, not overlapping.
            expect(Math.abs(b[4].left - b[3].right), `${where}: cues 3 and 4 touch in time`).toBeLessThanOrEqual(1.5);
            expect(b[4].bottom <= b[3].top || b[3].bottom <= b[4].top, `${where}: cues 3 and 4 apart (different rows)`).toBe(true);
            return g;
        };
        /**
         * A click at (x, y) acts on cue `index` as a click on its box does: A-B on the cue, the video at its start.
         * @param {number} x
         * @param {number} y
         * @param {number} index
         * @param {string} where
         */
        const expectClickActivates = async (x, y, index, where) => {
            const hit = await page.evaluate(([cx, cy]) => {
                const el = document.elementFromPoint(cx, cy);
                return el instanceof HTMLElement ? {box: 'cue' in el.dataset, band: 'ytCueHit' in el.dataset} : null;
            }, [x, y]);
            expect(hit, `${where}: the point is on cue ${index}'s click band, not its box`).toEqual({box: false, band: true});
            await page.mouse.click(x, y);
            await expect(bar, where).toHaveAttribute('data-ab-start', String(cues[index].start));
            await expect(bar, where).toHaveAttribute('data-ab-end', String(cues[index].end));
            await expect.poll(async () => (await video(page)).t, {message: `${where}: the video at cue ${index}`}).toBeCloseTo(cues[index].start, 0);
        };
        /**
         * The empty half of the lane in cue `index`'s time: under an even (first row) cue, above an odd one.
         * @param {number} index
         * @returns {Promise<{x: number, y: number}>}
         */
        const emptyHalf = async (index) => {
            const box = await page.locator('#flib-yt-root [data-cue]').nth(index).boundingBox();
            const other = await page.locator('#flib-yt-root [data-cue]').nth(index % 2 === 0 ? index + 1 : index - 1).boundingBox();
            if (box === null || other === null) { throw new Error('no cue box'); }
            return {x: box.x + box.width * 0.4, y: other.y + other.height / 2};
        };

        // Scale 1.
        await expect.poll(async () => (await geometry()).boxes[1].on, {message: 'cue 1 is the current one'}).toBe(true);
        await page.waitForTimeout(300);
        const roomy = await expectTwoRows('normal');
        const b = roomy.boxes;
        // The current cue (1): solid accent with a glow; the odd row paler than the even one (idle cues 10, 11).
        expect(b[1].on).toBe(true);
        expect(b.filter((x) => x.on)).toHaveLength(1);
        expect(b[1].shadow, 'the current cue glows').toMatch(/12px/);
        expect(alphaOf(b[1].bg), 'the current cue: solid fill').toBe(1);
        expect(b[10].shadow).toBe('none');
        expect(b[11].bg, 'odd row and even row differ').not.toBe(b[10].bg);
        expect(alphaOf(b[11].bg), 'the odd row is paler').toBeLessThan(alphaOf(b[10].bg));
        // A-B over cues 6..8 (rubber band from the stripe above the lane, the copy's gesture): in range is distinct
        // from idle and from current, in both rows.
        const from = await page.locator('#flib-yt-root [data-cue]').nth(6).boundingBox();
        const to = await page.locator('#flib-yt-root [data-cue]').nth(8).boundingBox();
        const barBox = await bar.boundingBox();
        if (from === null || to === null || barBox === null) { throw new Error('no boxes'); }
        // The exercise stripe above the lane: 6 px of the bar (cue 6 is a first-row pill, 20 px down the bar).
        const stripeY = from.y - (FIRST_TOP - 6);
        await page.mouse.move(from.x + 3, stripeY);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width - 3, stripeY, {steps: 6});
        await page.mouse.up();
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[6].start));
        await expect(bar).toHaveAttribute('data-ab-end', String(cues[8].end));
        await page.waitForTimeout(300);
        const ranged = (await geometry()).boxes;
        const look = (/** @type {CueBox} */ x) => `${x.bg} | ${x.border} | ${x.shadow}`;
        console.log(`LANES-C looks idle-even ${look(ranged[10])} || idle-odd ${look(ranged[11])} || range-even ${look(ranged[6])} || range-odd ${look(ranged[7])} || current ${look(ranged[1])}`);
        for (const [range, idle] of [[6, 10], [7, 11]]) {
            expect(look(ranged[range]), `in A-B (cue ${range}) differs from idle (cue ${idle})`).not.toBe(look(ranged[idle]));
            expect(look(ranged[range]), `in A-B (cue ${range}) differs from current`).not.toBe(look(ranged[1]));
            expect(ranged[range].border, `in A-B (cue ${range}) has a ring`).toMatch(/^1px solid rgba\(\d+, \d+, \d+, 0\.9\)$/);
        }
        expect(alphaOf(ranged[7].bg), 'in A-B: the odd row paler too').toBeLessThan(alphaOf(ranged[6].bg));
        await shot(page, 'lanes-c-normal-site.png');
        // Hover on a pill and on its empty half: solid accent, like the current cue's fill.
        const pill10 = await page.locator('#flib-yt-root [data-cue]').nth(10).boundingBox();
        if (pill10 === null) { throw new Error('no cue box'); }
        const bgOf = async (/** @type {number} */ i) => await page.locator('#flib-yt-root [data-cue]').nth(i).evaluate((el) => getComputedStyle(el).backgroundColor);
        await page.mouse.move(pill10.x + pill10.width / 2, pill10.y + pill10.height / 2);
        await expect.poll(() => bgOf(10), {message: 'hovered pill: solid accent'}).toBe(b[1].bg);
        const below10 = await emptyHalf(10);
        await page.mouse.move(below10.x, below10.y);
        await expect.poll(() => bgOf(10), {message: 'hovered empty half: its pill solid accent'}).toBe(b[1].bg);
        await page.mouse.move(barBox.x + 2, barBox.y - 30);
        await expect.poll(() => bgOf(10), {message: 'hover off: idle again'}).toBe(b[10].bg);

        // The whole lane height clicks the cue: under an even cue, above an odd one; Shift and the right-click too.
        const under = await emptyHalf(10);
        await expectClickActivates(under.x, under.y, 10, 'under even cue 10');
        const above = await emptyHalf(11);
        await expectClickActivates(above.x, above.y, 11, 'above odd cue 11');
        // Between the lane top and an even pill (its own half of the lane, 8 px above the pill).
        const pill4 = await page.locator('#flib-yt-root [data-cue]').nth(4).boundingBox();
        if (pill4 === null) { throw new Error('no cue box'); }
        await expectClickActivates(pill4.x + pill4.width / 2, pill4.y - 5, 4, 'above even cue 4, in its own half');
        // Shift + click on the empty half of cue 13 after cue 9's box: the same A-B as Shift + click on cue 13's box.
        /**
         * @param {boolean} onBand
         * @returns {Promise<Array<string|null>>} A-B after cue 9's box, then Shift + click on cue 13 (its box or its empty half).
         */
        const shiftAb = async (onBand) => {
            await page.locator('#flib-yt-root [data-cue]').nth(9).click();
            await expect(bar).toHaveAttribute('data-ab-start', String(cues[9].start));
            const bx = await page.locator('#flib-yt-root [data-cue]').nth(13).boundingBox();
            if (bx === null) { throw new Error('no cue box'); }
            const p = onBand ? await emptyHalf(13) : {x: bx.x + bx.width * 0.4, y: bx.y + bx.height / 2};
            await page.keyboard.down('Shift');
            await page.mouse.click(p.x, p.y);
            await page.keyboard.up('Shift');
            await page.waitForTimeout(300);
            return [await bar.getAttribute('data-ab-start'), await bar.getAttribute('data-ab-end')];
        };
        const byBox = await shiftAb(false);
        const byBand = await shiftAb(true);
        console.log(`LANES-C shift box ${JSON.stringify(byBox)} band ${JSON.stringify(byBand)}`);
        expect(byBand, 'Shift + click on the empty half = on the box').toEqual(byBox);
        // Right-click on the empty half opens the cue's menu (the copy's translate menu), as on the box.
        const above7 = await emptyHalf(7);
        await page.mouse.click(above7.x, above7.y, {button: 'right'});
        await expect(page.locator('[data-testid="translate-menu"]')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-testid="translate-menu"]')).toHaveCount(0);
        // A click in a real gap (between cues 9 and 10, 0.4 s) seeks there and leaves A-B alone.
        await page.locator('#flib-yt-root [data-cue]').nth(5).click();
        await expect(bar).toHaveAttribute('data-ab-start', String(cues[5].start));
        const c9 = await page.locator('#flib-yt-root [data-cue]').nth(9).boundingBox();
        const c10 = await page.locator('#flib-yt-root [data-cue]').nth(10).boundingBox();
        if (c9 === null || c10 === null) { throw new Error('no cue box'); }
        const gapX = (c9.x + c9.width + c10.x) / 2;
        const gapY = c10.y + c10.height / 2;
        expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-cue], [data-yt-cue-hit]') === null, [gapX, gapY]), 'the gap is free').toBe(true);
        await page.mouse.click(gapX, gapY);
        await expect.poll(async () => (await video(page)).t, {message: 'a click in the gap seeks into it'}).toBeGreaterThan(cues[9].end - 0.25);
        expect((await video(page)).t).toBeLessThan(cues[10].start + 0.25);
        expect(await bar.getAttribute('data-ab-start'), 'the gap click leaves A-B').toBe(String(cues[5].start));

        // The fit's floor (0.5): the rows still fit, the empty half still clicks its cue.
        await page.setViewportSize({width: VIEWPORT.width, height: 640});
        await expect.poll(async () => (await geometry()).scale, {message: 'zoomed to the floor'}).toBe(0.5);
        const tight = await expectTwoRows('normal, scale 0.5');
        expect(Math.abs(tight.boxes[0].height - b[0].height), 'the same rows in the bar\'s px').toBeLessThanOrEqual(0.6);
        // At the floor the panel goes past the window's bottom: scrolled into view (scrolling keeps the scale).
        await bar.evaluate((el) => { el.scrollIntoView({block: 'end'}); });
        const zoomedAbove = await emptyHalf(3);
        await expectClickActivates(zoomedAbove.x, zoomedAbove.y, 3, 'scale 0.5, above odd cue 3');
        const zoomedUnder = await emptyHalf(12);
        await expectClickActivates(zoomedUnder.x, zoomedUnder.y, 12, 'scale 0.5, under even cue 12');
        await page.setViewportSize(VIEWPORT);
        await expect.poll(async () => (await geometry()).scale).toBe(1);

        // Full screen: the boxes as before this change (measured on the stand before it: one row at 12, 80 px, the
        // copy's 8 px radius and 11 px text, gloss, no row attributes, no click bands), switched live: the same nodes.
        await page.evaluate(() => { /** @type {any} */ (window).standCue5 = document.querySelectorAll('#flib-yt-root [data-workspace-bar] [data-cue]')[5]; });
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(true);
        await expect.poll(async () => (await geometry()).bands, {message: 'full screen: no click bands'}).toBe(0);
        await page.waitForTimeout(300);
        const full = await geometry();
        expect(full.midline, 'full screen: the copy\'s midline as before').toBe('rgba(212, 165, 116, 0.15)');
        for (const [i, x] of full.boxes.entries()) {
            expect(Math.abs(x.top - 12), `full screen: cue ${i} at the lane top (one row)`).toBeLessThanOrEqual(0.6);
            expect(Math.abs(x.height - 80), `full screen: cue ${i} 80 px`).toBeLessThanOrEqual(0.6);
            expect(x.radius, `full screen: cue ${i} radius`).toBe(8);
            expect(x.font, `full screen: cue ${i} text size`).toBe('11px');
            expect(x.attrs, `full screen: cue ${i} attributes`).toBe('data-cue,style');
            expect(x.shadow, `full screen: cue ${i} gloss`).toBe('rgba(255, 255, 255, 0.25) 0px 1px 0px 0px inset, rgba(0, 0, 0, 0.3) 0px 2px 6px 0px');
            expect(x.bg, `full screen: cue ${i} the copy's gradient`).toMatch(/^linear-gradient\(rgba\(212, 165, 116, /);
        }
        const textEn = /** @type {{cues: Array<{text_en: string}>}} */ (fixture(`subtitles-${VIDEO_A}.json`)).cues[0].text_en;
        expect(full.boxes[0].text, 'full screen: the cue text as before (the copy strips tags, 80 characters)').toBe(textEn.replace(/<[^>]*>/g, ' ').trim().substring(0, 80));
        expect(await page.evaluate(() => /** @type {any} */ (window).standCue5 === document.querySelectorAll('#flib-yt-root [data-workspace-bar] [data-cue]')[5]), 'full screen: the same box node (no remount)').toBe(true);
        await shot(page, 'lanes-c-fullscreen-site.png');
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(false);
        await expect.poll(async () => (await geometry()).bands, {message: 'normal mode again: the click bands'}).toBe(14);
        await page.waitForTimeout(300);
        await expectTwoRows('normal after full screen');
        expect(await page.evaluate(() => /** @type {any} */ (window).standCue5 === document.querySelectorAll('#flib-yt-root [data-workspace-bar] [data-cue]')[5]), 'normal again: the same box node').toBe(true);

        // The four themes: two rows, the odd row paler, the current cue glowing.
        // The variants' accent (player/workspace/theme/dusk.ts).
        const ACCENT = {site: '#d4a574', refined: '#e8b84a', indigo: '#f0b441', mono: '#e8b84a'};
        for (const [variant, accent] of Object.entries(ACCENT)) {
            await setGlobalSetting(stand, 'global.flibYoutube.theme', variant);
            await expect.poll(async () => await page.locator('#flib-yt-root .workspace-lift').evaluate((el) => /** @type {HTMLElement} */ (el).style.getPropertyValue('--yt-cue-on').toLowerCase()), {message: `${variant}: the theme's accent on the pills`}).toBe(accent);
            await waitPanelReady(page);
            await seekYoutube(page, 5.5);
            await page.mouse.move(barBox.x + 2, barBox.y - 30);
            await expect.poll(async () => (await geometry()).boxes[1].on, {message: `${variant}: cue 1 is the current one`}).toBe(true);
            await page.waitForTimeout(400);
            const g = await expectTwoRows(`theme ${variant}`);
            expect(alphaOf(g.boxes[11].bg), `${variant}: the odd row paler`).toBeLessThan(alphaOf(g.boxes[10].bg));
            expect(g.boxes[1].on && /12px/.test(g.boxes[1].shadow), `${variant}: the current cue glows`).toBe(true);
            await shot(page, `lanes-c-theme-${variant}.png`);
        }
    });

    test('normal mode, short player: the menu\'s sheet stays below the player top and scrolls; the settings drawer scrolls, every control reachable', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        // 760 px wide: the stand's player is about 150 px tall (#secondary does not wrap under it).
        await page.setViewportSize({width: 760, height: 800});
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => {
            window.stand.player.pauseVideo();
            window.scrollTo(0, 0);
        });
        const player = await rect(page, '#movie_player');
        console.log(`SHORT-PLAYER ${JSON.stringify(player)}`);
        expect(player.height, 'a short player').toBeLessThan(300);

        // The sheet: inside the room from the player's top to the panel's top, scrolling inside; every row reachable.
        await openMenuSheet(page);
        const sheet = await page.evaluate(() => {
            const el = /** @type {HTMLElement} */ (document.querySelector('#flib-yt-root [data-testid="menu-sheet"]'));
            const body = /** @type {HTMLElement} */ (el.querySelector('.yt-menu-sheet-body'));
            const b = el.getBoundingClientRect();
            return {top: b.top, bottom: b.bottom, width: b.width, scrolls: body.scrollHeight > body.clientHeight + 1, overflowY: getComputedStyle(body).overflowY};
        });
        console.log(`SHORT-SHEET ${JSON.stringify(sheet)}`);
        const panelTop = (await rect(page, '#flib-yt-root')).y;
        expect(sheet.top, 'the sheet below the player top (not under the masthead)').toBeGreaterThanOrEqual(player.y - 1);
        expect(Math.abs(sheet.bottom - panelTop), 'the sheet on the panel').toBeLessThanOrEqual(1);
        expect(sheet.width, 'no wider than the video less 12 px').toBeLessThanOrEqual(player.width - 12 + 0.5);
        expect(sheet.overflowY).toBe('auto');
        expect(sheet.scrolls, 'the sheet scrolls in this room').toBe(true);
        for (const id of ['rail-sub-mode-enru', 'rail-translate', 'rail-ab', 'rail-my-route', 'rail-settings', 'pin-settings']) {
            await page.locator(`#flib-yt-root [data-testid="menu-sheet"] [data-testid="${id}"]`).evaluate((el) => { el.scrollIntoView({block: 'nearest'}); });
            expect(await topAt(page, `#flib-yt-root [data-testid="menu-sheet"] [data-testid="${id}"]`, true), `${id} reachable`).toBe('self');
        }
        await shot(page, 'short-player-sheet.png');
        await closeMenuSheet(page);

        // Settings drawer over the short video: it scrolls; close, modes, search and the list are reachable.
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await clickInMenuSheet(page, 'rail-settings');
        const drawer = page.locator('#flib-yt-root .settings-drawer');
        await expect(drawer).toHaveClass(/open/);
        await page.waitForTimeout(300);
        expect(await drawer.evaluate((el) => el.scrollHeight > el.clientHeight + 1), 'the drawer scrolls').toBe(true);
        for (const sel of ['[data-testid="sd-close"]', '[data-testid="sd-mode-l2l1"]', '[data-testid="search-input"]', '[data-testid="sd-body"] .cue-list']) {
            await drawer.locator(sel).first().evaluate((el) => { el.scrollIntoView({block: 'nearest'}); });
            expect(await topAt(page, `#flib-yt-root .settings-drawer ${sel}`), `${sel} reachable`).toBe('self');
        }
        expect((await rect(page, '#flib-yt-root [data-testid="sd-body"]')).height, 'the list keeps its room').toBeGreaterThanOrEqual(199);
        await page.setViewportSize(VIEWPORT);
    });

    test('stage stays over the video: default, theater, resize, scroll (Review Focus 1)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expectStageOnPlayer(page, 'default');
        await page.evaluate(() => { window.stand.setTheater(true); });
        await expectStageOnPlayer(page, 'theater');
        await page.waitForTimeout(300);
        await shot(page, '02-theater.png');
        await page.setViewportSize({width: 1100, height: 760});
        await expectStageOnPlayer(page, 'theater, window resized');
        await page.evaluate(() => { window.scrollBy(0, 240); });
        await expectStageOnPlayer(page, 'theater, scrolled');
        await page.evaluate(() => { window.stand.setTheater(false); });
        await expectStageOnPlayer(page, 'default again, scrolled');
        await page.setViewportSize(VIEWPORT);
        await page.evaluate(() => { window.scrollTo(0, 120); });
        await expectStageOnPlayer(page, 'default, resized back, scrolled');
    });

    test('YouTube\'s control bar is not under the plates; autohide and hover never move the stage (I3, N1)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await expectStageOnPlayer(page, 'controls shown');
        const bar = await rect(page, '#movie_player .ytp-chrome-bottom');
        const stage = await rect(page, '#flib-yt-root .player-stage');
        expect(Math.abs(stage.y + stage.height - bar.y)).toBeLessThanOrEqual(1);
        /**
         * What a click at the centre of `selector` hits: inside YouTube's control bar or not.
         * @param {string} selector
         * @returns {Promise<string>}
         */
        const hitAt = async (selector) => await page.locator(selector).first().evaluate((el) => {
            const b = el.getBoundingClientRect();
            const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            if (hit === null) { return 'nothing'; }
            return hit.closest('.ytp-chrome-bottom') !== null ? 'controls' : `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`;
        });
        expect(await hitAt('#movie_player .ytp-progress'), 'progress bar').toBe('controls');
        expect(await hitAt('#movie_player .ytp-time-display'), 'a control').toBe('controls');
        expect(await hitAt('#movie_player .ytp-play-glyph'), 'play button').toBe('controls');
        // A click on the progress bar is YouTube's (the bar takes it, not a plate).
        await shot(page, '15-controls-free.png');

        // N1: autohide never changes the stage or the plates, and the bar stays clickable.
        const plates = async () => ({
            stage: await rect(page, '#flib-yt-root .player-stage'),
            en: await rect(page, '#flib-yt-root .subtitle-overlay--l2'),
            ru: await rect(page, '#flib-yt-root .subtitle-l1'),
        });
        const shown = await plates();
        await page.evaluate(() => { window.stand.setAutohide(true); });
        await page.waitForTimeout(300);
        expect(await plates(), 'stage and plates with autohide').toEqual(shown);
        expect(await hitAt('#movie_player .ytp-progress'), 'progress bar with autohide').toBe('controls');
        await page.evaluate(() => { window.stand.setAutohide(false); });
        await page.waitForTimeout(300);
        expect(await plates(), 'stage and plates after autohide').toEqual(shown);
        // If YouTube collapsed the bar's layout box (display none), the last measured edge is kept.
        await page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('#movie_player .ytp-chrome-bottom')).style.display = 'none'; });
        await page.waitForTimeout(300);
        expect(await plates(), 'stage and plates with the bar collapsed').toEqual(shown);
        await page.evaluate(() => { /** @type {HTMLElement} */ (document.querySelector('#movie_player .ytp-chrome-bottom')).style.display = ''; });

        // Hover: the pointer on the RU plate during playback (on youtube.com that is a mouseleave of
        // the player, and YouTube auto-hides its controls): the plate does not move under the cursor.
        await page.evaluate(() => { window.stand.player.playVideo(); });
        await expect.poll(async () => (await video(page)).paused).toBe(false);
        const ru = await rect(page, '#flib-yt-root .subtitle-l1');
        await page.mouse.move(ru.x + ru.width / 2, ru.y + ru.height / 2);
        const underCursor = await rect(page, '#flib-yt-root .subtitle-l1');
        await page.evaluate(() => { window.stand.setAutohide(true); });
        await page.waitForTimeout(400);
        expect(await rect(page, '#flib-yt-root .subtitle-l1'), 'RU plate under the cursor after autohide').toEqual(underCursor);
        expect(await rect(page, '#flib-yt-root .player-stage'), 'stage after hover + autohide').toEqual(shown.stage);
    });

    test('A-B with a 1 s pause at B: pause, countdown, then on from A', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'enru');
        const cue = await setupLoop(page, 4, 1); // 16 .. 19.2
        await page.evaluate(() => { window.scrollTo(0, 120); }); // video and timeline in one screenshot
        const t0 = await page.evaluate(() => window.performance.now());
        // At B the copy pauses YouTube's player and puts it back on A; the countdown runs on the stage.
        await expect(page.locator('#flib-yt-root [data-testid="countdown-ring"]')).toBeVisible({timeout: 8000});
        const atB = await video(page);
        expect(atB.paused).toBe(true);
        expect(Math.abs(atB.t - cue.start)).toBeLessThan(0.3);
        await shot(page, '03-ab-loop.png');
        const pausedAt = await page.evaluate((t) => window.stand.log.stateChanges.filter((s) => s.t > t && s.s === 2).map((s) => s.t), t0);
        expect(pausedAt).toHaveLength(1);
        // Then playing again from A, about 1 s after the pause.
        await expect.poll(async () => (await video(page)).paused, {timeout: 4000}).toBe(false);
        const resumedAt = await page.evaluate((t) => window.stand.log.stateChanges.filter((s) => s.t > t && s.s === 1).map((s) => s.t), pausedAt[0]);
        expect(resumedAt.length).toBeGreaterThan(0);
        expect(resumedAt[0] - pausedAt[0]).toBeGreaterThan(800);
        expect(resumedAt[0] - pausedAt[0]).toBeLessThan(2500);
        const after = await video(page);
        expect(after.t).toBeGreaterThanOrEqual(cue.start - 0.1);
        expect(after.t).toBeLessThan(cue.start + 1.5);
        await expect(page.locator('#flib-yt-root [data-testid="countdown-ring"]')).toHaveCount(0);
    });

    test('hiding with «C» during the A-B countdown: the video does not resume (Review Focus 2)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setupLoop(page, 4, 2.5);
        const popup = await openActionPopup(stand, page);
        await expect(popup.locator('.action-flib-youtube')).toHaveAttribute('aria-pressed', 'true');
        // Wait for the countdown, then «C» in the popup.
        await expect(page.locator('#flib-yt-root [data-testid="countdown-ring"]')).toBeVisible({timeout: 8000});
        expect((await video(page)).paused).toBe(true);
        await clickC(popup, false);
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
        const hiddenAt = await page.evaluate(() => window.performance.now());
        const before = await video(page);
        await page.waitForTimeout(4000);
        const now = await video(page);
        expect(now.paused).toBe(true);
        expect(Math.abs(now.t - before.t)).toBeLessThan(0.05);
        const late = await page.evaluate((t0) => ({
            play: window.stand.log.stateChanges.filter((s) => s.t > t0 && s.s === 1).length,
            seeks: window.stand.log.seekTo.filter((s) => s.t > t0).length,
            commands: window.standBridgeLog.commands.filter((c) => c.t > t0 && !['restoreCaptions', 'requestSnapshot', 'unsubscribe'].includes(c.name ?? '')).map((c) => c.name),
        }), hiddenAt);
        expect(late).toEqual({play: 0, seeks: 0, commands: []});
    });

    test('Space pauses once and resumes once; YouTube does not get the key while the panel is shown', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.locator('#below h1').click(); // focus in the page, not in a field
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);
        const paused0 = (await video(page)).paused;
        expect(paused0).toBe(false);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await video(page)).paused).toBe(true);
        await page.waitForTimeout(400);
        expect((await video(page)).paused).toBe(true); // once, not toggled back
        await page.keyboard.press('Space');
        await expect.poll(async () => (await video(page)).paused).toBe(false);
        await page.waitForTimeout(400);
        expect((await video(page)).paused).toBe(false);
        expect(await page.evaluate(() => window.standKeyLog.length)).toBe(keysBefore);
    });

    test('page key listener (window, capture, first in <head>) gets no panel keys while shown, all keys when hidden', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.locator('#below h1').click();
        const start = await page.evaluate(() => window.standKeyLog.length);
        for (const key of ['Space', 'ArrowLeft', 'ArrowRight', 'b', 'Space']) {
            await page.keyboard.press(key);
            await page.waitForTimeout(150);
        }
        const shownKeys = await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), start);
        expect(shownKeys).toEqual([]);
        // A key that is not the panel's still reaches the page.
        await page.keyboard.press('q');
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), start)).toEqual(['q']);

        await backend(stand, 'flibYoutubeSetPanelVisible', {visible: false});
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
        const mid = await page.evaluate(() => window.standKeyLog.length);
        const wasPaused = (await video(page)).paused;
        await page.keyboard.press('Space');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('b');
        expect(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), mid)).toEqual([' ', 'ArrowLeft', 'b']);
        await expect.poll(async () => (await video(page)).paused).toBe(!wasPaused); // YouTube's Space toggled
    });

    test('ads: pre-roll does not seed the timeline; mid-roll freezes line, loop and playhead; all goes on after', async ({stand}) => {
        await enableBeta(stand);
        await backend(stand, 'flibYoutubeSetPanelVisible', {visible: true});
        const page = await stand.context.newPage();
        await page.goto(`${WATCH_A}&stand_preroll=2`);
        await page.bringToFront();
        await expect.poll(() => page.evaluate(() => window.stand.adShowing)).toBe(true);
        await expect(page.locator('#flib-yt-root')).toHaveCount(1);
        // During the pre-roll (two 5 s ads): the panel never shows the ad's 0:05 as the length.
        /** @type {Array<{time: string|null, adTime: number}>} */
        const during = [];
        for (;;) {
            const sample = await page.evaluate(() => ({
                ad: window.stand.adShowing,
                adTime: window.stand.video.currentTime,
                time: document.querySelector('#flib-yt-root [data-testid="time"]')?.textContent?.trim() ?? null,
            }));
            if (!sample.ad) { break; }
            during.push({time: sample.time, adTime: sample.adTime});
            await page.waitForTimeout(250);
        }
        expect(during.length).toBeGreaterThan(20);
        // The panel shows the ad's length (0:05) nowhere, and never runs its clock.
        expect(during.filter((x) => x.time !== null && /0:0[1-5]\s*$/.test(x.time))).toEqual([]);
        expect(during.filter((x) => x.time !== null && !/^0:00\s*\/\s*(0:00|1:00)$/.test(x.time))).toEqual([]);
        // After the ad: the timeline is the clip's 1:00.
        await waitPanelReady(page);
        await expect(page.locator('#flib-yt-root [data-testid="time"]')).toHaveText(/1:00/);

        // Mid-roll inside an A-B loop near B.
        const cue = await setupLoop(page, 4, 0); // 16 .. 19.2
        await expect.poll(async () => (await video(page)).t, {timeout: 6000}).toBeGreaterThan(cue.start + 1.8);
        const line = await plateEn(page);
        expect(line).toBe(cueTextAt(VIDEO_A, 17.5));
        const head = page.locator('#flib-yt-root [data-handle="pos"]').first();
        const t0 = await page.evaluate(() => window.performance.now());
        await page.evaluate(() => { window.stand.midroll(); });
        await expect.poll(() => page.evaluate(() => window.stand.adShowing)).toBe(true);
        await page.waitForTimeout(600);
        const headBox0 = await head.boundingBox();
        const time0 = await page.locator('#flib-yt-root [data-testid="time"]').textContent();
        /** @type {Array<{line: string, x: number|undefined, time: string|null}>} */
        const samples = [];
        while (await page.evaluate(() => window.stand.adShowing)) {
            samples.push({line: await plateEn(page), x: (await head.boundingBox())?.x, time: await page.locator('#flib-yt-root [data-testid="time"]').textContent()});
            await page.waitForTimeout(300);
        }
        expect(samples.length).toBeGreaterThan(6);
        for (const s of samples) {
            expect(s.line).toBe(line);
            expect(Math.abs((s.x ?? 0) - (headBox0?.x ?? 0))).toBeLessThan(1.5);
            expect(s.time).toBe(time0);
        }
        // No seek into the ad (the loop did not jump while the ad's clock ran past "B").
        expect(await page.evaluate((t) => window.stand.log.seekTo.filter((s) => s.t > t && s.ad), t0)).toEqual([]);
        // After the ad: the video resumes where it was, the loop takes it back to A at B.
        await expect.poll(async () => (await video(page)).ad).toBe(false);
        await expect.poll(async () => (await video(page)).t, {timeout: 6000}).toBeLessThan(cue.start + 1);
        expect(await page.evaluate((t) => window.stand.log.seekTo.filter((s) => s.t > t && !s.ad).length, t0)).toBeGreaterThan(0);
    });

    test('«Мой маршрут»: another clip loads its watch page in this tab; the same clip only says so; a non-YouTube clip opens the site', async ({stand}) => {
        await enableBeta(stand);
        // The personal key is the extension's: the background asks the stand's gateway (cache.flib.club) with it.
        await setPersonalKey(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        const button = page.locator('#flib-yt-root [data-testid="quick-route"]');
        await expect(button).toBeEnabled();

        // The route's current clip is B (the last delivered), the tab is on A: a full load of B.
        await button.click();
        await page.waitForURL(`https://www.youtube.com/watch?v=${VIDEO_B}`);
        await waitPanelReady(page, 7);
        await expect(page.locator('#flib-yt-root [data-testid="time"]')).toHaveText(/0:40/);
        await seekYoutube(page, 5);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_B, 5));
        expect(stand.net.some((r) => r.url === 'https://cache.flib.club/v1/route/state' && r.status === 200)).toBe(true);

        // Now the tab is on B, the current clip of the route: no navigation, a note.
        const loads = stand.net.filter((r) => r.url.startsWith('https://www.youtube.com/watch')).length;
        await page.locator('#flib-yt-root [data-testid="quick-route"]').click();
        await expect(page.locator('#flib-yt-root [data-testid="rail-route-note"]')).toHaveText('Это текущий ролик маршрута');
        expect(page.url()).toBe(`https://www.youtube.com/watch?v=${VIDEO_B}`);
        expect(stand.net.filter((r) => r.url.startsWith('https://www.youtube.com/watch')).length).toBe(loads);

        // A current clip that is not a YouTube one: the site's route page in a new tab.
        setRouteFixture('route-state-words.json');
        const opened = stand.context.waitForEvent('page');
        await page.locator('#flib-yt-root [data-testid="quick-route"]').click();
        const site = await opened;
        await site.waitForURL('https://flib.club/app/route');
        expect(page.url()).toBe(`https://www.youtube.com/watch?v=${VIDEO_B}`);
    });

    test('another video without a reload: the panel of the new video', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.evaluate((id) => { window.stand.navigate(id); }, VIDEO_B);
        await waitPanelReady(page, 7);
        await expect(page.locator('#flib-yt-root')).toHaveCount(1);
        await expect(page.locator('#flib-yt-root [data-testid="time"]')).toHaveText(/0:40/);
        await seekYoutube(page, 5);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_B, 5));
        expect(stand.net.some((r) => r.url === `https://flib.club/api/youtube/subtitles?v=${VIDEO_B}`)).toBe(true);
    });

    test('word click opens the site word window; Shift + hover opens the Yomitan card', async ({stand}) => {
        await importStandDictionary(stand);
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        const word = page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/});
        await expect(word).toBeVisible();

        // Plain click: the site's word window, examples from /api/examples.
        await word.click();
        await expect(page.locator('[data-testid="word-popup"]')).toBeVisible();
        await expect(page.locator('[data-testid="word-popup-word"]')).toHaveText(/coffee/i);
        await shot(page, '11-word-popup.png');
        // The window is on top: its header (the word) and ✕ are not under the plates.
        expect(await topAt(page, '[data-testid="word-popup-word"]'), 'word window header above the plates').toBe('self');
        expect(await topAt(page, '[data-testid="word-popup"] .wp-close'), 'word window ✕ above the plates').toBe('self');
        // «Примеры YouTube»: the site's examples panel, from /api/examples.
        await page.locator('[data-testid="word-popup"] .wp-btn').first().click();
        await expect.poll(() => stand.net.some((r) => r.url.startsWith('https://flib.club/api/examples?word=coffee&kind=youtube'))).toBe(true);
        await expect(page.locator('#flib-yt-root [data-testid="vcp-card-youtube"]').first()).toBeVisible();
        await expect(page.locator('[data-testid="word-popup"]')).toHaveCount(0);

        // Shift + hover: Yomitan's own popup with the dictionary entry.
        await openYomitanCard(page, word);
        await shot(page, '12-yomitan-card.png');
    });

    test('a field in Yomitan\'s card keeps the keys typed in it: no YouTube full screen on F, nothing reaches the page (the copy blurs only its own iframes)', async ({stand}) => {
        await importStandDictionary(stand);
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await openYomitanCard(page, page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}));
        const frame = page.frames().find((f) => f.url().includes('popup.html'));
        if (typeof frame === 'undefined') { throw new Error('no Yomitan popup frame'); }
        // A text field in the card, as its key form has one (ext/js/display/flib-key-help.js: a password input whose
        // keydown does not bubble to the card's hotkeys).
        await frame.evaluate(() => {
            const input = document.createElement('input');
            input.type = 'password';
            input.className = 'stand-card-field';
            input.addEventListener('keydown', (e) => { e.stopPropagation(); });
            input.style.cssText = 'position:fixed;top:40px;left:20px;z-index:99999;width:200px;height:24px';
            document.body.prepend(input);
        });
        const keysBefore = await page.evaluate(() => window.standKeyLog.length);
        const at = await page.evaluate(() => {
            const b = /** @type {HTMLElement} */ (document.querySelector('iframe.yomitan-popup')).getBoundingClientRect();
            return {x: b.x + 30, y: b.y + 52};
        });
        await page.mouse.click(at.x, at.y);
        // The copy's hook looks at document.activeElement a tick after the window's blur (setTimeout 0).
        await page.waitForTimeout(300);
        expect.soft(await frame.evaluate(() => /** @type {HTMLElement|null} */ (document.activeElement)?.className ?? null), 'the field keeps the focus').toBe('stand-card-field');
        await page.keyboard.type('fx');
        await page.waitForTimeout(300);
        expect.soft(await page.evaluate(() => document.fullscreenElement?.nodeName ?? null), 'F is not YouTube\'s full screen').toBeNull();
        expect.soft(await page.evaluate((n) => window.standKeyLog.slice(n).map((k) => k.key), keysBefore), 'no key reaches the page').toEqual([]);
        // Before the fix the card was gone by now (YouTube's full screen closed it): its frame cannot be read.
        expect.soft(await frame.evaluate(() => /** @type {HTMLInputElement} */ (document.querySelector('.stand-card-field')).value).catch(() => 'the card is gone'), 'the letters are typed').toBe('fx');
    });

    test('theme in settings: the open panel is repainted (indigo, mono)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await seekYoutube(page, 16.5);
        await setRailMode(page, 'enru');
        // The copy reads the theme from its storage (chrome.storage.local `flibYt:flib:dusk-variant`,
        // written by the background); a failed preload leaves it on the default.
        expect.soft(stand.consoleErrors.filter((e) => e.includes('[flib-youtube]')), 'errors of the layer').toEqual([]);
        // PlayerPage.tsx:1664 always renders data-dusk="site"; the variant is the inline CSS variables
        // usePlayerTheme puts on .player-page (--surface: site #16140f, indigo #120F22, mono #15171B).
        const surface = () => page.evaluate(() => /** @type {HTMLElement|null} */ (document.querySelector('#flib-yt-root .player-page'))?.style.getPropertyValue('--surface'));
        expect((await surface())?.toLowerCase()).toBe('#16140f'); // site
        const settings = await openYoutubeSettings(stand);
        const select = settings.locator('select[data-setting="global.flibYoutube.theme"]');
        await select.selectOption('indigo');
        // The background's half: the variant is in chrome.storage.local under the layer's key.
        await expect.poll(() => stand.ext.evaluate(async () => (await chrome.storage.local.get('flibYt:flib:dusk-variant'))['flibYt:flib:dusk-variant'])).toBe('indigo');
        await page.bringToFront();
        // Soft: the screenshots for the owner are taken either way.
        const soft = expect.configure({soft: true});
        await soft.poll(async () => (await surface())?.toLowerCase(), {message: 'indigo --surface on the open panel'}).toBe('#120f22');
        await waitPanelReady(page);
        await page.waitForTimeout(500);
        await shot(page, '07-theme-indigo.png');
        await settings.bringToFront();
        await select.selectOption('mono');
        await page.bringToFront();
        await soft.poll(async () => (await surface())?.toLowerCase(), {message: 'mono --surface on the open panel'}).toBe('#15171b');
        await waitPanelReady(page);
        await page.waitForTimeout(500);
        await shot(page, '08-theme-mono.png');
    });

    test('the menu takes the copy\'s theme: quick panel and sheet in the four variants', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        // The variants' --surface (player/theme/dusk.ts, dusk-tokens.css).
        const SURFACE = {site: '#16140f', refined: '#160b0d', indigo: '#120f22', mono: '#15171b'};
        for (const [variant, surface] of Object.entries(SURFACE)) {
            await setGlobalSetting(stand, 'global.flibYoutube.theme', variant);
            await expect.poll(async () => (await page.locator('#flib-yt-root [data-testid="left-rail"]').evaluate((el) => /** @type {HTMLElement} */ (el).style.getPropertyValue('--surface'))).toLowerCase(), {message: `${variant} on the menu`}).toBe(surface);
            await waitPanelReady(page);
            // The menu's background is the variant's surface; the subtitle cell (raised) and «⋯» differ from it.
            const colours = await page.evaluate(() => {
                const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
                const bg = (/** @type {string} */ sel) => getComputedStyle(/** @type {HTMLElement} */ (root.querySelector(sel))).backgroundColor;
                return {menu: bg('[data-testid="left-rail"]'), subs: bg('[data-testid="quick-subs"]')};
            });
            expect(colours.subs, `${variant}: the choice cell is raised`).not.toBe(colours.menu);
            await openMenuSheet(page);
            await page.locator('#flib-yt-root [data-testid="sheet-row-ab"]').hover();
            await shot(page, `menu-theme-${variant}.png`);
            await closeMenuSheet(page);
        }
    });

    test('the copy\'s overlays are above the plates: word window, examples panel, settings drawer, toast, vote form', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));

        // Word window (fixed, over the plates): header and ✕.
        await page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}).click();
        await expect(page.locator('[data-testid="word-popup"]')).toBeVisible();
        expect(await topAt(page, '[data-testid="word-popup-word"]'), 'word window header').toBe('self');
        expect(await topAt(page, '[data-testid="word-popup"] .wp-close'), 'word window ✕').toBe('self');
        // Its film examples -> the «Чат: Видео» panel: header ✕ and the card.
        await page.locator('[data-testid="word-popup"] .wp-btn').nth(1).click();
        await expect(page.locator('#flib-yt-root [data-testid="vcp-card-film"]').first()).toBeVisible();
        await page.waitForTimeout(300); // slide-in
        expect(await topAt(page, '#flib-yt-root [data-testid="vcp-close"]'), 'examples panel ✕').toBe('self');
        expect(await topAt(page, '#flib-yt-root [data-testid="vcp-card-film"]'), 'examples card').toBe('self');
        await page.locator('#flib-yt-root [data-testid="vcp-close"]').click();

        // Gear: the subtitle settings drawer (over the timeline bar): ✕ and a mode button.
        await clickInMenuSheet(page, 'rail-settings');
        await expect(page.locator('#flib-yt-root [data-testid="settings-drawer"]')).toHaveClass(/open/);
        await page.waitForTimeout(300); // slide-in
        expect(await topAt(page, '#flib-yt-root [data-testid="sd-close"]'), 'settings drawer ✕').toBe('self');
        expect(await topAt(page, '#flib-yt-root [data-testid="sd-mode-l2"]'), 'settings drawer item').toBe('self');
        await page.locator('#flib-yt-root [data-testid="sd-close"]').click();

        // Playwright scrolled the page to reach rail-settings (its button sits at y=906 in a 900 px viewport; a programmatic click scrolls nothing, measured): the vote bar is in the stage, back at the top.
        await page.evaluate(() => { window.scrollTo(0, 0); });
        // Vote bar «👎» form (inside the stage): its title and the first score button.
        await page.locator('#flib-yt-root .vvb-btn').nth(1).click();
        await expect(page.locator('#flib-yt-root .vvb-dislike-form')).toBeVisible();
        expect(await topAt(page, '#flib-yt-root .vvb-dislike-form .vvb-form-title'), 'vote form title').toBe('self');
        expect(await topAt(page, '#flib-yt-root .vvb-dislike-form .vvb-scale-btns button'), 'vote form score').toBe('self');
        await page.locator('#flib-yt-root .vvb-btn').nth(1).click();

        // Toast at the bottom of a short window, where the video reaches the viewport's bottom edge.
        await page.setViewportSize({width: VIEWPORT.width, height: 600});
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expect.poll(() => rect(page, '#movie_player').then((r) => r.y + r.height)).toBeGreaterThan(600);
        // A right click on the EN plate (over the video; Playwright scrolls to it if this short viewport cuts it),
        // the menu is fixed; then the page goes back to the top, where the video reaches the edge.
        await page.locator('#flib-yt-root .subtitle-l2').click({button: 'right'});
        await page.locator('[data-testid="translate-menu-item"]').click(); // cue with RU in the corpus: toast «Уже переведено»
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expect(page.locator('[data-testid="mini-toast"]')).toBeVisible();
        const toast = await rect(page, '[data-testid="mini-toast"]');
        const playerRect = await rect(page, '#movie_player');
        expect(toast.y + toast.height, 'toast over the video area').toBeLessThan(playerRect.y + playerRect.height);
        expect(await topAt(page, '[data-testid="mini-toast"]', true), 'toast').toBe('self');
        await shot(page, '13-overlays-toast.png');
    });

    test('translate menu (right-click a plate) is above the plates and its item works', async ({stand}) => {
        await enableBeta(stand);
        await setPersonalKey(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'enru');
        // Cue 11 has no RU in the corpus (fixture): the menu asks the background to translate it.
        await seekYoutube(page, 46);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 46));
        const plate = await rect(page, '#flib-yt-root .subtitle-l2');
        await page.mouse.click(plate.x + plate.width / 2, plate.y + plate.height / 2, {button: 'right'});
        const item = page.locator('[data-testid="translate-menu-item"]');
        await expect(item).toBeVisible();
        const top = await item.evaluate((el) => {
            const b = el.getBoundingClientRect();
            const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            return hit !== null && (hit === el || el.contains(hit));
        });
        expect(top).toBe(true);
        await shot(page, '06-translate-menu.png');
        await item.click();
        await expect(page.locator('[data-testid="translate-menu"]')).toHaveCount(0);
        await expect.poll(() => chatRequests(stand)).toBe(1);
        expect(bffTranslateRequests(stand)).toBe(0);
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Попробуйте тот же приём со своим любимым сериалом/);
    });

    test('«Перевести» contributes the RU it made to the shared subtitle base once: the exact body; the same line again (after a reload) sends nothing', async ({stand}) => {
        await enableBeta(stand);
        await setPersonalKey(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'en');
        const quick = page.locator('#flib-yt-root [data-testid="quick-translate"]');
        /**
         * Pauses on the cue at `t` (no RU in the corpus), presses «Перевести» and waits for its RU on the plate.
         * @param {number} t
         * @param {RegExp} ru
         */
        const translateAt = async (t, ru) => {
            await page.evaluate((at) => {
                window.stand.player.seekTo(at, true);
                window.stand.player.pauseVideo();
            }, t);
            await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, t + 0.3));
            await quick.click();
            await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(ru);
        };
        const cue11 = /Попробуйте тот же приём со своим любимым сериалом/;
        await translateAt(45, cue11);
        await expect.poll(() => contributeRequests(stand).map((r) => r.status)).toEqual([202]);
        expect(parseJson(contributeRequests(stand)[0].body ?? '')).toEqual({
            video_id: VIDEO_A,
            lang: 'en',
            cues: [{seg_index: 11, from_ms: 44900, to_ms: 48800, en: '', ru: 'Попробуйте тот же приём со своим любимым сериалом.'}],
        });
        await expect.poll(() => stand.ext.evaluate(async () => (await chrome.storage.local.get('flibYoutubeContributed')).flibYoutubeContributed)).toEqual({v: 2, videos: [[VIDEO_A, ['44900:48800']]]});
        // A fresh copy: the corpus still has no RU for cue 11, so the line goes to the background again; it comes from
        // the sentence cache, and the marker keeps it from a second contribution.
        await page.reload();
        await expect.poll(() => page.evaluate(() => window.stand.video.currentTime)).toBeGreaterThan(0.2);
        await waitPanelReady(page);
        await translateAt(45, cue11);
        // The next line is contributed on its own: by then the decision about cue 11 is long made.
        await translateAt(49.4, /Выбирайте пять строк в день и делайте их своими/);
        await expect.poll(() => contributeRequests(stand).length).toBe(2);
        expect(/** @type {{cues: Array<{seg_index: number}>}} */ (parseJson(contributeRequests(stand)[1].body ?? '')).cues.map((c) => c.seg_index)).toEqual([12]);
        expect(chatRequests(stand)).toBe(2);
    });

    test('«Перевести» with a key the gateway does not let contribute (403): the RU still shows; no further contribution', async ({stand}) => {
        await enableBeta(stand);
        await setPersonalKey(stand);
        setContributeScenario('forbidden');
        const page = await openStand(stand);
        await showPanel(stand, page);
        await setRailMode(page, 'en');
        const quick = page.locator('#flib-yt-root [data-testid="quick-translate"]');
        for (const [t, ru] of /** @type {Array<[number, RegExp]>} */ ([[45, /Попробуйте тот же приём со своим любимым сериалом/], [49.4, /Выбирайте пять строк в день и делайте их своими/]])) {
            await page.evaluate((at) => {
                window.stand.player.seekTo(at, true);
                window.stand.player.pauseVideo();
            }, t);
            await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, t + 0.3));
            await quick.click();
            await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(ru);
            await expect(page.locator('#flib-yt-root [data-testid="quick-subs"]')).toHaveText('EN+RU');
            await expect.poll(() => contributeRequests(stand).map((r) => r.status)).toEqual([403]);
        }
        // Nothing positive follows a refused contribution, so a bounded wait: a second POST would be routed (and
        // recorded) within milliseconds of the second answer.
        await page.waitForTimeout(1500);
        expect(contributeRequests(stand)).toHaveLength(1);
        expect(chatRequests(stand)).toBe(2);
        expect(await stand.ext.evaluate(async () => (await chrome.storage.local.get('flibYoutubeContributed')).flibYoutubeContributed)).toBeUndefined();
    });

    test('«Перевести» goes through the personal key (background, gateway), never the site\'s BFF; every outcome says so: RU and EN+RU, quota, no key, busy, partial; toasts on top in both modes, not zoomed', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        // A window where the timeline is fitted (scale below 1): the toast must not shrink with it.
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        await showPanel(stand, page);
        await waitPanelReady(page);
        await expect.poll(() => page.evaluate(() => Number(document.getElementById('flib-yt-root')?.style.getPropertyValue('--flib-yt-fit')))).toBeLessThan(1);
        await setRailMode(page, 'en');
        const toast = page.locator('[data-testid="mini-toast"]');
        const quick = page.locator('#flib-yt-root [data-testid="quick-translate"]');
        /**
         * Plays the cue at `t` (cues 10-13 have no RU in the corpus; the background caches what it translated, so
         * each case takes a cue of its own), presses `button` and reads the toast that follows.
         * @param {import('@playwright/test').Locator} button
         * @param {number} t
         * @param {string} name
         * @returns {Promise<{text: string, height: number, fontSize: string}>}
         */
        const press = async (button, t, name) => {
            await expect(toast).toHaveCount(0, {timeout: 5000});
            await page.evaluate((at) => {
                window.stand.player.seekTo(at, true);
                window.stand.player.playVideo();
            }, t);
            await expect.poll(() => plateEn(page), {message: `${name}: the cue on the plate`}).toBe(cueTextAt(VIDEO_A, t + 0.3));
            await expect(button, `${name}: enabled`).toBeEnabled();
            await button.click();
            await expect(toast, `${name}: a toast`).toBeVisible({timeout: 4000});
            const info = await toast.evaluate((el) => {
                const node = /** @type {HTMLElement} */ (el);
                const b = node.getBoundingClientRect();
                node.style.pointerEvents = 'auto';
                const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                node.style.pointerEvents = '';
                return {text: node.textContent ?? '', height: b.height, fontSize: getComputedStyle(node).fontSize, top: hit !== null && node.contains(hit), inView: b.top >= 0 && b.bottom <= window.innerHeight};
            });
            console.log(`TRANSLATE-TOAST ${name} ${JSON.stringify(info)}`);
            expect(info.top, `${name}: the toast is on top`).toBe(true);
            expect(info.inView, `${name}: the toast is in the window`).toBe(true);
            await shot(page, `translate-toast-${name}.png`);
            return info;
        };

        // No personal key: the background asks nothing and says so.
        const noKey = await press(quick, 54.2, 'no-key');
        expect(noKey.text).toBe('Нужен личный ключ (Настройки расширения → Личный ключ)');
        expect(chatRequests(stand)).toBe(0);

        await setPersonalKey(stand);
        // Rate limited: the copy's busy toast and a disabled button for the Retry-After (1 s).
        setChatScenario({kind: 'rate'});
        expect((await press(quick, 40.8, 'busy-429')).text).toBe('Слишком часто — попробуйте через 1 с');
        // The monthly limit.
        setChatScenario({kind: 'quota'});
        expect((await press(quick, 49.4, 'quota')).text).toBe('Лимит ИИ на месяц исчерпан');
        // A key the gateway refuses.
        setChatScenario({kind: 'refused'});
        expect((await press(quick, 49.4, 'key-refused')).text).toBe('Личный ключ не принят');

        // OK: RU on the plate and the mode turns to EN+RU (cue 11; the press itself gives no toast).
        setChatScenario({kind: 'ok'});
        const before = chatRequests(stand);
        await page.evaluate(() => {
            window.stand.player.seekTo(45, true);
            window.stand.player.pauseVideo();
        });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 45.3));
        await quick.click();
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Попробуйте тот же приём со своим любимым сериалом/);
        await expect(page.locator('#flib-yt-root [data-testid="quick-subs"]')).toHaveText('EN+RU');
        expect(chatRequests(stand) - before).toBe(1);

        // Partial: the A-B window over cues 12 and 13, the limit runs out after the first line.
        await setupLoop(page, 12, 0);
        await page.locator('#flib-yt-root [data-cue]').nth(13).click({modifiers: ['Shift']});
        const bar = page.locator('#flib-yt-root [data-workspace-bar]');
        await expect(bar).toHaveAttribute('data-ab-end', '59.4');
        await expect(page.locator('#flib-yt-root [data-loop-active]')).toHaveAttribute('data-loop-active', 'true');
        await page.evaluate(() => {
            window.stand.player.seekTo(50, true);
            window.stand.player.pauseVideo();
        });
        setChatScenario({kind: 'okThenQuota', ok: 1});
        await expect(quick).toBeEnabled();
        await quick.click();
        await expect(toast).toHaveText('Переведено 1 из 2; Лимит ИИ на месяц исчерпан');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Выбирайте пять строк в день/);
        await menuControl(page, 'ab').click();
        await expect(page.locator('#flib-yt-root [data-loop-active]')).toHaveAttribute('data-loop-active', 'false');
        await page.evaluate(() => {
            window.stand.player.seekTo(56, true);
            window.stand.player.pauseVideo();
        });
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(0); // cue 13 was not translated

        // Full screen, the row's own pill: the gateway down is the copy's busy toast, the same size as in normal mode.
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null)).toBe(true);
        setChatScenario({kind: 'down'});
        const fsBusy = await press(page.locator('#flib-yt-root [data-testid="translate-pill"]'), 54.2, 'fs-503');
        expect(fsBusy.text).toBe('Переводчик занят — попробуйте через 5 с');
        expect(Math.abs(fsBusy.height - noKey.height), 'the same toast size in both modes (not zoomed with the timeline)').toBeLessThanOrEqual(1);
        expect(fsBusy.fontSize).toBe(noKey.fontSize);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();

        // Never the site's subtitle-translate BFF on YouTube.
        expect(bffTranslateRequests(stand), 'no request to /api/youtube/subtitles/translate').toBe(0);
        await page.setViewportSize(VIEWPORT);
    });

    test('translate capsule sits directly above the EN plate and is clickable, in normal mode and in full screen (final I1)', async ({stand}) => {
        await enableBeta(stand);
        await setPersonalKey(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        // EN mode; cue 11 has no RU in the corpus, so the capsule is offered.
        await seekYoutube(page, 46);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 46));
        const translates = () => chatRequests(stand);
        const capsuleSel = '#flib-yt-root .subtitle-overlay--l2 .translate-capsule';
        /**
         * @param {string} name
         * @param {number} wantRequests
         */
        const check = async (name, wantRequests) => {
            // The default theme's plate blur (backdrop-filter) is itself a containing block for absolute
            // children and hides the bug; a theme with no blur (the user's choice) shows it.
            await page.evaluate(() => {
                for (const el of document.querySelectorAll('#flib-yt-root .subtitle-overlay')) {
                    const style = /** @type {HTMLElement} */ (el).style;
                    style.setProperty('backdrop-filter', 'none');
                    style.setProperty('-webkit-backdrop-filter', 'none');
                }
            });
            const plate = await rect(page, '#flib-yt-root .subtitle-overlay--l2');
            await page.mouse.move(plate.x + plate.width / 2, plate.y + plate.height / 2);
            const capsule = page.locator(capsuleSel);
            await expect(capsule, `${name}: capsule shown on hover`).toBeVisible();
            expect(await capsule.evaluate((el) => /** @type {HTMLElement} */ (el).offsetParent === el.closest('.subtitle-overlay')), `${name}: capsule anchors to its plate`).toBe(true);
            const c = await rect(page, capsuleSel);
            expect(Math.abs(c.y + c.height - plate.y), `${name}: capsule bottom is the plate top`).toBeLessThanOrEqual(2);
            expect(c.x, `${name}: capsule inside the plate (left)`).toBeGreaterThanOrEqual(plate.x - 1);
            expect(c.x + c.width, `${name}: capsule inside the plate (right)`).toBeLessThanOrEqual(plate.x + plate.width + 1);
            await shot(page, name === 'normal' ? 'fix-capsule.png' : 'fix-capsule-fs.png');
            // Moving the mouse to the capsule keeps it shown; the click translates the line.
            await page.mouse.move(c.x + c.width / 2, plate.y + 4);
            await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, {steps: 4});
            await expect(capsule, `${name}: still shown under the mouse`).toBeVisible();
            await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
            await expect.poll(translates, {message: `${name}: translate request`}).toBe(wantRequests);
        };
        await check('normal', 1);

        // Full screen: the plates move into the stack at the bottom of the stage, above our panel.
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement?.nodeName ?? null)).toBe('HTML');
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null)).toBe(true);
        await expect(page.locator('#flib-yt-root .player-stage .overlay [data-testid="yt-plate-stack"] .subtitle-overlay--l2')).toHaveCount(1);
        await expectFsPanelOnScreen(page, true);
        await page.waitForTimeout(300);
        // Cue 11 now has its RU (the first request translated it): the capsule is gone, so use
        // another cue without RU if the first one is no longer offered.
        const offered = await page.locator(capsuleSel).count();
        if (offered === 0) {
            await seekYoutube(page, 56);
            await page.evaluate(() => { window.stand.player.pauseVideo(); });
            await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 56));
        }
        await check('full screen', 2);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement?.nodeName ?? null)).toBe(null);
    });

    test('narrow video: feedback stays accessible above the timeline', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        for (const width of [700, 650, 600]) {
            await page.setViewportSize({width, height: 900});
            const stage = await expectedStage(page);
            await expect.poll(async () => (await rect(page, '#flib-yt-root .player-stage')).width).toBe(stage.width);
            const votes = await rect(page, '#flib-yt-root .vvb-row');
            expect.soft(votes.y + votes.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
            const dislike = page.getByRole('button', {name: 'Не понравилось', exact: true});
            await dislike.click();
            const form = page.locator('#flib-yt-root .vvb-dislike-form');
            await expect(form).toBeVisible();
            await shot(page, `feedback-${width}.png`);
            const box = await rect(page, '#flib-yt-root .vvb-dislike-form');
            expect.soft(box.x).toBeGreaterThanOrEqual(0);
            for (const score of [7, 0]) {
                const option = form.getByRole('radio', {name: `${score} из 10`, exact: true});
                await option.click({timeout: 2500});
                await expect(option).toBeChecked();
            }
            await form.getByRole('button', {name: 'Отправить'}).click({trial: true});
            await dislike.click();
            await expect(form).toBeHidden();
        }
    });

    test('normal video: both default subtitles fit and EN still drags', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await seekYoutube(page, 20);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 20));
        await page.evaluate(() => document.fonts.ready);
        const selector = '#flib-yt-root .subtitle-overlay--l2';
        const en = await rect(page, selector);
        const ru = await rect(page, '#flib-yt-root .subtitle-overlay--l1');
        await shot(page, 'default-plates.png');
        expect(en.y + en.height).toBeLessThanOrEqual(ru.y);
        await page.mouse.move(en.x + 4, en.y + 4);
        await page.mouse.down();
        await page.mouse.move(en.x + 4, en.y - 100, {steps: 12});
        await page.mouse.up();
        expect((await rect(page, selector)).y).toBeLessThan(en.y - 60);
    });

    test('narrow video: EN and RU stay inside the picture, clear of votes and controls', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        for (const [width, time] of [[650, 1.3], [700, 1.3], [700, 20], [874, 20], [1000, 20], [1074, 20], [1075, 20], [800, 16.5]]) {
            await page.setViewportSize({width, height: 900});
            await seekYoutube(page, time);
            await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, time));
            await expect(page.locator('#flib-yt-root .subtitle-l1')).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const stage = await expectedStage(page);
            await expect.poll(async () => (await rect(page, '#flib-yt-root .player-stage')).width).toBe(stage.width);
            const en = await rect(page, '#flib-yt-root .subtitle-overlay--l2');
            const ru = await rect(page, '#flib-yt-root .subtitle-overlay--l1');
            const votes = await rect(page, '#flib-yt-root .vvb-row');
            await shot(page, `narrow-video-${width}-${time}.png`);
            expect(en.y).toBeGreaterThanOrEqual(stage.y - 1);
            expect(en.y + en.height).toBeLessThanOrEqual(ru.y);
            expect(ru.y + ru.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
            for (const box of [en, ru]) {
                expect(box.x).toBeGreaterThanOrEqual(stage.x - 1);
                expect(box.x + box.width <= votes.x || box.y >= votes.y + votes.height).toBe(true);
            }
            await page.getByRole('button', {name: 'Понравилось', exact: true}).click({trial: true});
        }
        // An unusually long translation must remain readable without pushing EN out of the picture.
        const translation = page.locator('#flib-yt-root .subtitle-l1');
        await translation.evaluate((el) => { el.textContent = (el.textContent + ' ').repeat(6); });
        await shot(page, 'narrow-video-long.png');
        expect((await rect(page, '#flib-yt-root .subtitle-overlay--l2')).y).toBeGreaterThanOrEqual((await expectedStage(page)).y - 1);
        expect(await translation.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
            return el.scrollTop;
        })).toBeGreaterThan(0);
        await page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}).click();
        await expect(page.locator('[data-testid="word-popup"]')).toBeVisible();
    });

    test('narrow window (700 px): the menu stays visible and its controls work (final I2)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await page.setViewportSize({width: 700, height: 900});
        await page.waitForTimeout(400);
        const rail = page.locator('#flib-yt-root [data-testid="left-rail"]');
        await expect(rail).toBeVisible();
        const r = await rect(page, '#flib-yt-root [data-testid="left-rail"]');
        expect(r.x, 'menu on screen').toBeGreaterThanOrEqual(0);
        // The quick panel narrows with the panel (yt-rail.css container query), so the timeline keeps its room:
        // 240 px (4 x 2) from a 600 px panel, 120 px (2 x 4) from 420 px, else one 56 px column that scrolls.
        /** @returns {Promise<{shell: number, menu: number, main: number, cols: number, rows: number, scrolls: boolean}>} */
        const narrow = async () => await page.evaluate(() => {
            const root = /** @type {HTMLElement} */ (document.getElementById('flib-yt-root'));
            const width = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (root.querySelector(sel)).getBoundingClientRect().width;
            const quick = /** @type {HTMLElement} */ (root.querySelector('[data-testid="menu-quick"]'));
            const cells = [...quick.children].map((el) => el.getBoundingClientRect());
            return {
                shell: width('.player-shell'),
                menu: width('[data-testid="left-rail"]'),
                main: width('.player-main'),
                cols: new Set(cells.map((c) => Math.round(c.left))).size,
                rows: new Set(cells.map((c) => Math.round(c.top))).size,
                scrolls: quick.scrollHeight > quick.clientHeight + 1,
            };
        });
        const expected = (/** @type {number} */ shell) => (shell >= 600 ? {menu: 240, cols: 4, rows: 2} : (shell >= 420 ? {menu: 120, cols: 2, rows: 4} : {menu: 56, cols: 1, rows: 8}));
        for (const width of [1000, 700]) {
            await page.setViewportSize({width, height: 900});
            await page.waitForTimeout(400);
            const n = await narrow();
            console.log(`NARROW ${width} ${JSON.stringify(n)}`);
            const e = expected(n.shell);
            expect({menu: n.menu, cols: n.cols, rows: n.rows}, `window ${width}`).toEqual(e);
            expect(n.main, `window ${width}: the timeline keeps the rest`).toBeCloseTo(n.shell - n.menu, 0);
            await page.locator('#flib-yt-root [data-testid="quick-settings"]').scrollIntoViewIfNeeded();
            await expect(page.locator('#flib-yt-root [data-testid="quick-settings"]')).toBeVisible();
            await shot(page, `fix-narrow-rail-${width}.png`);
        }
        await seekYoutube(page, 16.5);
        await setRailMode(page, 'enru');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        await setRailMode(page, 'en');
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveCount(0);
        await clickInMenuSheet(page, 'rail-settings');
        await expect(page.locator('#flib-yt-root .settings-drawer')).toHaveClass(/open/);
        await clickInMenuSheet(page, 'rail-settings');
        await expect(page.locator('#flib-yt-root .settings-drawer')).not.toHaveClass(/open/);
        await clickInMenuSheet(page, 'rail-chat');
        await expect(page.locator('#flib-yt-root .video-chat-panel')).toHaveClass(/open/);
        // The sheet fits the narrow video.
        await openMenuSheet(page);
        const sheetWidth = (await rect(page, '#flib-yt-root [data-testid="menu-sheet"]')).width;
        expect(sheetWidth).toBeLessThanOrEqual((await rect(page, '#movie_player')).width - 12 + 0.5);
        await shot(page, 'fix-narrow-sheet.png');
        await closeMenuSheet(page);
        await page.setViewportSize(VIEWPORT);
    });

    test('F twice: YouTube full screen (<html>) once in, once out; ⛶ of the panel: the same; #flib-yt-root has data-yt-fs exactly while in it', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.evaluate(() => {
            window.standFsLog = [];
            document.addEventListener('fullscreenchange', () => { window.standFsLog.push(document.fullscreenElement?.nodeName ?? null); });
        });
        const fsName = () => page.evaluate(() => document.fullscreenElement?.nodeName ?? null);
        const flag = () => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null);
        const history0 = await page.evaluate(() => history.length);
        expect(await flag()).toBe(false);
        await page.locator('#below h1').click();
        await page.keyboard.press('f');
        await expect.poll(fsName).toBe('HTML');
        await expect.poll(flag).toBe(true);
        await expectFsPanelOnScreen(page, false);
        // In full screen the progress strip is back (the :not([data-yt-fs]) rule lets go); the top bar stays
        // hidden (spec «Полный экран», Task 6).
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeVisible();
        await expect(page.locator('#flib-yt-root .video-topbar')).toBeHidden();
        // The panel is inside the fullscreen element, not cut out of it.
        expect(await page.evaluate(() => document.documentElement.contains(document.getElementById('flib-yt-root')) && document.documentElement.contains(document.getElementById('movie_player')))).toBe(true);
        await page.waitForTimeout(500);
        await page.keyboard.press('f');
        await expect.poll(fsName).toBe(null);
        await expect.poll(flag).toBe(false);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.standFsLog)).toEqual(['HTML', null]);
        expect(await page.evaluate(() => window.stand.log.requestFullscreen)).toBe(1);

        // Out again: both bars are hidden. ⛶ of the strip is reachable only in full screen: in again with F, a real click on it leaves.
        await expect(page.locator('#flib-yt-root .video-topbar')).toBeHidden();
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeHidden();
        await page.locator('#below h1').click();
        await page.keyboard.press('f');
        await expect.poll(fsName).toBe('HTML');
        await expect.poll(flag).toBe(true);
        await page.waitForTimeout(500);
        await page.locator('#flib-yt-root [data-testid="cb-fs-btn"]').click();
        await expect.poll(fsName).toBe(null);
        await expect.poll(flag).toBe(false);
        expect(await page.evaluate(() => history.length)).toBe(history0);
    });

    test('full screen: our panel at the bottom, the plates over the video above it (EN over RU), YouTube\'s bar hidden; Z swaps them; Esc puts all back', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await expect(page.locator('#flib-yt-root .subtitle-l1')).toHaveText(/Я бы сейчас не отказался от чашки кофе/);
        const fsName = () => page.evaluate(() => document.fullscreenElement?.nodeName ?? null);
        const flag = () => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null);
        const ytBar = page.locator('#movie_player .ytp-chrome-bottom');
        const workspace = page.locator('#flib-yt-root [data-workspace-bar]');
        const panelSel = '#flib-yt-root .player-page';
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(fsName).toBe('HTML');
        await expect.poll(flag).toBe(true);

        // The panel is fixed at the bottom of the viewport; the progress strip is visible, the top bar and the rail are not.
        await expect.poll(async () => await page.evaluate((sel) => {
            const el = document.querySelector(sel);
            if (el === null) { return null; }
            return {position: getComputedStyle(el).position, bottom: Math.round(el.getBoundingClientRect().bottom), vh: window.innerHeight};
        }, panelSel)).toEqual({position: 'fixed', bottom: VIEWPORT.height, vh: VIEWPORT.height});
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeVisible();
        await expect(page.locator('#flib-yt-root .video-topbar')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeHidden();
        await expect(ytBar).toBeHidden();
        await expect(workspace).toBeVisible();
        // The copy's button row is back (the menu is hidden), without «Диктант» and «Пазлы».
        await expect(page.locator('#flib-yt-root [data-yt-transport-row]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-loop-active]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-testid="translate-pill"]')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-yt-transport-row] button', {hasText: /Шадоуинг/})).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-tour="player-dictation"]')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-tour="player-drill"]')).toBeHidden();
        await shot(page, 'menu-fs-row.png');
        // The fit of normal mode is off: the timeline at scale 1.
        expect(await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector('#flib-yt-root .workspace-lift'))).zoom)).toBe('1');

        // The plates: in the stack in the stage's .overlay, over the video, above the panel's top, EN above RU, not intersecting.
        await expect(page.locator('#flib-yt-root .player-stage .overlay [data-testid="yt-plate-stack"] .subtitle-overlay')).toHaveCount(2);
        await expectFsPanelOnScreen(page, true);
        const plates = async () => {
            await page.waitForTimeout(150);
            return {
                en: await rect(page, '#flib-yt-root .subtitle-overlay--l2'),
                ru: await rect(page, '#flib-yt-root .subtitle-overlay--l1'),
                panel: await rect(page, panelSel),
                player: await rect(page, '#movie_player'),
            };
        };
        /** @typedef {{x: number, y: number, width: number, height: number}} Box */
        /**
         * EN above RU, RU just above `floor` (the panel's top, or YouTube's bar's top), EN over the video.
         * @param {{en: Box, ru: Box, player: Box}} m
         * @param {number} floor
         */
        const expectStacked = (m, floor) => {
            expect(m.en.y + m.en.height, 'EN above RU').toBeLessThanOrEqual(m.ru.y + 1);
            expect(m.ru.y + m.ru.height, 'RU above the floor').toBeLessThanOrEqual(floor + 1);
            expect(floor - (m.ru.y + m.ru.height), 'RU close to the floor').toBeLessThanOrEqual(40);
            expect(m.en.y, 'EN over the video').toBeGreaterThanOrEqual(m.player.y);
        };
        await expect.poll(async () => {
            const m = await plates();
            return m.ru.y + m.ru.height <= m.panel.y + 1;
        }, {message: 'RU above the panel'}).toBe(true);
        const shown = await plates();
        expectStacked(shown, shown.panel.y);
        expect(await topAt(page, '#flib-yt-root .subtitle-overlay--l2'), 'EN plate on top').toBe('self');
        expect(await topAt(page, '#flib-yt-root .subtitle-overlay--l1'), 'RU plate on top').toBe('self');
        expect(await topAt(page, '#flib-yt-root [data-workspace-bar]'), 'our panel on top of the video').toBe('self');
        // Word clicks still reach the copy.
        await page.locator('#flib-yt-root .subtitle-l2 [data-word]', {hasText: /^coffee/}).click();
        await expect(page.locator('[data-testid="word-popup"]')).toBeVisible();
        await page.locator('[data-testid="word-popup"] .wp-close').click();
        await page.waitForTimeout(150);
        await shot(page, 't6-fs-panel.png');

        // Z: the panel goes, YouTube's bar comes back and takes clicks; the plates go down to its top.
        await page.keyboard.press('z');
        await expect(workspace).toHaveCount(0);
        await expect(ytBar).toBeVisible();
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeHidden();
        await expect(page.locator('#flib-yt-root [data-testid="timeline-reopen"]')).toBeHidden();
        const barTop = async () => (await rect(page, '#movie_player .ytp-chrome-bottom')).y;
        await expect.poll(async () => {
            const m = await plates();
            return m.ru.y + m.ru.height <= (await barTop()) + 1 && m.ru.y > shown.ru.y + 10;
        }, {message: 'RU above YouTube\'s bar and lower than before'}).toBe(true);
        const hidden = await plates();
        expectStacked(hidden, await barTop());
        // Z hid the panel, not the container: #columns stays shown (fs-chrome.ts) and the plates stay visible.
        expect(await page.evaluate(() => 'flibYtFs' in document.documentElement.dataset), 'data-flib-yt-fs with Z').toBe(true);
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"] .subtitle-overlay--l2')).toBeVisible();
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"] .subtitle-overlay--l1')).toBeVisible();
        const hit = await page.locator('#movie_player .ytp-play-glyph').evaluate((el) => {
            const b = el.getBoundingClientRect();
            return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('.ytp-chrome-bottom') !== null;
        });
        expect(hit, 'YouTube\'s bar takes clicks').toBe(true);
        await shot(page, 't6-fs-z.png');

        // Z again: all back.
        await page.keyboard.press('z');
        await expect(workspace).toBeVisible();
        await expect(ytBar).toBeHidden();
        await expect(page.locator('#flib-yt-root .controls-bar')).toBeVisible();
        await expect.poll(async () => Math.abs((await plates()).ru.y - shown.ru.y)).toBeLessThanOrEqual(1);

        // Esc (or exitFullscreen if the browser keeps the key from automation): normal mode again.
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
        if ((await fsName()) !== null) { await page.evaluate(() => document.exitFullscreen()); }
        await expect.poll(fsName).toBe(null);
        await expect.poll(flag).toBe(false);
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"]')).toHaveCount(0);
        await expect(page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay--l2')).toHaveCount(1);
        await expect(page.locator('#flib-yt-root .player-stage .overlay .subtitle-overlay--l1')).toHaveCount(1);
        await expect(ytBar).toBeVisible();
        expect(await page.evaluate(() => 'flibYtFsPanel' in document.documentElement.dataset)).toBe(false);
        expect(await page.evaluate(() => 'flibYtFs' in document.documentElement.dataset)).toBe(false);
        expect(await page.evaluate((sel) => getComputedStyle(/** @type {Element} */ (document.querySelector(sel))).position, panelSel)).not.toBe('fixed');
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expectStageOnPlayer(page, 'after full screen');
    });

    test('full screen: the fit of normal mode is off (scale 1, the panel at the screen bottom); leaving it fits again', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await page.setViewportSize({width: VIEWPORT.width, height: 760});
        await showPanel(stand, page);
        await waitPanelReady(page);
        const zoom = () => page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector('#flib-yt-root .workspace-lift'))).zoom);
        await expect.poll(async () => Number(await zoom()), {message: 'normal mode: scaled'}).toBeLessThan(1);
        await page.locator('#below h1').click();
        await page.locator('#movie_player .ytp-fullscreen-button').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(true);
        await expect.poll(zoom, {message: 'full screen: scale 1'}).toBe('1');
        await expect(page.locator('#flib-yt-root [data-testid="left-rail"]')).toBeHidden();
        await expectFsPanelOnScreen(page, false);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs'))).toBe(false);
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await expect.poll(async () => Number(await zoom()), {message: 'normal mode again: scaled'}).toBeLessThan(1);
        await expect.poll(() => page.evaluate(() => Math.abs(/** @type {HTMLElement} */ (document.getElementById('flib-yt-root')).getBoundingClientRect().bottom - window.innerHeight)), {message: 'panel ends at the window edge again'}).toBeLessThanOrEqual(2);
        await page.setViewportSize(VIEWPORT);
    });

    test('full screen: wrapped EN and RU plates grow upwards above the panel and do not intersect', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await waitPanelReady(page);
        await setRailMode(page, 'enru');
        await seekYoutube(page, 16.5);
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        await page.locator('#below h1').click();
        await page.keyboard.press('f');
        await expect.poll(() => page.evaluate(() => document.getElementById('flib-yt-root')?.hasAttribute('data-yt-fs') ?? null)).toBe(true);
        await expect(page.locator('#flib-yt-root [data-testid="yt-plate-stack"] .subtitle-overlay')).toHaveCount(2);
        await expectFsPanelOnScreen(page, true);
        // The click on the title scrolled the stand's page (live YouTube blocks scrolling in full screen; the stand does not): back to the player.
        await page.evaluate(() => { window.scrollTo(0, 0); });
        await page.waitForTimeout(200);
        expect((await rect(page, '#movie_player')).y).toBe(0);
        const enOne = await rect(page, '#flib-yt-root .subtitle-overlay--l2');
        const ruOne = await rect(page, '#flib-yt-root .subtitle-overlay--l1');
        const longEn = 'Notice how could really use works as one piece, you hear it, you repeat it, and you keep it for good, so say it out loud again and again until it feels natural, and then once more for luck.';
        const longRu = 'Заметьте, что «could really use» работает как одно целое: вы слышите это, повторяете и запоминаете это надолго, так что повторяйте вслух снова и снова, пока это не станет звучать естественно, и ещё разок на удачу.';
        // The same trick as the normal-mode wrap test: the text of the plates set in place while the video is paused.
        await page.evaluate(([e, r]) => {
            for (const [sel, text] of [['.subtitle-l2', e], ['.subtitle-l1', r]]) {
                const el = document.querySelector(`#flib-yt-root ${sel}`);
                if (el === null) { throw new Error(`no ${sel}`); }
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                let first = true;
                for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
                    n.nodeValue = first ? text : '';
                    first = false;
                }
            }
        }, [longEn, longRu]);
        await page.waitForTimeout(200);
        const en = await rect(page, '#flib-yt-root .subtitle-overlay--l2');
        const ru = await rect(page, '#flib-yt-root .subtitle-overlay--l1');
        const panel = await rect(page, '#flib-yt-root .player-page');
        const player = await rect(page, '#movie_player');
        expect(en.height, 'EN wraps').toBeGreaterThan(enOne.height * 1.5);
        expect(ru.height, 'RU wraps').toBeGreaterThan(ruOne.height * 1.5);
        // The stack grows upwards: RU keeps its bottom, EN goes up.
        expect(Math.abs((ru.y + ru.height) - (ruOne.y + ruOne.height)), 'RU keeps its bottom').toBeLessThanOrEqual(1);
        expect(en.y, 'EN goes up').toBeLessThan(enOne.y - 10);
        expect(en.y + en.height, 'EN above RU').toBeLessThanOrEqual(ru.y + 1);
        expect(ru.y + ru.height, 'RU above the panel').toBeLessThanOrEqual(panel.y + 1);
        expect(en.y, 'EN over the video').toBeGreaterThanOrEqual(player.y);
        await shot(page, 't6-fs-wrap.png');
        await page.evaluate(() => document.exitFullscreen());
    });

    test('fonts come from the extension; no font request fails', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(1000);
        const faces = await page.evaluate(() => [...document.fonts].map((f) => ({family: f.family.replace(/"/g, ''), status: f.status})));
        // Fonts are chrome-extension:// loads; a font URL on the network (e.g. youtube.com/fonts/…) is a miss.
        expect(stand.net.filter((r) => /\.(woff2?|ttf|otf)(\?|$)/.test(r.url)).map((r) => `${r.status} ${r.url}`), 'font requests on the network').toEqual([]);
        expect(faces.filter((f) => f.status === 'error'), 'font faces in error').toEqual([]);
        for (const family of ['IBM Plex Sans', 'Inter Tight']) {
            expect(faces.filter((f) => f.family === family && f.status === 'loaded').length, `${family} loaded`).toBeGreaterThan(0);
        }
        // The rules point at this extension's files (chrome.runtime.getURL), one <style> in <head>.
        const urls = await page.evaluate(() => [...(document.getElementById('flib-yt-fonts')?.textContent ?? '').matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]));
        expect(urls.length).toBeGreaterThan(0);
        expect(urls.filter((u) => !u.startsWith(`chrome-extension://${stand.extensionId}/lib/flib-youtube/fonts/`))).toEqual([]);
        // The plates render in their own fonts: the first family of each plate is loaded for its text.
        await seekYoutube(page, 16.5);
        await setRailMode(page, 'enru');
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 16.5));
        const plates = await page.evaluate(() => ['.subtitle-l2', '.subtitle-l1'].map((sel) => {
            const el = /** @type {HTMLElement} */ (document.querySelector(`#flib-yt-root ${sel}`));
            const cs = getComputedStyle(el);
            const family = cs.fontFamily.split(',')[0].trim();
            return {sel, family, ready: document.fonts.check(`${cs.fontWeight} ${cs.fontSize} ${family}`, el.textContent ?? '')};
        }));
        await page.evaluate(() => document.fonts.ready);
        const loadedFamilies = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')));
        for (const p of plates) {
            expect(loadedFamilies, `${p.sel} font ${p.family}`).toContain(p.family.replace(/["']/g, ''));
            expect(p.ready, `${p.sel}: document.fonts.check ${p.family}`).toBe(true);
        }
        // Screenshot for the owner: both plates on two lines (cue 9). The copy anchors the plates on
        // their own (SubtitleOverlay.tsx:26 EN bottom at 90 % of the stage, SubtitleL1Overlay.tsx:11 RU
        // at 97 %): on a stage this low a two-line RU plate covers the second EN line (report, fix round 1).
        await seekYoutube(page, 37.5);
        await expect.poll(() => plateEn(page)).toBe(cueTextAt(VIDEO_A, 37.5));
        await page.waitForTimeout(200);
        await shot(page, '14-two-line-plates.png');
    });

    test('beta switched on in settings while the stand is open: one panel, one key gate, one bridge', async ({stand}) => {
        await disableBeta(stand);
        const page = await openStand(stand);
        const settings = await openYoutubeSettings(stand);
        await expect(settings.locator('input[data-setting="global.flibYoutube.beta"]')).not.toBeChecked();
        await setBetaInSettings(settings, true);
        await expect.poll(() => registeredFlibScripts(stand)).toHaveLength(3);
        await page.waitForTimeout(500);
        await shot(settings, '10-settings-beta.png');
        await page.bringToFront();
        // The injected bridge is there (idle until the panel shows: M1).
        await expect.poll(() => probeBridge(page, 'requestSnapshot')).toBe(1);
        await showPanel(stand, page);

        /** @param {string} when */
        const expectSingle = async (when) => {
            expect(await page.locator('#flib-yt-root').count(), `one panel (${when})`).toBe(1);
            expect(await page.locator('#flib-yt-portals').count(), `one portal node (${when})`).toBe(1);
            // One bridge: exactly one `event` message per player state change.
            const t0 = await page.evaluate(() => window.performance.now());
            await page.evaluate(() => { window.stand.player.pauseVideo(); });
            await page.waitForTimeout(500);
            const pausedEvents = await page.evaluate((t) => window.standBridgeLog.events.filter((e) => e.t > t && e.name === 'stateChange' && e.data === 2).length, t0);
            expect(pausedEvents, `one bridge (${when})`).toBe(1);
            await page.evaluate(() => { window.stand.player.playVideo(); });
            await expect.poll(async () => (await video(page)).paused).toBe(false);
            // One key gate: Space toggles exactly once (two gates would replay it twice).
            await page.locator('#below h1').click();
            await page.keyboard.press('Space');
            await page.waitForTimeout(600);
            expect((await video(page)).paused, `one key gate (${when})`).toBe(true);
            await page.keyboard.press('Space');
            await page.waitForTimeout(600);
            expect((await video(page)).paused).toBe(false);
        };
        await expectSingle('injected into the open tab');
        // Reload: the registered scripts run, the injected ones are gone.
        await page.reload();
        await expect.poll(() => page.evaluate(() => window.stand.video.currentTime)).toBeGreaterThan(0.2);
        await waitPanelReady(page);
        await expectSingle('after a reload');
    });

    test('beta on -> off -> on in an open tab: the bridge ends with the beta, then exactly one bridge (C1)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        expect(await snapshotsDuring(page, 500), 'polling while shown').toBeGreaterThan(5);

        // Off: the layer stops the bridge; no loop, timer or listener is left in the page.
        await disableBeta(stand);
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
        await page.waitForTimeout(300); // what was in flight
        expect(await snapshotsDuring(page, 2000), 'snapshots after the beta is off').toBe(0);
        expect(await probeBridge(page, 'subscribe'), 'a listener left after the beta is off').toBe(0);
        // M3: the stylesheet goes with the beta.
        const probeCss = () => panelCssProbe(page);
        // Recorded, not asserted: the sheet of the registration (this tab loaded with the beta on) is
        // not removable through scripting.removeCSS (measured: still 1300); an injected one is (M3 test).
        test.info().annotations.push({type: 'panel.css after off (z-index of a probe)', description: await probeCss()});

        // On again: injected into the open tab once more.
        // The panel was left visible: the injected layer shows it again by itself.
        await enableBeta(stand);
        await waitPanelReady(page);
        expect(await page.locator('#flib-yt-root').count()).toBe(1);
        expect(await page.locator('#flib-yt-portals').count()).toBe(1);
        expect(await probeCss()).toBe('1300');
        // One bridge: one stateChange(2) event per pause of YouTube's player.
        const t0 = await page.evaluate(() => window.performance.now());
        await page.evaluate(() => { window.stand.player.pauseVideo(); });
        await page.waitForTimeout(500);
        expect(await page.evaluate((t) => window.standBridgeLog.events.filter((e) => e.t > t && e.name === 'stateChange' && e.data === 2).length, t0), 'stateChange(2) events per pause').toBe(1);
        await page.evaluate(() => { window.stand.player.playVideo(); });
        await expect.poll(async () => (await video(page)).paused).toBe(false);
        // One execution per command: the panel's Space reaches YouTube's pauseVideo once.
        await page.locator('#below h1').click();
        const pauses0 = await page.evaluate(() => window.stand.log.pauseVideo);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await video(page)).paused).toBe(true);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.stand.log.pauseVideo) - pauses0, 'pauseVideo calls per command').toBe(1);
    });

    test('beta off stops a page-world bridge that has no live layer (N2)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        // The layer goes (as an orphan's would: after an extension reload, or a panel.js that never
        // started); it takes its bridge with it. Then a bridge.js runs in the page with no layer.
        await stand.ext.evaluate(async () => {
            const [tab] = await chrome.tabs.query({url: 'https://www.youtube.com/*'});
            if (typeof tab?.id !== 'number') { throw new Error('no stand tab'); }
            await chrome.tabs.sendMessage(tab.id, {action: 'flibYoutubeStop'});
        });
        await expect(page.locator('#flib-yt-root')).toHaveCount(0);
        expect(await probeBridge(page, 'requestSnapshot'), 'the layer took its bridge').toBe(0);
        await stand.ext.evaluate(async () => {
            const [tab] = await chrome.tabs.query({url: 'https://www.youtube.com/*'});
            if (typeof tab?.id !== 'number') { throw new Error('no stand tab'); }
            await chrome.scripting.executeScript({target: {tabId: tab.id}, world: 'MAIN', files: ['lib/flib-youtube/bridge.js']});
        });
        await page.bringToFront();
        expect(await probeBridge(page, 'subscribe'), 'the orphan bridge polls').toBeGreaterThan(5);
        // Beta off: no layer hears the Stop broadcast; the background stops the bridge itself.
        await disableBeta(stand);
        await page.waitForTimeout(500);
        expect(await snapshotsDuring(page, 2000), 'snapshots of the orphan after the beta is off').toBe(0);
        expect(await probeBridge(page, 'subscribe'), 'a listener left after the beta is off').toBe(0);
    });

    test('panel.css injected into an open tab goes with the beta and comes back once with it (M3)', async ({stand}) => {
        await disableBeta(stand);
        const page = await openStand(stand); // open before the beta: the sheet comes from insertCSS
        const probeCss = () => panelCssProbe(page);
        expect(await probeCss()).toBe('auto');
        await enableBeta(stand);
        await expect.poll(probeCss).toBe('1300');
        await disableBeta(stand);
        await expect.poll(probeCss, {message: 'panel.css removed with the beta'}).toBe('auto');
        await enableBeta(stand);
        await expect.poll(probeCss).toBe('1300');
        await showPanel(stand, page);
        await expectStageOnPlayer(page, 'after off and on');
    });

    test('forged bridge error events from the page: no /api/feedback/video POST (I2)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        await showPanel(stand, page);
        const posts = () => stand.net.filter((r) => r.url === 'https://flib.club/api/feedback/video' && r.method === 'POST').length;
        expect(posts()).toBe(0);
        // A page script posts bridge `error` events (with a snapshot of the shown video) in a loop.
        await page.evaluate((videoId) => {
            for (let i = 0; i < 30; i++) {
                const snapshot = {videoId, currentTime: 5, duration: 60, state: 1, rate: 1, rates: [1], muted: false, volume: 100, loadedFraction: 0.5, adShowing: false, t: window.performance.now()};
                window.postMessage({source: 'flib-yt-bridge', v: 1, from: 'bridge', kind: 'event', event: {name: 'error', data: 2 + (i % 3)}, snapshot}, location.origin);
            }
        }, VIDEO_A);
        await expect(page.locator('#flib-yt-root [data-testid="unplayable-overlay"]')).toBeVisible();
        await page.waitForTimeout(1500);
        expect(posts(), 'POSTs after 30 forged errors').toBe(0);
    });

    test('a slow flibYoutubeGetState does not hold up the action popup (M7)', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        const popup = await stand.context.newPage();
        // The background answers the popup's flibYoutubeGetState 4 s late (a service worker waking up).
        await popup.addInitScript(() => {
            const runtime = /** @type {{sendMessage: (...args: unknown[]) => unknown}} */ (/** @type {unknown} */ (chrome.runtime));
            const send = runtime.sendMessage.bind(runtime);
            runtime.sendMessage = (...args) => {
                const message = /** @type {{action?: unknown}} */ (args[0]);
                if (message && message.action === 'flibYoutubeGetState') {
                    setTimeout(() => { send(...args); }, 4000);
                    return void 0;
                }
                return send(...args);
            };
        });
        await popup.goto('about:blank');
        await page.bringToFront();
        const t0 = Date.now();
        await popup.goto(`chrome-extension://${stand.extensionId}/action-popup.html`);
        // The rest of the popup is ready long before the late answer.
        await expect.poll(() => popup.evaluate(() => document.body.dataset.loaded ?? null), {timeout: 2500}).toBe('true');
        expect(Date.now() - t0).toBeLessThan(3500);
        await expect(popup.locator('.action-flib-youtube')).toBeHidden();
        // Then «C» appears with the answer.
        await expect(popup.locator('.action-flib-youtube')).toBeVisible({timeout: 8000});
    });

    test('<html lang> and history.length stay as YouTube set them', async ({stand}) => {
        await enableBeta(stand);
        const page = await openStand(stand);
        const lang0 = await page.evaluate(() => document.documentElement.getAttribute('lang'));
        const history0 = await page.evaluate(() => history.length);
        await showPanel(stand, page);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => document.documentElement.getAttribute('lang'))).toBe(lang0);
        await setupLoop(page, 2, 0.5);
        await setRailMode(page, 'enru');
        await setRailMode(page, 'en');
        await page.locator('#flib-yt-root [data-cue]').nth(6).click();
        await clickInMenuSheet(page, 'rail-settings');
        await page.keyboard.press('Escape');
        await page.locator('#below h1').click();
        await page.keyboard.press('Space');
        await page.keyboard.press('Space');
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => document.documentElement.getAttribute('lang'))).toBe(lang0);
        expect(await page.evaluate(() => history.length)).toBe(history0);
        expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`/watch?v=${VIDEO_A}`);
    });
});
