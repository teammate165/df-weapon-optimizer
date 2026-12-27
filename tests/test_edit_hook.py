"""tools/edit_hook.py blocks a hand-written find-and-replace and lets doc_edit and plain writes through."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

HOOK = Path(__file__).resolve().parents[1] / 'tools/edit_hook.py'


class EditHookTest(unittest.TestCase):
    def run_hook(self, command):
        call = json.dumps({'tool_name': 'Bash', 'tool_input': {'command': command}})
        return subprocess.run([sys.executable, str(HOOK)], input=call, capture_output=True, text=True)

    def test_blocks_hand_written_edit(self):
        result = self.run_hook("python - <<'E'\np.write_text(p.read_text().replace('a', 'b'))\nE")
        self.assertEqual(result.returncode, 2)
        self.assertIn('doc_edit', result.stderr)

    def test_lets_others_through(self):
        for command in ("python - <<'E'\nfrom doc_edit import edit\nedit('a', [(x.replace('a', 'b'), y)])\nE",
                        "python - <<'E'\np.write_text('new file')\nE", 'git status'):
            self.assertEqual(self.run_hook(command).returncode, 0, command)


if __name__ == '__main__':
    unittest.main()
