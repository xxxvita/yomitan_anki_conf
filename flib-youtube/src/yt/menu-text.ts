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
// The layer's own texts (the menu, «Перевести» of yt/translate-api.ts and its toasts in PlayerPage), in the copy's two
// locales (player/i18n.ts: 'ru' | 'en'; its useLocale() / getLocale() picks them).
// Texts the copy already has (Перевести, Шадоуинг, A-B, the subtitle modes) come from the copy's dictionary
// through its t() in YtRail.tsx, so the menu says what the hidden buttons said.

export type MenuLocale = 'ru' | 'en';

const RU = {
    menu: 'Меню плеера',
    logo: 'FLIBOOSTER — все функции',
    /** {key}: the letter bound to the panel's hide/show (Z by default). */
    panelKey: '{key} — спрятать или показать панель',
    more: 'Все функции',
    close: 'Закрыть',
    pin: 'Вынести в меню под плеером',
    unpin: 'Убрать из меню под плеером',
    pinLimit: 'В меню под плеером 7 мест — сначала уберите одну функцию',
    subs: 'Субтитры',
    /** The subtitle mode's tooltip ({mode}: EN, EN+RU or the copy's «Скрыть»); the bound key follows after « · ». */
    subsMode: 'Субтитры: {mode}',
    /** {mode} of subsMode for the hidden mode (the cell itself shows the copy's «Скрыть»). */
    subsHidden: 'скрыты',
    fit: 'Fit',
    route: 'Мой маршрут',
    chat: 'Чат: Видео',
    settings: 'Настройки субтитров',
    site: 'Сайт Flib-club',
    groupSubs: 'Субтитры',
    groupPlayback: 'Воспроизведение',
    groupPractice: 'Практика',
    groupOther: 'Прочее',
    routeSame: 'Это текущий ролик маршрута',
    routeError: 'Маршрут недоступен, попробуйте позже',
    translateBusy429: 'Слишком часто — попробуйте через {s} с',
    translateBusy503: 'Переводчик занят — попробуйте через {s} с',
    translateUnavailable: 'Перевод сейчас недоступен',
    translateQuota: 'Лимит ИИ на месяц исчерпан',
    translateKeyMissing: 'Нужен личный ключ (Настройки расширения → Личный ключ)',
    translateKeyInvalid: 'Личный ключ не принят',
    translateForbidden: 'Перевод не входит в Ваш ключ',
    translateRejected: 'Шлюз отказал в запросе перевода',
    translateKeyExpired: 'Срок действия ключа закончился',
    translateNoReply: 'Фон расширения не ответил — перезагрузите страницу или расширение (chrome://extensions)',
    translateDone: 'Переведено {done} из {all}',
    translateCap: 'за раз не больше {max} строк',
    translateWindowCut: 'окно A-B обрезано до 2 минут',
    translateRetry: 'повторите через {s} с',
};

export type MenuText = typeof RU;

const EN: MenuText = {
    menu: 'Player menu',
    logo: 'FLIBOOSTER — all functions',
    panelKey: '{key} — hide or show the panel',
    more: 'All functions',
    close: 'Close',
    pin: 'Add to the menu under the player',
    unpin: 'Remove from the menu under the player',
    pinLimit: 'The menu under the player holds 7 — remove one first',
    subs: 'Subtitles',
    subsMode: 'Subtitles: {mode}',
    subsHidden: 'hidden',
    fit: 'Fit',
    route: 'My route',
    chat: 'Chat: Video',
    settings: 'Subtitle settings',
    site: 'Flib-club site',
    groupSubs: 'Subtitles',
    groupPlayback: 'Playback',
    groupPractice: 'Practice',
    groupOther: 'Other',
    routeSame: 'This is the current clip of the route',
    routeError: 'The route is unavailable, try again later',
    translateBusy429: 'Too often — try again in {s} s',
    translateBusy503: 'The translator is busy — try again in {s} s',
    translateUnavailable: 'Translation is unavailable right now',
    translateQuota: 'The monthly AI limit is used up',
    translateKeyMissing: 'A personal key is needed (extension settings → Personal key)',
    translateKeyInvalid: 'The personal key was not accepted',
    translateForbidden: 'Translation is not included in your key',
    translateRejected: 'The gateway refused the translation request',
    translateKeyExpired: 'The key has expired',
    translateNoReply: 'The extension\'s background did not answer — reload the page or the extension (chrome://extensions)',
    translateDone: 'Translated {done} of {all}',
    translateCap: 'at most {max} lines at a time',
    translateWindowCut: 'the A-B window is cut to 2 minutes',
    translateRetry: 'try again in {s} s',
};

/**
 * @param locale The copy's locale.
 */
export function menuText(locale: MenuLocale): MenuText {
    return locale === 'en' ? EN : RU;
}
