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

import {ExtensionError} from '../core/extension-error.js';
import {log} from '../core/log.js';

export class API {
    /**
     * @param {import('../extension/web-extension.js').WebExtension} webExtension
     * @param {Worker?} mediaDrawingWorker
     * @param {MessagePort?} backendPort
     */
    constructor(webExtension, mediaDrawingWorker = null, backendPort = null) {
        /** @type {import('../extension/web-extension.js').WebExtension} */
        this._webExtension = webExtension;

        /** @type {Worker?} */
        this._mediaDrawingWorker = mediaDrawingWorker;

        /** @type {MessagePort?} */
        this._backendPort = backendPort;
    }

    /**
     * @param {import('api').ApiParam<'optionsGet', 'optionsContext'>} optionsContext
     * @returns {Promise<import('api').ApiReturn<'optionsGet'>>}
     */
    optionsGet(optionsContext) {
        return this._invoke('optionsGet', {optionsContext});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'optionsGetFull'>>}
     */
    optionsGetFull() {
        return this._invoke('optionsGetFull', void 0);
    }

    /**
     * @param {import('api').ApiParam<'termsFind', 'text'>} text
     * @param {import('api').ApiParam<'termsFind', 'details'>} details
     * @param {import('api').ApiParam<'termsFind', 'optionsContext'>} optionsContext
     * @returns {Promise<import('api').ApiReturn<'termsFind'>>}
     */
    termsFind(text, details, optionsContext) {
        return this._invoke('termsFind', {text, details, optionsContext});
    }

    /**
     * @param {import('api').ApiParam<'parseText', 'text'>} text
     * @param {import('api').ApiParam<'parseText', 'optionsContext'>} optionsContext
     * @param {import('api').ApiParam<'parseText', 'scanLength'>} scanLength
     * @param {import('api').ApiParam<'parseText', 'useInternalParser'>} useInternalParser
     * @param {import('api').ApiParam<'parseText', 'useMecabParser'>} useMecabParser
     * @returns {Promise<import('api').ApiReturn<'parseText'>>}
     */
    parseText(text, optionsContext, scanLength, useInternalParser, useMecabParser) {
        return this._invoke('parseText', {text, optionsContext, scanLength, useInternalParser, useMecabParser});
    }

    /**
     * @param {import('api').ApiParam<'kanjiFind', 'text'>} text
     * @param {import('api').ApiParam<'kanjiFind', 'optionsContext'>} optionsContext
     * @returns {Promise<import('api').ApiReturn<'kanjiFind'>>}
     */
    kanjiFind(text, optionsContext) {
        return this._invoke('kanjiFind', {text, optionsContext});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'isAnkiConnected'>>}
     */
    isAnkiConnected() {
        return this._invoke('isAnkiConnected', void 0);
    }

    /**
     * Current route to Anki (through anki_conf Core, direct AnkiConnect, or none).
     * @param {boolean} [force] Re-probe instead of using the 30 s cache.
     * @returns {Promise<import('api').ApiReturn<'getAnkiRoute'>>}
     */
    getAnkiRoute(force = false) {
        return this._invoke('getAnkiRoute', {force});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getAnkiConnectVersion'>>}
     */
    getAnkiConnectVersion() {
        return this._invoke('getAnkiConnectVersion', void 0);
    }

    /**
     * @param {import('api').ApiParam<'addAnkiNote', 'note'>} note
     * @returns {Promise<import('api').ApiReturn<'addAnkiNote'>>}
     */
    addAnkiNote(note) {
        return this._invoke('addAnkiNote', {note});
    }

    /**
     * @param {import('api').ApiParam<'updateAnkiNote', 'noteWithId'>} noteWithId
     * @returns {Promise<import('api').ApiReturn<'updateAnkiNote'>>}
     */
    updateAnkiNote(noteWithId) {
        return this._invoke('updateAnkiNote', {noteWithId});
    }

    /**
     * @param {import('api').ApiParam<'getAnkiNoteInfo', 'notes'>} notes
     * @param {import('api').ApiParam<'getAnkiNoteInfo', 'fetchAdditionalInfo'>} fetchAdditionalInfo
     * @returns {Promise<import('api').ApiReturn<'getAnkiNoteInfo'>>}
     */
    getAnkiNoteInfo(notes, fetchAdditionalInfo) {
        return this._invoke('getAnkiNoteInfo', {notes, fetchAdditionalInfo});
    }

    /**
     * Fetch AnkiConnect `notesInfo` for a known list of note IDs, returning
     * the raw note records (including all fields). Used by the F2 replay path
     * which needs field values regardless of the user's tags/flags settings.
     * @param {import('api').ApiParam<'getAnkiNotesInfoByIds', 'noteIds'>} noteIds
     * @returns {Promise<import('api').ApiReturn<'getAnkiNotesInfoByIds'>>}
     */
    getAnkiNotesInfoByIds(noteIds) {
        return this._invoke('getAnkiNotesInfoByIds', {noteIds});
    }

    /**
     * Which of these notes are in the deck (subdecks included) and of the note type. Rejects if Anki cannot tell.
     * @param {import('api').ApiParam<'findAnkiNotesInDeck', 'noteIds'>} noteIds
     * @param {import('api').ApiParam<'findAnkiNotesInDeck', 'deckName'>} deckName
     * @param {import('api').ApiParam<'findAnkiNotesInDeck', 'modelName'>} modelName
     * @returns {Promise<import('api').ApiReturn<'findAnkiNotesInDeck'>>}
     */
    findAnkiNotesInDeck(noteIds, deckName, modelName) {
        return this._invoke('findAnkiNotesInDeck', {noteIds, deckName, modelName});
    }

    /**
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'timestamp'>} timestamp
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'definitionDetails'>} definitionDetails
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'audioDetails'>} audioDetails
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'screenshotDetails'>} screenshotDetails
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'clipboardDetails'>} clipboardDetails
     * @param {import('api').ApiParam<'injectAnkiNoteMedia', 'dictionaryMediaDetails'>} dictionaryMediaDetails
     * @returns {Promise<import('api').ApiReturn<'injectAnkiNoteMedia'>>}
     */
    injectAnkiNoteMedia(timestamp, definitionDetails, audioDetails, screenshotDetails, clipboardDetails, dictionaryMediaDetails) {
        return this._invoke('injectAnkiNoteMedia', {timestamp, definitionDetails, audioDetails, screenshotDetails, clipboardDetails, dictionaryMediaDetails});
    }

    /**
     * @param {import('api').ApiParam<'viewNotes', 'noteIds'>} noteIds
     * @param {import('api').ApiParam<'viewNotes', 'mode'>} mode
     * @param {import('api').ApiParam<'viewNotes', 'allowFallback'>} allowFallback
     * @returns {Promise<import('api').ApiReturn<'viewNotes'>>}
     */
    viewNotes(noteIds, mode, allowFallback) {
        return this._invoke('viewNotes', {noteIds, mode, allowFallback});
    }

    /**
     * @param {import('api').ApiParam<'suspendAnkiCardsForNote', 'noteId'>} noteId
     * @returns {Promise<import('api').ApiReturn<'suspendAnkiCardsForNote'>>}
     */
    suspendAnkiCardsForNote(noteId) {
        return this._invoke('suspendAnkiCardsForNote', {noteId});
    }

    /**
     * @param {import('api').ApiParam<'getTermAudioInfoList', 'source'>} source
     * @param {import('api').ApiParam<'getTermAudioInfoList', 'term'>} term
     * @param {import('api').ApiParam<'getTermAudioInfoList', 'reading'>} reading
     * @param {import('api').ApiParam<'getTermAudioInfoList', 'languageSummary'>} languageSummary
     * @returns {Promise<import('api').ApiReturn<'getTermAudioInfoList'>>}
     */
    getTermAudioInfoList(source, term, reading, languageSummary) {
        return this._invoke('getTermAudioInfoList', {source, term, reading, languageSummary});
    }

    /**
     * @param {import('api').ApiParam<'commandExec', 'command'>} command
     * @param {import('api').ApiParam<'commandExec', 'params'>} [params]
     * @returns {Promise<import('api').ApiReturn<'commandExec'>>}
     */
    commandExec(command, params) {
        return this._invoke('commandExec', {command, params});
    }

    /**
     * @param {import('api').ApiParam<'sendMessageToFrame', 'frameId'>} frameId
     * @param {import('api').ApiParam<'sendMessageToFrame', 'message'>} message
     * @returns {Promise<import('api').ApiReturn<'sendMessageToFrame'>>}
     */
    sendMessageToFrame(frameId, message) {
        return this._invoke('sendMessageToFrame', {frameId, message});
    }

    /**
     * @param {import('api').ApiParam<'broadcastTab', 'message'>} message
     * @returns {Promise<import('api').ApiReturn<'broadcastTab'>>}
     */
    broadcastTab(message) {
        return this._invoke('broadcastTab', {message});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'frameInformationGet'>>}
     */
    frameInformationGet() {
        return this._invoke('frameInformationGet', void 0);
    }

    /**
     * @param {import('api').ApiParam<'injectStylesheet', 'type'>} type
     * @param {import('api').ApiParam<'injectStylesheet', 'value'>} value
     * @returns {Promise<import('api').ApiReturn<'injectStylesheet'>>}
     */
    injectStylesheet(type, value) {
        return this._invoke('injectStylesheet', {type, value});
    }

    /**
     * @param {import('api').ApiParam<'getStylesheetContent', 'url'>} url
     * @returns {Promise<import('api').ApiReturn<'getStylesheetContent'>>}
     */
    getStylesheetContent(url) {
        return this._invoke('getStylesheetContent', {url});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getEnvironmentInfo'>>}
     */
    getEnvironmentInfo() {
        return this._invoke('getEnvironmentInfo', void 0);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'clipboardGet'>>}
     */
    clipboardGet() {
        return this._invoke('clipboardGet', void 0);
    }

    /**
     * @param {import('api').ApiParam<'lexiconAnalyzeText', 'text'>} text
     * @returns {Promise<import('api').ApiReturn<'lexiconAnalyzeText'>>}
     */
    lexiconAnalyzeText(text) {
        return this._invoke('lexiconAnalyzeText', {text});
    }

    /**
     * @param {import('api').ApiParam<'lexiconAddKnownWord', 'word'>} word
     * @param {import('api').ApiParam<'lexiconAddKnownWord', 'source'>} [source]
     * @param {import('api').ApiParam<'lexiconAddKnownWord', 'note'>} [note]
     * @param {import('api').ApiParam<'lexiconAddKnownWord', 'context'>} [context]
     * @returns {Promise<import('api').ApiReturn<'lexiconAddKnownWord'>>}
     */
    lexiconAddKnownWord(word, source, note, context) {
        return this._invoke('lexiconAddKnownWord', {word, source, note, context});
    }

    /**
     * @param {import('api').ApiParam<'lexiconRemoveKnownWord', 'word'>} word
     * @returns {Promise<import('api').ApiReturn<'lexiconRemoveKnownWord'>>}
     */
    lexiconRemoveKnownWord(word) {
        return this._invoke('lexiconRemoveKnownWord', {word});
    }

    /**
     * @param {import('api').ApiParams<'lexiconClipsStart'>} params
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsStart'>>}
     */
    lexiconClipsStart(params) {
        return this._invoke('lexiconClipsStart', params);
    }

    /**
     * @param {import('api').ApiParam<'lexiconClipsStatus', 'jobId'>} jobId
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsStatus'>>}
     */
    lexiconClipsStatus(jobId) {
        return this._invoke('lexiconClipsStatus', {jobId});
    }

    /**
     * @param {import('api').ApiParams<'lexiconClipsPersist'>} params
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsPersist'>>}
     */
    lexiconClipsPersist(params) {
        return this._invoke('lexiconClipsPersist', params);
    }

    /**
     * @param {import('api').ApiParams<'lexiconClipsRecut'>} params
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsRecut'>>}
     */
    lexiconClipsRecut(params) {
        return this._invoke('lexiconClipsRecut', params);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsStats'>>}
     */
    lexiconClipsStats() {
        return this._invoke('lexiconClipsStats', void 0);
    }

    /**
     * @param {import('api').ApiParams<'lexiconClipsPrune'>} params
     * @returns {Promise<import('api').ApiReturn<'lexiconClipsPrune'>>}
     */
    lexiconClipsPrune(params) {
        return this._invoke('lexiconClipsPrune', params);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getZoom'>>}
     */
    getZoom() {
        return this._invoke('getZoom', void 0);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getDefaultAnkiFieldTemplates'>>}
     */
    getDefaultAnkiFieldTemplates() {
        return this._invoke('getDefaultAnkiFieldTemplates', void 0);
    }

    /**
     * @param {import('api').ApiParam<'ensureDictionarySettings', 'newDictionariesEnabled'>} newDictionariesEnabled
     * @param {import('api').ApiParam<'ensureDictionarySettings', 'source'>} source
     * @returns {Promise<import('api').ApiReturn<'ensureDictionarySettings'>>}
     */
    ensureDictionarySettings(newDictionariesEnabled, source) {
        return this._invoke('ensureDictionarySettings', {newDictionariesEnabled, source});
    }

    /**
     * @param {import('api').ApiParam<'reconcileDictionarySettings', 'request'>} request
     * @param {import('api').ApiParam<'reconcileDictionarySettings', 'source'>} source
     * @returns {Promise<import('api').ApiReturn<'reconcileDictionarySettings'>>}
     */
    reconcileDictionarySettings(request, source) {
        return this._invoke('reconcileDictionarySettings', {request, source});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getDictionaryInfo'>>}
     */
    getDictionaryInfo() {
        return this._invoke('getDictionaryInfo', void 0);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'purgeDatabase'>>}
     */
    purgeDatabase() {
        return this._invoke('purgeDatabase', void 0);
    }

    /**
     * @param {import('api').ApiParam<'getMedia', 'targets'>} targets
     * @returns {Promise<import('api').ApiReturn<'getMedia'>>}
     */
    getMedia(targets) {
        return this._invoke('getMedia', {targets});
    }

    /**
     * @param {import('api').PmApiParam<'drawMedia', 'requests'>} requests
     * @param {Transferable[]} transferables
     */
    drawMedia(requests, transferables) {
        this._mediaDrawingWorker?.postMessage({action: 'drawMedia', params: {requests}}, transferables);
    }

    /**
     * @param {import('api').ApiParam<'logGenericErrorBackend', 'error'>} error
     * @param {import('api').ApiParam<'logGenericErrorBackend', 'level'>} level
     * @param {import('api').ApiParam<'logGenericErrorBackend', 'context'>} context
     * @returns {Promise<import('api').ApiReturn<'logGenericErrorBackend'>>}
     */
    logGenericErrorBackend(error, level, context) {
        return this._invoke('logGenericErrorBackend', {error, level, context});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'logIndicatorClear'>>}
     */
    logIndicatorClear() {
        return this._invoke('logIndicatorClear', void 0);
    }

    /**
     * @param {import('api').ApiParam<'modifySettings', 'targets'>} targets
     * @param {import('api').ApiParam<'modifySettings', 'source'>} source
     * @returns {Promise<import('api').ApiReturn<'modifySettings'>>}
     */
    modifySettings(targets, source) {
        return this._invoke('modifySettings', {targets, source});
    }

    /**
     * @param {import('api').ApiParam<'getSettings', 'targets'>} targets
     * @returns {Promise<import('api').ApiReturn<'getSettings'>>}
     */
    getSettings(targets) {
        return this._invoke('getSettings', {targets});
    }

    /**
     * @param {import('api').ApiParam<'setAllSettings', 'value'>} value
     * @param {import('api').ApiParam<'setAllSettings', 'source'>} source
     * @returns {Promise<import('api').ApiReturn<'setAllSettings'>>}
     */
    setAllSettings(value, source) {
        return this._invoke('setAllSettings', {value, source});
    }

    /**
     * @param {import('api').ApiParams<'getOrCreateSearchPopup'>} details
     * @returns {Promise<import('api').ApiReturn<'getOrCreateSearchPopup'>>}
     */
    getOrCreateSearchPopup(details) {
        return this._invoke('getOrCreateSearchPopup', details);
    }

    /**
     * @param {import('api').ApiParam<'isTabSearchPopup', 'tabId'>} tabId
     * @returns {Promise<import('api').ApiReturn<'isTabSearchPopup'>>}
     */
    isTabSearchPopup(tabId) {
        return this._invoke('isTabSearchPopup', {tabId});
    }

    /**
     * @param {import('api').ApiParam<'triggerDatabaseUpdated', 'type'>} type
     * @param {import('api').ApiParam<'triggerDatabaseUpdated', 'cause'>} cause
     * @returns {Promise<import('api').ApiReturn<'triggerDatabaseUpdated'>>}
     */
    triggerDatabaseUpdated(type, cause) {
        return this._invoke('triggerDatabaseUpdated', {type, cause});
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'testMecab'>>}
     */
    testMecab() {
        return this._invoke('testMecab', void 0);
    }

    /**
     * @param {string} url
     * @returns {Promise<import('api').ApiReturn<'testYomitanApi'>>}
     */
    testYomitanApi(url) {
        return this._invoke('testYomitanApi', {url});
    }

    /**
     * @param {import('api').ApiParam<'isTextLookupWorthy', 'text'>} text
     * @param {import('api').ApiParam<'isTextLookupWorthy', 'language'>} language
     * @returns {Promise<import('api').ApiReturn<'isTextLookupWorthy'>>}
     */
    isTextLookupWorthy(text, language) {
        return this._invoke('isTextLookupWorthy', {text, language});
    }

    /**
     * @param {import('api').ApiParam<'getTermFrequencies', 'termReadingList'>} termReadingList
     * @param {import('api').ApiParam<'getTermFrequencies', 'dictionaries'>} dictionaries
     * @returns {Promise<import('api').ApiReturn<'getTermFrequencies'>>}
     */
    getTermFrequencies(termReadingList, dictionaries) {
        return this._invoke('getTermFrequencies', {termReadingList, dictionaries});
    }

    /**
     * @param {import('api').ApiParam<'findAnkiNotes', 'query'>} query
     * @returns {Promise<import('api').ApiReturn<'findAnkiNotes'>>}
     */
    findAnkiNotes(query) {
        return this._invoke('findAnkiNotes', {query});
    }

    /**
     * @param {import('api').ApiParam<'openCrossFramePort', 'targetTabId'>} targetTabId
     * @param {import('api').ApiParam<'openCrossFramePort', 'targetFrameId'>} targetFrameId
     * @returns {Promise<import('api').ApiReturn<'openCrossFramePort'>>}
     */
    openCrossFramePort(targetTabId, targetFrameId) {
        return this._invoke('openCrossFramePort', {targetTabId, targetFrameId});
    }

    /**
     * This is used to keep the background page alive on Firefox MV3, as it does not support offscreen.
     * The reason that backend persistency is required on FF is actually different from the reason it's required on Chromium --
     * on Chromium, persistency (which we achieve via the offscreen page, not via this heartbeat) is required because the load time
     * for the IndexedDB is incredibly long, which makes the first lookup after the extension sleeps take one minute+, which is
     * not acceptable. However, on Firefox, the database is backed by sqlite and starts very fast. Instead, the problem is that the
     * media-drawing-worker on the frontend holds a MessagePort to the database-worker on the backend, which closes when the extension
     * sleeps, because the database-worker is killed and currently there is no way to detect a closed port due to
     * https://github.com/whatwg/html/issues/1766 / https://github.com/whatwg/html/issues/10201
     *
     * So this is our only choice. We can remove this once there is a way to gracefully detect the closed MessagePort and rebuild it.
     * @returns {Promise<import('api').ApiReturn<'heartbeat'>>}
     */
    heartbeat() {
        return this._invoke('heartbeat', void 0);
    }

    /**
     * @param {Transferable[]} transferables
     */
    registerOffscreenPort(transferables) {
        this._pmInvoke('registerOffscreenPort', void 0, transferables);
    }

    /**
     * @param {MessagePort} port
     */
    connectToDatabaseWorker(port) {
        this._pmInvoke('connectToDatabaseWorker', void 0, [port]);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'getLanguageSummaries'>>}
     */
    getLanguageSummaries() {
        return this._invoke('getLanguageSummaries', void 0);
    }

    /**
     * @returns {Promise<import('api').ApiReturn<'forceSync'>>}
     */
    forceSync() {
        return this._invoke('forceSync', void 0);
    }

    /**
     * @param {import('api').ApiParam<'flibRecordEvent', 'type'>} type
     * @param {import('api').ApiParam<'flibRecordEvent', 'lemmas'>} lemmas
     * @returns {Promise<import('api').ApiReturn<'flibRecordEvent'>>}
     */
    flibRecordEvent(type, lemmas) {
        return this._invoke('flibRecordEvent', {type, lemmas});
    }

    /**
     * Часть речи слова в предложении (кнопка «?»).
     * @param {string} word
     * @param {string} sentence
     * @param {boolean} translate
     * @returns {Promise<import('api').ApiReturn<'flibPosDetect'>>}
     */
    flibPosDetect(word, sentence, translate) {
        return this._invoke('flibPosDetect', {word, sentence, translate});
    }

    /**
     * Значение выражения в этом месте текста (Толмач). Новый запрос той же карточки обрывает прежний.
     * @param {import('flib-gateway').SenseRequest} body
     * @returns {Promise<import('api').ApiReturn<'flibSenseResolve'>>}
     */
    flibSenseResolve(body) {
        return this._invoke('flibSenseResolve', {body});
    }

    /**
     * Карточка сменилась или закрылась: ответ больше не нужен.
     * @returns {Promise<import('api').ApiReturn<'flibSenseCancel'>>}
     */
    flibSenseCancel() {
        return this._invoke('flibSenseCancel', void 0);
    }

    /**
     * Перевод фразы без части речи (панель ключевых фраз).
     * @param {string} sentence
     * @param {boolean} useCache
     * @returns {Promise<import('api').ApiReturn<'flibSentenceTranslate'>>}
     */
    flibSentenceTranslate(sentence, useCache) {
        return this._invoke('flibSentenceTranslate', {sentence, useCache});
    }

    /**
     * Кэшированный перевод предложения (без запроса в шлюз).
     * @param {string} sentence
     * @returns {Promise<import('api').ApiReturn<'flibSentenceTranslationGet'>>}
     */
    flibSentenceTranslationGet(sentence) {
        return this._invoke('flibSentenceTranslationGet', {sentence});
    }

    /**
     * Обогащение только что добавленной заметки через шлюз.
     * @param {number} noteId
     * @param {string[]} userTags
     * @param {import('flib-gateway').EnrichCards} cards
     * @returns {Promise<import('api').ApiReturn<'flibEnrichNote'>>}
     */
    flibEnrichNote(noteId, userTags, cards) {
        return this._invoke('flibEnrichNote', {noteId, userTags, cards});
    }

    /**
     * Видеопримеры слова с шлюза Flib (POST /v1/examples).
     * @param {import('api').ApiParam<'flibGatewayExamples', 'word'>} word
     * @param {{kind?: string, limit?: number}} [options]
     * @returns {Promise<import('api').ApiReturn<'flibGatewayExamples'>>}
     */
    flibGatewayExamples(word, {kind, limit} = {}) {
        /** @type {import('api').ApiParams<'flibGatewayExamples'>} */
        const params = {word};
        if (typeof kind === 'string') { params.kind = kind; }
        if (typeof limit === 'number') { params.limit = limit; }
        return this._invoke('flibGatewayExamples', params);
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayRedeemClips', 'token'>} token
     * @returns {Promise<import('api').ApiReturn<'flibGatewayRedeemClips'>>}
     */
    flibGatewayRedeemClips(token) {
        return this._invoke('flibGatewayRedeemClips', {token});
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayGetClip', 'clipId'>} clipId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayGetClip'>>}
     */
    flibGatewayGetClip(clipId) {
        return this._invoke('flibGatewayGetClip', {clipId});
    }

    /**
     * Байты готового клипа в base64 (до 25 МБ, иначе ошибка flib_clip_too_large).
     * @param {import('api').ApiParam<'flibGatewayClipData', 'clipId'>} clipId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayClipData'>>}
     */
    flibGatewayClipData(clipId) {
        return this._invoke('flibGatewayClipData', {clipId});
    }

    /**
     * Есть ли в текущем профиле годный личный ключ. Сам ключ не возвращается.
     * @returns {Promise<import('api').ApiReturn<'flibGatewayStatus'>>}
     */
    flibGatewayStatus() {
        return this._invoke('flibGatewayStatus', void 0);
    }

    /**
     * Состояние беты панели YouTube: включена ли, видна ли панель, тема.
     * @returns {Promise<import('api').ApiReturn<'flibYoutubeGetState'>>}
     */
    flibYoutubeGetState() {
        return this._invoke('flibYoutubeGetState', void 0);
    }

    /**
     * @param {boolean} visible
     * @returns {Promise<import('api').ApiReturn<'flibYoutubeSetPanelVisible'>>}
     */
    flibYoutubeSetPanelVisible(visible) {
        return this._invoke('flibYoutubeSetPanelVisible', {visible});
    }

    /**
     * Права и расход ключа. Только для страниц расширения. Ключ или адрес
     * сменились дважды за время запроса — flib_key_changed.
     * @param {import('flib-secret-store').FlibSecretsIdentity} expected Что страница прочитала перед вызовом.
     * @returns {Promise<import('api').ApiReturn<'flibKeyAccess'>>}
     */
    flibKeyAccess({keyMasked, gatewayUrl}) {
        return this._invoke('flibKeyAccess', {keyMasked, gatewayUrl});
    }

    /**
     * Ключ (маской) и адрес шлюза. Только для страниц расширения (C1).
     * @returns {Promise<import('api').ApiReturn<'flibSecretsGet'>>}
     */
    flibSecretsGet() {
        return this._invoke('flibSecretsGet', void 0);
    }

    /**
     * Сохраняет ключ и/или адрес шлюза (не заданное поле не трогается).
     * Только для страниц расширения (C1).
     * @param {import('api').ApiParams<'flibSecretsSet'>} params
     * @returns {Promise<import('api').ApiReturn<'flibSecretsSet'>>}
     */
    flibSecretsSet(params) {
        return this._invoke('flibSecretsSet', params);
    }

    /**
     * Stores a transcoded gateway clip (`flib-<sha256>.webm`) in Anki's media
     * folder. Extension pages only. Errors: flib_secret_forbidden,
     * flib_media_bad_name, flib_media_bad_data, flib_media_too_large,
     * flib_media_not_stored, or the AnkiConnect error (its base64 scrubbed).
     * @param {import('api').ApiParam<'flibStoreAnkiMedia', 'fileName'>} fileName
     * @param {import('api').ApiParam<'flibStoreAnkiMedia', 'base64'>} base64
     * @param {boolean} [noFallback] Of a phrase: a closed Anki is anki_closed, not a write of Flibooster.
     * @param {string} [server] With `noFallback`: the address of `flibPhrasePrepare`; another current one is anki_route_switched.
     * @returns {Promise<import('api').ApiReturn<'flibStoreAnkiMedia'>>}
     */
    flibStoreAnkiMedia(fileName, base64, noFallback = false, server = void 0) {
        /** @type {import('api').ApiParams<'flibStoreAnkiMedia'>} */
        const params = {fileName, base64};
        if (noFallback) { params.noFallback = true; }
        if (noFallback && typeof server !== 'undefined') { params.server = server; }
        return this._invoke('flibStoreAnkiMedia', params);
    }

    /**
     * Whether the note type has the field under exactly this (case-sensitive)
     * name on the current Anki server. Extension pages only. Errors:
     * flib_anki_unavailable, flib_anki_model_unknown, or the AnkiConnect error.
     * @param {import('api').ApiParam<'flibAnkiModelHasField', 'modelName'>} modelName
     * @param {import('api').ApiParam<'flibAnkiModelHasField', 'fieldName'>} fieldName
     * @param {boolean} [noFallback] Of a phrase: a closed Anki is anki_closed, not an answer of Flibooster.
     * @param {string} [server] With `noFallback`: the address of `flibPhrasePrepare`; another current one is anki_route_switched.
     * @returns {Promise<import('api').ApiReturn<'flibAnkiModelHasField'>>}
     */
    flibAnkiModelHasField(modelName, fieldName, noFallback = false, server = void 0) {
        /** @type {import('api').ApiParams<'flibAnkiModelHasField'>} */
        const params = {modelName, fieldName};
        if (noFallback) { params.noFallback = true; }
        if (noFallback && typeof server !== 'undefined') { params.server = server; }
        return this._invoke('flibAnkiModelHasField', params);
    }

    /**
     * Makes the Phrases note type of the current Anki ready for a phrase. Extension pages only. Errors: anki_closed,
     * anki_model_outdated, anki_model_failed, anki_route_switched.
     * @returns {Promise<import('api').ApiReturn<'flibPhrasePrepare'>>}
     */
    flibPhrasePrepare() {
        return this._invoke('flibPhrasePrepare', void 0);
    }

    /**
     * Phrase notes of the same card: both Front and EnglishWord. Extension pages only.
     * @param {import('api').ApiParams<'flibPhraseFind'>} params
     * @returns {Promise<import('api').ApiReturn<'flibPhraseFind'>>}
     */
    flibPhraseFind(params) {
        return this._invoke('flibPhraseFind', params);
    }

    /**
     * Adds a phrase note unless the same card is there. Extension pages only.
     * @param {import('api').ApiParams<'flibPhraseAdd'>} params
     * @returns {Promise<import('api').ApiReturn<'flibPhraseAdd'>>}
     */
    flibPhraseAdd(params) {
        return this._invoke('flibPhraseAdd', params);
    }

    /**
     * Adds videos to the `flib_media` field of a phrase note. Extension pages only.
     * @param {import('api').ApiParams<'flibPhraseUpdateMedia'>} params
     * @returns {Promise<import('api').ApiReturn<'flibPhraseUpdateMedia'>>}
     */
    flibPhraseUpdateMedia(params) {
        return this._invoke('flibPhraseUpdateMedia', params);
    }

    /**
     * Audio and translation of a phrase note that has just been added. Extension pages only.
     * @param {import('api').ApiParams<'flibPhraseEnrich'>} params
     * @returns {Promise<import('api').ApiReturn<'flibPhraseEnrich'>>}
     */
    flibPhraseEnrich(params) {
        return this._invoke('flibPhraseEnrich', params);
    }

    /**
     * Запускает задание word_examples в воркере и сразу возвращает его id;
     * результат забирается {@link API.flibGatewayWordExamplesPoll}.
     * @param {import('api').ApiParam<'flibGatewayWordExamplesStart', 'words'>} words
     * @param {number} [perWord]
     * @returns {Promise<import('api').ApiReturn<'flibGatewayWordExamplesStart'>>}
     */
    flibGatewayWordExamplesStart(words, perWord) {
        /** @type {import('api').ApiParams<'flibGatewayWordExamplesStart'>} */
        const params = {words};
        if (typeof perWord === 'number') { params.perWord = perWord; }
        return this._invoke('flibGatewayWordExamplesStart', params);
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayWordExamplesPoll', 'jobId'>} jobId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayWordExamplesPoll'>>}
     */
    flibGatewayWordExamplesPoll(jobId) {
        return this._invoke('flibGatewayWordExamplesPoll', {jobId});
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayWordExamplesCancel', 'jobId'>} jobId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayWordExamplesCancel'>>}
     */
    flibGatewayWordExamplesCancel(jobId) {
        return this._invoke('flibGatewayWordExamplesCancel', {jobId});
    }

    /**
     * Пакетный поиск примеров по целям (лемма/цитата); только по нажатию кнопки.
     * @param {import('api').ApiParam<'flibGatewayExamplesBatch', 'targets'>} targets
     * @param {import('api').ApiParam<'flibGatewayExamplesBatch', 'limit'>} [limit]
     * @param {import('api').ApiParam<'flibGatewayExamplesBatch', 'rank'>} [rank]
     * @returns {Promise<import('api').ApiReturn<'flibGatewayExamplesBatch'>>}
     */
    flibGatewayExamplesBatch(targets, limit, rank) {
        /** @type {import('api').ApiParams<'flibGatewayExamplesBatch'>} */
        const params = {targets};
        if (typeof limit === 'number') { params.limit = limit; }
        if (typeof rank === 'string') { params.rank = rank; }
        return this._invoke('flibGatewayExamplesBatch', params);
    }

    /**
     * Запускает задание «Понятные»; результат забирается
     * {@link API.flibGatewayUnderstandablePoll}.
     * @param {import('api').ApiParam<'flibGatewayUnderstandableStart', 'targets'>} targets
     * @param {import('api').ApiParam<'flibGatewayUnderstandableStart', 'limit'>} [limit]
     * @param {import('api').ApiParam<'flibGatewayUnderstandableStart', 'excludeVideoIds'>} [excludeVideoIds]
     * @returns {Promise<import('api').ApiReturn<'flibGatewayUnderstandableStart'>>}
     */
    flibGatewayUnderstandableStart(targets, limit, excludeVideoIds) {
        /** @type {import('api').ApiParams<'flibGatewayUnderstandableStart'>} */
        const params = {targets};
        if (typeof limit === 'number') { params.limit = limit; }
        if (Array.isArray(excludeVideoIds)) { params.excludeVideoIds = excludeVideoIds; }
        return this._invoke('flibGatewayUnderstandableStart', params);
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayUnderstandablePoll', 'jobId'>} jobId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayUnderstandablePoll'>>}
     */
    flibGatewayUnderstandablePoll(jobId) {
        return this._invoke('flibGatewayUnderstandablePoll', {jobId});
    }

    /**
     * @param {import('api').ApiParam<'flibGatewayUnderstandableCancel', 'jobId'>} jobId
     * @returns {Promise<import('api').ApiReturn<'flibGatewayUnderstandableCancel'>>}
     */
    flibGatewayUnderstandableCancel(jobId) {
        return this._invoke('flibGatewayUnderstandableCancel', {jobId});
    }

    // Utilities

    /**
     * @template {import('api').ApiNames} TAction
     * @template {import('api').ApiParams<TAction>} TParams
     * @param {TAction} action
     * @param {TParams} params
     * @returns {Promise<import('api').ApiReturn<TAction>>}
     */
    _invoke(action, params) {
        /** @type {import('api').ApiMessage<TAction>} */
        const data = {action, params};
        return new Promise((resolve, reject) => {
            try {
                this._webExtension.sendMessage(data, (response) => {
                    this._webExtension.getLastError();
                    if (response !== null && typeof response === 'object') {
                        const {error} = /** @type {import('core').UnknownObject} */ (response);
                        if (typeof error !== 'undefined') {
                            reject(ExtensionError.deserialize(/** @type {import('core').SerializedError} */(error)));
                        } else {
                            const {result} = /** @type {import('core').UnknownObject} */ (response);
                            resolve(/** @type {import('api').ApiReturn<TAction>} */(result));
                        }
                    } else {
                        const message = response === null ? 'Unexpected null response. You may need to refresh the page.' : `Unexpected response of type ${typeof response}. You may need to refresh the page.`;
                        // Only the action name: params may be megabytes of base64
                        // (flibStoreAnkiMedia) and would land in logs and UI.
                        reject(new Error(`${message} (action: ${action})`));
                    }
                });
            } catch (e) {
                reject(e);
            }
        });
    }

    /**
     * @template {import('api').PmApiNames} TAction
     * @template {import('api').PmApiParams<TAction>} TParams
     * @param {TAction} action
     * @param {TParams} params
     * @param {Transferable[]} transferables
     */
    _pmInvoke(action, params, transferables) {
        // on firefox, there is no service worker, so we instead use a MessageChannel which is established
        // via a handshake via a SharedWorker
        if (!('serviceWorker' in navigator)) {
            if (this._backendPort === null) {
                log.error('no backend port available');
                return;
            }
            this._backendPort.postMessage({action, params}, transferables);
        } else {
            void navigator.serviceWorker.ready.then((serviceWorkerRegistration) => {
                if (serviceWorkerRegistration.active !== null) {
                    serviceWorkerRegistration.active.postMessage({action, params}, transferables);
                } else {
                    log.error(`[${self.constructor.name}] no active service worker`);
                }
            });
        }
    }
}
