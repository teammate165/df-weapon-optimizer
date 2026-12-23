"""One long check at a time on this machine, across worktrees and sessions (same lock as tools/checks_lock.mjs).

    with checks_lock.hold('run_tests --all'): ...

Suites and solver gates share fixed ports, CPU-timed limits and, within one checkout, logs and the solver binary. The
lock is a loopback port: the system frees it when its holder dies, so it cannot go stale. Whoever connects is told
who holds it. Checks started by the holder run under its lock (DF_CHECKS_HELD).
"""
import contextlib
import os
import socket
import threading
import time
from pathlib import Path

PORT = int(os.environ.get('DF_CHECKS_PORT', 47653))
ROOT = Path(__file__).resolve().parents[1]


def holder():
    try:
        with socket.create_connection(('127.0.0.1', PORT), timeout=2) as link:
            return link.recv(500).decode('utf-8', 'replace') or 'another check'
    except OSError:
        return 'another check'


@contextlib.contextmanager
def hold(name, poll=2):
    if os.environ.get('DF_CHECKS_HELD'):
        yield
        return
    told = None
    while True:
        server = socket.socket()
        if os.name != 'nt':  # Windows would let two holders bind with it
            server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            server.bind(('127.0.0.1', PORT))
            server.listen()
            break
        except OSError:
            server.close()
        if (now := holder()) != told:
            print(f'waiting for {now}', flush=True)
            told = now
        time.sleep(poll)
    message = f'{name} (pid {os.getpid()}, {ROOT}, since {time.strftime("%H:%M")})'.encode()

    def answer():
        with contextlib.suppress(OSError):
            while True:
                link, _ = server.accept()
                with link, contextlib.suppress(OSError):
                    link.sendall(message)
    threading.Thread(target=answer, daemon=True).start()
    os.environ['DF_CHECKS_HELD'] = '1'
    try:
        yield
    finally:
        del os.environ['DF_CHECKS_HELD']
        server.close()
