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

import {parseSenseCodes} from './flib-sense-code.js';
import {tokenizeGapText} from '../language/gap-lookup.js';

/*
 * Значение слова по нажатию «?»: запрос Толмачу (POST /v1/sense/resolve) и разбор ответа.
 * Spec: docs/superpowers/specs/2026-12-26-question-button-sense-design.md §2–3.
 * Соседний текст уходит с устройства только здесь и только по нажатию.
 */

/** Сколько знаков соседнего текста берётся с каждой стороны предложения. */
export const SENSE_SIDE_CHARS = 200;

/** ⚠️ Предел сервера — БАЙТЫ UTF-8 всего тела, а не знаки. */
export const SENSE_BODY_MAX_BYTES = 4096;

/** Сколько карточка ждёт значения от нажатия. */
export const SENSE_TIMEOUT_MS = 3000;

/** Предложение длиннее режется до SENSE_LONG_SIDE_CHARS с каждой стороны выражения. */
const SENSE_SENTENCE_MAX_CHARS = 600;
const SENSE_LONG_SIDE_CHARS = 300;
/** Слова заголовка, на месте которых в тексте стоит другое слово. */
const PLACEHOLDERS = new Set(['someone', 'someone\'s', 'somebody', 'somebody\'s', 'something', 'something\'s', 'one\'s', 'oneself', 'somewhere', 'your', 'yourself', 'my', 'myself']);

/**
 * Последние `max` знаков текста, без оборванного слова в начале.
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function cutLeft(text, max) {
    if (text.length <= max) { return text; }
    if (max <= 0) { return ''; }
    const part = text.slice(-max);
    if (/\s/.test(text[text.length - max - 1])) { return part; }
    const space = part.search(/\s/);
    return space < 0 ? '' : part.slice(space);
}

/**
 * Первые `max` знаков текста, без оборванного слова в конце.
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function cutRight(text, max) {
    if (text.length <= max) { return text; }
    if (max <= 0) { return ''; }
    const part = text.slice(0, max);
    if (/\s/.test(text[max])) { return part; }
    const space = part.search(/\s\S*$/);
    return space < 0 ? '' : part.slice(0, space + 1);
}

/**
 * Найденный текст кусками: слова выражения (1) и то, что вставлено внутрь (0).
 * «hook you up with» при заголовке «hook up with» → hook · you · up with.
 * @param {string} headword
 * @param {string} original
 * @returns {[text: string, hit: 0|1][]}
 */
export function splitHit(headword, original) {
    /** @type {[string, 0|1][]} */
    const whole = [[original, 1]];
    const tokens = tokenizeGapText(original);
    const head = tokenizeGapText(headword).map(({word}) => word);
    if (head.length < 2 || tokens.length <= head.length - head.filter((word) => PLACEHOLDERS.has(word)).length) { return whole; }
    // Первое слово может стоять в другой форме (hooked), остальные — буквально.
    let left = 1;
    while (left < head.length && left < tokens.length && tokens[left].word === head[left]) { ++left; }
    let right = 0;
    while (right < head.length - left && right < tokens.length - left && tokens[tokens.length - 1 - right].word === head[head.length - 1 - right]) { ++right; }
    const inside = head.slice(left, head.length - right);
    const gap = tokens.length - left - right;
    if (right === 0 || gap < 1 || !inside.every((word) => PLACEHOLDERS.has(word)) || (inside.length === 0 && tokens.length === head.length)) { return whole; }
    const a = tokens[left - 1].end;
    const b = tokens[tokens.length - right].start;
    return [[original.slice(0, a), 1], [original.slice(a, b), 0], [original.slice(b), 1]];
}

/**
 * ⚠️ Место слова в предложении приходит в знаках Юникода (text-source-generator.js), а строка мерится
 * в UTF-16: эмодзи перед словом сдвигает его на единицу.
 * @param {string} text
 * @param {number} offset
 * @returns {number}
 */
export function toStringOffset(text, offset) {
    return offset < 0 ? offset : [...text].slice(0, offset).join('').length;
}

/**
 * @typedef {object} SenseSource
 * @property {string} headword Заголовок статьи, на которой стоит карточка.
 * @property {string} original Текст страницы, по которому статья нашлась.
 * @property {string} sentence
 * @property {number} offset Где в предложении стоит `original`, в знаках Юникода.
 * @property {string} [before] Текст страницы перед предложением.
 * @property {string} [after] Текст страницы после предложения.
 */

/**
 * @param {SenseSource} source
 * @returns {?import('flib-gateway').SenseRequest} `null` — выражения нет на своём месте или тело не влезло.
 */
export function buildSenseRequest({headword, original, sentence, offset, before = '', after = ''}) {
    const expression = headword.trim();
    offset = toStringOffset(sentence, offset);
    if (expression === '' || original.trim() === '' || offset < 0 || sentence.slice(offset, offset + original.length) !== original) { return null; }
    let left = sentence.slice(0, offset);
    let right = sentence.slice(offset + original.length);
    let sideMax = SENSE_SIDE_CHARS;
    if (sentence.length > SENSE_SENTENCE_MAX_CHARS) {
        const cut = cutLeft(left, SENSE_LONG_SIDE_CHARS);
        if (cut !== left) { before = ''; }
        left = cut;
        const cutEnd = cutRight(right, SENSE_LONG_SIDE_CHARS);
        if (cutEnd !== right) { after = ''; }
        right = cutEnd;
    }
    const trimmed = original.trim();
    const padding = original.indexOf(trimmed);
    left += original.slice(0, padding);
    right = original.slice(padding + trimmed.length) + right;
    const hit = splitHit(headword, trimmed);
    // Соседний текст ужимается, пока тело не влезет: предложение важнее.
    for (; sideMax >= 0; sideMax -= 50) {
        /** @type {[string, 0|1][]} */
        const segments = [];
        /** @type {(text: string, flag: 0|1) => void} */
        const add = (text, flag) => {
            const last = segments[segments.length - 1];
            if (text === '') { return; }
            if (typeof last !== 'undefined' && last[1] === flag) {
                last[0] += text;
            } else {
                segments.push([text, flag]);
            }
        };
        const start = cutLeft(before.trim(), sideMax).trim();
        const end = cutRight(after.trim(), sideMax).trim();
        add(start === '' ? left : `${start} ${left}`, 0);
        for (const [text, flag] of hit) { add(text, flag); }
        add(end === '' ? right : `${right} ${end}`, 0);
        const body = {v: /** @type {1} */ (1), expression, segments};
        if (new TextEncoder().encode(JSON.stringify(body)).length <= SENSE_BODY_MAX_BYTES) { return body; }
    }
    return null;
}

/**
 * Разбор ответа. Всё незнакомое — «не определено»: сервер может добавлять новые значения полей.
 * @param {unknown} value
 * @returns {import('flib-gateway').SenseAnswer}
 */
export function parseSenseAnswer(value) {
    /** @type {import('flib-gateway').SenseAnswer} */
    const unsure = {status: 'unsure', codes: [], confidence: null, level: 'likely'};
    if (typeof value !== 'object' || value === null) { return unsure; }
    const {status, codes, confidence, level} = /** @type {Record<string, unknown>} */ (value);
    const percent = typeof confidence === 'number' && confidence >= 0 && confidence <= 100 ? Math.round(confidence) : null;
    if (status === 'not_expression') { return {status, codes: [], confidence: percent, level: 'likely'}; }
    if (status !== 'sense' || !Array.isArray(codes)) { return unsure; }
    const known = parseSenseCodes(codes.filter((code) => typeof code === 'string').join(' ')).filter((code) => !code.endsWith('.0'));
    if (known.length === 0) { return unsure; }
    return {status, codes: known, confidence: percent, level: level === 'sure' ? 'sure' : 'likely'};
}
