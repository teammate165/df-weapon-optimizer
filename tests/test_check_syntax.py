"""check_syntax.css_errors: hex colours stay in :root and media queries use the shared breakpoints."""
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


if __name__ == '__main__':
    unittest.main()
