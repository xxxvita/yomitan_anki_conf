# Meaning codes: rules for the writer

A dictionary article can have many meanings. If you know which meaning a word has at one place of a page, tell the
extension. Its card then puts that meaning first with the note "In this place".

The **writer** is whoever produces this data: the site, a server that returns it for a video, or a labelling script.
The **reader** is the extension, version 0.9.0 or later. The text can be anything: subtitles, a video description, an
article. The reader looks only at the word under the mouse, sends nothing anywhere, and never changes the page.

## The five rules

1. **Say it only when you are sure.** With no code the card opens as usual. A wrong code misleads the student.
2. **Take codes from the registry, never invent them.** Use the meaning's `code` with `status: "active"`.
3. **The code belongs to the first word of the expression as it stands in the text.** "match her energy" → on
   "match"; "I'm almost done" → on "I'm". The card for the whole expression opens from that word only.
4. **Copy the text letter for letter from the page**, after all changes the site makes to it.
5. **Run the checker before you publish the data.** The extension drops bad items silently.

## The code

`f<article>.<meaning>`, for example `f3251.1`. It is a string: `f9645.1` and `f9645.10` are different meanings.

- The registry is `/mnt/ssd/dict-stage/additions/sense-registry.jsonl`, one JSON object per line: `code`, `expression`,
  `status`, `en`, `ru`, `into`. Read it, never edit it by hand.
- The number is permanent. It is not the position of the meaning in the article.
- `status: "closed"`: the meaning was removed. If `into` names other codes, use those that are active; otherwise give
  no code.
- `f<article>.0` means "these words stand together here, but they are not this expression". The card says so.
- Several codes for one word are allowed, at most 8: two meanings that both fit, or two expressions that start on the
  same word.
- A code that the student's dictionary does not have does nothing.

## Way 1: a label on the word

Use it when you render the words yourself (subtitles, a transcript).

```html
<span data-flib-sense="f3251.1">match</span> <span>her</span>
<span>energy</span>
```

- Separate several codes with spaces: `data-flib-sense="f3251.1 f9645.3"`.
- Set it in every state in which the word is drawn: blurred, revealed, highlighted.
- When the line changes, the old label must go together with the old word.
- If a word has both a label and a list item, the label wins.

## Way 2: a list for plain text

Use it when the words are not wrapped in elements. Put the list into the same document (the same frame) as the text.
It is data, not a program, and it is read again each time a card opens, so you may replace it when the video changes.

<!-- example-list -->

```json
{
  "items": [
    { "quote": "how to match her energy", "at": 7, "codes": ["f3251.1"] },
    {
      "quote": "then get the kitchen done",
      "at": 5,
      "codes": ["f2989.1"]
    },
    { "quote": "Check out the new menu", "at": 0, "codes": ["f9645.3"] }
  ]
}
```

It fits this text:

<!-- example-text -->

```text
Today I show how to match her energy at work.
We talk, then get the kitchen done before dinner.
Check out the new menu below!
```

On the page:

```html
<script type="application/json" data-flib-senses>
  {"items": [...]}
</script>
```

| Field   | Rule                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------ |
| `quote` | A piece of the visible text, 8 to 300 characters, with the word inside. It starts and ends at whole words    |
| `at`    | Position in `quote` where the word starts, counted from 0 in JavaScript string units (an emoji is usually 2) |
| `codes` | 1 to 8 codes                                                                                                 |

### How to choose the quote

- Take the whole expression and 2 or 3 words on each side. Stay inside one line or paragraph.
- **The quote must fit one place only.** If it fits two, make it longer until it does not. The code would otherwise
  appear in both places.
- If the same phrase has the same meaning everywhere, still write one item per place.
- Two items must not give different codes to one word. The longer quote wins, and equal ones are joined.

Line breaks, repeated spaces, letter case and curly quotes do not matter. Every other character does: "colour" does
not match "color", and an ellipsis `…` does not match three dots.

### Limits

At most 10 lists per document, 1,000,000 characters per list, 5,000 items per list. Anything above is ignored.

In HTML write `<` inside the JSON as `\u003c`, so that a quote with `</script>` cannot end the element.

## The checker

```bash
npm run senses:check -- list.json page-text.txt /mnt/ssd/dict-stage/additions/sense-registry.jsonl
```

`page-text.txt` is the text of the page the list was made for. The checker uses the extension's own code, so what
passes here is read there. It prints each word with its expression, for reading by eye:

```text
how to [match her energy] -> f3251.1 match someone's energy
```

It reports an item the extension would drop, a quote that is not in the text or fits several places, two items that
disagree, and a code that is closed or missing. It exits with 1 if there is an error. It cannot tell whether the
meaning is the right one.

For way 1 use the same rules for codes; there is nothing to check in the text.

## What does not work yet

- **YouTube's own page** (the description under a video): nobody can put labels or a list there. The extension would
  have to ask a server for the list by video id. Neither the server's answer nor the request exists yet. The writer can
  already prepare such lists in the format above.
- A list inside a shadow root or in another frame is not read.
