# AMO Submission Notes — Flib-club

Texts for the AMO form. Flib-club is listed on AMO since v0.4.2. The steps are in
[releasing.md](development/releasing.md#firefox-xpi).

Before each submission, check these texts against `PRIVACY.md` and the lint
result below.

## Listing

**EN summary**

```text
Practise English on YouTube. Replay a line, check its meaning in Russian and find videos that fit your vocabulary.
```

**EN description**

```text
You catch the words “turn down” in a video. Did someone refuse a date or lower the heat on a radiator? Replay the line on YouTube, check what the speaker meant and try the other meaning in a different scene. Flib-club helps Russian speakers practise listening to English this way.

Replay one line on YouTube

Open the Flib-club toolbar menu on a YouTube video and click the panel button. When Flib has captions for the video, the current line appears over the picture. Click a line on the timeline below the video to return to it. Use A–B repeat to listen again, then say the line along with the speaker. You can do this without an account, a Flib key or Anki.

The player is enabled by default and the panel starts closed. In Settings → Flib-club → YouTube you can change the theme, reassign shortcuts or disable the player.

Check the meaning in context

Hold Shift and hover over the start of a phrase on a web page. Click Translation to compare the English explanation with the Russian one where available. In English pitfalls, look up “turn down” and follow the two video links to hear both meanings. Each English example and its Russian translation link to the same moment.

English pitfalls includes 682 usage notes and 933 bilingual examples. The free dictionaries download automatically (about 180 MB). Once installed, they work offline without a key. You can switch English pitfalls off for each profile.

Choose your next video

Examples searches Flib for more clips from YouTube and films. Click “?” to see the part of speech and a translation of the sentence. With a Flib learning route, “With my known words” uses your personal vocabulary to find short clips. “Understandable” shows how much of an entire video’s vocabulary you know. A familiar exchange may be enough for today, or you may be ready for the whole episode.

Practise from memory

Select a sentence on a web page and press Alt+Shift+A. Highlight the words you want to recall, choose clips and save the exercise to Anki. Add another clip later using the same phrase, gap and deck, and it joins the existing note. This requires Anki and AnkiConnect.

Access and data

The open panel sends the video ID to flib.club for captions and keeps automatic playback error reports on the device. Russian lines appear when available. If you click Translate, Flib sends the selected lines to OpenAI using your key allowance. The Russian translations and timestamps are saved in a shared subtitle database.

Translation on demand, server searches in the dictionary popup and personalised results require a Flib key. Trial limits apply. “Understandable” and use beyond trial limits require paid access. Film access depends on the key. Searches and translations send the requested words or text to Flib. Outside private windows, the route player on the Flib website uses your key to report which words you look up and which translations you reveal to adapt your route.

The interface is available in English and Russian. Flib-club is an independently developed GPLv3 fork of Yomitan. It retains the hover lookup engine, dictionary import, settings framework and basic Anki integration. The YouTube practice player, bilingual usage lessons, vocabulary-based video selection and exercises with multiple clips are Flib-club features.
```

**RU summary**

```text
Учите английский на YouTube. Повторяйте реплики, сверяйтесь с русским переводом и находите видео по знакомым словам.
```

**RU description**

```text
В одном ролике вы слышите «turned down a date», в другом — «turning down the radiator». В первом случае человек отказался от свидания, во втором речь о том, чтобы убавить нагрев батареи. В Flib-club можно повторить обе реплики на YouTube, разобрать разницу и сохранить для тренировки ту фразу, которую хочется запомнить.

Как расслышать фразу на YouTube

Откройте ролик, нажмите значок Flib-club в браузере и включите панель. Если у Flib есть субтитры, текущая реплика появится поверх видео. Нажмите на неё на шкале под видео, чтобы вернуться к началу фразы. Включите повтор A–B, прослушайте фрагмент ещё раз и произнесите его вместе с говорящим. Для этого не нужны регистрация, ключ Flib или Anki.

По умолчанию плеер включён, а панель закрыта. В настройках Flib-club → YouTube можно сменить тему, назначить свои клавиши или отключить плеер.

Как проверить значение

Удерживая Shift, наведите указатель на начало выражения на веб-странице. Нажмите «Перевод», чтобы увидеть рядом с английским объяснением русское, если оно есть. Найдите turn down в «Ловушках английского» и откройте два видео из статьи. Ссылка под каждой английской репликой и ссылка под её переводом ведут к одному моменту записи.

В «Ловушках английского» собрано 682 разбора и 933 примера с переводом. Бесплатные словари загружаются автоматически (около 180 МБ). После загрузки они работают без интернета и ключа. «Ловушки» можно отключить отдельно для каждого профиля.

Как выбрать следующее видео

Кнопка «Примеры» ищет на сервере Flib другие отрывки из YouTube и фильмов. Нажмите «?», чтобы узнать часть речи и получить перевод предложения. Если у вас есть учебный маршрут Flib, режим «С учётом моих знаний» подберёт короткие отрывки по вашему словарю. В режиме «Понятные» индикатор на обложке покажет, какая доля слов знакома вам во всём видео. Так проще решить, посмотреть одну сцену или целый выпуск.

Как запомнить реплику

Выделите предложение на веб-странице и нажмите Alt+Shift+A. В окне фразы отметьте слова, которые хотите вспомнить самостоятельно, выберите видео и сохраните упражнение с пропуском в Anki. Если позже вы выберете для той же фразы с тем же пропуском в той же колоде другой отрывок, он добавится к существующей заметке. Для сохранения нужны Anki и AnkiConnect.

Доступ и данные

Открытая панель передаёт идентификатор видео на flib.club для загрузки субтитров и обрабатывает ошибки воспроизведения на устройстве. Русские строки видны, если для них есть перевод. По кнопке «Перевести» Flib отправляет выбранные строки в OpenAI за счёт лимита вашего ключа. Русский перевод и отметки времени сохраняются в общей базе субтитров.

Для перевода по запросу, поиска на сервере из словарной карточки и персонального подбора нужен ключ Flib. Пробный доступ ограничен. Режим «Понятные» и использование сверх пробных лимитов требуют оплаты. Доступ к фильмам зависит от ключа. Для поиска и перевода в Flib передаются запрошенные слова или текст. Вне приватных окон плеер учебного маршрута на сайте Flib при наличии ключа передаёт в Flib сведения о просмотренных словах и открытых переводах для подбора видео.

Интерфейс доступен на русском и английском. Flib-club — самостоятельный форк Yomitan (GPLv3). От него унаследованы поиск при наведении, импорт словарей, основа настроек и базовая интеграция с Anki. В Flib-club мы разработали учебный плеер для YouTube, двуязычные разборы, подбор видео по личному словарю и упражнения с несколькими видеопримерами.
```

**Form choices:**

- Experimental: no.
- Payment or non-free services: yes. «Понятные», YouTube examples beyond the 50
  requests of the free test key, and AI features beyond the small monthly limit of
  that key need a paid key; film examples need a key that has access to films.
- Category: Language Support.
- Support website: <https://flib.club>
- Support email: `help@flib.club`
- License: GNU General Public License v3.0 only. The form has no or-later option,
  and GPL-3.0-or-later allows distribution under GPL v3.
- Privacy policy: `https://xxxvita.github.io/yomitan_anki_conf/PRIVACY`
- Data notes for the listing: besides the requests the user starts, route events
  are recorded only on the route player page of flib.club / flibooster.ru (never
  in private windows); queued ones may be sent later, only with a personal key,
  to the Flib server: the route video id, the looked-up word in dictionary form,
  the event type (definition shown or Russian translation opened), the event
  time, a random event id, a constant source mark, the id of the current route
  and the key. At most 300 unsent events are kept locally; events older than 7
  days are deleted when a new one is recorded and before each send attempt. See
  PRIVACY.md «Route events». Firefox categories for these events:
  websiteActivity (the event type and time), browsingActivity (the route video
  id), websiteContent (the word), authenticationInfo (the key).
- Compatibility: Firefox for desktop only. Untick Firefox for Android if it is
  ticked (the manifest has `gecko_android`) until that build is tested.

## Notes for reviewers

Append the dedicated review key only in the private AMO form. Keep the key out of the source and public fields.

```text
Flib-club 0.8.0.0 | What changed since the 0.6.2 review

In 0.6.2, “Open in player” took learners to a separate page on flib.club. This version adds a listening exercise directly on YouTube. Learners control the original video from a synchronized transcript, select a sentence and loop just that sentence. You can test the whole exercise before the dictionaries finish installing.

1. Replay a sentence in desktop Firefox (no login, key or Anki)

Open https://www.youtube.com/watch?v=H76ZgLzCbnA&t=8s and start playback. In the Flib-club toolbar popup, click the second button from the left (“Show subtitles under the YouTube player”). The panel starts closed.

Look for the English line containing “actually” at about 0:14. Captions appear over the picture, with a timeline below. Click its subtitle block on the timeline, turn on A–B with the two arrows at the lower left of the panel and start playback. The A–B loop should return from about 0:20 to 0:14. Click the same control again to continue. Russian captions are not required for this test.

If the video is unavailable, try https://www.youtube.com/watch?v=Om-LpYAYgLE&t=103s and the line containing “turning down” at 1:46. The panel needs online access to Flib subtitles. Disable the player in Settings → YouTube and reopen the toolbar popup. The panel button disappears. Re-enable it to continue.

2. Connect a dictionary entry to a recording (no key)

English pitfalls is also new since 0.6.2. After the automatic dictionary download (about 180 MB), press Alt+Insert on a regular web page, type actually and press Enter. Find the usage note about “relevant” and “topical”. Click Translation and reveal any blurred text. Look for «на самом деле». Both example links open the first video at 0:08, a few seconds before the sentence you just replayed.

Look up “turn down”. One example concerns a radiator, the other a date. Disable English pitfalls in Settings → Flib dictionaries and repeat the lookup. The lesson disappears and the ordinary definitions remain. Re-enable it without a new download.

3. Personalised practice (private test access)

Enter the dedicated review key in Settings → Key and access. In a dictionary popup, Examples runs a separate search for clips. With a prepared learning route, compare “With my known words” (a short clip) with “Understandable” (the whole video). The coverage indicator refers to a different span in each mode. Film results depend on access and availability.

On a web page, select a sentence and press Alt+Shift+A. Highlight the words to omit and select a clip. With Anki and AnkiConnect, save to a disposable collection. Repeat with the same phrase, gap and deck but a different clip. The same note should gain the additional clip. Saving may create note types or add fields.

Code and data

Flib-club is a GPLv3 fork of Yomitan. It retains hover lookup, dictionary import, the settings framework and basic Anki support. For the new player see flib-youtube/src/, vendor/flib-site/ and ext/js/background/flib-youtube-proxy.js. For paired lessons see ext/js/data/flib-dictionary-provisioning.js and ext/js/display/translation-pairing.js.

The open panel requests captions by video ID and keeps automatic playback error reports on the device. Translate consumes key allowance and shares the resulting Russian lines and timestamps. The websiteActivity declaration covers lookups and translation reveals on Flib route pages outside private windows. See PRIVACY.md.

Rebuild on Linux from flib-club-0.8.0-source.zip, in flib-club-0.8.0/ (Node 26.1.0, npm 11.14.1)
npm ci
npm run license-report:html
npm run build -- --target firefox --version 0.8.0.0
Compare the contents of builds/yomitan-firefox.zip with the submitted files. The source archive omits internal handoff notes.
```

## Reference for maintainers

```text
DATA
Declared in data_collection_permissions: websiteContent (the looked-up word, its sentence and the text of the phrase window), websiteActivity (on the Flib route player page only: that a word's card was shown or its translation was opened, as route events), browsingActivity (page site and path, as tags on a saved Anki card; the route video id from the address of the Flib route player page) and authenticationInfo (the personal Flib key; the AnkiConnect key, if the user set one, to the user's Anki service). PRIVACY.md describes the requests.
- Dictionaries, downloaded as data: pub-5cf47e052a1b41d0ad8c4ddf5fc03c1e.r2.dev
- Video examples, when the user presses «Примеры» (Examples), «С учётом моих знаний» (examples ranked by known words) or «Понятные» (understandable whole videos): cache.flib.club, sends the word and the key. In the phrase window (Alt+Shift+A) the word is the selected English text, or the whole text if nothing is selected, at most 200 characters. «Понятные» also sends the ids of the YouTube videos already shown in the panel (at most 1000), then polls the job by its id and cancels it (DELETE) when the user presses «Отменить», closes the panel or the 75-second client limit passes. The server takes the known words from the route profile of this key on its own side; the extension does not send them. For film examples the word list (words and language, no key) is uploaded to a temporary storage link the server returns; the film clips are then downloaded from cache.flib.club
- Key rights and usage, only with a personal key: GET /v1/me/access at the configured Flib server (default cache.flib.club), sends only the key, in the Authorization header. When the settings page opens, on «Refresh» («Обновить»), after the key or the address is saved, and when the user returns to the settings tab or window and the key or the address has changed meanwhile. No timer, the answer is not stored. The server counts it as activity of the key
- Part of speech and sentence translation, when the user presses «?» in the card: cache.flib.club, sends the word, its sentence and the key; the server asks OpenAI. The sentence and its Russian translation are stored locally in the extension's IndexedDB (last 2000 texts, nothing for private windows), removed with the extension or its data
- Phrase translation, when the user presses «?» in the phrase window (Alt+Shift+A): the same server, sends the whole English text of the window (at most 1000 characters, a longer one is not sent) and the key; the server asks OpenAI. The phrase and its translation go to the same local store, but not from private windows, nested cards or the extension's own pages
- Card enrichment, when the user adds a new word card (note type «Yomitan Card Type») with «В Anki», there is a key and the option is on (default): cache.flib.club, sends the word, the example sentence, the translation and the generated sentences (for audio) and the key; the server asks OpenAI (examples, synonyms, the phrase card) and ElevenLabs (audio); results go into the user's Anki (the note and, if enabled, a ReverseDeck and a Phrases note)
- Phrase saving, when the user presses «В Anki» in the phrase window, a new note is added, the same option is on and there is a key: the same server, sends the phrase (for audio), the phrase with a pause instead of its blank if there is one (for audio), and the phrase once more if its translation is empty and not in the local store, with the key; the server asks ElevenLabs and OpenAI; results go into that note, the translation also into the local store as above. Nothing is sent for a phrase longer than 1000 characters
- Route events, recorded only on the route player page of flib.club / flibooster.ru (https, /player with an rp parameter), never in private windows; queued ones may be sent later, only with a personal key: the configured Flib server (default cache.flib.club), GET /v1/route/state then POST /v1/route/external-events. Sends the route video id (rp) of the tab at the moment of the event, the looked-up word in dictionary form, the event type (hint_requested when the card shows a word, translation_opened when the user opens a blurred translation), the event time and the key; the event also carries a random event_id and the constant subs_source, and the batch carries the route_id from /v1/route/state. Not the page address, title or text, and nothing about the page open when a queued event is sent. Nested cards record nothing. Purpose: the user's route counts the looked-up words. Local queue in IndexedDB: at most 300 unsent events, events older than 7 days deleted when a new one is recorded and before each send attempt, the same word/type/video recorded at most once in 12 hours. Without a key the events stay local. A local log of looked-up words with page addresses from versions before this one is deleted when the extension starts; it never left the computer.
- Local service on the user's computer: 127.0.0.1:8777 and 127.0.0.1:8765. When a card is shown it receives the first field of the card that would be created (the word by default), the tags from the settings, the deck and the note type; on a save, the card fields (the word, its definitions and sentence and so on) and page-address tags; for «Проверить текст», the copied text or phrase and the words marked as known. The AnkiConnect key, if the user set one, goes with every AnkiConnect request. The extension also checks who answers at these addresses: at start, when settings change and during use
- Changes in Anki without a save, only while Anki itself is open: when a word card is shown or the phrase window is opened and the card settings use the type «Yomitan Card Type» (default), once per Anki address, the extension reads the note types, creates the deck «Flibooster» and the types «Yomitan Card Type», «ReverseDeck» and «Phrases» if they are missing and adds missing fields to the first two. At start, after settings change, when Anki is found again and when examples are requested through Flibooster it adds the missing fields data and flib_media to «Yomitan Card Type» or corrects the letter case of flib_media. AnkiWeb asks for a full sync after a field is added or renamed. Templates and CSS of existing types are not changed by this. With Anki closed nothing of this is written: the requests carry X-Anki-No-Fallback: 1 (Flibooster older than 1.0.108 may ignore it)
- Phrase window and Anki: the phrase window asks the same local service whether the phrase is there (when it opens and when its text or selection changes) and reads the notes found. «В Anki» there reads the fields, template and CSS of the note type Phrases and writes a Phrases note (phrase, blank, translation, ticked videos with their files, audio, tags); it creates the type and the deck if they are missing, adds the field flib_media to an older type (AnkiWeb then asks once for a full sync) and replaces its template and CSS only when they are unedited versions of ours or were left without working templates by Flibooster. These requests carry X-Anki-No-Fallback: 1, so that nothing is saved with Anki closed (the press then asks the user to open Anki); Flibooster older than 1.0.108 may ignore it and write to the local collection itself. Word cards do not carry it: with Anki closed a running Flibooster writes them to the local collection
- Pronunciation, when the user plays or saves audio or has turned on automatic playback: englishclass101.com, wikimedia.org; audio sources that the user adds get the word, its reading and the language, as their address asks
- Dictionaries that the user imports or updates: the address the user chose or typed, a plain download
- Google Fonts, requested by Anki and not by the extension: the CSS of the note types that the extension installs («Yomitan Card Type», «ReverseDeck», «Phrases») has @import of fonts.googleapis.com, which names the font host. Google gets the IP address when Anki, or any program, shows such a card
- YouTube thumbnails and embedded player for examples: i.ytimg.com, youtube-nocookie.com (and the other Google servers its player uses), youtube.com (links, on a click); the extension sets the Referer https://flib.club/ on its own embedded player (declarativeNetRequest)
- A YouTube example the user ticks and saves to Anki (also from «Понятные») is stored in the Anki field flib_media as an iframe https://www.youtube-nocookie.com/embed/<id>?start=<s>[&end=<s>]&rel=0 (lazy, no autoplay) with a plain https://www.youtube.com/watch link under it. Anki, or any program that shows the note, and not the extension, contacts YouTube (youtube-nocookie.com and the other Google servers its player uses) when it shows the side of the card with that field (the answer side in the Flib template) or opens the note in its editor or preview: YouTube gets the video id, the start/end second and the IP address, the video plays after a click, and the referrer is at most the origin of the page that shows the card (referrerpolicy strict-origin-when-cross-origin; desktop Anki: its local http://127.0.0.1:<port>/). None of this happens for examples that were not saved
- «Открыть в плеере»: a link https://flib.club/player?v=<video id>[&t=<start second>], opened in a new tab only on a click (noopener noreferrer); no key in the link; flib.club gets the IP address and its own cookies, as on any visit
- What the Flib server may keep: the search texts of «Понятные» with the job; for «Примеры» that failed or found nothing that can be shown, the word or text (and the first characters of the key) in its log; the audio made for cards with the first 120 characters of its text
No analytics, no remote code. Route events are a feature of the user's Flib route, not analytics: they are recorded only on the route player page; queued ones may be sent later, only with the user's key.
A page that opens popup.html in its own frame cannot fill it: content in the address is ignored, the popup accepts content only from the extension, and nothing in it can be pressed before that.

YOUTUBE SUBTITLE PANEL (enabled by default, initially hidden, Settings → YouTube)
- What it does: under the player on https://www.youtube.com/watch pages it shows the subtitle panel of flib.club (a copy of the public player code), after the user presses the panel button in the extension popup. With the player feature off, no script or style of it is registered or injected, and nothing is sent.
- Where the code is: the built files are lib/flib-youtube/{panel,bridge,keys}.js and panel.css. Sources: vendor/flib-site/ (the public panel code, byte-for-byte copy of flib.club at commit 8799b6c6f30a155f6af8ee1251a8fb156ea6d8ab, checked by vendor/flib-site/SOURCE.json and `node dev/flib-site-sync.js --check`) and flib-youtube/ (our layer). Build: `npm run build:libs` (dev/build-flib-youtube.js; part of `npm run build`), see BUILDING.md.
- Why there is a script in the MAIN world (lib/flib-youtube/bridge.js, source flib-youtube/src/bridge/main-world.ts): the isolated world cannot reach the player API object YouTube puts on the #movie_player element. The script reads from it the playback time, the state (playing, paused, an advertisement showing), the rate, the volume and errors, posts them to the extension's script by window.postMessage, and runs a fixed list of commands from it (play, pause, seek, rate, volume, mute, captions off and on). It reads the player only while the panel is shown (idle otherwise) and ends when the player feature is switched off. It does not read or change other page data, and it makes no network requests.
- Why keys.js runs at document_start in the isolated world (source flib-youtube/src/keys.ts): it adds one window-capture key listener that must come before the listeners of YouTube's own page, so that Space, arrows and the panel's other keys do not also trigger YouTube's player while the panel is shown. It passes every key through until the panel is shown.
- Registration: the background registers the three scripts with scripting.registerContentScripts for https://www.youtube.com/* only while the player feature is on, and removes them when it is turned off.
- Background proxy: the panel's fetch and storage calls go to the background (ext/js/background/flib-youtube-proxy.js and flib-youtube-storage.js). Both work only while the player feature is on, and accept messages only from tabs whose origin is exactly https://www.youtube.com. Storage takes only keys with the prefix flibYt: in chrome.storage.local; nothing is written to the storage of youtube.com. Fetch goes only to https://flib.club, only to /api/youtube/subtitles, /api/examples, /api/feedback/video and /api/session, with credentials: 'omit'; any other path gets 403 without a request, /api/video/* gets 404 and analytics (/api/telemetry/events, sendBeacon) gets 204, both without a request. /api/feedback/video is limited to 5 requests per minute per tab (429 without a request beyond that).
- The panel requests subtitles by video ID and examples by selected word. The background proxy accepts only explicit like, dislike and flag votes for /api/feedback/video. It handles automatic playback error reports locally. See PRIVACY.md for the vote metadata.
- Translate and My route use a separate authenticated gateway. Translate sends the requested lines through Flib to OpenAI with the personal key. Successful translations may be contributed to the shared subtitle database (Russian text, video ID, line numbers and timestamps). My route requests route state with the key. Only the current route video ID is exposed to the YouTube tab. See PRIVACY.md.
- Fonts are embedded in the package and installed at run time from the extension's own URLs (web_accessible_resources for https://www.youtube.com/*).
LINT WARNINGS (addons-linter)
- lib/handlebars.js, lib/linkedom.js, lib/z-worker.js: third-party libraries.
- handlebars Function constructor: the extension CSP has no 'unsafe-eval'.
- js/app/content-script-wrapper.js, js/comm/yomitan-api.js, js/background/offscreen-proxy.js: code from Yomitan. offscreen-proxy.js does not use the offscreen API in the Firefox build.
- js/display/video-examples-modal.js win.document.write: added by this fork. The HTML is a static string plus one clip URL that is HTML-escaped before insertion. Captions are added later through DOM methods.
```

## Version notes

**EN**

```text
Changes since 0.4.2

Practise listening directly on YouTube. Choose a sentence on the timeline and loop it while you listen. Try “turn down” in English pitfalls to compare two meanings in two recordings.

On YouTube

Open a video and use the panel button in the extension menu. When Flib has subtitles for the video, the lines appear over the picture in sync with the speech. The timeline sits below the video. Jump back to a line or use A–B repeat to practise a passage. The Flib-club player is enabled by default. Under Flib-club → YouTube you can turn it off, choose a theme or change the shortcuts.

The open panel sends the video ID to flib.club for subtitles and keeps automatic playback error reports on the device. If you click Translate, Flib sends the selected lines to OpenAI using your key allowance. The Russian translations and timestamps are added to a shared subtitle database for other users. This command requires a personal Flib key.

English pitfalls adds bilingual explanations for easily confused words and phrases. Linked examples open the same moment in a video from either column. The new source downloads automatically, works without a key and has a per-profile switch. The Translation control remains visible alongside the open Examples panel on narrow screens.

You can now check a word’s part of speech, translate a sentence and find videos based on the words you know. The phrase window (Alt+Shift+A) lets you choose a gap and save selected videos to Anki. Adding a field to an older note type may trigger a full AnkiWeb sync. The interface is available in English and Russian.

Server-based video search in the dictionary popup, contextual translation and card enrichment use a personal key. Some require paid access. Opening Settings checks the key’s access and usage. With a key, optional card enrichment is on by default and uses OpenAI for text and ElevenLabs for audio via Flib.

Firefox now lists websiteActivity. On Flib route player pages outside private windows, the extension records definition views and translation reveals. With a key, it sends the word, event type, time and video and route identifiers to Flib to personalize your route. Queued events can be sent later.
```

**RU**

```text
Что изменилось с версии 0.4.2

Теперь можно тренировать слух прямо на YouTube. Выберите реплику на шкале и включите повтор. В «Ловушках английского» найдите turn down, чтобы сравнить два значения по двум записям.

На странице YouTube

Откройте видео и нажмите кнопку панели в меню расширения. Если у Flib есть субтитры для этого ролика, реплики появятся поверх видео, а под ним — шкала времени. Вернитесь к нужной строке или отметьте начало и конец отрывка для повтора A–B. Плеер Flib-club включён по умолчанию. В настройках Flib-club → YouTube можно отключить его, выбрать тему и изменить клавиши.

Для загрузки субтитров открытая панель передаёт flib.club идентификатор видео. Отчёты об ошибках воспроизведения остаются на устройстве. Если нажать «Перевести», текст выбранных строк передаётся через Flib в OpenAI с использованием вашего лимита. Русский перевод с отметками времени попадает в общую базу субтитров и становится доступен другим пользователям. Для этой команды нужен личный ключ Flib.

Ловушки английского
Почему actually переводится как «на самом деле»? Почему в turn down an offer и turn down the heat один и тот же глагол переводится по-разному? В карточке теперь есть разборы таких слов и выражений на двух языках. У примеров со ссылкой можно открыть нужный момент видео из обеих колонок.

Словарь загружается автоматически и работает без ключа. Его можно отключить для текущего профиля или обновить отдельно в разделе «Словари Flib». Когда открыты «Примеры», кнопка «Перевод» остаётся видна и в узком окне.

Слова в контексте
• Кнопка «?» определяет часть речи и переводит предложение. Перевод сохраняется на устройстве вне приватных окон.
• По выделенному тексту Alt+Shift+A открывает окно фразы. Там можно перевести фразу и подобрать видео.
• «С учётом моих знаний» и «Понятные» помогают найти отрывки и целые видео по знакомым словам из вашего маршрута Flib. На превью видно, насколько вам понятен отрывок или весь ролик.
• Интерфейс доступен на русском и английском. В разделе «Ключ и права» видны доступные функции и расход лимитов.

Карточки Anki
• Отметьте видео и выделите часть фразы, которую хотите вспомнить. В Anki она станет пропуском. Если в этой колоде уже есть фраза с тем же пропуском, выбранные видео добавятся к существующей заметке.
• Можно добавлять примеры, синонимы и озвучку, создавать обратные карточки и карточки с пропусками.
• При открытой Anki расширение может создать колоду и типы заметок, добавить недостающие поля. После этого AnkiWeb может попросить полную синхронизацию.

Доступ и данные
Для онлайн-поиска Flib, перевода и дополнения карточек нужен личный ключ. Часть функций платная. Если ключ сохранён, при открытии настроек расширение запрашивает права и расход лимитов. Дополнение карточек включено по умолчанию. Его можно отключить. Для генерации и озвучки текст передаётся через Flib в OpenAI и ElevenLabs.

Новая категория данных Firefox websiteActivity относится к плееру маршрута на flib.club и flibooster.ru. Вне приватных окон расширение отмечает показ определения и раскрытие перевода. С личным ключом оно передаёт в Flib слово, тип события, время и идентификаторы видео и маршрута, чтобы учесть эти слова при подборе видео. События из очереди могут отправляться позже.
```

## Earlier versions

Before v0.4.2 the add-on was self-distributed (unlisted) and updated through
`update_url`. Existing copies move to AMO as described in
[releasing.md](development/releasing.md#firefox-xpi).
