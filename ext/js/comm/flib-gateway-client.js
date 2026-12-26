/*
 * Copyright (C) 2026  Flib-club Authors (fork of Yomitan)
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

import {Uint8ArrayReader, Uint8ArrayWriter, ZipWriter} from '../../lib/zip.js';
import {anyAbortSignal, createTimeoutSignal} from '../core/abort-signal-util.js';
import {ExtensionError} from '../core/extension-error.js';
import {parseJson} from '../core/json.js';
import {ttsText} from '../data/flib-enrich.js';
import {parseKeyAccess} from '../data/flib-key-access.js';
import {FLIB_POS_MODEL, buildPosRequestBody, buildPosTranslateRequestBody, buildTranslateRequestBody, parsePosAnswer, parsePosTranslateAnswer, parseTranslateAnswer} from '../data/flib-pos.js';
import {SENSE_TIMEOUT_MS, parseSenseAnswer} from '../data/flib-sense-request.js';
import {isLocalGatewayHost, normalizeFlibPersonalKey, resolveFlibGatewayBase} from '../data/flib-service-config.js';
import {capCodePoints} from '../data/string-util.js';

/*
 * Клиент шлюза Flib (cache.flib.club) для сервис-воркера.
 *
 * Все ошибки — ExtensionError с `message === data.code` и `data = {code, status}`:
 * `data` переживает сериализацию через сообщения (ExtensionError.serialize),
 * а голое свойство `code` — нет.
 *
 * Коды: flib_key_missing, flib_key_invalid, flib_rate_limited,
 * flib_service_unavailable, flib_network, flib_aborted, flib_bad_request,
 * flib_bad_response, flib_http_error, flib_forbidden (403 без кода в теле),
 * <код из тела 403> (examples_forbidden, examples_quota_exhausted, demo_*…),
 * flib_word_empty, flib_word_too_long, flib_upload_failed, flib_job_failed,
 * flib_job_timeout, flib_clip_not_ready, flib_clip_too_large, flib_timeout
 * (собственный таймаут запроса; внутри опроса задания он транзиентный).
 * Только getKeyAccess: flib_key_revoked, flib_key_expired, flib_key_access_unsupported.
 */

const WORD_MAX_CODE_POINTS = 80;

/** Review M2: потолок слов в одном задании word_examples. */
export const WORD_EXAMPLES_MAX_WORDS = 10;

/** M3: бюджет задания считается от начала create, а не от первого опроса. */
const DEFAULT_JOB_BUDGET_MS = 240000;
/** H2: потолок одного запроса — иначе зависший fetch переживает любой бюджет. */
const DEFAULT_REQUEST_TIMEOUT_MS = 20000;

/** Голос и модель озвучки — как у Flibooster (anki_conf config.go:1188, tts.go:19). */
const FLIB_TTS_VOICE_ID = 'HCfhOrkFKTGCSl4c8rjs';
const FLIB_TTS_MODEL_ID = 'eleven_multilingual_v2';
/** Клип — видео до десятков МБ, ему нужно больше времени. */
const DEFAULT_CLIP_TIMEOUT_MS = 60000;
/** Ответ /v1/me/access — единицы КБ; больше читать незачем. */
const KEY_ACCESS_MAX_BYTES = 64 * 1024;
/** Остальные ответы JSON: самый большой пакет примеров — сотни КБ. */
const JSON_MAX_BYTES = 4 * 1024 * 1024;
/** Озвучка: фраза в 1000 знаков — около 1–2 МБ mp3. */
const SPEECH_MAX_BYTES = 10 * 1024 * 1024;
const EXAMPLE_KINDS = new Set(['youtube', 'film', 'any']);
const DEFAULT_EXAMPLES_LIMIT = 6;
const DEFAULT_PER_WORD = 3;
/** Первые опросы чаще: короткое задание не должно ждать лишние 3 с. */
const FAST_POLL_MS = 1500;
const FAST_POLL_COUNT = 4;
const SLOW_POLL_MS = 3000;
/**
 * Статусы клипа на шлюзе. `concatenating` — склейка сегментов после скачивания
 * (puzzle_movies_clips_worker.go), держится секунды на свежем клипе; без него
 * опрос рвался на flib_bad_response посреди нарезки.
 */
const CLIP_STATUSES = new Set(['queued', 'downloading', 'concatenating', 'ready', 'failed']);
/** Коды из тела 403 пробрасываются только в этом виде — сырой текст в код не попадает. */
const ERROR_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
/** id клипа подставляется в путь: только то, что не может его сломать. */
const CLIP_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Тот же формат, что у YouTube-санитайзера в display/gateway-examples-util.js. */
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** The gateway's ceiling of one subtitle contribution (POST /v1/youtube/subtitles/contribute). */
export const SUBTITLE_CONTRIBUTE_MAX_CUES = 5000;

const BATCH_MAX_TARGETS = 30;
const BATCH_MAX_LIMIT = 5;
const EXCLUDE_VIDEO_IDS_MAX = 1000;
const UNDERSTANDABLE_MAX_HITS = 3;
/** job_id of «понятные видео» (K10): it goes into a URL path and into the backend's owner map. */
const UNDERSTANDABLE_JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_POLL_AFTER_MS = 2000;
/** Потолки текстов и времени примеров: ответ на мегабайты или время «1e300» не должны вешать окно. */
const EXAMPLE_TEXT_MAX_CODE_POINTS = 2000;
const EXAMPLE_TITLE_MAX_CODE_POINTS = 300;
const EXAMPLE_TIME_MAX_MS = 1e9;
const IMDB_URL_PREFIX = 'https://www.imdb.com/title/';

/**
 * @param {string} code
 * @param {?number} [status]
 * @param {Record<string, unknown>} [extra]
 * @returns {ExtensionError}
 */
export function createFlibError(code, status = null, extra = {}) {
    const error = new ExtensionError(code);
    error.data = {...extra, code, status};
    return error;
}

/**
 * @param {unknown} error
 * @returns {?string}
 */
export function getFlibErrorCode(error) {
    if (!(error instanceof ExtensionError)) { return null; }
    const data = /** @type {{code?: unknown}} */ (error.data ?? {});
    return typeof data.code === 'string' ? data.code : null;
}

const ROUTE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Retry-After в целых секундах, зажатых в [1, 3600]; не число → null.
 * @param {?string} value
 * @returns {?number}
 */
function parseRetryAfter(value) {
    if (value === null || !/^\s*\d+\s*$/.test(value)) { return null; }
    return Math.min(3600, Math.max(1, Number.parseInt(value, 10)));
}

/**
 * @param {unknown} value
 * @returns {?Record<string, unknown>}
 */
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ?
        /** @type {Record<string, unknown>} */ (value) :
        null;
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyString(value) {
    return typeof value === 'string' && value !== '';
}

/**
 * Значение «число или null»; `undefined` (поля нет) тоже null.
 * @param {unknown} value
 * @returns {number | null | undefined} undefined — значение есть, но не годится.
 */
function numberOrNull(value) {
    if (value === null || typeof value === 'undefined') { return null; }
    return isFiniteNumber(value) ? value : void 0;
}

/**
 * @param {unknown} value
 * @returns {string | null | undefined} undefined — значение есть, но не годится.
 */
function stringOrNull(value) {
    if (value === null || typeof value === 'undefined') { return null; }
    return typeof value === 'string' ? value : void 0;
}

/**
 * @param {unknown} value
 * @returns {?string}
 */
function httpUrlOrNull(value) {
    if (typeof value !== 'string') { return null; }
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || url.protocol === 'http:') ? value : null;
    } catch (e) {
        return null;
    }
}

/**
 * Presigned-адрес загрузки: https, а открытый http — только на эту машину (H3).
 * @param {unknown} value
 * @returns {?string}
 */
function secureUrlOrNull(value) {
    if (typeof value !== 'string') { return null; }
    try {
        const url = new URL(value);
        if (url.protocol === 'https:') { return value; }
        return (url.protocol === 'http:' && isLocalGatewayHost(url.hostname)) ? value : null;
    } catch (e) {
        return null;
    }
}

/**
 * Целое в [min, max]; нечисло → fallback.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampInt(value, min, max, fallback) {
    if (!isFiniteNumber(value)) { return fallback; }
    return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * Проверка запроса word_examples — общая для бэкенда (сообщение со страницы)
 * и клиента (review M2): 1..10 непустых строк, каждая ≤ 80 кодовых точек;
 * perWord зажимается в 1..10 (по умолчанию 3).
 * @param {unknown} words
 * @param {unknown} perWord
 * @returns {{words: string[], perWord: number}}
 * @throws {ExtensionError} flib_bad_request, flib_word_too_long
 */
export function normalizeWordExamplesRequest(words, perWord) {
    if (!Array.isArray(words) || words.length === 0 || words.length > WORD_EXAMPLES_MAX_WORDS) { throw createFlibError('flib_bad_request'); }
    /** @type {string[]} */
    const clean = [];
    for (const word of /** @type {unknown[]} */ (words)) {
        if (typeof word !== 'string') { throw createFlibError('flib_bad_request'); }
        const trimmed = word.trim();
        if (trimmed === '') { throw createFlibError('flib_bad_request'); }
        if ([...trimmed].length > WORD_MAX_CODE_POINTS) { throw createFlibError('flib_word_too_long'); }
        clean.push(trimmed);
    }
    return {words: clean, perWord: clampInt(perWord, 1, 10, DEFAULT_PER_WORD)};
}

/**
 * @param {?AbortSignal | undefined} signal
 * @throws {ExtensionError}
 */
function throwIfAborted(signal) {
    if (signal?.aborted) { throw createFlibError('flib_aborted'); }
}

/**
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
function defaultSleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(createFlibError('flib_aborted'));
            return;
        }
        /** @type {() => void} */
        const onAbort = () => {
            clearTimeout(timer);
            reject(createFlibError('flib_aborted'));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, {once: true});
    });
}

/**
 * base64 без `String.fromCharCode(...bytes)` на весь буфер (на десятках МБ
 * это переполняет стек аргументов) и без посимвольной склейки.
 * @param {ArrayBuffer} arrayBuffer
 * @returns {string}
 */
export function encodeBase64Chunked(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const chunkSize = 0x8000;
    /** @type {string[]} */
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
        parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(''));
}

/**
 * Читает тело не дальше потолка; лишнее отменяется. Бросает только сбой чтения.
 * @param {ReadableStreamDefaultReader<Uint8Array>} reader
 * @param {number} maxBytes
 * @returns {Promise<{chunks: Uint8Array[], total: number, tooLarge: boolean}>} `total` — сколько успело прийти.
 */
async function readChunksLimited(reader, maxBytes) {
    /** @type {Uint8Array[]} */
    const chunks = [];
    let total = 0;
    for (;;) {
        const {done, value} = await reader.read();
        if (done) { break; }
        total += value.byteLength;
        if (total > maxBytes) {
            void reader.cancel().catch(() => {});
            return {chunks: [], total, tooLarge: true};
        }
        chunks.push(value);
    }
    return {chunks, total, tooLarge: false};
}

/**
 * @param {Uint8Array[]} chunks
 * @param {number} total
 * @returns {Uint8Array<ArrayBuffer>}
 */
function joinChunks(chunks, total) {
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return data;
}

/**
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<?Uint8Array<ArrayBuffer>>} null — тело больше потолка. Бросает только сбой чтения.
 */
async function readResponseLimited(response, maxBytes) {
    const {body} = response;
    if (body === null) { return new Uint8Array(0); }
    if (Number.parseInt(response.headers.get('Content-Length') ?? '', 10) > maxBytes) {
        void body.cancel().catch(() => {});
        return null;
    }
    const {chunks, total, tooLarge} = await readChunksLimited(body.getReader(), maxBytes);
    return tooLarge ? null : joinChunks(chunks, total);
}

/**
 * @param {Response} response
 * @returns {Promise<unknown>}
 * @throws {Error} flib_bad_response — тело больше {@link JSON_MAX_BYTES}; сбой чтения или разбора — как есть.
 */
async function readJsonLimited(response) {
    const bytes = await readResponseLimited(response, JSON_MAX_BYTES);
    if (bytes === null) { throw createFlibError('flib_bad_response', response.status, {reason: 'too_large'}); }
    return parseJson(new TextDecoder().decode(bytes));
}

/**
 * @param {string} text Тело 401 без пробелов по краям.
 * @returns {boolean}
 */
function isGatewayUnknownKeyBody(text) {
    if (text === 'unknown API key' || text === 'invalid API key format') { return true; }
    try {
        const body = asRecord(parseJson(text));
        return body !== null && body.error === 'unauthorized';
    } catch (e) {
        return false;
    }
}

/**
 * Код ошибки `GET /v1/me/access` по статусу.
 *
 * ⚠️ Не `_createHttpError`: 401/403 здесь — обычный текст, а он такие тела
 * отбрасывает. Всё непонятное — «сервер недоступен», никогда «ключ неверный»:
 * 401 отдаёт и чужой прокси, поэтому верится только телу шлюза
 * (auth/middleware.go, key_access_self_handler.go).
 * @param {number} status
 * @param {?string} text Тело 401/403 (`null` — нет или длиннее потолка); прочие статусы тела не читают.
 * @returns {string}
 */
function getKeyAccessErrorCode(status, text) {
    switch (status) {
        case 401: return text !== null && isGatewayUnknownKeyBody(text.trim()) ? 'flib_key_invalid' : 'flib_service_unavailable';
        case 403:
            switch (text?.trim()) {
                case 'API key revoked': return 'flib_key_revoked';
                case 'API key expired': return 'flib_key_expired';
                default: return 'flib_service_unavailable';
            }
        case 404:
        case 405:
            return 'flib_key_access_unsupported';
        default: return 'flib_service_unavailable';
    }
}

/**
 * Время примера: как `numberOrNull`, а отрицательное и больше 10^9 мс — null.
 * @param {unknown} value
 * @returns {number | null | undefined} undefined — значение есть, но не годится.
 */
function exampleTimeOrNull(value) {
    const time = numberOrNull(value);
    return typeof time === 'number' && (time < 0 || time > EXAMPLE_TIME_MAX_MS) ? null : time;
}

/**
 * @param {unknown} value
 * @returns {?string}
 */
function exampleTitleOrNull(value) {
    return typeof value === 'string' ? capCodePoints(value, EXAMPLE_TITLE_MAX_CODE_POINTS) : null;
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').ExampleItem}
 */
function sanitizeExampleItem(value) {
    const item = asRecord(value);
    if (item === null) { return null; }
    const {source, ref} = item;
    if (!isNonEmptyString(source) || !isNonEmptyString(ref)) { return null; }
    const startMs = exampleTimeOrNull(item.start_ms);
    const endMs = exampleTimeOrNull(item.end_ms);
    const textEn = stringOrNull(item.text_en);
    const textRu = stringOrNull(item.text_ru);
    const thumbnailUrl = stringOrNull(item.thumbnail_url);
    if (
        typeof startMs === 'undefined' || typeof endMs === 'undefined' ||
        typeof textEn === 'undefined' || typeof textRu === 'undefined' ||
        typeof thumbnailUrl === 'undefined'
    ) {
        return null;
    }
    return {
        source,
        ref,
        start_ms: startMs,
        end_ms: endMs,
        text_en: textEn === null ? null : capCodePoints(textEn, EXAMPLE_TEXT_MAX_CODE_POINTS),
        text_ru: textRu,
        thumbnail_url: thumbnailUrl === null ? null : httpUrlOrNull(thumbnailUrl),
    };
}

/**
 * @param {unknown} value
 * @returns {?number} число в [0, 1] или null.
 */
function shareOrNull(value) {
    return isFiniteNumber(value) && value >= 0 && value <= 1 ? value : null;
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').ExamplesBatchItem}
 */
function sanitizeBatchItem(value) {
    const base = sanitizeExampleItem(value);
    if (base === null || !VIDEO_ID_PATTERN.test(base.ref)) { return null; }
    const raw = /** @type {Record<string, unknown>} */ (value);
    const fragment = asRecord(raw.fragment);
    return {
        ...base,
        title: exampleTitleOrNull(raw.title),
        channel: typeof raw.channel === 'string' ? raw.channel : null,
        fragment: fragment === null ? null : {start_ms: exampleTimeOrNull(fragment.start_ms) ?? null, end_ms: exampleTimeOrNull(fragment.end_ms) ?? null},
        known_share: shareOrNull(raw.known_share),
    };
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').UnderstandableItem}
 */
function sanitizeUnderstandableItem(value) {
    const item = asRecord(value);
    if (item === null || typeof item.video_id !== 'string' || !VIDEO_ID_PATTERN.test(item.video_id)) { return null; }
    /** @type {import('flib-gateway').UnderstandableHit[]} */
    const hits = [];
    if (Array.isArray(item.target_hits)) {
        for (const hitValue of /** @type {unknown[]} */ (item.target_hits)) {
            const hit = asRecord(hitValue);
            if (hit === null || typeof hit.text_en !== 'string') { continue; }
            const fromMs = exampleTimeOrNull(hit.from_ms);
            const toMs = exampleTimeOrNull(hit.to_ms);
            if (typeof fromMs !== 'number' || typeof toMs !== 'number') { continue; }
            hits.push({from_ms: fromMs, to_ms: toMs, text_en: capCodePoints(hit.text_en, EXAMPLE_TEXT_MAX_CODE_POINTS)});
            if (hits.length >= UNDERSTANDABLE_MAX_HITS) { break; }
        }
    }
    return {
        video_id: item.video_id,
        title: exampleTitleOrNull(item.title),
        channel_id: typeof item.channel_id === 'string' ? item.channel_id : null,
        duration_s: isFiniteNumber(item.duration_s) && item.duration_s >= 0 && item.duration_s * 1000 <= EXAMPLE_TIME_MAX_MS ? item.duration_s : null,
        coverage: shareOrNull(item.coverage),
        target_hits: hits,
        target_hits_unavailable: item.target_hits_unavailable === true,
    };
}

/**
 * Общая часть результата цели: index/text/mode/empty_reason + сырой массив items.
 * @param {unknown} value
 * @returns {?{index: number, text: string, mode: string, rawItems: unknown[], empty_reason: ?string}}
 */
function parseTargetResult(value) {
    const result = asRecord(value);
    if (result === null || !isFiniteNumber(result.index)) { return null; }
    return {
        index: result.index,
        text: typeof result.text === 'string' ? result.text : '',
        mode: typeof result.mode === 'string' ? result.mode : '',
        rawItems: Array.isArray(result.items) ? /** @type {unknown[]} */ (result.items) : [],
        empty_reason: typeof result.empty_reason === 'string' ? result.empty_reason : null,
    };
}

/**
 * @param {unknown} targets
 * @returns {import('flib-gateway').ExamplesBatchTarget[]}
 * @throws {ExtensionError} flib_bad_request
 */
function validateBatchTargets(targets) {
    if (!Array.isArray(targets) || targets.length === 0 || targets.length > BATCH_MAX_TARGETS) { throw createFlibError('flib_bad_request'); }
    return targets.map((value) => {
        const target = asRecord(value);
        if (target === null || typeof target.text !== 'string' || (target.mode !== 'lemma' && target.mode !== 'quote')) { throw createFlibError('flib_bad_request'); }
        return {text: target.text, mode: target.mode};
    });
}

/**
 * Коды осей батча/«понятных»: общий `_createHttpError` их не различает (403 берёт только
 * `error`, 404/409 — обобщает), поэтому причина перекладывается здесь. Его switch не трогаем:
 * на нём держатся TTS/LLM и flib-events-sender.
 * @param {unknown} error
 * @returns {unknown}
 */
function remapAxisError(error) {
    if (!(error instanceof ExtensionError)) { return error; }
    const data = /** @type {Record<string, unknown>} */ (error.data ?? {});
    const {status} = data;
    const detail = typeof data.bodyCode === 'string' ? data.bodyCode : (typeof data.reason === 'string' ? data.reason : null);
    switch (status) {
        case 403: return createFlibError(detail ?? 'flib_forbidden', 403, data);
        case 409: return createFlibError(detail ?? 'flib_http_error', 409, data);
        case 404: return createFlibError(detail === 'job_not_found' ? 'flib_job_not_found' : 'flib_axis_off', 404, data);
        default: return error;
    }
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').WordExampleClip}
 */
function sanitizeWordExampleClip(value) {
    const clip = asRecord(value);
    if (clip === null || !isFiniteNumber(clip.order_index) || !Array.isArray(clip.subs)) { return null; }
    /** @type {import('flib-gateway').WordExampleSub[]} */
    const subs = [];
    for (const subValue of /** @type {unknown[]} */ (clip.subs)) {
        const sub = asRecord(subValue);
        if (sub === null) { continue; }
        const {rel_start_ms: relStartMs, rel_end_ms: relEndMs, text} = sub;
        if (!isFiniteNumber(relStartMs) || !isFiniteNumber(relEndMs) || typeof text !== 'string') { continue; }
        subs.push({rel_start_ms: relStartMs, rel_end_ms: relEndMs, text});
    }
    const difficulty = clip.difficulty;
    return {
        order_index: clip.order_index,
        subs,
        trim_duration_sec: numberOrNull(clip.trim_duration_sec) ?? null,
        year: numberOrNull(clip.year) ?? null,
        cefr: stringOrNull(clip.cefr) ?? null,
        difficulty: (isFiniteNumber(difficulty) || typeof difficulty === 'string') ? difficulty : null,
    };
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').WordExampleSet}
 */
function sanitizeWordExampleSet(value) {
    const set = asRecord(value);
    if (set === null || typeof set.word !== 'string') { return null; }
    /** @type {import('flib-gateway').WordExampleClip[]} */
    const clips = [];
    if (Array.isArray(set.clips)) {
        for (const clipValue of /** @type {unknown[]} */ (set.clips)) {
            const clip = sanitizeWordExampleClip(clipValue);
            if (clip !== null) { clips.push(clip); }
        }
    }
    const matchedForms = Array.isArray(set.matched_forms) ?
        /** @type {unknown[]} */ (set.matched_forms).filter((form) => typeof form === 'string') :
        [];
    return {
        word: set.word,
        lemma: typeof set.lemma === 'string' ? set.lemma : '',
        token: isNonEmptyString(set.token) ? set.token : null,
        clips,
        matched_forms: /** @type {string[]} */ (matchedForms),
        empty_reason: stringOrNull(set.empty_reason) ?? null,
    };
}

/**
 * @param {unknown} value
 * @returns {import('flib-gateway').ClipSource | undefined}
 */
function sanitizeClipSource(value) {
    const source = asRecord(value);
    if (source === null) { return void 0; }
    /** @type {import('flib-gateway').ClipSource} */
    const result = {};
    if (isNonEmptyString(source.title)) { result.title = source.title; }
    if (isNonEmptyString(source.title_ru)) { result.title_ru = source.title_ru; }
    if (Number.isInteger(source.year)) { result.year = /** @type {number} */ (source.year); }
    if (Number.isInteger(source.media_type)) { result.media_type = /** @type {number} */ (source.media_type); }
    if (Number.isInteger(source.season)) { result.season = /** @type {number} */ (source.season); }
    if (Number.isInteger(source.episode)) { result.episode = /** @type {number} */ (source.episode); }
    if (typeof source.imdb_id === 'string' && /^tt\d{1,12}$/.test(source.imdb_id)) { result.imdb_id = source.imdb_id; }
    // ⚠️ Ссылка уйдёт в интерфейс кликабельной: только IMDb, только https.
    if (typeof source.imdb_url === 'string' && source.imdb_url.startsWith(IMDB_URL_PREFIX)) { result.imdb_url = source.imdb_url; }
    return Object.keys(result).length > 0 ? result : void 0;
}

/**
 * @param {unknown} value
 * @returns {?import('flib-gateway').ClipStatus}
 */
function asClipStatus(value) {
    return typeof value === 'string' && CLIP_STATUSES.has(value) ?
        /** @type {import('flib-gateway').ClipStatus} */ (value) :
        null;
}

/**
 * @typedef {object} RequestOptions
 * @property {unknown} [body] JSON-тело.
 * @property {AbortSignal} [signal] Отмена вызывающим.
 * @property {number} [timeoutMs] Потолок этого запроса.
 * @property {import('flib-secret-store').FlibSecrets} [secrets] Снимок ключа и адреса вместо `getKey`/`getBase`.
 */

export class FlibGatewayClient {
    /**
     * @param {import('flib-gateway').GatewayClientDetails} details
     */
    constructor({fetch, getBase, getKey, now, sleep, requestTimeoutMs, clipTimeoutMs, timeoutSignal}) {
        /** @type {typeof fetch} */
        this._fetch = fetch;
        /** @type {() => (string | Promise<string>)} */
        this._getBase = getBase;
        /** @type {() => (string | Promise<string>)} */
        this._getKey = getKey;
        /** @type {() => number} */
        this._now = now ?? (() => Date.now());
        /** @type {(ms: number, signal?: AbortSignal) => Promise<void>} */
        this._sleep = sleep ?? defaultSleep;
        /** @type {number} */
        this._requestTimeoutMs = requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
        /** @type {number} */
        this._clipTimeoutMs = clipTimeoutMs ?? DEFAULT_CLIP_TIMEOUT_MS;
        /** @type {(ms: number) => AbortSignal} */
        this._timeoutSignal = timeoutSignal ?? createTimeoutSignal;
    }

    /**
     * Текущий route_id игрока или null, если маршрут не начат.
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<?string>}
     */
    async getRouteId({signal} = {}) {
        const body = asRecord(await this._requestJson('GET', '/v1/route/state', {signal}));
        if (body === null) { throw createFlibError('flib_bad_response', 200); }
        const id = body.route_id;
        if (typeof id === 'undefined' || id === null) { return null; }
        if (typeof id !== 'string' || !ROUTE_ID_PATTERN.test(id)) { throw createFlibError('flib_bad_response', 200); }
        return id;
    }

    /**
     * Сырое тело `GET /v1/route/state` (разбирает вызывающий).
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<unknown>}
     */
    async getRouteState({signal} = {}) {
        return await this._requestJson('GET', '/v1/route/state', {signal});
    }

    /**
     * Пакет внешних событий. По HTTP-статусам не бросает: любой не-2xx — результат `kind: 'http'`.
     * Бросает только flib_key_missing / flib_key_invalid / flib_network / flib_timeout (и flib_aborted).
     * @param {string} routeId
     * @param {import('flib-events').FlibWireEvent[]} events
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').ExternalEventsResult>}
     */
    async postExternalEvents(routeId, events, {signal} = {}) {
        const {response, timeout} = await this._fetchWithKey('POST', '/v1/route/external-events', {body: {route_id: routeId, events}, signal});
        const {status} = response;
        /** @type {unknown} */
        let parsed = null;
        let isJson = true;
        try {
            parsed = await readJsonLimited(response);
        } catch (e) {
            if (signal?.aborted || timeout.aborted) { throw this._createTransportError(e, signal, timeout); }
            isJson = false;
        }
        const body = asRecord(parsed);
        if (response.ok) {
            if (body !== null && isFiniteNumber(body.accepted) && isFiniteNumber(body.duplicates)) {
                const rejected = Array.isArray(body.rejected) ? body.rejected : [];
                /** @type {string[]} */
                const rejectedIds = [];
                for (const item of rejected) {
                    const eventId = asRecord(item)?.event_id;
                    if (typeof eventId === 'string') { rejectedIds.push(eventId); }
                }
                return {kind: 'ok', accepted: body.accepted, duplicates: body.duplicates, rejectedIds};
            }
            return {kind: 'http', status, error: 'bad_response', routeId: null, retryAfterSec: null};
        }
        /** @type {?string} */
        let code = null;
        if (isJson && body !== null) {
            if (typeof body.code === 'string') {
                code = body.code;
            } else if (typeof body.error === 'string') {
                code = body.error;
            }
        }
        const bodyRoute = body !== null && typeof body.route_id === 'string' && ROUTE_ID_PATTERN.test(body.route_id) ? body.route_id : null;
        return {kind: 'http', status, error: code, routeId: bodyRoute, retryAfterSec: parseRetryAfter(response.headers.get('Retry-After'))};
    }

    /**
     * Права и расход ключа.
     * @param {{signal?: AbortSignal, secrets?: import('flib-secret-store').FlibSecrets}} [options] `secrets` — снимок, с которым уйдёт запрос.
     * @returns {Promise<import('flib-gateway').KeyAccess>}
     * @throws {ExtensionError} flib_key_missing, flib_key_invalid, flib_key_revoked, flib_key_expired,
     *   flib_key_access_unsupported, flib_service_unavailable, flib_network, flib_timeout, flib_aborted
     */
    async getKeyAccess({signal, secrets} = {}) {
        const {response, timeout} = await this._fetchWithKey('GET', '/v1/me/access', {signal, secrets});
        const {status} = response;
        if (!response.ok && status !== 401 && status !== 403) {
            void response.body?.cancel().catch(() => {});
            throw createFlibError(getKeyAccessErrorCode(status, null), status);
        }
        /** @type {?string} */
        let text = null;
        if (response.body !== null) {
            const reader = response.body.getReader();
            let read;
            try {
                read = await readChunksLimited(reader, KEY_ACCESS_MAX_BYTES);
            } catch (e) {
                throw this._createTransportError(e, signal, timeout);
            }
            if (!read.tooLarge) { text = new TextDecoder().decode(joinChunks(read.chunks, read.total)); }
        }
        if (!response.ok) { throw createFlibError(getKeyAccessErrorCode(status, text), status); }
        /** @type {unknown} */
        let body = null;
        try {
            body = text === null ? null : parseJson(text);
        } catch (e) {
            // Не JSON — чужой сервер, как и JSON другого вида.
        }
        const access = parseKeyAccess(body);
        if (access === null) { throw createFlibError('flib_key_access_unsupported', status); }
        return access;
    }

    /**
     * @param {string} word
     * @param {import('flib-gateway').ExamplesOptions} [options]
     * @returns {Promise<import('flib-gateway').ExamplesResponse>}
     */
    async getExamples(word, {kind = 'youtube', limit = DEFAULT_EXAMPLES_LIMIT, signal} = {}) {
        const trimmed = typeof word === 'string' ? word.trim() : '';
        if (trimmed === '') { throw createFlibError('flib_word_empty'); }
        if ([...trimmed].length > WORD_MAX_CODE_POINTS) { throw createFlibError('flib_word_too_long'); }
        if (!EXAMPLE_KINDS.has(kind)) { throw createFlibError('flib_bad_request'); }
        const requestBody = {word: trimmed, kind, limit: clampInt(limit, 1, 10, DEFAULT_EXAMPLES_LIMIT)};
        const body = asRecord(await this._requestJson('POST', '/v1/examples', {body: requestBody, signal}));
        if (body === null || !Array.isArray(body.items)) { throw createFlibError('flib_bad_response', 200); }
        /** @type {import('flib-gateway').ExampleItem[]} */
        const items = [];
        for (const value of /** @type {unknown[]} */ (body.items)) {
            const item = sanitizeExampleItem(value);
            if (item !== null) { items.push(item); }
        }
        let emptyReason = items.length > 0 ? null : (stringOrNull(body.empty_reason) ?? null);
        // Шлюз прислал элементы, а годных нет — та же ситуация, что его собственная
        // причина no_usable_examples; не выдаём пустоту без причины.
        if (items.length === 0 && emptyReason === null) { emptyReason = 'no_usable_examples'; }
        return {
            word: typeof body.word === 'string' ? body.word : trimmed,
            items,
            empty_reason: emptyReason,
        };
    }

    /**
     * Пачка целей: примеры YouTube с необязательным ранжированием по знакомым словам.
     * @param {{targets: import('flib-gateway').ExamplesBatchTarget[], limit?: number, rank?: 'plain'|'known'}} params
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').ExamplesBatchResponse>}
     */
    async examplesBatch({targets, limit = BATCH_MAX_LIMIT, rank = 'plain'}, {signal} = {}) {
        const cleanTargets = validateBatchTargets(targets);
        if (rank !== 'plain' && rank !== 'known') { throw createFlibError('flib_bad_request'); }
        const requestBody = {targets: cleanTargets, limit: clampInt(limit, 1, BATCH_MAX_LIMIT, BATCH_MAX_LIMIT), rank};
        const body = asRecord(await this._axisJson('POST', '/v1/examples/batch', {body: requestBody, signal}));
        if (body === null || !Array.isArray(body.results)) { throw createFlibError('flib_bad_response', 200); }
        /** @type {import('flib-gateway').ExamplesBatchResult[]} */
        const results = [];
        for (const value of /** @type {unknown[]} */ (body.results)) {
            // K10: never more results than targets asked, nor more items than the limit asked.
            if (results.length >= cleanTargets.length) { break; }
            const parsed = parseTargetResult(value);
            if (parsed === null) { continue; }
            /** @type {import('flib-gateway').ExamplesBatchItem[]} */
            const items = [];
            for (const raw of parsed.rawItems) {
                const item = sanitizeBatchItem(raw);
                if (item !== null) { items.push(item); }
                if (items.length >= requestBody.limit) { break; }
            }
            results.push({index: parsed.index, text: parsed.text, mode: parsed.mode, items, empty_reason: parsed.empty_reason});
        }
        const source = body.known_source;
        return {
            known_source: source === 'route' || source === 'pending' ? source : 'none',
            partial: body.partial === true,
            results,
        };
    }

    /**
     * Старт задания «понятные видео».
     * @param {{targets: import('flib-gateway').ExamplesBatchTarget[], limit?: number, excludeVideoIds?: string[]}} params
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').UnderstandableStartResult>}
     */
    async understandableStart({targets, limit = BATCH_MAX_LIMIT, excludeVideoIds = []}, {signal} = {}) {
        const cleanTargets = validateBatchTargets(targets);
        const exclude = [...new Set((Array.isArray(excludeVideoIds) ? excludeVideoIds : []).filter((v) => typeof v === 'string' && VIDEO_ID_PATTERN.test(v)))].slice(0, EXCLUDE_VIDEO_IDS_MAX);
        const requestBody = {targets: cleanTargets, limit: clampInt(limit, 1, BATCH_MAX_LIMIT, BATCH_MAX_LIMIT), exclude_video_ids: exclude};
        const body = asRecord(await this._axisJson('POST', '/v1/videos/understandable', {body: requestBody, signal}));
        if (body === null || typeof body.job_id !== 'string' || !UNDERSTANDABLE_JOB_ID_PATTERN.test(body.job_id)) { throw createFlibError('flib_bad_response', 202); }
        const pollAfter = body.poll_after_ms;
        return {jobId: body.job_id, pollAfterMs: isFiniteNumber(pollAfter) && pollAfter > 0 ? pollAfter : DEFAULT_POLL_AFTER_MS};
    }

    /**
     * @param {string} jobId
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').UnderstandableJob>}
     */
    async understandablePoll(jobId, {signal} = {}) {
        const body = asRecord(await this._axisJson('GET', this._understandablePath(jobId), {signal}));
        if (body === null || !isNonEmptyString(body.status)) { throw createFlibError('flib_bad_response', 200); }
        const error = asRecord(body.error);
        const errorCode = error !== null && typeof error.code === 'string' && ERROR_CODE_PATTERN.test(error.code) ? error.code : null;
        /** @type {?import('flib-gateway').UnderstandableResult[]} */
        let results = null;
        if (Array.isArray(body.results)) {
            results = [];
            for (const value of /** @type {unknown[]} */ (body.results)) {
                // K10: the poll does not know the start's targets/limit — cap at what any start may ask.
                if (results.length >= BATCH_MAX_TARGETS) { break; }
                const parsed = parseTargetResult(value);
                if (parsed === null) { continue; }
                /** @type {import('flib-gateway').UnderstandableItem[]} */
                const items = [];
                for (const raw of parsed.rawItems) {
                    const item = sanitizeUnderstandableItem(raw);
                    if (item !== null) { items.push(item); }
                    if (items.length >= BATCH_MAX_LIMIT) { break; }
                }
                results.push({index: parsed.index, text: parsed.text, mode: parsed.mode, items, empty_reason: parsed.empty_reason});
            }
        }
        return {status: body.status, partial: body.partial === true, errorCode, results};
    }

    /**
     * Отмена идемпотентна: уже неизвестное задание (404 job_not_found) не ошибка.
     * @param {string} jobId
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<void>}
     */
    async understandableCancel(jobId, {signal} = {}) {
        try {
            await this._axisJson('DELETE', this._understandablePath(jobId), {signal});
        } catch (e) {
            if (getFlibErrorCode(e) === 'flib_job_not_found') { return; }
            throw e;
        }
    }

    /**
     * @param {string} jobId
     * @returns {string}
     * @throws {ExtensionError} flib_bad_request
     */
    _understandablePath(jobId) {
        if (!isNonEmptyString(jobId)) { throw createFlibError('flib_bad_request'); }
        return `/v1/videos/understandable/${encodeURIComponent(jobId)}`;
    }

    /**
     * `_requestJson` с перекладкой кодов осей (см. {@link remapAxisError}).
     * @param {string} method
     * @param {string} path
     * @param {RequestOptions} options
     * @returns {Promise<unknown>}
     */
    async _axisJson(method, path, options) {
        try {
            return await this._requestJson(method, path, options);
        } catch (e) {
            throw remapAxisError(e);
        }
    }

    /**
     * Часть речи слова в предложении (кнопка «?»): общий OpenAI-прокси шлюза
     * с промптом pos_detect (flib-pos.js).
     *
     * ⚠️ Коды перекладываются ЗДЕСЬ, а не в общем `_createHttpError`: на нём
     * держатся примеры, а прокси отвечает в другом формате — 401/403 текстом,
     * 429 то строкой `quota_exhausted`, то объектом OpenAI.
     * @param {string} word
     * @param {string} sentence
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').PosResult>}
     * @throws {ExtensionError}
     */
    async detectPartOfSpeech(word, sentence, {signal} = {}) {
        const w = typeof word === 'string' ? word.trim() : '';
        const s = typeof sentence === 'string' ? sentence.trim() : '';
        if (w === '' || s === '') { throw createFlibError('flib_word_empty'); }
        const pos = parsePosAnswer(await this.chatJson(buildPosRequestBody(w, s), {signal}));
        if (pos === null) { throw createFlibError('llm_bad_answer', 200); }
        return {pos};
    }

    /**
     * Часть речи и русский перевод предложения одним запросом (кнопка «?»).
     * Каждая половина независима: бросает `llm_bad_answer` только когда нет обеих.
     * @param {string} word
     * @param {string} sentence
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').PosTranslationResult>}
     * @throws {ExtensionError}
     */
    async detectPartOfSpeechWithTranslation(word, sentence, {signal} = {}) {
        const w = typeof word === 'string' ? word.trim() : '';
        const s = typeof sentence === 'string' ? sentence.trim() : '';
        if (w === '' || s === '') { throw createFlibError('flib_word_empty'); }
        const result = parsePosTranslateAnswer(await this.chatJson(buildPosTranslateRequestBody(w, s), {signal}));
        if (result.pos === null && result.translation === null) { throw createFlibError('llm_bad_answer', 200); }
        return result;
    }

    /**
     * Значение выражения в тексте (Толмач). К GPT и его лимиту отношения не имеет.
     * @param {import('flib-gateway').SenseRequest} body
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').SenseAnswer>}
     * @throws {ExtensionError} 404 — функция выключена на сервере, 429 — предел ключа, 503 — Толмач занят.
     */
    async resolveSense(body, {signal} = {}) {
        return parseSenseAnswer(await this._requestJson('POST', '/v1/sense/resolve', {body, signal, timeoutMs: SENSE_TIMEOUT_MS}));
    }

    /**
     * Только русский перевод фразы (панель ключевых фраз).
     * @param {string} sentence
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').TranslationResult>}
     * @throws {ExtensionError}
     */
    async translateSentence(sentence, {signal} = {}) {
        const s = typeof sentence === 'string' ? sentence.trim() : '';
        if (s === '') { throw createFlibError('flib_word_empty'); }
        const translation = parseTranslateAnswer(await this.chatJson(buildTranslateRequestBody(s), {signal}));
        if (translation === null) { throw createFlibError('llm_bad_answer', 200); }
        return {translation};
    }

    /**
     * Вклад перевода в общую базу субтитров (POST /v1/youtube/subtitles/contribute): русские строки к EN-дорожке
     * видео. `en` всегда пустой: шлюз выбирает EN и RU раздельно, пустой EN в выборе EN не участвует, а RU
     * прикрепляется к EN-реплике, с которой больше всего пересекается по времени. Поэтому тайминги — те самые,
     * что у реплик EN-дорожки. `source: 'ai_translate'` — перевод GPT, как у вклада сайта: шлюз ставит его ниже
     * человеческого перевода и может убрать разом. Без `source` шлюз счёл бы строки источником рангом выше. Тело ответа (202) не читается: дальше
     * никому не нужно.
     * @param {string} videoId
     * @param {Array<{seg_index: number, from_ms: number, to_ms: number, ru: string}>} cues
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<void>}
     * @throws {ExtensionError} flib_bad_request до сети (негодный id, нет реплик или их больше
     *   SUBTITLE_CONTRIBUTE_MAX_CUES); коды `_createHttpError` (403 — flib_forbidden или код из тела,
     *   404 — flib_http_error со status 404, 503 — flib_service_unavailable); транспортные коды.
     */
    async contributeSubtitles(videoId, cues, {signal} = {}) {
        if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId) || !Array.isArray(cues) || cues.length === 0 || cues.length > SUBTITLE_CONTRIBUTE_MAX_CUES) {
            throw createFlibError('flib_bad_request');
        }
        const body = {
            video_id: videoId,
            lang: 'en',
            source: 'ai_translate',
            model: FLIB_POS_MODEL,
            cues: cues.map((c) => ({seg_index: c.seg_index, from_ms: c.from_ms, to_ms: c.to_ms, en: '', ru: c.ru})),
        };
        const {response} = await this._send('POST', '/v1/youtube/subtitles/contribute', {body, signal});
        void response.body?.cancel().catch(() => {});
    }

    /**
     * Общий OpenAI-прокси шлюза: текст первого ответа модели.
     * @param {object} body тело chat completions
     * @param {{signal?: AbortSignal, timeoutMs?: number}} [options]
     * @returns {Promise<string>}
     * @throws {ExtensionError}
     */
    async chatJson(body, {signal, timeoutMs} = {}) {
        /** @type {unknown} */
        let response;
        try {
            response = await this._requestJson('POST', '/v1/openai/chat/completions', {body, signal, timeoutMs});
        } catch (e) {
            throw this._mapLlmError(e);
        }
        const choices = asRecord(response)?.choices;
        const first = Array.isArray(choices) ? asRecord(choices[0]) : null;
        const content = asRecord(first?.message)?.content;
        if (typeof content !== 'string' || content.trim() === '') { throw createFlibError('llm_bad_answer', 200); }
        return content;
    }

    /**
     * Озвучка через шлюз с его кэшем (anki_conf docs/ref/card-enrichment-and-pos.md §3.1).
     * ⚠️ Тело и путь ровно как у Flibooster: без query, без voice_settings,
     * текст NFC без пробелов по краям — иначе ключ кэша другой и квота тратится зря.
     * @param {string} text
     * @param {{signal?: AbortSignal}} [options]
     * @returns {Promise<import('flib-gateway').SpeechResult>}
     * @throws {ExtensionError}
     */
    async synthesizeSpeech(text, {signal} = {}) {
        const t = typeof text === 'string' ? ttsText(text) : '';
        if (t === '') { throw createFlibError('tts_failed'); }
        /** @type {Response} */
        let response;
        /** @type {?Uint8Array<ArrayBuffer>} */
        let bytes;
        try {
            ({response} = await this._send('POST', `/v1/text-to-speech/${FLIB_TTS_VOICE_ID}`, {body: {text: t, model_id: FLIB_TTS_MODEL_ID}, signal}));
            bytes = await readResponseLimited(response, SPEECH_MAX_BYTES);
        } catch (e) {
            throw this._mapTtsError(e);
        }
        if (bytes === null) { throw createFlibError('tts_failed', response.status, {reason: 'too_large'}); }
        if (bytes.byteLength === 0) { throw createFlibError('tts_failed', response.status); }
        return {base64: encodeBase64Chunked(bytes.buffer), cached: response.headers.get('X-TTS-Cache') === 'hit'};
    }

    /**
     * @param {unknown} error
     * @returns {unknown}
     */
    _mapTtsError(error) {
        const code = getFlibErrorCode(error);
        if (code === null) { return createFlibError('flib_service_unavailable'); }
        const data = /** @type {{status?: unknown, reason?: unknown}} */ (/** @type {ExtensionError} */ (error).data);
        const status = typeof data.status === 'number' ? data.status : null;
        switch (code) {
            case 'flib_forbidden':
                return createFlibError('flib_key_invalid', status);
            case 'flib_rate_limited':
                return data.reason === 'quota_exhausted' ? createFlibError('tts_quota_exhausted', status) : error;
            case 'flib_http_error':
                return status !== null && status >= 500 ? createFlibError('flib_service_unavailable', status) : createFlibError('tts_failed', status);
            case 'flib_network':
            case 'flib_timeout':
                return createFlibError('flib_service_unavailable', status);
            default:
                return error;
        }
    }

    /**
     * @param {unknown} error
     * @returns {unknown}
     */
    _mapLlmError(error) {
        const code = getFlibErrorCode(error);
        if (code === null) { return error; }
        const data = /** @type {{status?: unknown, reason?: unknown}} */ (/** @type {ExtensionError} */ (error).data);
        const status = typeof data.status === 'number' ? data.status : null;
        switch (code) {
            // 403 прокси — ключ отозван или истёк: права на маршрут здесь нет вовсе.
            case 'flib_forbidden':
                return createFlibError('flib_key_invalid', status);
            case 'flib_rate_limited':
                return data.reason === 'quota_exhausted' ? createFlibError('llm_quota_exhausted', status) : error;
            // 404 — прокси выключен, 5xx — сбой: «сервер недоступен». Прочие 4xx —
            // отказ по запросу, повтор не поможет (I5).
            case 'flib_http_error':
                return status !== null && status !== 404 && status < 500 ? createFlibError('llm_rejected', status) : createFlibError('flib_service_unavailable', status);
            case 'flib_network':
                return createFlibError('flib_service_unavailable', status);
            // ⚠️ Таймаут клиента — не «сервер недоступен»: шлюз мог уже списать
            // запрос, повторять его нельзя (I5).
            case 'flib_timeout':
                return error;
            // 200, но тело не JSON — ответ не разобрался, как и кривой content.
            case 'flib_bad_response':
                return createFlibError('llm_bad_answer', status);
            default:
                return error;
        }
    }

    /**
     * Задание word_examples через маршрутную очередь шлюза:
     * create → PUT zip (presigned, без ключа) → submit → опрос.
     * Повторяет anki_conf lexicon/routeclient.go runJobBudgetPhased.
     *
     * Бюджет (M3) отсчитывается от начала create и ограничивает и каждый запрос
     * (H2): ни один шаг не может пережить его, даже зависнув.
     * @param {string[]} words
     * @param {import('flib-gateway').WordExamplesJobOptions} [options]
     * @returns {Promise<import('flib-gateway').WordExamplesResult>}
     */
    async runWordExamplesJob(words, {perWord = DEFAULT_PER_WORD, onPhase, signal, budgetMs = DEFAULT_JOB_BUDGET_MS} = {}) {
        const request = normalizeWordExamplesRequest(words, perWord);
        const cleanWords = request.words;
        throwIfAborted(signal);
        const deadline = this._now() + budgetMs;
        /**
         * @returns {number}
         * @throws {ExtensionError} flib_job_timeout, если бюджет исчерпан.
         */
        const stepTimeout = () => {
            const remaining = deadline - this._now();
            if (remaining <= 0) { throw createFlibError('flib_job_timeout', null, {budgetMs}); }
            return Math.min(remaining, this._requestTimeoutMs);
        };
        /** @type {(phase: string) => void} */
        const emitPhase = (phase) => {
            if (typeof onPhase !== 'function') { return; }
            try {
                onPhase(phase);
            } catch (e) {
                // Сбой наблюдателя не должен ронять задание.
            }
        };

        // 1. create
        const created = asRecord(await this._requestJson('POST', '/v1/route/jobs', {body: {}, signal, timeoutMs: stepTimeout()}));
        const jobId = created?.job_id;
        const uploadUrl = secureUrlOrNull(created?.input_upload_url);
        if (!isNonEmptyString(jobId) || uploadUrl === null) { throw createFlibError('flib_bad_response'); }
        const jobPath = `/v1/route/jobs/${encodeURIComponent(jobId)}`;

        // 2. zip + upload
        const jobJson = JSON.stringify({
            type: 'word_examples',
            word_examples_request: {
                words: cleanWords,
                lang: 'en',
                per_word: request.perWord,
                kind: 'puzzle_movies',
            },
        });
        const zipBytes = await this._buildJobZip(jobJson);
        await this._upload(uploadUrl, zipBytes, signal, stepTimeout());

        // 3. submit
        await this._send('POST', `${jobPath}/submit`, {signal, timeoutMs: stepTimeout()});
        emitPhase('submitted');

        // 4. poll
        let pollCount = 0;
        for (;;) {
            throwIfAborted(signal);
            /** @type {?Record<string, unknown>} */
            let state = null;
            try {
                state = asRecord(await this._requestJson('GET', jobPath, {signal, timeoutMs: stepTimeout()}));
            } catch (e) {
                if (!this._isTransientError(e)) { throw e; }
            }
            if (state !== null) {
                const status = typeof state.status === 'string' ? state.status : '';
                if (status !== '') { emitPhase(status); }
                switch (status) {
                    case 'done':
                        return this._parseWordExamplesContent(state.response_content);
                    case 'failed':
                        throw createFlibError('flib_job_failed', null, {error: typeof state.error === 'string' ? state.error : ''});
                    case 'expired':
                        throw createFlibError('flib_job_failed', null, {error: typeof state.error === 'string' && state.error !== '' ? state.error : 'expired'});
                }
            }
            ++pollCount;
            const remaining = deadline - this._now();
            if (remaining <= 0) { throw createFlibError('flib_job_timeout', null, {budgetMs}); }
            await this._sleep(Math.min(pollCount <= FAST_POLL_COUNT ? FAST_POLL_MS : SLOW_POLL_MS, remaining), signal);
        }
    }

    /**
     * @param {string} token
     * @returns {Promise<import('flib-gateway').RedeemResult>}
     */
    async redeemClipToken(token) {
        if (!isNonEmptyString(token)) { throw createFlibError('flib_bad_request'); }
        const body = asRecord(await this._requestJson('POST', '/v1/puzzle_movies/clips', {body: {token}}));
        if (body === null || !isNonEmptyString(body.batch_id) || !Array.isArray(body.clips)) {
            throw createFlibError('flib_bad_response');
        }
        /** @type {import('flib-gateway').RedeemedClip[]} */
        const clips = [];
        for (const value of /** @type {unknown[]} */ (body.clips)) {
            const clip = asRecord(value);
            if (clip === null || !isNonEmptyString(clip.clip_id)) { continue; }
            /** @type {import('flib-gateway').RedeemedClip} */
            const item = {
                clip_id: clip.clip_id,
                status: asClipStatus(clip.status) ?? 'queued',
                order_index: isFiniteNumber(clip.order_index) ? clip.order_index : null,
            };
            if (typeof clip.error === 'string' && clip.error !== '') { item.error = clip.error; }
            clips.push(item);
        }
        return {batch_id: body.batch_id, clips};
    }

    /**
     * @param {string} clipId
     * @returns {Promise<import('flib-gateway').ClipInfo>}
     */
    async getClip(clipId) {
        const path = this._clipPath(clipId);
        const body = asRecord(await this._requestJson('GET', path));
        const status = asClipStatus(body?.status);
        if (body === null || !isNonEmptyString(body.clip_id) || status === null) {
            throw createFlibError('flib_bad_response');
        }
        /** @type {import('flib-gateway').ClipInfo} */
        const result = {
            clip_id: body.clip_id,
            status,
            duration_sec: numberOrNull(body.duration_sec) ?? null,
            lead_trim_sec: numberOrNull(body.lead_trim_sec) ?? null,
            size_bytes: numberOrNull(body.size_bytes) ?? null,
            download_url: httpUrlOrNull(body.download_url),
        };
        if (typeof body.error === 'string' && body.error !== '') { result.error = body.error; }
        const source = sanitizeClipSource(body.source);
        if (typeof source !== 'undefined') { result.source = source; }
        return result;
    }

    /**
     * Байты клипа. M4: тело читается потоком со счётчиком, и поток отменяется,
     * как только счётчик перешёл потолок, — Content-Length может не прийти
     * вовсе, и без счётчика потолок держался бы только на честности сервера.
     * @param {string} clipId
     * @param {{maxBytes?: number}} [options]
     * @returns {Promise<import('flib-gateway').ClipData>}
     */
    async fetchClipData(clipId, {maxBytes = Number.POSITIVE_INFINITY} = {}) {
        const path = `${this._clipPath(clipId)}/data`;
        const {response, timeout} = await this._send('GET', path, {timeoutMs: this._clipTimeoutMs});
        const tooLarge = (/** @type {number} */ size) => createFlibError('flib_clip_too_large', response.status, {size, maxBytes});
        const contentLength = Number.parseInt(response.headers.get('Content-Length') ?? '', 10);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
            void response.body?.cancel().catch(() => {});
            throw tooLarge(contentLength);
        }
        const contentType = response.headers.get('Content-Type') ?? 'application/octet-stream';
        const stream = response.body;
        if (stream === null) {
            return {data: new ArrayBuffer(0), contentType};
        }
        const reader = stream.getReader();
        let body;
        try {
            body = await readChunksLimited(reader, maxBytes);
        } catch (e) {
            if (getFlibErrorCode(e) !== null) { throw e; }
            throw this._createTransportError(e, void 0, timeout);
        }
        if (body.tooLarge) { throw tooLarge(body.total); }
        return {data: joinChunks(body.chunks, body.total).buffer, contentType};
    }

    // Private

    /**
     * @param {string} clipId
     * @returns {string}
     * @throws {ExtensionError}
     */
    _clipPath(clipId) {
        if (typeof clipId !== 'string' || !CLIP_ID_PATTERN.test(clipId)) { throw createFlibError('flib_bad_request'); }
        return `/v1/puzzle_movies/clips/${clipId}`;
    }

    /**
     * @param {import('flib-secret-store').FlibSecrets} [secrets]
     * @returns {Promise<string>}
     * @throws {ExtensionError}
     */
    async _requireKey(secrets) {
        const {valid, value} = normalizeFlibPersonalKey(typeof secrets !== 'undefined' ? secrets.personalKey : await this._getKey());
        if (valid && value === '') { throw createFlibError('flib_key_missing'); }
        // Ключ не того формата шлюз всё равно отвергнет 401 — не отправляем его вовсе.
        if (!valid) { throw createFlibError('flib_key_invalid'); }
        return value;
    }

    /**
     * Сигнал запроса: отмена вызывающего ИЛИ собственный таймаут (H2).
     * @param {AbortSignal | undefined} signal
     * @param {number} timeoutMs
     * @returns {{combined: AbortSignal, timeout: AbortSignal}}
     */
    _createRequestSignal(signal, timeoutMs) {
        const timeout = this._timeoutSignal(Math.max(1, Math.ceil(timeoutMs)));
        const combined = typeof signal !== 'undefined' ? anyAbortSignal([signal, timeout]) : timeout;
        return {combined, timeout};
    }

    /**
     * Сбой транспорта → код: отмена вызывающим, собственный таймаут или сеть.
     * @param {unknown} error
     * @param {AbortSignal | undefined} signal
     * @param {AbortSignal} timeout
     * @returns {ExtensionError}
     */
    _createTransportError(error, signal, timeout) {
        if (signal?.aborted) { return createFlibError('flib_aborted'); }
        if (timeout.aborted) { return createFlibError('flib_timeout'); }
        return createFlibError('flib_network', null, {message: error instanceof Error ? error.message : String(error)});
    }

    /**
     * Запрос к шлюзу с ключом БЕЗ проверки статуса: ключ, сигнал, fetch, сбои транспорта.
     *
     * ⚠️ H3: `redirect: 'error'` — шлюз не редиректит, а следование редиректу
     * могло бы унести запрос (и тело) на другой адрес.
     *
     * `secrets` — ключ и адрес одним снимком: `getKey` и `getBase` читаются
     * порознь, и между ними они могут смениться.
     * @param {string} method
     * @param {string} path
     * @param {RequestOptions} [options]
     * @returns {Promise<{response: Response, timeout: AbortSignal}>}
     */
    async _fetchWithKey(method, path, {body, signal, timeoutMs, secrets} = {}) {
        const key = await this._requireKey(secrets);
        throwIfAborted(signal);
        const {combined, timeout} = this._createRequestSignal(signal, timeoutMs ?? this._requestTimeoutMs);
        /** @type {Record<string, string>} */
        const headers = {Authorization: `Bearer ${key}`};
        /** @type {RequestInit} */
        const init = {method, headers, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: combined};
        if (typeof body !== 'undefined') {
            headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        const base = typeof secrets !== 'undefined' ? secrets.gatewayUrl : await this._getBase();
        const url = `${resolveFlibGatewayBase(base)}${path}`;
        /** @type {Response} */
        let response;
        try {
            response = await this._fetch(url, init);
        } catch (e) {
            throw this._createTransportError(e, signal, timeout);
        }
        return {response, timeout};
    }

    /**
     * Запрос к шлюзу с ключом. Не-2xx превращается в ошибку с кодом.
     * @param {string} method
     * @param {string} path
     * @param {RequestOptions} [options]
     * @returns {Promise<{response: Response, timeout: AbortSignal}>}
     */
    async _send(method, path, options = {}) {
        const result = await this._fetchWithKey(method, path, options);
        if (!result.response.ok) { throw await this._createHttpError(result.response); }
        return result;
    }

    /**
     * @param {string} method
     * @param {string} path
     * @param {RequestOptions} [options]
     * @returns {Promise<unknown>}
     */
    async _requestJson(method, path, options = {}) {
        const {response, timeout} = await this._send(method, path, options);
        try {
            return await readJsonLimited(response);
        } catch (e) {
            if (options.signal?.aborted || timeout.aborted) { throw this._createTransportError(e, options.signal, timeout); }
            if (getFlibErrorCode(e) !== null) { throw e; }
            throw createFlibError('flib_bad_response', response.status);
        }
    }

    /**
     * @param {Response} response
     * @returns {Promise<ExtensionError>}
     */
    async _createHttpError(response) {
        const {status} = response;
        /** @type {?string} */
        let reason = null;
        /** @type {?string} */
        let bodyCode = null;
        try {
            const body = asRecord(await readJsonLimited(response));
            if (body !== null && typeof body.error === 'string' && ERROR_CODE_PATTERN.test(body.error)) {
                reason = body.error;
            }
            if (body !== null && typeof body.code === 'string' && ERROR_CODE_PATTERN.test(body.code)) {
                bodyCode = body.code;
            }
        } catch (e) {
            // Тело не JSON — код определяется одним статусом.
        }
        /** @type {Record<string, unknown>} */
        const extra = reason !== null ? {reason} : {};
        if (bodyCode !== null) { extra.bodyCode = bodyCode; }
        if (status === 429 || status === 503) {
            const retryAfterSec = parseRetryAfter(response.headers.get('Retry-After'));
            if (retryAfterSec !== null) { extra.retryAfterSec = retryAfterSec; }
        }
        switch (status) {
            case 401: return createFlibError('flib_key_invalid', status, extra);
            case 403: return createFlibError(reason ?? 'flib_forbidden', status, extra);
            case 425: return createFlibError('flib_clip_not_ready', status, extra);
            case 429: return createFlibError('flib_rate_limited', status, extra);
            case 503: return createFlibError('flib_service_unavailable', status, extra);
            default: return createFlibError('flib_http_error', status, extra);
        }
    }

    /**
     * Сбой опроса, после которого стоит спросить ещё раз, а не бросать задание.
     * @param {unknown} error
     * @returns {boolean}
     */
    _isTransientError(error) {
        const code = getFlibErrorCode(error);
        if (code === 'flib_network' || code === 'flib_timeout' || code === 'flib_service_unavailable' || code === 'flib_rate_limited' || code === 'flib_bad_response') { return true; }
        if (code === 'flib_http_error') {
            const status = /** @type {{status?: unknown}} */ (/** @type {ExtensionError} */ (error).data).status;
            return typeof status === 'number' && status >= 500;
        }
        return false;
    }

    /**
     * @param {string} jobJson
     * @returns {Promise<Uint8Array>}
     */
    async _buildJobZip(jobJson) {
        // ⚠️ useWebWorkers: false — в сервис-воркере нельзя порождать Worker.
        // level 0 — несжатая запись: job.json крошечный, а сжатие тянуло бы
        // CompressionStream, которого может не оказаться.
        const writer = new ZipWriter(new Uint8ArrayWriter(), {useWebWorkers: false, level: 0});
        await writer.add('job.json', new Uint8ArrayReader(new TextEncoder().encode(jobJson)));
        return await writer.close();
    }

    /**
     * ⚠️ Presigned PUT идёт БЕЗ Authorization: адрес ведёт в хранилище, не в
     * шлюз, и личный ключ туда утекать не должен (подпись уже в адресе).
     * @param {string} url
     * @param {Uint8Array} bytes
     * @param {AbortSignal | undefined} signal
     * @param {number} timeoutMs
     */
    async _upload(url, bytes, signal, timeoutMs) {
        throwIfAborted(signal);
        const {combined, timeout} = this._createRequestSignal(signal, timeoutMs);
        /** @type {RequestInit} */
        const init = {
            method: 'PUT',
            headers: {'Content-Type': 'application/zip'},
            body: bytes,
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
            signal: combined,
        };
        /** @type {Response} */
        let response;
        try {
            response = await this._fetch(url, init);
        } catch (e) {
            throw this._createTransportError(e, signal, timeout);
        }
        if (!response.ok) { throw createFlibError('flib_upload_failed', response.status); }
    }

    /**
     * `response_content` приходит то JSON-строкой, то уже объектом.
     * @param {unknown} content
     * @returns {import('flib-gateway').WordExamplesResult}
     * @throws {ExtensionError} flib_bad_response, если форма не та.
     */
    _parseWordExamplesContent(content) {
        let value = content;
        if (typeof value === 'string') {
            try {
                value = parseJson(value);
            } catch (e) {
                throw createFlibError('flib_bad_response');
            }
        }
        const body = asRecord(value);
        if (body === null || !Array.isArray(body.results)) { throw createFlibError('flib_bad_response'); }
        /** @type {import('flib-gateway').WordExampleSet[]} */
        const results = [];
        for (const item of /** @type {unknown[]} */ (body.results)) {
            const set = sanitizeWordExampleSet(item);
            if (set !== null) { results.push(set); }
        }
        return {results};
    }
}
