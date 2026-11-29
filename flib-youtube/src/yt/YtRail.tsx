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
// The left menu of the panel on youtube.com (replaces the copy's LeftRail, see patches/index.mjs).
// The copy's rail markup and classes (cab plv2, pl-rail, pl-nav, pl-ic, pl-l, pl-collapse) so that
// player-v2.css and the Dusk tokens style it; the items are the ones the YouTube panel needs: my
// route (disabled until it is wired), the subtitle modes, chat, settings. No home, notifications or
// improved subtitles: they lead away from YouTube. Collapsed by default; the state is persisted in
// the layer's storage (`flibYt:yt:railCollapsed`) through the build-defined localStorage.
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {FLIB_SITE_URL} from '../../../ext/js/data/flib-host.js';
import {getMyRoute, openMyRoute, type MyRouteResult} from './my-route';
import {CabI} from 'flib-site/site/cabinet/cab-icons';
import {useT} from 'flib-site/player/i18n';
import {hasShadowingAccess, shadowLockedTitle} from 'flib-site/player/shadow-access';
// The stylesheets the copy's LeftRail imports (the swapped module no longer does).
import 'flib-site/site/cabinet/cabinet.css';
import 'flib-site/player/components/player-v2.css';
import './yt-rail.css';

type SubtitleMode = 'l2' | 'l2l1' | 'hidden';

export type YtRailProps = {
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
};

const NOTE_MS = 4000;
const NOTE_SAME = 'Это текущий ролик маршрута';
const NOTE_ERROR = 'Маршрут недоступен, попробуйте позже';
const COLLAPSED_KEY = 'yt:railCollapsed';
const BADGE: Record<SubtitleMode, string> = {l2: 'EN', l2l1: 'EN+RU', hidden: '⦸'};

function readCollapsed(): boolean {
    try { return localStorage.getItem(COLLAPSED_KEY) !== 'false'; } catch { return true; }
}

export function YtRail({
    drawerOpen = false, onDrawerClose, mode, modes = [], onMode,
    chatOpen = false, onToggleChat, settingsOpen = false, onToggleSettings,
    onTranslate, translateDisabled = false, translateTitle, translatePlural = false,
    abOn = false, onToggleAB, shadowOn = false, onToggleShadow, onFit,
}: YtRailProps) {
    const t = useT();
    // The pill's gate (WorkspacePanelThemed.tsx, Э6): only the start is locked; a running session can always stop.
    const shadowLocked = !hasShadowingAccess() && !shadowOn;
    const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
    const toggleCollapsed = useCallback(() => {
        setCollapsed((c) => {
            const next = !c;
            try { localStorage.setItem(COLLAPSED_KEY, String(next)); } catch { /* storage unavailable */ }
            return next;
        });
    }, []);

    const [routeBusy, setRouteBusy] = useState(false);
    const [routeNote, setRouteNote] = useState<string | null>(null);
    const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            if (noteTimer.current !== null) { clearTimeout(noteTimer.current); }
        };
    }, []);
    const showNote = useCallback((text: string) => {
        setRouteNote(text);
        if (noteTimer.current !== null) { clearTimeout(noteTimer.current); }
        noteTimer.current = setTimeout(() => { setRouteNote(null); }, NOTE_MS);
    }, []);
    const myRouteDeps = getMyRoute();
    const onMyRoute = useCallback(() => {
        const deps = getMyRoute();
        if (deps === null) { return; }
        setRouteBusy(true);
        void openMyRoute(deps).then((result: MyRouteResult) => {
            if (!alive.current) { return; }
            setRouteBusy(false);
            if (result === 'same') { showNote(NOTE_SAME); } else if (result === 'error') { showNote(NOTE_ERROR); }
        });
    }, [showNote]);

    useEffect(() => {
        if (!drawerOpen) { return; }
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { onDrawerClose?.(); } };
        window.addEventListener('keydown', onKey);
        return () => { window.removeEventListener('keydown', onKey); };
    }, [drawerOpen, onDrawerClose]);

    const title = (label: string) => (collapsed ? label : undefined);
    const item = (props: {id: string, label: string, icon: ReactNode, active?: boolean, pressed?: boolean, disabled?: boolean, title?: string, onClick?: () => void}) => (
        <button
            key={props.id} type="button" data-testid={props.id}
            className={props.active === true ? 'on is-active' : ''}
            title={props.title ?? title(props.label)} aria-label={props.label}
            aria-pressed={props.pressed} disabled={props.disabled}
            onClick={props.onClick}
        >
            <span className="pl-ic">{props.icon}</span>
            <span className="pl-l">{props.label}</span>
        </button>
    );

    return (
        <div className={'cab plv2 yt-rail-root' + (collapsed ? ' mini' : '')}>
            <aside className={'pl-rail' + (drawerOpen ? ' open' : '')} data-testid="left-rail" aria-label="Меню плеера">
                <div className="pl-brand">
                    <a className="brand" href={FLIB_SITE_URL} target="_blank" rel="noopener noreferrer" aria-label="FLIBOOSTER" title="FLIBOOSTER">
                        {collapsed ? <>F<b>B</b></> : <>FLI<b>BOOSTER</b></>}
                    </a>
                </div>
                <nav className="pl-nav">
                    {item({id: 'rail-my-route', label: 'Мой маршрут', icon: <CabI.route />, disabled: myRouteDeps === null || routeBusy, onClick: () => { onDrawerClose?.(); onMyRoute(); }})}
                    {modes.map((m) => item({
                        id: m.testId, label: m.label, icon: <span className="yt-rail-badge">{BADGE[m.value]}</span>,
                        active: mode === m.value, pressed: mode === m.value,
                        onClick: () => { onMode?.(m.value); },
                    }))}
                    {typeof onTranslate === 'function' && (() => {
                        const label = translatePlural ? (t('player.translateLabelPlural') || 'Перевести блоки субтитров') : (t('player.translateLabel') || 'Перевести');
                        return item({id: 'rail-translate', label, icon: <span className="yt-rail-badge">RU</span>, disabled: translateDisabled, title: translateTitle ?? title(label), onClick: () => { onTranslate(); }});
                    })()}
                    {typeof onToggleAB === 'function' && item({
                        id: 'rail-ab', label: 'A-B', icon: <span className="yt-rail-badge">A-B</span>, active: abOn, pressed: abOn,
                        title: abOn ? (t('player.loopOff') || 'A-B повтор: выкл') : (t('player.loopOn') || 'A-B повтор: вкл'),
                        onClick: () => { onToggleAB(); },
                    })}
                    {typeof onToggleShadow === 'function' && item({
                        id: 'rail-shadow', label: t('player.shadowLabel') || 'Шадоуинг', icon: <span className="yt-rail-emoji">🎤</span>, active: shadowOn, pressed: shadowOn,
                        disabled: shadowLocked, title: shadowLocked ? shadowLockedTitle() : (shadowOn ? 'Стоп Шадоуинг' : 'Старт Шадоуинг'),
                        onClick: () => { onToggleShadow(); },
                    })}
                    {typeof onFit === 'function' && item({id: 'rail-fit', label: 'Fit', icon: <span className="yt-rail-badge">Fit</span>, title: 'Fit to range', onClick: () => { onFit(); }})}
                    {item({id: 'rail-chat', label: 'Чат: Видео', icon: <span className="yt-rail-emoji">💬</span>, active: chatOpen, pressed: chatOpen, onClick: () => { onToggleChat?.(); }})}
                    {item({id: 'rail-settings', label: 'Настройки субтитров', icon: <span className="yt-rail-emoji">⚙</span>, active: settingsOpen, pressed: settingsOpen, onClick: () => { onToggleSettings?.(); }})}
                </nav>
                <button type="button" className="pl-collapse" data-testid="rail-collapse" onClick={toggleCollapsed} aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}>
                    <CabI.left style={{transform: collapsed ? 'rotate(180deg)' : 'none'}} /><span className="pl-l">Свернуть</span>
                </button>
            </aside>
            {routeNote !== null && <div className="yt-rail-note" role="status" data-testid="rail-route-note">{routeNote}</div>}
            {drawerOpen && <div className="pl-scrim" onClick={() => { onDrawerClose?.(); }} />}
        </div>
    );
}

export {YtRail as LeftRail};
