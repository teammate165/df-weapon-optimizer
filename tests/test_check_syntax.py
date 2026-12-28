"""check_syntax: stylesheet rules (css_errors) and retired terms in added doc lines (retired_term_errors)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import check_syntax  # noqa: E402


class CssTest(unittest.TestCase):
    def test_accepts_tokens_and_shared_breakpoints(self):
        self.assertEqual(check_syntax.css_errors(':root {\n  --bg: #0b0f12;\n}\n#add-limit {\n  color: var(--bg);\n}\n'
                                                 '@media(min-width:761px) and (max-height:820px) {\n}\n'), [])

    def test_rejects_hex_and_stray_breakpoints(self):
        errors = check_syntax.css_errors('a {\n  border: 1px solid #fff;\n}\n@media(max-width:1250px) {\n}\n')
        self.assertEqual([e.split(':')[1] for e in errors], ['2', '4'])


class RetiredTermsTest(unittest.TestCase):
    def errors(self, line, name='docs/a.md'):
        return check_syntax.retired_term_errors(f'--- a/{name}\n+++ b/{name}\n@@ -3 +7,2 @@\n-Exact ordinary\n+ok\n{line}\n')

    def test_rejects_an_added_retired_term(self):
        errors = self.errors('+Run Exact ordinary on it.')
        self.assertEqual(len(errors), 1)
        self.assertTrue(errors[0].startswith('docs/a.md:8: "Exact ordinary"'))

    def test_accepts_removed_lines_request_values_and_history(self):
        self.assertEqual(self.errors('-Run Exact ordinary on it.'), [])
        self.assertEqual(self.errors('+`exact_ordinary_staged` means exact search; try it anytime.'), [])
        self.assertEqual(self.errors('+Exact ordinary, retired on 2026-12-21.'), [])
        self.assertEqual(self.errors('+Exact ordinary', 'docs/archive/a.md'), [])


class ShadowedTranslationTest(unittest.TestCase):
    IMPORT = "import {fmt, t} from './ui/i18n.js';\n"

    def test_rejects_every_way_to_redeclare_t(self):
        for line in ('const f=t=>t.value;', 'rows.map((t, i) => i);', 'rows.map((row, t) => t);', 'rows.map(({id, t}) => id);',
                     'rows.map(([key, t]) => key);', 'function draw(t) {}', 'function draw(a, t) {}', 'for (const t of rows) x();',
                     'let t = 1;', 'const a = 1, t = 2;', 'const {id, t} = row;'):
            self.assertEqual(len(check_syntax.shadowed_t_errors('builder/a.js', self.IMPORT + line)), 1, line)

    def test_accepts_calls_and_other_modules(self):
        for line in ("const label = t('Price {price}', {price});", 'const label = slider => t(slider.name);', "button(t('Close'), t);",
                     "rows.map(row => t(row));", "const text = open ? t('A') : t('B');", 'x.t = 1;', "f((a, b) => t(a, b));"):
            self.assertEqual(check_syntax.shadowed_t_errors('builder/a.js', self.IMPORT + line), [], line)
        self.assertEqual(check_syntax.shadowed_t_errors('builder/a.js', 'const f = t => t;'), [])


class DocPathTest(unittest.TestCase):
    def test_names_only_the_missing_path(self):
        lines = ['tools/a.py:3:docs/here.md', 'tools/a.py:9:docs/gone.md']
        self.assertEqual(check_syntax.doc_path_errors(lines, {'docs/here.md'}), ['tools/a.py:9: docs/gone.md does not exist'])


if __name__ == '__main__':
    unittest.main()
