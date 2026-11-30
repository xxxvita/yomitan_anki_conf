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
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

/** @typedef {'panel' | 'parity'} BuildName */

/**
 * A text patch of one file of the verbatim copy, applied while bundling.
 * @typedef {object} Patch
 * @property {string} file Relative to vendor/flib-site/web/src, with '/' separators.
 * @property {string} find Literal text; it must occur exactly once in the file.
 * @property {string} replace Literal replacement.
 * @property {string} why The reason, shown when the patch no longer applies.
 * @property {string[]} [requires] Identifiers the replacement uses that its `find` text does not
 *   contain (locals and imports of the file). Each must occur as a whole identifier in the file's
 *   original text, so a rename on a site sync fails the build instead of throwing at render.
 * @property {BuildName[]} [builds] The builds the patch is for (default: both).
 */

/**
 * A module of the copy replaced by another file, wherever it is imported from.
 * @typedef {object} ModuleSwap
 * @property {string} file The swapped module, relative to vendor/flib-site/web/src.
 * @property {string} with Absolute path, or relative to the repository, of the replacement.
 * @property {string} why The reason, shown when the swap was never used.
 * @property {BuildName[]} [builds] The builds the swap is for (default: both).
 */

const repoDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];

/**
 * @param {string} file
 * @returns {string}
 */
function posix(file) {
    return file.split(path.sep).join('/');
}

/**
 * The module path without its extension and without a trailing '/index'.
 * @param {string} file
 * @returns {string}
 */
function moduleKey(file) {
    let key = posix(file);
    const ext = EXTENSIONS.find((e) => key.endsWith(e));
    if (typeof ext === 'string') { key = key.slice(0, -ext.length); }
    if (key.endsWith('/index')) { key = key.slice(0, -'/index'.length); }
    return key;
}

/**
 * @param {string} text
 * @param {string} identifier
 * @returns {boolean} Whether `identifier` occurs in `text` as a whole identifier (literal, `$` included).
 */
function hasIdentifier(text, identifier) {
    if (identifier.length === 0) { return false; }
    const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(text);
}

/**
 * Applies the patches that name `file`; each must match exactly once.
 * @param {string} file Relative to the site's src, with '/' separators.
 * @param {string} text
 * @param {Patch[]} patches
 * @returns {string}
 * @throws {Error} When a patch matches zero or several times, or a required identifier is missing
 *   from the original text.
 */
export function applyPatches(file, text, patches) {
    let result = text;
    for (const patch of patches) {
        if (patch.file !== file) { continue; }
        for (const identifier of patch.requires ?? []) {
            if (!hasIdentifier(text, identifier)) {
                throw new Error(`flib-youtube patch (${patch.why}): ${file}: required identifier "${identifier}" is not in the file (renamed on a site sync?)`);
            }
        }
        const count = patch.find.length === 0 ? 0 : result.split(patch.find).length - 1;
        if (count !== 1) {
            throw new Error(`flib-youtube patch (${patch.why}): ${file}: expected 1 match, found ${count}`);
        }
        const at = result.indexOf(patch.find);
        result = result.slice(0, at) + patch.replace + result.slice(at + patch.find.length);
    }
    return result;
}

/**
 * esbuild plugin: patches the copy's .ts/.tsx files and swaps modules. A patch or swap that was
 * never used fails the build (a stale one after a sync of the copy).
 * @param {{siteSrc: string, build: BuildName, patches: Patch[], swaps: ModuleSwap[]}} options
 *   Entries whose `builds` exclude `build` are neither applied nor checked for staleness.
 * @returns {import('esbuild').Plugin}
 */
export function createPatchPlugin({siteSrc, build: buildName, patches: allPatches, swaps: allSwaps}) {
    const inBuild = (/** @type {{builds?: BuildName[]}} */ entry) => typeof entry.builds === 'undefined' || entry.builds.includes(buildName);
    const patches = allPatches.filter(inBuild);
    const swaps = allSwaps.filter(inBuild);
    const root = path.resolve(siteSrc);
    const patchedFiles = new Set(patches.map((p) => p.file));
    /** @type {Set<string>} */
    const loaded = new Set();
    /** @type {Map<string, {swap: ModuleSwap, target: string}>} */
    const swapByKey = new Map();
    for (const swap of swaps) {
        swapByKey.set(moduleKey(swap.file), {swap, target: path.resolve(repoDir, swap.with)});
    }
    /** @type {Set<ModuleSwap>} */
    const swapped = new Set();

    return {
        name: 'flib-youtube-patches',
        setup(build) {
            if (swapByKey.size > 0) {
                build.onResolve({filter: /./}, (args) => {
                    if (args.kind === 'entry-point') { return null; }
                    /** @type {string} */
                    let absolute;
                    if (args.path.startsWith('flib-site/')) {
                        absolute = path.join(root, args.path.slice('flib-site/'.length));
                    } else if (args.path.startsWith('.')) {
                        absolute = path.resolve(args.resolveDir, args.path);
                    } else {
                        return null;
                    }
                    const rel = posix(path.relative(root, absolute));
                    if (rel.startsWith('..')) { return null; }
                    const entry = swapByKey.get(moduleKey(rel));
                    if (typeof entry === 'undefined') { return null; }
                    // The replacement may wrap the original by importing it.
                    if (args.importer === entry.target) { return null; }
                    swapped.add(entry.swap);
                    return {path: entry.target};
                });
            }

            build.onLoad({filter: /\.tsx?$/}, async (args) => {
                const rel = posix(path.relative(root, args.path));
                if (rel.startsWith('..') || !patchedFiles.has(rel)) { return null; }
                loaded.add(rel);
                const text = applyPatches(rel, await fs.promises.readFile(args.path, 'utf8'), patches);
                return {contents: text, loader: args.path.endsWith('x') ? 'tsx' : 'ts', resolveDir: path.dirname(args.path)};
            });

            build.onEnd((result) => {
                if (result.errors.length > 0) { return; }
                /** @type {string[]} */
                const stale = [];
                for (const patch of patches) {
                    if (!loaded.has(patch.file)) { stale.push(`flib-youtube patch (${patch.why}): ${patch.file} was never loaded (stale patch)`); }
                }
                for (const swap of swaps) {
                    if (!swapped.has(swap)) { stale.push(`flib-youtube swap (${swap.why}): ${swap.file} was never imported (stale swap)`); }
                }
                if (stale.length > 0) { throw new Error(`Stale flib-youtube patches:\n${stale.join('\n')}`); }
            });
        },
    };
}
