/*
 * Copyright (C) 2023-2025  Yomitan Authors
 * Copyright (C) 2016-2022  Yomichan Authors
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

import {USER_TAGS_OPTIONS_SOURCE} from '../data/flib-option-sources.js';
import {createApiMap, invokeApiMapHandler} from '../core/api-map.js';
import {EventListenerCollection} from '../core/event-listener-collection.js';
import {log} from '../core/log.js';
import {promiseAnimationFrame} from '../core/promise-animation-frame.js';
import {safePerformance} from '../core/safe-performance.js';
import {getPageSenseCodes} from '../data/flib-sense-code.js';
import {setProfile} from '../data/profiles-util.js';
import {addFullscreenChangeEventListener, getActiveModifiers, getFullscreenElement} from '../dom/document-util.js';
import {TextSourceElement} from '../dom/text-source-element.js';
import {TextSourceGenerator} from '../dom/text-source-generator.js';
import {TextSourceRange} from '../dom/text-source-range.js';
import {getTextAround} from '../dom/text-around.js';
import {TextScanner} from '../language/text-scanner.js';
import {popupFullscreenGuard} from './popup-fullscreen-guard.js';
import {computeAppliedSize, PopupSizeRegistry, reconcileBaseSize} from './popup-size-registry.js';

/**
 * @param {EventTarget|undefined} target
 * @returns {boolean}
 */
function isTextField(target) {
    return target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
}

/**
 * Ставит размер и отдаёт тот, который встал: пока видео нашего popup во весь
 * экран и пока после него ждём прежнего окна, popup режет его по окну страницы,
 * и арбитр, записавший просимый размер, принял бы урезанный за чужую правку —
 * за новую базу.
 * @param {import('popup').PopupAny} popup
 * @param {{width: number, height: number}} size
 * @returns {Promise<{width: number, height: number}>}
 */
async function setPopupFrameSize(popup, size) {
    if (await popup.setFrameSize(size.width, size.height) !== false) { return size; }
    const {width, height, valid} = await popup.getFrameSize();
    return valid ? {width, height} : size;
}

/**
 * This is the main class responsible for scanning and handling webpage content.
 */
export class Frontend {
    /**
     * Creates a new instance.
     * @param {import('frontend').ConstructorDetails} details Details about how to set up the instance.
     */
    constructor({
        application,
        pageType,
        popupFactory,
        depth,
        parentPopupId,
        parentFrameId,
        useProxyPopup,
        canUseWindowPopup = true,
        allowRootFramePopupProxy,
        childrenSupported = true,
        hotkeyHandler,
    }) {
        /** @type {import('../application.js').Application} */
        this._application = application;
        /** @type {import('frontend').PageType} */
        this._pageType = pageType;
        /** @type {import('./popup-factory.js').PopupFactory} */
        this._popupFactory = popupFactory;
        /** @type {number} */
        this._depth = depth;
        /** @type {?string} */
        this._parentPopupId = parentPopupId;
        /** @type {?number} */
        this._parentFrameId = parentFrameId;
        /** @type {boolean} */
        this._useProxyPopup = useProxyPopup;
        /** @type {boolean} */
        this._canUseWindowPopup = canUseWindowPopup;
        /** @type {boolean} */
        this._allowRootFramePopupProxy = allowRootFramePopupProxy;
        /** @type {boolean} */
        this._childrenSupported = childrenSupported;
        /** @type {?() => string[]} Parent card words for a nested popup's header (stage 6c). */
        this._crumbsProvider = null;
        /** @type {import('../input/hotkey-handler.js').HotkeyHandler} */
        this._hotkeyHandler = hotkeyHandler;
        /** @type {?import('popup').PopupAny} */
        this._popup = null;
        /**
         * Original popup size — what the popup would be with no owner
         * requirement in effect. Restored (and cleared) once the last owner
         * in `_popupSizeRegistry` releases its requirement. Null when no
         * expansion is currently in effect.
         *
         * ⚠️ НЕ «снимок с первого запроса»: пересчитывается по осям на каждом
         * применении (`reconcileBaseSize`), потому что размер фрейма меняет не
         * только арбитр — см. комментарий у `reconcileBaseSize`.
         * @type {?{width: number, height: number}}
         */
        this._popupOriginalSize = null;
        /**
         * Размер, который арбитр выставил в последний раз. Единственное его
         * назначение — отличить «фрейм такой, каким мы его оставили» от
         * «фрейм переставил кто-то другой» (новая выдача, ручное
         * перетаскивание). Сбрасывается вместе с базой.
         * @type {?{width: number, height: number}}
         */
        this._popupAppliedSize = null;
        /** @type {PopupSizeRegistry} */
        this._popupSizeRegistry = new PopupSizeRegistry();
        /** @type {boolean} */
        this._disabledOverride = false;
        /** @type {?import('settings').ProfileOptions} */
        this._options = null;
        /** @type {number} */
        this._pageZoomFactor = 1;
        /** @type {number} */
        this._contentScale = 1;
        /** @type {Promise<void>} */
        this._lastShowPromise = Promise.resolve();
        /** @type {TextSourceGenerator} */
        this._textSourceGenerator = new TextSourceGenerator();
        /** @type {TextScanner} */
        this._textScanner = new TextScanner({
            api: application.api,
            node: window,
            ignoreElements: this._ignoreElements.bind(this),
            ignorePoint: this._ignorePoint.bind(this),
            getSearchContext: this._getSearchContext.bind(this),
            searchTerms: true,
            searchKanji: true,
            textSourceGenerator: this._textSourceGenerator,
        });
        /** @type {boolean} */
        this._textScannerHasBeenEnabled = false;
        /** @type {Map<'default'|'window'|'iframe'|'proxy', Promise<?import('popup').PopupAny>>} */
        this._popupCache = new Map();
        /** @type {EventListenerCollection} */
        this._popupEventListeners = new EventListenerCollection();
        /** @type {?import('core').TokenObject} */
        this._updatePopupToken = null;
        /** @type {boolean} Наш popup — текущий (или только что) полноэкранный элемент документа. */
        this._ownPopupFullscreen = false;
        /** @type {boolean} Обычный _updatePopup ещё не довёл setOptionsContext до конца. */
        this._optionsContextPending = false;
        /** @type {?import('core').Timeout} */
        this._clearSelectionTimer = null;
        /** @type {boolean} */
        this._isPointerOverPopup = false;
        /** @type {?import('settings').OptionsContext} */
        this._optionsContextOverride = null;
        /** @type {?(() => void)} Ends the popup drag in progress; null: none. */
        this._endPopupDrag = null;

        /* eslint-disable @stylistic/no-multi-spaces */
        /** @type {import('application').ApiMap} */
        this._runtimeApiMap = createApiMap([
            ['frontendRequestReadyBroadcast',   this._onMessageRequestFrontendReadyBroadcast.bind(this)],
            ['frontendSetAllVisibleOverride',   this._onApiSetAllVisibleOverride.bind(this)],
            ['frontendClearAllVisibleOverride', this._onApiClearAllVisibleOverride.bind(this)],
            ['frontendScanSelectedText',        this._onApiScanSelectedText.bind(this)],
        ]);

        this._hotkeyHandler.registerActions([
            ['scanSelectedText', this._onActionScanSelectedText.bind(this)],
            ['scanTextAtSelection', this._onActionScanTextAtSelection.bind(this)],
            ['scanTextAtCaret',  this._onActionScanTextAtCaret.bind(this)],
            ['addPhraseToAnki',  this._onActionAddPhraseToAnki.bind(this)],
            ['profilePrevious',   async () => { await setProfile(-1, this._application); }],
            ['profileNext',       async () => { await setProfile(1, this._application); }],
        ]);
        /* eslint-enable @stylistic/no-multi-spaces */
    }

    /**
     * Get whether or not the text selection can be cleared.
     * @type {boolean}
     */
    get canClearSelection() {
        return this._textScanner.canClearSelection;
    }

    /**
     * Set whether or not the text selection can be cleared.
     * @param {boolean} value The new value to assign.
     */
    set canClearSelection(value) {
        this._textScanner.canClearSelection = value;
    }

    /**
     * Gets the popup instance.
     * @type {?import('popup').PopupAny}
     */
    get popup() {
        return this._popup;
    }

    /**
     * Popups opened by this frontend get these words as `HistoryState.crumbs`
     * (set by a Display for its nested frontend; see display-crumbs.js).
     * @param {?() => string[]} provider
     */
    setCrumbsProvider(provider) {
        this._crumbsProvider = provider;
    }

    /**
     * Prepares the instance for use.
     */
    async prepare() {
        await this.updateOptions();
        try {
            const {zoomFactor} = await this._application.api.getZoom();
            this._pageZoomFactor = zoomFactor;
        } catch (e) {
            // Ignore exceptions which may occur due to being on an unsupported page (e.g. about:blank)
        }

        this._textScanner.prepare();

        window.addEventListener('resize', this._onResize.bind(this), false);
        addFullscreenChangeEventListener(this._onFullscreenChanged.bind(this));

        const {visualViewport} = window;
        if (typeof visualViewport !== 'undefined' && visualViewport !== null) {
            visualViewport.addEventListener('scroll', this._onVisualViewportScroll.bind(this));
            visualViewport.addEventListener('resize', this._onVisualViewportResize.bind(this));
        }

        if (this._pageType === 'web') {
            // Capture on window: before the page's own handlers.
            window.addEventListener('keydown', this._onPageKeyDown.bind(this), true);
        }

        this._application.on('optionsUpdated', this.updateOptions.bind(this));
        this._application.on('zoomChanged', this._onZoomChanged.bind(this));
        this._application.on('closePopups', this._onClosePopups.bind(this));
        chrome.runtime.onMessage.addListener(this._onRuntimeMessage.bind(this));

        this._textScanner.on('clear', this._onTextScannerClear.bind(this));
        this._textScanner.on('searchSuccess', this._onSearchSuccess.bind(this));
        this._textScanner.on('searchEmpty', this._onSearchEmpty.bind(this));
        this._textScanner.on('searchError', this._onSearchError.bind(this));

        /* eslint-disable @stylistic/no-multi-spaces */
        this._application.crossFrame.registerHandlers([
            ['frontendClosePopup',       this._onApiClosePopup.bind(this)],
            ['frontendCopySelection',    this._onApiCopySelection.bind(this)],
            ['frontendGetPopupSelectionText', this._onApiGetPopupSelectionText.bind(this)],
            ['frontendGetPopupInfo',     this._onApiGetPopupInfo.bind(this)],
            ['frontendGetPageInfo',      this._onApiGetPageInfo.bind(this)],
            ['frontendRequestPopupSize', this._onApiRequestPopupSize.bind(this)],
            ['frontendReleasePopupSize', this._onApiReleasePopupSize.bind(this)],
            ['frontendScrollPopupIntoView', this._onApiScrollPopupIntoView.bind(this)],
            ['frontendFitPopupForViewport', this._onApiFitPopupForViewport.bind(this)],
            ['frontendBeginPopupDrag', this._onApiBeginPopupDrag.bind(this)],
            ['frontendSetPopupSize',    this._onApiSetPopupSize.bind(this)],
            ['frontendCanDragPopup',    this._onApiCanDragPopup.bind(this)],
        ]);
        /* eslint-enable @stylistic/no-multi-spaces */

        this._prepareSiteSpecific();
        this._updateContentScale();
        this._signalFrontendReady(null);
    }

    /**
     * Set whether or not the instance is disabled.
     * @param {boolean} disabled Whether or not the instance is disabled.
     */
    setDisabledOverride(disabled) {
        this._disabledOverride = disabled;
        this._updateTextScannerEnabled();
    }

    /**
     * Set or clear an override options context object.
     * @param {?import('settings').OptionsContext} optionsContext An options context object to use as the override, or `null` to clear the override.
     */
    setOptionsContextOverride(optionsContext) {
        this._optionsContextOverride = optionsContext;
    }

    /**
     * Performs a new search on a specific source.
     * @param {import('text-source').TextSource} textSource The text source to search.
     */
    async setTextSource(textSource) {
        this._textScanner.setCurrentTextSource(null);
        await this._textScanner.search(textSource, null, false, true);
    }

    /**
     * Updates the internal options representation.
     * @param {{source?: string}} [details] Источник записи (событие optionsUpdated приложения).
     */
    async updateOptions(details) {
        try {
            // Новый тег Anki выдачу не меняет — без перепоиска (flib-option-sources.js).
            await this._updateOptionsInternal(details?.source !== USER_TAGS_OPTIONS_SOURCE);
        } catch (e) {
            if (!this._application.webExtension.unloaded) {
                throw e;
            }
        }
    }

    /**
     * Waits for the previous `showContent` call to be completed.
     * @returns {Promise<void>} A promise which is resolved when the previous `showContent` call has completed.
     */
    showContentCompleted() {
        return this._lastShowPromise;
    }

    // Message handlers

    /** @type {import('application').ApiHandler<'frontendRequestReadyBroadcast'>} */
    _onMessageRequestFrontendReadyBroadcast({frameId}) {
        this._signalFrontendReady(frameId);
    }

    // Action handlers

    /**
     * @returns {void}
     */
    _onActionScanSelectedText() {
        void this._scanSelectedText(false, true);
    }

    /**
     * @returns {void}
     */
    _onApiScanSelectedText() {
        void this._scanSelectedText(false, true, true);
    }

    /**
     * @returns {void}
     */
    _onActionScanTextAtSelection() {
        void this._scanSelectedText(false, false);
    }

    /**
     * @returns {void}
     */
    _onActionScanTextAtCaret() {
        void this._scanSelectedText(true, false);
    }

    /**
     * @returns {void}
     */
    _onActionAddPhraseToAnki() {
        void this._showPhrasePopup();
    }

    // API message handlers

    /** @type {import('cross-frame-api').ApiHandler<'frontendClosePopup'>} */
    _onApiClosePopup() {
        this._clearSelection(false);
    }

    /** @type {import('cross-frame-api').ApiHandler<'frontendCopySelection'>} */
    _onApiCopySelection() {
        // This will not work on Firefox if a popup has focus, which is usually the case when this function is called.
        document.execCommand('copy');
    }

    /** @type {import('cross-frame-api').ApiHandler<'frontendGetPopupSelectionText'>} */
    _onApiGetPopupSelectionText() {
        const selection = document.getSelection();
        return selection !== null ? selection.toString() : '';
    }

    /** @type {import('cross-frame-api').ApiHandler<'frontendGetPopupInfo'>} */
    _onApiGetPopupInfo() {
        return {
            popupId: (this._popup !== null ? this._popup.id : null),
        };
    }

    /** @type {import('cross-frame-api').ApiHandler<'frontendGetPageInfo'>} */
    _onApiGetPageInfo() {
        return {
            url: window.location.href,
            documentTitle: document.title,
        };
    }

    /**
     * Регистрирует требование владельца, приводит попап к максимуму требований
     * и ОТДАЁТ достигнутый размер: дисплей живёт в iframe и ширины страницы не
     * знает, поэтому решение columns/stack он принимает по этому ответу.
     * @type {import('cross-frame-api').ApiHandler<'frontendRequestPopupSize'>}
     */
    async _onApiRequestPopupSize({owner, minWidth, minHeight}) {
        this._popupSizeRegistry.request(owner, minWidth, minHeight);
        return await this._applyPopupSizeTarget();
    }

    /**
     * @type {import('cross-frame-api').ApiHandler<'frontendReleasePopupSize'>}
     */
    async _onApiReleasePopupSize({owner}) {
        this._popupSizeRegistry.release(owner);
        await this._applyPopupSizeTarget();
    }

    /**
     * Единственное место, где размер попапа меняется по требованию владельцев
     * (включая `'viewport-fit'` из `_onApiFitPopupForViewport`) — теперь это
     * действительно так: раньше fit-for-viewport менял фрейм напрямую, в
     * обход реестра, и последующий request/release другого владельца
     * отматывал этот рост назад.
     * @returns {Promise<{width: number, height: number, valid: boolean}>}
     */
    async _applyPopupSizeTarget() {
        if (this._popup === null) { return {width: 0, height: 0, valid: false}; }
        const size = await this._popup.getFrameSize();
        // ⚠️ Режим popup-window (отдельное окно) размера не отдаёт и не меняет
        // (popup-window.js:252, :262). Отвечаем valid:false — дисплей нарисует
        // стопкой. Молчаливого "сделал" здесь быть не должно.
        if (!size.valid) { return {width: 0, height: 0, valid: false}; }
        const current = {width: size.width, height: size.height};
        // ⚠️ База освежается ДО решения, и на пути релиза тоже: если после
        // нашего последнего применения размер сменили извне (новая выдача,
        // ручное перетаскивание), восстанавливать надо ЕГО, а не то, что было
        // базой до этого.
        const base = reconcileBaseSize({
            base: this._popupOriginalSize,
            current,
            applied: this._popupAppliedSize,
        });
        const target = this._popupSizeRegistry.target();
        if (target === null) {
            this._popupOriginalSize = null;
            this._popupAppliedSize = null;
            if (base.width === current.width && base.height === current.height) {
                return {width: current.width, height: current.height, valid: true};
            }
            try {
                await this._popup.setFrameSize(base.width, base.height);
            } catch (e) {
                return {width: current.width, height: current.height, valid: true};
            }
            return {width: base.width, height: base.height, valid: true};
        }
        this._popupOriginalSize = base;
        // Видео нашего popup во весь экран или ожидание прежнего окна после него —
        // потолок считается по окну до видео.
        const {innerWidth, innerHeight} = popupFullscreenGuard.getViewport();
        let applied = computeAppliedSize({
            base,
            target,
            caps: {
                width: Math.floor(innerWidth * 0.96),
                height: Math.floor(innerHeight * 0.96),
            },
        });
        if (applied.width !== current.width || applied.height !== current.height) {
            applied = await setPopupFrameSize(this._popup, applied);
        }
        this._popupAppliedSize = {width: applied.width, height: applied.height};
        return {width: applied.width, height: applied.height, valid: true};
    }

    /**
     * Scroll the popup iframe into the browser viewport. Called by the
     * video-examples modal on open: the modal is `position:fixed; inset:0`
     * inside the iframe, so if the iframe extends below the viewport the
     * centered modal lands off-screen. Scrolling the iframe into view at
     * `block:'center'` puts the modal back in the user's sightline.
     * No-op on top-level popup-window mode (no embedded iframe).
     * @type {import('cross-frame-api').ApiHandler<'frontendScrollPopupIntoView'>}
     */
    async _onApiScrollPopupIntoView() {
        if (this._popup === null) { return; }
        const container = this._popup.container;
        if (!(container instanceof Element)) { return; }
        try {
            container.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'smooth'});
        } catch (e) {
            // Older browsers without scrollIntoView options object — fall back
            // to the boolean form which always scrolls to top edge.
            container.scrollIntoView(true);
        }
    }

    /**
     * Move the popup iframe so it sits fully inside the browser viewport,
     * without scrolling the host page. Used by the video-examples modal: the
     * modal is `position:fixed; inset:0` inside the iframe, so when the
     * iframe extends below the viewport the centered modal goes off-screen.
     *
     * Strategy:
     *   1. Register a `'viewport-fit'` height requirement in
     *      `_popupSizeRegistry` (capped to 96vh) and go through
     *      `_applyPopupSizeTarget`, same as every other owner — this is what
     *      keeps the modal's growth alive when another owner (e.g. a second
     *      video-examples panel) later recomputes the target from the
     *      captured base: without it, that recompute would ignore the fit
     *      requirement entirely and could shrink the popup out from under an
     *      open modal.
     *   2. If the iframe bottom would land past the viewport bottom, shift
     *      its `top` upward by the excess (clamped at a small top margin).
     *
     * Page scroll is left untouched — only the popup moves. Restored to its
     * original position automatically on the next popup re-render (Yomitan
     * recomputes position from the source word rect each time).
     * @type {import('cross-frame-api').ApiHandler<'frontendFitPopupForViewport'>}
     */
    async _onApiFitPopupForViewport({minHeight}) {
        if (this._popup === null) { return; }
        const container = this._popup.container;
        if (!(container instanceof HTMLElement)) { return; }
        const size = await this._popup.getFrameSize();
        if (!size.valid) { return; }
        const viewportH = popupFullscreenGuard.getViewport().innerHeight;
        const margin = 8;
        const cap = Math.floor(viewportH * 0.96);
        const targetHeight = Math.min(Math.max(size.height, minHeight), cap);
        this._popupSizeRegistry.request('viewport-fit', 0, targetHeight);
        const applied = await this._applyPopupSizeTarget();
        const achievedHeight = applied.valid ? applied.height : size.height;
        // Re-read bounding rect AFTER the resize landed.
        // In fullscreen the rect is the screen; the popup's own top is in the style.
        const styleTop = popupFullscreenGuard.isFullscreen(container) ? Number.parseFloat(container.style.top) : Number.NaN;
        const top = Number.isFinite(styleTop) ? styleTop : container.getBoundingClientRect().top;
        const bottom = top + achievedHeight;
        const excess = bottom - (viewportH - margin);
        if (excess > 0) {
            const newTop = Math.max(margin, top - excess);
            container.style.top = `${newTop}px`;
        }
    }

    /**
     * `_onApiBeginPopupDrag` moves only an iframe this frontend owns: a proxy
     * popup (nested card, iframe page with popups in the root frame) and a popup
     * window have no container here, so the card must not show «grab».
     * @type {import('cross-frame-api').ApiHandler<'frontendCanDragPopup'>}
     */
    _onApiCanDragPopup() {
        return this._popup !== null && this._popup.container instanceof HTMLElement;
    }

    /**
     * Begin a manual drag of the popup iframe. The drag handle lives inside
     * the iframe (in display-anki.js); on `pointerdown` it sends iframe-local
     * mouse coords here. We translate those to parent-page coords, snapshot
     * iframe rect + left/top, then take ownership of the drag on `window`
     * (the iframe gets `pointer-events: none` for the duration so all
     * `pointermove`s reach the parent listener). A transparent shield covers the
     * page meanwhile: over a frame of another site (a YouTube video) the moves
     * and the release would go into that frame, and the popup would stop there
     * or stick to the mouse.
     * Drag-applied top/left persists until Yomitan re-positions the popup on
     * the next hover — same lifetime as fit-for-viewport shifts.
     * @type {import('cross-frame-api').ApiHandler<'frontendBeginPopupDrag'>}
     */
    async _onApiBeginPopupDrag({clientX, clientY}) {
        if (this._popup === null) { return; }
        const container = this._popup.container;
        if (!(container instanceof HTMLElement)) { return; }
        this._endPopupDrag?.();
        const iframeRect = container.getBoundingClientRect();
        const startMouseX = iframeRect.left + clientX;
        const startMouseY = iframeRect.top + clientY;
        const startLeft = Number.parseFloat(container.style.left) || iframeRect.left;
        const startTop = Number.parseFloat(container.style.top) || iframeRect.top;
        const prevPointerEvents = container.style.pointerEvents;
        const prevBodyCursor = document.body.style.cursor;
        const prevBodyUserSelect = document.body.style.userSelect;
        container.style.pointerEvents = 'none';
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        const shield = document.createElement('div');
        for (const [name, value] of [['all', 'initial'], ['position', 'fixed'], ['inset', '0'], ['z-index', '2147483647'], ['cursor', 'grabbing'], ['touch-action', 'none']]) {
            shield.style.setProperty(name, value, 'important');
        }
        // Next to the popup: inside the full-screen element when the popup is there.
        (container.parentNode ?? document.body).appendChild(shield);

        const margin = 4;
        /**
         * @param {number} value
         * @param {number} min
         * @param {number} max
         * @returns {number}
         */
        const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

        /** @param {PointerEvent} e */
        const onMove = (e) => {
            // The release was missed (a quick click, or outside the browser window).
            if (e.buttons === 0) {
                onUp();
                return;
            }
            const dx = e.clientX - startMouseX;
            const dy = e.clientY - startMouseY;
            const w = container.offsetWidth;
            const h = container.offsetHeight;
            const maxLeft = window.innerWidth - w - margin;
            const maxTop = window.innerHeight - h - margin;
            container.style.left = `${clamp(startLeft + dx, margin, Math.max(margin, maxLeft))}px`;
            container.style.top = `${clamp(startTop + dy, margin, Math.max(margin, maxTop))}px`;
        };
        const onUp = () => {
            this._endPopupDrag = null;
            shield.remove();
            container.style.pointerEvents = prevPointerEvents;
            document.body.style.cursor = prevBodyCursor;
            document.body.style.userSelect = prevBodyUserSelect;
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onUp, true);
        };
        // Capture: a page that stops these events (a full-screen player) must not leave the shield behind.
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onUp, true);
        this._endPopupDrag = onUp;
    }

    /**
     * Ручное перетаскивание уголка попапа (`display-resizer.js`).
     *
     * ⚠️ Идёт ЧЕРЕЗ фронтенд, а не напрямую в `popupFactorySetFrameSize`, по
     * той же причине, по которой сюда завели `'viewport-fit'`: второй путь
     * записи размера мимо арбитра означает, что арбитр про этот размер не
     * знает и первым же пересчётом отматывает его назад. Выбранный руками
     * размер — это НОВАЯ база: она и переживает следующий пересчёт, и именно
     * к ней попап вернётся, когда последний владелец снимет требование.
     *
     * ⚠️ Требования владельцев здесь НЕ доприменяются: перетаскивание идёт
     * пачкой событий мыши, и попытка каждый раз подтянуть попап обратно к
     * полу владельца дралась бы с рукой пользователя. Пол вернётся сам на
     * ближайшем `_applyPopupSizeTarget` — но уже отсчитанный от новой базы.
     * @type {import('cross-frame-api').ApiHandler<'frontendSetPopupSize'>}
     */
    async _onApiSetPopupSize({width, height, fit = false}) {
        if (this._popup === null) { return null; }
        if (fit) {
            // Reset by double click: the settings size (500 high by default) must
            // not leave the card's bottom below a short window. The POPUP clamps
            // it to the viewport of the document it lives in — this frame's
            // window is the wrong one (a nested card's handler runs in the parent
            // card; an iframe page's popup may live in the root frame). The size
            // that landed is read back for the base and the «W × H» tip.
            // Mouse and arrow resizes stay uncapped: the user steers them by hand.
            await this._popup.setFrameSize(width, height, true);
            const landed = await this._popup.getFrameSize();
            if (landed.valid) { ({width, height} = landed); }
        } else {
            ({width, height} = await setPopupFrameSize(this._popup, {width, height}));
        }
        this._popupOriginalSize = {width, height};
        this._popupAppliedSize = {width, height};
        return {width, height};
    }

    /** @type {import('application').ApiHandler<'frontendSetAllVisibleOverride'>} */
    async _onApiSetAllVisibleOverride({value, priority, awaitFrame}) {
        const result = await this._popupFactory.setAllVisibleOverride(value, priority);
        if (awaitFrame) {
            await promiseAnimationFrame(100);
        }
        return result;
    }

    /** @type {import('application').ApiHandler<'frontendClearAllVisibleOverride'>} */
    async _onApiClearAllVisibleOverride({token}) {
        return await this._popupFactory.clearAllVisibleOverride(token);
    }

    // Private

    /**
     * @returns {void}
     */
    _onResize() {
        void this._updatePopupPosition();
    }

    /** @type {import('extension').ChromeRuntimeOnMessageCallback<import('application').ApiMessageAny>} */
    _onRuntimeMessage({action, params}, _sender, callback) {
        return invokeApiMapHandler(this._runtimeApiMap, action, params, [], callback);
    }

    /**
     * @param {{newZoomFactor: number}} params
     */
    _onZoomChanged({newZoomFactor}) {
        this._pageZoomFactor = newZoomFactor;
        this._updateContentScale();
    }

    /**
     * @returns {void}
     */
    _onClosePopups() {
        this._clearSelection(true);
        this._clearMousePosition();
    }

    /**
     * The popup's own «close» key (Esc by default) while the focus is in the page: the popup handles it only
     * when focused, and a page may take the focus back from any frame (the player of flib.club does).
     * @param {KeyboardEvent} e
     */
    _onPageKeyDown(e) {
        // Browser autofill sends keydown events without a key.
        if (typeof e.key !== 'string' || e.isComposing || this._options === null) { return; }
        // A proxy popup and a popup window have no container here and no synchronous visibility.
        const popup = this._popup;
        if (popup === null || !(popup.container instanceof HTMLElement) || !popup.isVisibleSync()) { return; }
        // Our example video in full screen: the key leaves the full screen, the popup stays.
        if (getFullscreenElement() === popup.container) { return; }
        const modifiers = getActiveModifiers(e);
        // A letter typed into a field of the page is text, as in HotkeyHandler._isHotkeyPermitted.
        if ((e.key.length === 1 || e.key === 'Process') && (modifiers.length === 0 || (modifiers.length === 1 && modifiers[0] === 'shift')) && isTextField(e.composedPath()[0])) { return; }
        const isCloseKey = this._options.inputs.hotkeys.some((hotkey) => (
            hotkey.enabled &&
            hotkey.action === 'close' &&
            hotkey.key === e.code &&
            hotkey.scopes.includes('popup') &&
            hotkey.modifiers.length === modifiers.length &&
            hotkey.modifiers.every((modifier) => modifiers.includes(modifier))
        ));
        if (!isCloseKey) { return; }
        e.preventDefault();
        e.stopImmediatePropagation();
        this._clearSelection(false);
    }

    /**
     * @returns {void}
     */
    _onVisualViewportScroll() {
        void this._updatePopupPosition();
    }

    /**
     * @returns {void}
     */
    _onVisualViewportResize() {
        this._updateContentScale();
    }

    /**
     * @returns {void}
     */
    _onTextScannerClear() {
        this._clearSelection(false);
    }

    /**
     * @param {import('text-scanner').EventArgument<'searchSuccess'>} details
     */
    _onSearchSuccess({type, dictionaryEntries, sentence, inputInfo: {eventType, detail: inputInfoDetail}, textSource, optionsContext, detail, pageTheme}) {
        this._stopClearSelectionDelayed();
        let focus = (eventType === 'mouseMove');
        if (typeof inputInfoDetail === 'object' && inputInfoDetail !== null) {
            const focus2 = inputInfoDetail.focus;
            if (typeof focus2 === 'boolean') { focus = focus2; }
        }
        this._showContent(textSource, focus, dictionaryEntries, type, sentence, detail !== null ? detail.documentTitle : null, optionsContext, pageTheme);
    }

    /** */
    _onSearchEmpty() {
        const scanningOptions = /** @type {import('settings').ProfileOptions} */ (this._options).scanning;
        if (scanningOptions.autoHideResults) {
            void this._clearSelectionDelayed(scanningOptions.hideDelay, false, false);
        }
    }

    /**
     * @param {import('text-scanner').EventArgument<'searchError'>} details
     */
    _onSearchError({error, textSource, inputInfo: {passive}}) {
        if (this._application.webExtension.unloaded) {
            if (textSource !== null && !passive) {
                this._showExtensionUnloaded(textSource);
            }
        } else {
            log.error(error);
        }
    }

    /**
     * @returns {void}
     */
    _onPopupFramePointerOver() {
        this._isPointerOverPopup = true;
    }

    /**
     * @returns {void}
     */
    _onPopupFramePointerOut() {
        this._isPointerOverPopup = false;
        if (!this._options) { return; }
        const {scanning: {hidePopupOnCursorExit, hidePopupOnCursorExitDelay}} = this._options;
        if (hidePopupOnCursorExit) {
            void this._clearSelectionDelayed(hidePopupOnCursorExitDelay, false, false);
        }
    }

    /**
     * @param {boolean} passive
     */
    _clearSelection(passive) {
        this._endPopupDrag?.();
        this._stopClearSelectionDelayed();
        if (this._popup !== null) {
            void this._popup.clearAutoPlayTimer();
            void this._popup.hide(!passive);
            this._isPointerOverPopup = false;
        }
        this._textScanner.clearSelection();
    }

    /** */
    _clearMousePosition() {
        this._textScanner.clearMousePosition();
    }

    /**
     * Checks if the pointer is over any popup in the hierarchy (parent or child popups).
     * @returns {Promise<boolean>}
     * @private
     */
    async _isPointerOverAnyPopup() {
        if (this._isPointerOverPopup) {
            return true;
        }

        let childPopup = this._popup?.child;
        while (typeof childPopup !== 'undefined' && childPopup !== null) {
            try {
                const isOver = childPopup.isPointerOver();
                if (isOver) {
                    return true;
                }
                childPopup = childPopup.child;
            } catch (e) {
                log.warn(new Error('Error checking child popup pointer state'));
            }
        }

        let parentPopup = this._popup?.parent;
        while (typeof parentPopup !== 'undefined' && parentPopup !== null) {
            try {
                const isOver = parentPopup.isPointerOver();
                if (isOver) {
                    return true;
                }
                parentPopup = parentPopup.parent;
            } catch (e) {
                log.warn(new Error('Error checking parent popup pointer state'));
            }
        }

        return false;
    }

    /**
     * @param {number} delay
     * @param {boolean} restart
     * @param {boolean} passive
     */
    async _clearSelectionDelayed(delay, restart, passive) {
        if (!this._textScanner.hasSelection()) { return; }

        // Add a small delay to allow mouseover events to be processed
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });

        // Always check if pointer is over any popup before clearing
        if (await this._isPointerOverAnyPopup()) { return; }

        if (delay > 0) {
            if (this._clearSelectionTimer !== null && !restart) { return; } // Already running
            this._stopClearSelectionDelayed();
            this._clearSelectionTimer = setTimeout(async () => {
                this._clearSelectionTimer = null;
                if (await this._isPointerOverAnyPopup()) { return; }
                this._clearSelection(passive);
            }, delay);
        } else {
            this._clearSelection(passive);
        }
    }

    /**
     * @returns {void}
     */
    _stopClearSelectionDelayed() {
        if (this._clearSelectionTimer !== null) {
            clearTimeout(this._clearSelectionTimer);
            this._clearSelectionTimer = null;
        }
    }

    /**
     * @returns {Promise<void>}
     * @param {boolean} [rescan] false — не повторять последний поиск.
     */
    async _updateOptionsInternal(rescan = true) {
        const optionsContext = await this._getOptionsContext();
        const options = await this._application.api.optionsGet(optionsContext);
        const {scanning: scanningOptions, sentenceParsing: sentenceParsingOptions} = options;
        this._options = options;

        this._hotkeyHandler.setHotkeys('web', options.inputs.hotkeys);

        // ⚠️ setOptionsContext тому же popup вызывает в Display searchLast (см.
        // _onFullscreenChanged) — без перепоиска его не шлём.
        await this._updatePopup({skipOptionsContextIfSame: !rescan});

        const preventMiddleMouseOnPage = this._getPreventSecondaryMouseValueForPageType(scanningOptions.preventMiddleMouse);
        const preventMiddleMouseOnTextHover = scanningOptions.preventMiddleMouse.onTextHover;
        const preventBackForwardOnPage = this._getPreventSecondaryMouseValueForPageType(scanningOptions.preventBackForward);
        const preventBackForwardOnTextHover = scanningOptions.preventBackForward.onTextHover;
        this._textScanner.language = options.general.language;
        this._textScanner.setOptions({
            inputs: scanningOptions.inputs,
            deepContentScan: scanningOptions.deepDomScan,
            normalizeCssZoom: scanningOptions.normalizeCssZoom,
            selectText: scanningOptions.selectText,
            delay: scanningOptions.delay,
            scanLength: scanningOptions.length,
            layoutAwareScan: scanningOptions.layoutAwareScan,
            preventMiddleMouseOnPage,
            preventMiddleMouseOnTextHover,
            preventBackForwardOnPage,
            preventBackForwardOnTextHover,
            sentenceParsingOptions,
            scanWithoutMousemove: scanningOptions.scanWithoutMousemove,
            scanResolution: scanningOptions.scanResolution,
        });
        this._updateTextScannerEnabled();

        if (this._pageType !== 'web') {
            const excludeSelectors = ['.scan-disable', '.scan-disable *'];
            if (!scanningOptions.enableOnPopupExpressions) {
                excludeSelectors.push('.source-text', '.source-text *');
            }
            this._textScanner.excludeSelector = excludeSelectors.join(',');
            this._textScanner.touchEventExcludeSelector = '.gloss-link, .gloss-link *, .tag, .tag *, .inflection';
        }

        this._updateContentScale();

        if (rescan) {
            await this._textScanner.searchLast();
        }
    }

    /**
     * fullscreenchange документа: выбрать popup заново (`_updatePopup`) — у
     * полноэкранного элемента страницы свой слой, и в дочернем фрейме popup
     * переключается между прокси в корневом фрейме и локальным.
     *
     * ⚠️ Если полноэкранным стал (own) или только что был (wasOwn) контейнер
     * НАШЕГО popup — видео (клип, плеер YouTube) внутри popup.html ушло во
     * весь экран, — выбор popup всё равно выполняется, но тому же popup
     * setOptionsContext не шлётся: он вызывает в Display searchLast, тот
     * перерисовывает содержимое, удаляет <video>, браузер выходит из
     * полноэкранного режима, а панель примеров пропадает.
     *
     * «Наш» — контейнер любого popup, созданного фабрикой этого фрейма
     * (вложенные popup глубины ≥ 1 живут в корневом документе тоже). У прокси
     * и окна-popup контейнера нет (null) — в дочернем фрейме, чей popup живёт
     * в корневом, сравнение не срабатывает, поведение прежнее; полноэкранный
     * режим нашего iframe ловит Frontend корневого фрейма.
     * @returns {Promise<void>}
     */
    _onFullscreenChanged() {
        const fullscreenElement = getFullscreenElement();
        const own = fullscreenElement !== null && this._popupFactory.isPopupContainer(fullscreenElement);
        const wasOwn = this._ownPopupFullscreen;
        this._ownPopupFullscreen = own;
        return this._updatePopup({skipOptionsContextIfSame: own || wasOwn});
    }

    /**
     * @param {{skipOptionsContextIfSame?: boolean}} [details] `skipOptionsContextIfSame` —
     *   не слать setOptionsContext, если выбран тот же popup (см. _onFullscreenChanged).
     * @returns {Promise<void>}
     */
    async _updatePopup({skipOptionsContextIfSame = false} = {}) {
        // Обычный вызов, вытесненный токеном, не должен потерять setOptionsContext
        // из-за того, что его вытеснил «наш» (пропускающий) вызов.
        if (!skipOptionsContextIfSame) { this._optionsContextPending = true; }
        const {usePopupWindow, showIframePopupsInRootFrame} = /** @type {import('settings').ProfileOptions} */ (this._options).general;
        const isIframe = !this._useProxyPopup && (window !== window.parent);

        const currentPopup = this._popup;

        /** @type {Promise<?import('popup').PopupAny>|undefined} */
        let popupPromise;
        if (usePopupWindow && this._canUseWindowPopup) {
            popupPromise = this._popupCache.get('window');
            if (typeof popupPromise === 'undefined') {
                popupPromise = this._getPopupWindow();
                this._popupCache.set('window', popupPromise);
            }
        } else if (
            isIframe &&
            showIframePopupsInRootFrame &&
            getFullscreenElement() === null &&
            this._allowRootFramePopupProxy
        ) {
            popupPromise = this._popupCache.get('iframe');
            if (typeof popupPromise === 'undefined') {
                popupPromise = this._getIframeProxyPopup();
                this._popupCache.set('iframe', popupPromise);
            }
        } else if (this._useProxyPopup) {
            popupPromise = this._popupCache.get('proxy');
            if (typeof popupPromise === 'undefined') {
                popupPromise = this._getProxyPopup();
                this._popupCache.set('proxy', popupPromise);
            }
        } else {
            popupPromise = this._popupCache.get('default');
            if (typeof popupPromise === 'undefined') {
                popupPromise = this._getDefaultPopup();
                this._popupCache.set('default', popupPromise);
            }
        }

        /**
         * The token below is used as a unique identifier to ensure that a new _updatePopup call
         * hasn't been started during the await.
         * @type {?import('core').TokenObject}
         */
        const token = {};
        this._updatePopupToken = token;
        const popup = await popupPromise;
        const optionsContext = await this._getOptionsContext();
        if (this._updatePopupToken !== token) { return; }
        const skip = skipOptionsContextIfSame && !this._optionsContextPending && popup === currentPopup;
        if (popup !== null && !skip) {
            await popup.setOptionsContext(optionsContext);
        }
        if (this._updatePopupToken !== token) { return; }
        this._optionsContextPending = false;

        if (popup !== currentPopup) {
            this._clearSelection(true);
        }

        this._popupEventListeners.removeAllEventListeners();
        this._popup = popup;
        if (popup !== null) {
            this._popupEventListeners.on(popup, 'mouseOver', this._onPopupFramePointerOver.bind(this));
            this._popupEventListeners.on(popup, 'mouseOut', this._onPopupFramePointerOut.bind(this));
        }
        this._isPointerOverPopup = false;
    }

    /**
     * @returns {Promise<?import('popup').PopupAny>}
     */
    async _getDefaultPopup() {
        const isXmlDocument = (typeof XMLDocument !== 'undefined' && document instanceof XMLDocument);
        if (isXmlDocument) {
            return null;
        }

        const {frameId} = this._application;
        if (frameId === null) {
            return null;
        }

        return await this._popupFactory.getOrCreatePopup({
            frameId,
            depth: this._depth,
            childrenSupported: this._childrenSupported,
        });
    }

    /**
     * @returns {Promise<import('popup').PopupAny>}
     */
    async _getProxyPopup() {
        return await this._popupFactory.getOrCreatePopup({
            frameId: this._parentFrameId,
            depth: this._depth,
            parentPopupId: this._parentPopupId,
            childrenSupported: this._childrenSupported,
        });
    }

    /**
     * @returns {Promise<?import('popup').PopupAny>}
     */
    async _getIframeProxyPopup() {
        const targetFrameId = 0; // Root frameId
        try {
            await this._waitForFrontendReady(targetFrameId, 10000);
        } catch (e) {
            // Root frame not available
            return await this._getDefaultPopup();
        }

        const {popupId} = await this._application.crossFrame.invoke(targetFrameId, 'frontendGetPopupInfo', void 0);
        if (popupId === null) {
            return null;
        }

        const popup = await this._popupFactory.getOrCreatePopup({
            frameId: targetFrameId,
            id: popupId,
            childrenSupported: this._childrenSupported,
        });
        popup.on('offsetNotFound', () => {
            this._allowRootFramePopupProxy = false;
            void this._updatePopup();
        });
        return popup;
    }

    /**
     * @returns {Promise<import('popup').PopupAny>}
     */
    async _getPopupWindow() {
        return await this._popupFactory.getOrCreatePopup({
            depth: this._depth,
            popupWindow: true,
            childrenSupported: this._childrenSupported,
        });
    }

    /**
     * @returns {Element[]}
     */
    _ignoreElements() {
        if (this._popup !== null) {
            const container = this._popup.container;
            if (container !== null) {
                return [container];
            }
        }
        return [];
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {Promise<boolean>}
     */
    async _ignorePoint(x, y) {
        try {
            return this._popup !== null && await this._popup.containsPoint(x, y);
        } catch (e) {
            if (!this._application.webExtension.unloaded) {
                throw e;
            }
            return false;
        }
    }

    /**
     * @param {import('text-source').TextSource} textSource
     */
    _showExtensionUnloaded(textSource) {
        void this._showPopupContent(textSource, null, null);
    }

    /**
     * Соседний текст не обязателен: при любой ошибке карточка открывается без него.
     * @param {import('text-source').TextSource} textSource
     * @param {import('display').HistoryStateSentence} sentence
     * @returns {?{before: string, after: string}}
     */
    _getTextAround(textSource, sentence) {
        try {
            return getTextAround(textSource, sentence, this._options?.scanning.layoutAwareScan ?? true);
        } catch (e) {
            log.warn(e);
            return null;
        }
    }

    /**
     * @param {import('text-source').TextSource} textSource
     * @param {boolean} focus
     * @param {?import('dictionary').DictionaryEntry[]} dictionaryEntries
     * @param {import('display').PageType} type
     * @param {?import('display').HistoryStateSentence} sentence
     * @param {?string} documentTitle
     * @param {import('settings').OptionsContext} optionsContext
     * @param {'dark' | 'light'} pageTheme
     */
    _showContent(textSource, focus, dictionaryEntries, type, sentence, documentTitle, optionsContext, pageTheme) {
        const query = textSource.text();
        const {url} = optionsContext;
        /** @type {import('display').HistoryState} */
        const detailsState = {
            focusEntry: 0,
            optionsContext,
            url,
            pageTheme,
        };
        if (sentence !== null) {
            detailsState.sentence = sentence;
            const around = type === 'terms' ? this._getTextAround(textSource, sentence) : null;
            if (around !== null) { detailsState.textAround = around; }
        }
        if (documentTitle !== null) { detailsState.documentTitle = documentTitle; }
        if (this._crumbsProvider !== null) { detailsState.crumbs = this._crumbsProvider(); }
        // Код значения, который страница дала этому слову: субтитры или любой другой текст (flib-sense-code.js).
        const senseCodes = textSource instanceof TextSourceRange ? getPageSenseCodes(textSource.range) : [];
        if (senseCodes.length > 0) { detailsState.senseCodes = senseCodes; }
        const {tabId, frameId} = this._application;
        /** @type {import('display').HistoryContent} */
        const detailsContent = {
            contentOrigin: {tabId, frameId},
        };
        if (dictionaryEntries !== null) {
            detailsContent.dictionaryEntries = dictionaryEntries;
        }
        /** @type {import('display').ContentDetails} */
        const details = {
            focus,
            historyMode: 'clear',
            params: {
                type,
                query,
                wildcards: 'off',
            },
            state: detailsState,
            content: detailsContent,
        };
        if (textSource instanceof TextSourceElement && textSource.fullContent !== query) {
            details.params.full = textSource.fullContent;
            details.params['full-visible'] = 'true';
        }
        void this._showPopupContent(textSource, optionsContext, details);
    }

    /**
     * @param {import('text-source').TextSource} textSource
     * @param {?import('settings').OptionsContext} optionsContext
     * @param {?import('display').ContentDetails} details
     * @returns {Promise<void>}
     */
    _showPopupContent(textSource, optionsContext, details) {
        const sourceRects = [];
        for (const {left, top, right, bottom} of textSource.getRects()) {
            sourceRects.push({left, top, right, bottom});
        }
        this._lastShowPromise = (
            this._popup !== null ?
            this._popup.showContent(
                {
                    optionsContext,
                    sourceRects,
                    writingMode: textSource.getWritingMode(),
                },
                details,
            ) :
            Promise.resolve()
        );
        this._lastShowPromise.catch((error) => {
            if (this._application.webExtension.unloaded) { return; }
            log.error(error);
        });
        return this._lastShowPromise;
    }

    /**
     * @returns {void}
     */
    _updateTextScannerEnabled() {
        const enabled = (this._options !== null && this._options.general.enable && !this._disabledOverride);
        if (enabled === this._textScanner.isEnabled()) { return; }
        this._textScanner.setEnabled(enabled);
        if (this._textScannerHasBeenEnabled) {
            this._clearSelection(true);
        }
        if (enabled) {
            this._textScannerHasBeenEnabled = true;
        }
    }

    /**
     * @returns {void}
     */
    _updateContentScale() {
        const {popupScalingFactor, popupScaleRelativeToPageZoom, popupScaleRelativeToVisualViewport} = /** @type {import('settings').ProfileOptions} */ (this._options).general;
        let contentScale = popupScalingFactor;
        if (popupScaleRelativeToPageZoom) {
            contentScale /= this._pageZoomFactor;
        }
        if (popupScaleRelativeToVisualViewport) {
            const {visualViewport} = window;
            const visualViewportScale = (typeof visualViewport !== 'undefined' && visualViewport !== null ? visualViewport.scale : 1);
            contentScale /= visualViewportScale;
        }
        if (contentScale === this._contentScale) { return; }

        this._contentScale = contentScale;
        if (this._popup !== null) {
            void this._popup.setContentScale(this._contentScale);
        }
        void this._updatePopupPosition();
    }

    /**
     * @returns {Promise<void>}
     */
    async _updatePopupPosition() {
        const textSource = this._textScanner.getCurrentTextSource();
        if (
            textSource !== null &&
            this._popup !== null &&
            await this._popup.isVisible()
        ) {
            void this._showPopupContent(textSource, null, null);
        }
    }

    /**
     * @param {?number} targetFrameId
     */
    _signalFrontendReady(targetFrameId) {
        /** @type {import('application').ApiMessageNoFrameId<'frontendReady'>} */
        const message = {action: 'frontendReady', params: {frameId: this._application.frameId}};
        if (targetFrameId === null) {
            void this._application.api.broadcastTab(message);
        } else {
            void this._application.api.sendMessageToFrame(targetFrameId, message);
        }
    }

    /**
     * @param {number} frameId
     * @param {?number} timeout
     * @returns {Promise<void>}
     */
    async _waitForFrontendReady(frameId, timeout) {
        return new Promise((resolve, reject) => {
            /** @type {?import('core').Timeout} */
            let timeoutId = null;

            const cleanup = () => {
                if (timeoutId !== null) {
                    clearTimeout(timeoutId);
                    timeoutId = null;
                }
                chrome.runtime.onMessage.removeListener(onMessage);
            };
            /** @type {import('extension').ChromeRuntimeOnMessageCallback<import('application').ApiMessageAny>} */
            const onMessage = (message, _sender, sendResponse) => {
                try {
                    const {action} = message;
                    if (action === 'frontendReady' && message.params.frameId === frameId) {
                        cleanup();
                        resolve();
                        sendResponse();
                    }
                } catch (e) {
                    // NOP
                }
            };

            if (timeout !== null) {
                timeoutId = setTimeout(() => {
                    timeoutId = null;
                    cleanup();
                    reject(new Error(`Wait for frontend ready timed out after ${timeout}ms`));
                }, timeout);
            }

            chrome.runtime.onMessage.addListener(onMessage);
            void this._application.api.broadcastTab({action: 'frontendRequestReadyBroadcast', params: {frameId: this._application.frameId}});
        });
    }

    /**
     * @param {import('settings').PreventSecondaryMouseOptions} preventSecondaryMouseOptions
     * @returns {boolean}
     */
    _getPreventSecondaryMouseValueForPageType(preventSecondaryMouseOptions) {
        switch (this._pageType) {
            case 'web': return preventSecondaryMouseOptions.onWebPages;
            case 'popup': return preventSecondaryMouseOptions.onPopupPages;
            case 'search': return preventSecondaryMouseOptions.onSearchPages;
        }
    }

    /**
     * @returns {Promise<import('settings').OptionsContext>}
     */
    async _getOptionsContext() {
        let optionsContext = this._optionsContextOverride;
        if (optionsContext === null) {
            optionsContext = (await this._getSearchContext()).optionsContext;
        }
        return optionsContext;
    }

    /**
     * @returns {Promise<import('text-scanner').SearchContext>}
     */
    async _getSearchContext() {
        let url = window.location.href;
        let documentTitle = document.title;
        if (this._useProxyPopup && this._parentFrameId !== null) {
            try {
                ({url, documentTitle} = await this._application.crossFrame.invoke(this._parentFrameId, 'frontendGetPageInfo', void 0));
            } catch (e) {
                // NOP
            }
        }

        let optionsContext = this._optionsContextOverride;
        if (optionsContext === null) {
            optionsContext = {depth: this._depth, url};
        }

        return {
            optionsContext,
            detail: {documentTitle},
        };
    }

    /**
     * @param {boolean} allowEmptyRange
     * @param {boolean} disallowExpandSelection
     * @param {boolean} showEmpty show empty popup if no results are found
     * @returns {Promise<boolean>}
     */
    async _scanSelectedText(allowEmptyRange, disallowExpandSelection, showEmpty = false) {
        safePerformance.mark('frontend:scanSelectedText:start');
        const range = this._getFirstSelectionRange(allowEmptyRange);
        if (range === null) { return false; }
        const source = disallowExpandSelection ? TextSourceRange.createLazy(range) : TextSourceRange.create(range);
        await this._textScanner.search(source, {focus: true, restoreSelection: true}, showEmpty);
        safePerformance.mark('frontend:scanSelectedText:end');
        safePerformance.measure('frontend:scanSelectedText', 'frontend:scanSelectedText:start', 'frontend:scanSelectedText:end');
        return true;
    }

    /**
     * @returns {Promise<void>}
     */
    async _showPhrasePopup() {
        const selection = window.getSelection();
        if (selection === null || selection.rangeCount === 0) { return; }

        const selectedText = selection.toString().trim();
        if (selectedText.length === 0) { return; }

        const range = selection.getRangeAt(0);
        const source = TextSourceRange.createLazy(range);

        const optionsContext = await this._getOptionsContext();
        const {url} = optionsContext;
        const {tabId, frameId} = this._application;

        /** @type {import('display').ContentDetails} */
        const details = {
            focus: true,
            historyMode: 'clear',
            params: {
                type: 'phrase',
                query: selectedText,
            },
            state: {
                focusEntry: 0,
                optionsContext,
                url,
                phraseText: selectedText,
                documentTitle: document.title,
            },
            content: {
                contentOrigin: {tabId, frameId},
            },
        };

        void this._showPopupContent(source, optionsContext, details);
    }

    /**
     * @param {boolean} allowEmptyRange
     * @returns {?Range}
     */
    _getFirstSelectionRange(allowEmptyRange) {
        const selection = window.getSelection();
        if (selection === null) { return null; }
        for (let i = 0, ii = selection.rangeCount; i < ii; ++i) {
            const range = selection.getRangeAt(i);
            if (range.toString().length > 0 || allowEmptyRange) {
                return range;
            }
        }
        return null;
    }

    /**
     * @returns {void}
     */
    _prepareSiteSpecific() {
        switch (location.hostname.toLowerCase()) {
            case 'docs.google.com':
                void this._prepareGoogleDocs();
                break;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async _prepareGoogleDocs() {
        const {GoogleDocsUtil} = await import('../accessibility/google-docs-util.js');
        const googleDocsUtil = new GoogleDocsUtil();
        this._textSourceGenerator.registerGetRangeFromPointHandler(googleDocsUtil.getRangeFromPoint.bind(googleDocsUtil));
    }
}
