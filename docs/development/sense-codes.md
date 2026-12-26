# Meaning codes: rules for the writer

A dictionary article can have many meanings. If you know which one is used at a place of a page, put a tag around the
expression. The extension's card then shows that meaning first, with the note "In this place".

```html
<p>
  Today I show how to <span data-flib-sense="f3251.1">match her energy</span> at
  work.
</p>
```

The **writer** is whoever makes the page: the site, or a script that prepares its text. The **reader** is the
extension, version 0.9.0 or later. The text can be anything: subtitles, the text under a video, an article.

## Rules

1. **Tag it only when you are sure.** Without a tag the card opens as usual. A wrong code misleads the student.
2. **Take codes from the registry, never invent them.** Use only meanings with `status: "active"`.
3. **The tag starts exactly at the first word of the expression.** It may hold the whole expression or only that word.
   "I'm almost done" (be done) starts at "I'm". The card for an expression opens from its first word.
4. **Any tag will do**: `span`, `a`, `b`. The code goes into the attribute `data-flib-sense`. Classes are yours: the
   extension does not read them.
5. **Do not change the text itself.** The tag adds no spaces or characters.
6. **Run the checker before you publish.** The extension ignores bad codes silently.

## The code

`f<article>.<meaning>`, for example `f3251.1`. It is a string: `f9645.1` and `f9645.10` are different meanings.

- The registry is `/mnt/ssd/dict-stage/additions/sense-registry.jsonl`, one JSON object per line: `code`, `expression`,
  `status`, `en`, `ru`, `into`. Read it, never edit it by hand.
- The number is permanent. It is not the position of the meaning in the article.
- `status: "closed"`: the meaning was removed. If `into` names other codes, use those that are active; otherwise put no
  tag.
- `f<article>.0` means "these words stand together here, but they are not this expression". The card says so.
- Several codes, separated by spaces, at most 8: `data-flib-sense="f2989.1 f2989.2"`. Use it when two meanings fit, or
  when two expressions start at the same word.
- With one tag inside another, the inner one counts for its words.
- A code that the student's dictionary does not have does nothing.

## If the page changes its text by itself

Set the attribute in every state in which the word is drawn (blurred, revealed, highlighted). When the line changes,
the old tag must go together with the old words.

## The checker

```bash
npm run senses:check -- page.html /mnt/ssd/dict-stage/additions/sense-registry.jsonl
```

It prints the words of every tag with the article they lead to, for reading by eye:

```text
match her energy -> f3251.1 match someone's energy
```

It reports codes that are wrong, closed or missing, and empty tags. It cannot tell whether the meaning is the right one.

## Pages that are not ours

Tags work only on pages whose HTML we make. On YouTube's own page nobody can add them.
