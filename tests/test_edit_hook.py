"""tools/edit_hook.py blocks hand-written edits, background runs that hide a failure and one-off Playwright scripts, and nothing else."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

HOOK = Path(__file__).resolve().parents[1] / 'tools/edit_hook.py'


class EditHookTest(unittest.TestCase):
    def run_hook(self, command, background=False, tool='Bash'):
        call = json.dumps({'tool_name': tool, 'cwd': str(HOOK.parents[1]), 'tool_input': {'command': command, 'run_in_background': background}})
        return subprocess.run([sys.executable, str(HOOK)], input=call, capture_output=True, text=True)

    def test_blocks_hand_written_edit(self):
        result = self.run_hook("python - <<'E'\np.write_text(p.read_text().replace('a', 'b'))\nE")
        self.assertEqual(result.returncode, 2)
        self.assertIn('doc_edit', result.stderr)

    def test_lets_others_through(self):
        for command in ("python - <<'E'\nfrom doc_edit import edit\nedit('a', [(x.replace('a', 'b'), y)])\nE",
                        "python - <<'E'\np.write_text('new file')\nE", 'git status',
                        # Reads one file, writes another (the false alarms of 2026-12-29).
                        "python - <<'E'\n(S / 'jobs.json').write_text(json.dumps(jobs))\nb = p.read_bytes()\nname.replace('/Game/', '')\nE",
                        "node - <<'E'\nrequire('../browser-qa/node_modules/playwright'); require('../../tests/site_check.cjs')\nE",
                        'python tools/import_client_pictures.py | tail -3'):
            self.assertEqual(self.run_hook(command).returncode, 0, command)

    def test_blocks_open_and_sed_edits_of_tracked_files_only(self):
        script = "python - <<'E'\np='{}'; s=open(p,encoding='utf8').read()\ns=s.replace('a','b'); open(p,'w',encoding='utf8').write(s)\nE"
        for command in (script.format('TODO.md'), "sed -i 's/a/b/' TODO.md", "cd tools && sed -i.bak -e 's/a/b/' edit_hook.py", "sed -E -i 's/a/b/' tools/edit_hook.py"):
            self.assertEqual(self.run_hook(command).returncode, 2, command)
        for command in (script.format('.scratch/x.md'), "sed -i 's/a/b/' .scratch/x.md", "sed -i 's/a/b/' .scratch/x.md; sed -n 5p TODO.md", "sed -n '1,5p' TODO.md", "sed 's/a/b/' TODO.md > .scratch/x.md",
                        # Reads a tracked file, writes another.
                        "python - <<'E'\ns=open('TODO.md').read().replace('a','b'); open(out,'w').write(s)\nE"):
            self.assertEqual(self.run_hook(command).returncode, 0, command)

    def test_git_grep_pattern_that_git_bash_rewrites(self):
        for command in ('git grep -n "/Game/" -- tools', "git grep -nE '/a' -- x", 'git grep /Game'):
            self.assertEqual(self.run_hook(command).returncode, 2, command)
        for command in ('MSYS_NO_PATHCONV=1 git grep -n "/Game/"', 'git grep -n "Game/" -- tools', "git grep -n a -- '/x'"):
            self.assertEqual(self.run_hook(command).returncode, 0, command)
        self.assertEqual(self.run_hook('git grep -n "/Game/"', tool='PowerShell').returncode, 0)

    def test_background_pipe_must_keep_the_exit_code(self):
        command = 'python tools/import_client_pictures.py --version 1 2>&1 | tail -6'
        result = self.run_hook(command, background=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn('pipefail', result.stderr)
        self.assertEqual(self.run_hook('set -o pipefail; ' + command, background=True).returncode, 0)

    def test_recursive_grep_of_everything(self):
        result = self.run_hook('grep -rnE "a|b" --include=*.mjs . 2>/dev/null | grep -v "^./.scratch"')
        self.assertEqual(result.returncode, 2)
        self.assertIn('git grep', result.stderr)
        for command in ('grep -rn "a" docs tools', 'cd .scratch/x && grep -rn a .', "git grep -n a -- '*.rs'", 'grep -n a ./b.txt',
                        'cd /no/repo/here; grep -rn a .', 'cd "$SOMEWHERE_ELSE" && grep -rn a .'):
            self.assertEqual(self.run_hook(command).returncode, 0, command)

    def test_one_off_playwright(self):
        result = self.run_hook("cat > .scratch/a.cjs <<'E'\nconst {chromium}=require('../browser-qa/node_modules/playwright');\nE")
        self.assertEqual(result.returncode, 2)
        self.assertIn('page_shot.sh', result.stderr)


if __name__ == '__main__':
    unittest.main()
