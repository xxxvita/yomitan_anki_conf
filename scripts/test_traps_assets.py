"""Offline checks for the optional dictionary release artifacts."""
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

TOOL = Path(__file__).with_name('traps_assets.py')
ROW = dict(id=27, expression='actually', pos='adv', en=['in fact'], ru=['на деле'], raw_en='private')


class TrapsAssets(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / 'sample.jsonl'

    def build(self, *rows, success=True):
        self.source.write_text(''.join(json.dumps(r) + '\n' for r in rows), encoding='utf-8')
        p = subprocess.run([sys.executable, TOOL, 'build', self.source, self.root], capture_output=True, text=True)
        self.assertEqual(p.returncode == 0, success, p.stderr)
        return self.root / p.stdout.strip()

    def test_reject_duplicate_stamp_or_title_and_missing_definitions(self):
        for bad in [dict(ROW, expression='other'), dict(ROW, id=28)]:
            self.build(ROW, bad, success=False)
        for bad in [dict(ROW, ru=[]), dict(ROW, id=0)]:
            self.build(bad, success=False)

    def test_reject_malformed_glossary_even_when_revision_matches(self):
        import hashlib
        banks = [[['actually', '', 'adv', 'adv', 0, terms, 27, '']] for terms in [ROW['en'], [None]]]
        digest = hashlib.sha256(json.dumps(banks, separators=(',', ':')).encode()).hexdigest()
        tag = 'traps-' + digest[:16]
        folder = self.build(ROW)
        for lang, terms in zip(('en', 'ru'), banks):
            path = folder / f'flibooster-traps-{lang}.zip'
            with zipfile.ZipFile(path) as archive:
                index = json.loads(archive.read('index.json'))
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('index.json', json.dumps(dict(index, revision=tag), separators=(',', ':')))
                archive.writestr('term_bank_1.json', json.dumps(terms, separators=(',', ':')))
        result = subprocess.run([sys.executable, TOOL, 'manifest', folder, tag, 'https://example.org'], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, b'')

    def test_invalid_nested_content_rejected_at_build(self):
        for ru in [[None], [{'type': 'structured-content', 'content': {'tag': 'unknown'}}]]:
            self.build(dict(ROW, ru=ru), success=False)

    def test_missing_media_in_text_only_archives(self):
        for item in [{'type': 'image', 'path': 'a.png'},
                     {'type': 'structured-content', 'content': [{'tag': 'img', 'path': 'a.png'}]}]:
            with self.subTest(item=item):
                self.build(dict(ROW, en=[item]), success=False)

    def test_english_inflection_rules_in_both_archives(self):
        terms = [('professor', 'n'), ('experience', 'n'), ('turn down', 'v'),
                 ('follow', 'v'), ('actual', 'adj'), ('as if', 'phrase')]
        folder = self.build(*(dict(ROW, expression=word, pos=pos, id=i)
                              for i, (word, pos) in enumerate(terms, 1)))
        for path in folder.glob('*.zip'):
            with zipfile.ZipFile(path) as archive:
                bank = json.loads(archive.read('term_bank_1.json'))
                self.assertEqual([row[3] for row in bank], ['n', 'n', 'v_phr', 'v', 'adj', ''])

    def test_manifest_rejects_archives_incompatible_with_the_importer(self):
        folder = self.build(ROW)
        path = folder / 'flibooster-traps-en.zip'
        with zipfile.ZipFile(path) as archive:
            meta = archive.read('index.json')
            bank = archive.read('term_bank_1.json')
        for problem in ('sequenced', 'utf16', 'compression'):
            with self.subTest(problem=problem):
                compression = zipfile.ZIP_BZIP2 if problem == 'compression' else zipfile.ZIP_DEFLATED
                with zipfile.ZipFile(path, 'w', compression=compression) as archive:
                    archive.writestr('index.json', meta.replace(b'true', b'1') if problem == 'sequenced' else meta)
                    archive.writestr('term_bank_1.json', bank.decode().encode('utf-16') if problem == 'utf16' else bank)
                args = [sys.executable, TOOL, 'manifest', folder, folder.name, 'https://example.org']
                self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)

    def test_manifest_is_bound_to_both_archives(self):
        folder = self.build(ROW)
        args = [sys.executable, TOOL, 'manifest', folder, folder.name, 'https://example.org']
        manifest = json.loads(subprocess.check_output(args))
        self.assertEqual(len(manifest['dictionaries']), 2)
        for lang, item in zip(('en', 'ru'), manifest['dictionaries']):
            self.assertEqual(item['url'], f'https://example.org/dictionaries/traps/{folder.name}/flibooster-traps-{lang}.zip')
            with zipfile.ZipFile(folder / item['file']) as archive:
                self.assertEqual(json.loads(archive.read('index.json'))['revision'], folder.name)
                self.assertEqual(json.loads(archive.read('term_bank_1.json')), [['actually', '', 'adv', 'adv', 0, ROW[lang], 27, '']])
        other = self.build(dict(ROW, ru=['другой смысл']))
        self.assertNotEqual(folder, other)
        name = 'flibooster-traps-ru.zip'
        (folder / name).write_bytes((other / name).read_bytes())
        self.assertNotEqual(subprocess.run(args, capture_output=True).returncode, 0)


if __name__ == '__main__':
    unittest.main()
