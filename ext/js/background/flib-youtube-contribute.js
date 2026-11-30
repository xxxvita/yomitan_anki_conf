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

import {getFlibErrorCode} from '../comm/flib-gateway-client.js';

/*
 * Вклад «Перевести» на youtube.com в общую базу субтитров шлюза (решение владельца 2026-11-30: «Вносить. Всем.»).
 * Строки, переведённые нажатием, уходят на шлюз (FlibGatewayClient.contributeSubtitles) с личным ключом, и
 * их RU видят все — на сайте и в панели — со следующей загрузки субтитров.
 *
 * Правила:
 * - одна отправка на нажатие; странице не мешает: FlibYoutubeTranslate не ждёт её;
 * - на шлюзе нет дедупликации (каждый вызов — новый прогон), поэтому строка видео (`videoId` + `from_ms:to_ms`
 *   её реплики EN-дорожки) уходит, как правило, один раз: отметка после 202, а пока запрос идёт — набор
 *   `_inFlight` (два нажатия по тем же строкам не отправят их дважды). Повтор возможен после вытеснения
 *   отметки, если service worker умер до записи, и между жизнями service worker'а в инкогнито;
 * - 403 (ключу не разрешено) или 404 (ось выключена) — до перезапуска service worker'а больше не отправляем
 *   (`_stopped`, в памяти); 503/500/сеть — без повтора и без отметки: следующее нажатие той же строки
 *   может её отправить;
 * - в консоль service worker'а — только код ошибки и статус, без текста строк и без ключа; через log.log, не
 *   log.warn: предупреждение зажгло бы значок расширения, а 403 у ключа без права — обычное дело.
 *
 * Отметки (state, полностью):
 * - `_persisted`: videoId -> отметки `from_ms:to_ms` отправленных строк; зеркало chrome.storage.local
 *   `FLIB_YT_CONTRIBUTED_KEY` = {v: 2, videos: [[videoId, ['from_ms:to_ms', ...]], ...]}, видео от давнего к
 *   свежему. Формат v1 (отметки — числа from_ms) читается: такая отметка — `'from_ms'` и закрывает любую строку
 *   с этим from_ms (так она и писалась); пишется всегда v2.
 *   Потолок FLIB_YT_CONTRIBUTED_MAX_VIDEOS видео (вытесняется то, куда дольше всего не вносили) и
 *   FLIB_YT_CONTRIBUTED_MAX_MARKS отметок на видео (вытесняются самые старые). Хранилище читается один раз за
 *   жизнь service worker'а; сбой чтения — повторить при следующем вкладе, а отметки этого — в память.
 *   Сохранённое значение неизвестной версии или сломанного вида (не объект, `videos` не массив) не читается
 *   и не перезаписывается никогда: до конца жизни service worker'а отметки только в памяти;
 * - `_memoryOnly`: то же, только в памяти — вклады из инкогнито (как кэш предложений, mayUseSentenceCache) и
 *   вклады, когда хранилище не прочиталось или его значение не читается. В хранилище не пишется никогда; те же потолки;
 * - `_inFlight`: `videoId:from_ms:to_ms` строк, чей запрос идёт;
 * - `_stopped`: был 403/404.
 * Проверка «уже вносили» смотрит обе карты.
 */

/** chrome.storage.local key of the contributed-lines marker (read and written only by this class). */
export const FLIB_YT_CONTRIBUTED_KEY = 'flibYoutubeContributed';

/** Videos kept in the marker; the one contributed to least recently is evicted. */
export const FLIB_YT_CONTRIBUTED_MAX_VIDEOS = 50;

/** Marks kept per video; the oldest are evicted (an evicted line could be sent once more). */
export const FLIB_YT_CONTRIBUTED_MAX_MARKS = 2000;

const STORED_VERSION = 2;
const STORED_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** A v2 mark: `from_ms:to_ms`, or `from_ms` alone (read from v1). */
const STORED_MARK = /^\d{1,15}(?::\d{1,15})?$/;

/** @typedef {{seg_index: number, from_ms: number, to_ms: number, ru: string}} ContributionCue */
/** @typedef {Map<string, Set<string>>} Marks */

/**
 * @param {ContributionCue} cue
 * @returns {string}
 */
const markOf = (cue) => `${cue.from_ms}:${cue.to_ms}`;

/**
 * @param {unknown} value A v1 mark (a from_ms number) or a v2 one (a string).
 * @param {unknown} version
 * @returns {?string}
 */
function readMark(value, version) {
    if (version === 1) { return Number.isSafeInteger(value) && /** @type {number} */ (value) >= 0 ? String(value) : null; }
    return typeof value === 'string' && STORED_MARK.test(value) ? value : null;
}

/**
 * @typedef {object} ContributeStorage
 * @property {(key: string) => Promise<Record<string, unknown>>} get
 * @property {(items: Record<string, unknown>) => Promise<void>} set
 */

/**
 * The stored marker. One rule for an unknown version (a newer build, then a rollback; a shared profile) and a broken
 * container (not an object, `videos` not an array): null — unreadable, never to be overwritten. Inside a readable
 * container, entries and marks that do not parse are dropped (and not written back).
 * @param {unknown} value
 * @returns {?Marks} Empty when nothing is stored; null when what is stored cannot be read.
 */
function parseStored(value) {
    /** @type {Marks} */
    const marks = new Map();
    if (typeof value === 'undefined' || value === null) { return marks; }
    if (typeof value !== 'object') { return null; }
    const {v, videos} = /** @type {{v?: unknown, videos?: unknown}} */ (value);
    if ((v !== 1 && v !== STORED_VERSION) || !Array.isArray(videos)) { return null; }
    for (const entry of videos.slice(-FLIB_YT_CONTRIBUTED_MAX_VIDEOS)) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !STORED_VIDEO_ID.test(entry[0]) || !Array.isArray(entry[1])) { continue; }
        /** @type {string[]} */
        const list = [];
        for (const item of /** @type {unknown[]} */ (entry[1])) {
            const mark = readMark(item, v);
            if (mark !== null) { list.push(mark); }
        }
        const set = new Set(list.slice(-FLIB_YT_CONTRIBUTED_MAX_MARKS));
        if (set.size > 0) {
            marks.delete(entry[0]);
            marks.set(entry[0], set);
        }
    }
    return marks;
}

/**
 * Adds marks, moving the video to the fresh end and evicting past the caps.
 * @param {Marks} marks
 * @param {string} videoId
 * @param {string[]} added
 */
function addMarks(marks, videoId, added) {
    const set = marks.get(videoId) ?? new Set();
    marks.delete(videoId);
    for (const mark of added) { set.add(mark); }
    while (set.size > FLIB_YT_CONTRIBUTED_MAX_MARKS) { set.delete(/** @type {string} */ (set.values().next().value)); }
    marks.set(videoId, set);
    while (marks.size > FLIB_YT_CONTRIBUTED_MAX_VIDEOS) { marks.delete(/** @type {string} */ (marks.keys().next().value)); }
}

export class FlibYoutubeContribute {
    /**
     * @param {object} details
     * @param {(videoId: string, cues: ContributionCue[]) => Promise<void>} details.post The gateway call
     *   (FlibGatewayClient.contributeSubtitles with the personal key).
     * @param {ContributeStorage} details.storage chrome.storage.local.
     * @param {{log: (message: unknown, ...rest: unknown[]) => void}} details.log
     */
    constructor({post, storage, log}) {
        /** @type {(videoId: string, cues: ContributionCue[]) => Promise<void>} */
        this._post = post;
        /** @type {ContributeStorage} */
        this._storage = storage;
        /** @type {{log: (message: unknown, ...rest: unknown[]) => void}} */
        this._log = log;
        /** @type {Marks} */
        this._persisted = new Map();
        /** @type {Marks} */
        this._memoryOnly = new Map();
        /** @type {?Promise<boolean>} The storage read; null until the first one or after a failed one. */
        this._loading = null;
        /** @type {Set<string>} */
        this._inFlight = new Set();
        /** @type {boolean} */
        this._stopped = false;
        /** @type {Promise<void>} Storage writes, one after another. */
        this._saving = Promise.resolve();
    }

    /**
     * One contribution of a press. Never rejects; the caller does not wait for it.
     * @param {string} videoId Already validated (VIDEO_ID_PATTERN).
     * @param {ContributionCue[]} cues Already validated: integers, from_ms < to_ms, non-empty ru.
     * @param {{persist: boolean}} options `persist` false (incognito): marks stay in memory.
     * @returns {Promise<void>}
     */
    async contribute(videoId, cues, {persist}) {
        if (this._stopped) { return; }
        /** @type {ContributionCue[]} */
        const fresh = [];
        /** @type {string[]} */
        const reserved = [];
        for (const cue of cues) {
            const key = `${videoId}:${markOf(cue)}`;
            if (this._inFlight.has(key) || this._isMarked(videoId, cue)) { continue; }
            this._inFlight.add(key);
            reserved.push(key);
            fresh.push(cue);
        }
        if (fresh.length === 0) { return; }
        try {
            const loaded = await this._load();
            const toSend = fresh.filter((cue) => !this._isMarked(videoId, cue));
            if (toSend.length === 0 || this._stopped) { return; }
            try {
                await this._post(videoId, toSend);
            } catch (e) {
                const code = getFlibErrorCode(e) ?? 'flib_service_unavailable';
                const data = typeof e === 'object' && e !== null ? /** @type {{data?: {status?: unknown}}} */ (e).data : void 0;
                const status = typeof data?.status === 'number' ? data.status : null;
                if (status === 403 || status === 404) { this._stopped = true; }
                this._log.log('[flib-youtube] contribute:', code, status);
                return;
            }
            const sent = toSend.map(markOf);
            if (persist && loaded) {
                addMarks(this._persisted, videoId, sent);
                this._save();
            } else {
                addMarks(this._memoryOnly, videoId, sent);
            }
        } finally {
            for (const key of reserved) { this._inFlight.delete(key); }
        }
    }

    /**
     * Sent before: its `from_ms:to_ms`, or its `from_ms` alone (a v1 mark).
     * @param {string} videoId
     * @param {ContributionCue} cue
     * @returns {boolean}
     */
    _isMarked(videoId, cue) {
        const mark = markOf(cue);
        const legacy = String(cue.from_ms);
        for (const marks of [this._persisted, this._memoryOnly]) {
            const set = marks.get(videoId);
            if (set !== void 0 && (set.has(mark) || set.has(legacy))) { return true; }
        }
        return false;
    }

    /**
     * Reads the stored marker into `_persisted` once per service worker life.
     * @returns {Promise<boolean>} false: the read failed (retried by the next contribution).
     */
    async _load() {
        if (this._loading === null) {
            this._loading = (async () => {
                try {
                    const items = await this._storage.get(FLIB_YT_CONTRIBUTED_KEY);
                    const stored = parseStored(items?.[FLIB_YT_CONTRIBUTED_KEY]);
                    if (stored === null) {
                        // Kept as false for this worker's life: the marks go to memory and the key is never written.
                        this._log.log('[flib-youtube] contribute:', 'storage_unreadable');
                        return false;
                    }
                    for (const [videoId, set] of stored) { addMarks(this._persisted, videoId, [...set]); }
                    return true;
                } catch (_) {
                    this._log.log('[flib-youtube] contribute:', 'storage_read_failed');
                    this._loading = null;
                    return false;
                }
            })();
        }
        return await this._loading;
    }

    /** Writes `_persisted` (the whole marker) after the writes before it; a failure is only logged. */
    _save() {
        this._saving = this._saving.then(async () => {
            try {
                await this._storage.set({[FLIB_YT_CONTRIBUTED_KEY]: {v: STORED_VERSION, videos: [...this._persisted].map(([videoId, set]) => [videoId, [...set]])}});
            } catch (_) {
                this._log.log('[flib-youtube] contribute:', 'storage_write_failed');
            }
        });
    }
}
