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

import {readFileSync} from 'node:fs';
import {parseJson} from '../../ext/js/core/json.js';
import {checkSenseTags} from '../sense-tags-check.js';

/** */
function main() {
    const [htmlPath, registryPath] = process.argv.slice(2);
    if (typeof registryPath === 'undefined') {
        console.log('Usage:\n  npm run senses:check -- <page.html> <sense-registry.jsonl>\nSee docs/development/sense-codes.md');
        process.exitCode = 2;
        return;
    }
    /** @type {Map<string, {expression: string, status: string}>} */
    const registry = new Map();
    for (const line of readFileSync(registryPath, 'utf8').split('\n')) {
        if (line.trim() === '') { continue; }
        /** @type {{code: string, expression: string, status: string}} */
        const {code, expression, status} = parseJson(line);
        registry.set(code, {expression, status});
    }
    const {errors, found} = checkSenseTags(readFileSync(htmlPath, 'utf8'), registry);
    for (const line of found) { console.log(line); }
    for (const line of errors) { console.error(`ERROR ${line}`); }
    console.log(`${found.length} tags, ${errors.length} errors`);
    if (errors.length > 0 || found.length === 0) { process.exitCode = 1; }
}

main();
