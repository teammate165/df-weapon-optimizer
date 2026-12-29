"""CPU cycles of solver builds on recorded questions: one thread each, pinned to even CPUs, the builds back to back.

    python tools/solver_cycles.py old=<exe>,new=<exe> trade:30+tiers:20+plain:20 [--seconds 20] [--worst 5]
    python tools/solver_cycles.py old=<exe>,new=<exe> 8f2bce38,90b0e452 --nudge 12

Questions: those of tools/replay_questions.mjs (--questions), as <kind>:<count>, spread evenly, or as id prefixes.
--nudge N asks each trade N times with its recoil cap moved by up to 1%. A single trade is luck: a change of 0.1% in the cap can
take three times the work. Judge a change to All-Round by these medians, not by one question. Cycles hold still while the PC is in use.
"""
import argparse
import collections
import ctypes
import json
import queue
import statistics
import subprocess
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KINDS = ('trade', 'tiers', 'quick', 'plain', 'custom', 'alternates')


def kind(request):
    quick = request.get('quick')
    if quick:
        return 'tiers' if quick.get('tiers') else 'trade' if quick.get('trade') else 'quick'
    return 'custom' if request.get('objective') else 'alternates' if request.get('alternates') else 'plain'


def choose(asked, questions):
    """`questions`: {id: question}; `asked`: '<kind>:<count>+...' or '<id prefix>,...'."""
    if ':' not in asked:
        return [next(i for i in sorted(questions) if i.startswith(prefix)) for prefix in asked.split(',')]
    chosen = []
    for part in asked.split('+'):
        name, count = part.split(':')
        if name not in KINDS:
            raise SystemExit(f'Unknown kind {name}; one of {", ".join(KINDS)}')
        ids = [i for i in sorted(questions) if kind(questions[i]['request']) == name]
        chosen += ids[::max(1, len(ids) // int(count))][:int(count)]
    return chosen


def nudged(request, count):
    """The request with its recoil cap moved evenly over 1%; unchanged for one version."""
    if count == 1:
        return [request]
    return [{**request, 'recoil_max': request['recoil_max'] * (1 + 0.02 * (k / (count - 1) - 0.5))} for k in range(count)]


def cycles(exe, data, seconds, cpu):
    kernel = ctypes.windll.kernel32
    process = subprocess.Popen([exe, 'solve', '--stdin', '--seconds', str(seconds), '--threads', '1'], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    kernel.SetProcessAffinityMask(int(process._handle), 1 << cpu)
    out, _ = process.communicate(data)
    count = ctypes.c_ulonglong()
    kernel.QueryProcessCycleTime(int(process._handle), ctypes.byref(count))
    if process.returncode not in (0, 2):
        raise SystemExit(f'{exe} failed; run tools/replay_questions.mjs to see why')
    result = json.loads(out.decode().strip().split('\n')[-1])
    return count.value / 1e9, result['stats']['nodes'], result['search_complete'] or not (result['results'] or result['interrupted'])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('builds')
    parser.add_argument('asked')
    parser.add_argument('--nudge', type=int, default=1)
    parser.add_argument('--seconds', type=float, default=20)
    parser.add_argument('--worst', type=int, default=5)
    parser.add_argument('--questions', type=Path, default=ROOT / '.scratch/rust/questions')
    args = parser.parse_args()
    builds = [(name, str(Path(exe).resolve())) for name, exe in (b.split('=', 1) for b in args.builds.split(','))]
    questions = {f.stem: json.loads(f.read_text('utf-8')) for f in args.questions.glob('*.json')}
    chosen = choose(args.asked, questions)
    if args.nudge > 1 and any('recoil_max' not in questions[i]['request'] for i in chosen):
        raise SystemExit('--nudge moves the recoil cap: choose trades')
    todo, done, failed = queue.Queue(), collections.defaultdict(list), []
    for i in chosen:
        for k, request in enumerate(nudged(questions[i]['request'], args.nudge)):
            todo.put((i, k, request))

    def work(cpu):
        while not failed:
            try:
                i, k, request = todo.get_nowait()
            except queue.Empty:
                return
            model = (args.questions / 'models' / f"{questions[i]['model']}.json").read_text('utf-8').strip()
            data = f'{model}\n{json.dumps(request)}\n'.encode()
            for j in range(len(builds)):
                name, exe = builds[(k + j) % len(builds)]
                try:
                    done[i, name].append(cycles(exe, data, args.seconds, cpu))
                except SystemExit as error:
                    failed.append(error)
                    return

    threads = [threading.Thread(target=work, args=(cpu,)) for cpu in range(0, 16, 2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if failed:
        raise failed[0]
    base = builds[0][0]
    if args.nudge > 1:
        for i in chosen:
            for name, _ in builds:
                runs = done[i, name]
                own = sorted(r[0] for r in runs)
                print(f'{i[:8]} {name:8} median {statistics.median(own):6.2f} G, mean {statistics.mean(own):6.2f}, {own[0]:.2f} to {own[-1]:.2f}; '
                      f'nodes {statistics.median(r[1] for r in runs):.0f}; open {sum(not r[2] for r in runs)}')
        return
    for name_of_kind in [k for k in KINDS if any(kind(questions[i]['request']) == k for i in chosen)] + ['all']:
        ids = [i for i in chosen if name_of_kind in ('all', kind(questions[i]['request']))]
        whole = sum(done[i, base][0][0] for i in ids)
        print(f'{name_of_kind:10} {len(ids):4}', *(f'{name}: {sum(done[i, name][0][0] for i in ids):.1f} G, {sum(done[i, name][0][0] for i in ids) / whole:.3f}, '
              f'open {sum(not done[i, name][0][2] for i in ids)}' for name, _ in builds), sep=' | ')
    for name, _ in builds[1:]:
        worst = sorted(chosen, key=lambda i: done[i, base][0][0] - done[i, name][0][0])[:args.worst]
        print(f'worst for {name}:', '; '.join(f'{i[:8]} {done[i, base][0][0]:.1f} to {done[i, name][0][0]:.1f}' for i in worst))


if __name__ == '__main__':
    main()
