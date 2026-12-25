"""Name the programs that hold a file open (Windows Restart Manager), e.g. when a build fails with "os error 32".

    python tools/file_users.py solver/target/release/solver.exe

Prints one "<pid> <program>" line each, or "nobody". The game client's anti-cheat holds solver.exe while the game runs.
"""
import ctypes
import sys
import uuid
from ctypes import wintypes
from pathlib import Path


class Process(ctypes.Structure):
    _fields_ = [('pid', wintypes.DWORD), ('started', wintypes.FILETIME), ('app', wintypes.WCHAR * 256),
                ('service', wintypes.WCHAR * 64), ('kind', wintypes.UINT), ('status', wintypes.ULONG),
                ('session', wintypes.DWORD), ('restartable', wintypes.BOOL)]


def file_users(path):
    """[(pid, program name)] of every process with the file open."""
    api, session = ctypes.WinDLL('rstrtmgr'), wintypes.DWORD()

    def check(code):
        if code:
            raise ctypes.WinError(code)
    check(api.RmStartSession(ctypes.byref(session), 0, ctypes.create_unicode_buffer(uuid.uuid4().hex, 33)))
    try:
        check(api.RmRegisterResources(session, 1, (wintypes.LPCWSTR * 1)(str(Path(path).resolve(strict=True))), 0, None, 0, None))
        needed, count, reason = wintypes.UINT(), wintypes.UINT(32), wintypes.DWORD()
        found = (Process * 32)()
        check(api.RmGetList(session, ctypes.byref(needed), ctypes.byref(count), found, ctypes.byref(reason)))
        return [(p.pid, p.app) for p in found[:count.value]]
    finally:
        api.RmEndSession(session)


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.platform != 'win32':
        sys.exit(__doc__)
    print('\n'.join(f'{pid} {app}' for pid, app in file_users(sys.argv[1])) or 'nobody')
