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
// The left menu of the panel on youtube.com (replaces the copy's LeftRail, see patches/index.mjs), the designer's
// variant A «Быстрые + шторка „Ещё“» (spec «Нижняя строка кнопок уходит в меню» item 3):
// - the quick panel: a fixed-width 4 x 2 grid as tall as the panel: the logo, up to six pinned functions, «⋯»; the
//   logo opens and closes the sheet exactly as «⋯» (spec «Тесное окно: FB открывает шторку», owner 2026-11-30: in a
//   short window only the grid's top row is visible, «⋯» is in the bottom one);
// - the sheet «Все функции»: rises from the panel's top edge over the video, every function by group, each with its
//   control and a pin, and the link to the site (the logo's former link) as the last row of «Прочее».
// The functions (menu-model.ts) are the copy's own: the subtitle mode, chat and settings of the hidden top bar and
// Перевести, A-B, Шадоуинг, Fit of the hidden button row, with the handlers and state PlayerPage gives them there (the
// patch of PlayerPage passes them), plus «Мой маршрут» (yt/my-route.ts). Each control does what the copy's button
// does and shows its disabled / on state and title. Pins are kept in the layer's storage (`flibYt:yt:quickPins`)
// through the build-defined localStorage. Colours are the copy's theme variables: the variant's cssVars are put on
// the menu's root, as usePlayerTheme puts them on .player-page (the menu is outside it).
import {useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {FLIB_SITE_URL} from '../../../ext/js/data/flib-host.js';
import {useLocale, useT} from 'flib-site/player/i18n';
import {hasShadowingAccess, shadowLockedTitle} from 'flib-site/player/shadow-access';
import {getPlayerTheme, type DuskVariant} from 'flib-site/player/theme/player-theme';
import {CONTAINER_ID} from '../constants';
import {claimEscape} from '../env/hotkeys';
import {MenuIcon} from './menu-icons';
import {MENU_GROUPS, MENU_KIND, PINS_KEY, isPinnable, nextValue, parsePins, togglePin, type MenuGroupId, type MenuId, type MenuKind, type SheetId} from './menu-model';
import {menuText, type MenuText} from './menu-text';
import {getMyRoute, openMyRoute, type MyRouteResult} from './my-route';
// The stylesheets the copy's LeftRail imports (the swapped module no longer does; .plv2-info under the video uses them).
import 'flib-site/site/cabinet/cabinet.css';
import 'flib-site/player/components/player-v2.css';
import './yt-rail.css';

type SubtitleMode = 'l2' | 'l2l1' | 'hidden';

export type YtRailProps = {
    /** The copy's phone drawer (opened by the top bar's burger, hidden on YouTube): unused. */
    drawerOpen?: boolean;
    onDrawerClose?: () => void;
    mode?: SubtitleMode;
    modes?: Array<{value: SubtitleMode, label: string, testId: string}>;
    onMode?: (m: SubtitleMode) => void;
    chatOpen?: boolean;
    onToggleChat?: () => void;
    settingsOpen?: boolean;
    onToggleSettings?: () => void;
    /** The button row's «Перевести» (PlayerPage: doTranslate of the current selection, its disabled state and title). */
    onTranslate?: () => void;
    translateDisabled?: boolean;
    translateTitle?: string;
    translatePlural?: boolean;
    /** The row's A-B pill: the loop's state and PlayerPage's toggle (ws.stopLoop / ws.setABLoop on the live range). */
    abOn?: boolean;
    onToggleAB?: () => void;
    /** The row's «Шадоуинг» pill: shadowState.active and onToggleShadow; its start is gated like the pill's. */
    shadowOn?: boolean;
    onToggleShadow?: () => void;
    /** The row's Fit: ws.fitToRange. */
    onFit?: () => void;
    /** The copy's theme variant (usePlayerTheme). */
    variant?: DuskVariant;
};

const NOTE_MS = 4000;
/**
 * The hotkeys of these functions (useHotkeys.ts): R is the pill's own toggle; A is the menu's «A-B» (patched into
 * useHotkeys.ts, the same handler). B is not A-B's: it loops the line. Toggles show theirs in the tooltip only (the
 * sheet's row has its switch there); an action row would show its key as a kbd chip.
 */
const HOTKEY: Partial<Record<MenuId, string>> = {shadow: 'R', ab: 'A'};
/** The quick cell of the subtitle mode shows its value (the designer's mono text). */
const SHORT: Record<SubtitleMode, string> = {l2: 'EN', l2l1: 'EN+RU', hidden: ''};

type Item = {
    id: MenuId,
    kind: MenuKind,
    label: string,
    /** What the copy's button says on hover (or the label). */
    title: string,
    hotkey: string | null,
    icon: ReactNode,
    on: boolean,
    disabled: boolean,
    run: () => void,
    /** The sheet's control (the copy's test ids where the old menu had them). */
    testId: string,
};

const GROUP_LABEL: Record<MenuGroupId, keyof MenuText> = {subs: 'groupSubs', playback: 'groupPlayback', practice: 'groupPractice', other: 'groupOther'};

function readPins(): MenuId[] {
    try { return parsePins(localStorage.getItem(PINS_KEY)); } catch { return parsePins(null); }
}

export function YtRail({
    mode, modes = [], onMode,
    chatOpen = false, onToggleChat, settingsOpen = false, onToggleSettings,
    onTranslate, translateDisabled = false, translateTitle, translatePlural = false,
    abOn = false, onToggleAB, shadowOn = false, onToggleShadow, onFit, variant = 'site',
}: YtRailProps) {
    const t = useT();
    const tx = menuText(useLocale());

    const [toast, setToast] = useState<{text: string, testId: string} | null>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            if (toastTimer.current !== null) { clearTimeout(toastTimer.current); }
        };
    }, []);
    const showToast = useCallback((text: string, testId: string) => {
        setToast({text, testId});
        if (toastTimer.current !== null) { clearTimeout(toastTimer.current); }
        toastTimer.current = setTimeout(() => { setToast(null); }, NOTE_MS);
    }, []);

    // «Мой маршрут» (yt/my-route.ts): disabled until the entry installs it and while a request runs.
    const [routeBusy, setRouteBusy] = useState(false);
    const myRouteDeps = getMyRoute();
    const onMyRoute = useCallback(() => {
        const deps = getMyRoute();
        if (deps === null) { return; }
        setRouteBusy(true);
        void openMyRoute(deps).then((result: MyRouteResult) => {
            if (!alive.current) { return; }
            setRouteBusy(false);
            if (result === 'same') { showToast(tx.routeSame, 'rail-route-note'); } else if (result === 'error') { showToast(tx.routeError, 'rail-route-note'); }
        });
    }, [showToast, tx]);

    const [pins, setPins] = useState<MenuId[]>(readPins);
    const onPin = (id: MenuId) => {
        const next = togglePin(pins, id);
        if (next.refused) {
            showToast(tx.pinLimit, 'menu-toast');
            return;
        }
        setPins(next.pins);
        try { localStorage.setItem(PINS_KEY, JSON.stringify(next.pins)); } catch { /* storage unavailable: this page only */ }
    };

    // The sheet: the logo and «⋯» both open and close it (menu-model.ts LOGO_ACTION); focus goes back to the one that
    // opened it.
    const [open, setOpen] = useState(false);
    const sheetRef = useRef<HTMLDivElement | null>(null);
    const logoRef = useRef<HTMLButtonElement | null>(null);
    const moreRef = useRef<HTMLButtonElement | null>(null);
    const openerRef = useRef<HTMLButtonElement | null>(null);
    /** @param restore Focus goes back to the opener (Esc, ×, the opener again); an outside click leaves it where the click put it. */
    const close = useCallback((restore: boolean) => {
        setOpen(false);
        const sheet = sheetRef.current;
        const active = sheet?.ownerDocument.activeElement ?? null;
        if (restore || (sheet !== null && active !== null && sheet.contains(active))) { (openerRef.current ?? moreRef.current)?.focus({preventScroll: true}); }
    }, []);
    const toggleFrom = (opener: HTMLButtonElement | null) => {
        // Either way the button pressed is the one focus comes back to.
        openerRef.current = opener;
        if (open) {
            close(true);
            return;
        }
        setOpen(true);
    };
    useEffect(() => {
        if (!open) { return; }
        const sheet = sheetRef.current;
        if (sheet === null) { return; }
        const doc = sheet.ownerDocument;
        const win = doc.defaultView;
        sheet.focus({preventScroll: true});
        const onDown = (e: Event) => {
            const target = e.target as Node | null;
            // A press on either opener is its own click (it closes the sheet), not a click outside.
            if (target !== null && (sheet.contains(target) || moreRef.current?.contains(target) === true || logoRef.current?.contains(target) === true)) { return; }
            close(false);
        };
        // Esc: the hotkey arbiter (env/hotkeys.ts) hands it to the sheet alone, before YouTube and the copy. The
        // listener is for a page without the arbiter (tests); with it, the event never reaches the listener.
        const releaseEscape = claimEscape(() => { close(true); });
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') { return; }
            e.stopPropagation();
            close(true);
        };
        // The menu is hidden in YouTube's full screen (layer.css).
        const onFullscreen = () => { close(false); };
        // ... and with the whole panel when Z hides it in normal mode (yt/fs-chrome.ts data-yt-collapsed): the sheet
        // closes rather than come back open with the panel.
        const root = sheet.closest(`#${CONTAINER_ID}`);
        const collapsed = win !== null && root !== null ? new win.MutationObserver(() => { if (root.hasAttribute('data-yt-collapsed')) { close(false); } }) : null;
        collapsed?.observe(root as Element, {attributes: true, attributeFilter: ['data-yt-collapsed']});
        doc.addEventListener('pointerdown', onDown, true);
        win?.addEventListener('keydown', onKey, true);
        doc.addEventListener('fullscreenchange', onFullscreen);
        return () => {
            collapsed?.disconnect();
            releaseEscape();
            doc.removeEventListener('pointerdown', onDown, true);
            win?.removeEventListener('keydown', onKey, true);
            doc.removeEventListener('fullscreenchange', onFullscreen);
        };
    }, [open, close]);

    // The functions, with the copy's state as it is now.
    const shadowLocked = !hasShadowingAccess() && !shadowOn; // the pill's gate (Э6): only the start is locked
    const translateLabel = translatePlural ? (t('player.translateLabelPlural') || 'Перевести блоки субтитров') : (t('player.translateLabel') || 'Перевести');
    const modeShort = (m: SubtitleMode) => SHORT[m] || t('player.subtitleOff');
    const values = modes.map((m) => m.value);
    const items: Record<MenuId, Item> = {
        subs: {
            id: 'subs', kind: MENU_KIND.subs, label: tx.subs, title: tx.subs, hotkey: null, icon: <MenuIcon.subs />, on: false,
            disabled: typeof onMode !== 'function' || values.length === 0,
            run: () => { const next = nextValue(values, mode); if (next !== undefined) { onMode?.(next); } },
            testId: 'rail-subs',
        },
        translate: {
            id: 'translate', kind: MENU_KIND.translate, label: translateLabel, title: translateTitle || translateLabel, hotkey: null, icon: <MenuIcon.translate />, on: false,
            disabled: typeof onTranslate !== 'function' || translateDisabled, run: () => { onTranslate?.(); }, testId: 'rail-translate',
        },
        ab: {
            id: 'ab', kind: MENU_KIND.ab, label: 'A-B', title: abOn ? (t('player.loopOff') || 'A-B повтор: выкл') : (t('player.loopOn') || 'A-B повтор: вкл'),
            hotkey: typeof onToggleAB === 'function' ? HOTKEY.ab ?? null : null, icon: <MenuIcon.ab />, on: abOn, disabled: typeof onToggleAB !== 'function', run: () => { onToggleAB?.(); }, testId: 'rail-ab',
        },
        shadow: {
            id: 'shadow', kind: MENU_KIND.shadow, label: t('player.shadowLabel') || 'Шадоуинг',
            title: shadowLocked ? shadowLockedTitle() : (shadowOn ? 'Стоп Шадоуинг' : 'Старт Шадоуинг'),
            hotkey: shadowLocked ? null : HOTKEY.shadow ?? null, icon: <MenuIcon.shadow />, on: shadowOn,
            disabled: typeof onToggleShadow !== 'function' || shadowLocked, run: () => { onToggleShadow?.(); }, testId: 'rail-shadow',
        },
        fit: {
            id: 'fit', kind: MENU_KIND.fit, label: tx.fit, title: 'Fit to range', hotkey: null, icon: <MenuIcon.fit />, on: false,
            disabled: typeof onFit !== 'function', run: () => { onFit?.(); }, testId: 'rail-fit',
        },
        route: {
            id: 'route', kind: MENU_KIND.route, label: tx.route, title: tx.route, hotkey: null, icon: <MenuIcon.route />, on: false,
            disabled: myRouteDeps === null || routeBusy, run: () => { setOpen(false); onMyRoute(); }, testId: 'rail-my-route',
        },
        chat: {
            id: 'chat', kind: MENU_KIND.chat, label: tx.chat, title: tx.chat, hotkey: null, icon: <MenuIcon.chat />, on: chatOpen,
            disabled: typeof onToggleChat !== 'function', run: () => { onToggleChat?.(); }, testId: 'rail-chat',
        },
        settings: {
            id: 'settings', kind: MENU_KIND.settings, label: tx.settings, title: tx.settings, hotkey: null, icon: <MenuIcon.settings />, on: settingsOpen,
            disabled: typeof onToggleSettings !== 'function', run: () => { onToggleSettings?.(); }, testId: 'rail-settings',
        },
    };
    const tip = (item: Item) => (item.hotkey !== null ? `${item.title} · ${item.hotkey}` : item.title);

    const cell = (item: Item) => (
        <button
            key={item.id} type="button" data-testid={`quick-${item.id}`}
            className={'yt-menu-cell' + (item.kind === 'choice' ? ' is-choice' : '') + (item.on ? ' is-on' : '')}
            title={tip(item)} aria-label={item.label}
            aria-pressed={item.kind === 'toggle' ? item.on : undefined}
            disabled={item.disabled} onClick={item.run}
        >
            {item.kind === 'choice' ? <span className="yt-menu-value">{mode !== undefined ? modeShort(mode) : '—'}</span> : item.icon}
        </button>
    );

    /** The site link (the logo's former link): an action row in a new tab, no switch, no pin. */
    const siteRow = () => (
        <div key="site" data-testid="sheet-row-site" className="yt-menu-row is-link" title={tx.site}>
            <a
                className="yt-menu-row-main" data-testid="rail-site" href={FLIB_SITE_URL} target="_blank" rel="noopener noreferrer"
                onClick={() => { close(false); }}
            >
                <span className="yt-menu-row-icon"><MenuIcon.site /></span>
                <span className="yt-menu-row-label">{tx.site}</span>
            </a>
        </div>
    );
    const sheetRow = (id: SheetId) => (isPinnable(id) ? row(items[id]) : siteRow());

    const row = (item: Item) => {
        const pinned = pins.includes(item.id);
        let main: ReactNode;
        let control: ReactNode;
        if (item.kind === 'action') {
            // The whole row runs the action (its hotkey, if any, is shown as a key).
            main = (
                <button type="button" className="yt-menu-row-main" data-testid={item.testId} disabled={item.disabled} onClick={item.run} aria-label={item.label}>
                    <span className="yt-menu-row-icon">{item.icon}</span>
                    <span className="yt-menu-row-label">{item.label}</span>
                </button>
            );
            control = item.hotkey !== null ? <kbd className="yt-menu-kbd">{item.hotkey}</kbd> : <span />;
        } else {
            main = (
                <>
                    <span className="yt-menu-row-icon">{item.icon}</span>
                    <span className="yt-menu-row-label">{item.label}</span>
                </>
            );
            control = item.kind === 'toggle'
                ? (
                    <button
                        type="button" role="switch" className="yt-menu-switch" data-testid={item.testId}
                        aria-checked={item.on} aria-label={item.label} disabled={item.disabled} onClick={item.run}
                    />
                )
                : (
                    <div className="yt-menu-seg" role="radiogroup" aria-label={item.label}>
                        {modes.map((m) => (
                            <button
                                key={m.value} type="button" role="radio" data-testid={m.testId}
                                className={mode === m.value ? 'is-on' : ''} aria-checked={mode === m.value} title={m.label}
                                onClick={() => { onMode?.(m.value); }}
                            >
                                {modeShort(m.value)}
                            </button>
                        ))}
                    </div>
                );
        }
        return (
            <div
                key={item.id} data-testid={`sheet-row-${item.id}`} title={tip(item)}
                className={'yt-menu-row' + (item.on ? ' is-on' : '') + (pinned ? ' is-pinned' : '') + (item.disabled ? ' is-disabled' : '')}
                // A toggle's row toggles too (the switch is its keyboard control).
                onClick={item.kind === 'toggle' && !item.disabled ? (e) => { if (e.target === e.currentTarget || !(e.target as Element).closest('button')) { item.run(); } } : undefined}
            >
                {main}
                {control}
                <button
                    type="button" className="yt-menu-pin" data-testid={`pin-${item.id}`} aria-pressed={pinned}
                    title={pinned ? tx.unpin : tx.pin} aria-label={`${pinned ? tx.unpin : tx.pin}: ${item.label}`}
                    onClick={() => { onPin(item.id); }}
                >
                    <MenuIcon.pin />
                </button>
            </div>
        );
    };

    const themeVars = (getPlayerTheme(variant).cssVars ?? {}) as CSSProperties;
    return (
        <div className="yt-menu" data-testid="left-rail" role="navigation" aria-label={tx.menu} style={themeVars}>
            <div className="yt-menu-quick" data-testid="menu-quick">
                <button
                    ref={logoRef} type="button" className="yt-menu-cell yt-menu-logo" data-testid="quick-logo"
                    aria-label={tx.logo} title={`${tx.logo} · ${tx.panelKey}`} aria-haspopup="dialog" aria-expanded={open}
                    onClick={() => { toggleFrom(logoRef.current); }}
                >
                    <span>F<b>B</b></span>
                </button>
                {pins.map((id) => cell(items[id]))}
                <button
                    ref={moreRef} type="button" className="yt-menu-cell yt-menu-more" data-testid="quick-more"
                    title={tx.more} aria-label={tx.more} aria-haspopup="dialog" aria-expanded={open}
                    onClick={() => { toggleFrom(moreRef.current); }}
                >
                    <MenuIcon.more />
                </button>
            </div>
            <div
                ref={sheetRef} className={'yt-menu-sheet' + (open ? ' is-open' : '')} data-testid="menu-sheet" data-open={open ? 'true' : 'false'}
                role="dialog" aria-label={tx.more} aria-hidden={!open} tabIndex={-1}
            >
                <div className="yt-menu-sheet-head">
                    <div className="yt-menu-sheet-titles">
                        <span className="yt-menu-sheet-title">{tx.more}</span>
                        <span className="yt-menu-sheet-hint" data-testid="sheet-hint">{tx.sheetHint} · {tx.panelKey}</span>
                    </div>
                    <button type="button" className="yt-menu-sheet-close" data-testid="sheet-close" title={tx.close} aria-label={tx.close} onClick={() => { close(true); }}>
                        <MenuIcon.close />
                    </button>
                </div>
                <div className="yt-menu-sheet-body">
                    {MENU_GROUPS.map((g) => (
                        <section key={g.id} className="yt-menu-group" data-testid={`sheet-group-${g.id}`} aria-label={tx[GROUP_LABEL[g.id]]}>
                            <h3 className="yt-menu-group-title">{tx[GROUP_LABEL[g.id]]}</h3>
                            {g.items.map(sheetRow)}
                        </section>
                    ))}
                </div>
            </div>
            {toast !== null && <div className="yt-menu-toast" role="status" data-testid={toast.testId}>{toast.text}</div>}
        </div>
    );
}

export {YtRail as LeftRail};
