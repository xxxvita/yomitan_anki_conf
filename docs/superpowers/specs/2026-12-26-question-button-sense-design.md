# «?» button: translation from GPT, meaning from Tolmach

Status: agreed with the labelling session and the gateway session, 2026-12-26; extension side written on `feat/youtube-stream-captions`. The only source of truth for the request and the answer.
Tolmach = our own model that picks a dictionary meaning for a place in a text. Its server side: `~/Work/flibooster-product/senses/live-sense/DESIGN.md`.

## 0. Owner decisions (2026-12-26)

1. The meaning is asked for only when the user presses «?». Nothing is sent on hover, typing or card opening.
2. Any user with a key gets it, a trial key too.
3. GPT gives only the translation. Tolmach gives the code of the meaning, the code that stands in our dictionary, and its confidence.
4. The two are independent: when GPT is unavailable, Tolmach still works, and the other way round.
5. Only for expressions with several meanings.
6. Tolmach gets the nearest words on the left and on the right.
7. GPT is not a fallback for meanings.

## 1. Two requests, not one

One press starts two requests at the same time. Each one shows its result when it arrives and fails alone.

|                       | Translation                                 | Meaning                                   |
| --------------------- | ------------------------------------------- | ----------------------------------------- |
| Extension message     | `flibPosDetect` (exists)                    | `flibSenseResolve` (new)                  |
| Gateway               | `POST /v1/openai/chat/completions` (exists) | `POST /v1/sense/resolve` (new)            |
| Done by               | GPT                                         | Tolmach                                   |
| Allowance             | ChatGPT allowance of the key                | its own rate limit, never the ChatGPT one |
| Client gives up after | as now                                      | 3 s                                       |

Rejected: one combined server method. The answer would wait for the slower half (GPT), and half-failures would need their own format.
Rejected: the client sends the meanings of the open article. Measured by the labelling session: 69 % right on article meanings, 95 % on Tolmach's own lists.

## 2. Request `POST /v1/sense/resolve`

`Authorization: Bearer <key>`, JSON, at most 4096 BYTES of UTF-8 for the whole body (the client measures and shortens the text around first):

```json
{
  "v": 1,
  "expression": "hook up with",
  "segments": [
    ["So I can ", 0],
    ["hook", 1],
    [" you ", 0],
    ["up with", 1],
    [" a phone. It is brand new", 0]
  ]
}
```

- `expression`: headword of the selected article, as in the dictionary. The server compares normalized forms (case, `one's` / `someone's` / `your`, `?` and `!`).
- `segments`: the text cut into pieces; 1 = words of the expression. Joined, they are the plain text. No brackets to escape and no offsets, whose unit (bytes, UTF-16, code points) would differ between JS and Go. The server turns them into the form the model was trained on.
- Text = the sentence + up to 200 characters on each side, cut at whole words. If the sentence alone is longer than 600 characters, 300 on each side of the expression.
- Not sent: page address, title, video id, anything about the user except the key.

## 3. Answer

```json
{
  "v": 1,
  "status": "sense",
  "codes": ["f4346.1"],
  "confidence": 96,
  "level": "sure"
}
```

| `status`             | Meaning                                               | The card                                                                             |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `sense`              | meaning found                                         | by `level`, below                                                                    |
| `not_expression`     | the words only stand side by side                     | small note «Здесь это не выражение» (exists: `sense.notExpression`), order unchanged |
| `unsure`             | below the lower threshold, or the meaning has no code | «Значение не определено» in the button's hint                                        |
| `unknown_expression` | not in Tolmach's lists                                | same as `unsure`                                                                     |

- `level` is decided by the SERVER, so thresholds change without a new extension: `sure` → the meaning goes first with the label «Здесь» (as marked pages do); `likely` → it stays in its place with the label «Похоже, здесь». Thresholds are set per level from a measurement, not by taste.
- `confidence` 0–100. Reader: the tooltip of the label, «Толмач уверен на 96 %».
- `codes`: 1–4, active codes only (a closed code is resolved through `into` on the server). The extension ignores codes that are not in the open card; if none is there, it acts as for `unsure`.
- `model` and `dict_ver` are NOT in the answer: the client has no use for them. They go into the server's counters.
- `unsure` and `unknown_expression` carry no `confidence` and no `level`. An unknown `status` counts as `unsure`, an unknown `level` as `likely`.
- Errors: 400, 401/403 (plain text), 404 = switched off on the server, 413, 429 = the key's own limit (20 a minute, 500 a day UTC; never repeated by itself), 503 = busy or down, with `Retry-After`. For the card all of them are «Значение не определено».
- Levels: `sure` ≥ 90, `likely` 70–89, `not_expression` only ≥ 90 and only when the article has no such literal meaning. A literal meaning that the article does have is answered with its code, always as `likely`. Accuracy by a blind independent judge (Sonnet, 130 random places, two or more meanings in the article): `sure` 71 of 77, `likely` 10 of 16, `not_expression` 17 of 18. The earlier 94–98 % were measured against Opus on Tolmach's own lists and did not see this class of errors. Books and web pages are not measured.

## 4. When the extension asks Tolmach

All of these: a key is set; the card is not nested and has a sentence; the page has not marked the word itself (`data-flib-sense`); the articles of the selected headword hold two or more different codes (`data-sc-sense`). Otherwise only the translation is asked, as today.

## 5. What the user sees

| GPT                                    | Tolmach            | Result                                                             |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| ok                                     | ok                 | translation strip + marked meaning                                 |
| ok                                     | fails, or 3 s pass | translation strip; hint «Значение не определено»; no red mark      |
| fails                                  | ok                 | marked meaning; hint says why there is no translation; no red mark |
| fails                                  | fails              | the present error                                                  |
| not needed (translation already shown) | asked              | only the meaning is asked                                          |

⚠️ Found in the code: when the translation comes from the local cache, the button is switched off (`_getButtonState` → `translated`). It must stay on until the meaning has been asked too, or Tolmach is unreachable for every cached sentence.
⚠️ GPT also answers with a part of speech, and `_apply(pos)` jumps to an article. Once Tolmach has given a code, that code decides where the card stands, whichever answer comes first. The part of speech moves the card only when Tolmach was not asked or found nothing.
⚠️ `markSenseHere` runs while the card is drawn; here codes come later. It needs a variant that first removes earlier marks, and it must not reorder nodes (the translation column pairs meanings by order).
⚠️ An answer for a card that has changed or closed is dropped (`_requestId`, as now).

## 6. Words on the left and right

| Place                                          | Source                                                                                          | State                                                                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary page                                  | text around the sentence, same block or neighbouring paragraphs; no menus, buttons, hidden text | new code beside the sentence extraction                                                                                                                                                |
| Our YouTube panel                              | neighbouring subtitle lines                                                                     | the page holds only the current line: the content script fires `flib-text-around` on the word, the panel answers with the attributes `data-flib-before`, `data-flib-after` on the line |
| flib.club player                               | the same attributes, set by the site                                                            | not written on the site yet                                                                                                                                                            |
| YouTube's own captions, dictionary search page | nothing beyond the sentence                                                                     | sides stay empty                                                                                                                                                                       |

The text around stays in the card's memory and leaves the browser only after the press.

## 7. State (all of it)

| State                                            | Where                                                | Written                              | Read              | Lives     |
| ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------ | ----------------- | --------- |
| text around the sentence                         | `history.state` of the card                          | `frontend.js` on lookup              | the press         | the card  |
| meaning answers                                  | `Map` in `DisplayPosHint`, key = headword + segments | after an answer (not after an error) | the next press    | the popup |
| button state: translation and meaning separately | `DisplayPosHint`                                     | press, answers, card change          | `_getButtonState` | the card  |
| mark on a meaning                                | card DOM                                             | new mark function                    | user              | the card  |
| server memory of answers, counters               | see DESIGN.md                                        | server                               | server            | server    |

The extension itself writes nothing new to disk. The text around stands in the card's `history.state`, beside the sentence, and a browser may keep that in its own session file.

Audit 2026-12-26 (independent, six HIGH, all fixed with a test each): the meaning waited for GPT; a failed Tolmach blocked the part of speech; a second press moved the card off the meaning; the mark could go to another expression after the user moved on; an emoji before the word switched the feature off (offsets are in code points); a one-word cue elsewhere in the video gave wrong neighbours. Also: `flib-text-around` is fired only on YouTube, and nothing is read around a word inside an input or an editor.

## 8. Edge cases (tests)

1. Translation from cache, meaning not asked: the button works and asks only Tolmach.
2. GPT answers first, then Tolmach, and the reverse: same final card.
3. Tolmach answers after 3 s, or after the card changed: ignored.
4. No code from the answer is in the card (older dictionary).
5. The expression occurs twice in the sentence: the place under the mouse is marked, by `sentence.offset`.
6. A gap: «hook you up with» gives two marked pieces.
7. The text itself contains `[[`, quotes, emoji, a line break.
8. Key missing or rejected: one message, not two.
9. 429 from Tolmach only: translation is shown; the next press may ask again.
10. One meaning, nested card, phrase window, private window: no Tolmach request (private window: asked, nothing stored).
11. Double press: one pair of requests.
12. Translation column on and off: numbers and pairs do not move.

## 9. Privacy

PRIVACY.md, both languages, in the «?» paragraph: the text also goes to the Flib server's own model, with up to 200 characters on each side; the server does not store the text or write it to logs; this part does not go to OpenAI. No new browser permission. Store requirements to be checked on their pages before release.

## 10. Open

- Closed: text form (the server builds it from `segments`); accuracy by characters on each side: 0 → 84.4 %, 50 → 94.9, 100 → 95.0, 200 → 95.1.
- The gateway method: session turmalin-getaway-fd; the model service: the labelling session. Each installs its part with the owner's word given in its own session.
- OQ-3: which release. Proposed: 0.9.1, together with the player captions, because both touch the panel.

## 11. Live answers, 2026-12-26

Six bodies recorded from the real card were sent to the live method by the gateway session and given back to the card with the same delay: 0.5–1.1 s from the press to the mark. Five were right. Wrong: "Could I speak to the manager" → `not_expression`, 99, although the dictionary has that meaning since 24.12 (f11453.4); it was a whole class (1,632 of 2,979 expressions checked again) and is fixed on the server the same day. "Why are you up" opens "are": there is no hidden row `be * up`, it would also catch "is coming up". After the fix all six are right.

The extension against the live server itself, same day, with a temporary test key (`check/check-live-direct.mjs`, every request except `/v1/sense/resolve` blocked, so GPT counts as unavailable): the same six bodies all right in 0.27–0.5 s (the server had seen them before); six new sentences took 0.7–1.2 s, five got the right meaning, and "I have not seen you in a while" came back `unsure`, so nothing was marked, although f10004.2 fits.

Every insertion of meanings into the dictionary needs a rebuild of Tolmach's package: tell the labelling session.
