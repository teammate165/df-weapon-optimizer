"""Names in other languages (data/client_names_<language>.json) cover known items only, and the English names stay English.

    python -m unittest discover -s tests -p test_client_names.py
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from builder_server import catalog  # noqa: E402
from import_client_names import TERMS  # noqa: E402


class ClientNamesTest(unittest.TestCase):
    def test_languages(self):
        data, files = catalog(), sorted((ROOT / 'data').glob('client_names_*.json'))
        self.assertIn('client_names_vi.json', [path.name for path in files])
        known = {weapon['id'] for weapon in data['weapons']} | set(data['names'])
        for path in files:
            names = json.loads(path.read_text('utf-8'))
            self.assertEqual(path.name, f'client_names_{names["language"]}.json')
            self.assertTrue(names['version'])
            self.assertEqual(set(names['names']) - known, set())
            self.assertEqual(set(names['terms']), set(TERMS))
            for text in [*names['names'].values(), *names['terms'].values()]:
                self.assertTrue(text and text == ' '.join(text.split()) and '[Term#' not in text, text)

    def test_english_stays_verified_client_names(self):
        translations = json.loads((ROOT / 'translation/translations.json').read_text('utf-8'))
        data = catalog()
        shown = {**{f'part:{item}': name for item, name in data['names'].items()}}
        for key, entry in translations.items():
            if key in shown and entry['english']:
                self.assertEqual(shown[key], entry['english'])


if __name__ == '__main__':
    unittest.main()
