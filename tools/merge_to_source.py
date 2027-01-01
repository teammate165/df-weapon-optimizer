"""Bring a finished branch into a checkout of `source` that holds uncommitted edits, and keep those edits uncommitted.

    python tools/merge_to_source.py [<branch>] [--into <checkout>]    # default: this worktree's HEAD into the primary checkout

Fast-forward only: merge source into the branch and test it there first. Files edited on both sides are merged line by line. Nothing is
changed when something is staged, or when an edit clashes with the branch. The edits are first saved in .scratch/merge-backup-<commit>/.
"""
import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

from local_inputs import primary_checkout


def git(repo, *args, check=True):
    result = subprocess.run(['git', '-C', str(repo), '-c', 'core.quotepath=off', *args], capture_output=True)
    if check and result.returncode:
        raise SystemExit(f"git {' '.join(args)}: {result.stderr.decode('utf-8', 'replace').strip()}")
    return result if not check else result.stdout


def names(repo, *args):
    return set(filter(None, git(repo, *args, '-z').decode('utf-8').split('\0')))


def merged_file(repo, path, old, new):
    """The checkout's edited file with the branch's change, or None when they clash or either side deleted it."""
    mine, sides = Path(repo) / path, [git(repo, 'show', f'{ref}:{path}', check=False) for ref in (old, new)]
    if not mine.is_file() or any(side.returncode for side in sides):
        return None
    with tempfile.TemporaryDirectory() as tmp:
        files = [Path(tmp) / name for name in ('mine', 'old', 'new')]
        for file, data in zip(files, (mine.read_bytes(), *(side.stdout for side in sides))):
            file.write_bytes(data)
        result = git(repo, 'merge-file', '-p', *map(str, files), check=False)
    return None if result.returncode else result.stdout


def merge(repo, branch, expected='source'):
    """Fast-forward the checkout `repo` to commit `branch`; returns (old commit, files merged line by line)."""
    if (on := git(repo, 'branch', '--show-current').decode().strip()) != expected:
        raise SystemExit(f'{repo} is on {on or "no branch"}, not {expected}')
    old, new = (git(repo, 'rev-parse', '--verify', f'{ref}^{{commit}}').decode().strip() for ref in ('HEAD', branch))
    if git(repo, 'merge-base', '--is-ancestor', old, new, check=False).returncode:
        raise SystemExit(f'{expected} has commits the branch lacks: merge {expected} into the branch and test it first')
    if staged := names(repo, 'diff', '--cached', '--name-only'):
        raise SystemExit(f'staged in {repo}: {", ".join(sorted(staged))}')
    both = sorted(names(repo, 'diff', '--name-only') & names(repo, 'diff', '--no-renames', '--name-only', old, new))
    result = {path: merged_file(repo, path, old, new) for path in both}
    if clash := [path for path, data in result.items() if data is None]:
        raise SystemExit(f'nothing changed; these edits clash with the branch: {", ".join(clash)}')
    backup = Path(repo) / '.scratch' / f'merge-backup-{new[:8]}'
    backup.mkdir(parents=True, exist_ok=True)
    (backup / 'uncommitted.patch').write_bytes(git(repo, 'diff', '--binary'))
    edited = {path: (Path(repo) / path).read_bytes() for path in both}
    if both:
        git(repo, 'checkout', '--', *both)
    done = git(repo, 'merge', '--ff-only', new, check=False)  # git itself refuses to overwrite an untracked file
    for path, data in (edited if done.returncode else result).items():
        (Path(repo) / path).write_bytes(data)
    if done.returncode:
        raise SystemExit(f'nothing changed: {done.stderr.decode("utf-8", "replace").strip()}')
    return old, both


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('branch', nargs='?')
    parser.add_argument('--into', type=Path)
    args = parser.parse_args()
    here = Path(__file__).resolve().parents[1]
    target = args.into or primary_checkout(here)
    before, shared = merge(target, args.branch or git(here, 'rev-parse', 'HEAD').decode().strip())
    print(f'source {before[:7]} -> {git(target, "rev-parse", "--short", "HEAD").decode().strip()}; edited on both sides, merged: {", ".join(shared) or "none"}')
    sys.stdout.flush()
    subprocess.run(['git', '-C', str(target), 'status', '--short'])
