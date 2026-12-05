"""Set up and tear down a subagent's git worktree: local inputs in, leftover processes and links out.

    python tools/worker_workspace.py setup <worktree> [--gpu] [--snapshot]
    python tools/worker_workspace.py teardown <worktree> [--keep-worktree] [--force] [--dry-run]

setup copies the gitignored local inputs (tools/local_inputs.py: SQLite dataset, calibration runtime, stat
curves; then builds the default export) from the primary checkout into the worktree. --gpu links the primary
checkout's .scratch/node-gpu-benchmark into the worktree as a junction (132 MB, read-only); --snapshot then runs
`node tools/snapshot_code.mjs .scratch/old` in the worktree, a frozen copy of its starting code for old/new runs.

teardown stops the processes it can attribute to the worktree: node and python processes whose working
directory or command line is inside it, and any process whose executable is inside it (e.g. the Rust solver
under solver/target). Its own process and ancestors are never stopped. Then, unless --keep-worktree, it removes
the worktree with tools/remove_worktree.py, which unlinks every junction and symlink first; --force discards
uncommitted and untracked files, which is otherwise refused. The worktree's branch is kept for merging.

A subagent runs `teardown <its worktree> --keep-worktree` before reporting; the coordinator merges the branch,
then runs `teardown <worktree>` from outside it.
"""
import argparse
import json
import os
import re
import signal
import struct
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import local_inputs  # noqa: E402
import remove_worktree  # noqa: E402
from remove_worktree import Refused, inside  # noqa: E402

GPU = '.scratch/node-gpu-benchmark'
KILLABLE_NAMES = ('node', 'python', 'pythonw', 'py')


def setup(worktree, gpu=False, snapshot=False):
    worktree = Path(worktree).resolve()
    primary = Path(remove_worktree.check_target(worktree))
    local_inputs.provide(worktree)
    if gpu:
        module, link = primary / GPU, worktree / GPU
        if os.path.lexists(link):
            print(f'{GPU} already present')
        elif not (module / 'node_modules/webgpu').is_dir():
            print(f'WARNING: {module} has no node_modules/webgpu; GPU start ranking will fall back to CPU')
        else:
            link.parent.mkdir(parents=True, exist_ok=True)
            if os.name == 'nt':
                import _winapi
                _winapi.CreateJunction(str(module), str(link))
            else:
                os.symlink(module, link, target_is_directory=True)
            print(f'linked {GPU} -> {module} (teardown unlinks it)')
    if snapshot:
        subprocess.run(['node', 'tools/snapshot_code.mjs', '.scratch/old'], cwd=worktree, check=True)
    ok = local_inputs.report(worktree)
    print(f'worktree {worktree} is ready' if ok else 'some inputs are missing; see above')
    return ok


def windows_cwd(pid):
    """A process's working directory, read from its PEB (64-bit Python only); None when unreadable."""
    if struct.calcsize('P') != 8:
        return None
    import ctypes
    from ctypes import wintypes
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    ntdll = ctypes.WinDLL('ntdll')
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.ReadProcessMemory.argtypes = (wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t,
                                           ctypes.POINTER(ctypes.c_size_t))
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    ntdll.NtQueryInformationProcess.argtypes = (wintypes.HANDLE, ctypes.c_ulong, ctypes.c_void_p, ctypes.c_ulong,
                                                ctypes.c_void_p)
    handle = kernel32.OpenProcess(0x0400 | 0x0010, False, pid)  # QUERY_INFORMATION | VM_READ
    if not handle:
        return None
    try:
        basic = (ctypes.c_void_p * 6)()  # PROCESS_BASIC_INFORMATION; [1] is PebBaseAddress
        if ntdll.NtQueryInformationProcess(handle, 0, basic, ctypes.sizeof(basic), None) != 0 or not basic[1]:
            return None

        def read(address, size):
            buffer, done = ctypes.create_string_buffer(size), ctypes.c_size_t()
            if not kernel32.ReadProcessMemory(handle, ctypes.c_void_p(address), buffer, size, ctypes.byref(done)):
                raise OSError
            return buffer.raw

        params = int.from_bytes(read(basic[1] + 0x20, 8), 'little')  # PEB.ProcessParameters
        current = read(params + 0x38, 16)  # RTL_USER_PROCESS_PARAMETERS.CurrentDirectory.DosPath (UNICODE_STRING)
        length, buffer = int.from_bytes(current[0:2], 'little'), int.from_bytes(current[8:16], 'little')
        return read(buffer, length).decode('utf-16-le') if length else None
    except OSError:
        return None
    finally:
        kernel32.CloseHandle(handle)


def processes():
    """[{pid, ppid, name, cmdline, exe, cwd}] for every process this user can see."""
    if os.name == 'nt':
        script = ('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,'
                  'ExecutablePath | ConvertTo-Json -Compress')
        raw = subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', script],
                             capture_output=True, text=True, encoding='utf-8', errors='replace', check=True).stdout
        rows = json.loads(raw or '[]')
        rows = rows if isinstance(rows, list) else [rows]
        return [{'pid': row['ProcessId'], 'ppid': row['ParentProcessId'], 'name': row['Name'] or '',
                 'cmdline': row['CommandLine'] or '', 'exe': row['ExecutablePath'] or ''} for row in rows]
    found = []
    for entry in Path('/proc').iterdir() if Path('/proc').is_dir() else []:
        if not entry.name.isdigit():
            continue
        try:
            cmdline = (entry / 'cmdline').read_bytes().replace(b'\0', b' ').decode(errors='replace').strip()
            ppid = int((entry / 'stat').read_text().rsplit(')', 1)[1].split()[1])
            found.append({'pid': int(entry.name), 'ppid': ppid, 'name': (entry / 'comm').read_text().strip(),
                          'cmdline': cmdline, 'exe': os.readlink(entry / 'exe'), 'cwd': os.readlink(entry / 'cwd')})
        except OSError:
            continue
    return found


def ancestors(rows):
    parents = {row['pid']: row['ppid'] for row in rows}
    chain, pid = set(), os.getpid()
    while pid and pid not in chain:
        chain.add(pid)
        pid = parents.get(pid)
    return chain


def attributable(worktree, rows=None):
    """Processes to stop for this worktree, with the reason each one matched."""
    rows = processes() if rows is None else rows
    protected = ancestors(rows)
    # The worktree path followed by a separator, quote, space or the end: not a sibling such as <path>2.
    mentions = re.compile(re.escape(os.path.normcase(str(worktree))) + r'(?=[\\/"\s]|$)')
    matched = []
    for row in rows:
        if row['pid'] in protected:
            continue
        name = Path(row['name']).stem.lower()
        reason = None
        if row['exe'] and inside(row['exe'], worktree):
            reason = 'executable inside'
        elif name in KILLABLE_NAMES:
            if mentions.search(os.path.normcase(row['cmdline'].replace('/', os.sep))):
                reason = 'command line names it'
            else:
                cwd = row.get('cwd') if 'cwd' in row else windows_cwd(row['pid'])
                if cwd and inside(cwd, worktree):
                    reason = 'working directory inside'
        if reason:
            matched.append((row, reason))
    return matched


def stop(pid):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(pid), '/T', '/F'], capture_output=True)
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass


def teardown(worktree, keep_worktree=False, force=False, dry_run=False):
    worktree = Path(worktree).resolve()
    remove_worktree.check_target(worktree)
    if not keep_worktree and not dry_run and inside(os.getcwd(), worktree):
        raise Refused(f'Run teardown from outside {worktree} (or pass --keep-worktree): '
                      f'a working directory inside it blocks its removal')
    for row, reason in attributable(worktree):
        print(f'{"would stop" if dry_run else "stopping"} {row["pid"]} {row["name"]} ({reason}): {row["cmdline"][:160]}')
        if not dry_run:
            stop(row['pid'])
    if keep_worktree:
        links = remove_worktree.find_links(worktree)
        if links:
            print('links left for the coordinator\'s teardown to unlink:\n  ' + '\n  '.join(links))
        return
    remove_worktree.remove(worktree, force=force, dry_run=dry_run)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    up = commands.add_parser('setup', help='copy local inputs into the worktree')
    up.add_argument('worktree')
    up.add_argument('--gpu', action='store_true', help=f'link the primary checkout\'s {GPU} as a junction')
    up.add_argument('--snapshot', action='store_true', help='node tools/snapshot_code.mjs .scratch/old')
    down = commands.add_parser('teardown', help='stop the worktree\'s processes, then remove it')
    down.add_argument('worktree')
    down.add_argument('--keep-worktree', action='store_true', help='only stop processes')
    down.add_argument('--force', action='store_true', help='discard uncommitted and untracked files')
    down.add_argument('--dry-run', action='store_true', help='list what would be stopped and unlinked')
    args = parser.parse_args()
    try:
        if args.command == 'setup':
            sys.exit(0 if setup(args.worktree, gpu=args.gpu, snapshot=args.snapshot) else 1)
        teardown(args.worktree, keep_worktree=args.keep_worktree, force=args.force, dry_run=args.dry_run)
    except Refused as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
