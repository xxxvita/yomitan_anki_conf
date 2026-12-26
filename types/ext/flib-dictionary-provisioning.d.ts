/*
 * Copyright (C) 2025  Yomitan Authors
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

/**
 * One remote pair per manifest (latest.json for base, traps/latest.json for traps), schema 1.
 * Contract (docs/deploy/provisioning-dictionary.md):
 * - `schema` is exactly the number 1; any other value is rejected (a breaking change bumps it).
 * - `revision` is the one build fingerprint both zips carry in their index.json `revision`.
 *   Entries have no revision of their own: the pair is released and installed as a unit.
 * - `published_at` is an ISO-8601 timestamp (informational, must parse).
 * - `dictionaries` lists exactly the selected pair titles, each once.
 * Unknown extra keys are ignored.
 */
export type RemoteManifest = {
    schema: 1;
    revision: string;
    published_at: string;
    dictionaries: RemoteManifestEntry[];
    /** Optional, shown as plain text in Settings; anything but texts is ignored. Read only by describeDictionaryUpdate. */
    whats_new?: unknown;
};

export type RemoteManifestEntry = {
    /** Must equal the zip's index.json `title`. */
    title: string;
    /** Bare zip file name (`[A-Za-z0-9._-]+\.zip`); equals the last path segment of `url`. */
    file: string;
    /** Absolute https URL on the base URL's host, under the base URL's path. */
    url: string;
    /** Exact zip size in bytes. */
    size: number;
    /** Lower-case hex SHA-256 of the zip bytes. */
    sha256: string;
};

/** The subset of `import('dictionary-importer').Summary` the provisioning logic reads. */
export type InstalledDictionary = {
    title: string;
    revision: string;
    /** `false` = the import never finished (see DictionaryImporter); absent = pre-field import, treated as complete. */
    importSuccess?: boolean;
};

/** `skip`: present at the manifest revision; `import`: absent; `replace`: outdated or half-imported. */
export type PlanAction = 'skip' | 'import' | 'replace';

export type PlanReason = 'current' | 'missing' | 'outdated' | 'incomplete';

export type PlanItem = {
    entry: RemoteManifestEntry;
    action: PlanAction;
    reason: PlanReason;
};

/** One or two sentences about the new version, per UI language; an absent language falls back to the other one. */
export type WhatsNew = {ru?: string, en?: string};

/**
 * What Settings says about the pair on the server. `incomplete`: an import was cut off or half of the pair is missing.
 * `size`: bytes that would be downloaded.
 */
export type DictionaryUpdate = {
    state: 'current' | 'update' | 'incomplete' | 'not-installed';
    publishedAt: string;
    size: number;
    whatsNew: WhatsNew | null;
};

/** `null` = the server did not answer, or its answer was not valid. */
export type DictionaryUpdateCheck = {update: DictionaryUpdate | null};

export type PairCheck = {ok: true} | {ok: false, message: string};

export type ValidationResult = {ok: true, manifest: RemoteManifest} | {ok: false, error: string};

/** Stored under FLIB_PROVISIONED_MARKER_KEY; absent (`null` here) = never installed. */
export type MarkerValue = true | 'in-progress';

export type ProvisioningStatus =
    | {state: 'checking'}
    | {state: 'downloading', index: number, count: number, title: string, loaded: number, total: number}
    | {state: 'importing', index: number, count: number, title: string, replace: boolean}
    | {state: 'installed'}
    | {state: 'up-to-date'}
    | {state: 'busy'}
    | {state: 'unavailable'}
    | {state: 'failed', message: string};

/** What a run ended with. `already-done` = first-run mode found the marker set and did nothing. */
export type ProvisioningOutcome = 'already-done' | 'installed' | 'up-to-date' | 'busy' | 'unavailable' | 'failed';

export type DictionarySource = 'base' | 'traps';

export type ProvisioningMode = 'first-run' | 'repair';

/**
 * Everything the orchestrator touches outside itself; injected so the flow is unit-testable.
 */
export type ProvisioningDependencies = {
    fetch: (url: string, init?: RequestInit) => Promise<Response>;
    getDictionaryInfo: () => Promise<InstalledDictionary[]>;
    getMarker: () => Promise<MarkerValue | null>;
    setMarker: (value: MarkerValue) => Promise<void>;
    /** Epoch ms before which the backend must not force the welcome page; `null` removes it. */
    setRetryAfter: (value: number | null) => Promise<void>;
    now: () => number;
    sha256Hex: (data: ArrayBuffer) => Promise<string>;
    /**
     * Imports the verified zip of `title` through the dictionary import controller
     * (importDictionaryFromFile). With `replace` the controller persists that title's per-profile
     * settings, deletes the old data and re-imports with them, all inside its own busy section.
     * Resolves with that flow's errors.
     */
    importFile: (file: File, title: string, replace: boolean) => Promise<Error[]>;
    /** Reconcile settings after an interruption between committing data and saving settings. */
    recoverSettings?: (title: string) => Promise<void>;
    /** Runs `callback` holding a cross-tab exclusive lock; resolves `null` (without calling it) if the lock is held elsewhere. */
    withExclusiveLock: <T>(callback: () => Promise<T>) => Promise<T | null>;
    onStatus: (status: ProvisioningStatus) => void;
};
