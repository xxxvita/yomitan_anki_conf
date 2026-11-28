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
import esbuild from 'esbuild';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterAll, beforeAll, describe, expect, test} from 'vitest';
import {applyPatches, createPatchPlugin} from '../../dev/flib-youtube-patches.js';

describe('applyPatches', () => {
    const patch = {file: 'a/b.tsx', find: 'foo', replace: 'bar', why: 'because reasons'};

    test('replaces a single match', () => {
        expect(applyPatches('a/b.tsx', 'x foo y', [patch])).toBe('x bar y');
    });

    test('throws on no match, naming why, file and count', () => {
        expect(() => applyPatches('a/b.tsx', 'x y', [patch])).toThrow(/because reasons.*a\/b\.tsx.*0|a\/b\.tsx.*because reasons.*0/s);
    });

    test('throws on two matches, naming why, file and count', () => {
        expect(() => applyPatches('a/b.tsx', 'foo foo', [patch])).toThrow(/because reasons[\s\S]*a\/b\.tsx[\s\S]*2|a\/b\.tsx[\s\S]*because reasons[\s\S]*2/);
    });

    describe('requires', () => {
        const withRequires = {...patch, requires: ['shownMode', 'useThing']};

        test('passes when every required identifier is in the original text', () => {
            expect(applyPatches('a/b.tsx', 'const shownMode = 1; useThing(); foo', [withRequires])).toBe('const shownMode = 1; useThing(); bar');
        });

        test('fails naming why, file and the missing identifier', () => {
            expect(() => applyPatches('a/b.tsx', 'const shownMode = 1; foo', [withRequires])).toThrow(/because reasons[\s\S]*a\/b\.tsx[\s\S]*useThing/);
        });

        test('matches whole identifiers only, not a longer name containing them', () => {
            expect(() => applyPatches('a/b.tsx', 'const shownModeX = 1; useThing(); foo', [withRequires])).toThrow(/shownMode/);
        });

        test('treats an identifier as literal text, not a pattern', () => {
            const p = {...patch, requires: ['$x']};
            expect(applyPatches('a/b.tsx', 'let $x = 1; foo', [p])).toBe('let $x = 1; bar');
            expect(() => applyPatches('a/b.tsx', 'let ax = 1; foo', [p])).toThrow(/\$x/);
        });

        test('checks the original text, not the text another patch of the file produced', () => {
            const first = {file: 'a/b.tsx', find: 'foo', replace: 'foo useThing', why: 'adds it'};
            expect(() => applyPatches('a/b.tsx', 'const shownMode = 1; foo bar2', [first, {...withRequires, find: 'bar2', replace: 'x'}])).toThrow(/useThing/);
        });
    });

    test('leaves files no patch names untouched', () => {
        expect(applyPatches('other.tsx', 'foo', [patch])).toBe('foo');
    });

    test('treats replace as literal text', () => {
        expect(applyPatches('a/b.tsx', 'foo', [{...patch, replace: '$&$1'}])).toBe('$&$1');
    });
});

describe('createPatchPlugin', () => {
    /** @type {string} */
    let root = '';
    /** @type {string} */
    let siteSrc = '';
    /** @type {string} */
    let replacement = '';

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'flib-patches-'));
        siteSrc = path.join(root, 'site', 'src');
        fs.mkdirSync(path.join(siteSrc, 'player'), {recursive: true});
        fs.mkdirSync(path.join(root, 'layer'), {recursive: true});
        fs.writeFileSync(path.join(siteSrc, 'player', 'Rail.ts'), 'export const rail = "original";\n');
        fs.writeFileSync(path.join(siteSrc, 'player', 'Player.ts'), 'import {rail} from "./Rail";\nexport const player = "p:" + rail;\n');
        fs.writeFileSync(path.join(siteSrc, 'player', 'Text.ts'), 'export const text = "hello world";\n');
        replacement = path.join(root, 'layer', 'Rail.ts');
        fs.writeFileSync(replacement, 'export const rail = "swapped";\n');
        fs.writeFileSync(path.join(root, 'layer', 'entry.ts'), 'import {player} from "flib-site/player/Player";\nimport {rail} from "flib-site/player/Rail";\nimport {text} from "flib-site/player/Text";\nexport {player, rail, text};\n');
    });

    afterAll(() => {
        fs.rmSync(root, {recursive: true, force: true});
    });

    /**
     * @param {import('../../dev/flib-youtube-patches.js').Patch[]} patches
     * @param {import('../../dev/flib-youtube-patches.js').ModuleSwap[]} swaps
     * @param {import('../../dev/flib-youtube-patches.js').BuildName} [build]
     * @returns {Promise<string>}
     */
    const bundle = async (patches, swaps, build = 'panel') => {
        const result = await esbuild.build({
            entryPoints: [path.join(root, 'layer', 'entry.ts')],
            bundle: true,
            write: false,
            format: 'iife',
            globalName: 'out',
            logLevel: 'silent',
            alias: {'flib-site': siteSrc},
            plugins: [createPatchPlugin({siteSrc, build, patches, swaps})],
        });
        return result.outputFiles[0].text;
    };

    test('without patches the tree is unchanged', async () => {
        const text = await bundle([], []);
        expect(text).toContain('original');
        expect(text).toContain('hello world');
    });

    test('a swap catches both the relative import and the flib-site alias', async () => {
        const text = await bundle([], [{file: 'player/Rail.ts', with: replacement, why: 'swap rail'}]);
        expect(text).not.toContain('original');
        expect(text).toContain('swapped');
    });

    test('a patch rewrites the loaded file', async () => {
        const text = await bundle([{file: 'player/Text.ts', find: 'hello', replace: 'bye', why: 'greeting'}], []);
        expect(text).toContain('bye world');
    });

    test('a patch that matches nothing fails the build with its why', async () => {
        await expect(bundle([{file: 'player/Text.ts', find: 'absent', replace: 'x', why: 'stale text'}], [])).rejects.toThrow(/stale text/);
    });

    test('a patch for a file that is never loaded fails the build with its why', async () => {
        await expect(bundle([{file: 'player/Gone.ts', find: 'a', replace: 'b', why: 'stale file'}], [])).rejects.toThrow(/stale file/);
    });

    test('a swap of a module that is never imported fails the build with its why', async () => {
        await expect(bundle([], [{file: 'player/Gone.ts', with: replacement, why: 'stale swap'}])).rejects.toThrow(/stale swap/);
    });

    test('entries scoped to the other build are neither applied nor reported stale', async () => {
        const text = await bundle(
            [{file: 'player/Gone.ts', find: 'a', replace: 'b', why: 'parity only', builds: ['parity']}, {file: 'player/Text.ts', find: 'hello', replace: 'bye', why: 'parity only', builds: ['parity']}],
            [{file: 'player/Rail.ts', with: replacement, why: 'parity only', builds: ['parity']}],
        );
        expect(text).toContain('original');
        expect(text).toContain('hello world');
    });

    test('entries scoped to this build are applied', async () => {
        const text = await bundle([{file: 'player/Text.ts', find: 'hello', replace: 'bye', why: 'panel', builds: ['panel']}], [], 'panel');
        expect(text).toContain('bye world');
    });

    test('an unused entry scoped to this build is still reported stale', async () => {
        await expect(bundle([{file: 'player/Gone.ts', find: 'a', replace: 'b', why: 'stale scoped', builds: ['parity']}], [], 'parity')).rejects.toThrow(/stale scoped/);
    });
});
