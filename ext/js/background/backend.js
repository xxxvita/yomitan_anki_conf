/*
 * Copyright (C) 2023-2025  Yomitan Authors
 * Copyright (C) 2016-2022  Yomichan Authors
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

import {TRAPS_PAIR, isTrapsDictionary} from '../data/flib-traps.js';
import {AccessibilityController} from '../accessibility/accessibility-controller.js';
import {AnkiConfClient} from '../comm/anki-conf-client.js';
import {AnkiConnect} from '../comm/anki-connect.js';
import {AnkiRouteResolver} from '../comm/anki-route.js';
import {ClipboardMonitor} from '../comm/clipboard-monitor.js';
import {ClipboardReader} from '../comm/clipboard-reader.js';
import {FlibGatewayClient, createFlibError, encodeBase64Chunked, normalizeWordExamplesRequest} from '../comm/flib-gateway-client.js';
import {Mecab} from '../comm/mecab.js';
import {YomitanApi} from '../comm/yomitan-api.js';
import {createApiMap, invokeApiMapHandler} from '../core/api-map.js';
import {ExtensionError} from '../core/extension-error.js';
import {fetchText} from '../core/fetch-utilities.js';
import {logErrorLevelToNumber} from '../core/log-utilities.js';
import {log} from '../core/log.js';
import {isObjectNotArray} from '../core/object-utilities.js';
import {clone, deferPromise, promiseTimeout} from '../core/utilities.js';
import {generateAnkiNoteMediaFileName, INVALID_NOTE_ID, isNoteDataValid} from '../data/anki-util.js';
import {arrayBufferToBase64} from '../data/array-buffer-util.js';
import {applyDictionarySettingsReconcile, applyEnsuredDictionarySettings} from '../data/dictionary-settings-util.js';
import {FLIB_PROVISIONED_MARKER_KEY, FLIB_RETRY_AFTER_KEY, FLIB_SETTINGS_SNAPSHOT_KEY, TRAPS_MARKER_KEY, TRAPS_RETRY_KEY, shouldForceWelcome} from '../data/flib-dictionary-provisioning.js';
import {buildOutboxRecord} from '../data/flib-event-envelope.js';
import {FlibEventsDatabase} from '../data/flib-events-database.js';
import {FLIB_SENTENCE_MAX_CHARS, normalizeSentenceKey} from '../data/flib-pos.js';
import {FLIB_SENTENCE_CACHE_TIMEOUT_MS, FlibSentenceCache} from '../data/flib-sentence-cache.js';
import {FLIB_BASE_MODEL, loadFlibAnkiModels} from '../data/flib-anki-models.js';
import {loadFlibEnrichPrompts, normalizeEnrichCards} from '../data/flib-enrich.js';
import {isModelMissingError} from './flib-anki-setup.js';
import {FlibCardEnricher} from './flib-card-enricher.js';
import {FlibPhraseEnricher} from './flib-phrase-enricher.js';
import {getAnkiRouteErrorCode, PHRASE_REQUEST_TIMEOUT_MS, PhraseModelPreparer, requirePhraseServer, withPhraseTimeout} from './flib-phrase-model.js';
import {FlibPhraseNotes} from './flib-phrase-notes.js';
import {mayUseSentenceCache} from './flib-sentence-cache-policy.js';
import {isTrustedFlibGatewayUrl, normalizeFlibGatewayUrl, normalizeFlibPersonalKey, resolveFlibGatewayBase} from '../data/flib-service-config.js';
import {parseRoutePuzzleId, pickSenderUrl} from '../data/flib-host.js';
import {FlibEventsSender} from './flib-events-sender.js';
import {FlibYoutubeContribute} from './flib-youtube-contribute.js';
import {FlibYoutubeBeta} from './flib-youtube-beta.js';
import {FlibYoutubeProxy} from './flib-youtube-proxy.js';
import {FlibYoutubeRoute} from './flib-youtube-route.js';
import {FlibYoutubeTranslate} from './flib-youtube-translate.js';
import {FlibYoutubeStorage} from './flib-youtube-storage.js';
import {OptionsUtil} from '../data/options-util.js';
import {getAllPermissions, hasPermissions, hasRequiredPermissionsForOptions} from '../data/permissions-util.js';
import {getFlibAnkiMediaErrorCode} from '../data/flib-anki-media.js';
import {bootstrapVideoExamplesField} from '../data/video-examples-bootstrap.js';
import {DictionaryDatabase} from '../dictionary/dictionary-database.js';
import {mergeFlibMediaFieldHtml} from '../display/gateway-examples-util.js';
import {Environment} from '../extension/environment.js';
import {CacheMap} from '../general/cache-map.js';
import {ObjectPropertyAccessor} from '../general/object-property-accessor.js';
import {getBrowserUiLanguage, resolveUiLanguage, setUiLanguage, translate} from '../i18n/ui-language.js';
import {distributeFuriganaInflected, isCodePointJapanese, convertKatakanaToHiragana as jpConvertKatakanaToHiragana} from '../language/ja/japanese.js';
import {getLanguageSummaries, isTextLookupWorthy} from '../language/languages.js';
import {Translator} from '../language/translator.js';
import {AudioDownloader} from '../media/audio-downloader.js';
import {getFileExtensionFromAudioMediaType, getFileExtensionFromImageMediaType} from '../media/media-util.js';
import {isExtensionPageSender, redactOptionsFull, redactProfileOptions, targetTouchesFlibSecret} from './flib-options-redaction.js';
import {FlibWordExamplesJobs} from './flib-word-examples-jobs.js';
import {FlibSecretStore, getUrlNotMigratedNote, blankFlibServiceInOptions, carryFlibKeyIntoOptions, describeDroppedKeyProfiles, findDroppedKeyProfiles, findFlibSecretsInOptions, maskFlibPersonalKey} from '../data/flib-secret-store.js';
import {ClipboardReaderProxy, DictionaryDatabaseProxy, OffscreenProxy, TranslatorProxy} from './offscreen-proxy.js';
import {createSchema, normalizeContext} from './profile-conditions-util.js';
import {RequestBuilder} from './request-builder.js';
import {injectStylesheet} from './script-manager.js';
import {registerYouTubeEmbedRefererRule} from './youtube-embed-referer.js';

/**
 * Потолок клипа, отдаваемого через сообщение (см. _onApiFlibGatewayClipData).
 */
const FLIB_CLIP_MESSAGE_MAX_BYTES = 25 * 1024 * 1024;

/** Максимум запомненных заданий «Понятные» (старейшие вытесняются). */
const FLIB_UNDERSTANDABLE_MAX_JOBS = 50;

/** Статусы задания «Понятные», после которых запись владельца не нужна. */
const FLIB_UNDERSTANDABLE_TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);
/**
 * «Понятные» (K4): a job its page has not polled for this long is DELETEd at the gateway — the page closed without
 * cancelling (popup unloaded, tab gone). The page polls at most every 5 s, so a live job is never hit.
 */
const FLIB_UNDERSTANDABLE_WATCHDOG_MS = 15000;
/** Cap on awaiting the DELETE of a replaced «Понятные» job before the new start proceeds. */
const FLIB_UNDERSTANDABLE_REPLACE_WAIT_MS = 2000;

/** How long a positive `flibAnkiModelHasField` answer is reused. */
const FLIB_MODEL_FIELDS_CACHE_MS = 60 * 1000;

/** `flibAnkiModelHasField` cache entries kept at most; the map is cleared when full. */
const FLIB_MODEL_FIELDS_CACHE_MAX_ENTRIES = 32;

/** A file of a phrase (up to 20 MB of base64, which AnkiConnect reads slowly) must be stored by then. */
const FLIB_PHRASE_MEDIA_TIMEOUT_MS = 60_000;

/**
 * @param {string} personalKey
 * @returns {?('flib_key_missing'|'flib_key_invalid')} null — ключ годится.
 */
function getFlibKeyProblem(personalKey) {
    const {valid, value} = normalizeFlibPersonalKey(personalKey);
    if (!valid) { return 'flib_key_invalid'; }
    return value === '' ? 'flib_key_missing' : null;
}

/**
 * @param {import('anki-route').AnkiRoute} route
 * @returns {boolean} true when a live AnkiConnect answers on the route.
 */
function isLiveAnkiRoute(route) {
    return route.mode === 'core' || route.mode === 'direct';
}

/**
 * This class controls the core logic of the extension, including API calls
 * and various forms of communication between browser tabs and external applications.
 */
/** How many times ensureDictionarySettings reads the dictionary list while settings keep changing. */
const ENSURE_DICTIONARY_SETTINGS_ATTEMPTS = 3;

export class Backend {
    /**
     * @param {import('../extension/web-extension.js').WebExtension} webExtension
     */
    constructor(webExtension) {
        /** @type {import('../extension/web-extension.js').WebExtension} */
        this._webExtension = webExtension;
        /** @type {Environment} */
        this._environment = new Environment();
        /**
         * Bumped by every _saveOptions; lets ensureDictionarySettings notice settings that moved while it read the DB.
         * @type {number}
         */
        this._settingsGeneration = 0;
        /** @type {AnkiConnect} */
        this._anki = new AnkiConnect();
        /** @type {AnkiConfClient} */
        this._ankiConf = new AnkiConfClient();
        /**
         * Выбирает путь к Anki: anki_conf Core, если он запущен, иначе прямой
         * AnkiConnect на 8765. См. ext/js/comm/anki-route.js.
         * @type {AnkiRouteResolver}
         */
        this._ankiRouteResolver = new AnkiRouteResolver({
            fetch: (input, init) => fetch(input, init),
            now: () => Date.now(),
        });
        /** @type {boolean} Последний применённый маршрут: никто не ответил. */
        this._wasAnkiRouteDead = false;
        // Сетевой отказ AnkiConnect-вызова → переопределить маршрут; безопасные
        // действия AnkiConnect повторит один раз на новом адресе.
        this._anki.networkFailureHandler = this._onAnkiNetworkFailure.bind(this);
        /**
         * Memoises the AnkiConnect config snapshot the video-examples bootstrap
         * last ran against, so it doesn't refire on every options-apply.
         * Cleared on connect-failed so retry happens when Anki comes online.
         * @type {?string}
         */
        this._videoExamplesBootstrapSignature = null;
        /**
         * Field names per `${server}\u0000${modelName}` for flibAnkiModelHasField.
         * Only answers that contain the asked field are reused; cleared after
         * every bootstrap run (it may have added fields).
         * @type {Map<string, {fields: string[], expiresAt: number}>}
         */
        this._flibModelFieldsCache = new Map();
        /**
         * Ключ и адрес шлюза: IndexedDB `flib-secrets`, недоступная
         * контент-скриптам (C1, см. flib-secret-store.js). Глобальные, не по
         * профилям; чтение кэшируется в хранилище и сбрасывается на set.
         * @type {FlibSecretStore}
         */
        this._flibSecretStore = new FlibSecretStore();
        /**
         * Миграция ключа из настроек подтверждена (запись в хранилище есть).
         * ⚠️ Пока false, _saveOptions НЕ стирает flibService: иначе при
         * сломанной IndexedDB первое же сохранение любой настройки уничтожило
         * бы единственную копию ключа.
         * @type {boolean}
         */
        this._flibSecretsMigrated = false;
        /** @type {?Promise<void>} Идущая миграция — один прогон на всех ждущих. */
        this._flibSecretsMigration = null;
        /**
         * Клиент шлюза Flib. Ключ и адрес читаются из flib-secrets на каждом
         * запросе (из кэша хранилища): смена ключа в настройках действует сразу.
         * @type {FlibGatewayClient}
         */
        this._flibGateway = new FlibGatewayClient({
            fetch: (input, init) => fetch(input, init),
            // C1: ключ и адрес — из flib-secrets (IndexedDB), не из настроек.
            getBase: async () => (await this._getFlibSecrets()).gatewayUrl,
            getKey: async () => (await this._getFlibSecrets()).personalKey,
        });
        /**
         * Бета «панель субтитров на youtube.com»: регистрация сценариев, видимость панели, тема.
         * @type {FlibYoutubeBeta}
         */
        this._flibYoutubeBeta = new FlibYoutubeBeta();
        /** @type {() => boolean} Прокси и хранилище слоя — только при включённой бете (I1). */
        const flibYoutubeEnabled = () => this._flibYoutubeBeta.isEnabled();
        /** @type {FlibYoutubeStorage} */
        this._flibYoutubeStorage = new FlibYoutubeStorage(chrome.storage.local, flibYoutubeEnabled);
        /** @type {FlibYoutubeRoute} */
        this._flibYoutubeRoute = new FlibYoutubeRoute({gateway: this._flibGateway, isEnabled: flibYoutubeEnabled});
        /**
         * Вклад «Перевести» в общую базу субтитров шлюза личным ключом; отметки отправленного — в
         * chrome.storage.local `flibYoutubeContributed` (инкогнито — в памяти).
         * @type {FlibYoutubeContribute}
         */
        this._flibYoutubeContribute = new FlibYoutubeContribute({
            post: async (videoId, cues) => await this._flibGateway.contributeSubtitles(videoId, cues),
            storage: chrome.storage.local,
            log,
        });
        /** @type {FlibYoutubeTranslate} */
        this._flibYoutubeTranslate = new FlibYoutubeTranslate({
            translate: async (key, sender) => await this._translateSentenceCached(key, mayUseSentenceCache(true, sender)),
            isEnabled: flibYoutubeEnabled,
            contribute: async (videoId, cues, options) => await this._flibYoutubeContribute.contribute(videoId, cues, options),
        });
        /** @type {FlibYoutubeProxy} */
        this._flibYoutubeProxy = new FlibYoutubeProxy({fetchImpl: (url, init) => fetch(url, init), isEnabled: flibYoutubeEnabled});
        /**
         * Отправщик очереди событий маршрута. flush() не бросает; пауза
         * живёт в chrome.storage.local, остальное состояние — в памяти.
         * @type {FlibEventsSender}
         */
        this._flibEventsSender = new FlibEventsSender({
            getDatabase: () => this._getFlibEventsDatabase(),
            gateway: this._flibGateway,
            getKey: async () => (await this._getFlibSecrets()).personalKey,
            storage: chrome.storage.local,
            now: () => Date.now(),
            setTimer: (callback, delay) => setTimeout(callback, delay),
            clearTimer: (handle) => { clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (handle)); },
            log,
        });
        /**
         * jobId → владелец (`tab:frame`) заданий «Понятные»; максимум
         * {@link FLIB_UNDERSTANDABLE_MAX_JOBS}, старейшие вытесняются.
         * @type {Map<string, string>}
         */
        this._flibUnderstandableJobs = new Map();
        /**
         * jobId → watchdog timer of an entry in `_flibUnderstandableJobs` (K4): fires the gateway DELETE when
         * the job is not polled for {@link FLIB_UNDERSTANDABLE_WATCHDOG_MS}; re-armed by each poll, cleared when the
         * job ends, is cancelled or is evicted.
         * @type {Map<string, ReturnType<typeof setTimeout>>}
         */
        this._flibUnderstandableWatchdogs = new Map();
        /**
         * jobId → number of polls in flight: the watchdog is paused while a poll is awaited (a slow poll must not
         * get its job DELETEd) and re-armed when the last one settles.
         * @type {Map<string, number>}
         */
        this._flibUnderstandablePolling = new Map();
        /**
         * Задания word_examples для опроса со страницы (start + poll), см.
         * flib-word-examples-jobs.js — почему не одно долгое сообщение.
         * @type {FlibWordExamplesJobs}
         */
        this._flibWordExamplesJobs = new FlibWordExamplesJobs({
            run: (words, options) => this._flibGateway.runWordExamplesJob(words, options),
        });
        /** @type {Mecab} */
        this._mecab = new Mecab();

        if (!chrome.offscreen) {
            /** @type {?OffscreenProxy} */
            this._offscreen = null;
            /** @type {DictionaryDatabase|DictionaryDatabaseProxy} */
            this._dictionaryDatabase = new DictionaryDatabase();
            /** @type {Translator|TranslatorProxy} */
            this._translator = new Translator(this._dictionaryDatabase);
            /** @type {ClipboardReader|ClipboardReaderProxy} */
            this._clipboardReader = new ClipboardReader(
                (typeof document === 'object' && document !== null ? document : null),
                '#clipboard-paste-target',
                '#clipboard-rich-content-paste-target',
            );
        } else {
            /** @type {?OffscreenProxy} */
            this._offscreen = new OffscreenProxy(webExtension);
            /** @type {DictionaryDatabase|DictionaryDatabaseProxy} */
            this._dictionaryDatabase = new DictionaryDatabaseProxy(this._offscreen);
            /** @type {Translator|TranslatorProxy} */
            this._translator = new TranslatorProxy(this._offscreen);
            /** @type {ClipboardReader|ClipboardReaderProxy} */
            this._clipboardReader = new ClipboardReaderProxy(this._offscreen);
        }

        /** @type {ClipboardMonitor} */
        this._clipboardMonitor = new ClipboardMonitor(this._clipboardReader);
        /** @type {?import('settings').Options} */
        this._options = null;
        /** @type {import('../data/json-schema.js').JsonSchema[]} */
        this._profileConditionsSchemaCache = [];
        /** @type {?string} */
        this._ankiClipboardImageFilenameCache = null;
        /** @type {?string} */
        this._ankiClipboardImageDataUrlCache = null;
        /** @type {?string} */
        this._defaultAnkiFieldTemplates = null;
        /** @type {RequestBuilder} */
        this._requestBuilder = new RequestBuilder();
        /** @type {AudioDownloader} */
        this._audioDownloader = new AudioDownloader(this._requestBuilder);
        /** @type {OptionsUtil} */
        this._optionsUtil = new OptionsUtil();
        /** @type {AccessibilityController} */
        this._accessibilityController = new AccessibilityController();

        /** @type {?number} */
        this._searchPopupTabId = null;
        /** @type {?Promise<{tab: chrome.tabs.Tab, created: boolean}>} */
        this._searchPopupTabCreatePromise = null;

        /** @type {boolean} */
        this._isPrepared = false;
        /** @type {boolean} */
        this._prepareError = false;
        /** @type {?Promise<void>} */
        this._preparePromise = null;
        /** @type {import('core').DeferredPromiseDetails<void>} */
        const {promise, resolve, reject} = deferPromise();
        /** @type {Promise<void>} */
        this._prepareCompletePromise = promise;
        /** @type {() => void} */
        this._prepareCompleteResolve = resolve;
        /** @type {(reason?: unknown) => void} */
        this._prepareCompleteReject = reject;

        /** @type {?string} */
        this._defaultBrowserActionTitle = null;
        /** @type {?import('core').Timeout} */
        this._badgePrepareDelayTimer = null;
        /** @type {?import('log').LogLevel} */
        this._logErrorLevel = null;
        /** @type {?chrome.permissions.Permissions} */
        this._permissions = null;
        /** @type {Map<string, (() => void)[]>} */
        this._applicationReadyHandlers = new Map();
        // ⚠️ Запоминается ОБЕЩАНИЕ, а не готовый экземпляр: два одновременных
        // flibRecordEvent оба видели бы `null`, оба строили базу, оба звали
        // prepare(), и одно открытое соединение IndexedDB оставалось бы
        // висеть ничьим. Данных оно сегодня не теряет, но живое лишнее
        // соединение блокирует deleteDatabase и блокировало бы смену версии,
        // которая понадобится будущему отправщику.
        // ⚠️ MV3: воркер глушится по простою, и на свежем воркере поле снова
        // `null` — мемо обязано быть корректным ИМЕННО в этом виде, а не
        // рассчитывать на непрерывность жизни между вызовами.
        /** @type {?Promise<FlibEventsDatabase>} */
        this._flibEventsPromise = null;
        /** @type {?Promise<FlibSentenceCache>} Кэш переводов предложений; та же схема мемо, что у `_flibEventsPromise`. */
        this._flibSentenceCachePromise = null;
        /** Сбой кэша переводов уже записан в лог: дальше молчим до нового воркера. */
        this._flibSentenceCacheFailureLogged = false;
        /** @type {Map<string, AbortController>} Запросы значения в полёте: карточка (вкладка и кадр) → обрыв. */
        this._flibSenseRequests = new Map();
        /** @type {?FlibCardEnricher} Создаётся при первом «+», живёт с воркером: кэш установки типов и in-flight. */
        this._flibCardEnricher = null;
        /** @type {?PhraseModelPreparer} Создаётся при первом сохранении фразы, живёт с воркером: помнит, где тип Phrases уже готов. */
        this._flibPhraseModelPreparer = null;
        /** @type {?FlibPhraseNotes} Живёт с воркером: в нём очередь записей одной и той же фразы. */
        this._flibPhraseNotes = null;
        /** @type {?FlibPhraseEnricher} Живёт с воркером: в нём запросы в полёте. */
        this._flibPhraseEnricher = null;

        /* eslint-disable @stylistic/no-multi-spaces */
        /** @type {import('api').ApiMap} */
        this._apiMap = createApiMap([
            ['applicationReady',             this._onApiApplicationReady.bind(this)],
            ['requestBackendReadySignal',    this._onApiRequestBackendReadySignal.bind(this)],
            ['optionsGet',                   this._onApiOptionsGet.bind(this)],
            ['optionsGetFull',               this._onApiOptionsGetFull.bind(this)],
            ['kanjiFind',                    this._onApiKanjiFind.bind(this)],
            ['termsFind',                    this._onApiTermsFind.bind(this)],
            ['parseText',                    this._onApiParseText.bind(this)],
            ['getAnkiConnectVersion',        this._onApiGetAnkiConnectVersion.bind(this)],
            ['isAnkiConnected',              this._onApiIsAnkiConnected.bind(this)],
            ['getAnkiRoute',                 this._onApiGetAnkiRoute.bind(this)],
            ['lexiconAnalyzeText',           this._onApiLexiconAnalyzeText.bind(this)],
            ['lexiconAddKnownWord',          this._onApiLexiconAddKnownWord.bind(this)],
            ['lexiconRemoveKnownWord',       this._onApiLexiconRemoveKnownWord.bind(this)],
            ['lexiconClipsStart',            this._onApiLexiconClipsStart.bind(this)],
            ['lexiconClipsStatus',           this._onApiLexiconClipsStatus.bind(this)],
            ['lexiconClipsPersist',          this._onApiLexiconClipsPersist.bind(this)],
            ['lexiconClipsRecut',            this._onApiLexiconClipsRecut.bind(this)],
            ['lexiconClipsStats',            this._onApiLexiconClipsStats.bind(this)],
            ['lexiconClipsPrune',            this._onApiLexiconClipsPrune.bind(this)],
            ['addAnkiNote',                  this._onApiAddAnkiNote.bind(this)],
            ['updateAnkiNote',               this._onApiUpdateAnkiNote.bind(this)],
            ['getAnkiNoteInfo',              this._onApiGetAnkiNoteInfo.bind(this)],
            ['getAnkiNotesInfoByIds',        this._onApiGetAnkiNotesInfoByIds.bind(this)],
            ['findAnkiNotesInDeck',          this._onApiFindAnkiNotesInDeck.bind(this)],
            ['injectAnkiNoteMedia',          this._onApiInjectAnkiNoteMedia.bind(this)],
            ['viewNotes',                    this._onApiViewNotes.bind(this)],
            ['suspendAnkiCardsForNote',      this._onApiSuspendAnkiCardsForNote.bind(this)],
            ['commandExec',                  this._onApiCommandExec.bind(this)],
            ['getTermAudioInfoList',         this._onApiGetTermAudioInfoList.bind(this)],
            ['sendMessageToFrame',           this._onApiSendMessageToFrame.bind(this)],
            ['broadcastTab',                 this._onApiBroadcastTab.bind(this)],
            ['frameInformationGet',          this._onApiFrameInformationGet.bind(this)],
            ['injectStylesheet',             this._onApiInjectStylesheet.bind(this)],
            ['getStylesheetContent',         this._onApiGetStylesheetContent.bind(this)],
            ['getEnvironmentInfo',           this._onApiGetEnvironmentInfo.bind(this)],
            ['clipboardGet',                 this._onApiClipboardGet.bind(this)],
            ['getZoom',                      this._onApiGetZoom.bind(this)],
            ['getDefaultAnkiFieldTemplates', this._onApiGetDefaultAnkiFieldTemplates.bind(this)],
            ['getDictionaryInfo',            this._onApiGetDictionaryInfo.bind(this)],
            ['purgeDatabase',                this._onApiPurgeDatabase.bind(this)],
            ['getMedia',                     this._onApiGetMedia.bind(this)],
            ['logGenericErrorBackend',       this._onApiLogGenericErrorBackend.bind(this)],
            ['logIndicatorClear',            this._onApiLogIndicatorClear.bind(this)],
            ['modifySettings',               this._onApiModifySettings.bind(this)],
            ['getSettings',                  this._onApiGetSettings.bind(this)],
            ['setAllSettings',               this._onApiSetAllSettings.bind(this)],
            ['ensureDictionarySettings',     this._onApiEnsureDictionarySettings.bind(this)],
            ['reconcileDictionarySettings',  this._onApiReconcileDictionarySettings.bind(this)],
            ['getOrCreateSearchPopup',       this._onApiGetOrCreateSearchPopup.bind(this)],
            ['isTabSearchPopup',             this._onApiIsTabSearchPopup.bind(this)],
            ['triggerDatabaseUpdated',       this._onApiTriggerDatabaseUpdated.bind(this)],
            ['testMecab',                    this._onApiTestMecab.bind(this)],
            ['testYomitanApi',               this._onApiTestYomitanApi.bind(this)],
            ['isTextLookupWorthy',           this._onApiIsTextLookupWorthy.bind(this)],
            ['getTermFrequencies',           this._onApiGetTermFrequencies.bind(this)],
            ['findAnkiNotes',                this._onApiFindAnkiNotes.bind(this)],
            ['openCrossFramePort',           this._onApiOpenCrossFramePort.bind(this)],
            ['getLanguageSummaries',         this._onApiGetLanguageSummaries.bind(this)],
            ['heartbeat',                    this._onApiHeartbeat.bind(this)],
            ['forceSync',                    this._onApiForceSync.bind(this)],
            ['flibRecordEvent',              this._onApiFlibRecordEvent.bind(this)],
            ['flibGatewayExamples',          this._onApiFlibGatewayExamples.bind(this)],
            ['flibPosDetect',                this._onApiFlibPosDetect.bind(this)],
            ['flibSenseResolve',             this._onApiFlibSenseResolve.bind(this)],
            ['flibSenseCancel',              this._onApiFlibSenseCancel.bind(this)],
            ['flibSentenceTranslate',        this._onApiFlibSentenceTranslate.bind(this)],
            ['flibSentenceTranslationGet',   this._onApiFlibSentenceTranslationGet.bind(this)],
            ['flibEnrichNote',               this._onApiFlibEnrichNote.bind(this)],
            ['flibGatewayRedeemClips',       this._onApiFlibGatewayRedeemClips.bind(this)],
            ['flibGatewayGetClip',           this._onApiFlibGatewayGetClip.bind(this)],
            ['flibGatewayClipData',          this._onApiFlibGatewayClipData.bind(this)],
            ['flibGatewayStatus',            this._onApiFlibGatewayStatus.bind(this)],
            ['flibYoutubeFetch',             this._onApiFlibYoutubeFetch.bind(this)],
            ['flibYoutubeGetState',          this._onApiFlibYoutubeGetState.bind(this)],
            ['flibYoutubeSetPanelVisible',   this._onApiFlibYoutubeSetPanelVisible.bind(this)],
            ['flibYoutubeRouteClip',         this._onApiFlibYoutubeRouteClip.bind(this)],
            ['flibYoutubeTranslateLines',    this._onApiFlibYoutubeTranslateLines.bind(this)],
            ['flibYoutubeStorageGetAll',     this._onApiFlibYoutubeStorageGetAll.bind(this)],
            ['flibYoutubeStorageSet',        this._onApiFlibYoutubeStorageSet.bind(this)],
            ['flibYoutubeStorageRemove',     this._onApiFlibYoutubeStorageRemove.bind(this)],
            ['flibKeyAccess',                this._onApiFlibKeyAccess.bind(this)],
            ['flibSecretsGet',               this._onApiFlibSecretsGet.bind(this)],
            ['flibSecretsSet',               this._onApiFlibSecretsSet.bind(this)],
            ['flibGatewayWordExamplesStart', this._onApiFlibGatewayWordExamplesStart.bind(this)],
            ['flibGatewayWordExamplesPoll',  this._onApiFlibGatewayWordExamplesPoll.bind(this)],
            ['flibGatewayWordExamplesCancel', this._onApiFlibGatewayWordExamplesCancel.bind(this)],
            ['flibGatewayExamplesBatch', this._onApiFlibGatewayExamplesBatch.bind(this)],
            ['flibGatewayUnderstandableStart', this._onApiFlibGatewayUnderstandableStart.bind(this)],
            ['flibGatewayUnderstandablePoll', this._onApiFlibGatewayUnderstandablePoll.bind(this)],
            ['flibGatewayUnderstandableCancel', this._onApiFlibGatewayUnderstandableCancel.bind(this)],
            ['flibStoreAnkiMedia',           this._onApiFlibStoreAnkiMedia.bind(this)],
            ['flibAnkiModelHasField',        this._onApiFlibAnkiModelHasField.bind(this)],
            ['flibPhrasePrepare',            this._onApiFlibPhrasePrepare.bind(this)],
            ['flibPhraseFind',               this._onApiFlibPhraseFind.bind(this)],
            ['flibPhraseAdd',                this._onApiFlibPhraseAdd.bind(this)],
            ['flibPhraseUpdateMedia',        this._onApiFlibPhraseUpdateMedia.bind(this)],
            ['flibPhraseEnrich',             this._onApiFlibPhraseEnrich.bind(this)],
        ]);

        /** @type {import('api').PmApiMap} */
        this._pmApiMap = createApiMap([
            ['connectToDatabaseWorker', this._onPmConnectToDatabaseWorker.bind(this)],
            ['registerOffscreenPort',   this._onPmApiRegisterOffscreenPort.bind(this)],
        ]);
        /* eslint-enable @stylistic/no-multi-spaces */

        /** @type {Map<string, (params?: import('core').SerializableObject) => void>} */
        this._commandHandlers = new Map(/** @type {[name: string, handler: (params?: import('core').SerializableObject) => void][]} */ ([
            ['toggleTextScanning', this._onCommandToggleTextScanning.bind(this)],
            ['openInfoPage', this._onCommandOpenInfoPage.bind(this)],
            ['openSettingsPage', this._onCommandOpenSettingsPage.bind(this)],
            ['openSearchPage', this._onCommandOpenSearchPage.bind(this)],
            ['openPopupWindow', this._onCommandOpenPopupWindow.bind(this)],
        ]));

        /** @type {YomitanApi} */
        this._yomitanApi = new YomitanApi(this._apiMap, this._offscreen);
        /** @type {CacheMap<string, {originalTextLength: number, textSegments: import('api').ParseTextSegment[]}>} */
        this._textParseCache = new CacheMap(10000, 3600000); // 1 hour idle time, ~32MB per 1000 entries for Japanese
    }

    /**
     * Initializes the instance.
     * @returns {Promise<void>} A promise which is resolved when initialization completes.
     */
    prepare() {
        if (this._preparePromise === null) {
            const promise = this._prepareInternal();
            promise.then(
                () => {
                    this._isPrepared = true;
                    this._prepareCompleteResolve();
                },
                (error) => {
                    this._prepareError = true;
                    this._prepareCompleteReject(error);
                },
            );
            void promise.finally(() => this._updateBadge());
            this._preparePromise = promise;
        }
        return this._prepareCompletePromise;
    }

    // Private

    /**
     * @returns {void}
     */
    _prepareInternalSync() {
        if (isObjectNotArray(chrome.commands) && isObjectNotArray(chrome.commands.onCommand)) {
            const onCommand = this._onWebExtensionEventWrapper(this._onCommand.bind(this));
            chrome.commands.onCommand.addListener(onCommand);
        }

        if (isObjectNotArray(chrome.tabs) && isObjectNotArray(chrome.tabs.onZoomChange)) {
            const onZoomChange = this._onWebExtensionEventWrapper(this._onZoomChange.bind(this));
            chrome.tabs.onZoomChange.addListener(onZoomChange);
        }

        const onMessage = this._onMessageWrapper.bind(this);
        chrome.runtime.onMessage.addListener(onMessage);

        // On Chrome, this is for receiving messages sent with navigator.serviceWorker, which has the benefit of being able to transfer objects, but doesn't accept callbacks
        (/** @type {ServiceWorkerGlobalScope & typeof globalThis} */ (globalThis)).addEventListener('message', this._onPmMessage.bind(this));
        (/** @type {ServiceWorkerGlobalScope & typeof globalThis} */ (globalThis)).addEventListener('messageerror', this._onPmMessageError.bind(this));

        if (this._canObservePermissionsChanges()) {
            const onPermissionsChanged = this._onWebExtensionEventWrapper(this._onPermissionsChanged.bind(this));
            chrome.permissions.onAdded.addListener(onPermissionsChanged);
            chrome.permissions.onRemoved.addListener(onPermissionsChanged);
        }

        chrome.runtime.onInstalled.addListener(this._onInstalled.bind(this));

        // Здесь, а не при применении настроек: слушатель спящего фонового процесса
        // должен быть зарегистрирован сразу, иначе клик не разбудит его.
        chrome.contextMenus?.onClicked?.addListener((info) => {
            if (info.selectionText) {
                this._sendMessageAllTabsIgnoreResponse({action: 'frontendScanSelectedText'});
            }
        });
    }

    /** @type {import('api').PmApiHandler<'connectToDatabaseWorker'>} */
    async _onPmConnectToDatabaseWorker(_params, ports) {
        if (ports !== null && ports.length > 0) {
            await this._dictionaryDatabase.connectToDatabaseWorker(ports[0]);
        }
    }

    /** @type {import('api').PmApiHandler<'registerOffscreenPort'>} */
    async _onPmApiRegisterOffscreenPort(_params, ports) {
        if (ports !== null && ports.length > 0) {
            await this._offscreen?.registerOffscreenPort(ports[0]);
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async _prepareInternal() {
        try {
            this._prepareInternalSync();

            this._permissions = await getAllPermissions();
            // Hygiene: legacy users who once granted nativeMessaging (for the
            // upstream MeCab / Yomitan API integrations we no longer ship)
            // would still see it listed under chrome://extensions even though
            // nothing in this fork requests it. Quietly revoke. Functional
            // no-op — the toggles are also disabled by migration v77.
            const perms = this._permissions?.permissions ?? [];
            if (perms.includes('nativeMessaging')) {
                try {
                    chrome.permissions.remove({permissions: ['nativeMessaging']}, () => {
                        // Either chrome.runtime.lastError or success — both fine.
                        void chrome.runtime.lastError;
                    });
                } catch {
                    // Synchronous throw (e.g. older browsers) — ignore.
                }
            }
            this._defaultBrowserActionTitle = this._getBrowserIconTitle();
            this._badgePrepareDelayTimer = setTimeout(() => {
                this._badgePrepareDelayTimer = null;
                this._updateBadge();
            }, 1000);
            this._updateBadge();

            log.on('logGenericError', this._onLogGenericError.bind(this));

            await this._requestBuilder.prepare();
            await registerYouTubeEmbedRefererRule({onError: (e) => { log.log(`[youtube-embed] Referer rule rejected: ${e instanceof Error ? e.message : String(e)}`); }});
            await this._environment.prepare();
            if (this._offscreen !== null) {
                await this._offscreen.prepare();
            }
            this._clipboardReader.browser = this._environment.getInfo().browser;

            // if this is Firefox and therefore not running in Service Worker, we need to use a SharedWorker to setup a MessageChannel to postMessage with the popup
            if (self.constructor.name === 'Window') {
                const sharedWorkerBridge = new SharedWorker(new URL('../comm/shared-worker-bridge.js', import.meta.url), {type: 'module'});
                sharedWorkerBridge.port.postMessage({action: 'registerBackendPort'});
                sharedWorkerBridge.port.addEventListener('message', (/** @type {MessageEvent} */ e) => {
                    // connectToBackend2
                    e.ports[0].onmessage = this._onPmMessage.bind(this);
                });
                sharedWorkerBridge.port.addEventListener('messageerror', this._onPmMessageError.bind(this));
                sharedWorkerBridge.port.start();
            }
            try {
                await this._dictionaryDatabase.prepare();
            } catch (e) {
                log.error(e);
            }

            void this._translator.prepare();

            await this._optionsUtil.prepare();
            this._defaultAnkiFieldTemplates = (await fetchText('/data/templates/default-anki-field-templates.handlebars')).trim();
            this._options = await this._optionsUtil.load();

            await this._flibYoutubeBeta.prepare();
            // Хранилище слоя панели YouTube: изменения ключей flibYt: — во вкладки (другие вкладки, тема).
            chrome.storage.onChanged.addListener((changes, area) => {
                void this._flibYoutubeBeta.forwardStorageChanges(changes, area);
            });
            this._applyOptions('background');

            // C1: ключ и адрес шлюза живут вне chrome.storage.local. Сбой
            // миграции не должен мешать запуску.
            try {
                await this._ensureFlibSecretsMigrated();
            } catch (e) {
                // Повторится при следующем flibSecrets*/запросе к шлюзу или старте.
                log.error(e);
            }
            await this._restrictStorageToTrustedContexts();

            this._attachOmniboxListener();

            const options = this._getProfileOptions({current: true}, false);
            if (options.general.showGuide || await this._isProvisioningPending(options.flibTranslation.trapsEnabled)) {
                void this._openWelcomeGuidePageOnce();
            }

            this._clipboardMonitor.on('change', this._onClipboardTextChange.bind(this));

            this._sendMessageAllTabsIgnoreResponse({action: 'applicationBackendReady'});
            this._sendMessageIgnoreResponse({action: 'applicationBackendReady'});

            // Открыть очередь и дослать то, что осталось с прошлого воркера.
            // Не ждём: метод не бросает и не должен задерживать запуск.
            void this._startFlibEventsQueue();
        } catch (e) {
            log.error(e);
            throw e;
        } finally {
            if (this._badgePrepareDelayTimer !== null) {
                clearTimeout(this._badgePrepareDelayTimer);
                this._badgePrepareDelayTimer = null;
            }
        }
    }

    // Event handlers

    /**
     * @param {import('clipboard-monitor').EventArgument<'change'>} details
     */
    async _onClipboardTextChange({text}) {
        // Only update if tab does not exist
        if (await this._tabExists('/search.html')) { return; }

        const {
            general: {language},
            clipboard: {maximumSearchLength},
        } = this._getProfileOptions({current: true}, false);
        if (!isTextLookupWorthy(text, language)) { return; }
        if (text.length > maximumSearchLength) {
            text = text.substring(0, maximumSearchLength);
        }
        try {
            const {tab, created} = await this._getOrCreateSearchPopupWrapper();
            const {id} = tab;
            if (typeof id !== 'number') {
                throw new Error('Tab does not have an id');
            }
            await this._focusTab(tab);
            await this._updateSearchQuery(id, text, !created);
        } catch (e) {
            // NOP
        }
    }

    /**
     * @param {import('log').Events['logGenericError']} params
     */
    _onLogGenericError({level}) {
        const levelValue = logErrorLevelToNumber(level);
        const currentLogErrorLevel = this._logErrorLevel !== null ? logErrorLevelToNumber(this._logErrorLevel) : 0;
        if (levelValue <= currentLogErrorLevel) { return; }

        this._logErrorLevel = level;
        this._updateBadge();
    }

    // WebExtension event handlers (with prepared checks)

    /**
     * @template {(...args: import('core').SafeAny[]) => void} T
     * @param {T} handler
     * @returns {T}
     */
    _onWebExtensionEventWrapper(handler) {
        return /** @type {T} */ ((...args) => {
            if (this._isPrepared) {
                // This is using SafeAny to just forward the parameters
                // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
                handler(...args);
                return;
            }

            this._prepareCompletePromise.then(
                () => {
                    // This is using SafeAny to just forward the parameters
                    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
                    handler(...args);
                },
                () => {}, // NOP
            );
        });
    }

    /** @type {import('extension').ChromeRuntimeOnMessageCallback<import('api').ApiMessageAny>} */
    _onMessageWrapper(message, sender, sendResponse) {
        if (this._isPrepared) {
            return this._onMessage(message, sender, sendResponse);
        }

        this._prepareCompletePromise.then(
            () => { this._onMessage(message, sender, sendResponse); },
            () => { sendResponse(); },
        );
        return true;
    }

    // WebExtension event handlers

    /**
     * @param {string} command
     */
    _onCommand(command) {
        this._runCommand(command, void 0);
    }

    /**
     * @param {import('api').ApiMessageAny} message
     * @param {chrome.runtime.MessageSender} sender
     * @param {(response?: unknown) => void} callback
     * @returns {boolean}
     */
    _onMessage({action, params}, sender, callback) {
        return invokeApiMapHandler(this._apiMap, action, params, [sender], callback);
    }

    /**
     * @param {MessageEvent<import('api').PmApiMessageAny>} event
     * @returns {boolean}
     */
    _onPmMessage(event) {
        const {action, params} = event.data;
        return invokeApiMapHandler(this._pmApiMap, action, params, [event.ports], () => {});
    }

    /**
     * @param {MessageEvent<import('api').PmApiMessageAny>} event
     */
    _onPmMessageError(event) {
        const error = new ExtensionError('Backend: Error receiving message via postMessage');
        error.data = event;
        log.error(error);
    }


    /**
     * @param {chrome.tabs.ZoomChangeInfo} event
     */
    _onZoomChange({tabId, oldZoomFactor, newZoomFactor}) {
        this._sendMessageTabIgnoreResponse(tabId, {action: 'applicationZoomChanged', params: {oldZoomFactor, newZoomFactor}}, {});
    }

    /**
     * @returns {void}
     */
    _onPermissionsChanged() {
        void this._checkPermissions();
    }

    /**
     * @param {chrome.runtime.InstalledDetails} event
     */
    _onInstalled({reason}) {
        // Бета панели YouTube: сценарии прошлой версии регистрируются заново (M2).
        if (reason === 'update') { void this._flibYoutubeBeta.onExtensionUpdated(); }
        if (reason !== 'install') { return; }
        void this._requestPersistentStorage();
    }

    // Message handlers

    /** @type {import('api').ApiHandler<'applicationReady'>} */
    _onApiApplicationReady(_params, sender) {
        const {tab, frameId} = sender;
        if (!tab || typeof frameId !== 'number') { return; }
        const {id} = tab;
        if (typeof id !== 'number') { return; }
        const key = `${id}:${frameId}`;
        const handlers = this._applicationReadyHandlers.get(key);
        if (typeof handlers === 'undefined') { return; }
        for (const handler of handlers) {
            handler();
        }
        this._applicationReadyHandlers.delete(key);
    }

    /** @type {import('api').ApiHandler<'requestBackendReadySignal'>} */
    _onApiRequestBackendReadySignal(_params, sender) {
        // Tab ID isn't set in background (e.g. browser_action)
        /** @type {import('application').ApiMessage<'applicationBackendReady'>} */
        const data = {action: 'applicationBackendReady'};
        if (typeof sender.tab === 'undefined') {
            this._sendMessageIgnoreResponse(data);
            return false;
        } else {
            const {id} = sender.tab;
            if (typeof id === 'number') {
                this._sendMessageTabIgnoreResponse(id, data, {});
            }
            return true;
        }
    }

    /**
     * ⚠️ Контент-скрипту личный ключ Flib не отдаётся (см. flib-options-redaction.js).
     * @type {import('api').ApiHandler<'optionsGet'>}
     */
    _onApiOptionsGet({optionsContext}, sender) {
        const options = this._getProfileOptions(optionsContext, false);
        return this._canSenderReadFlibSecrets(sender) ? options : redactProfileOptions(options);
    }

    /**
     * ⚠️ Контент-скрипту личный ключ Flib не отдаётся (см. flib-options-redaction.js).
     * @type {import('api').ApiHandler<'optionsGetFull'>}
     */
    _onApiOptionsGetFull(_params, sender) {
        const options = this._getOptionsFull(false);
        return this._canSenderReadFlibSecrets(sender) ? options : redactOptionsFull(options);
    }

    /**
     * Видит ли отправитель секреты профиля: только страницы самого расширения
     * (настройки, popup-iframe, поиск), не контент-скрипты.
     * @param {chrome.runtime.MessageSender | undefined} sender
     * @returns {boolean}
     */
    _canSenderReadFlibSecrets(sender) {
        return isExtensionPageSender(sender, this._getExtensionBaseUrl(), this._getExtensionId());
    }

    /**
     * @returns {string} `chrome.runtime.id`, '' если недоступен.
     */
    _getExtensionId() {
        try {
            return typeof chrome.runtime.id === 'string' ? chrome.runtime.id : '';
        } catch (e) {
            return '';
        }
    }

    /**
     * @returns {string} `chrome-extension://<id>/` или `moz-extension://<uuid>/`.
     */
    _getExtensionBaseUrl() {
        try {
            return chrome.runtime.getURL('/');
        } catch (e) {
            return '';
        }
    }

    /** @type {import('api').ApiHandler<'kanjiFind'>} */
    async _onApiKanjiFind({text, optionsContext}) {
        const options = this._getProfileOptions(optionsContext, false);
        const {general: {maxResults}} = options;
        const findKanjiOptions = this._getTranslatorFindKanjiOptions(options);
        const dictionaryEntries = await this._translator.findKanji(text, findKanjiOptions);
        dictionaryEntries.splice(maxResults);
        return dictionaryEntries;
    }

    /** @type {import('api').ApiHandler<'termsFind'>} */
    async _onApiTermsFind({text, details, optionsContext}) {
        const options = this._getProfileOptions(optionsContext, false);
        const {general: {resultOutputMode: mode, maxResults}} = options;
        const findTermsOptions = this._getTranslatorFindTermsOptions(mode, details, options);
        const {dictionaryEntries, originalTextLength} = await this._translator.findTerms(mode, text, findTermsOptions);
        dictionaryEntries.splice(maxResults);
        return {dictionaryEntries, originalTextLength};
    }

    /** @type {import('api').ApiHandler<'parseText'>} */
    async _onApiParseText({text, optionsContext, scanLength, useInternalParser, useMecabParser}) {
        /** @type {import('api').ParseTextResultItem[]} */
        const results = [];

        const [internalResults, mecabResults] = await Promise.all([
            useInternalParser ?
                (Array.isArray(text) ?
                    Promise.all(text.map((t) => this._textParseScanning(t, scanLength, optionsContext))) :
                    Promise.all([this._textParseScanning(text, scanLength, optionsContext)])) :
                null,
            useMecabParser ?
                (Array.isArray(text) ?
                    Promise.all(text.map((t) => this._textParseMecab(t))) :
                    Promise.all([this._textParseMecab(text)])) :
                null,
        ]);

        if (internalResults !== null) {
            for (const [index, internalResult] of internalResults.entries()) {
                results.push({
                    id: 'scan',
                    source: 'scanning-parser',
                    dictionary: null,
                    index,
                    content: internalResult,
                });
            }
        }
        if (mecabResults !== null) {
            for (const [index, mecabResult] of mecabResults.entries()) {
                for (const [dictionary, content] of mecabResult) {
                    results.push({
                        id: `mecab-${dictionary}`,
                        source: 'mecab',
                        dictionary,
                        index,
                        content,
                    });
                }
            }
        }

        return results;
    }

    /** @type {import('api').ApiHandler<'getAnkiConnectVersion'>} */
    async _onApiGetAnkiConnectVersion() {
        return await this._anki.getVersion();
    }

    /** @type {import('api').ApiHandler<'isAnkiConnected'>} */
    async _onApiIsAnkiConnected() {
        const connected = await this._anki.isConnected();
        // ⚠️ С выключенной проверкой дублей карточка спрашивает только это, а не
        // getAnkiNoteInfo: типы заметок ставятся и здесь, по форматам профиля.
        if (connected) {
            const formats = this._getProfileOptions({current: true}, false).anki.cardFormats;
            await this._ensureFlibAnkiSetupFor(formats.map(({model}) => /** @type {import('anki').Note} */ (/** @type {unknown} */ ({modelName: model}))));
        }
        return connected;
    }

    /** @type {import('api').ApiHandler<'getAnkiRoute'>} */
    async _onApiGetAnkiRoute({force}) {
        return await this._refreshAnkiRoute(force === true);
    }

    /** @type {import('api').ApiHandler<'addAnkiNote'>} */
    async _onApiAddAnkiNote({note}) {
        // addNote не повторяется на новом адресе: первое «+» после запуска Anki или Flibooster должно знать, кто отвечает.
        await this._reviveAnkiRoute();
        try {
            return await this._anki.addNote(note);
        } catch (e) {
            if (note.modelName !== FLIB_BASE_MODEL || !isModelMissingError(e)) { throw e; }
            const {code, created} = await this._getFlibCardEnricher().runSetup();
            const isInstalled = created.includes(FLIB_BASE_MODEL);
            if (code !== 'anki_closed' && !isInstalled) { throw e; }
            // ⚠️ Запись не повторяется: отказ Core не значит, что Anki ничего не
            // записала, — после таймаута или обрыва он отвечает из её файла.
            const error = new ExtensionError(translate(isInstalled ? 'anki.modelInstalled' : 'anki.modelNotInstalled'));
            error.data = e.data;
            throw error;
        }
    }

    /** @type {import('api').ApiHandler<'lexiconAnalyzeText'>} */
    async _onApiLexiconAnalyzeText({text}) {
        return await this._ankiConf.analyzeText(text);
    }

    /** @type {import('api').ApiHandler<'lexiconAddKnownWord'>} */
    async _onApiLexiconAddKnownWord({word, source, note, context}) {
        return await this._ankiConf.addKnownWord(word, {source, note, context});
    }

    /** @type {import('api').ApiHandler<'lexiconRemoveKnownWord'>} */
    async _onApiLexiconRemoveKnownWord({word}) {
        return await this._ankiConf.removeKnownWord(word);
    }

    /** @type {import('api').ApiHandler<'lexiconClipsStart'>} */
    async _onApiLexiconClipsStart(params) {
        // Opportunistic bootstrap retry: if AnkiConnect was offline at SW
        // startup, the signature was cleared on `connect_failed`. Re-firing
        // here means the first Ex click after Anki comes online also warms
        // up the `data` field, so the eventual `+` save doesn't silently
        // drop the JSON payload. No-ops when bootstrap already succeeded.
        void this._maybeBootstrapVideoExamplesField();
        return await this._ankiConf.startCollectExamples(params);
    }

    /** @type {import('api').ApiHandler<'lexiconClipsStatus'>} */
    async _onApiLexiconClipsStatus({jobId}) {
        return await this._ankiConf.pollCollectExamplesStatus(jobId);
    }

    /** @type {import('api').ApiHandler<'lexiconClipsPersist'>} */
    async _onApiLexiconClipsPersist(params) {
        return await this._ankiConf.persistClips(params);
    }

    /** @type {import('api').ApiHandler<'lexiconClipsRecut'>} */
    async _onApiLexiconClipsRecut(params) {
        return await this._ankiConf.recutClip(params);
    }

    /** @type {import('api').ApiHandler<'flibYoutubeFetch'>} */
    async _onApiFlibYoutubeFetch(params, sender) {
        return await this._flibYoutubeProxy.handle({...params, action: 'flibYoutubeFetch'}, {url: sender.url, tabId: sender.tab?.id});
    }

    /** @type {import('api').ApiHandler<'flibYoutubeRouteClip'>} */
    async _onApiFlibYoutubeRouteClip(_params, sender) {
        return await this._flibYoutubeRoute.getClip({url: sender.url});
    }

    /**
     * «Перевести» панели на youtube.com: строки субтитров личным ключом, путём перевода фразы.
     * @type {import('api').ApiHandler<'flibYoutubeTranslateLines'>}
     */
    async _onApiFlibYoutubeTranslateLines(params, sender) {
        return await this._flibYoutubeTranslate.translateLines(params, sender);
    }

    /** @type {import('api').ApiHandler<'flibYoutubeGetState'>} */
    _onApiFlibYoutubeGetState() {
        return this._flibYoutubeBeta.getState();
    }

    /** @type {import('api').ApiHandler<'flibYoutubeSetPanelVisible'>} */
    async _onApiFlibYoutubeSetPanelVisible({visible}) {
        await this._flibYoutubeBeta.setPanelVisible(visible);
    }

    /** @type {import('api').ApiHandler<'flibYoutubeStorageGetAll'>} */
    async _onApiFlibYoutubeStorageGetAll(_params, sender) {
        return await this._flibYoutubeStorage.getAll({url: sender.url});
    }

    /** @type {import('api').ApiHandler<'flibYoutubeStorageSet'>} */
    async _onApiFlibYoutubeStorageSet({items}, sender) {
        await this._flibYoutubeStorage.set(items, {url: sender.url});
    }

    /** @type {import('api').ApiHandler<'flibYoutubeStorageRemove'>} */
    async _onApiFlibYoutubeStorageRemove({keys}, sender) {
        await this._flibYoutubeStorage.remove(keys, {url: sender.url});
    }

    /** @type {import('api').ApiHandler<'lexiconClipsStats'>} */
    async _onApiLexiconClipsStats() {
        return await this._ankiConf.getClipsStats();
    }

    /** @type {import('api').ApiHandler<'lexiconClipsPrune'>} */
    async _onApiLexiconClipsPrune(params) {
        return await this._ankiConf.pruneClips(params);
    }

    /** @type {import('api').ApiHandler<'updateAnkiNote'>} */
    async _onApiUpdateAnkiNote({noteWithId}) {
        return await this._anki.updateNoteFields(noteWithId);
    }

    /**
     * Removes all fields except the first field from an array of notes
     * @param {import('anki').Note[]} notes
     * @returns {import('anki').Note[]}
     */
    _stripNotesArray(notes) {
        const newNotes = structuredClone(notes);
        for (let i = 0; i < newNotes.length; i++) {
            if (Object.keys(newNotes[i].fields).length === 0) { continue; }
            const [firstField, firstFieldValue] = Object.entries(newNotes[i].fields)[0];
            newNotes[i].fields = {};
            newNotes[i].fields[firstField] = firstFieldValue;
        }
        return newNotes;
    }

    /**
     * @param {import('anki').Note[]} notes
     * @param {import('anki').Note[]} notesStrippedNoDuplicates
     * @returns {Promise<{ note: import('anki').Note, isDuplicate: boolean }[]>}
     */
    async _findDuplicates(notes, notesStrippedNoDuplicates) {
        const canAddNotesWithErrors = await this._anki.canAddNotesWithErrorDetail(notesStrippedNoDuplicates);
        return canAddNotesWithErrors.map((item, i) => ({
            note: notes[i],
            isDuplicate: item.error === null ?
                false :
                item.error.includes('cannot create note because it is a duplicate'),
        }));
    }

    /**
     * @param {import('anki').Note[]} notes
     * @param {import('anki').Note[]} notesStrippedNoDuplicates
     * @param {import('anki').Note[]} notesStrippedDuplicates
     * @returns {Promise<{ note: import('anki').Note, isDuplicate: boolean }[]>}
     */
    async _findDuplicatesFallback(notes, notesStrippedNoDuplicates, notesStrippedDuplicates) {
        const [withDuplicatesAllowed, noDuplicatesAllowed] = await Promise.all([
            this._anki.canAddNotes(notesStrippedDuplicates),
            this._anki.canAddNotes(notesStrippedNoDuplicates),
        ]);

        return withDuplicatesAllowed.map((item, i) => ({
            note: notes[i],
            isDuplicate: item !== noDuplicatesAllowed[i],
        }));
    }

    /**
     * @param {import('anki').Note[]} notes
     * @returns {Promise<import('backend').CanAddResults>}
     */
    async partitionAddibleNotes(notes) {
        // strip all fields except the first from notes before dupe checking
        // minimizes the amount of data being sent and reduce network latency and AnkiConnect latency
        const strippedNotes = this._stripNotesArray(notes);

        // `allowDuplicate` is on for all notes by default, so we temporarily set it to false
        // to check which notes are duplicates.
        const notesNoDuplicatesAllowed = strippedNotes.map((note) => ({...note, options: {...note.options, allowDuplicate: false}}));

        try {
            return await this._findDuplicates(notes, notesNoDuplicatesAllowed);
        } catch (e) {
            // User has older anki-connect that does not support canAddNotesWithErrorDetail
            if (e instanceof ExtensionError && e.message.includes('Anki error: unsupported action')) {
                return await this._findDuplicatesFallback(notes, notesNoDuplicatesAllowed, strippedNotes);
            }

            throw e;
        }
    }

    /** @type {import('api').ApiHandler<'getAnkiNotesInfoByIds'>} */
    async _onApiGetAnkiNotesInfoByIds({noteIds}) {
        if (!Array.isArray(noteIds) || noteIds.length === 0) { return []; }
        // Anki being offline / wrong API key / transient network error is the
        // expected steady state when AnkiConnect isn't running, not an
        // exceptional condition for callers. Degrade to per-id null instead
        // of letting the rejection bubble up — the F2 and auto-mount paths
        // both already treat null entries as "no usable data, skip".
        try {
            return await this._anki.notesInfo(noteIds);
        } catch (e) {
            log.log(`getAnkiNotesInfoByIds: AnkiConnect unreachable, returning nulls (${e instanceof Error ? e.message : String(e)})`);
            return noteIds.map(() => null);
        }
    }

    /** @type {import('api').ApiHandler<'findAnkiNotesInDeck'>} */
    async _onApiFindAnkiNotesInDeck({noteIds, deckName, modelName}) {
        return await this._anki.findNotesInDeck(noteIds, deckName, modelName);
    }

    /** @type {import('api').ApiHandler<'getAnkiNoteInfo'>} */
    async _onApiGetAnkiNoteInfo({notes, fetchAdditionalInfo}) {
        await this._ensureFlibAnkiSetupFor(notes);
        const canAddArray = await this.partitionAddibleNotes(notes);

        /** @type {import('anki').NoteInfoWrapper[]} */
        const results = [];

        /** @type {import('anki').Note[]} */
        const duplicateNotes = [];

        /** @type {number[]} */
        const originalIndices = [];

        for (let i = 0; i < canAddArray.length; i++) {
            if (canAddArray[i].isDuplicate) {
                duplicateNotes.push(canAddArray[i].note);
                // Keep original indices to locate duplicate inside `duplicateNoteIds`
                originalIndices.push(i);
            }
        }

        const duplicateNoteIds =
            duplicateNotes.length > 0 ?
                await this._anki.findNoteIds(duplicateNotes) :
                [];

        for (let i = 0; i < canAddArray.length; ++i) {
            const {note, isDuplicate} = canAddArray[i];

            const valid = isNoteDataValid(note);

            if (isDuplicate && duplicateNoteIds[originalIndices.indexOf(i)].length === 0) {
                duplicateNoteIds[originalIndices.indexOf(i)] = [INVALID_NOTE_ID];
            }

            const noteIds = isDuplicate ? duplicateNoteIds[originalIndices.indexOf(i)] : null;
            const noteInfos = (fetchAdditionalInfo && noteIds !== null && noteIds.length > 0) ? await this._notesCardsInfo(noteIds) : [];

            const info = {
                canAdd: valid,
                valid,
                noteIds: noteIds,
                noteInfos: noteInfos,
            };

            results.push(info);
        }

        return results;
    }

    /**
     * @param {number[]} noteIds
     * @returns {Promise<(?import('anki').NoteInfo)[]>}
     */
    async _notesCardsInfo(noteIds) {
        const notesInfo = await this._anki.notesInfo(noteIds);
        /** @type {number[]} */
        // @ts-expect-error - ts is not smart enough to realize that filtering !!x removes null and undefined
        const cardIds = notesInfo.flatMap((x) => x?.cards).filter((x) => !!x);
        const cardsInfo = await this._anki.cardsInfo(cardIds);
        for (let i = 0; i < notesInfo.length; i++) {
            if (notesInfo[i] !== null) {
                const cardInfo = cardsInfo.find((x) => x?.noteId === notesInfo[i]?.noteId);
                if (cardInfo) {
                    notesInfo[i]?.cardsInfo.push(cardInfo);
                }
            }
        }
        return notesInfo;
    }

    /** @type {import('api').ApiHandler<'injectAnkiNoteMedia'>} */
    async _onApiInjectAnkiNoteMedia({timestamp, definitionDetails, audioDetails, screenshotDetails, clipboardDetails, dictionaryMediaDetails}) {
        return await this._injectAnkNoteMedia(
            this._anki,
            timestamp,
            definitionDetails,
            audioDetails,
            screenshotDetails,
            clipboardDetails,
            dictionaryMediaDetails,
        );
    }

    /** @type {import('api').ApiHandler<'viewNotes'>} */
    async _onApiViewNotes({noteIds, mode, allowFallback}) {
        if (noteIds.length === 1 && mode === 'edit') {
            try {
                await this._anki.guiEditNote(noteIds[0]);
                return 'edit';
            } catch (e) {
                if (!(e instanceof Error && this._anki.isErrorUnsupportedAction(e))) {
                    throw e;
                } else if (!allowFallback) {
                    throw new Error('Mode not supported');
                }
            }
        }
        await this._anki.guiBrowseNotes(noteIds);
        return 'browse';
    }

    /** @type {import('api').ApiHandler<'suspendAnkiCardsForNote'>} */
    async _onApiSuspendAnkiCardsForNote({noteId}) {
        const cardIds = await this._anki.findCardsForNote(noteId);
        const count = cardIds.length;
        if (count > 0) {
            const okay = await this._anki.suspendCards(cardIds);
            if (!okay) { return 0; }
        }
        return count;
    }

    /** @type {import('api').ApiHandler<'commandExec'>} */
    _onApiCommandExec({command, params}) {
        return this._runCommand(command, params);
    }

    /** @type {import('api').ApiHandler<'getTermAudioInfoList'>} */
    async _onApiGetTermAudioInfoList({source, term, reading, languageSummary}) {
        return await this._audioDownloader.getTermAudioInfoList(source, term, reading, languageSummary);
    }

    /** @type {import('api').ApiHandler<'sendMessageToFrame'>} */
    _onApiSendMessageToFrame({frameId: targetFrameId, message}, sender) {
        if (!sender) { return false; }
        const {tab} = sender;
        if (!tab) { return false; }
        const {id} = tab;
        if (typeof id !== 'number') { return false; }
        const {frameId} = sender;
        /** @type {import('application').ApiMessageAny} */
        const message2 = {...message, frameId};
        this._sendMessageTabIgnoreResponse(id, message2, {frameId: targetFrameId});
        return true;
    }

    /** @type {import('api').ApiHandler<'broadcastTab'>} */
    _onApiBroadcastTab({message}, sender) {
        if (!sender) { return false; }
        const {tab} = sender;
        if (!tab) { return false; }
        const {id} = tab;
        if (typeof id !== 'number') { return false; }
        const {frameId} = sender;
        /** @type {import('application').ApiMessageAny} */
        const message2 = {...message, frameId};
        this._sendMessageTabIgnoreResponse(id, message2, {});
        return true;
    }

    /** @type {import('api').ApiHandler<'frameInformationGet'>} */
    _onApiFrameInformationGet(_params, sender) {
        const tab = sender.tab;
        const tabId = tab ? tab.id : void 0;
        const frameId = sender.frameId;
        return {
            tabId: typeof tabId === 'number' ? tabId : null,
            frameId: typeof frameId === 'number' ? frameId : null,
        };
    }

    /** @type {import('api').ApiHandler<'injectStylesheet'>} */
    async _onApiInjectStylesheet({type, value}, sender) {
        const {frameId, tab} = sender;
        if (typeof tab !== 'object' || tab === null || typeof tab.id !== 'number') { throw new Error('Invalid tab'); }
        return await injectStylesheet(type, value, tab.id, frameId, false);
    }

    /** @type {import('api').ApiHandler<'getStylesheetContent'>} */
    async _onApiGetStylesheetContent({url}) {
        if (!url.startsWith('/') || url.startsWith('//') || !url.endsWith('.css')) {
            throw new Error('Invalid URL');
        }
        return await fetchText(url);
    }

    /** @type {import('api').ApiHandler<'getEnvironmentInfo'>} */
    _onApiGetEnvironmentInfo() {
        return this._environment.getInfo();
    }

    /** @type {import('api').ApiHandler<'clipboardGet'>} */
    async _onApiClipboardGet() {
        return this._clipboardReader.getText(false);
    }

    /** @type {import('api').ApiHandler<'getZoom'>} */
    _onApiGetZoom(_params, sender) {
        return new Promise((resolve, reject) => {
            if (!sender || !sender.tab) {
                reject(new Error('Invalid tab'));
                return;
            }

            const tabId = sender.tab.id;
            if (!(
                typeof tabId === 'number' &&
                chrome.tabs !== null &&
                typeof chrome.tabs === 'object' &&
                typeof chrome.tabs.getZoom === 'function'
            )) {
                // Not supported
                resolve({zoomFactor: 1});
                return;
            }
            chrome.tabs.getZoom(tabId, (zoomFactor) => {
                const e = chrome.runtime.lastError;
                if (e) {
                    reject(new Error(e.message));
                } else {
                    resolve({zoomFactor});
                }
            });
        });
    }

    /** @type {import('api').ApiHandler<'getDefaultAnkiFieldTemplates'>} */
    _onApiGetDefaultAnkiFieldTemplates() {
        return /** @type {string} */ (this._defaultAnkiFieldTemplates);
    }

    /** @type {import('api').ApiHandler<'getDictionaryInfo'>} */
    async _onApiGetDictionaryInfo() {
        return await this._dictionaryDatabase.getDictionaryInfo();
    }

    /** @type {import('api').ApiHandler<'purgeDatabase'>} */
    async _onApiPurgeDatabase() {
        await this._dictionaryDatabase.purge();
        this._triggerDatabaseUpdated('dictionary', 'purge');
    }

    /** @type {import('api').ApiHandler<'getMedia'>} */
    async _onApiGetMedia({targets}) {
        return await this._getNormalizedDictionaryDatabaseMedia(targets);
    }

    /** @type {import('api').ApiHandler<'logGenericErrorBackend'>} */
    _onApiLogGenericErrorBackend({error, level, context}) {
        log.logGenericError(ExtensionError.deserialize(error), level, context);
    }

    /** @type {import('api').ApiHandler<'logIndicatorClear'>} */
    _onApiLogIndicatorClear() {
        if (this._logErrorLevel === null) { return; }
        this._logErrorLevel = null;
        this._updateBadge();
    }

    /** @type {import('api').ApiHandler<'modifySettings'>} */
    _onApiModifySettings({targets, source}, sender) {
        // ⚠️ Контент-скрипт не может ни переписать, ни стереть личный ключ Flib.
        if (!this._canSenderReadFlibSecrets(sender) && targets.some((target) => targetTouchesFlibSecret(target))) {
            return Promise.reject(createFlibError('flib_secret_forbidden'));
        }
        return this._modifySettings(targets, source);
    }

    /**
     * ⚠️ Atomic on purpose. Settings pages used to run ensureDictionarySettings as a page-side
     * read-modify-write: a cached (stale) dictionary list and a whole-array `set` computed from an
     * earlier read. Interleaved with an import's own settings write on this or another page, that
     * was a lost update (the new dictionary ended up missing or as a disabled default). Here the
     * dictionary list is read fresh, and from that point to _saveOptions the live options are only
     * touched synchronously, so no other settings write can interleave; nothing is saved (and no
     * optionsUpdated broadcast) when nothing changed.
     *
     * The remaining window is the DB read itself: an import may commit and write its settings while
     * we wait for the list. _settingsGeneration (bumped by every _saveOptions) detects that; the list
     * is re-read (ENSURE_DICTIONARY_SETTINGS_ATTEMPTS reads in all), and if settings still moved, entries are only ADDED, never
     * removed on the strength of a possibly stale list (the next ensure removes real leftovers).
     * Extension pages only.
     * @type {import('api').ApiHandler<'ensureDictionarySettings'>}
     */
    async _onApiEnsureDictionarySettings({newDictionariesEnabled, source}, sender) {
        if (!this._canSenderReadFlibSecrets(sender)) { throw new Error('ensureDictionarySettings is only available to extension pages'); }
        /** @type {import('dictionary-importer').Summary[]} */
        let installed = [];
        let stable = false;
        const pending = new Set(/** @type {string[]} */ ([]));
        for (let attempt = 0; attempt < ENSURE_DICTIONARY_SETTINGS_ATTEMPTS && !stable; ++attempt) {
            const generation = this._settingsGeneration;
            installed = await this._dictionaryDatabase.getDictionaryInfo();
            // During replacement, leave the previous entry in place. Otherwise an
            // automatic default would be indistinguishable from a real edit.
            const stored = await chrome.storage.local.get([TRAPS_MARKER_KEY, FLIB_SETTINGS_SNAPSHOT_KEY]);
            pending.clear();
            if (stored[TRAPS_MARKER_KEY] === 'in-progress') {
                const snapshots = /** @type {unknown} */ (stored[FLIB_SETTINGS_SNAPSHOT_KEY]);
                if (snapshots && typeof snapshots === 'object') {
                    for (const title of Object.values(TRAPS_PAIR)) {
                        if (Object.hasOwn(snapshots, title)) { pending.add(title); }
                    }
                }
            }
            stable = generation === this._settingsGeneration;
        }
        const changed = applyEnsuredDictionarySettings(this._getOptionsFull(true), installed, newDictionariesEnabled, {removeAbsent: stable, pending});
        if (changed) { await this._saveOptions(source); }
        return changed;
    }

    /**
     * The settings side of a dictionary import as ONE synchronous step on the live options
     * (applyDictionarySettingsReconcile), replacing the importing page's whole-array writes computed
     * from its own earlier read, which lost concurrent edits from other pages. Extension pages only.
     * @type {import('api').ApiHandler<'reconcileDictionarySettings'>}
     */
    async _onApiReconcileDictionarySettings({request, source}, sender) {
        if (!this._canSenderReadFlibSecrets(sender)) { throw new Error('reconcileDictionarySettings is only available to extension pages'); }
        const changed = applyDictionarySettingsReconcile(this._getOptionsFull(true), request);
        // A previous storage write may have failed after updating the live options.
        if (changed || request.recover) {
            await this._saveOptions(source);
        } else if (isTrapsDictionary(request.title)) {
            // Even a no-op replacement invalidates reads taken during the deletion gap.
            ++this._settingsGeneration;
        }
        return changed;
    }

    /** @type {import('api').ApiHandler<'getSettings'>} */
    _onApiGetSettings({targets}, sender) {
        const trusted = this._canSenderReadFlibSecrets(sender);
        const results = [];
        for (const target of targets) {
            try {
                // ⚠️ Контент-скрипту личный ключ не отдаётся и по точечному пути.
                if (!trusted && targetTouchesFlibSecret(target)) { throw createFlibError('flib_secret_forbidden'); }
                const result = this._getSetting(target);
                results.push({result: clone(result)});
            } catch (e) {
                results.push({error: ExtensionError.serialize(e)});
            }
        }
        return results;
    }

    /** @type {import('api').ApiHandler<'setAllSettings'>} */
    async _onApiSetAllSettings({value, source}, sender) {
        // ⚠️ Целиком настройки (с ключом) пишут только страницы расширения.
        if (!this._canSenderReadFlibSecrets(sender)) { throw createFlibError('flib_secret_forbidden'); }
        this._optionsUtil.validate(value);
        const next = clone(value);
        // MED-a: пока миграция не подтверждена (IndexedDB сломана), ключ живёт
        // только в настройках — импорт/сброс не должен его стереть. Переносится
        // только текущий КЛЮЧ; адрес из новых настроек не берётся никогда.
        if (!this._flibSecretsMigrated && this._options !== null) {
            carryFlibKeyIntoOptions(next, findFlibSecretsInOptions(this._options).personalKey);
        }
        this._options = next;
        await this._saveOptions(source);
    }

    /** @type {import('api').ApiHandlerNoExtraArgs<'getOrCreateSearchPopup'>} */
    async _onApiGetOrCreateSearchPopup({focus = false, text}) {
        const {tab, created} = await this._getOrCreateSearchPopupWrapper();
        if (focus === true || (focus === 'ifCreated' && created)) {
            await this._focusTab(tab);
        }
        if (typeof text === 'string') {
            const {id} = tab;
            if (typeof id === 'number') {
                await this._updateSearchQuery(id, text, !created);
            }
        }
        const {id} = tab;
        return {tabId: typeof id === 'number' ? id : null, windowId: tab.windowId};
    }

    /** @type {import('api').ApiHandler<'isTabSearchPopup'>} */
    async _onApiIsTabSearchPopup({tabId}) {
        const baseUrl = chrome.runtime.getURL('/search.html');
        const tab = typeof tabId === 'number' ? await this._checkTabUrl(tabId, (url) => url !== null && url.startsWith(baseUrl)) : null;
        return (tab !== null);
    }

    /** @type {import('api').ApiHandler<'triggerDatabaseUpdated'>} */
    _onApiTriggerDatabaseUpdated({type, cause}) {
        this._triggerDatabaseUpdated(type, cause);
    }

    /** @type {import('api').ApiHandler<'testMecab'>} */
    async _onApiTestMecab() {
        if (!this._mecab.isEnabled()) {
            throw new Error('MeCab not enabled');
        }

        let permissionsOkay = false;
        try {
            permissionsOkay = await hasPermissions({permissions: ['nativeMessaging']});
        } catch (e) {
            // NOP
        }
        if (!permissionsOkay) {
            throw new Error('Insufficient permissions');
        }

        const disconnect = !this._mecab.isConnected();
        try {
            const version = await this._mecab.getVersion();
            if (version === null) {
                throw new Error('Could not connect to native MeCab component');
            }

            const localVersion = this._mecab.getLocalVersion();
            if (version !== localVersion) {
                throw new Error(`MeCab component version not supported: ${version}`);
            }
        } finally {
            // Disconnect if the connection was previously disconnected
            if (disconnect && this._mecab.isEnabled() && this._mecab.isActive()) {
                this._mecab.disconnect();
            }
        }

        return true;
    }

    /** @type {import('api').ApiHandler<'testYomitanApi'>} */
    async _onApiTestYomitanApi({url}) {
        if (!this._yomitanApi.isEnabled()) {
            throw new Error('Yomitan Api not enabled');
        }

        let permissionsOkay = false;
        try {
            permissionsOkay = await hasPermissions({permissions: ['nativeMessaging']});
        } catch (e) {
            // NOP
        }
        if (!permissionsOkay) {
            throw new Error('Insufficient permissions');
        }

        const disconnect = !this._yomitanApi.isConnected();
        try {
            const version = await this._yomitanApi.getRemoteVersion(url);
            if (version === null) {
                throw new Error('Could not connect to native Yomitan API component');
            }

            const localVersion = this._yomitanApi.getLocalVersion();
            if (version !== localVersion) {
                throw new Error(`Yomitan API component version not supported: ${version}`);
            }
        } finally {
            // Disconnect if the connection was previously disconnected
            if (disconnect && this._yomitanApi.isEnabled()) {
                this._yomitanApi.disconnect();
            }
        }

        return true;
    }

    /** @type {import('api').ApiHandler<'isTextLookupWorthy'>} */
    _onApiIsTextLookupWorthy({text, language}) {
        return isTextLookupWorthy(text, language);
    }

    /** @type {import('api').ApiHandler<'getTermFrequencies'>} */
    async _onApiGetTermFrequencies({termReadingList, dictionaries}) {
        return await this._translator.getTermFrequencies(termReadingList, dictionaries);
    }

    /** @type {import('api').ApiHandler<'findAnkiNotes'>} */
    async _onApiFindAnkiNotes({query}) {
        return await this._anki.findNotes(query);
    }

    /** @type {import('api').ApiHandler<'openCrossFramePort'>} */
    _onApiOpenCrossFramePort({targetTabId, targetFrameId}, sender) {
        const sourceTabId = (sender && sender.tab ? sender.tab.id : null);
        if (typeof sourceTabId !== 'number') {
            throw new Error('Port does not have an associated tab ID');
        }
        const sourceFrameId = sender.frameId;
        if (typeof sourceFrameId !== 'number') {
            throw new Error('Port does not have an associated frame ID');
        }

        /** @type {import('cross-frame-api').CrossFrameCommunicationPortDetails} */
        const sourceDetails = {
            name: 'cross-frame-communication-port',
            otherTabId: targetTabId,
            otherFrameId: targetFrameId,
        };
        /** @type {import('cross-frame-api').CrossFrameCommunicationPortDetails} */
        const targetDetails = {
            name: 'cross-frame-communication-port',
            otherTabId: sourceTabId,
            otherFrameId: sourceFrameId,
        };
        /** @type {?chrome.runtime.Port} */
        let sourcePort = chrome.tabs.connect(sourceTabId, {frameId: sourceFrameId, name: JSON.stringify(sourceDetails)});
        /** @type {?chrome.runtime.Port} */
        let targetPort = chrome.tabs.connect(targetTabId, {frameId: targetFrameId, name: JSON.stringify(targetDetails)});

        const cleanup = () => {
            this._checkLastError(chrome.runtime.lastError);
            if (targetPort !== null) {
                targetPort.disconnect();
                targetPort = null;
            }
            if (sourcePort !== null) {
                sourcePort.disconnect();
                sourcePort = null;
            }
        };

        sourcePort.onMessage.addListener((message) => {
            if (targetPort !== null) { targetPort.postMessage(message); }
        });
        targetPort.onMessage.addListener((message) => {
            if (sourcePort !== null) { sourcePort.postMessage(message); }
        });
        sourcePort.onDisconnect.addListener(cleanup);
        targetPort.onDisconnect.addListener(cleanup);

        return {targetTabId, targetFrameId};
    }

    /** @type {import('api').ApiHandler<'getLanguageSummaries'>} */
    _onApiGetLanguageSummaries() {
        return getLanguageSummaries();
    }

    /** @type {import('api').ApiHandler<'heartbeat'>} */
    _onApiHeartbeat() {
        return void 0;
    }

    /** @type {import('api').ApiHandler<'forceSync'>} */
    async _onApiForceSync() {
        try {
            await this._anki.makeAnkiSync();
        } catch (e) {
            log.error(e);
            throw e;
        }
        return void 0;
    }

    /**
     * Запуск очереди событий маршрута при старте фоновой части.
     *
     * ⚠️ База открывается БЕЗУСЛОВНО, а не только через отправщик: открытие
     * версии 2 удаляет старый журнал v1 (`events`, полные адреса страниц
     * flib.club), а отправщик без ключа или на паузе до базы не доходит.
     * Сбой открытия пишется уровнем `log`: значок ошибки из-за очереди,
     * которую пользователь не видит, не нужен, а следующий вызов попробует снова.
     * @returns {Promise<void>} никогда не отклоняется
     */
    async _startFlibEventsQueue() {
        const opened = this._getFlibEventsDatabase().then(
            () => {},
            (/** @type {unknown} */ e) => { log.logGenericError(e, 'log'); },
        );
        void this._flibEventsSender.flush();
        await opened;
    }

    /**
     * ⚠️ Гейт стоит ЗДЕСЬ, а не только в дисплее: авторитетная проверка должна
     * быть там, где пишутся данные, и на адресе ВКЛАДКИ, а не на поле из
     * полезной нагрузки. Вне страницы плеера маршрута события не пишутся
     * вовсе — решение владельца, а не упущение.
     *
     * ⚠️ Из приватных окон (`sender.tab.incognito`) не пишется ничего, как и
     * перевод предложений там не работает: решение в пользу приватности.
     *
     * ⚠️ `type` типизирован, но НЕ доверенный: типизация — обещание
     * вызывающего, а не проверка. Незнакомый вид отсеивает `buildOutboxRecord`
     * (`isFlibRouteEventType`), и обработчик отвечает false, как на любом
     * другом негодном конверте. Пишутся только страницы маршрута
     * (`/player?rp=…`): puzzle_id берётся из адреса вкладки.
     * @type {import('api').ApiHandler<'flibRecordEvent'>}
     */
    async _onApiFlibRecordEvent({type, lemmas}, sender) {
        if (sender?.tab?.incognito === true) { return false; }
        let url = pickSenderUrl(sender);
        // ⚠️ Фолбэк обязателен: tab.url требует разрешения `tabs`, которого у
        // расширения нет, а в Firefox MV3 host-permissions опциональны. Тот же
        // обход уже применён в _getTabUrl.
        if (url === null) {
            const tabId = sender?.tab?.id;
            if (typeof tabId === 'number') {
                try {
                    url = await this._getTabUrl(tabId);
                } catch (e) {
                    url = null;
                }
            }
        }
        if (url === null) { return false; }
        const puzzleId = parseRoutePuzzleId(url);
        if (puzzleId === null) { return false; }
        const now = Date.now();
        const record = buildOutboxRecord({type, lemmas, puzzleId, now, uuid: crypto.randomUUID()});
        if (record === null) { return false; }
        try {
            const database = await this._getFlibEventsDatabase();
            const recorded = await database.recordEvent(record, now);
            if (recorded) {
                this._flibEventsSender.flushSoon();
            }
            return recorded;
        } catch (e) {
            log.error(e);
            return false;
        }
    }

    /** @type {import('api').ApiHandler<'flibGatewayExamples'>} */
    async _onApiFlibGatewayExamples({word, kind, limit}, sender) {
        this._requireFlibPageSender(sender);
        /** @type {import('flib-gateway').ExamplesOptions} */
        const options = {};
        if (typeof kind === 'string') { options.kind = kind; }
        if (typeof limit === 'number') { options.limit = limit; }
        return await this._flibGateway.getExamples(word, options);
    }

    /**
     * Кнопка «?»: часть речи слова в предложении (+ перевод предложения, если
     * `translate === true`). Тратит квоту ChatGPT ключа, поэтому звать может
     * только страница расширения, как и примеры.
     * Кэш переводов — только ускорение: любой его сбой логируется и считается
     * промахом, запрос не падает. Инкогнито кэш не читает и не пишет.
     * @type {import('api').ApiHandler<'flibPosDetect'>}
     */
    async _onApiFlibPosDetect({word, sentence, translate: withTranslation}, sender) {
        this._requireFlibPageSender(sender);
        // Сообщение приходит снаружи: не строка — тот же код, что дал бы шлюз-клиент.
        if (typeof word !== 'string' || typeof sentence !== 'string') { throw createFlibError('flib_word_empty'); }
        const key = normalizeSentenceKey(sentence);
        if (withTranslation !== true || key.length > FLIB_SENTENCE_MAX_CHARS) {
            const {pos} = await this._flibGateway.detectPartOfSpeech(word, sentence);
            return {pos, translation: null};
        }
        // Инкогнито определяется по вкладке-отправителю, и этого достаточно:
        // «?» живёт только в popup.html (popup-main.js), а тот стоит iframe'ом
        // в самой вкладке со страницей. Отдельное окно карточки
        // (`general.usePopupWindow`) грузит search.html без «?», а popup.html
        // внутри него — вложенный (depth ≥ 1) и шлёт translate: false, то есть
        // кэша не касается (см. ветку выше).
        const useCache = sender.tab?.incognito !== true;
        if (useCache) {
            const cached = await this._readFlibSentenceCache(key);
            if (cached !== null) {
                const {pos} = await this._flibGateway.detectPartOfSpeech(word, sentence);
                return {pos, translation: cached};
            }
        }
        // Нормализованная строка: именно её длину проверил предел выше.
        const result = await this._flibGateway.detectPartOfSpeechWithTranslation(word, key);
        if (useCache && result.translation !== null) {
            await this._writeFlibSentenceCache(key, result.translation);
        }
        return result;
    }

    /**
     * Значение выражения по нажатию «?» (Толмач). ⚠️ Модель считает по одному запросу: брошенный занимал бы
     * её место, поэтому новый запрос той же карточки и flibSenseCancel обрывают прежний. Текст нигде не хранится.
     * @type {import('api').ApiHandler<'flibSenseResolve'>}
     */
    async _onApiFlibSenseResolve({body}, sender) {
        this._requireFlibPageSender(sender);
        if (typeof body !== 'object' || body === null || !Array.isArray(body.segments)) { throw createFlibError('flib_bad_request'); }
        const owner = this._getFlibJobOwner(sender);
        this._flibSenseRequests.get(owner)?.abort();
        const controller = new AbortController();
        this._flibSenseRequests.set(owner, controller);
        try {
            return await this._flibGateway.resolveSense(body, {signal: controller.signal});
        } finally {
            if (this._flibSenseRequests.get(owner) === controller) { this._flibSenseRequests.delete(owner); }
        }
    }

    /** @type {import('api').ApiHandler<'flibSenseCancel'>} */
    _onApiFlibSenseCancel(_params, sender) {
        this._flibSenseRequests.get(this._getFlibJobOwner(sender))?.abort();
    }

    /**
     * Только перевод фразы (панель ключевых фраз). Тратит квоту ключа: звать
     * может только страница расширения. Кэш — по mayUseSentenceCache; любой его
     * сбой считается промахом.
     * @type {import('api').ApiHandler<'flibSentenceTranslate'>}
     */
    async _onApiFlibSentenceTranslate({sentence, useCache}, sender) {
        this._requireFlibPageSender(sender);
        if (typeof sentence !== 'string') { throw createFlibError('flib_word_empty'); }
        const key = normalizeSentenceKey(sentence);
        if (key === '') { throw createFlibError('flib_word_empty'); }
        if (key.length > FLIB_SENTENCE_MAX_CHARS) { throw createFlibError('flib_sentence_too_long'); }
        return {translation: await this._translateSentenceCached(key, mayUseSentenceCache(useCache, sender))};
    }

    /**
     * Перевод одной нормализованной фразы: кэш предложений (если можно), иначе шлюз и запись в кэш.
     * Общий для flibSentenceTranslate и flibYoutubeTranslateLines.
     * @param {string} key Уже нормализованный ключ в пределах FLIB_SENTENCE_MAX_CHARS.
     * @param {boolean} cacheAllowed
     * @returns {Promise<string>}
     * @throws {Error} Ошибки шлюза (коды flib-gateway-client).
     */
    async _translateSentenceCached(key, cacheAllowed) {
        if (cacheAllowed) {
            const cached = await this._readFlibSentenceCache(key);
            if (cached !== null) { return cached; }
        }
        const {translation} = await this._flibGateway.translateSentence(key);
        if (cacheAllowed) { await this._writeFlibSentenceCache(key, translation); }
        return translation;
    }

    /**
     * Только кэшированный перевод предложения; в сеть не ходит.
     * @type {import('api').ApiHandler<'flibSentenceTranslationGet'>}
     */
    async _onApiFlibSentenceTranslationGet({sentence}, sender) {
        this._requireFlibPageSender(sender);
        if (typeof sentence !== 'string') { return {translation: null}; }
        const key = normalizeSentenceKey(sentence);
        // Почему достаточно вкладки-отправителя — см. _onApiFlibPosDetect.
        if (sender.tab?.incognito === true || key.length > FLIB_SENTENCE_MAX_CHARS) {
            return {translation: null};
        }
        return {translation: await this._readFlibSentenceCache(key)};
    }

    /**
     * @param {string} key Уже нормализованный ключ.
     * @returns {Promise<?string>} `null` при промахе, любом сбое или таймауте кэша.
     */
    async _readFlibSentenceCache(key) {
        try {
            return await this._withFlibSentenceCache((cache) => cache.get(key));
        } catch (e) {
            this._logFlibSentenceCacheFailure(e);
            return null;
        }
    }

    /**
     * Запись не обязана удаться: сбой или таймаут только логируются.
     * @param {string} key Уже нормализованный ключ.
     * @param {string} translation
     * @returns {Promise<void>}
     */
    async _writeFlibSentenceCache(key, translation) {
        try {
            await this._withFlibSentenceCache((cache) => cache.put(key, translation));
        } catch (e) {
            this._logFlibSentenceCacheFailure(e);
        }
    }

    /**
     * Открытие кэша и одна операция под общим потолком
     * FLIB_SENTENCE_CACHE_TIMEOUT_MS. ⚠️ IndexedDB может зависнуть без ошибки,
     * а обещание открытия запомнено в `_flibSentenceCachePromise`: без потолка
     * каждый следующий «?» и каждый показ из кэша висели бы вечно. Если
     * открытие не уложилось, мемо снимается — следующий вызов откроет заново.
     * @template T
     * @param {(cache: FlibSentenceCache) => Promise<T>} operation
     * @returns {Promise<T>}
     * @throws {Error} сбой кэша или таймаут
     */
    async _withFlibSentenceCache(operation) {
        /** @type {?ReturnType<typeof setTimeout>} */
        let timer = null;
        /** @type {Promise<never>} */
        const timeout = new Promise((_resolve, reject) => {
            timer = setTimeout(() => {
                reject(new Error(`flib sentence cache did not answer within ${FLIB_SENTENCE_CACHE_TIMEOUT_MS} ms`));
            }, FLIB_SENTENCE_CACHE_TIMEOUT_MS);
        });
        const opening = this._getFlibSentenceCache();
        // _getFlibSentenceCache кладёт мемо синхронно, до первого await.
        const memo = this._flibSentenceCachePromise;
        let opened = false;
        try {
            const cache = await Promise.race([opening, timeout]);
            opened = true;
            return await Promise.race([operation(cache), timeout]);
        } catch (e) {
            if (!opened && this._flibSentenceCachePromise === memo) {
                this._flibSentenceCachePromise = null;
            }
            throw e;
        } finally {
            if (timer !== null) { clearTimeout(timer); }
        }
    }

    /**
     * Сбой кэша пользователю не показывается (spec §11): уровень `log` не
     * зажигает «!!» на значке, в отличие от log.error, и пишется один раз на
     * воркер — иначе сломанная база повторялась бы на каждом наведении.
     * @param {unknown} error
     */
    _logFlibSentenceCacheFailure(error) {
        if (this._flibSentenceCacheFailureLogged) { return; }
        this._flibSentenceCacheFailureLogged = true;
        log.logGenericError(error, 'log');
    }

    /**
     * Обогащение только что добавленной заметки (flib-card-enricher.js). Тратит
     * квоту ChatGPT и озвучки ключа — звать может только страница расширения.
     * Без ключа ничего не уходит в сеть: отчёт «пропущено» с причиной.
     * @type {import('api').ApiHandler<'flibEnrichNote'>}
     */
    async _onApiFlibEnrichNote({noteId, userTags, cards}, sender) {
        this._requireFlibPageSender(sender);
        const {personalKey} = await this._getFlibSecrets();
        const code = getFlibKeyProblem(personalKey);
        if (code !== null) {
            return {enrich: {status: 'skipped', code}, audio: {status: 'skipped', code}, reverse: {status: 'skipped', code}, phrases: {status: 'skipped', code}, speechCode: null};
        }
        return await this._getFlibCardEnricher().enrich({noteId, userTags, cards: normalizeEnrichCards(cards)});
    }

    /**
     * ⚠️ До первого canAddNotes: без типа «Yomitan Card Type» Anki ответит
     * «model was not found», и «+» не появится вовсе. Сбой установки поиск не
     * ломает — Anki сама скажет, что добавить нельзя. Закрытая Anki — не сбой:
     * типы поставит первый поиск при открытой.
     * @param {import('anki').Note[]} notes
     * @returns {Promise<void>}
     */
    async _ensureFlibAnkiSetupFor(notes) {
        if (!this._anki.enabled) { return; }
        if (!notes.some((note) => note.modelName.trim().toLowerCase() === FLIB_BASE_MODEL.toLowerCase())) { return; }
        try {
            await this._getFlibCardEnricher().ensureSetup();
        } catch (e) {
            log.error(e);
        }
    }

    /**
     * Установка колоды и типов заметок запоминается для адреса Anki (I3):
     * удалённые пользователем типы не возвращаются на каждом запуске воркера.
     * Другой адрес Anki — другая коллекция, там установка пройдёт заново.
     * @returns {import('./flib-card-enricher.js').FlibSetupStore}
     */
    _createFlibSetupStore() {
        const getKey = (/** @type {string} */ server) => `flibAnkiSetupDone:${server}`;
        return {
            has: async (server) => {
                const key = getKey(server);
                const items = await chrome.storage.local.get(key);
                return items[key] === true;
            },
            remember: async (server) => { await chrome.storage.local.set({[getKey(server)]: true}); },
        };
    }

    /** @returns {FlibCardEnricher} */
    _getFlibCardEnricher() {
        if (this._flibCardEnricher === null) {
            this._flibCardEnricher = new FlibCardEnricher({
                anki: this._anki,
                gateway: this._flibGateway,
                loadModels: loadFlibAnkiModels,
                loadPrompts: loadFlibEnrichPrompts,
                setupStore: this._createFlibSetupStore(),
                // Любой вызов API расширения продлевает жизнь воркера MV3; fetch — нет.
                keepAlive: () => { void chrome.runtime.getPlatformInfo(); },
            });
        }
        return this._flibCardEnricher;
    }

    /** @returns {PhraseModelPreparer} */
    _getFlibPhraseModelPreparer() {
        if (this._flibPhraseModelPreparer === null) {
            this._flibPhraseModelPreparer = new PhraseModelPreparer({anki: this._anki, loadModels: loadFlibAnkiModels});
        }
        return this._flibPhraseModelPreparer;
    }

    /**
     * Тип Phrases перед записью фразы: см. flib-phrase-model.js.
     * @type {import('api').ApiHandler<'flibPhrasePrepare'>}
     */
    async _onApiFlibPhrasePrepare(_params, sender) {
        this._requireFlibPageSender(sender);
        await this._settleAnkiRoute(true);
        return await this._getFlibPhraseModelPreparer().prepare();
    }

    /** @returns {FlibPhraseNotes} */
    _getFlibPhraseNotes() {
        if (this._flibPhraseNotes === null) {
            this._flibPhraseNotes = new FlibPhraseNotes({
                anki: this._anki,
                mergeMedia: this._mergeFlibMedia.bind(this),
                keepAlive: () => { void chrome.runtime.getPlatformInfo(); },
            });
        }
        return this._flibPhraseNotes;
    }

    /**
     * ⚠️ В служебном воркере DOM нет, а без него слияние не узнаёт уже сохранённое
     * видео и ставит второй список поверх первого. Разбирает документ offscreen.
     * @param {string} existing
     * @param {string} added
     * @returns {Promise<string>}
     */
    async _mergeFlibMedia(existing, added) {
        if (typeof DOMParser !== 'undefined' || this._offscreen === null) { return mergeFlibMediaFieldHtml(existing, added); }
        /** @type {import('offscreen').ApiMessage<'mergeFlibMediaOffscreen'>} */
        const message = {action: 'mergeFlibMediaOffscreen', params: {existing, added}};
        try {
            return await this._offscreen.sendMessagePromise(message);
        } catch (e) {
            // Chrome мог закрыть документ; слияние ничего не меняет, повтор безопасен.
            await this._offscreen.prepare();
            return await this._offscreen.sendMessagePromise(message);
        }
    }

    /**
     * Клиент для запросов фразы, которые страница шлёт по одному.
     * @param {string|undefined} server Адрес, который вернул flibPhrasePrepare.
     * @returns {Promise<AnkiConnect>} С адресом запрос уйдёт туда или никуда.
     * @throws {Error} anki_route_switched / anki_closed
     */
    async _getFlibPhraseAnki(server) {
        await this._settleAnkiRoute(typeof server === 'undefined');
        if (typeof server === 'undefined') { return this._anki.withoutFallback(); }
        requirePhraseServer(this._anki, server);
        return this._anki.withoutFallback(server);
    }

    /**
     * Запросы фразы с предельным временем: зависшая Anki оставила бы окно в «Сохраняю…» навсегда.
     * ⚠️ Отправленное Anki может выполнить и потом: файл просто будет лежать.
     * @template [T=unknown]
     * @param {AnkiConnect} anki Из `_getFlibPhraseAnki`.
     * @param {(anki: AnkiConnect) => Promise<T>} request
     * @param {number} timeoutMs На все её запросы.
     * @returns {Promise<T>}
     * @throws {Error} anki_note_failed (ответа нет) / anki_closed / anki_route_switched / ошибка самого запроса
     */
    async _requestFlibPhraseAnki(anki, request, timeoutMs) {
        /** @type {{signal: ?AbortSignal}} */
        const state = {signal: null};
        try {
            return await withPhraseTimeout(async (signal) => {
                state.signal = signal;
                return await request(anki.withSignal(signal));
            }, timeoutMs);
        } catch (e) {
            const code = state.signal?.aborted === true ? 'anki_note_failed' : getAnkiRouteErrorCode(e);
            throw code === null ? e : createFlibError(code);
        }
    }

    /**
     * Перед запросами фразы — кто отвечает сейчас:
     * - только что запущенный воркер берёт адрес из настроек, пока проба маршрута
     *   не ответила; без ожидания первая же фраза после его остановки получала бы
     *   anki_route_switched у тех, чей Anki отвечает по запасному адресу;
     * - никто не отвечал — Anki могли запустить, первое же нажатие должно сработать;
     * - устаревший маршрут — только в начале записи. ⚠️ В её середине адрес уже
     *   выбран, и живой маршрут не трогается: его смена была бы anki_route_switched.
     * @param {boolean} [isStart] Адрес ещё не выбран.
     * @returns {Promise<void>}
     */
    async _settleAnkiRoute(isStart = false) {
        const resolver = this._ankiRouteResolver;
        if (resolver.primary === '') { return; }
        if (await this._reviveAnkiRoute()) { return; }
        if (isStart || resolver.peek() === null) { await this._refreshAnkiRoute(false); }
    }

    /**
     * @returns {Promise<boolean>} Никто не отвечал, проба сделана заново.
     */
    async _reviveAnkiRoute() {
        if (this._ankiRouteResolver.peek()?.mode !== 'none') { return false; }
        await this._refreshAnkiRoute(true);
        return true;
    }

    /**
     * Заметки фраз: см. flib-phrase-notes.js.
     * @type {import('api').ApiHandler<'flibPhraseFind'>}
     */
    async _onApiFlibPhraseFind(params, sender) {
        this._requireFlibPageSender(sender);
        await this._settleAnkiRoute();
        return await this._getFlibPhraseNotes().find(params);
    }

    /** @type {import('api').ApiHandler<'flibPhraseAdd'>} */
    async _onApiFlibPhraseAdd(params, sender) {
        this._requireFlibPageSender(sender);
        await this._settleAnkiRoute();
        return await this._forgetFlibPhraseModelOnFailure(this._getFlibPhraseNotes().add(params));
    }

    /** @type {import('api').ApiHandler<'flibPhraseUpdateMedia'>} */
    async _onApiFlibPhraseUpdateMedia(params, sender) {
        this._requireFlibPageSender(sender);
        await this._settleAnkiRoute();
        return await this._forgetFlibPhraseModelOnFailure(this._getFlibPhraseNotes().updateMedia(params));
    }

    /** @returns {FlibPhraseEnricher} */
    _getFlibPhraseEnricher() {
        if (this._flibPhraseEnricher === null) {
            this._flibPhraseEnricher = new FlibPhraseEnricher({
                anki: this._anki,
                gateway: this._flibGateway,
                cache: {read: this._readFlibSentenceCache.bind(this), write: this._writeFlibSentenceCache.bind(this)},
                keepAlive: () => { void chrome.runtime.getPlatformInfo(); },
            });
        }
        return this._flibPhraseEnricher;
    }

    /**
     * Озвучка и перевод сохранённой фразы: см. flib-phrase-enricher.js. Тратит
     * квоту ключа; без ключа ничего не уходит в сеть, как у flibEnrichNote.
     * @type {import('api').ApiHandler<'flibPhraseEnrich'>}
     */
    async _onApiFlibPhraseEnrich(params, sender) {
        this._requireFlibPageSender(sender);
        const {personalKey} = await this._getFlibSecrets();
        const code = getFlibKeyProblem(personalKey);
        if (code !== null) {
            return {audio: {status: 'skipped', code}, translation: {status: 'skipped', code}, speechCode: null};
        }
        await this._settleAnkiRoute();
        const cacheAllowed = mayUseSentenceCache(params?.useCache, sender);
        const report = await this._getFlibPhraseEnricher().enrich(params, {cacheAllowed});
        // Как в _forgetFlibPhraseModelOnFailure.
        if ([report.audio, report.translation].some((step) => step.status === 'failed' && step.code?.startsWith('anki_'))) {
            this._getFlibPhraseModelPreparer().forget();
        }
        return report;
    }

    /**
     * После неудачной записи тип проверяется заново: за тем же адресом может быть уже другая коллекция.
     * @template [T=unknown]
     * @param {Promise<T>} write
     * @returns {Promise<T>}
     */
    async _forgetFlibPhraseModelOnFailure(write) {
        try {
            return await write;
        } catch (e) {
            this._getFlibPhraseModelPreparer().forget();
            throw e;
        }
    }

    /** @type {import('api').ApiHandler<'flibGatewayRedeemClips'>} */
    async _onApiFlibGatewayRedeemClips({token}, sender) {
        this._requireFlibPageSender(sender);
        return await this._flibGateway.redeemClipToken(token);
    }

    /** @type {import('api').ApiHandler<'flibGatewayGetClip'>} */
    async _onApiFlibGatewayGetClip({clipId}, sender) {
        this._requireFlibPageSender(sender);
        return await this._flibGateway.getClip(clipId);
    }

    /**
     * Есть ли годный ключ (глобальный, из flib-secrets). Ключ НЕ
     * возвращается — странице достаточно знать, идти ли за примерами на шлюз.
     * @type {import('api').ApiHandler<'flibGatewayStatus'>}
     */
    async _onApiFlibGatewayStatus(_params, sender) {
        this._requireFlibPageSender(sender);
        const {personalKey, gatewayUrl} = await this._getFlibSecrets();
        const {valid, value} = normalizeFlibPersonalKey(personalKey);
        return {hasKey: valid && value !== '', base: resolveFlibGatewayBase(gatewayUrl)};
    }

    /**
     * Права и расход ключа.
     *
     * ⚠️ Запрос уходит ровно с тем снимком ключа и адреса, с которым потом
     * сравнивается: иначе А → Б → А выдаёт ответ Б за ответ А, а сбой чтения
     * адреса уносит ключ на адрес по умолчанию.
     * ⚠️ Ключ и адрес перечитываются после ответа: сменились — выбрасывается и
     * ответ, и ошибка (401 старого ключа — не про новый), запрос повторяется
     * один раз.
     * ⚠️ И ответ, и ошибка называют маску и адрес, с которыми получены: повтор
     * идёт уже с другим ключом, и без них страница приняла бы его ответ за
     * ответ прежнего. `changed` видит и смену на ключ с тем же хвостом.
     * @type {import('api').ApiHandler<'flibKeyAccess'>}
     */
    async _onApiFlibKeyAccess(params, sender) {
        this._requireFlibPageSender(sender);
        const {keyMasked: expectedKeyMasked, gatewayUrl: expectedGatewayUrl} = params;
        let changed = false;
        const getIdentity = (/** @type {import('flib-secret-store').FlibSecrets} */ {personalKey, gatewayUrl}) => {
            const keyMasked = maskFlibPersonalKey(personalKey);
            changed = changed || keyMasked !== expectedKeyMasked || gatewayUrl !== expectedGatewayUrl;
            return {keyMasked, gatewayUrl, changed};
        };
        const addIdentity = (/** @type {ExtensionError} */ error, /** @type {import('flib-secret-store').FlibSecrets} */ secrets) => {
            const data = /** @type {Record<string, unknown>} */ (error.data);
            error.data = {...data, ...getIdentity(secrets)};
            return error;
        };
        for (let attempt = 0; attempt < 2; ++attempt) {
            const before = await this._getFlibSecrets();
            /** @type {?import('flib-gateway').KeyAccess} */
            let access = null;
            /** @type {unknown} */
            let error = null;
            try {
                access = await this._flibGateway.getKeyAccess({secrets: before});
            } catch (e) {
                error = e;
            }
            const after = await this._getFlibSecrets();
            if (after.personalKey !== before.personalKey || after.gatewayUrl !== before.gatewayUrl) {
                changed = true;
                continue;
            }
            if (access === null) { throw error instanceof ExtensionError ? addIdentity(error, before) : error; }
            return {access, ...getIdentity(before)};
        }
        throw addIdentity(createFlibError('flib_key_changed'), await this._getFlibSecrets());
    }

    /**
     * Сбой хранилища читается как «ключа нет»: запрос к шлюзу тогда честно
     * упадёт с flib_key_missing, а не с непонятной ошибкой IndexedDB.
     * @returns {Promise<import('flib-secret-store').FlibSecrets>}
     */
    async _getFlibSecrets() {
        try {
            await this._ensureFlibSecretsMigrated();
        } catch (e) {
            log.error(e);
        }
        try {
            return await this._flibSecretStore.get();
        } catch (e) {
            log.error(e);
            return {personalKey: '', gatewayUrl: ''};
        }
    }

    /**
     * @param {import('flib-secret-store').FlibSecrets} secrets
     * @param {?string} migrationNote
     * @returns {import('flib-secret-store').FlibSecretsView}
     */
    _createFlibSecretsView({personalKey, gatewayUrl}, migrationNote) {
        const keyMasked = maskFlibPersonalKey(personalKey);
        return {hasKey: keyMasked !== null, keyMasked, gatewayUrl, migrationNote};
    }

    /**
     * ⚠️ C1: только страницам расширения, и полный ключ не отдаётся никому —
     * только маска.
     * @type {import('api').ApiHandler<'flibSecretsGet'>}
     */
    async _onApiFlibSecretsGet(_params, sender) {
        if (!this._canSenderReadFlibSecrets(sender)) { throw createFlibError('flib_secret_forbidden'); }
        await this._ensureFlibSecretsMigrated();
        return this._createFlibSecretsView(await this._flibSecretStore.get(), await this._flibSecretStore.getMigrationNote());
    }

    /**
     * Проверка та же, что в поле настроек (нормализаторы flib-service-config).
     * Всё или ничего: при негодном хоть одном поле не пишется ничего.
     * @type {import('api').ApiHandler<'flibSecretsSet'>}
     */
    async _onApiFlibSecretsSet({personalKey, gatewayUrl, dismissMigrationNote}, sender) {
        if (!this._canSenderReadFlibSecrets(sender)) { throw createFlibError('flib_secret_forbidden'); }
        await this._ensureFlibSecretsMigrated();
        /** @type {Partial<import('flib-secret-store').FlibSecrets>} */
        const patch = {};
        if (typeof personalKey !== 'undefined') {
            if (typeof personalKey !== 'string') { throw createFlibError('flib_bad_request'); }
            const key = normalizeFlibPersonalKey(personalKey);
            if (!key.valid) { throw createFlibError('flib_key_invalid'); }
            patch.personalKey = key.value;
        }
        if (typeof gatewayUrl !== 'undefined') {
            if (typeof gatewayUrl !== 'string') { throw createFlibError('flib_bad_request'); }
            const url = normalizeFlibGatewayUrl(gatewayUrl);
            if (!url.valid) { throw createFlibError('flib_url_invalid'); }
            patch.gatewayUrl = url.value;
        }
        const secrets = await this._flibSecretStore.set(patch);
        // Заметка о непренесённых ключах снимается, когда её скрыли или задали ключ.
        if (dismissMigrationNote === true || typeof patch.personalKey === 'string') {
            await this._flibSecretStore.setMigrationNote(null);
        }
        return this._createFlibSecretsView(secrets, await this._flibSecretStore.getMigrationNote());
    }

    /**
     * Миграция ровно один раз за жизнь воркера, пока она не удалась: старт,
     * flibSecrets* и запросы к шлюзу ждут один общий прогон; провал — повтор
     * при следующем вызове.
     * @returns {Promise<void>}
     */
    async _ensureFlibSecretsMigrated() {
        if (this._flibSecretsMigrated) { return; }
        if (this._flibSecretsMigration === null) {
            const run = this._migrateFlibSecrets();
            this._flibSecretsMigration = run;
            run.then(
                () => { if (this._flibSecretsMigration === run) { this._flibSecretsMigration = null; } },
                () => { if (this._flibSecretsMigration === run) { this._flibSecretsMigration = null; } },
            );
        }
        await this._flibSecretsMigration;
    }

    /**
     * C1: перенос ключа и адреса из настроек (chrome.storage.local, доступной
     * контент-скриптам) в flib-secrets. Идемпотентно, запускается на старте
     * воркера и повторяется (_ensureFlibSecretsMigrated), пока не удастся:
     * - записи в хранилище нет → первые годные ключ и адрес из профилей
     *   переносятся (запись пишется и пустой — отметка «миграция была»);
     * - запись есть, но ключа в ней нет, а в настройках годный ключ (откат на
     *   старую версию и обратно) → ключ переносится. Адрес в этом случае НЕ
     *   переносится: подложенный в chrome.storage.local адрес увёл бы ключ;
     * - годные ключи профилей, отличные от оставленного, не переносятся —
     *   номера профилей (без ключей) в предупреждении и в заметке настроек;
     * - затем flibService стирается во ВСЕХ профилях.
     * ⚠️ Сначала хранилище, потом стирание; флаг _flibSecretsMigrated
     * ставится только после подтверждённой записи — иначе _saveOptions стёр
     * бы единственную копию ключа.
     * @returns {Promise<void>}
     */
    async _migrateFlibSecrets() {
        const options = this._options;
        if (options === null) { return; }
        const store = this._flibSecretStore;
        const found = findFlibSecretsInOptions(options);
        const record = await store.getRecord();
        /** @type {string[]} */
        const notes = [];
        /** @type {string} */
        let keptKey;
        if (record === null) {
            // MED-c: адрес из chrome.storage.local мог подложить контент-скрипт
            // (пока IndexedDB была сломана) — настоящий ключ ушёл бы на чужой
            // хост. Переносится только адрес flib.club или localhost.
            let gatewayUrl = found.gatewayUrl;
            if (!isTrustedFlibGatewayUrl(gatewayUrl)) {
                gatewayUrl = '';
                notes.push(getUrlNotMigratedNote());
            }
            await store.set({personalKey: found.personalKey, gatewayUrl});
            keptKey = found.personalKey;
        } else if (record.personalKey === '' && found.personalKey !== '') {
            await store.set({personalKey: found.personalKey});
            keptKey = found.personalKey;
        } else {
            keptKey = record.personalKey;
        }
        const dropped = findDroppedKeyProfiles(options, keptKey);
        if (dropped.length > 0) {
            notes.unshift(describeDroppedKeyProfiles(dropped));
            log.warn(new Error(`[flib] migration: keys of profiles ${dropped.join(', ')} were not migrated (one key for all profiles now)`));
        }
        if (notes.length > 0) {
            await store.setMigrationNote(notes.join('. '));
        }
        this._flibSecretsMigrated = true;
        // MED-b: стирать и сохранять ТЕКУЩИЕ настройки, а не снимок с начала:
        // setAllSettings во время записи в хранилище иначе откатился бы.
        const current = this._options;
        if (current !== null && blankFlibServiceInOptions(current)) {
            await this._optionsUtil.save(current);
        }
    }

    /**
     * Защита в глубину (C1): попытаться закрыть chrome.storage.local от
     * контент-скриптов. Ни один модуль контент-скрипта chrome.storage не
     * использует (проверено по графу импортов content-script-wrapper.js и
     * google-docs*.js), так что вреда нет.
     * ⚠️ Это НЕ основная защита: часть версий Chromium принимает
     * setAccessLevel только для storage.session и для local отвечает ошибкой
     * (тогда она лишь логируется), в Firefox метода нет вовсе. Ключ защищён
     * переносом в IndexedDB `flib-secrets`, а не этим вызовом.
     * @returns {Promise<void>}
     */
    async _restrictStorageToTrustedContexts() {
        try {
            const local = /** @type {{setAccessLevel?: (details: {accessLevel: string}) => Promise<void>}|undefined} */ (chrome.storage?.local);
            if (typeof local?.setAccessLevel !== 'function') { return; }
            await local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
        } catch (e) {
            log.log(`[flib] storage.local.setAccessLevel failed: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** @type {import('api').ApiHandler<'flibGatewayWordExamplesStart'>} */
    _onApiFlibGatewayWordExamplesStart({words, perWord}, sender) {
        this._requireFlibPageSender(sender);
        // Review M2: проверка ДО задания — мусор со страницы не должен жечь квоту.
        const request = normalizeWordExamplesRequest(words, perWord);
        const jobId = this._flibWordExamplesJobs.start(request.words, request.perWord, this._getFlibJobOwner(sender));
        return {jobId};
    }

    /** @type {import('api').ApiHandler<'flibGatewayWordExamplesPoll'>} */
    _onApiFlibGatewayWordExamplesPoll({jobId}, sender) {
        this._requireFlibPageSender(sender);
        return this._flibWordExamplesJobs.poll(jobId, this._getFlibJobOwner(sender));
    }

    /** @type {import('api').ApiHandler<'flibGatewayWordExamplesCancel'>} */
    _onApiFlibGatewayWordExamplesCancel({jobId}, sender) {
        this._requireFlibPageSender(sender);
        return this._flibWordExamplesJobs.cancel(jobId, this._getFlibJobOwner(sender));
    }

    /** @type {import('api').ApiHandler<'flibGatewayExamplesBatch'>} */
    async _onApiFlibGatewayExamplesBatch({targets, limit, rank}, sender) {
        this._requireFlibPageSender(sender);
        return await this._flibGateway.examplesBatch({targets, limit, rank});
    }

    /** @type {import('api').ApiHandler<'flibGatewayUnderstandableStart'>} */
    async _onApiFlibGatewayUnderstandableStart({targets, limit, excludeVideoIds}, sender) {
        this._requireFlibPageSender(sender);
        const owner = this._getFlibJobOwner(sender);
        // K4: one open job per owner — a new press replaces the previous job instead of piling up open jobs
        // (the gateway answers 429 too_many_open_jobs). A failed DELETE does not block the new start.
        const previous = [...this._flibUnderstandableJobs].filter(([, jobOwner]) => jobOwner === owner).map(([id]) => id);
        for (const id of previous) {
            this._forgetFlibUnderstandableJob(id);
            try {
                // A hanging DELETE must not hold the new start for the full client timeout: cap the wait.
                /** @type {ReturnType<typeof setTimeout>|undefined} */
                let capTimer = void 0;
                const cap = new Promise((resolve) => { capTimer = setTimeout(resolve, FLIB_UNDERSTANDABLE_REPLACE_WAIT_MS); });
                const cancel = this._flibGateway.understandableCancel(id);
                cancel.catch(() => {});
                try {
                    await Promise.race([cancel, cap]);
                } finally {
                    clearTimeout(capTimer);
                }
            } catch (e) {
                log.log(`[flib] understandable: cancel of the replaced job failed: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        const result = await this._flibGateway.understandableStart({targets, limit, excludeVideoIds});
        this._trackFlibUnderstandableJob(result.jobId, owner);
        return result;
    }

    /** @type {import('api').ApiHandler<'flibGatewayUnderstandablePoll'>} */
    async _onApiFlibGatewayUnderstandablePoll({jobId}, sender) {
        this._requireFlibPageSender(sender);
        // Чужое задание неотличимо от несуществующего (как у word-examples).
        if (this._flibUnderstandableJobs.get(jobId) !== this._getFlibJobOwner(sender)) {
            throw createFlibError('flib_job_not_found');
        }
        // Pause the watchdog while the poll is in flight (client timeout 20 s > watchdog 15 s).
        const polling = this._flibUnderstandablePolling;
        polling.set(jobId, (polling.get(jobId) ?? 0) + 1);
        const watchdog = this._flibUnderstandableWatchdogs.get(jobId);
        if (typeof watchdog !== 'undefined') {
            clearTimeout(watchdog);
            this._flibUnderstandableWatchdogs.delete(jobId);
        }
        try {
            const job = await this._flibGateway.understandablePoll(jobId);
            if (FLIB_UNDERSTANDABLE_TERMINAL.has(job.status)) { this._forgetFlibUnderstandableJob(jobId); }
            return job;
        } finally {
            const left = (polling.get(jobId) ?? 1) - 1;
            if (left > 0) {
                polling.set(jobId, left);
            } else {
                polling.delete(jobId);
                if (this._flibUnderstandableJobs.has(jobId)) { this._armFlibUnderstandableWatchdog(jobId); }
            }
        }
    }

    /** @type {import('api').ApiHandler<'flibGatewayUnderstandableCancel'>} */
    async _onApiFlibGatewayUnderstandableCancel({jobId}, sender) {
        this._requireFlibPageSender(sender);
        if (this._flibUnderstandableJobs.get(jobId) !== this._getFlibJobOwner(sender)) { return; }
        this._forgetFlibUnderstandableJob(jobId);
        await this._flibGateway.understandableCancel(jobId);
    }

    /**
     * Record a started «Понятные» job for its owner and arm its watchdog. Over {@link FLIB_UNDERSTANDABLE_MAX_JOBS}
     * the oldest is evicted and DELETEd: nobody can poll it any more.
     * @param {string} jobId
     * @param {string} owner
     */
    _trackFlibUnderstandableJob(jobId, owner) {
        const jobs = this._flibUnderstandableJobs;
        jobs.delete(jobId);
        jobs.set(jobId, owner);
        this._armFlibUnderstandableWatchdog(jobId);
        while (jobs.size > FLIB_UNDERSTANDABLE_MAX_JOBS) {
            const oldest = jobs.keys().next();
            if (oldest.done) { break; }
            this._forgetFlibUnderstandableJob(oldest.value);
            void this._flibGateway.understandableCancel(oldest.value).catch(() => {});
        }
    }

    /**
     * (Re)start the job's watchdog (K4): no poll for {@link FLIB_UNDERSTANDABLE_WATCHDOG_MS} → forget it and DELETE
     * it at the gateway (fire-and-forget: the server drops it after about a minute anyway).
     * @param {string} jobId
     */
    _armFlibUnderstandableWatchdog(jobId) {
        const watchdogs = this._flibUnderstandableWatchdogs;
        const previous = watchdogs.get(jobId);
        if (typeof previous !== 'undefined') { clearTimeout(previous); }
        watchdogs.set(jobId, setTimeout(() => {
            watchdogs.delete(jobId);
            if (!this._flibUnderstandableJobs.delete(jobId)) { return; }
            void this._flibGateway.understandableCancel(jobId).catch((e) => {
                log.log(`[flib] understandable: watchdog cancel failed: ${e instanceof Error ? e.message : String(e)}`);
            });
        }, FLIB_UNDERSTANDABLE_WATCHDOG_MS));
    }

    /**
     * Drop the job's owner entry and its watchdog (it ended, was cancelled, replaced or evicted).
     * @param {string} jobId
     */
    _forgetFlibUnderstandableJob(jobId) {
        this._flibUnderstandableJobs.delete(jobId);
        const watchdog = this._flibUnderstandableWatchdogs.get(jobId);
        if (typeof watchdog === 'undefined') { return; }
        clearTimeout(watchdog);
        this._flibUnderstandableWatchdogs.delete(jobId);
    }

    /**
     * Stores a transcoded gateway clip in Anki's media folder (spec T2).
     * Extension pages only (same check as flibSecretsSet); the name must be
     * `flib-<sha256>.webm` and the payload ≤ 20 MB of base64. Goes through the
     * current Anki route like every other media store; storeMediaFile is
     * retryable, so a route switch mid-call repeats it once on the new route.
     * AnkiConnect must report exactly the requested name: the caller puts
     * that name into note HTML, so any other answer (renamed, or something
     * that is not a flib name at all) is treated as not stored.
     * `noFallback` (a phrase): only a running Anki may store the file, a
     * closed one is anki_closed, another address found meanwhile (or the
     * current one is not `server`) is anki_route_switched, no answer in time
     * is anki_note_failed.
     * @type {import('api').ApiHandler<'flibStoreAnkiMedia'>}
     */
    async _onApiFlibStoreAnkiMedia({fileName, base64, noFallback, server}, sender) {
        this._requireFlibPageSender(sender);
        const code = getFlibAnkiMediaErrorCode(fileName, base64);
        if (code !== null) { throw createFlibError(code); }
        const store = (/** @type {AnkiConnect} */ anki) => anki.storeMediaFile(fileName, base64);
        const stored = noFallback === true ?
            await this._requestFlibPhraseAnki(await this._getFlibPhraseAnki(server), store, FLIB_PHRASE_MEDIA_TIMEOUT_MS) :
            await store(this._anki);
        if (stored !== fileName) { throw createFlibError('flib_media_not_stored'); }
        return {fileName};
    }

    /**
     * Whether the note type has the field under EXACTLY this name on the
     * current Anki server: Anki template references (`{{flib_media}}`) are
     * case-sensitive, so `Flib_Media` does not count (the bootstrap renames
     * it). `false` means only "the model exists and lacks the field":
     * AnkiConnect disabled or unreachable → flib_anki_unavailable; unknown
     * model → flib_anki_model_unknown; any other AnkiConnect error propagates.
     * `noFallback` (a phrase): only a running Anki may answer, a closed one is
     * anki_closed (another address, also than `server`: anki_route_switched,
     * no answer in time: anki_note_failed), so nothing is taken from the cache
     * or put into it. No such field or type: the next prepare looks again.
     * @type {import('api').ApiHandler<'flibAnkiModelHasField'>}
     */
    async _onApiFlibAnkiModelHasField({modelName, fieldName, noFallback, server: phraseServer}, sender) {
        this._requireFlibPageSender(sender);
        if (typeof modelName !== 'string' || modelName === '' || typeof fieldName !== 'string' || fieldName === '') {
            throw createFlibError('flib_bad_request');
        }
        // Disabled AnkiConnect answers [] for any model; that is not "no field".
        if (!this._anki.enabled) { throw createFlibError('flib_anki_unavailable'); }
        if (noFallback === true) { return await this._phraseModelHasField(modelName, fieldName, phraseServer); }
        const server = this._anki.server ?? '';
        const key = `${server}\u0000${modelName}`;
        const now = Date.now();
        const cached = this._flibModelFieldsCache.get(key);
        if (typeof cached !== 'undefined' && cached.expiresAt > now && cached.fields.includes(fieldName)) {
            return true;
        }
        let fields;
        try {
            fields = await this._anki.getModelFieldNames(modelName);
        } catch (e) {
            throw await this._classifyFlibModelFieldsError(modelName, e, this._anki);
        }
        // Every real note type has at least one field.
        if (fields.length === 0) { throw createFlibError('flib_anki_model_unknown'); }
        const hasField = fields.includes(fieldName);
        if (!hasField) {
            this._flibModelFieldsCache.delete(key);
        } else if ((this._anki.server ?? '') === server) {
            // Cache only when the route did not change during the call: the
            // answer may belong to either server.
            if (this._flibModelFieldsCache.size >= FLIB_MODEL_FIELDS_CACHE_MAX_ENTRIES) { this._flibModelFieldsCache.clear(); }
            this._flibModelFieldsCache.set(key, {fields, expiresAt: now + FLIB_MODEL_FIELDS_CACHE_MS});
        }
        return hasField;
    }

    /**
     * @param {string} modelName
     * @param {string} fieldName
     * @param {string|undefined} server
     * @returns {Promise<boolean>}
     */
    async _phraseModelHasField(modelName, fieldName, server) {
        const anki = await this._getFlibPhraseAnki(server);
        const getFields = async (/** @type {AnkiConnect} */ view) => {
            let fields;
            try {
                fields = await view.getModelFieldNames(modelName);
            } catch (e) {
                throw getAnkiRouteErrorCode(e) === null ? await this._classifyFlibModelFieldsError(modelName, e, view) : e;
            }
            if (fields.length === 0) { throw createFlibError('flib_anki_model_unknown'); }
            return fields;
        };
        const fields = await this._forgetFlibPhraseModelOnFailure(this._requestFlibPhraseAnki(anki, getFields, PHRASE_REQUEST_TIMEOUT_MS));
        const hasField = fields.includes(fieldName);
        if (!hasField) { this._getFlibPhraseModelPreparer().forget(); }
        return hasField;
    }

    /**
     * Turns a failed `modelFieldNames` into a coded error: Anki unreachable,
     * the model unknown, or (model listed) the original error.
     * @param {string} modelName
     * @param {unknown} error
     * @param {AnkiConnect} [anki] The client of that request.
     * @returns {Promise<unknown>}
     */
    async _classifyFlibModelFieldsError(modelName, error, anki = this._anki) {
        const detail = error instanceof Error ? error.message : String(error);
        // Disabled (e.g. switched off during the call): modelNames would not tell anything either.
        if (!anki.enabled) { return createFlibError('flib_anki_unavailable', null, {detail}); }
        let models;
        try {
            models = await anki.getModelNames();
        } catch (e) {
            return createFlibError('flib_anki_unavailable', null, {detail});
        }
        if (!models.includes(modelName)) { return createFlibError('flib_anki_model_unknown', null, {detail}); }
        return error;
    }

    /**
     * L2: запросы к шлюзу идут с ключом пользователя — только со страниц
     * расширения (popup-iframe, поиск, настройки), не из контент-скриптов.
     * @param {chrome.runtime.MessageSender | undefined} sender
     * @throws {Error} flib_secret_forbidden
     */
    _requireFlibPageSender(sender) {
        if (!this._canSenderReadFlibSecrets(sender)) { throw createFlibError('flib_secret_forbidden'); }
    }

    /**
     * L2: задание привязано к вкладке и кадру запустившей страницы.
     * @param {chrome.runtime.MessageSender | undefined} sender
     * @returns {string}
     */
    _getFlibJobOwner(sender) {
        const tabId = typeof sender?.tab?.id === 'number' ? sender.tab.id : -1;
        const frameId = typeof sender?.frameId === 'number' ? sender.frameId : -1;
        return `${tabId}:${frameId}`;
    }

    /**
     * Байты клипа для страницы/контент-скрипта.
     *
     * ⚠️ Почему base64 и потолок: runtime.sendMessage сериализует ответ в JSON
     * (в Chrome), и ArrayBuffer/Uint8Array либо теряется (`{}`), либо уезжает
     * массивом чисел — ~4 байта текста на байт видео. base64 даёт 4/3, а
     * потолок {@link FLIB_CLIP_MESSAGE_MAX_BYTES} (25 МБ → ~33 МБ строки)
     * держит ответ ниже лимита сообщения Chrome (64 МБ) с запасом. Клип
     * крупнее отдаётся ошибкой flib_clip_too_large, а не роняет канал.
     * @type {import('api').ApiHandler<'flibGatewayClipData'>}
     */
    async _onApiFlibGatewayClipData({clipId}, sender) {
        this._requireFlibPageSender(sender);
        const {data, contentType} = await this._flibGateway.fetchClipData(clipId, {maxBytes: FLIB_CLIP_MESSAGE_MAX_BYTES});
        return {contentType, byteLength: data.byteLength, base64: encodeBase64Chunked(data)};
    }

    /**
     * Очередь событий, открытая ровно один раз на воркер.
     *
     * ⚠️ Мемоизируется обещание, а не экземпляр: между `=== null` и
     * присваиванием готового экземпляра стоит `await`, и два вызова,
     * попавшие в это окно, открыли бы ДВА соединения (см. комментарий у
     * `_flibEventsPromise`).
     *
     * ⚠️ Провалившееся обещание из мемо снимается: иначе одна неудача
     * открытия (приватное окно, занятая база) глушила бы очередь до конца
     * жизни воркера, хотя следующая попытка вполне может пройти.
     *
     * ⚠️ И МЁРТВОЕ СОЕДИНЕНИЕ — ТОЖЕ. Браузер закрывает соединение под живым
     * воркером (пользователь очистил данные сайта, база повреждена), и без
     * этой проверки мемо продолжало бы отдавать труп: каждый следующий
     * recordEvent падал бы до конца жизни воркера, а во время чтения воркер
     * жив постоянно — сессия оставалась бы без очереди молча. Повтор ровно
     * один: если и свежеоткрытая база непригодна, дело не в мемо.
     * @returns {Promise<FlibEventsDatabase>}
     */
    async _getFlibEventsDatabase() {
        for (let attempt = 0; attempt < 2; ++attempt) {
            const pending = this._flibEventsPromise ?? (async () => {
                const database = new FlibEventsDatabase();
                await database.prepare();
                return database;
            })();
            this._flibEventsPromise = pending;
            /** @type {FlibEventsDatabase} */
            let database;
            try {
                database = await pending;
            } catch (e) {
                if (this._flibEventsPromise === pending) {
                    this._flibEventsPromise = null;
                }
                throw e;
            }
            if (database.isUsable) {
                return database;
            }
            if (this._flibEventsPromise === pending) {
                this._flibEventsPromise = null;
            }
        }
        throw new Error('flib events database connection is not usable');
    }

    /**
     * Кэш переводов предложений, открытый один раз на воркер. Та же схема, что
     * у `_getFlibEventsDatabase`: мемо обещания, провал и мёртвое соединение
     * снимаются, повтор ровно один.
     * @returns {Promise<FlibSentenceCache>}
     */
    async _getFlibSentenceCache() {
        for (let attempt = 0; attempt < 2; ++attempt) {
            const pending = this._flibSentenceCachePromise ?? (async () => {
                const cache = new FlibSentenceCache();
                await cache.prepare();
                return cache;
            })();
            this._flibSentenceCachePromise = pending;
            /** @type {FlibSentenceCache} */
            let cache;
            try {
                cache = await pending;
            } catch (e) {
                if (this._flibSentenceCachePromise === pending) {
                    this._flibSentenceCachePromise = null;
                }
                throw e;
            }
            if (cache.isUsable) {
                return cache;
            }
            if (this._flibSentenceCachePromise === pending) {
                this._flibSentenceCachePromise = null;
            }
        }
        throw new Error('flib sentence cache connection is not usable');
    }

    // Command handlers

    /**
     * @param {undefined|{mode: import('backend').Mode, query?: string}} params
     */
    async _onCommandOpenSearchPage(params) {
        /** @type {import('backend').Mode} */
        let mode = 'existingOrNewTab';
        let query = '';
        if (typeof params === 'object' && params !== null) {
            mode = this._normalizeOpenSettingsPageMode(params.mode, mode);
            const paramsQuery = params.query;
            if (typeof paramsQuery === 'string') { query = paramsQuery; }
        }

        const baseUrl = chrome.runtime.getURL('/search.html');
        /** @type {{[key: string]: string}} */
        const queryParams = {};
        if (query.length > 0) { queryParams.query = query; }
        const queryString = new URLSearchParams(queryParams).toString();
        let queryUrl = baseUrl;
        if (queryString.length > 0) {
            queryUrl += `?${queryString}`;
        }

        /** @type {import('backend').FindTabsPredicate} */
        const predicate = ({url}) => {
            if (url === null || !url.startsWith(baseUrl)) { return false; }
            const parsedUrl = new URL(url);
            const parsedBaseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
            const parsedMode = parsedUrl.searchParams.get('mode');
            return parsedBaseUrl === baseUrl && (parsedMode === mode || (!parsedMode && mode === 'existingOrNewTab'));
        };

        const openInTab = async () => {
            const tabInfo = /** @type {?import('backend').TabInfo} */ (await this._findTabs(1000, false, predicate, false));
            if (tabInfo !== null) {
                const {tab} = tabInfo;
                const {id} = tab;
                if (typeof id === 'number') {
                    await this._focusTab(tab);
                    if (queryParams.query) {
                        await this._updateSearchQuery(id, queryParams.query, true);
                    }
                    return true;
                }
            }
            return false;
        };

        switch (mode) {
            case 'existingOrNewTab':
                try {
                    if (await openInTab()) { return; }
                } catch (e) {
                    // NOP
                }
                await this._createTab(queryUrl);
                return;
            case 'newTab':
                await this._createTab(queryUrl);
                return;
            case 'popup':
                return;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async _onCommandOpenInfoPage() {
        await this._openInfoPage();
    }

    /**
     * @param {undefined|{mode: import('backend').Mode}} params
     */
    async _onCommandOpenSettingsPage(params) {
        /** @type {import('backend').Mode} */
        let mode = 'existingOrNewTab';
        if (typeof params === 'object' && params !== null) {
            mode = this._normalizeOpenSettingsPageMode(params.mode, mode);
        }
        await this._openSettingsPage(mode);
    }

    /**
     * @returns {Promise<void>}
     */
    async _onCommandToggleTextScanning() {
        const options = this._getProfileOptions({current: true}, false);
        /** @type {import('settings-modifications').ScopedModificationSet} */
        const modification = {
            action: 'set',
            path: 'general.enable',
            value: !options.general.enable,
            scope: 'profile',
            optionsContext: {current: true},
        };
        await this._modifySettings([modification], 'backend');
    }

    /**
     * @returns {Promise<void>}
     */
    async _onCommandOpenPopupWindow() {
        await this._onApiGetOrCreateSearchPopup({focus: true});
    }

    // Utilities

    /**
     * @param {import('settings-modifications').ScopedModification[]} targets
     * @param {string} source
     * @returns {Promise<import('core').Response<import('settings-modifications').ModificationResult>[]>}
     */
    async _modifySettings(targets, source) {
        /** @type {import('core').Response<import('settings-modifications').ModificationResult>[]} */
        const results = [];
        for (const target of targets) {
            try {
                const result = this._modifySetting(target);
                results.push({result: clone(result)});
            } catch (e) {
                results.push({error: ExtensionError.serialize(e)});
            }
        }
        await this._saveOptions(source);
        return results;
    }

    /**
     * @returns {Promise<{tab: chrome.tabs.Tab, created: boolean}>}
     */
    _getOrCreateSearchPopupWrapper() {
        if (this._searchPopupTabCreatePromise === null) {
            const promise = this._getOrCreateSearchPopup();
            this._searchPopupTabCreatePromise = promise;
            void promise.then(() => { this._searchPopupTabCreatePromise = null; });
        }
        return this._searchPopupTabCreatePromise;
    }

    /**
     * @returns {Promise<{tab: chrome.tabs.Tab, created: boolean}>}
     */
    async _getOrCreateSearchPopup() {
        // Use existing tab
        const baseUrl = chrome.runtime.getURL('/search.html');
        /**
         * @param {?string} url
         * @returns {boolean}
         */
        const urlPredicate = (url) => url !== null && url.startsWith(baseUrl);
        if (this._searchPopupTabId !== null) {
            const tab = await this._checkTabUrl(this._searchPopupTabId, urlPredicate);
            if (tab !== null) {
                return {tab, created: false};
            }
            this._searchPopupTabId = null;
        }

        // Find existing tab
        const existingTabInfo = await this._findSearchPopupTab(urlPredicate);
        if (existingTabInfo !== null) {
            const existingTab = existingTabInfo.tab;
            const {id} = existingTab;
            if (typeof id === 'number') {
                this._searchPopupTabId = id;
                return {tab: existingTab, created: false};
            }
        }

        // chrome.windows not supported (e.g. on Firefox mobile)
        if (!isObjectNotArray(chrome.windows)) {
            throw new Error('Window creation not supported');
        }

        // Create a new window
        const options = this._getProfileOptions({current: true}, false);
        const createData = this._getSearchPopupWindowCreateData(baseUrl, options);
        const {popupWindow: {windowState}} = options;
        const popupWindow = await this._createWindow(createData);
        if (windowState !== 'normal' && typeof popupWindow.id === 'number') {
            await this._updateWindow(popupWindow.id, {state: windowState});
        }

        const {tabs} = popupWindow;
        if (!Array.isArray(tabs) || tabs.length === 0) {
            throw new Error('Created window did not contain a tab');
        }

        const tab = tabs[0];
        const {id} = tab;
        if (typeof id !== 'number') {
            throw new Error('Tab does not have an id');
        }
        await this._waitUntilTabFrameIsReady(id, 0, 2000);

        await this._sendMessageTabPromise(
            id,
            {action: 'searchDisplayControllerSetMode', params: {mode: 'popup'}},
            {frameId: 0},
        );

        this._searchPopupTabId = id;
        return {tab, created: true};
    }

    /**
     * @param {(url: ?string) => boolean} urlPredicate
     * @returns {Promise<?import('backend').TabInfo>}
     */
    async _findSearchPopupTab(urlPredicate) {
        /** @type {import('backend').FindTabsPredicate} */
        const predicate = async ({url, tab}) => {
            const {id} = tab;
            if (typeof id === 'undefined' || !urlPredicate(url)) { return false; }
            try {
                const mode = await this._sendMessageTabPromise(
                    id,
                    {action: 'searchDisplayControllerGetMode'},
                    {frameId: 0},
                );
                return mode === 'popup';
            } catch (e) {
                return false;
            }
        };
        return /** @type {?import('backend').TabInfo} */ (await this._findTabs(1000, false, predicate, true));
    }

    /**
     * @param {string} urlParam
     * @returns {Promise<boolean>}
     */
    async _tabExists(urlParam) {
        const baseUrl = chrome.runtime.getURL(urlParam);
        const urlPredicate = (/** @type {?string} */ url) => url !== null && url.startsWith(baseUrl);
        return await this._findSearchPopupTab(urlPredicate) !== null;
    }

    /**
     * @param {string} url
     * @param {import('settings').ProfileOptions} options
     * @returns {chrome.windows.CreateData}
     */
    _getSearchPopupWindowCreateData(url, options) {
        const {popupWindow: {width, height, left, top, useLeft, useTop, windowType}} = options;
        return {
            url,
            width,
            height,
            left: useLeft ? left : void 0,
            top: useTop ? top : void 0,
            type: windowType,
            state: 'normal',
        };
    }

    /**
     * @param {chrome.windows.CreateData} createData
     * @returns {Promise<chrome.windows.Window>}
     */
    _createWindow(createData) {
        return new Promise((resolve, reject) => {
            chrome.windows.create(
                createData,
                (result) => {
                    const error = chrome.runtime.lastError;
                    if (error) {
                        reject(new Error(error.message));
                    } else {
                        resolve(/** @type {chrome.windows.Window} */ (result));
                    }
                },
            );
        });
    }

    /**
     * @param {number} windowId
     * @param {chrome.windows.UpdateInfo} updateInfo
     * @returns {Promise<chrome.windows.Window>}
     */
    _updateWindow(windowId, updateInfo) {
        return new Promise((resolve, reject) => {
            chrome.windows.update(
                windowId,
                updateInfo,
                (result) => {
                    const error = chrome.runtime.lastError;
                    if (error) {
                        reject(new Error(error.message));
                    } else {
                        resolve(result);
                    }
                },
            );
        });
    }

    /**
     * @param {number} tabId
     * @param {string} text
     * @param {boolean} animate
     * @returns {Promise<void>}
     */
    async _updateSearchQuery(tabId, text, animate) {
        await this._sendMessageTabPromise(
            tabId,
            {action: 'searchDisplayControllerUpdateSearchQuery', params: {text, animate}},
            {frameId: 0},
        );
    }

    /**
     * @param {string} source
     */
    _applyOptions(source) {
        const options = this._getProfileOptions({current: true}, false);
        this._updateBadge();

        const enabled = options.general.enable;

        /** @type {?string} */
        let apiKey = options.anki.apiKey;
        if (apiKey === '') { apiKey = null; }
        this._anki.enabled = options.anki.enable;
        this._anki.apiKey = apiKey;
        // Unified endpoint: Anki-Conf Core's bridge module proxies the full
        // AnkiConnect protocol byte-for-byte, so when Core is running both
        // Yomitan's anki-connect client AND our anki-conf client point at the
        // SAME host (`anki.server`). When Core is down the route resolver
        // falls back to AnkiConnect on 8765 (see _applyAnkiRoute). The legacy
        // `anki.confServer` is no longer read: migration v76 empties it.
        const primary = typeof options.anki.server === 'string' ? options.anki.server.trim() : '';
        // With Anki integration off the resolver does not touch the network.
        this._ankiRouteResolver.configure({primary, apiKey, enabled: options.anki.enable});
        if (this._ankiRouteResolver.peek() === null) {
            // New address: until the probe answers, talk to it as before P2.
            this._anki.server = primary;
            this._ankiConf.setBaseUrl(primary);
        }
        void this._refreshAnkiRoute(true).then(
            (route) => {
                if (isLiveAnkiRoute(route)) { void this._maybeBootstrapVideoExamplesField(); }
            },
            (e) => { log.error(e); },
        );

        this._mecab.setEnabled(options.parsing.enableMecabParser && enabled);

        void this._yomitanApi.setEnabled(options.general.enableYomitanApi && enabled);

        if (options.clipboard.enableBackgroundMonitor && enabled) {
            this._clipboardMonitor.start();
        } else {
            this._clipboardMonitor.stop();
        }

        setUiLanguage(resolveUiLanguage(options.general.uiLanguage, getBrowserUiLanguage()));
        this._setupContextMenu(options);

        void this._accessibilityController.update(this._getOptionsFull(false));

        void this._flibYoutubeBeta.applyOptions(this._getOptionsFull(false).global);

        this._textParseCache.clear();

        this._sendMessageAllTabsIgnoreResponse({action: 'applicationOptionsUpdated', params: {source}});
    }

    /**
     * Resolve (or reuse the cached) Anki route and apply it.
     * @param {boolean} force Re-probe instead of using the 30 s cache.
     * @returns {Promise<import('anki-route').AnkiRoute>}
     */
    async _refreshAnkiRoute(force) {
        const route = await this._ankiRouteResolver.getRoute({force});
        if (this._applyAnkiRoute(route)) { return route; }
        // The address changed while probing: the result was for the old one.
        const current = await this._ankiRouteResolver.getRoute();
        this._applyAnkiRoute(current);
        return current;
    }

    /**
     * Point the AnkiConnect client and the anki-conf client at the route.
     * A server switch drops the cached remote version (AnkiConnect setter), the
     * prepared type of phrases and the bootstrap memo, so the `data` field
     * bootstrap re-runs on the new server.
     * ⚠️ Nobody answering is not a switch: the address stays what it was. The requests that fail there say that Anki
     * is closed, not that the connection was switched, and they are right again when it is started.
     * @param {import('anki-route').AnkiRoute} route
     * @returns {boolean} false when the route is stale (not the resolver's current one).
     */
    _applyAnkiRoute(route) {
        if (this._ankiRouteResolver.peek() !== route) { return false; }
        const previousServer = this._anki.server;
        const isDead = route.mode === 'none';
        const server = isDead && previousServer !== null && previousServer !== '' ? previousServer : route.ankiServer;
        // Whoever answers after that may have another collection open.
        const isNew = previousServer !== server || this._wasAnkiRouteDead;
        this._wasAnkiRouteDead = isDead;
        this._anki.server = server;
        this._ankiConf.setBaseUrl(route.coreBase !== null ? route.coreBase : this._ankiRouteResolver.primary);
        if (isNew) {
            this._videoExamplesBootstrapSignature = null;
            this._flibPhraseModelPreparer?.forget();
            // Nothing answers (none) or integration is off (disabled): a
            // bootstrap would only add a refused request to the console.
            if (isLiveAnkiRoute(route)) { void this._maybeBootstrapVideoExamplesField(); }
        }
        return true;
    }

    /**
     * AnkiConnect network-failure hook: re-resolve the route now and report
     * the server in use. `switchedMessage` is what the user sees when the
     * failed call (addNote, …) is not retried automatically; the "press +"
     * wording is only for addNote, the action behind the "+" button.
     * @param {string} failedServer
     * @param {string} [action] The AnkiConnect action that failed.
     * @returns {Promise<import('anki-connect').NetworkFailureResult>}
     */
    async _onAnkiNetworkFailure(failedServer, action) {
        const route = await this._refreshAnkiRoute(true);
        const server = this._anki.server ?? failedServer;
        if (server === failedServer) { return {server, switchedMessage: null}; }
        const fellBackToDirect = route.mode === 'direct' && route.ankiServer !== this._ankiRouteResolver.primary;
        return {
            server,
            switchedMessage: fellBackToDirect && action === 'addNote' ? translate('route.switchedDirect') : translate('route.switched'),
        };
    }

    /**
     * Idempotent bootstrap of the `data` field on the "Yomitan Card Type" note
     * type — required by the video-examples feature. Deduped per AnkiConnect
     * config so it's cheap on repeated options-applies.
     * @returns {Promise<void>}
     */
    async _maybeBootstrapVideoExamplesField() {
        const sig = `${this._anki.server ?? ''}|${this._anki.enabled ? '1' : '0'}|${this._anki.apiKey ?? ''}`;
        if (sig === this._videoExamplesBootstrapSignature) { return; }
        this._videoExamplesBootstrapSignature = sig;
        let result;
        try {
            result = await bootstrapVideoExamplesField(this._anki);
        } catch (e) {
            this._flibModelFieldsCache.clear();
            log.error(e instanceof Error ? e : new Error(`[video-examples] bootstrap threw: ${String(e)}`));
            // Allow retry on next options-apply — transient failure shouldn't
            // strand the feature until the user touches settings.
            this._videoExamplesBootstrapSignature = null;
            return;
        }
        // The run may have added fields: answers cached before it are stale.
        this._flibModelFieldsCache.clear();
        switch (result.status) {
            case 'field_added':
                log.log(`[video-examples] "Yomitan Card Type": added [${result.addedFields.join(', ')}], renamed to exact case [${result.renamedFields.join(', ')}] (Anki will require a full sync on next sync)`);
                if (result.skippedRenames.length > 0) {
                    log.warn(new Error(`[video-examples] AnkiConnect lacks modelFieldRename: not renamed to exact case [${result.skippedRenames.join(', ')}] — update the add-on, then reload the extension or restart the browser`));
                }
                break;
            case 'unsupported_anki_connect':
                log.warn(new Error(`[video-examples] AnkiConnect is missing required actions: ${result.missingActions.join(', ')} — update the add-on, then reload the extension or restart the browser`));
                break;
            case 'verify_failed':
                log.warn(new Error(`[video-examples] field bootstrap verify failed: ${result.error}`));
                break;
            case 'connect_failed':
                // Anki probably isn't running yet. Quiet log + allow retry.
                log.log(`[video-examples] bootstrap skipped (connect failed): ${result.error}`);
                this._videoExamplesBootstrapSignature = null;
                break;
            // 'ready', 'field_added' handled; 'disabled', 'model_missing' are silent.
        }
    }

    /**
     * @param {import('settings').ProfileOptions} options
     */
    _setupContextMenu(options) {
        try {
            if (!chrome.contextMenus) { return; }

            // Настройки применяются много раз, а пункт нужен один.
            chrome.contextMenus.remove('yomitan_lookup', () => this._checkLastError(chrome.runtime.lastError));
            if (options.general.enableContextMenuScanSelected) {
                chrome.contextMenus.create({
                    id: 'yomitan_lookup',
                    title: translate('menu.find'),
                    contexts: ['selection'],
                }, () => this._checkLastError(chrome.runtime.lastError));
            }
        } catch (e) {
            log.error(e);
        }
    }

    /** */
    _attachOmniboxListener() {
        try {
            if (!chrome.omnibox) { return; }
            chrome.omnibox.onInputEntered.addListener((text) => {
                const newURL = 'search.html?query=' + encodeURIComponent(text);
                void chrome.tabs.create({url: newURL});
            });
        } catch (e) {
            log.error(e);
        }
    }

    /**
     * @param {boolean} useSchema
     * @returns {import('settings').Options}
     * @throws {Error}
     */
    _getOptionsFull(useSchema) {
        const options = this._options;
        if (options === null) { throw new Error('Options is null'); }
        return useSchema ? /** @type {import('settings').Options} */ (this._optionsUtil.createValidatingProxy(options)) : options;
    }

    /**
     * @param {import('settings').OptionsContext} optionsContext
     * @param {boolean} useSchema
     * @returns {import('settings').ProfileOptions}
     */
    _getProfileOptions(optionsContext, useSchema) {
        return this._getProfile(optionsContext, useSchema).options;
    }

    /**
     * @param {import('settings').OptionsContext} optionsContext
     * @param {boolean} useSchema
     * @returns {import('settings').Profile}
     * @throws {Error}
     */
    _getProfile(optionsContext, useSchema) {
        const options = this._getOptionsFull(useSchema);
        const profiles = options.profiles;
        if (!optionsContext.current) {
            // Specific index
            const {index} = optionsContext;
            if (typeof index === 'number') {
                if (index < 0 || index >= profiles.length) {
                    throw this._createDataError(`Invalid profile index: ${index}`, optionsContext);
                }
                return profiles[index];
            }
            // From context
            const profile = this._getProfileFromContext(options, optionsContext);
            if (profile !== null) {
                return profile;
            }
        }
        // Default
        const {profileCurrent} = options;
        if (profileCurrent < 0 || profileCurrent >= profiles.length) {
            throw this._createDataError(`Invalid current profile index: ${profileCurrent}`, optionsContext);
        }
        return profiles[profileCurrent];
    }

    /**
     * @param {import('settings').Options} options
     * @param {import('settings').OptionsContext} optionsContext
     * @returns {?import('settings').Profile}
     */
    _getProfileFromContext(options, optionsContext) {
        const normalizedOptionsContext = normalizeContext(optionsContext);

        let index = 0;
        for (const profile of options.profiles) {
            const conditionGroups = profile.conditionGroups;

            let schema;
            if (index < this._profileConditionsSchemaCache.length) {
                schema = this._profileConditionsSchemaCache[index];
            } else {
                schema = createSchema(conditionGroups);
                this._profileConditionsSchemaCache.push(schema);
            }

            if (conditionGroups.length > 0 && schema.isValid(normalizedOptionsContext)) {
                return profile;
            }
            ++index;
        }

        return null;
    }

    /**
     * @param {string} message
     * @param {unknown} data
     * @returns {ExtensionError}
     */
    _createDataError(message, data) {
        const error = new ExtensionError(message);
        error.data = data;
        return error;
    }

    /**
     * @returns {void}
     */
    _clearProfileConditionsSchemaCache() {
        this._profileConditionsSchemaCache = [];
    }

    /**
     * @param {unknown} _ignore
     */
    _checkLastError(_ignore) {
        // NOP
    }

    /**
     * @param {string} command
     * @param {import('core').SerializableObject|undefined} params
     * @returns {boolean}
     */
    _runCommand(command, params) {
        const handler = this._commandHandlers.get(command);
        if (typeof handler !== 'function') { return false; }

        handler(params);
        return true;
    }

    /**
     * @param {string} text
     * @param {number} scanLength
     * @param {import('settings').OptionsContext} optionsContext
     * @returns {Promise<import('api').ParseTextLine[]>}
     */
    async _textParseScanning(text, scanLength, optionsContext) {
        /** @type {import('translator').FindTermsMode} */
        const mode = 'simple';
        const options = this._getProfileOptions(optionsContext, false);

        /** @type {import('api').FindTermsDetails} */
        const details = {matchType: 'exact', deinflect: true};
        const findTermsOptions = this._getTranslatorFindTermsOptions(mode, details, options);
        /** @type {import('api').ParseTextLine[]} */
        const results = [];
        let previousUngroupedSegment = null;
        let i = 0;
        const ii = text.length;
        while (i < ii) {
            const codePoint = /** @type {number} */ (text.codePointAt(i));
            const character = String.fromCodePoint(codePoint);
            const substring = text.substring(i, i + scanLength);
            const cacheKey = `${optionsContext.index}:${substring}`;
            let cached = this._textParseCache.get(cacheKey);
            if (typeof cached === 'undefined') {
                const {dictionaryEntries, originalTextLength} = await this._translator.findTerms(
                    mode,
                    substring,
                    findTermsOptions,
                );
                /** @type {import('api').ParseTextSegment[]} */
                const textSegments = [];
                if (dictionaryEntries.length > 0 &&
                originalTextLength > 0 &&
                (originalTextLength !== character.length || isCodePointJapanese(codePoint))
                ) {
                    const {headwords: [{term, reading}]} = dictionaryEntries[0];
                    const source = substring.substring(0, originalTextLength);
                    for (const {text: text2, reading: reading2} of distributeFuriganaInflected(term, reading, source)) {
                        textSegments.push({text: text2, reading: reading2});
                    }
                    if (textSegments.length > 0) {
                        const token = textSegments.map((s) => s.text).join('');
                        const trimmedHeadwords = [];
                        for (const dictionaryEntry of dictionaryEntries) {
                            const validHeadwords = [];
                            for (const headword of dictionaryEntry.headwords) {
                                const validSources = [];
                                for (const src of headword.sources) {
                                    if (src.originalText !== token) { continue; }
                                    if (!src.isPrimary) { continue; }
                                    if (src.matchType !== 'exact') { continue; }
                                    validSources.push(src);
                                }
                                if (validSources.length > 0) { validHeadwords.push({term: headword.term, reading: headword.reading, sources: validSources}); }
                            }
                            if (validHeadwords.length > 0) { trimmedHeadwords.push(validHeadwords); }
                        }
                        textSegments[0].headwords = trimmedHeadwords;
                    }
                }
                cached = {originalTextLength, textSegments};
                if (typeof optionsContext.index !== 'undefined') { this._textParseCache.set(cacheKey, cached); }
            }
            const {originalTextLength, textSegments} = cached;
            if (textSegments.length > 0) {
                previousUngroupedSegment = null;
                results.push(textSegments);
                i += originalTextLength;
            } else {
                if (previousUngroupedSegment === null) {
                    previousUngroupedSegment = {text: character, reading: ''};
                    results.push([previousUngroupedSegment]);
                } else {
                    previousUngroupedSegment.text += character;
                }
                i += character.length;
            }
        }
        return results;
    }

    /**
     * @param {string} text
     * @returns {Promise<import('backend').MecabParseResults>}
     */
    async _textParseMecab(text) {
        let parseTextResults;
        try {
            parseTextResults = await this._mecab.parseText(text);
        } catch (e) {
            return [];
        }

        /** @type {import('backend').MecabParseResults} */
        const results = [];
        for (const {name, lines} of parseTextResults) {
            /** @type {import('api').ParseTextLine[]} */
            const result = [];
            for (const line of lines) {
                for (const {term, reading, source, lemma, lemma_reading} of line) {
                    const termParts = [];
                    let isFirstPart = true;
                    for (const {text: text2, reading: reading2} of distributeFuriganaInflected(
                        term.length > 0 ? term : source,
                        jpConvertKatakanaToHiragana(reading),
                        source,
                    )) {
                        /** @type {import('api').ParseTextSegment} */
                        const termPart = {text: text2, reading: reading2};
                        if (isFirstPart) {
                            termPart.lemma = lemma;
                            termPart.lemmaReading = jpConvertKatakanaToHiragana(lemma_reading);
                            isFirstPart = false;
                        }
                        termParts.push(termPart);
                    }
                    result.push(termParts);
                }
            }
            results.push([name, result]);
        }
        return results;
    }

    /**
     * @param {import('settings-modifications').OptionsScope} target
     * @returns {import('settings').Options|import('settings').ProfileOptions}
     * @throws {Error}
     */
    _getModifySettingObject(target) {
        const scope = target.scope;
        switch (scope) {
            case 'profile':
            {
                const {optionsContext} = target;
                if (typeof optionsContext !== 'object' || optionsContext === null) { throw new Error('Invalid optionsContext'); }
                return /** @type {import('settings').ProfileOptions} */ (this._getProfileOptions(optionsContext, true));
            }
            case 'global':
                return /** @type {import('settings').Options} */ (this._getOptionsFull(true));
            default:
                throw new Error(`Invalid scope: ${scope}`);
        }
    }

    /**
     * @param {import('settings-modifications').OptionsScope&import('settings-modifications').Read} target
     * @returns {unknown}
     * @throws {Error}
     */
    _getSetting(target) {
        const options = this._getModifySettingObject(target);
        const accessor = new ObjectPropertyAccessor(options);
        const {path} = target;
        if (typeof path !== 'string') { throw new Error('Invalid path'); }
        return accessor.get(ObjectPropertyAccessor.getPathArray(path));
    }

    /**
     * @param {import('settings-modifications').ScopedModification} target
     * @returns {import('settings-modifications').ModificationResult}
     * @throws {Error}
     */
    _modifySetting(target) {
        const options = this._getModifySettingObject(target);
        const accessor = new ObjectPropertyAccessor(options);
        const action = target.action;
        switch (action) {
            case 'set':
            {
                const {path, value} = target;
                if (typeof path !== 'string') { throw new Error('Invalid path'); }
                const pathArray = ObjectPropertyAccessor.getPathArray(path);
                accessor.set(pathArray, value);
                return accessor.get(pathArray);
            }
            case 'delete':
            {
                const {path} = target;
                if (typeof path !== 'string') { throw new Error('Invalid path'); }
                accessor.delete(ObjectPropertyAccessor.getPathArray(path));
                return true;
            }
            case 'swap':
            {
                const {path1, path2} = target;
                if (typeof path1 !== 'string') { throw new Error('Invalid path1'); }
                if (typeof path2 !== 'string') { throw new Error('Invalid path2'); }
                accessor.swap(ObjectPropertyAccessor.getPathArray(path1), ObjectPropertyAccessor.getPathArray(path2));
                return true;
            }
            case 'splice':
            {
                const {path, start, deleteCount, items} = target;
                if (typeof path !== 'string') { throw new Error('Invalid path'); }
                if (typeof start !== 'number' || Math.floor(start) !== start) { throw new Error('Invalid start'); }
                if (typeof deleteCount !== 'number' || Math.floor(deleteCount) !== deleteCount) { throw new Error('Invalid deleteCount'); }
                if (!Array.isArray(items)) { throw new Error('Invalid items'); }
                const array = accessor.get(ObjectPropertyAccessor.getPathArray(path));
                if (!Array.isArray(array)) { throw new Error('Invalid target type'); }
                return array.splice(start, deleteCount, ...items);
            }
            case 'push':
            {
                const {path, items} = target;
                if (typeof path !== 'string') { throw new Error('Invalid path'); }
                if (!Array.isArray(items)) { throw new Error('Invalid items'); }
                const array = accessor.get(ObjectPropertyAccessor.getPathArray(path));
                if (!Array.isArray(array)) { throw new Error('Invalid target type'); }
                const start = array.length;
                array.push(...items);
                return start;
            }
            default:
                throw new Error(`Unknown action: ${action}`);
        }
    }

    /**
     * Returns the action's default title.
     * @throws {Error}
     * @returns {string}
     */
    _getBrowserIconTitle() {
        const manifest = /** @type {chrome.runtime.ManifestV3} */ (chrome.runtime.getManifest());
        const action = manifest.action;
        if (typeof action === 'undefined') { throw new Error('Failed to find action'); }
        const defaultTitle = action.default_title;
        if (typeof defaultTitle === 'undefined') { throw new Error('Failed to find default_title'); }

        return defaultTitle;
    }

    /**
     * @returns {void}
     */
    _updateBadge() {
        let title = this._defaultBrowserActionTitle;
        if (title === null || !isObjectNotArray(chrome.action)) {
            // Not ready or invalid
            return;
        }

        let text = '';
        let color = null;
        let status = null;

        if (this._logErrorLevel !== null) {
            switch (this._logErrorLevel) {
                case 'error':
                    text = '!!';
                    color = '#f04e4e';
                    status = 'Error';
                    break;
                default: // 'warn'
                    text = '!';
                    color = '#f0ad4e';
                    status = 'Warning';
                    break;
            }
        } else if (!this._isPrepared) {
            if (this._prepareError) {
                text = '!!';
                color = '#f04e4e';
                status = 'Error';
            } else if (this._badgePrepareDelayTimer === null) {
                text = '...';
                color = '#f0ad4e';
                status = 'Loading';
            }
        } else {
            const options = this._getProfileOptions({current: true}, false);
            if (!options.general.enable) {
                text = 'off';
                color = '#555555';
                status = 'Disabled';
            } else if (!this._hasRequiredPermissionsForSettings(options)) {
                text = '!';
                color = '#f0ad4e';
                status = 'Some settings require additional permissions';
            } else if (!this._isAnyDictionaryEnabled(options)) {
                text = '!';
                color = '#f0ad4e';
                status = 'No dictionaries installed';
            }
        }

        if (color !== null && typeof chrome.action.setBadgeBackgroundColor === 'function') {
            void chrome.action.setBadgeBackgroundColor({color});
        }
        if (text !== null && typeof chrome.action.setBadgeText === 'function') {
            void chrome.action.setBadgeText({text});
        }
        if (typeof chrome.action.setTitle === 'function') {
            if (status !== null) {
                title = `${title} - ${status}`;
            }
            void chrome.action.setTitle({title});
        }
    }

    /**
     * @param {import('settings').ProfileOptions} options
     * @returns {boolean}
     */
    _isAnyDictionaryEnabled(options) {
        for (const {enabled, name} of options.dictionaries) {
            if (!options.flibTranslation.trapsEnabled && isTrapsDictionary(name)) { continue; }
            if (enabled) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param {number} tabId
     * @returns {Promise<?string>}
     */
    async _getTabUrl(tabId) {
        try {
            const response = await this._sendMessageTabPromise(
                tabId,
                {action: 'applicationGetUrl'},
                {frameId: 0},
            );
            const url = typeof response === 'object' && response !== null ? /** @type {import('core').SerializableObject} */ (response).url : void 0;
            if (typeof url === 'string') {
                return url;
            }
        } catch (e) {
            // NOP
        }
        return null;
    }

    /**
     * @returns {Promise<chrome.tabs.Tab[]>}
     */
    _getAllTabs() {
        return new Promise((resolve, reject) => {
            chrome.tabs.query({}, (tabs) => {
                const e = chrome.runtime.lastError;
                if (e) {
                    reject(new Error(e.message));
                } else {
                    resolve(tabs);
                }
            });
        });
    }

    /**
     * This function works around the need to have the "tabs" permission to access tab.url.
     * @param {number} timeout
     * @param {boolean} multiple
     * @param {import('backend').FindTabsPredicate} predicate
     * @param {boolean} predicateIsAsync
     * @returns {Promise<import('backend').TabInfo[]|(?import('backend').TabInfo)>}
     */
    async _findTabs(timeout, multiple, predicate, predicateIsAsync) {
        const tabs = await this._getAllTabs();

        let done = false;
        /**
         * @param {chrome.tabs.Tab} tab
         * @param {(tabInfo: import('backend').TabInfo) => boolean} add
         */
        const checkTab = async (tab, add) => {
            const {id} = tab;
            const url = typeof id === 'number' ? await this._getTabUrl(id) : null;

            if (done) { return; }

            let okay = false;
            const item = {tab, url};
            try {
                const okayOrPromise = predicate(item);
                okay = predicateIsAsync ? await okayOrPromise : /** @type {boolean} */ (okayOrPromise);
            } catch (e) {
                // NOP
            }

            if (okay && !done && add(item)) {
                done = true;
            }
        };

        if (multiple) {
            /** @type {import('backend').TabInfo[]} */
            const results = [];
            /**
             * @param {import('backend').TabInfo} value
             * @returns {boolean}
             */
            const add = (value) => {
                results.push(value);
                return false;
            };
            const checkTabPromises = tabs.map((tab) => checkTab(tab, add));
            await Promise.race([
                Promise.all(checkTabPromises),
                promiseTimeout(timeout),
            ]);
            return results;
        } else {
            const {promise, resolve} = /** @type {import('core').DeferredPromiseDetails<void>} */ (deferPromise());
            /** @type {?import('backend').TabInfo} */
            let result = null;
            /**
             * @param {import('backend').TabInfo} value
             * @returns {boolean}
             */
            const add = (value) => {
                result = value;
                resolve();
                return true;
            };
            const checkTabPromises = tabs.map((tab) => checkTab(tab, add));
            await Promise.race([
                promise,
                Promise.all(checkTabPromises),
                promiseTimeout(timeout),
            ]);
            resolve();
            return result;
        }
    }

    /**
     * @param {chrome.tabs.Tab} tab
     */
    async _focusTab(tab) {
        await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
            const {id} = tab;
            if (typeof id !== 'number') {
                reject(new Error('Cannot focus a tab without an id'));
                return;
            }
            chrome.tabs.update(id, {active: true}, () => {
                const e = chrome.runtime.lastError;
                if (e) {
                    reject(new Error(e.message));
                } else {
                    resolve();
                }
            });
        }));

        if (!(typeof chrome.windows === 'object' && chrome.windows !== null)) {
            // Windows not supported (e.g. on Firefox mobile)
            return;
        }

        try {
            const tabWindow = await this._getWindow(tab.windowId);
            if (!tabWindow.focused) {
                await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
                    chrome.windows.update(tab.windowId, {focused: true}, () => {
                        const e = chrome.runtime.lastError;
                        if (e) {
                            reject(new Error(e.message));
                        } else {
                            resolve();
                        }
                    });
                }));
            }
        } catch (e) {
            // Edge throws exception for no reason here.
        }
    }

    /**
     * @param {number} windowId
     * @returns {Promise<chrome.windows.Window>}
     */
    _getWindow(windowId) {
        return new Promise((resolve, reject) => {
            chrome.windows.get(windowId, {}, (value) => {
                const e = chrome.runtime.lastError;
                if (e) {
                    reject(new Error(e.message));
                } else {
                    resolve(value);
                }
            });
        });
    }

    /**
     * @param {number} tabId
     * @param {number} frameId
     * @param {?number} [timeout=null]
     * @returns {Promise<void>}
     */
    _waitUntilTabFrameIsReady(tabId, frameId, timeout = null) {
        return new Promise((resolve, reject) => {
            /** @type {?import('core').Timeout} */
            let timer = null;

            const readyHandler = () => {
                cleanup();
                resolve();
            };
            const cleanup = () => {
                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null;
                }
                this._removeApplicationReadyHandler(tabId, frameId, readyHandler);
            };

            this._addApplicationReadyHandler(tabId, frameId, readyHandler);

            this._sendMessageTabPromise(tabId, {action: 'applicationIsReady'}, {frameId})
                .then(
                    (value) => {
                        if (!value) { return; }
                        cleanup();
                        resolve();
                    },
                    () => {}, // NOP
                );

            if (timeout !== null) {
                timer = setTimeout(() => {
                    timer = null;
                    cleanup();
                    reject(new Error('Timeout'));
                }, timeout);
            }
        });
    }

    /**
     * @template {import('application').ApiNames} TName
     * @param {import('application').ApiMessage<TName>} message
     */
    _sendMessageIgnoreResponse(message) {
        this._webExtension.sendMessageIgnoreResponse(message);
    }

    /**
     * @param {number} tabId
     * @param {import('application').ApiMessageAny} message
     * @param {chrome.tabs.MessageSendOptions} options
     */
    _sendMessageTabIgnoreResponse(tabId, message, options) {
        const callback = () => this._checkLastError(chrome.runtime.lastError);
        chrome.tabs.sendMessage(tabId, message, options, callback);
    }

    /**
     * @param {import('application').ApiMessageAny} message
     */
    _sendMessageAllTabsIgnoreResponse(message) {
        const callback = () => this._checkLastError(chrome.runtime.lastError);
        chrome.tabs.query({}, (tabs) => {
            for (const tab of tabs) {
                const {id} = tab;
                if (typeof id !== 'number') { continue; }
                chrome.tabs.sendMessage(id, message, callback);
            }
        });
    }

    /**
     * @template {import('application').ApiNames} TName
     * @param {number} tabId
     * @param {import('application').ApiMessage<TName>} message
     * @param {chrome.tabs.MessageSendOptions} options
     * @returns {Promise<import('application').ApiReturn<TName>>}
     */
    _sendMessageTabPromise(tabId, message, options) {
        return new Promise((resolve, reject) => {
            /**
             * @param {unknown} response
             */
            const callback = (response) => {
                try {
                    resolve(/** @type {import('application').ApiReturn<TName>} */ (this._getMessageResponseResult(response)));
                } catch (error) {
                    reject(error);
                }
            };

            chrome.tabs.sendMessage(tabId, message, options, callback);
        });
    }

    /**
     * @param {unknown} response
     * @returns {unknown}
     * @throws {Error}
     */
    _getMessageResponseResult(response) {
        const error = chrome.runtime.lastError;
        if (error) {
            throw new Error(error.message);
        }
        if (typeof response !== 'object' || response === null) {
            throw new Error('Tab did not respond');
        }
        const responseError = /** @type {import('core').Response<unknown>} */ (response).error;
        if (typeof responseError === 'object' && responseError !== null) {
            throw ExtensionError.deserialize(responseError);
        }
        return /** @type {import('core').Response<unknown>} */ (response).result;
    }

    /**
     * @param {number} tabId
     * @param {(url: ?string) => boolean} urlPredicate
     * @returns {Promise<?chrome.tabs.Tab>}
     */
    async _checkTabUrl(tabId, urlPredicate) {
        let tab;
        try {
            tab = await this._getTabById(tabId);
        } catch (e) {
            return null;
        }

        const url = await this._getTabUrl(tabId);
        const isValidTab = urlPredicate(url);
        return isValidTab ? tab : null;
    }

    /**
     * @param {number} tabId
     * @param {number} frameId
     * @param {'jpeg'|'png'} format
     * @param {number} quality
     * @returns {Promise<string>}
     */
    async _getScreenshot(tabId, frameId, format, quality) {
        const tab = await this._getTabById(tabId);
        const {windowId} = tab;

        let token = null;
        try {
            if (typeof tabId === 'number' && typeof frameId === 'number') {
                const action = 'frontendSetAllVisibleOverride';
                const params = {value: false, priority: 0, awaitFrame: true};
                token = await this._sendMessageTabPromise(tabId, {action, params}, {frameId});
            }

            return await new Promise((resolve, reject) => {
                chrome.tabs.captureVisibleTab(windowId, {format, quality}, (result) => {
                    const e = chrome.runtime.lastError;
                    if (e) {
                        reject(new Error(e.message));
                    } else {
                        resolve(result);
                    }
                });
            });
        } finally {
            if (token !== null) {
                const action = 'frontendClearAllVisibleOverride';
                const params = {token};
                try {
                    await this._sendMessageTabPromise(tabId, {action, params}, {frameId});
                } catch (e) {
                    // NOP
                }
            }
        }
    }

    /**
     * @param {AnkiConnect} ankiConnect
     * @param {number} timestamp
     * @param {import('api').InjectAnkiNoteMediaDefinitionDetails} definitionDetails
     * @param {?import('api').InjectAnkiNoteMediaAudioDetails} audioDetails
     * @param {?import('api').InjectAnkiNoteMediaScreenshotDetails} screenshotDetails
     * @param {?import('api').InjectAnkiNoteMediaClipboardDetails} clipboardDetails
     * @param {import('api').InjectAnkiNoteMediaDictionaryMediaDetails[]} dictionaryMediaDetails
     * @returns {Promise<import('api').ApiReturn<'injectAnkiNoteMedia'>>}
     */
    async _injectAnkNoteMedia(ankiConnect, timestamp, definitionDetails, audioDetails, screenshotDetails, clipboardDetails, dictionaryMediaDetails) {
        let screenshotFileName = null;
        let clipboardImageFileName = null;
        let clipboardText = null;
        let audioFileName = null;
        const errors = [];

        try {
            if (screenshotDetails !== null) {
                screenshotFileName = await this._injectAnkiNoteScreenshot(ankiConnect, timestamp, screenshotDetails);
            }
        } catch (e) {
            errors.push(ExtensionError.serialize(e));
        }

        try {
            if (clipboardDetails !== null && clipboardDetails.image) {
                clipboardImageFileName = await this._injectAnkiNoteClipboardImage(ankiConnect, timestamp);
            }
        } catch (e) {
            errors.push(ExtensionError.serialize(e));
        }

        try {
            if (clipboardDetails !== null && clipboardDetails.text) {
                clipboardText = await this._clipboardReader.getText(false);
            }
        } catch (e) {
            errors.push(ExtensionError.serialize(e));
        }

        try {
            if (audioDetails !== null) {
                audioFileName = await this._injectAnkiNoteAudio(ankiConnect, timestamp, definitionDetails, audioDetails);
            }
        } catch (e) {
            errors.push(ExtensionError.serialize(e));
        }

        /** @type {import('api').InjectAnkiNoteDictionaryMediaResult[]} */
        let dictionaryMedia;
        try {
            let errors2;
            ({results: dictionaryMedia, errors: errors2} = await this._injectAnkiNoteDictionaryMedia(ankiConnect, timestamp, dictionaryMediaDetails));
            for (const error of errors2) {
                errors.push(ExtensionError.serialize(error));
            }
        } catch (e) {
            dictionaryMedia = [];
            errors.push(ExtensionError.serialize(e));
        }

        return {
            screenshotFileName,
            clipboardImageFileName,
            clipboardText,
            audioFileName,
            dictionaryMedia,
            errors: errors,
        };
    }

    /**
     * @param {AnkiConnect} ankiConnect
     * @param {number} timestamp
     * @param {import('api').InjectAnkiNoteMediaDefinitionDetails} definitionDetails
     * @param {import('api').InjectAnkiNoteMediaAudioDetails} details
     * @returns {Promise<?string>}
     */
    async _injectAnkiNoteAudio(ankiConnect, timestamp, definitionDetails, details) {
        if (definitionDetails.type !== 'term') { return null; }
        const {term, reading} = definitionDetails;
        if (term.length === 0 && reading.length === 0) { return null; }

        const {sources, preferredAudioIndex, idleTimeout, languageSummary, enableDefaultAudioSources} = details;
        let data;
        let contentType;
        try {
            ({data, contentType} = await this._audioDownloader.downloadTermAudio(
                sources,
                preferredAudioIndex,
                term,
                reading,
                idleTimeout,
                languageSummary,
                enableDefaultAudioSources,
            ));
        } catch (e) {
            const error = this._getAudioDownloadError(e);
            if (error !== null) { throw error; }
            // No audio
            log.logGenericError(e, 'log');
            return null;
        }

        let extension = contentType !== null ? getFileExtensionFromAudioMediaType(contentType) : null;
        if (extension === null) { extension = '.mp3'; }
        let fileName = generateAnkiNoteMediaFileName('yomitan_audio', extension, timestamp);
        fileName = fileName.replace(/\]/g, '');
        return await ankiConnect.storeMediaFile(fileName, data);
    }

    /**
     * @param {AnkiConnect} ankiConnect
     * @param {number} timestamp
     * @param {import('api').InjectAnkiNoteMediaScreenshotDetails} details
     * @returns {Promise<?string>}
     */
    async _injectAnkiNoteScreenshot(ankiConnect, timestamp, details) {
        const {tabId, frameId, format, quality} = details;
        const dataUrl = await this._getScreenshot(tabId, frameId, format, quality);

        const {mediaType, data} = this._getDataUrlInfo(dataUrl);
        const extension = getFileExtensionFromImageMediaType(mediaType);
        if (extension === null) {
            throw new Error('Unknown media type for screenshot image');
        }

        const fileName = generateAnkiNoteMediaFileName('yomitan_browser_screenshot', extension, timestamp);
        return await ankiConnect.storeMediaFile(fileName, data);
    }

    /**
     * @param {AnkiConnect} ankiConnect
     * @param {number} timestamp
     * @returns {Promise<?string>}
     */
    async _injectAnkiNoteClipboardImage(ankiConnect, timestamp) {
        const dataUrl = await this._clipboardReader.getImage();
        if (dataUrl === null) {
            return null;
        }

        const {mediaType, data} = this._getDataUrlInfo(dataUrl);
        const extension = getFileExtensionFromImageMediaType(mediaType);
        if (extension === null) {
            throw new Error('Unknown media type for clipboard image');
        }

        const fileName = dataUrl === this._ankiClipboardImageDataUrlCache && this._ankiClipboardImageFilenameCache ?
            this._ankiClipboardImageFilenameCache :
            generateAnkiNoteMediaFileName('yomitan_clipboard_image', extension, timestamp);

        const storedFileName = await ankiConnect.storeMediaFile(fileName, data);

        if (storedFileName !== null) {
            this._ankiClipboardImageDataUrlCache = dataUrl;
            this._ankiClipboardImageFilenameCache = storedFileName;
        }

        return storedFileName;
    }

    /**
     * @param {AnkiConnect} ankiConnect
     * @param {number} timestamp
     * @param {import('api').InjectAnkiNoteMediaDictionaryMediaDetails[]} dictionaryMediaDetails
     * @returns {Promise<{results: import('api').InjectAnkiNoteDictionaryMediaResult[], errors: unknown[]}>}
     */
    async _injectAnkiNoteDictionaryMedia(ankiConnect, timestamp, dictionaryMediaDetails) {
        const targets = [];
        const detailsList = [];
        /** @type {Map<string, {dictionary: string, path: string, media: ?import('dictionary-database').MediaDataStringContent}>} */
        const detailsMap = new Map();
        for (const {dictionary, path} of dictionaryMediaDetails) {
            const target = {dictionary, path};
            const details = {dictionary, path, media: null};
            const key = JSON.stringify(target);
            targets.push(target);
            detailsList.push(details);
            detailsMap.set(key, details);
        }
        const mediaList = await this._getNormalizedDictionaryDatabaseMedia(targets);

        for (const media of mediaList) {
            const {dictionary, path} = media;
            const key = JSON.stringify({dictionary, path});
            const details = detailsMap.get(key);
            if (typeof details === 'undefined' || details.media !== null) { continue; }
            details.media = media;
        }

        const errors = [];
        /** @type {import('api').InjectAnkiNoteDictionaryMediaResult[]} */
        const results = [];
        for (let i = 0, ii = detailsList.length; i < ii; ++i) {
            const {dictionary, path, media} = detailsList[i];
            let fileName = null;
            if (media !== null) {
                const {content, mediaType} = media;
                const extension = getFileExtensionFromImageMediaType(mediaType);
                fileName = generateAnkiNoteMediaFileName(
                    `yomitan_dictionary_media_${i + 1}`,
                    extension !== null ? extension : '',
                    timestamp,
                );
                try {
                    fileName = await ankiConnect.storeMediaFile(fileName, content);
                } catch (e) {
                    errors.push(e);
                    fileName = null;
                }
            }
            results.push({dictionary, path, fileName});
        }

        return {results, errors};
    }

    /**
     * @param {unknown} error
     * @returns {?ExtensionError}
     */
    _getAudioDownloadError(error) {
        if (error instanceof ExtensionError && typeof error.data === 'object' && error.data !== null) {
            const {errors} = /** @type {import('core').SerializableObject} */ (error.data);
            if (Array.isArray(errors)) {
                for (const errorDetail of errors) {
                    if (!(errorDetail instanceof Error)) { continue; }
                    if (errorDetail.name === 'AbortError') {
                        return this._createAudioDownloadError('Audio download was cancelled due to an idle timeout', 'audio-download-idle-timeout', errors);
                    }
                    if (!(errorDetail instanceof ExtensionError)) { continue; }
                    const {data} = errorDetail;
                    if (!(typeof data === 'object' && data !== null)) { continue; }
                    const {details} = /** @type {import('core').SerializableObject} */ (data);
                    if (!(typeof details === 'object' && details !== null)) { continue; }
                    const error3 = /** @type {import('core').SerializableObject} */ (details).error;
                    if (typeof error3 !== 'string') { continue; }
                    switch (error3) {
                        case 'net::ERR_FAILED':
                            // This is potentially an error due to the extension not having enough URL privileges.
                            // The message logged to the console looks like this:
                            //  Access to fetch at '<URL>' from origin 'chrome-extension://<ID>' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource. If an opaque response serves your needs, set the request's mode to 'no-cors' to fetch the resource with CORS disabled.
                            return this._createAudioDownloadError('Audio download failed due to possible extension permissions error', 'audio-download-failed-permissions-error', errors);
                        case 'net::ERR_CERT_DATE_INVALID': // Chrome
                        case 'Peer’s Certificate has expired.': // Firefox
                            // This error occurs when a server certificate expires.
                            return this._createAudioDownloadError('Audio download failed due to an expired server certificate', 'audio-download-failed-expired-server-certificate', errors);
                    }
                }
            }
        }
        return null;
    }

    /**
     * @param {string} message
     * @param {?string} issueId
     * @param {?(Error[])} errors
     * @returns {ExtensionError}
     */
    _createAudioDownloadError(message, issueId, errors) {
        const error = new ExtensionError(message);
        const hasErrors = Array.isArray(errors);
        const hasIssueId = (typeof issueId === 'string');
        if (hasErrors || hasIssueId) {
            /** @type {{errors?: import('core').SerializedError[], referenceUrl?: string}} */
            const data = {};
            error.data = {};
            if (hasErrors) {
                // Errors need to be serialized since they are passed to other frames
                data.errors = errors.map((e) => ExtensionError.serialize(e));
            }
            if (hasIssueId) {
                data.referenceUrl = `/issues.html#${issueId}`;
            }
        }
        return error;
    }

    /**
     * @param {string} dataUrl
     * @returns {{mediaType: string, data: string}}
     * @throws {Error}
     */
    _getDataUrlInfo(dataUrl) {
        const match = /^data:([^,]*?)(;base64)?,/.exec(dataUrl);
        if (match === null) {
            throw new Error('Invalid data URL');
        }

        let mediaType = match[1];
        if (mediaType.length === 0) { mediaType = 'text/plain'; }

        let data = dataUrl.substring(match[0].length);
        if (typeof match[2] === 'undefined') { data = btoa(data); }

        return {mediaType, data};
    }

    /**
     * @param {import('backend').DatabaseUpdateType} type
     * @param {import('backend').DatabaseUpdateCause} cause
     */
    _triggerDatabaseUpdated(type, cause) {
        void this._translator.clearDatabaseCaches();
        this._sendMessageAllTabsIgnoreResponse({action: 'applicationDatabaseUpdated', params: {type, cause}});
    }

    /**
     * @param {string} source
     */
    async _saveOptions(source) {
        ++this._settingsGeneration;
        this._clearProfileConditionsSchemaCache();
        const options = this._getOptionsFull(false);
        // C1: ключ и адрес шлюза живут в flib-secrets; в chrome.storage.local
        // (доступной контент-скриптам) их не пишет никто, даже страница,
        // державшая настройки ещё до миграции.
        // ⚠️ Только после подтверждённой миграции: иначе при сломанной
        // IndexedDB сохранение любой настройки стёрло бы единственный ключ.
        if (this._flibSecretsMigrated) { blankFlibServiceInOptions(options); }
        await this._optionsUtil.save(options);
        this._applyOptions(source);
    }

    /**
     * Creates an options object for use with `Translator.findTerms`.
     * @param {import('translator').FindTermsMode} mode The display mode for the dictionary entries.
     * @param {import('api').FindTermsDetails} details Custom info for finding terms.
     * @param {import('settings').ProfileOptions} options The options.
     * @returns {import('translation').FindTermsOptions} An options object.
     */
    _getTranslatorFindTermsOptions(mode, details, options) {
        let {matchType, deinflect, primaryReading} = details;
        if (typeof matchType !== 'string') { matchType = /** @type {import('translation').FindTermsMatchType} */ ('exact'); }
        if (typeof deinflect !== 'boolean') { deinflect = true; }
        if (typeof primaryReading !== 'string') { primaryReading = ''; }
        const enabledDictionaryMap = this._getTranslatorEnabledDictionaryMap(options);
        // Only grouped results have a translation column. Never surface a
        // standalone Russian usage warning when its English host is disabled.
        if (mode !== 'group' || !enabledDictionaryMap.has(TRAPS_PAIR.hostDictionary)) {
            enabledDictionaryMap.delete(TRAPS_PAIR.translationDictionary);
        }
        const {
            general: {mainDictionary, sortFrequencyDictionary, sortFrequencyDictionaryOrder, language},
            scanning: {alphanumeric},
            translation: {
                textReplacements: textReplacementsOptions,
                searchResolution,
            },
        } = options;
        const textReplacements = this._getTranslatorTextReplacements(textReplacementsOptions);
        let excludeDictionaryDefinitions = null;
        if (mode === 'merge' && !isTrapsDictionary(mainDictionary) && !enabledDictionaryMap.has(mainDictionary)) {
            enabledDictionaryMap.set(mainDictionary, {
                index: enabledDictionaryMap.size,
                alias: mainDictionary,
                allowSecondarySearches: false,
                partsOfSpeechFilter: true,
                useDeinflections: true,
            });
            excludeDictionaryDefinitions = new Set();
            excludeDictionaryDefinitions.add(mainDictionary);
        }
        return {
            matchType,
            deinflect,
            primaryReading,
            mainDictionary,
            sortFrequencyDictionary,
            sortFrequencyDictionaryOrder,
            removeNonJapaneseCharacters: !alphanumeric,
            searchResolution,
            textReplacements,
            enabledDictionaryMap,
            excludeDictionaryDefinitions,
            language,
        };
    }

    /**
     * Creates an options object for use with `Translator.findKanji`.
     * @param {import('settings').ProfileOptions} options The options.
     * @returns {import('translation').FindKanjiOptions} An options object.
     */
    _getTranslatorFindKanjiOptions(options) {
        const enabledDictionaryMap = this._getTranslatorEnabledDictionaryMap(options);
        return {
            enabledDictionaryMap,
            removeNonJapaneseCharacters: !options.scanning.alphanumeric,
        };
    }

    /**
     * @param {import('settings').ProfileOptions} options
     * @returns {Map<string, import('translation').FindTermDictionary>}
     */
    _getTranslatorEnabledDictionaryMap(options) {
        const enabledDictionaryMap = new Map();
        for (const dictionary of options.dictionaries) {
            if (!dictionary.enabled) { continue; }
            const {name, alias, allowSecondarySearches, partsOfSpeechFilter, useDeinflections} = dictionary;
            if (!options.flibTranslation.trapsEnabled && isTrapsDictionary(name)) { continue; }
            enabledDictionaryMap.set(name, {
                index: enabledDictionaryMap.size,
                alias,
                allowSecondarySearches,
                partsOfSpeechFilter,
                useDeinflections,
            });
        }
        return enabledDictionaryMap;
    }

    /**
     * @param {import('settings').TranslationTextReplacementOptions} textReplacementsOptions
     * @returns {(?(import('translation').FindTermsTextReplacement[]))[]}
     */
    _getTranslatorTextReplacements(textReplacementsOptions) {
        /** @type {(?(import('translation').FindTermsTextReplacement[]))[]} */
        const textReplacements = [];
        for (const group of textReplacementsOptions.groups) {
            /** @type {import('translation').FindTermsTextReplacement[]} */
            const textReplacementsEntries = [];
            for (const {pattern, ignoreCase, replacement} of group) {
                let patternRegExp;
                try {
                    patternRegExp = ignoreCase ?
                        new RegExp(pattern.replace(/['’]/g, "['’]"), 'gi') :
                        new RegExp(pattern, 'g');
                } catch (e) {
                    // Invalid pattern
                    continue;
                }
                textReplacementsEntries.push({pattern: patternRegExp, replacement});
            }
            if (textReplacementsEntries.length > 0) {
                textReplacements.push(textReplacementsEntries);
            }
        }
        if (textReplacements.length === 0 || textReplacementsOptions.searchOriginal) {
            textReplacements.unshift(null);
        }
        return textReplacements;
    }

    /**
     * Whether to open the welcome page (which installs or repairs the Flib dictionary pair) even
     * when `showGuide` is off. Decided by shouldForceWelcome: never once installed (marker true);
     * otherwise (never installed or 'in-progress') not before flibDictionariesRetryAfter, which
     * every recorded failure sets 24 h ahead. At most once per browser session
     * (_openWelcomeGuidePageOnce). An installed base can separately need the optional pair.
     * @param {boolean} trapsEnabled
     * @returns {Promise<boolean>}
     */
    async _isProvisioningPending(trapsEnabled) {
        try {
            const store = await chrome.storage.local.get([FLIB_PROVISIONED_MARKER_KEY, FLIB_RETRY_AFTER_KEY, TRAPS_MARKER_KEY, TRAPS_RETRY_KEY]);
            const marker = /** @type {unknown} */ (store[FLIB_PROVISIONED_MARKER_KEY]);
            if (marker !== true) { return shouldForceWelcome(marker, store[FLIB_RETRY_AFTER_KEY], Date.now()); }
            return trapsEnabled && shouldForceWelcome(store[TRAPS_MARKER_KEY], store[TRAPS_RETRY_KEY], Date.now());
        } catch (e) {
            return false;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async _openWelcomeGuidePageOnce() {
        const result = await chrome.storage.session.get(['openedWelcomePage']);
        if (!result.openedWelcomePage) {
            await Promise.all([
                this._openWelcomeGuidePage(),
                chrome.storage.session.set({openedWelcomePage: true}),
            ]);
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async _openWelcomeGuidePage() {
        await this._createTab(chrome.runtime.getURL('/welcome.html'));
    }

    /**
     * @returns {Promise<void>}
     */
    async _openInfoPage() {
        await this._createTab(chrome.runtime.getURL('/info.html'));
    }

    /**
     * @param {import('backend').Mode} mode
     */
    async _openSettingsPage(mode) {
        const manifest = chrome.runtime.getManifest();
        const optionsUI = manifest.options_ui;
        if (typeof optionsUI === 'undefined') { throw new Error('Failed to find options_ui'); }
        const {page} = optionsUI;
        if (typeof page === 'undefined') { throw new Error('Failed to find options_ui.page'); }
        const url = chrome.runtime.getURL(page);
        switch (mode) {
            case 'existingOrNewTab':
                await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
                    chrome.runtime.openOptionsPage(() => {
                        const e = chrome.runtime.lastError;
                        if (e) {
                            reject(new Error(e.message));
                        } else {
                            resolve();
                        }
                    });
                }));
                break;
            case 'newTab':
                await this._createTab(url);
                break;
        }
    }

    /**
     * @param {string} url
     * @returns {Promise<chrome.tabs.Tab>}
     */
    _createTab(url) {
        return new Promise((resolve, reject) => {
            chrome.tabs.create({url}, (tab) => {
                const e = chrome.runtime.lastError;
                if (e) {
                    reject(new Error(e.message));
                } else {
                    resolve(tab);
                }
            });
        });
    }

    /**
     * @param {number} tabId
     * @returns {Promise<chrome.tabs.Tab>}
     */
    _getTabById(tabId) {
        return new Promise((resolve, reject) => {
            chrome.tabs.get(
                tabId,
                (result) => {
                    const e = chrome.runtime.lastError;
                    if (e) {
                        reject(new Error(e.message));
                    } else {
                        resolve(result);
                    }
                },
            );
        });
    }

    /**
     * @returns {Promise<void>}
     */
    async _checkPermissions() {
        this._permissions = await getAllPermissions();
        this._updateBadge();
    }

    /**
     * @returns {boolean}
     */
    _canObservePermissionsChanges() {
        return isObjectNotArray(chrome.permissions) && isObjectNotArray(chrome.permissions.onAdded) && isObjectNotArray(chrome.permissions.onRemoved);
    }

    /**
     * @param {import('settings').ProfileOptions} options
     * @returns {boolean}
     */
    _hasRequiredPermissionsForSettings(options) {
        if (!this._canObservePermissionsChanges()) { return true; }
        return this._permissions === null || hasRequiredPermissionsForOptions(this._permissions, options);
    }

    /**
     * Only request this permission for Firefox versions >= 77.
     * https://bugzilla.mozilla.org/show_bug.cgi?id=1630413
     * @returns {Promise<void>}
     */
    async _requestPersistentStorage() {
        try {
            if (await navigator.storage.persisted()) { return; }

            const {vendor, version} = await browser.runtime.getBrowserInfo();
            if (vendor !== 'Mozilla') { return; }

            const match = /^\d+/.exec(version);
            if (match === null) { return; }

            const versionNumber = Number.parseInt(match[0], 10);
            if (!(Number.isFinite(versionNumber) && versionNumber >= 77)) { return; }

            await navigator.storage.persist();
        } catch (e) {
            // NOP
        }
    }

    /**
     * @param {{path: string, dictionary: string}[]} targets
     * @returns {Promise<import('dictionary-database').MediaDataStringContent[]>}
     */
    async _getNormalizedDictionaryDatabaseMedia(targets) {
        const results = [];
        for (const item of await this._dictionaryDatabase.getMedia(targets)) {
            const {content, dictionary, height, mediaType, path, width} = item;
            const content2 = arrayBufferToBase64(content);
            results.push({content: content2, dictionary, height, mediaType, path, width});
        }
        return results;
    }

    /**
     * @param {unknown} mode
     * @param {import('backend').Mode} defaultValue
     * @returns {import('backend').Mode}
     */
    _normalizeOpenSettingsPageMode(mode, defaultValue) {
        switch (mode) {
            case 'existingOrNewTab':
            case 'newTab':
            case 'popup':
                return mode;
            default:
                return defaultValue;
        }
    }

    /**
     * @param {number} tabId
     * @param {number} frameId
     * @param {() => void} handler
     */
    _addApplicationReadyHandler(tabId, frameId, handler) {
        const key = `${tabId}:${frameId}`;
        let handlers = this._applicationReadyHandlers.get(key);
        if (typeof handlers === 'undefined') {
            handlers = [];
            this._applicationReadyHandlers.set(key, handlers);
        }
        handlers.push(handler);
    }

    /**
     * @param {number} tabId
     * @param {number} frameId
     * @param {() => void} handler
     * @returns {boolean}
     */
    _removeApplicationReadyHandler(tabId, frameId, handler) {
        const key = `${tabId}:${frameId}`;
        const handlers = this._applicationReadyHandlers.get(key);
        if (typeof handlers === 'undefined') { return false; }
        const index = handlers.indexOf(handler);
        if (index < 0) { return false; }
        handlers.splice(index, 1);
        if (handlers.length === 0) {
            this._applicationReadyHandlers.delete(key);
        }
        return true;
    }
}
