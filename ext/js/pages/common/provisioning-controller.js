/*
 * Copyright (C) 2025  Yomitan Authors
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

import {getUiLanguage, translate} from '../../i18n/ui-language.js';
import {log} from '../../core/log.js';
import {FLIB_PROVISIONED_MARKER_KEY, FLIB_RETRY_AFTER_KEY, TRAPS_MARKER_KEY, TRAPS_RETRY_KEY, checkForDictionaryUpdate, provisionFlibDictionaries} from '../../data/flib-dictionary-provisioning.js';
import {TRAPS_PAIR} from '../../data/flib-traps.js';

/**
 * Page side of the Flib dictionary pair provisioning (welcome page and settings): binds
 * the orchestrator in data/flib-dictionary-provisioning.js to the extension APIs and to a
 * status block. Element ids are shared by welcome.html and settings.html:
 * #flib-dictionaries-provisioning (root), #flib-dictionaries-status,
 * #flib-dictionaries-progress (.dictionary-import-progress, so the import controller's
 * ImportProgressTracker also drives it during import), #flib-dictionaries-button.
 */

const LOCK_NAME = 'flib-dictionary-provisioning';
const LOCK_POLL_MS = 1000;

/**
 * @typedef {object} StatusView
 * @property {string} text
 * @property {'hidden'|'external'|number} progress `external` = the import flow's tracker draws it.
 * @property {boolean} retry Whether the action button should invite another attempt.
 * @property {boolean} running
 * @property {boolean} error
 */

/**
 * Maps a status to what the page shows. Its strings come from the message files.
 * @param {import('flib-dictionary-provisioning').ProvisioningStatus} status
 * @returns {StatusView}
 */
export function describeProvisioningStatus(status) {
    switch (status.state) {
        case 'checking':
            return {text: translate('provision.checking'), progress: 'hidden', retry: false, running: true, error: false};
        case 'downloading':
            return {
                text: translate('provision.downloading', {index: status.index, count: status.count}),
                progress: status.total > 0 ? Math.min(100, Math.floor(status.loaded / status.total * 100)) : 0,
                retry: false,
                running: true,
                error: false,
            };
        case 'importing':
            return {
                text: translate(status.replace ? 'provision.updating' : 'provision.importing', {index: status.index, count: status.count, title: status.title}),
                progress: 'external',
                retry: false,
                running: true,
                error: false,
            };
        case 'installed':
            return {text: translate('provision.installed'), progress: 'hidden', retry: false, running: false, error: false};
        case 'up-to-date':
            return {text: translate('provision.upToDate'), progress: 'hidden', retry: false, running: false, error: false};
        case 'busy':
            return {text: translate('provision.otherTab'), progress: 'hidden', retry: true, running: false, error: false};
        case 'unavailable':
            return {text: translate('provision.unavailable'), progress: 'hidden', retry: true, running: false, error: false};
        case 'failed':
            return {text: translate('provision.failed', {message: status.message}), progress: 'hidden', retry: true, running: false, error: true};
    }
}

/**
 * What Settings says after asking the server for its version. `null` = the server did not answer.
 * @param {import('flib-dictionary-provisioning').DictionaryUpdate|null} update
 * @returns {{text: string, whatsNew: string, dot: boolean, updateButton: boolean}}
 */
export function describeDictionaryNotice(update) {
    const quiet = {whatsNew: '', dot: false, updateButton: false};
    if (update === null) { return {...quiet, text: translate('provision.checkFailed')}; }
    const language = getUiLanguage();
    const size = Math.max(1, Math.ceil(update.size / 1_000_000));
    switch (update.state) {
        case 'current':
            return {...quiet, text: translate('provision.latest')};
        case 'not-installed':
            return {...quiet, text: translate('provision.notYetInstalled', {size})};
        case 'incomplete':
            return {...quiet, text: translate('provision.unfinished')};
        case 'update': {
            const date = new Intl.DateTimeFormat(language === 'ru' ? 'ru-RU' : 'en-US', {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(update.publishedAt));
            const news = update.whatsNew?.[language] ?? update.whatsNew?.ru ?? update.whatsNew?.en;
            return {
                text: translate('provision.updateAvailable', {date, size}),
                whatsNew: typeof news === 'string' ? translate('provision.whatsNew', {text: news}) : '',
                dot: true,
                updateButton: true,
            };
        }
    }
}

/**
 * @param {ArrayBuffer} data
 * @returns {Promise<string>}
 */
async function sha256Hex(data) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * @template T
 * @param {() => Promise<T>} callback
 * @returns {Promise<T|null>}
 */
async function withExclusiveLock(callback) {
    if (typeof navigator === 'undefined' || typeof navigator.locks === 'undefined') { throw new Error(translate('provision.unavailable')); }
    return /** @type {T|null} */ (await navigator.locks.request(LOCK_NAME, {ifAvailable: true}, async (lock) => (lock === null ? null : await callback())));
}

/**
 * @param {import('../settings/settings-controller.js').SettingsController} settingsController
 * @param {import('../settings/dictionary-import-controller.js').DictionaryImportController} dictionaryImportController
 * @param {(status: import('flib-dictionary-provisioning').ProvisioningStatus) => void} onStatus
 * @param {import('flib-dictionary-provisioning').DictionarySource} [source]
 * @returns {import('flib-dictionary-provisioning').ProvisioningDependencies}
 */
export function createProvisioningDependencies(settingsController, dictionaryImportController, onStatus, source = 'base') {
    const markerKey = source === 'base' ? FLIB_PROVISIONED_MARKER_KEY : TRAPS_MARKER_KEY;
    const retryKey = source === 'base' ? FLIB_RETRY_AFTER_KEY : TRAPS_RETRY_KEY;
    const {api} = settingsController.application;
    return {
        fetch: (url, init) => fetch(url, init),
        getDictionaryInfo: () => api.getDictionaryInfo(),
        getMarker: async () => {
            const value = /** @type {unknown} */ ((await chrome.storage.local.get([markerKey]))[markerKey]);
            return value === true || value === 'in-progress' ? value : null;
        },
        setMarker: async (value) => { await chrome.storage.local.set({[markerKey]: value}); },
        setRetryAfter: async (value) => {
            await (value === null ? chrome.storage.local.remove(retryKey) : chrome.storage.local.set({[retryKey]: value}));
        },
        now: () => Date.now(),
        sha256Hex,
        recoverSettings: (title) => dictionaryImportController.recoverProvisionedSettings(title),
        importFile: (file, title, replace) => new Promise((resolve) => {
            settingsController.trigger('importDictionaryFromFile', {file, title, replace, onImportDone: resolve});
        }),
        withExclusiveLock,
        onStatus,
    };
}

class ProvisioningStatusBlock {
    /**
     * @param {HTMLElement} root
     * @param {boolean} retryOnlyAfterFailure Welcome: the button appears only to retry. Settings: always shown.
     */
    constructor(root, retryOnlyAfterFailure) {
        const prefix = root.id === 'flib-traps-provisioning' ? '#flib-traps' : '#flib-dictionaries';
        /** @type {HTMLElement} */
        this._root = root;
        /** @type {?HTMLElement} */
        this._status = root.querySelector(`${prefix}-status`);
        /** @type {?HTMLElement} */
        this._progress = root.querySelector(`${prefix}-progress`);
        /** @type {?HTMLButtonElement} */
        this._button = root.querySelector(`${prefix}-button`);
        /** @type {boolean} */
        this._retryOnlyAfterFailure = retryOnlyAfterFailure;
    }

    /** @type {?HTMLButtonElement} */
    get button() { return this._button; }

    /**
     * @param {import('flib-dictionary-provisioning').ProvisioningStatus} status
     */
    render(status) {
        const view = describeProvisioningStatus(status);
        this._root.hidden = false;
        if (this._status !== null) {
            this._status.textContent = view.text;
            this._status.classList.toggle('danger-text', view.error);
        }
        if (this._progress !== null) {
            this._progress.hidden = view.progress === 'hidden';
            if (typeof view.progress === 'number') {
                for (const bar of this._progress.querySelectorAll('.progress-bar')) { /** @type {HTMLElement} */ (bar).style.width = `${view.progress}%`; }
                for (const label of this._progress.querySelectorAll('.progress-status')) { label.textContent = `${view.progress}%`; }
            }
        }
        if (this._button !== null) {
            this._button.disabled = view.running;
            if (this._retryOnlyAfterFailure) { this._button.hidden = !view.retry; }
        }
    }

    /** @param {boolean} running */
    setRunning(running) {
        if (this._button !== null) { this._button.disabled = running; }
    }
}

/**
 * @param {import('../settings/settings-controller.js').SettingsController} settingsController
 * @param {import('../settings/dictionary-import-controller.js').DictionaryImportController} dictionaryImportController
 * @param {ProvisioningStatusBlock} block
 * @param {import('flib-dictionary-provisioning').ProvisioningMode} mode
 * @param {import('flib-dictionary-provisioning').DictionarySource} source
 * @returns {Promise<import('flib-dictionary-provisioning').ProvisioningOutcome>}
 */
async function run(settingsController, dictionaryImportController, block, mode, source) {
    block.setRunning(true);
    const prevention = settingsController.preventPageExit();
    try {
        return await provisionFlibDictionaries(createProvisioningDependencies(settingsController, dictionaryImportController, (status) => block.render(status), source), mode, source);
    } finally {
        prevention.end();
        block.setRunning(false);
    }
}

/**
 * Welcome page: installs the pair on first run (no-op once the marker is set) and offers
 * «Повторить» on failure. Never throws; the caller does not await it.
 * @param {import('../settings/settings-controller.js').SettingsController} settingsController
 * @param {import('../settings/dictionary-import-controller.js').DictionaryImportController} dictionaryImportController
 * @returns {Promise<void>}
 */
export async function runDictionaryProvisioning(settingsController, dictionaryImportController) {
    try {
        const root = document.querySelector('#flib-dictionaries-provisioning');
        if (!(root instanceof HTMLElement)) { return; }
        const block = new ProvisioningStatusBlock(root, true);
        const trapsRoot = document.querySelector('#flib-traps-provisioning');
        const traps = trapsRoot instanceof HTMLElement ? new ProvisioningStatusBlock(trapsRoot, true) : null;
        /** @param {boolean} retry */
        const install = async (retry) => {
            const outcome = await run(settingsController, dictionaryImportController, block, 'first-run', 'base');
            if (retry && outcome === 'already-done') { block.render({state: 'installed'}); }
            if (traps === null || !['already-done', 'installed', 'up-to-date'].includes(outcome)) { return; }
            // The active profile can change in another tab during the base download.
            if (!(await settingsController.application.api.optionsGet({current: true})).flibTranslation.trapsEnabled) { return; }
            if (await run(settingsController, dictionaryImportController, traps, 'first-run', 'traps') === 'already-done' && retry) {
                traps.render({state: 'installed'});
            }
        };
        block.button?.addEventListener('click', () => { void install(true).catch((e) => log.error(e)); });
        traps?.button?.addEventListener('click', () => {
            void run(settingsController, dictionaryImportController, traps, 'repair', 'traps').catch((e) => log.error(e));
        });
        await install(false);
    } catch (e) {
        log.error(e);
    }
}

/**
 * Resolves when no tab holds the installation lock. Only looks: a request of our own, even a shared one, could take
 * the turn of an installation that starts right after another (the pair, then the pitfalls).
 * @returns {Promise<void>}
 */
async function waitForOtherInstallations() {
    if (typeof navigator === 'undefined' || typeof navigator.locks === 'undefined') { return; }
    while ((await navigator.locks.query()).held?.some(({name}) => name === LOCK_NAME)) {
        await new Promise((resolve) => { setTimeout(resolve, LOCK_POLL_MS); });
    }
}

/** The line about a new version, its «what is new», the button label and the dot in the menu, for one source. */
class DictionaryUpdateNotice {
    /**
     * @param {HTMLElement} root
     * @param {import('flib-dictionary-provisioning').ProvisioningDependencies} deps
     * @param {import('flib-dictionary-provisioning').DictionarySource} source
     * @param {(dot: boolean) => void} onDot
     */
    constructor(root, deps, source, onDot) {
        const prefix = source === 'traps' ? '#flib-traps' : '#flib-dictionaries';
        /** @type {import('flib-dictionary-provisioning').ProvisioningDependencies} */
        this._deps = deps;
        /** @type {import('flib-dictionary-provisioning').DictionarySource} */
        this._source = source;
        /** @type {(dot: boolean) => void} */
        this._onDot = onDot;
        /** @type {?HTMLElement} */
        this._status = root.querySelector(`${prefix}-status`);
        /** @type {?HTMLElement} */
        this._news = root.querySelector(`${prefix}-news`);
        /** @type {?HTMLButtonElement} */
        this._button = root.querySelector(`${prefix}-button`);
        /** @type {string} */
        this._buttonKey = this._button?.dataset.i18n ?? '';
        /** @type {import('flib-dictionary-provisioning').DictionaryUpdate|null} */
        this._update = null;
        /** @type {boolean} */
        this._answered = false;
        /** @type {boolean} */
        this._running = false;
        /**
         * How the last run here ended; the status line keeps its message.
         * @type {import('flib-dictionary-provisioning').ProvisioningOutcome|null}
         */
        this._outcome = null;
        /**
         * Only the latest check may be shown; a run cancels all earlier ones.
         * @type {number}
         */
        this._generation = 0;
        /** @type {boolean} */
        this._waiting = false;
    }

    /**
     * Asks the server and compares. Called when Settings opens and whenever the dictionaries change, here or in
     * another tab: an old answer could be older than what has just been installed. Waits for an installation in
     * any tab to end, so a half-replaced pair is never judged. Never throws.
     */
    async check() {
        if (this._running || this._waiting) { return; }
        try {
            this._waiting = true;
            try {
                await waitForOtherInstallations();
            } finally {
                this._waiting = false;
            }
            // A run has begun here meanwhile; finish() will check.
            if (/** @type {boolean} */ (this._running)) { return; }
            const generation = ++this._generation;
            // Pitfalls are optional: nobody is told about a version of something they do not have.
            if (this._source === 'traps') {
                const installed = await this._deps.getDictionaryInfo();
                /** @type {string[]} */
                const titles = Object.values(TRAPS_PAIR);
                if (!installed.some(({title}) => titles.includes(title))) {
                    if (generation === this._generation && this._answered) { this._show(null, false); }
                    return;
                }
            }
            const {update} = await checkForDictionaryUpdate(this._deps, this._source);
            if (generation !== this._generation) { return; }
            // Without an answer the last known one stays, unless it was settled by a successful run.
            this._show(update === null && this._answered ? this._update : update, true);
        } catch (e) {
            log.warn(e);
        }
    }

    /** The button was pressed: the status line belongs to the run from now on. */
    start() {
        this._running = true;
        this._outcome = null;
        ++this._generation;
    }

    /** @param {import('flib-dictionary-provisioning').ProvisioningOutcome} outcome */
    finish(outcome) {
        this._running = false;
        this._outcome = outcome;
        if (this._update !== null && (outcome === 'installed' || outcome === 'up-to-date')) {
            this._update = {...this._update, state: 'current', size: 0};
            this.render();
        }
        void this.check();
    }

    /**
     * @param {import('flib-dictionary-provisioning').DictionaryUpdate|null} update
     * @param {boolean} answered `false` = there is nothing to say about this source.
     */
    _show(update, answered) {
        this._update = update;
        this._answered = answered;
        const failed = this._outcome !== null && this._outcome !== 'installed' && this._outcome !== 'up-to-date';
        if (failed && update?.state === 'current') { this._outcome = null; } // the other tab has managed
        if (answered) {
            this.render();
            return;
        }
        if (this._outcome === null && this._status !== null) { this._status.textContent = ''; }
        this._apply({text: '', whatsNew: '', dot: false, updateButton: false});
    }

    /** Shows what is known; nothing before the server has answered. */
    render() {
        if (!this._answered) { return; }
        const notice = describeDictionaryNotice(this._update);
        if (!this._running && this._outcome === null && this._status !== null) {
            this._status.textContent = notice.text;
            this._status.classList.remove('danger-text');
        }
        this._apply(notice);
    }

    /** @param {{text: string, whatsNew: string, dot: boolean, updateButton: boolean}} notice */
    _apply(notice) {
        if (this._news !== null) {
            this._news.textContent = notice.whatsNew;
            this._news.hidden = notice.whatsNew === '';
        }
        if (this._button !== null) {
            const key = notice.updateButton ? 'settings.dictionariesUpdateButton' : this._buttonKey;
            this._button.dataset.i18n = key;
            this._button.textContent = translate(key);
        }
        this._onDot(notice.dot);
    }
}

/**
 * Each source has its own repair action and retains the user's per-profile settings.
 * Settings asks the server which version it has when it opens and after the dictionaries change; a download starts
 * only by the button.
 * @param {import('../settings/settings-controller.js').SettingsController} settingsController
 * @param {import('../settings/dictionary-import-controller.js').DictionaryImportController} dictionaryImportController
 */
export function setupDictionaryProvisioningButton(settingsController, dictionaryImportController) {
    const dot = document.querySelector('#flib-dictionaries-update-dot');
    /** @type {Set<import('flib-dictionary-provisioning').DictionarySource>} */
    const outdated = new Set();
    for (const [id, source] of /** @type {const} */ ([['flib-dictionaries', 'base'], ['flib-traps', 'traps']])) {
        const root = document.querySelector(`#${id}-provisioning`);
        if (!(root instanceof HTMLElement)) { continue; }
        const block = new ProvisioningStatusBlock(root, false);
        const notice = new DictionaryUpdateNotice(root, createProvisioningDependencies(settingsController, dictionaryImportController, () => {}, source), source, (value) => {
            outdated[value ? 'add' : 'delete'](source);
            if (dot instanceof HTMLElement) { dot.hidden = outdated.size === 0; }
        });
        block.button?.addEventListener('click', () => {
            notice.start();
            void run(settingsController, dictionaryImportController, block, 'repair', source).then(
                (outcome) => { notice.finish(outcome); },
                (e) => {
                    log.error(e);
                    notice.finish('failed');
                },
            );
        });
        settingsController.application.on('databaseUpdated', () => { void notice.check(); });
        settingsController.on('uiLanguageChanged', () => { notice.render(); });
        void notice.check();
    }
}
