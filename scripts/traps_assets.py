"""Build or validate the bilingual dictionaries for the traps-only R2 prefix."""
import datetime
import hashlib
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

LANGUAGES = ('en', 'ru')
BANK = 'term_bank_1.json'


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def index(lang, revision):
    meta = dict(title=f'flibooster-traps-{lang}', revision=revision, format=3,
                sourceLanguage='en', targetLanguage=lang, author='Flib-club')
    if lang == 'en':
        meta['sequenced'] = True
    return meta


def inflection_rule(word, pos):
    if pos == 'v' and ' ' in word:
        return 'v_phr'
    return pos if pos in ('n', 'v', 'adj', 'adv') else ''


def check_text_only(value):
    if isinstance(value, list):
        for child in value:
            check_text_only(child)
    elif isinstance(value, dict):
        if value.get('type') == 'image' or value.get('tag') == 'img':
            raise ValueError('Images are unavailable in text-only dictionaries')
        for child in value.values():
            check_text_only(child)


def validate(banks):
    """Only public glossary fields participate in the fingerprint."""
    keys = []
    for rows in banks:
        seen_ids, seen_words, pairs = set(), set(), []
        for word, reading, pos, rules, score, glossary, stamp, tags in rows:
            if type(stamp) is not int or not 0 < stamp < 2**53 or stamp in seen_ids:
                raise ValueError('Invalid or duplicate stamp')
            if not isinstance(word, str) or not word.strip() or word.casefold() in seen_words:
                raise ValueError('Empty or duplicate expression')
            if not isinstance(pos, str) or not pos or not isinstance(glossary, list) or not glossary:
                raise ValueError('Missing POS or glossary')
            if (reading, rules, score, tags) != ('', inflection_rule(word, pos), 0, ''):
                raise ValueError('Unexpected term metadata')
            check_text_only(glossary)
            seen_ids.add(stamp)
            seen_words.add(word.casefold())
            pairs.append((stamp, word, pos))
        keys.append(pairs)
    if not keys[0] or keys[0] != keys[1]:
        raise ValueError('Different or empty dictionary halves')
    # Use the same draft-07 schema and AJV dependency as the extension importer.
    # Validate during both build and publication, before any R2 write.
    subprocess.run(['node', '--input-type=module', '-e', """
        import {readFileSync} from 'node:fs';
        import {createJsonSchema} from './dev/schema-validate.js';
        const schema = JSON.parse(readFileSync('ext/data/schemas/dictionary-term-bank-v3-schema.json', 'utf8'));
        const validator = createJsonSchema('ajv', schema);
        for (const bank of JSON.parse(readFileSync(0, 'utf8'))) { validator.validate(bank); }
    """], input=encoded(banks), cwd=Path(__file__).resolve().parents[1], check=True)
    return 'traps-' + hashlib.sha256(encoded(banks)).hexdigest()[:16]


def build(source, output):
    with open(source, encoding='utf-8') as stream:
        rows = [json.loads(line) for line in stream]
    banks = [[[r['expression'], '', r['pos'], inflection_rule(r['expression'], r['pos']), 0, r[lang], r['id'], ''] for r in rows] for lang in LANGUAGES]
    revision = validate(banks)
    root = Path(output)
    root.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp) / revision
        stage.mkdir()
        for lang, terms in zip(LANGUAGES, banks):
            meta = index(lang, revision)
            with zipfile.ZipFile(stage / (meta['title'] + '.zip'), 'w') as z:
                for name, data in [('index.json', meta), (BANK, terms)]:
                    z.writestr(zipfile.ZipInfo(name), encoded(data), compress_type=zipfile.ZIP_DEFLATED)
        if (root / revision).exists():
            for archive in stage.iterdir():
                if (root / revision / archive.name).read_bytes() != archive.read_bytes():
                    raise ValueError('Refusing to overwrite different artifacts')
        else:
            stage.rename(root / revision)
    print(revision)


def manifest(folder, revision, base):
    entries, banks = [], []
    for lang in LANGUAGES:
        meta = index(lang, revision)
        name = meta['title'] + '.zip'
        path = Path(folder) / name
        with zipfile.ZipFile(path) as z:
            if any(i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) for i in z.infolist()):
                raise ValueError(f'Unsupported ZIP compression in {name}')
            if sorted(z.namelist()) != ['index.json', BANK] or z.read('index.json') != encoded(meta):
                raise ValueError(f'Wrong archive contents or revision in {name}')
            raw = z.read(BANK)
            bank = json.loads(raw.decode('utf-8'))
            if raw != encoded(bank):
                raise ValueError(f'Noncanonical term bank in {name}')
            banks.append(bank)
        content = path.read_bytes()
        entries.append(dict(title=meta['title'], file=name, size=len(content),
                            sha256=hashlib.sha256(content).hexdigest(),
                            url=f'{base.rstrip("/")}/dictionaries/traps/{revision}/{name}'))
    if validate(banks) != revision:
        raise ValueError('The term banks do not match the release tag')
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
    print(json.dumps(dict(schema=1, revision=revision, published_at=now, dictionaries=entries), indent=2))


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == 'build':
        build(*sys.argv[2:])
    elif len(sys.argv) == 5 and sys.argv[1] == 'manifest':
        manifest(*sys.argv[2:])
    else:
        sys.exit('Use build <traps.jsonl> <out> or manifest <assets> <tag> <base-url>')
