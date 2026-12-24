"""tools/doc_edit.py: an ambiguous or missing match writes nothing; a unique one is replaced.

    python -m unittest discover -s tests -p test_doc_edit.py
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from doc_edit import edit, edit_files, replace_line  # noqa: E402


class DocEditTest(unittest.TestCase):
    def test_edits_are_all_or_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'a.md'
            path.write_text('one\ntwo two\nthree\n', encoding='utf-8')
            with self.assertRaises(ValueError):
                edit(path, [('one', '1'), ('two', '2')])  # 'two' occurs twice
            self.assertEqual(path.read_text(encoding='utf-8'), 'one\ntwo two\nthree\n')
            edit(path, [('one', '1')])
            replace_line(path, 'thr', 'THREE')
            self.assertEqual(path.read_text(encoding='utf-8'), '1\ntwo two\nTHREE\n')

    def test_one_bad_match_writes_no_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            a, b = Path(tmp) / 'a.md', Path(tmp) / 'b.md'
            a.write_text('one\n', encoding='utf-8')
            b.write_text('two\n', encoding='utf-8')
            with self.assertRaises(ValueError):
                edit_files({a: [('one', '1')], b: [('missing', 'x')]})
            self.assertEqual(a.read_text(encoding='utf-8'), 'one\n')
            edit_files({a: [('one', '1')], b: [('two', '2')]})
            self.assertEqual((a.read_text(encoding='utf-8'), b.read_text(encoding='utf-8')), ('1\n', '2\n'))


if __name__ == '__main__':
    unittest.main()
