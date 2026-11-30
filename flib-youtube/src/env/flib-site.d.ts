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
// Types of the copied site modules that the layer uses. The copy in vendor/ keeps only the
// files the bundle needs at runtime (type-only modules are absent), so tsc cannot follow the
// real files; declare here exactly what layer code imports, and nothing more.
declare module 'flib-site/pages/PlayerPage' {
    import type {ComponentType} from 'react';
    export const PlayerPage: ComponentType;
}

// adapter/PlayerAdapter.ts is type-only and absent from the copy; these mirror the shapes
// IFrameAdapter.ts uses (IFrameAdapter.ts:2,41-47,194-236).
declare module 'flib-site/adapter/IFrameAdapter' {
    export type PlayerEvent = 'state' | 'ready' | 'error' | 'volume' | 'unplayable';
    export interface PlayerAdapter {
        currentTime(): number;
        duration(): number;
        paused(): boolean;
        rate(): number;
        muted(): boolean;
        volume(): number;
        buffering(): boolean;
        loadedFraction(): number;
        isOurSeekInFlight(): boolean;
        getAvailableRates(): number[];
        seek(t: number): void;
        play(): void;
        pause(): void;
        setRate(r: number): void;
        mute(): void;
        unmute(): void;
        setVolume(v: number): void;
        on(evt: PlayerEvent, cb: (p?: unknown) => void): () => void;
        destroy(): void;
    }
    export interface IFrameAdapterOpts { startSeconds?: number; cueStart?: number }
    export function createIFrameAdapter(elId: string, videoId: string, opts: IFrameAdapterOpts, isCancelled?: () => boolean): Promise<PlayerAdapter>;
}

declare module 'flib-site/player/i18n' {
    export type Locale = 'ru' | 'en';
    export function getLocale(): Locale;
    export function setLocale(next: Locale): void;
    export function useLocale(): Locale;
    export function useT(): (key: string, params?: Record<string, string | number>) => string;
}

// player/theme/player-theme.ts: the variant's CSS variables, put on the menu's root (YtRail.tsx).
declare module 'flib-site/player/theme/player-theme' {
    export type DuskVariant = 'site' | 'refined' | 'indigo' | 'mono';
    export function getPlayerTheme(variant: DuskVariant): {cssVars?: Record<string, string>};
}

// player/workspace/theme/dusk.ts: the timeline's theme, whose SUB lane the panel makes taller, whose SUB boxes
// it puts in two rows and whose time it drops in normal mode (lanes.test.ts).
declare module 'flib-site/player/workspace/theme/dusk' {
    export type DuskVariant = 'site' | 'refined' | 'indigo' | 'mono' | 'original';
    export function buildDuskPlayerTheme(variant?: DuskVariant): {
        bar: {height: number, trackColor: string, trackHeight: number};
        cssVars?: Record<string, string>;
        cueBlocks: {
            height: number;
            bottom: number;
            bgIdle: string;
            bgInRange: string;
            bgActive: string;
            borderIdle: string;
            borderInRange: string;
            borderActive: string;
            borderStyleIdle: 'solid' | 'dashed' | 'none';
            borderRadius: number;
            fontSize: number;
            offsetLevel: 0 | 1 | 2;
            glossy: boolean;
        };
        tracks: {subtitles: {y: number, height: number, color: string, visible: boolean}};
        playhead: {shape: 'line' | 'needle' | 'circle' | 'crosshair' | 'ribbon', width: number, color: string};
        timeRuler?: {visible: boolean, height: number, minorTicks: number};
        panel: {paddingTop: number, paddingBottom: number, gap: number};
        [field: string]: unknown;
    };
}

// player/shadow-access.ts: the gate of the «Шадоуинг» pill, mirrored by the menu (YtRail.tsx).
declare module 'flib-site/player/shadow-access' {
    export function hasShadowingAccess(): boolean;
    export function shadowLockedTitle(): string;
}

// site/cabinet/cab-icons.tsx: the icons and the brand of the rail (YtRail.tsx).
declare module 'flib-site/site/cabinet/cab-icons' {
    import type {ComponentType, SVGProps} from 'react';
    type Icon = ComponentType<SVGProps<SVGSVGElement>>;
    export const CabI: {route: Icon, left: Icon, [name: string]: Icon};
}
