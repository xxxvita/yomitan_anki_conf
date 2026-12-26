# Flib dictionary pair: remote provisioning

The extension installs the Flib-club EN–EN + EN–RU dictionary pair (`wty-en-en` +
`flibooster-en-ru`) itself, from a manifest we publish. Nothing is bundled into the build and
nothing is copied into an unpacked extension any more (the old
`data/provisioning/dictionaries/wty-en-en.zip` path is gone, see commit 54500dad for why the
bundled variant was dropped).

Code: `ext/js/data/flib-dictionary-provisioning.js` (contract, validation, plan, orchestrator),
`ext/js/pages/common/provisioning-controller.js` (page wiring, Russian status texts). Types:
`types/ext/flib-dictionary-provisioning.d.ts`.

## English pitfalls (Ловушки английского)

The third source has its own manifest at `<base>traps/latest.json`. The format is
the same as the main pair, with exactly `flibooster-traps-en` and
`flibooster-traps-ru`. Each URL must equal `<base>traps/<revision>/<title>.zip`.
The regular pair and all older clients keep using `<base>latest.json`.

The welcome page runs the main installation first. If complete, it checks the
current profile's `flibTranslation.trapsEnabled` (default true from options v85).
An upgraded installation with the main marker already set can fetch just the
new source. Its own keys in local storage are `flibTrapsProvisioned` and
`flibTrapsRetryAfter`. The same 24-hour delay applies to forced welcome retries.
Settings provides an independent install/update button. Disabling the source
removes both titles from lookup for that profile and leaves the shared files
on disk. Later dictionary releases are found when Settings is opened (see below).

The two sources share a Web Lock. Recovery checks completed optional imports for
missing profile settings before recording success. An interrupted replacement
can restore the previous alias, position and enabled state from the snapshot.
Restoring older settings adds missing optional entries. Explicit per-title
choices still apply in addition to the profile switch.
During replacement, the backend skips pending titles in automatic settings
cleanup and invalidates stale database reads when the import completes.

Both optional banks include English inflection rules for nouns, verbs,
adjectives and adverbs. Entries marked only as `phrase` support exact lookup.
Some variants such as `keeps it up` rely on the regular English dictionary.

### Build and release the extra source

Use Node 22.13+ with the project's locked dependencies (`npm ci`) and Python 3.
Both build and publication check the importer schema. Use the reviewed bilingual JSONL.
Publish the builder outputs unchanged. They use canonical UTF-8 JSON, text-only
glossaries and ZIP compression supported by the importer. Images need media
files and are rejected for this source. Keep source files out of the extension and
Git. The builder prints the release tag computed from both public term banks.

```sh
python3 scripts/test_traps_assets.py
tag=$(python3 scripts/traps_assets.py build /path/to/traps.jsonl builds/traps)
DRY_RUN=1 R2_BUCKET=preview R2_ENDPOINT_URL=https://example.invalid \
  R2_PUBLIC_BASE_URL=https://pub-5cf47e052a1b41d0ad8c4ddf5fc03c1e.r2.dev \
  scripts/r2-publish-release-assets.sh traps "$tag" "builds/traps/$tag"
```

For an authorized release, first make the publishing workflow available on main.
Attach only the two generated ZIPs to a GitHub prerelease tagged with the printed
`traps-<16 hex>` value. Run **Publish release assets to R2** with kind `traps`
and that tag. It checks both archives and uploads the immutable ZIPs before
updating the optional manifest. Check public GET, CORS, sizes and hashes for
both files and test a fresh profile and an upgraded profile **before shipping
the extension**. To roll back the manifest, republish the prior validated tag.
Installed profiles need a manual update to follow the rollback.

## Where the main pair is published

The base URL is the single constant `FLIB_DICTIONARIES_BASE_URL`:

```
https://pub-5cf47e052a1b41d0ad8c4ddf5fc03c1e.r2.dev/dictionaries/
```

The manifest is `<base>latest.json`. Every zip URL must be https, on the same host, under the
same `/dictionaries/` path.

## Manifest contract (schema 1)

```json
{
  "schema": 1,
  "revision": "<rev>",
  "published_at": "2026-10-18T10:00:00Z",
  "dictionaries": [
    {
      "title": "wty-en-en",
      "file": "wty-en-en.zip",
      "url": "https://…/dictionaries/<rev>/wty-en-en.zip",
      "size": 123456789,
      "sha256": "<64 hex>"
    },
    {
      "title": "flibooster-en-ru",
      "file": "flibooster-en-ru.zip",
      "url": "https://…/dictionaries/<rev>/flibooster-en-ru.zip",
      "size": 40000000,
      "sha256": "<64 hex>"
    }
  ]
}
```

| Field                   | Rule (violations make the whole manifest invalid)                                    |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `schema`                | the number `1`; a breaking change bumps it and old extensions refuse the manifest    |
| `revision`              | non-empty, no whitespace, ≤ 200 chars; equals `index.json.revision` of **both** zips |
| `published_at`          | ISO-8601 string that `Date.parse` accepts (informational)                            |
| `dictionaries`          | exactly the titles `wty-en-en` and `flibooster-en-ru`, each once                     |
| `dictionaries[].title`  | equals the zip's `index.json.title`                                                  |
| `dictionaries[].file`   | bare `*.zip` name; equals the last path segment of `url`                             |
| `dictionaries[].url`    | absolute https, base host, under `/dictionaries/`, no credentials/query/fragment     |
| `dictionaries[].size`   | exact byte size of the zip                                                           |
| `dictionaries[].sha256` | lower-case hex SHA-256 of the zip                                                    |

Optional `whats_new`: `{"ru": "…", "en": "…"}`, one or two sentences (300 characters are shown), plain text for
Settings. Anything else under this key is ignored. Old versions of the extension ignore the key.

Entries have no revision of their own: the pair is released and installed as a unit. Unknown
keys are ignored. The title allow-list is deliberate: a "replace" deletes the installed
dictionary by title, so a manifest must not be able to name a user's other dictionaries.

The zips keep **no** `isUpdatable`/`indexUrl`/`downloadUrl` (pair-builder.js `indexJson`,
task doc §5.5): upstream per-dictionary auto-update would replace one half and break the pair.
Updates go through this manifest only.

## How a user learns about a new revision

Settings fetches `latest.json` when it opens and again after every `databaseUpdated` (`checkForDictionaryUpdate`), never
from an answer kept in memory: another tab may have installed something newer. While any tab holds the installation lock
the check waits. English pitfalls are asked about only when installed. An older pair gets a line with the date, the size
and `whats_new`, the button «Обновить» and a dot on «Словари Flib» in the menu; a cut-off or half pair gets a line only.
Any revision other than the published one counts as old, so a rollback is also offered as a new version. Nothing is
downloaded without the button; there is no check outside Settings.

## Publishing a new revision

1. `npm run build:dictionaries -- --dict <dict_base.db>` → `<out>/<revision>/{wty-en-en.zip, flibooster-en-ru.zip, build.json}`.
   The path is required; take the newest source, not the live app database.
   For the workflow, add an optional release asset `whats-new.json` = `{"ru": "…", "en": "…"}`: it becomes `whats_new`.
2. Upload both zips under `dictionaries/<revision>/`.
3. Compute `size` (`stat -c %s`) and `sha256` (`sha256sum`) of each uploaded file.
4. Upload `latest.json` **last** (after both zips are reachable), with `Cache-Control: no-cache`.

## What the extension does

Each run verifies all downloads before replacement. An interruption during import
can leave mixed revisions until the next repair.

- **Phase A — download, nothing changes.** For every title not installed at the manifest
  revision (or half-imported): download (`cache: 'no-cache'`, aborted after 60 s without data,
  `size` capped at 512 MB) and check the exact size and SHA-256. Check that each ZIP has one
  root `index.json` matching the expected title and revision. Every planned ZIP must pass
  before phase B starts. Any failure ends the run with the installed dictionaries untouched and
  the marker unchanged.
- **Phase B — destructive.** The marker becomes `'in-progress'`, then per title the verified
  bytes go to the import controller (`importDictionaryFromFile`; a `blob:` URL would be blocked
  by the CSP `connect-src *`). Everything per title runs inside the controller's own busy
  section (a busy controller refuses before deleting anything):

  1. the per-profile settings snapshot of the title is stored under
     `flibDictionarySettingsSnapshot`: while the title is installed and complete, its CURRENT
     entries (overwriting any stored copy); when it is absent or half-imported (a failed phase B),
     the stored copy from that earlier run;
  2. for a replace, the old data is deleted **without** a `databaseUpdated('delete')` broadcast
     and **without** removing the title's settings entries (a 'delete' broadcast makes every open
     page run `ensureDictionarySettings` while the title is gone, which drops the entry);
  3. import; then the settings are reconciled by the backend in ONE synchronous step on its live
     options (`reconcileDictionarySettings` → `applyDictionarySettingsReconcile`): exactly one entry
     per title, carrying the snapshot, nothing else in the list touched — so a concurrent edit from
     another page (a toggle, an alias, a parallel import's entry) is not lost. Only then the
     'import' broadcast refreshes every page (upstream order);
  4. the stored snapshot is removed as soon as the title's settings are applied (also after
     non-fatal importer errors); after a fatal import error it stays for the next run.

  Every open settings/welcome page's DictionaryController answers databaseUpdated and
  optionsChanged with `ensureDictionarySettings`. It runs in the backend as ONE atomic step
  (`Backend._onApiEnsureDictionarySettings`): fresh dictionary info from the database, then the
  live options fixed synchronously (`applyEnsuredDictionarySettings`), saved only if something
  changed. A settings generation counter (bumped by every `_saveOptions`) detects settings that
  moved while the database was read: the list is re-read up to 3 times, and if settings are still
  moving only missing entries are added, none removed on the strength of a possibly stale list.
  The old page-side versions read a cached (stale) dictionary list and wrote whole arrays computed
  from an earlier read — lost updates in either import order. Both backend APIs answer extension
  pages only (`isExtensionPageSender`).

  After the last import the pair is re-read; only a complete pair at the manifest revision sets
  the marker to `true`.

Where it runs:

- **Welcome page (first run).** Skipped when the marker is `true`. Status: «Загружаю словари
  Flib… (1 из 2)» with a progress bar, then «Словари установлены»; errors show the reason and
  «Повторить».
- **Settings → Dictionaries → «Установить / обновить словари Flib».** The same flow, ignoring
  the marker and `flibDictionariesRetryAfter`.
- **When the backend opens the welcome page by itself** (even with `showGuide` off, at most once
  per browser session): for each eligible pair whose marker is missing or `'in-progress'`,
  unless `flibDictionariesRetryAfter` is in the future (`shouldForceWelcome`). Every recorded
  failure sets it to now + 24 h, so a deterministic failure does not re-download the pair on
  every start; a tab closed mid-install records nothing and reopens on the next start.
- **Manifest unreachable** (404, invalid JSON/contract, offline, IndexedDB unavailable, e.g.
  Firefox private mode): «Словари временно недоступны, попробуйте позже» + retry. Nothing
  changes; `flibDictionariesRetryAfter` = now + 24 h, so a user who never got the pair is not
  shown the welcome page on every browser start. The same deferral follows a failed phase A.
- **Interrupted import** (tab closed): Yomitan writes the `dictionaries` summary row with
  `importSuccess: false` before the data and flips it to `true` at the end
  (`DictionaryImporter.importDictionary`), so the next run sees the flag and replaces that title.
  The marker stays `'in-progress'`, so the backend reopens the welcome page on the next browser
  start and the repair happens without user action. Failed batch writes also leave the title incomplete.
- **Failure in phase B** (import errors, shown as «ошибка импорта <title> (<importer text>)»;
  or a revision mismatch after import «версии словарей не совпадают…»): the marker stays
  `'in-progress'` and `flibDictionariesRetryAfter` = now + 24 h.

## State

| Key / store                                                                                          | Written by                                                                                                                                                                                                                                                              | Read by                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `chrome.storage.local.flibDictionariesProvisioned` (`true` \| `'in-progress'`)                       | orchestrator: `'in-progress'` before phase B; `true` after a verified complete pair (or an all-current plan)                                                                                                                                                            | `Backend._isProvisioningPending` → `shouldForceWelcome`; orchestrator `first-run` (skips on `true`)                          |
| `chrome.storage.local.flibDictionariesRetryAfter` (epoch ms)                                         | orchestrator: now + 24 h on every recorded failure (`unavailable`, phase A, phase B, post-import check); removed on success                                                                                                                                             | `Backend._isProvisioningPending` → `shouldForceWelcome` (a value more than 24 h ahead — clock moved back — counts as absent) |
| IndexedDB `dictionaries` rows (`title`, `revision`, `importSuccess`)                                 | `DictionaryImporter` via the import controller; deleted by the controller's replace path                                                                                                                                                                                | plan + post-import check via `api.getDictionaryInfo()`                                                                       |
| `chrome.storage.local.flibDictionarySettingsSnapshot` (`{[title]: {[profileId]: settings + index}}`) | import controller `_prepareProvisionedImport`: the current entries while the title is installed and complete (overwrite), else captured before deleting a replaced title if none is stored; `_importDictionaryFromZip`: removes the title once its settings are applied | import controller `_prepareProvisionedImport`, only when the title is absent or half-imported → `_addDictionarySettings`     |
| profile `options.dictionaries[]` entries                                                             | import controller `_addDictionarySettings` (reconcile by name, one `set` per profile, for a replace/update)                                                                                                                                                             | snapshot taken in `_prepareProvisionedImport`; `DictionaryController` lists                                                  |

The legacy `provisioningDone` key (bundled-zip era) is no longer read or written.

## Verifying

```bash
curl -s https://pub-5cf47e052a1b41d0ad8c4ddf5fc03c1e.r2.dev/dictionaries/latest.json | jq .
```

Fresh profile → welcome page shows the Flib dictionaries block with progress → «Словари
установлены»; Settings → Dictionaries lists both titles at the same `rev.`.
