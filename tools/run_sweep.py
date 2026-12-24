"""Run, resume, inspect and control an arsenal sweep.

A sweep solves one certified search per entry of tools/sweep_cases.mjs (each stock
weapon, and each set of its own fire-rate parts, locked; the shared fire-rate
suppressors are forbidden) and mode with the Rust
solver (Rust, solver/) through tests/native_oracle.mjs --full-budget-catalog.
Each sweep lives in its own directory
under .scratch/ and runs against a frozen snapshot of the solver source, so
editing tools/ while a sweep runs never changes the code it measures.

    python tools/run_sweep.py new detonation --mode bd            # plan + snapshot
    python tools/run_sweep.py run .scratch/detonation-<stamp>      # start or resume
    python tools/run_sweep.py status .scratch/detonation-<stamp>   # compact table + diagnostics
    python tools/run_sweep.py skip .scratch/detonation-<stamp> 18040000003 --reason "stalled"

Files in the sweep directory: config.json, plan.json, status.json (live
manifest), skipped.json, <id>-<mode>-<attempt>.json (oracle report) and .log
(progress lines, readable by tools/solver_monitor.mjs).

The snapshot also freezes the release binary (build it first:
cargo build --release --manifest-path solver/Cargo.toml). 4 cases run at once,
each with a quarter of the logical CPUs (--concurrency and --threads to change;
certificates do not depend on the thread count). Sweeps made with the retired
Node solver (config solver "node") are refused.

Each certified case is cross-checked against a short Coordinate passes solve
(tools/coordinate_cross_check.mjs, a few seconds per case): if Coordinate finds
a legal build with a lower Max loss, the case fails with "coordinate beats
certificate" and the report keeps both builds. Disable with `new --no-cross-check`.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COMPOUND_BOW = '18150000001'
MODES = {'bd': 'Detonation', 'sol': 'Operations', 'mp': 'Warfare'}
SNAPSHOT_DIRS = ('builder', 'docs/optimization', 'tests', 'tools')
def read_json(path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_bytes().decode('utf-8-sig'))


def write_json(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding='utf-8')
    temp.replace(path)


def process_alive(pid):
    if os.name == 'nt':
        import ctypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        handle = kernel.OpenProcess(0x101000, False, pid)
        if not handle:
            return False
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def process_created(pid):
    """Creation time (epoch seconds) of a live process, or None where unknown."""
    if os.name != 'nt':
        return None  # shortcut: POSIX hosts skip the PID-reuse check; add /proc start times if sweeps run there.
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.restype = wintypes.HANDLE
    handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return None
    try:
        times = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(wintypes.HANDLE(handle), *map(ctypes.byref, times)):
            return None
        ticks = times[0].dwHighDateTime << 32 | times[0].dwLowDateTime  # 100 ns since 1601-01-01
        return ticks / 1e7 - 11644473600
    finally:
        kernel.CloseHandle(wintypes.HANDLE(handle))


def case_alive(entry):
    """The case's own solver is still running: its PID is alive and was not reused by a later process."""
    if not process_alive(entry['pid']):
        return False
    created = process_created(entry['pid'])
    return created is None or 'started' not in entry or created <= entry['started'] + 2


def kill_tree(pid):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(pid)], capture_output=True)
    else:
        subprocess.run(['pkill', '-TERM', '-P', str(pid)], capture_output=True)
        subprocess.run(['kill', '-TERM', str(pid)], capture_output=True)


def case_key(row):
    """A plan row's identity: weapon id plus its locked timing parts, and mode (plans before 2026-12-25: weapon id)."""
    return row.get('case', row['id']), row['mode']


def certified(result):
    return result.get('certified') == 1 and result.get('open') == result.get('errors') == 0


# ---------------------------------------------------------------- new

def cmd_new(args):
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    sweep = ROOT / '.scratch' / f'{args.name}-{stamp}'
    source = sweep / 'source'
    runtime = ROOT / '.scratch/calibration-check'
    if not runtime.is_dir():
        sys.exit('Missing .scratch/calibration-check runtime; see builder/README.md (prepare_project_runtime.py).')
    source.mkdir(parents=True)
    for rel in SNAPSHOT_DIRS:
        shutil.copytree(ROOT / rel, source / rel, ignore=shutil.ignore_patterns('__pycache__', 'archive'))
    shutil.copytree(runtime, source / '.scratch/calibration-check')
    # Freeze the release binary with the source, so rebuilding solver/ never changes a running sweep.
    name = 'solver.exe' if os.name == 'nt' else 'solver'
    binary = ROOT / 'solver/target/release' / name
    if not binary.exists():
        sys.exit(f'No {binary}; build it: cargo build --release --manifest-path solver/Cargo.toml')
    (source / 'solver/target/release').mkdir(parents=True)
    shutil.copy2(binary, source / 'solver/target/release' / name)
    if args.threads is None:
        args.threads = max(1, (os.cpu_count() or 4) // args.concurrency)
    (source / 'data').mkdir()
    for path in (ROOT / 'data').glob('*.json'):  # fixtures the oracle and solver read (kick profiles, spans)
        shutil.copy2(path, source / 'data' / path.name)

    if args.data:
        data = Path(args.data).resolve()
    else:
        export = source / '.scratch/export'
        print('Building public export for the sweep data (tools/build_github_pages.py)...', flush=True)
        subprocess.run([sys.executable, 'tools/build_github_pages.py', '--output', str(export)],
                       cwd=ROOT, check=True)
        data = export / 'data'
    if not (data / 'catalog.json').exists():
        sys.exit(f'No catalog.json in {data}')

    wanted = set(args.weapons.split(',')) if args.weapons else None
    excluded = set(args.exclude.split(',')) if args.exclude else set()
    if not args.include_bow:
        excluded.add(COMPOUND_BOW)
    cases = json.loads(subprocess.run(['node', 'tools/sweep_cases.mjs', '--data', str(data), '--modes', args.mode,
                                       *(['--total-budget', str(args.total_budget)] if args.total_budget else [])],
                                      cwd=ROOT, check=True, stdout=subprocess.PIPE).stdout)
    plan = [row for row in cases if (wanted is None or row['id'] in wanted) and row['id'] not in excluded]
    if args.first:
        # Run known-slow cases first so stalls surface early.
        head = args.first.split(',')
        plan.sort(key=lambda row: head.index(row['id']) if row['id'] in head else len(head))
    config = dict(created=stamp, git_head=subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT,
                                                         capture_output=True, text=True).stdout.strip(),
                  dirty=bool(subprocess.run(['git', 'status', '--porcelain'], cwd=ROOT,
                                            capture_output=True, text=True).stdout.strip()),
                  data=str(data), modes=args.mode, seconds=args.seconds, total_budget=args.total_budget, concurrency=args.concurrency,
                  cross_check=args.cross_check, excluded=sorted(excluded), solver='rust',
                  threads=args.threads)
    write_json(sweep / 'config.json', config)
    write_json(sweep / 'plan.json', plan)
    write_json(sweep / 'skipped.json', [])
    print(f'Planned {len(plan)} cases in {sweep.relative_to(ROOT)}')
    print(f'Start: python tools/run_sweep.py run {sweep.relative_to(ROOT).as_posix()}')


# ---------------------------------------------------------------- run

def read_report(path, weapon, mode):
    result = read_json(path)[-1]['full_budget_catalog']
    row, = result['cases']
    assert (row['id'], row['request']['mode']) == (weapon, mode)
    return result, row


def cmd_run(args):
    sweep = Path(args.sweep).resolve()
    config = read_json(sweep / 'config.json')
    if config.get('solver') not in ('rust', 'accelerated'):  # 'accelerated': sweeps planned before the 2026-12-21 rename
        sys.exit('This sweep used the retired Node Exact ordinary solver; plan a new one with run_sweep.py new.')
    plan = read_json(sweep / 'plan.json')
    manifest = sweep / 'status.json'
    previous = read_json(manifest, {'results': [], 'active': []})
    results = previous['results']
    skipped = {case_key(row) for row in read_json(sweep / 'skipped.json', [])}
    done = {case_key(row) for row in results}

    # Re-adopt solver processes from an interrupted runner; drop dead ones so they rerun.
    active = {}
    for entry in previous.get('active', []):
        key = case_key(entry)
        if key not in skipped and case_alive(entry):
            active[entry['pid']] = (None, entry)
    busy = {case_key(entry) for _, entry in active.values()}
    pending = [row for row in plan if case_key(row) not in skipped | done | busy]
    print(f'{len(plan)} planned: {len(done)} finished, {len(active)} active, '
          f'{len(pending)} queued, {len(skipped)} skipped', flush=True)

    source = sweep / 'source'
    env = dict(os.environ)
    node = shutil.which('node')
    flags = {} if os.name != 'nt' else {'creationflags': subprocess.CREATE_NO_WINDOW}

    def save(state):
        write_json(manifest, dict(state=state, planned=len(plan), runner_pid=os.getpid(),
                                  pending=len(pending), results=results,
                                  active=[entry for _, entry in active.values()]))

    # The oracle's brute-force fixtures (data and code self-checks, ~3 min) run once per sweep, not per case.
    fixtures = sweep / 'fixtures.json'
    if not read_json(fixtures, {}).get('passed') and pending:
        print('Verifying oracle fixtures once for the sweep...', flush=True)
        save('verifying fixtures')
        started = time.time()
        # Processes sharing one queue of fixtures, as in tools/verify_rust.mjs; fixtures.log joins their logs.
        children, claims = [], sweep / 'fixture-claims' / time.strftime('%Y%m%d-%H%M%S')
        claims.mkdir(parents=True)
        for i in range(8):
            scratch = sweep / 'fixture-shards' / str(i)
            scratch.mkdir(parents=True, exist_ok=True)
            with (scratch / 'out.json').open('wb') as out, (scratch / 'err.log').open('wb') as err:
                children.append((scratch, subprocess.Popen(
                    [node, 'tests/native_oracle.mjs', config['data'], f'--claims={claims}'],
                    cwd=source, stdout=out, stderr=err, env=dict(env, ACCEL_SCRATCH=str(scratch)), **flags)))
        code = max(abs(child.wait()) for _, child in children)
        (sweep / 'fixtures.log').write_bytes(b''.join((d / name).read_bytes() for d, _ in children for name in ('out.json', 'err.log')))
        # A process only counts the fixtures whose certificate changes with camera weighted; the whole run needs one.
        if not code and not sum(row.get('rust_camera_changes', 0) for d, _ in children for row in read_json(d / 'out.json')):
            code = 1
        write_json(fixtures, dict(passed=code == 0, exit_code=code, seconds=round(time.time() - started, 1)))
        if code:
            write_json(manifest, dict(previous, state='fixtures_failed'))
            sys.exit(f'Oracle fixtures failed (exit {code}); see {sweep / "fixtures.log"}')
        print(f'Fixtures passed in {time.time() - started:.0f} s', flush=True)

    save('running')
    while pending or active:
        skipped = {case_key(row) for row in read_json(sweep / 'skipped.json', [])}
        pending = [row for row in pending if case_key(row) not in skipped]
        for pid, (child, entry) in list(active.items()):
            key = case_key(entry)
            if key in skipped:
                kill_tree(pid)
                del active[pid]
                save('running')
                continue
            code = child.poll() if child else (None if case_alive(entry) else 0)
            if code is None:
                continue
            del active[pid]
            result = dict(entry, certified=0, open=0, errors=1, exit_code=code)
            try:
                report, row = read_report(sweep / entry['report'], entry['id'], entry['mode'])
                result.update({k: report[k] for k in ('certified', 'open', 'errors')})
                solver = row.get('solver', {})
                result.update(elapsed_seconds=row['wall_ms'] / 1000,
                              phases=[dict(phase=p['phase'], seconds=p['elapsed_ms'] / 1000)
                                      for p in solver.get('phases', [])])
                check = row.get('cross_check')
                if check:
                    result['cross_check'] = dict(status=check['status'], reason=check.get('reason'),
                                                 certified_loss=(check.get('certified') or {}).get('loss'),
                                                 coordinate_loss=(check.get('coordinate') or {}).get('loss'),
                                                 seconds=check.get('elapsed_ms', 0) / 1000)
                if row.get('error'):
                    result['error'] = row['error'].splitlines()[0][:200]
            except (OSError, ValueError, KeyError, AssertionError, TypeError) as error:
                result['error'] = str(error)
            if code or not certified(result):
                result['certified'] = 0
            results.append(result)
            print('Finished', entry['weapon'], entry['mode'], 'certified' if result['certified'] else 'NOT certified',
                  flush=True)
            save('running')

        while pending and len(active) < config['concurrency']:
            row = pending.pop(0)
            stem = '-'.join(case_key(row))
            attempt = 1
            while (sweep / f'{stem}-{attempt}.json').exists() or (sweep / f'{stem}-{attempt}.log').exists():
                attempt += 1
            report, log = (sweep / f'{stem}-{attempt}.{suffix}' for suffix in ('json', 'log'))
            overrides = sweep / f'{stem}-request.json'
            if row.get('request'):
                write_json(overrides, row['request'])
            with report.open('xb') as stdout, log.open('xb') as stderr:
                child = subprocess.Popen([
                    node, 'tests/native_oracle.mjs', config['data'], '--full-budget-catalog', '--skip-fixtures',
                    '--require-certificates', f"--weapon={row['id']}", f"--mode={row['mode']}",
                    f"--seconds={config['seconds']}",
                    *([f"--total-budget={config['total_budget']}"] if config.get('total_budget') else []),
                    *([f"--threads={config['threads']}"] if config.get('threads') else []),
                    *([f'--request-overrides={overrides}'] if row.get('request') else []),
                    *(['--cross-check'] if config.get('cross_check', True) else []),
                ], cwd=source, stdout=stdout, stderr=stderr, env=env, **flags)
            active[child.pid] = (child, dict(weapon=row['weapon'], id=row['id'], case=case_key(row)[0], mode=row['mode'], pid=child.pid,
                                             report=report.name, log=log.name, started=time.time()))
            print('Started', row['weapon'], row['mode'], child.pid, flush=True)
            save('running')
        if active:
            # Most Rust cases finish in 1-3 s: refill a freed slot within 0.1 s, not on a 2 s tick.
            time.sleep(0.1)
    failures = sum(not certified(row) for row in results)
    save('complete_with_errors' if failures else 'complete')
    print('Sweep', 'complete_with_errors' if failures else 'complete')


# ---------------------------------------------------------------- status / skip

def last_progress(log):
    try:
        lines = log.read_text(encoding='utf-8', errors='replace').strip().splitlines()
    except OSError:
        return ''
    return lines[-1][:110] if lines else ''


def case_diagnostics(sweep, result):
    """Error/decline/fallback counters, domain reductions and cross-check of one finished case."""
    try:
        row = read_json(sweep / result['report'])[-1]['full_budget_catalog']['cases'][0]
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return Counter(), None, result.get('cross_check')
    solver = row.get('solver') or {}
    counts = Counter()

    def walk(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if key == 'domain_reductions':
                    continue
                if isinstance(item, (int, float)) and not isinstance(item, bool):
                    if item and (key.endswith('_errors') or key in ('declined', 'native_fallbacks')):
                        counts[key] += item
                else:
                    walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(solver.get('phases') or solver)  # the top level repeats the last phase
    return counts, solver.get('domain_reductions'), row.get('cross_check') or result.get('cross_check')


def print_diagnostics(sweep, results):
    errors, checks, flagged = Counter(), Counter(), {}
    for r in results:
        counts, _, check = case_diagnostics(sweep, r)
        errors.update(counts)
        for key in counts:
            flagged.setdefault(key, []).append(r['weapon'])
        checks[(check or {}).get('status', 'not run')] += 1
    if errors:
        print('Errors/declines: !! ' + ', '.join(f"{key} {n} ({', '.join(flagged[key][:3])})"
                                               for key, n in errors.most_common()))
    else:
        print('Errors/declines: none')
    line = 'Coordinate cross-check: ' + ', '.join(f'{key} {n}' for key, n in sorted(checks.items()))
    print(line + ('  !! COORDINATE BEATS A CERTIFICATE' if checks['failed'] else ''))


def cmd_status(args):
    sweep = Path(args.sweep).resolve()
    plan = read_json(sweep / 'plan.json')
    status = read_json(sweep / 'status.json', {'state': 'not started', 'results': [], 'active': []})
    skipped = read_json(sweep / 'skipped.json', [])
    skipped_keys = {case_key(row) for row in skipped}
    results = [r for r in status['results'] if case_key(r) not in skipped_keys]
    ok = [r for r in results if certified(r)]
    bad = [r for r in results if not certified(r)]
    runner = status.get('runner_pid')
    alive = bool(runner) and process_alive(runner)
    queued = len(plan) - len(results) - len(status['active']) - len(skipped)
    print(f"{sweep.name}: {status['state']} (runner {'alive' if alive else 'not running'})")
    print(f'| planned | certified | failed/open | active | queued | skipped |')
    print(f'| {len(plan)} | {len(ok)} | {len(bad)} | {len(status["active"])} | {max(queued, 0)} | {len(skipped)} |')
    if results:
        print()
        print_diagnostics(sweep, results)
    if status['active']:
        print('\nActive:')
        for entry in status['active']:
            minutes = (time.time() - entry.get('started', time.time())) / 60
            print(f"- {entry['weapon']} {entry['mode']} ({minutes:.0f} min): {last_progress(sweep / entry['log'])}")
    if bad:
        print('\nNot certified:')
        for r in bad:
            check = r.get('cross_check') or {}
            beaten = (f" (certified {check.get('certified_loss')}, coordinate {check.get('coordinate_loss')})"
                      if check.get('status') == 'failed' else '')
            print(f"- {r['weapon']} {r['mode']}: open={r.get('open')} errors={r.get('errors')} {r.get('error', '')}{beaten}")
    if ok and args.slowest:
        print(f'\nSlowest {args.slowest} certified:')
        for r in sorted(ok, key=lambda r: -r.get('elapsed_seconds', 0))[:args.slowest]:
            print(f"- {r['weapon']} {r['mode']}: {r.get('elapsed_seconds', 0) / 60:.1f} min")


def cmd_skip(args):
    sweep = Path(args.sweep).resolve()
    status = read_json(sweep / 'status.json', {'active': []})
    skipped = read_json(sweep / 'skipped.json', [])
    plan = read_json(sweep / 'plan.json')
    done = {case_key(row) for row in skipped}
    for row in plan:
        if args.weapon not in (row['id'], case_key(row)[0]) or args.mode not in (None, row['mode']) or case_key(row) in done:
            continue
        entry = next((e for e in status['active'] if case_key(e) == case_key(row)), None)
        stopped = bool(entry) and case_alive(entry)
        if stopped:
            kill_tree(entry['pid'])
        skipped.append(dict(row, reason=args.reason, **({'report': entry['report'], 'log': entry['log']}
                                                          if entry else {})))
        print(f"Skipped {row['weapon']} {row['mode']}{' (stopped pid %d)' % entry['pid'] if stopped else ''}")
    write_json(sweep / 'skipped.json', skipped)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    new = sub.add_parser('new', help='plan a sweep and snapshot the solver source')
    new.add_argument('name', help='sweep name; a timestamp is appended')
    new.add_argument('--mode', default='bd', help='comma list of bd (Detonation), sol (Operations), mp (Warfare)')
    new.add_argument('--weapons', help='comma list of weapon ids (default: all)')
    new.add_argument('--exclude', help='comma list of weapon ids to exclude')
    new.add_argument('--include-bow', action='store_true', help='include the Compound Bow (excluded by default)')
    new.add_argument('--first', help='comma list of weapon ids to run first')
    new.add_argument('--data', help='existing export data dir (default: build a fresh export)')
    new.add_argument('--seconds', type=int, default=0, help='per-case time limit; 0 = no limit (default)')
    new.add_argument('--total-budget', type=int, help='Operations: one budget for every entry, weapon included (default: the '
                     'smallest of 500,000, 1,000,000 and 1,500,000 that leaves 200,000 for its free parts)')
    new.add_argument('--concurrency', type=int, default=4, help='cases at once (default 4)')
    new.add_argument('--solver', choices=('rust',), default='rust',
                     help='rust (solver/; the only solver, accepted for old command lines)')
    new.add_argument('--threads', type=int, help='solver threads per case (default: logical CPUs / concurrency)')
    new.add_argument('--no-cross-check', dest='cross_check', action='store_false',
                     help='skip the Coordinate passes cross-check of each certified Max')
    run = sub.add_parser('run', help='start or resume a sweep (re-adopts live solver processes)')
    run.add_argument('sweep')
    status = sub.add_parser('status', help='print a compact status table')
    status.add_argument('sweep')
    status.add_argument('--slowest', type=int, default=5)
    skip = sub.add_parser('skip', help='stop one weapon and keep the rest of the sweep running')
    skip.add_argument('sweep')
    skip.add_argument('weapon', help='weapon id (all its entries), or one entry: <weapon id>+<timing part id>')
    skip.add_argument('--mode', help='only this mode (default: all planned modes)')
    skip.add_argument('--reason', default='Stopped on request')
    args = parser.parse_args()
    {'new': cmd_new, 'run': cmd_run, 'status': cmd_status, 'skip': cmd_skip}[args.command](args)


if __name__ == '__main__':
    main()
