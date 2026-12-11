"""Run, resume, inspect and control an Exact ordinary arsenal sweep.

A sweep solves one certified Exact ordinary search per weapon and mode through
tests/exact_ordinary_native_oracle.mjs. Each sweep lives in its own directory
under .scratch/ and runs against a frozen snapshot of the solver source, so
editing tools/ while a sweep runs never changes the code it measures.

    python tools/run_sweep.py new detonation --mode bd            # plan + snapshot
    python tools/run_sweep.py run .scratch/detonation-<stamp>      # start or resume
    python tools/run_sweep.py status .scratch/detonation-<stamp>   # compact table + diagnostics
    python tools/run_sweep.py skip .scratch/detonation-<stamp> 18040000003 --reason "stalled"

Files in the sweep directory: config.json, plan.json, status.json (live
manifest), skipped.json, <id>-<mode>-<attempt>.json (oracle report) and .log
(progress lines, readable by tools/solver_monitor.mjs).

`new --solver accelerated` runs each case with the Accelerated solver (Rust,
solver/; the oracle's --solver=accelerated) instead of the Node pool. The
snapshot then also freezes the release binary (build it first:
cargo build --release --manifest-path solver/Cargo.toml). Each case uses
4 cases run at once, each with a quarter of the logical CPUs (--concurrency
and --threads to change; certificates do not depend on the thread count);
--workers, --partitions and GPU starts do not apply.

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
GPU_MODULE = '.scratch/node-gpu-benchmark'  # Node WebGPU (tools/ordinary_gpu_pattern_process.mjs)


def link_gpu_module(source):
    """Link the repo's Node WebGPU module into a snapshot (junction on Windows, symlink elsewhere).

    Never delete through the link: remove the link itself (os.rmdir / os.unlink), not its target."""
    module = ROOT / GPU_MODULE
    if not (module / 'node_modules/webgpu').is_dir():
        print(f'WARNING: {GPU_MODULE}/node_modules/webgpu is missing; GPU start ranking will fall back to CPU.',
              flush=True)
        return False
    link = source / GPU_MODULE
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == 'nt':
        import _winapi
        _winapi.CreateJunction(str(module), str(link))
    else:
        os.symlink(module, link, target_is_directory=True)
    return True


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
    accelerated = args.solver == 'accelerated'
    if accelerated:
        # Freeze the release binary with the source, so rebuilding solver/ never changes a running sweep.
        name = 'accelerated.exe' if os.name == 'nt' else 'accelerated'
        binary = ROOT / 'solver/target/release' / name
        if not binary.exists():
            sys.exit(f'No {binary}; build it: cargo build --release --manifest-path solver/Cargo.toml')
        (source / 'solver/target/release').mkdir(parents=True)
        shutil.copy2(binary, source / 'solver/target/release' / name)
        args.gpu = False
    if args.concurrency is None:
        args.concurrency = 4
    if accelerated and args.threads is None:
        args.threads = max(1, (os.cpu_count() or 4) // args.concurrency)
    if args.gpu:
        link_gpu_module(source)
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

    catalog = read_json(data / 'catalog.json')
    wanted = set(args.weapons.split(',')) if args.weapons else None
    excluded = set(args.exclude.split(',')) if args.exclude else set()
    if not args.include_bow:
        excluded.add(COMPOUND_BOW)
    plan = [dict(weapon=w['name'], id=w['id'], mode=mode)
            for mode in args.mode.split(',')
            for w in catalog['weapons']
            if (wanted is None or w['id'] in wanted) and w['id'] not in excluded]
    if args.first:
        # Run known-slow cases first so stalls surface early.
        head = args.first.split(',')
        plan.sort(key=lambda row: head.index(row['id']) if row['id'] in head else len(head))
    config = dict(created=stamp, git_head=subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT,
                                                         capture_output=True, text=True).stdout.strip(),
                  dirty=bool(subprocess.run(['git', 'status', '--porcelain'], cwd=ROOT,
                                            capture_output=True, text=True).stdout.strip()),
                  data=str(data), modes=args.mode, seconds=args.seconds, workers=args.workers,
                  partitions=args.partitions, concurrency=args.concurrency, gpu=args.gpu,
                  cross_check=args.cross_check, excluded=sorted(excluded), solver=args.solver,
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
    plan = read_json(sweep / 'plan.json')
    manifest = sweep / 'status.json'
    previous = read_json(manifest, {'results': [], 'active': []})
    results = previous['results']
    skipped = {(row['id'], row['mode']) for row in read_json(sweep / 'skipped.json', [])}
    done = {(row['id'], row['mode']) for row in results}

    # Re-adopt solver processes from an interrupted runner; drop dead ones so they rerun.
    active = {}
    for entry in previous.get('active', []):
        key = (entry['id'], entry['mode'])
        if key not in skipped and case_alive(entry):
            active[entry['pid']] = (None, entry)
    busy = {(entry['id'], entry['mode']) for _, entry in active.values()}
    pending = [row for row in plan if (row['id'], row['mode']) not in skipped | done | busy]
    print(f'{len(plan)} planned: {len(done)} finished, {len(active)} active, '
          f'{len(pending)} queued, {len(skipped)} skipped', flush=True)

    source = sweep / 'source'
    env = dict(os.environ)
    if config['gpu']:
        env['DF_GPU_STARTS'] = '1'
    node = shutil.which('node')
    flags = {} if os.name != 'nt' else {'creationflags': subprocess.CREATE_NO_WINDOW}
    accelerated = config.get('solver') == 'accelerated'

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
        with (sweep / 'fixtures.log').open('wb') as out:
            code = subprocess.run([node, 'tests/exact_ordinary_native_oracle.mjs', config['data'],
                                   *(['--accelerated'] if accelerated else [])],
                                  cwd=source, stdout=out, stderr=subprocess.STDOUT, env=env, **flags).returncode
        write_json(fixtures, dict(passed=code == 0, exit_code=code, seconds=round(time.time() - started, 1)))
        if code:
            write_json(manifest, dict(previous, state='fixtures_failed'))
            sys.exit(f'Oracle fixtures failed (exit {code}); see {sweep / "fixtures.log"}')
        print(f'Fixtures passed in {time.time() - started:.0f} s', flush=True)

    save('running')
    while pending or active:
        skipped = {(row['id'], row['mode']) for row in read_json(sweep / 'skipped.json', [])}
        pending = [row for row in pending if (row['id'], row['mode']) not in skipped]
        for pid, (child, entry) in list(active.items()):
            key = (entry['id'], entry['mode'])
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
                report, row = read_report(sweep / entry['report'], *key)
                result.update({k: report[k] for k in ('certified', 'open', 'errors')})
                solver = row.get('solver', {})
                result.update(elapsed_seconds=row['wall_ms'] / 1000, gpu=solver.get('gpu_starts'),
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
            stem = f"{row['id']}-{row['mode']}"
            attempt = 1
            while (sweep / f'{stem}-{attempt}.json').exists() or (sweep / f'{stem}-{attempt}.log').exists():
                attempt += 1
            report, log = (sweep / f'{stem}-{attempt}.{suffix}' for suffix in ('json', 'log'))
            with report.open('xb') as stdout, log.open('xb') as stderr:
                child = subprocess.Popen([
                    node, 'tests/exact_ordinary_native_oracle.mjs', config['data'], '--full-budget-catalog', '--skip-fixtures',
                    '--staged', '--require-certificates', f"--weapon={row['id']}", f"--mode={row['mode']}",
                    f"--seconds={config['seconds']}", f"--workers={config['workers']}",
                    f"--partitions={config['partitions']}",
                    *(['--solver=accelerated'] if accelerated else []),
                    *([f"--threads={config['threads']}"] if accelerated and config.get('threads') else []),
                    *(['--cross-check'] if config.get('cross_check', True) else []),
                    *([f"--start-report={row['start_report']}"] if row.get('start_report') and not accelerated else []),
                ], cwd=source, stdout=stdout, stderr=stderr, env=env, **flags)
            active[child.pid] = (child, dict(weapon=row['weapon'], id=row['id'], mode=row['mode'], pid=child.pid,
                                             report=report.name, log=log.name, started=time.time()))
            print('Started', row['weapon'], row['mode'], child.pid, flush=True)
            save('running')
        if active:
            # Most Accelerated cases finish in 1-3 s: refill a freed slot within 0.1 s, not on a 2 s tick.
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
    gpu = Counter((r.get('gpu') or {}).get('status', 'none') for r in results)
    reasons = Counter(((r.get('gpu') or {}).get('reason') or '').splitlines()[0][:60]
                      for r in results if (r.get('gpu') or {}).get('status') == 'fallback')
    line = 'GPU starts: ' + ', '.join(f'{key} {gpu[key]}' for key in ('ranked', 'fallback', 'skipped', 'none') if gpu[key])
    if gpu['fallback']:
        line += '  !! FALLBACK: ' + '; '.join(f'{reason} ({n})' for reason, n in reasons.most_common(2))
    if read_json(sweep / 'config.json', {}).get('solver') == 'accelerated':
        line = 'Solver: accelerated (Rust; no GPU starts, partitions or domain-reduction accounting)'
    print(line or 'GPU starts: no finished cases')
    errors, reductions, checks, flagged, unrecorded = Counter(), Counter(), Counter(), {}, 0
    for r in results:
        counts, domain, check = case_diagnostics(sweep, r)
        errors.update(counts)
        for key in counts:
            flagged.setdefault(key, []).append(r['weapon'])
        if domain is None:
            unrecorded += 1
        else:
            reductions.update(domain)
        checks[(check or {}).get('status', 'not run')] += 1
    if errors:
        print('Errors/declines: !! ' + ', '.join(f"{key} {n} ({', '.join(flagged[key][:3])})"
                                               for key, n in errors.most_common()))
    else:
        print('Errors/declines: none (*_errors, mount-bound declined, calibration native_fallbacks all 0)')
    print('Domain reductions: ' + (', '.join(f'{key} {n}' for key, n in sorted(reductions.items())) or 'none') +
          (f'  ({unrecorded} cases predate search-scope accounting)' if unrecorded else '') +
          ('  !! UNEXPLAINED' if reductions['unexplained'] else ''))
    line = 'Coordinate cross-check: ' + ', '.join(f'{key} {n}' for key, n in sorted(checks.items()))
    print(line + ('  !! COORDINATE BEATS A CERTIFICATE' if checks['failed'] else ''))


def cmd_status(args):
    sweep = Path(args.sweep).resolve()
    plan = read_json(sweep / 'plan.json')
    status = read_json(sweep / 'status.json', {'state': 'not started', 'results': [], 'active': []})
    skipped = read_json(sweep / 'skipped.json', [])
    skipped_keys = {(row['id'], row['mode']) for row in skipped}
    results = [r for r in status['results'] if (r['id'], r['mode']) not in skipped_keys]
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
    modes = [args.mode] if args.mode else sorted({row['mode'] for row in plan})
    for mode in modes:
        if any(row['id'] == args.weapon and row['mode'] == mode for row in skipped):
            continue
        entry = next((e for e in status['active'] if e['id'] == args.weapon and e['mode'] == mode), None)
        row = next((r for r in plan if r['id'] == args.weapon and r['mode'] == mode), None)
        if not row:
            continue
        stopped = bool(entry) and case_alive(entry)
        if stopped:
            kill_tree(entry['pid'])
        skipped.append(dict(row, reason=args.reason, **({'report': entry['report'], 'log': entry['log']}
                                                          if entry else {})))
        print(f"Skipped {row['weapon']} {mode}{' (stopped pid %d)' % entry['pid'] if stopped else ''}")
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
    new.add_argument('--workers', type=int, default=6, help='CPU workers per case (default 6)')
    new.add_argument('--partitions', type=int, default=32, help='partitions per phase (default 32)')
    new.add_argument('--concurrency', type=int, default=None,
                     help='cases at once (default 4)')
    new.add_argument('--solver', choices=('node', 'accelerated'), default='node',
                     help='node (Exact ordinary pool, default) or accelerated (Rust, solver/)')
    new.add_argument('--threads', type=int, help='Accelerated solver threads per case (default: logical CPUs / concurrency)')
    new.add_argument('--no-gpu', dest='gpu', action='store_false', help='disable hardware acceleration starts')
    new.add_argument('--no-cross-check', dest='cross_check', action='store_false',
                     help='skip the Coordinate passes cross-check of each certified Max')
    run = sub.add_parser('run', help='start or resume a sweep (re-adopts live solver processes)')
    run.add_argument('sweep')
    status = sub.add_parser('status', help='print a compact status table')
    status.add_argument('sweep')
    status.add_argument('--slowest', type=int, default=5)
    skip = sub.add_parser('skip', help='stop one weapon and keep the rest of the sweep running')
    skip.add_argument('sweep')
    skip.add_argument('weapon', help='weapon id')
    skip.add_argument('--mode', help='only this mode (default: all planned modes)')
    skip.add_argument('--reason', default='Stopped on request')
    args = parser.parse_args()
    {'new': cmd_new, 'run': cmd_run, 'status': cmd_status, 'skip': cmd_skip}[args.command](args)


if __name__ == '__main__':
    main()
