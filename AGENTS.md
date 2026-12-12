# Flib-club extension

This checkout owns the browser plugin, a Yomitan fork for English lookup, Russian explanations, video examples and Anki. Coordinate changes to source dictionaries, the player, gateway and desktop app with their owners. Speak Russian with the owner. Keep agent documents in English.

## Start here

- The owner requires Superpowers for this project. Start with `superpowers:using-superpowers` and use the relevant skills for the task alongside the owner's workflow.
- Apply the owner's global workflow and read ACCEPTANCE.md at startup. Read the newest relevant root handoff and relevant CLAUDE.md sections. Use MCP Memory project `yomitan_phrases` and check legacy project `src` with Flib-club search terms. Verify remembered state locally.
- Inspect `git worktree list`, `git status -sb`, HEAD and the actual comparison base. Preserve inherited edits and parallel worktrees. Never stage the whole tree. Keep work local until authorized. For authorized commits follow CONTRIBUTING.md signing guidance and omit Co-Authored-By.
- For significant changes show a short spec and edge cases, reproduce with failing tests, implement, run focused and full checks and get independent review per the global instructions.

## Runtime map

- `ext/sw.js` boots the background service worker. `ext/js/background/backend.js` coordinates dictionaries, settings, translator and Anki. Use offscreen documents for DOM-dependent work.
- `ext/js/app/frontend.js` owns scanning and popup orchestration. Follow `ext/js/language/text-scanner.js` and `translator.js` for lookup. Extension pages use `ext/js/pages/` and `ext/js/display/`. Start at `display-generator.js` for entries, `structured-content-generator.js` for glossary markup and `display-anki.js` for export.
- Keep messages typed across `ext/js/comm/api.js`, `ext/js/core/api-map.js` and application types. Frame routing lives in `ext/js/comm/cross-frame-api.js`.
- Keep ES modules, GPL headers and strict checkJs. Use JSDoc imports mapped to `types/ext/*.d.ts`. Pair changes to `ext/data/schemas/options-schema.json` with migrations in `ext/js/data/options-util.js` and options tests.
- Localize UI keys in both `ext/js/i18n/messages-{en,ru}.js`. Centralize host checks in `ext/js/data/flib-host.js`. Keep player host recognition separate from the narrower gateway trust check.
- Preserve user privacy. Keep keys, private media, local databases and sensitive logs out of Git and memory.

## Dictionary invariants

- Build from an explicit snapshot with `npm run build:dictionaries -- --dict <db> --out <directory>`. Verify with `npm run build:dictionaries -- --verify <revision-directory>`. Read `dev/dictionary-pair/` for source mapping, guards and ZIP checks.
- The two outputs are `wty-en-en` (includes authored `flibooster-en` entries) and `flibooster-en-ru`. The English stamp comes from the host rowid. Russian sequence refers to that stamp. Strict matching requires compatible revisions. Inspect `ext/js/display/translation-pairing.js` and `gloss-pairing.js` before changing how senses align.
- `ext/js/data/flib-dictionary-provisioning.js` validates the remote manifest and coordinates pair updates. Preserve title checks, download integrity, interrupted import recovery and user profile settings. Replacement can delete by title. Do not enable independent updates of either half.
- English pitfalls (Ловушки английского) is a separate source. Build both `flibooster-traps-*` titles with `scripts/traps_assets.py`. Only publish them through kind `traps` under `dictionaries/traps/` after authorization. Keep the regular manifest unchanged. Check profile switch, interrupted installs, both dictionary orders and Anki output. Read docs/deploy/provisioning-dictionary.md.
- Follow `ext/js/dictionary/dictionary-importer.js` into the worker and Dexie database for import issues. Check consumer behavior separately from archive validity.

## Local checks

Use Node >=22.13 and `npm ci` for a fresh install. See package.json for scripts.

- Run `npm run test:unit -- test/translation-pairing.test.js` for one file. In this checkout append `--exclude '.claude/**' --exclude 'node_modules/**' --exclude 'test/playwright/**'` for focused Vitest runs. Empty CLI output can indicate sandbox spawn EPERM. Check before diagnosing a parser failure.
- Run `npm run test:fast` during development, `npm test` for the full pipeline and `npm run build -- --target chrome` for Chrome. Regenerate manifest changes from `dev/data/manifest-variants.json`. Use `npm run build:libs` for vendored libraries and `npm run license-report:html` for the legal report. Avoid hand edits to generated files.
- For quick inspection load `ext/` unpacked and reload the extension after worker changes. For verification exercise the built extension in an isolated browser profile. See CONTRIBUTING.md for Playwright's dictionaries checkout. Check narrow and wide popups with examples open, including widths >=720px. Place new entry children in both `ext/css/display.css` and `ext/css/flib-card.css` grids.
