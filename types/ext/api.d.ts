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

import type * as DictionarySettingsUtil from './dictionary-settings-util';
import type * as Anki from './anki';
import type * as AnkiConf from './anki-conf';
import type * as AnkiNoteBuilder from './anki-note-builder';
import type * as AnkiRoute from './anki-route';
import type * as Audio from './audio';
import type * as AudioDownloader from './audio-downloader';
import type * as Backend from './backend';
import type * as Core from './core';
import type * as Dictionary from './dictionary';
import type * as DictionaryDatabase from './dictionary-database';
import type * as DictionaryImporter from './dictionary-importer';
import type * as Environment from './environment';
import type * as Extension from './extension';
import type * as Language from './language';
import type * as Log from './log';
import type * as Settings from './settings';
import type * as SettingsModifications from './settings-modifications';
import type * as Translation from './translation';
import type * as Translator from './translator';
import type {ApiMessageNoFrameIdAny as ApplicationApiMessageNoFrameIdAny} from './application';
import type {
    ApiMap as BaseApiMap,
    ApiMapInit as BaseApiMapInit,
    ApiHandler as BaseApiHandler,
    ApiParams as BaseApiParams,
    ApiReturn as BaseApiReturn,
    ApiNames as BaseApiNames,
    ApiParam as BaseApiParam,
    ApiParamNames as BaseApiParamNames,
    ApiParamsAny as BaseApiParamsAny,
} from './api-map';

export type FindTermsDetails = {
    matchType?: Translation.FindTermsMatchType;
    deinflect?: boolean;
    primaryReading?: string;
};

export type ParseTextResultItem = {
    id: string;
    source: 'scanning-parser' | 'mecab';
    dictionary: null | string;
    index: number;
    content: ParseTextLine[];
};

export type ParseTextSegment = {
    text: string;
    reading: string;
    lemma?: string;
    lemmaReading?: string;
    headwords?: {
        term: string;
        reading: string;
        sources: Dictionary.TermSource[];
    }[][];
};

export type ParseTextLine = ParseTextSegment[];

export type InjectAnkiNoteMediaTermDefinitionDetails = {
    type: 'term';
    term: string;
    reading: string;
};

export type InjectAnkiNoteMediaKanjiDefinitionDetails = {
    type: 'kanji';
    character: string;
};

export type InjectAnkiNoteMediaDefinitionDetails = InjectAnkiNoteMediaTermDefinitionDetails | InjectAnkiNoteMediaKanjiDefinitionDetails;

export type InjectAnkiNoteMediaAudioDetails = AnkiNoteBuilder.AudioMediaOptions;

export type InjectAnkiNoteMediaScreenshotDetails = {
    tabId: number;
    frameId: number;
    format: Settings.AnkiScreenshotFormat;
    quality: number;
};

export type InjectAnkiNoteMediaClipboardDetails = {
    image: boolean;
    text: boolean;
};

export type InjectAnkiNoteMediaDictionaryMediaDetails = {
    dictionary: string;
    path: string;
};

export type InjectAnkiNoteDictionaryMediaResult = {
    dictionary: string;
    path: string;
    fileName: string | null;
};

export type GetMediaDetailsTarget = {
    path: string;
    dictionary: string;
};

export type GetTermFrequenciesDetailsTermReadingListItem = {
    term: string;
    reading: string | null;
};

export type FlibPhrasePrepared = {
    /** The address that was prepared: a later call for another one is refused (anki_route_switched). */
    server: string;
    /** The type is the user's own and its cards do not show `flib_media`: a saved video will not be seen. */
    videoHidden: boolean;
    /** Revision of our Phrases type, 16 hex. */
    modelRevision: string;
};

type ApiSurface = {
    applicationReady: {
        params: void;
        return: void;
    };
    optionsGet: {
        params: {
            optionsContext: Settings.OptionsContext;
        };
        return: Settings.ProfileOptions;
    };
    optionsGetFull: {
        params: void;
        return: Settings.Options;
    };
    termsFind: {
        params: {
            text: string;
            details: FindTermsDetails;
            optionsContext: Settings.OptionsContext;
        };
        return: {
            dictionaryEntries: Dictionary.TermDictionaryEntry[];
            originalTextLength: number;
        };
    };
    parseText: {
        params: {
            text: string | string[];
            optionsContext: Settings.OptionsContext;
            scanLength: number;
            useInternalParser: boolean;
            useMecabParser: boolean;
        };
        return: ParseTextResultItem[];
    };
    kanjiFind: {
        params: {
            text: string;
            optionsContext: Settings.OptionsContext;
        };
        return: Dictionary.KanjiDictionaryEntry[];
    };
    isAnkiConnected: {
        params: void;
        return: boolean;
    };
    getAnkiRoute: {
        params: {
            /** Bypass the 30 s route cache and re-probe now. */
            force?: boolean;
        };
        return: AnkiRoute.AnkiRoute;
    };
    getAnkiConnectVersion: {
        params: void;
        return: number | null;
    };
    addAnkiNote: {
        params: {
            note: Anki.Note;
        };
        return: Anki.NoteId | null;
    };
    updateAnkiNote: {
        params: {
            noteWithId: Anki.NoteWithId;
        };
        return: null;
    };
    getAnkiNoteInfo: {
        params: {
            notes: Anki.Note[];
            fetchAdditionalInfo: boolean;
        };
        return: Anki.NoteInfoWrapper[];
    };
    getAnkiNotesInfoByIds: {
        params: {
            noteIds: number[];
        };
        return: (Anki.NoteInfo | null)[];
    };
    findAnkiNotesInDeck: {
        params: {
            noteIds: Anki.NoteId[];
            deckName: string;
            modelName: string;
        };
        return: Anki.NoteId[];
    };
    injectAnkiNoteMedia: {
        params: {
            timestamp: number;
            definitionDetails: InjectAnkiNoteMediaDefinitionDetails;
            audioDetails: InjectAnkiNoteMediaAudioDetails | null;
            screenshotDetails: InjectAnkiNoteMediaScreenshotDetails | null;
            clipboardDetails: InjectAnkiNoteMediaClipboardDetails | null;
            dictionaryMediaDetails: InjectAnkiNoteMediaDictionaryMediaDetails[];
        };
        return: {
            screenshotFileName: string | null;
            clipboardImageFileName: string | null;
            clipboardText: string | null;
            audioFileName: string | null;
            dictionaryMedia: InjectAnkiNoteDictionaryMediaResult[];
            errors: Core.SerializedError[];
        };
    };
    viewNotes: {
        params: {
            noteIds: Anki.NoteId[];
            mode: Settings.AnkiNoteGuiMode;
            allowFallback: boolean;
        };
        return: Settings.AnkiNoteGuiMode;
    };
    suspendAnkiCardsForNote: {
        params: {
            noteId: Anki.NoteId;
        };
        return: number;
    };
    getTermAudioInfoList: {
        params: {
            source: Audio.AudioSourceInfo;
            term: string;
            reading: string;
            languageSummary: Language.LanguageSummary;
        };
        return: AudioDownloader.Info[];
    };
    commandExec: {
        params: {
            command: string;
            params?: Core.SerializableObject;
        };
        return: boolean;
    };
    sendMessageToFrame: {
        params: {
            frameId: number;
            message: ApplicationApiMessageNoFrameIdAny;
        };
        return: boolean;
    };
    broadcastTab: {
        params: {
            message: ApplicationApiMessageNoFrameIdAny;
        };
        return: boolean;
    };
    frameInformationGet: {
        params: void;
        return: Extension.ContentOrigin;
    };
    injectStylesheet: {
        params: {
            type: 'file' | 'code';
            value: string;
        };
        return: void;
    };
    getStylesheetContent: {
        params: {
            url: string;
        };
        return: string;
    };
    getEnvironmentInfo: {
        params: void;
        return: Environment.Info;
    };
    clipboardGet: {
        params: void;
        return: string;
    };
    lexiconAnalyzeText: {
        params: {
            text: string;
        };
        return: AnkiConf.AnalyzeTextResult;
    };
    lexiconAddKnownWord: {
        params: {
            word: string;
            source?: string;
            note?: string;
            context?: string;
        };
        return: boolean;
    };
    lexiconRemoveKnownWord: {
        params: {
            word: string;
        };
        return: boolean;
    };
    lexiconClipsStart: {
        params: AnkiConf.ClipsStartParams;
        return: AnkiConf.ClipsStartResult;
    };
    lexiconClipsStatus: {
        params: {
            jobId: string;
        };
        return: AnkiConf.ClipsStatusResult;
    };
    lexiconClipsPersist: {
        params: AnkiConf.ClipsPersistParams;
        return: AnkiConf.ClipsPersistResult;
    };
    lexiconClipsRecut: {
        params: AnkiConf.ClipsRecutParams;
        return: AnkiConf.ClipsRecutResult;
    };
    lexiconClipsStats: {
        params: void;
        return: AnkiConf.ClipsStatsResult;
    };
    lexiconClipsPrune: {
        params: AnkiConf.ClipsPruneParams;
        return: AnkiConf.ClipsPruneResult;
    };
    getZoom: {
        params: void;
        return: {
            zoomFactor: number;
        };
    };
    getDefaultAnkiFieldTemplates: {
        params: void;
        return: string;
    };
    getDictionaryInfo: {
        params: void;
        return: DictionaryImporter.Summary[];
    };
    purgeDatabase: {
        params: void;
        return: void;
    };
    getMedia: {
        params: {
            targets: GetMediaDetailsTarget[];
        };
        return: DictionaryDatabase.MediaDataStringContent[];
    };
    logGenericErrorBackend: {
        params: {
            error: Core.SerializedError;
            level: Log.LogLevel;
            context: Log.LogContext | undefined;
        };
        return: void;
    };
    logIndicatorClear: {
        params: void;
        return: void;
    };
    modifySettings: {
        params: {
            targets: SettingsModifications.ScopedModification[];
            source: string;
        };
        return: Core.Response<SettingsModifications.ModificationResult>[];
    };
    getSettings: {
        params: {
            targets: SettingsModifications.ScopedRead[];
        };
        return: Core.Response<SettingsModifications.ModificationResult>[];
    };
    setAllSettings: {
        params: {
            value: Settings.Options;
            source: string;
        };
        return: void;
    };
    /**
     * ensureDictionarySettings as one atomic backend step: fresh dictionary info, then the live
     * options are fixed synchronously and saved only if something changed. Returns whether it did.
     */
    ensureDictionarySettings: {
        params: {
            newDictionariesEnabled: boolean;
            source: string;
        };
        return: boolean;
    };
    /**
     * The settings side of a dictionary import, applied by the backend on its live options in one
     * synchronous step (applyDictionarySettingsReconcile). Extension pages only. Returns whether
     * anything changed.
     */
    reconcileDictionarySettings: {
        params: {
            request: DictionarySettingsUtil.DictionarySettingsReconcile;
            source: string;
        };
        return: boolean;
    };
    getOrCreateSearchPopup: {
        params: {
            focus?: boolean | 'ifCreated';
            text?: string;
        };
        return: {
            tabId: number | null;
            windowId: number;
        };
    };
    isTabSearchPopup: {
        params: {
            tabId: number;
        };
        return: boolean;
    };
    triggerDatabaseUpdated: {
        params: {
            type: Backend.DatabaseUpdateType;
            cause: Backend.DatabaseUpdateCause;
        };
        return: void;
    };
    testMecab: {
        params: void;
        return: true;
    };
    testYomitanApi: {
        params: {
            url: string;
        };
        return: true;
    };
    isTextLookupWorthy: {
        params: {
            text: string;
            language: string;
        };
        return: boolean;
    };
    getTermFrequencies: {
        params: {
            termReadingList: GetTermFrequenciesDetailsTermReadingListItem[];
            dictionaries: string[];
        };
        return: Translator.TermFrequencySimple[];
    };
    findAnkiNotes: {
        params: {
            query: string;
        };
        return: Anki.NoteId[];
    };
    openCrossFramePort: {
        params: {
            targetTabId: number;
            targetFrameId: number;
        };
        return: {
            targetTabId: number;
            targetFrameId: number;
        };
    };
    requestBackendReadySignal: {
        params: void;
        return: boolean;
    };
    getLanguageSummaries: {
        params: void;
        return: Language.LanguageSummary[];
    };
    heartbeat: {
        params: void;
        return: void;
    };
    forceSync: {
        params: void;
        return: void;
    };
    flibRecordEvent: {
        params: {
            type: import('flib-events').FlibRouteEventType;
            lemmas: string[];
        };
        return: boolean;
    };
    flibGatewayExamples: {
        params: {
            word: string;
            kind?: string;
            limit?: number;
        };
        return: import('flib-gateway').ExamplesResponse;
    };
    flibPosDetect: {
        params: {
            word: string;
            sentence: string;
            translate: boolean;
        };
        return: import('flib-gateway').PosTranslationResult;
    };
    flibSenseResolve: {
        params: {
            body: import('flib-gateway').SenseRequest;
        };
        return: import('flib-gateway').SenseAnswer;
    };
    flibSenseCancel: {
        params: void;
        return: void;
    };
    flibSentenceTranslate: {
        params: {
            sentence: string;
            useCache: boolean;
        };
        return: import('flib-gateway').TranslationResult;
    };
    flibSentenceTranslationGet: {
        params: {
            sentence: string;
        };
        return: {translation: string | null};
    };
    flibEnrichNote: {
        params: import('flib-gateway').EnrichRequest;
        return: import('flib-gateway').EnrichReport;
    };
    flibGatewayRedeemClips: {
        params: {
            token: string;
        };
        return: import('flib-gateway').RedeemResult;
    };
    flibGatewayGetClip: {
        params: {
            clipId: string;
        };
        return: import('flib-gateway').ClipInfo;
    };
    flibGatewayClipData: {
        params: {
            clipId: string;
        };
        return: import('flib-gateway').ClipDataMessage;
    };
    flibGatewayStatus: {
        params: void;
        return: import('flib-gateway-examples').GatewayStatus;
    };
    /**
     * Права и расход ключа (GET /v1/me/access). Коды ошибок — FlibGatewayClient.getKeyAccess и flib_key_changed.
     * `params` — что страница прочитала перед вызовом.
     */
    flibYoutubeFetch: {
        params: Omit<import('../../ext/js/background/flib-youtube-proxy.js').ProxyRequest, 'action'>;
        return: import('../../ext/js/background/flib-youtube-proxy.js').ProxyResponse;
    };
    flibYoutubeGetState: {
        params: void;
        return: {
            beta: boolean;
            panelVisible: boolean;
            theme: string;
            hotkeys: import('settings').GlobalFlibYoutubeHotkeys;
        };
    };
    flibYoutubeSetPanelVisible: {
        params: {visible: boolean};
        return: void;
    };
    flibYoutubeRouteClip: {
        params: void;
        return: {kind: 'clip', videoId: string} | {kind: 'site'} | {kind: 'error'};
    };
    flibYoutubeTranslateLines: {
        /**
         * `videoId` + `cues` (one EN-track timing per line, integers, from_ms < to_ms): the lines translated by this
         * call are contributed to the gateway's shared subtitle base; missing or invalid — no contribution.
         */
        params: {lines: string[], videoId?: string, cues?: Array<{seg_index: number, from_ms: number, to_ms: number}>};
        return: {results: Array<{ru: string} | {error: string}>, stopCode?: string, retryAfterSec?: number, stopStatus?: number};
    };
    flibYoutubeStorageGetAll: {
        params: void;
        return: {items: Record<string, string>};
    };
    flibYoutubeStorageSet: {
        params: {items: Record<string, string>};
        return: void;
    };
    flibYoutubeStorageRemove: {
        params: {keys: string[]};
        return: void;
    };
    flibKeyAccess: {
        params: import('flib-secret-store').FlibSecretsIdentity;
        return: import('flib-gateway').KeyAccessAnswer;
    };
    flibSecretsGet: {
        params: void;
        return: import('flib-secret-store').FlibSecretsView;
    };
    flibSecretsSet: {
        params: {
            personalKey?: string;
            gatewayUrl?: string;
            /** Скрыть заметку миграции. */
            dismissMigrationNote?: boolean;
        };
        return: import('flib-secret-store').FlibSecretsView;
    };
    flibGatewayWordExamplesStart: {
        params: {
            words: string[];
            perWord?: number;
        };
        return: import('flib-gateway-examples').WordExamplesStartResult;
    };
    flibGatewayWordExamplesPoll: {
        params: {
            jobId: string;
        };
        return: import('flib-gateway-examples').WordExamplesPollResult;
    };
    flibGatewayWordExamplesCancel: {
        params: {
            jobId: string;
        };
        return: boolean;
    };
    flibGatewayExamplesBatch: {
        params: {
            targets: import('flib-gateway').ExamplesBatchTarget[];
            limit?: number;
            rank?: 'plain' | 'known';
        };
        return: import('flib-gateway').ExamplesBatchResponse;
    };
    flibGatewayUnderstandableStart: {
        params: {
            targets: import('flib-gateway').ExamplesBatchTarget[];
            limit?: number;
            excludeVideoIds?: string[];
        };
        return: import('flib-gateway').UnderstandableStartResult;
    };
    flibGatewayUnderstandablePoll: {
        params: {
            jobId: string;
        };
        return: import('flib-gateway').UnderstandableJob;
    };
    flibGatewayUnderstandableCancel: {
        params: {
            jobId: string;
        };
        return: void;
    };
    /** Extension pages only. Stores a transcoded gateway clip in Anki's media folder. */
    flibStoreAnkiMedia: {
        params: {
            /** `flib-<sha256 hex>.webm`. */
            fileName: string;
            /** WebM bytes in standard base64, at most 20 MB of characters. */
            base64: string;
            /** For a phrase: only a running Anki may store it. Errors then also: anki_closed, anki_route_switched, anki_note_failed (no answer in time). */
            noFallback?: boolean;
            /** With `noFallback`: the address of `flibPhrasePrepare`, the request goes there or nowhere. */
            server?: string;
        };
        /** Always the requested name: any other answer from AnkiConnect is flib_media_not_stored. */
        return: {
            fileName: string;
        };
    };
    /**
     * Extension pages only. Exact (case-sensitive) name; positive answers are cached for a minute.
     * `false` only when the model exists and lacks the field. Errors: flib_anki_unavailable
     * (AnkiConnect disabled or unreachable), flib_anki_model_unknown, or the AnkiConnect error.
     */
    flibAnkiModelHasField: {
        params: {
            modelName: string;
            fieldName: string;
            /** For a phrase: only a running Anki may answer, the cache is not used. Errors then also: anki_closed, anki_route_switched, anki_note_failed (no answer in time). */
            noFallback?: boolean;
            /** With `noFallback`: the address of `flibPhrasePrepare`, the request goes there or nowhere. */
            server?: string;
        };
        return: boolean;
    };
    /**
     * Extension pages only. Errors: anki_closed, anki_model_outdated (the type cannot take the phrase: a name in
     * another letter case, a write that did not land), anki_model_failed, anki_route_switched.
     */
    flibPhrasePrepare: {
        params: void;
        return: FlibPhrasePrepared;
    };
    /**
     * Extension pages only, as the two below. `server` is the address of `flibPhrasePrepare`; another current one is
     * anki_route_switched. Other errors of all three: flib_bad_request, anki_closed, anki_note_failed.
     */
    flibPhraseFind: {
        params: {
            server: string;
            deckName: string;
            front: string;
            englishWord: string;
        };
        /** The notes of the same card, oldest first. */
        return: {noteIds: number[]};
    };
    /** Errors also: anki_model_outdated (prepare again), anki_deck_failed. */
    flibPhraseAdd: {
        params: {
            server: string;
            deckName: string;
            fields: Record<string, string>;
            tags: string[];
        };
        /** `existed`: the card was there already, nothing was added. */
        return: {noteId: number, existed: boolean};
    };
    /** Adds to `flib_media` and writes nothing else. Errors also: anki_note_gone (deleted, or in another deck or type), anki_model_outdated. */
    flibPhraseUpdateMedia: {
        params: {
            server: string;
            noteId: number;
            deckName: string;
            /** Output of `buildFlibMediaFieldHtml`. */
            html: string;
        };
        return: Record<string, never>;
    };
    /**
     * Extension pages only. Fills the empty Audio_expression, Audio_front and ExpressionTranslate of a phrase note.
     * Errors: flib_secret_forbidden, flib_bad_request, nothing else; the rest is in the report: the codes of the
     * gateway, `flib_timeout` (the time is over) and, in a failed step, anki_route_switched, anki_closed,
     * anki_note_failed, anki_note_gone, anki_model_outdated, flib_media_not_stored. No key: both steps are skipped with
     * its code; a phrase longer than `FLIB_SENTENCE_MAX_CHARS`: both are skipped with flib_sentence_too_long.
     */
    flibPhraseEnrich: {
        params: {
            server: string;
            noteId: number;
            /** Output of `phraseSpeechTexts`, as `front`. */
            expression: string;
            /** null — no blank: `Audio_front` stays empty. */
            front: string | null;
            /** May the cache of translations be used, as for `flibSentenceTranslate`. */
            useCache: boolean;
        };
        return: import('flib-gateway').PhraseEnrichReport;
    };
};

type ApiExtraArgs = [sender: chrome.runtime.MessageSender];

export type ApiNames = BaseApiNames<ApiSurface>;

export type ApiMap = BaseApiMap<ApiSurface, ApiExtraArgs>;

export type ApiMapInit = BaseApiMapInit<ApiSurface, ApiExtraArgs>;

export type ApiHandler<TName extends ApiNames> = BaseApiHandler<ApiSurface[TName], ApiExtraArgs>;

export type ApiHandlerNoExtraArgs<TName extends ApiNames> = BaseApiHandler<ApiSurface[TName], []>;

export type ApiParams<TName extends ApiNames> = BaseApiParams<ApiSurface[TName]>;

export type ApiParam<TName extends ApiNames, TParamName extends BaseApiParamNames<ApiSurface[TName]>> = BaseApiParam<ApiSurface[TName], TParamName>;

export type ApiReturn<TName extends ApiNames> = BaseApiReturn<ApiSurface[TName]>;

export type ApiParamsAny = BaseApiParamsAny<ApiSurface>;

export type ApiMessageAny = {[name in ApiNames]: ApiMessage<name>}[ApiNames];

type ApiMessage<TName extends ApiNames> = {
    action: TName;
    params: ApiParams<TName>;
};

// postMessage API (i.e., API endpoints called via postMessage, either through ServiceWorker on Chrome or a MessageChannel port on Firefox)

type PmApiSurface = {
    drawMedia: {
        params: {
            requests: DrawMediaRequest[];
        };
        return: void;
    };
    connectToDatabaseWorker: {
        params: void;
        return: void;
    };
    drawBufferToCanvases: {
        params: {
            buffer: ArrayBuffer;
            width: number;
            height: number;
            canvasIndexes: number[];
            generation: number;
        };
        return: void;
    };
    drawDecodedImageToCanvases: {
        params: {
            decodedImage: VideoFrame | ImageBitmap;
            canvasIndexes: number[];
            generation: number;
        };
        return: void;
    };
    registerOffscreenPort: {
        params: void;
        return: void;
    };
    registerDatabasePort: {
        params: void;
        return: void;
    };
};

type DrawMediaRequest = {
    path: string;
    dictionary: string;
    canvas: OffscreenCanvas;
};

type PmApiExtraArgs = [ports: readonly MessagePort[] | null];

export type PmApiNames = BaseApiNames<PmApiSurface>;

export type PmApiMap = BaseApiMap<PmApiSurface, PmApiExtraArgs>;

export type PmApiMapInit = BaseApiMapInit<PmApiSurface, PmApiExtraArgs>;

export type PmApiHandler<TName extends PmApiNames> = BaseApiHandler<PmApiSurface[TName], PmApiExtraArgs>;

export type PmApiHandlerNoExtraArgs<TName extends PmApiNames> = BaseApiHandler<PmApiSurface[TName], []>;

export type PmApiParams<TName extends PmApiNames> = BaseApiParams<PmApiSurface[TName]>;

export type PmApiParam<TName extends PmApiNames, TParamName extends BaseApiParamNames<PmApiSurface[TName]>> = BaseApiParam<PmApiSurface[TName], TParamName>;

export type PmApiReturn<TName extends PmApiNames> = BaseApiReturn<PmApiSurface[TName]>;

export type PmApiParamsAny = BaseApiParamsAny<PmApiSurface>;

export type PmApiMessageAny = {[name in PmApiNames]: PmApiMessage<name>}[PmApiNames];

type PmApiMessage<TName extends PmApiNames> = {
    action: TName;
    params: PmApiParams<TName>;
};
