"""Remove a linked git worktree without deleting anything behind a junction or symlink inside it.

    python tools/remove_worktree.py <worktree>            # unlink every link inside, then git worktree remove
    python tools/remove_worktree.py <worktree> --dry-run  # list the links and stop
    python tools/remove_worktree.py <worktree> --discard-ignored  # the ignored files it listed may go
    python tools/remove_worktree.py <worktree> --force    # also discard uncommitted, untracked and ignored files

`git worktree remove --force` and `rm -rf` follow Windows junctions and delete the real folder behind them
(this emptied .scratch/calibration-check on 2026-12-04). This tool finds every reparse point (junction or
symlink) under the worktree without following any of them, unlinks each link itself (`cmd /c rmdir` for
directory links, so the target is never touched), checks again that none remain, and only then runs
`git worktree remove` and `git worktree prune`.

It refuses the primary checkout, any path that is not the root of an entry in `git worktree list`, a
worktree that contains another listed worktree, and (without --force) a worktree with uncommitted or
untracked files: commit the work on the worktree's branch first. The branch itself is kept.

It also refuses while ignored files (benchmark results, solver binaries) are missing from the primary checkout or differ
there: copy what matters, then pass --discard-ignored. DISPOSABLE names what builds and tests write again. Last, it
lists the notes that name the worktree's branch, which may still call it unmerged.
"""
import argparse
import filecmp
import os
import stat
import subprocess
import sys
import time
from pathlib import Path


DISPOSABLE = ('solver/target', *(f'.scratch/{name}' for name in (
    'browser-export', 'github-pages-site', 'local-site', 'test-logs', 'test-stamps', 'verify-rust', 'generator',
    'tactical-grouping', 'rust/models', 'rust/fixtures', 'rust/alternates-test', 'rust/bounds-test',
    'rust/interface-test', 'rust/session-test')))
DISPOSABLE_NAMES = ('__pycache__', 'node_modules')


class Refused(Exception):
    pass


def norm(path):
    return os.path.normcase(os.path.abspath(path))


def inside(path, root):
    path, root = norm(path), norm(root)
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def git(args, cwd, check=True):
    result = subprocess.run(['git', *args], cwd=cwd, capture_output=True, text=True, encoding='utf-8',
                            errors='replace')
    if check and result.returncode:
        raise Refused(f'git {" ".join(args)} failed in {cwd}:\n{result.stderr.strip()}')
    return result


def is_link(path):
    """True for a symlink or any other reparse point (junction, mount point), judged without following it."""
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode):
        return True
    return bool(getattr(info, 'st_file_attributes', 0) & getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0x400))


def find_links(root):
    """Every link under root (root itself excluded), never descending into one."""
    found, stack = [], [str(root)]
    while stack:
        folder = stack.pop()
        try:
            entries = list(os.scandir(folder))
        except OSError as error:
            raise Refused(f'Cannot list {folder}: {error}; nothing was removed')
        for entry in entries:
            if is_link(entry.path):
                found.append(entry.path)
            elif entry.is_dir(follow_symlinks=False):
                stack.append(entry.path)
    return sorted(found)


def only_here(target, primary):
    """{folder: [files, bytes]} of the ignored files the primary checkout lacks or holds with other content."""
    found = {}
    listed = git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], target).stdout
    stack = [name.rstrip('/') for name in listed.split('\0') if name]
    while stack:
        name = stack.pop()
        path = os.path.join(target, name)
        if name in DISPOSABLE or os.path.basename(name) in DISPOSABLE_NAMES or is_link(path):
            continue
        if os.path.isdir(path):
            stack += [f'{name}/{entry}' for entry in os.listdir(path)]
            continue
        other = os.path.join(primary, name)
        if not os.path.isfile(other) or not filecmp.cmp(path, other, shallow=False):
            count = found.setdefault('/'.join(name.split('/')[:2]), [0, 0])
            count[0] += 1
            count[1] += os.path.getsize(path)
    return found


def branch_mentions(target, primary):
    """(the worktree's branch, the lines of current notes that name it in backticks)."""
    branch = git(['branch', '--show-current'], target).stdout.strip()
    if not branch:
        return branch, []
    lines = git(['grep', '-nF', '--untracked', '--no-exclude-standard', f'`{branch}`', '--', 'TODO.md', 'docs/*.md',
                 '.claude/*.md', '.scratch/solver-rebuild/*.md', ':!docs/archive'], primary, check=False).stdout
    return branch, lines.splitlines()


def unlink(path):
    """Remove the link itself, never what it points at."""
    if not is_link(path):
        raise Refused(f'{path} is not a link; refusing to remove it')
    directory = bool(getattr(os.lstat(path), 'st_file_attributes', 0) & 0x10)  # FILE_ATTRIBUTE_DIRECTORY (Windows)
    if directory:
        # rmdir without /s removes only the junction or directory symlink; it never recurses into the target.
        subprocess.run(['cmd', '/c', 'rmdir', path], capture_output=True)
        if os.path.lexists(path):
            os.rmdir(path)  # RemoveDirectoryW: also removes the link only
    else:
        os.unlink(path)
    if os.path.lexists(path):
        raise Refused(f'Could not remove the link {path}; the worktree was not removed')


def remove_empty_folders(root, attempts=10, delay=0.5):
    """Delete root if it holds only empty folders and no links, retrying while Windows releases handles.

    Uses os.rmdir only, which removes an empty folder and nothing else, so no file or link target is touched."""
    for attempt in range(attempts):
        if find_links(root):
            return
        for folder, _, files in os.walk(root, topdown=False, followlinks=False):
            if files:
                return
            try:
                os.rmdir(folder)
            except OSError:
                break
        if not os.path.lexists(root):
            return
        time.sleep(delay)


def worktrees(cwd):
    """[(path, locked)] from `git worktree list --porcelain`; the first entry is the primary checkout."""
    listed = []
    for block in git(['worktree', 'list', '--porcelain'], cwd).stdout.strip().split('\n\n'):
        lines = block.splitlines()
        if lines and lines[0].startswith('worktree '):
            listed.append((lines[0][len('worktree '):], any(line.startswith('locked') for line in lines)))
    return listed


def check_target(target):
    """Validate target as a removable linked worktree; return (primary checkout, other worktree paths)."""
    target = Path(target)
    if not os.path.lexists(target):
        raise Refused(f'{target} does not exist')
    if is_link(target):
        raise Refused(f'{target} is itself a link; remove the link with cmd /c rmdir, not this tool')
    probe = git(['rev-parse', '--show-toplevel'], target, check=False)
    if probe.returncode:
        raise Refused(f'{target} is not inside a git worktree')
    listed = worktrees(target)
    primary = listed[0][0]
    if inside(primary, target):
        raise Refused(f'Refusing {target}: it is or contains the primary checkout {primary}')
    matches = [locked for path, locked in listed[1:] if norm(path) == norm(target)]
    if not matches:
        raise Refused(f'Refusing {target}: not the root of any entry in `git worktree list`')
    if matches[0]:
        raise Refused(f'Refusing {target}: the worktree is locked (git worktree unlock it first)')
    nested = [path for path, _ in listed[1:] if norm(path) != norm(target) and inside(path, target)]
    if nested:
        raise Refused(f'Refusing {target}: it contains other worktrees; remove them first:\n  ' + '\n  '.join(nested))
    return primary


def remove(target, force=False, dry_run=False, log=print, discard_ignored=False):
    target = os.path.abspath(target)
    primary = check_target(target)
    dirty = git(['status', '--porcelain'], target).stdout.strip()
    if dirty and not force and not dry_run:
        raise Refused(f'Refusing {target}: it has uncommitted or untracked files (commit them on its branch, '
                      f'or pass --force to discard them):\n{dirty}')
    unsaved = {} if force or discard_ignored else only_here(target, primary)
    report = 'Ignored files missing from the primary checkout, or different there:\n' + '\n'.join(
        f'  {folder}: {count} file(s), {size / 1e6:.1f} MB' for folder, (count, size) in sorted(unsaved.items()))
    if unsaved and not dry_run:
        raise Refused(f'Refusing {target}. {report}\nCopy what matters to the same path in {primary}, then pass '
                      f'--discard-ignored')
    if unsaved:
        log(report)
    branch, mentions = branch_mentions(target, primary)
    if mentions:
        log(f'Notes that name `{branch}`; correct any that call it unmerged or current:\n' + '\n'.join(
            f'  {line[:200]}' for line in mentions))
    links = find_links(target)
    for path in links:
        log(f'{"would unlink" if dry_run else "unlinked"} {path}')
        if not dry_run:
            unlink(path)
    if dry_run:
        log(f'{len(links)} link(s) found; nothing removed (--dry-run)')
        return links
    remaining = find_links(target)
    if remaining:
        raise Refused('Links remain; the worktree was not removed:\n  ' + '\n  '.join(remaining))
    # Run git from the primary checkout: a process whose cwd is inside the worktree blocks its deletion.
    removal = git(['-c', 'core.longpaths=true', 'worktree', 'remove', *(['--force'] if force or dirty else []), target], primary, check=False)
    git(['worktree', 'prune'], primary)
    if removal.returncode and any(norm(path) == norm(target) for path, _ in worktrees(primary)[1:]):
        raise Refused(f'git worktree remove failed in {primary}:\n{removal.stderr.strip()}')
    if os.path.lexists(target):
        # Windows often leaves the deregistered folder behind ("Permission denied") while a handle closes.
        remove_empty_folders(target)
    if os.path.lexists(target):
        raise Refused(f'git removed the worktree entry but {target} is still on disk (a process may hold it open); '
                      f'run this tool again after stopping it, or delete the folder by hand once '
                      f'find_links reports no links')
    log(f'removed worktree {target} ({len(links)} link(s) unlinked first)')
    return links


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('worktree')
    parser.add_argument('--force', action='store_true', help='discard uncommitted, untracked and ignored files')
    parser.add_argument('--discard-ignored', action='store_true', help='remove ignored files that exist only here')
    parser.add_argument('--dry-run', action='store_true', help='list the links and the files only here, then stop')
    args = parser.parse_args()
    try:
        remove(args.worktree, force=args.force, dry_run=args.dry_run, discard_ignored=args.discard_ignored)
    except Refused as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
