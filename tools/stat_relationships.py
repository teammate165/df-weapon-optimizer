"""Minor-stat relationship study: which detailed stats move together, trade off, or are fixed copies.

Findings and method: docs/mechanics/minor_stat_relationships.md.

    python tools/stat_relationships.py collect [--mode sol] [--randoms 400] [--jobs 6] [--out .scratch/stat-relationships]
    python tools/stat_relationships.py analyze [--out .scratch/stat-relationships]

collect writes one <weapon>.json per weapon (tools/stat_relationships_collect.mjs; about 7 s each with 400 random
builds); analyze reads them and writes summary.json. Needs the local inputs the Workshop server needs.
"""
import argparse
import json
import math
import statistics
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FAMILY = {'recoil': 'Control', 'raw': 'Control', 'handling': 'Handling', 'stability': 'Stability',
          'waist': 'Accuracy', 'weaponStats': 'Weapon'}
PANEL = ['recoilControl', 'handling', 'stability', 'waistAccuracy']
# One representative per group of exact copies (see docs): isolation and slider summaries use these.
REPRESENTATIVE = [
    'recoil.adsVerticalSpan', 'recoil.adsHorizontalSpan', 'recoil.gunStabilityVerticalRms', 'recoil.gunStabilityHorizontalRms',
    'recoil.gunKickHorizontal', 'recoil.gunKickVertical', 'raw.randomKickIntensity', 'raw.springKickIntensity',
    'handling.adsTimeMs', 'handling.sprintToFireMs', 'handling.adsMoveSpeed', 'handling.walkSpeed', 'handling.reloadTime',
    'stability.breathRangeDeg', 'stability.holdBreathSeconds', 'stability.holdBreathRecoilScale', 'stability.beHitScale',
    'stability.moveStability', 'stability.fireCameraStability', 'waist.hipSpreadDeg', 'waist.aimSpreadDeg',
    'weaponStats.validDamageRangeMeters', 'weaponStats.muzzleVelocityMps', 'weaponStats.fireRateRpm',
    'weaponStats.magazineCapacity']


def collect(args):
    sys.path.insert(0, str(ROOT / 'tools'))
    import builder_server as server
    out = Path(args.out)
    payloads = out / 'payloads'
    payloads.mkdir(parents=True, exist_ok=True)
    data = server.catalog()

    def run(weapon_id):
        payload = payloads / f'{weapon_id}.json'
        payload.write_text(json.dumps({'pack': server.pack(weapon_id), **{k: data[k] for k in ('shop', 'prices', 'provenance')}}), 'utf-8')
        result = subprocess.run(['node', str(ROOT / 'tools/stat_relationships_collect.mjs'), str(payload), str(server.REFERENCE),
                                 args.mode, str(args.randoms), str(out / f'{weapon_id}.json')],
                                cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
        payload.unlink()
        return (result.stdout or result.stderr).strip().splitlines()[-1]

    with ThreadPoolExecutor(args.jobs) as pool:
        for line in pool.map(run, sorted(server.MANIFEST['weaponPacks'])):
            print(line, flush=True)
    payloads.rmdir()


def rank(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    ranks = [0.0] * len(xs)
    i = 0
    while i < len(xs):
        j = i
        while j + 1 < len(xs) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            ranks[order[k]] = (i + j) / 2
        i = j + 1
    return ranks


def pearson(a, b):
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    sa = math.sqrt(sum((x - ma) ** 2 for x in a))
    sb = math.sqrt(sum((y - mb) ** 2 for y in b))
    if sa < 1e-12 or sb < 1e-12:
        return None
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb)


def varies(xs):
    return max(xs) - min(xs) > 1e-9 * max(1, abs(max(xs)))


def moved(delta, stock, path):
    return path in delta and abs(delta[path]) > 1e-7 * max(1, abs(stock.get(path, 1)))


def analyze(args):
    out = Path(args.out)
    data = [json.loads(p.read_text('utf-8')) for p in sorted(out.glob('18*.json'))]
    defs = json.loads(subprocess.run(
        ['node', '-e', "import('./builder/stat-definitions.js').then(m=>console.log(JSON.stringify(m.statDefinitions)))"],
        cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    better = {d['path']: d['better'] for d in defs}
    stats = [d['path'] for d in defs if not d['path'].startswith('panel.')] + ['raw.randomKickIntensity', 'raw.springKickIntensity']
    better.update({'raw.randomKickIntensity': -1, 'raw.springKickIntensity': -1})
    key = lambda a, b: f'{a}|{b}'

    # Inventory: on how many weapons a stat changes, and its typical range relative to stock.
    inventory = {}
    for p in stats:
        present = [d for d in data if p in d['stock']]
        rel, changing = [], 0
        for d in present:
            xs = [r['stats'][p] for r in d['randoms'] if p in r['stats']] + [d['stock'][p]]
            if varies(xs):
                changing += 1
                if d['stock'][p]:
                    rel.append((min(xs) / d['stock'][p], max(xs) / d['stock'][p]))
        stocks = [d['stock'][p] for d in present]
        inventory[p] = dict(family=FAMILY[p.split('.')[0]], weapons=len(present), changes_on=changing,
                            stock_min=min(stocks, default=None), stock_max=max(stocks, default=None),
                            rel_min=statistics.median(r[0] for r in rel) if rel else None,
                            rel_max=statistics.median(r[1] for r in rel) if rel else None)

    # Exact relations over each weapon's stock + random builds: identical, constant ratio, or affine.
    exact, ratios = defaultdict(Counter), defaultdict(set)
    rho, major = defaultdict(list), defaultdict(list)
    for d in data:
        rows = [d['stock']] + [r['stats'] for r in d['randoms']]
        var = [p for p in stats if all(p in r for r in rows) and varies([r[p] for r in rows])]
        for a, b in combinations(var, 2):
            xa, xb = [r[a] for r in rows], [r[b] for r in rows]
            if all(abs(x - y) < 1e-9 * max(1, abs(x)) for x, y in zip(xa, xb)):
                exact[key(a, b)]['identical'] += 1
            elif all(abs(y) > 1e-12 for y in xb) and (q := [x / y for x, y in zip(xa, xb)]) and max(q) - min(q) < 1e-6 * max(1, abs(q[0])):
                exact[key(a, b)]['ratio'] += 1
                ratios[key(a, b)].add(round(q[0], 6))
            elif (c := pearson(xa, xb)) is not None and abs(c) > 1 - 1e-9:
                exact[key(a, b)]['affine' + ('+' if c > 0 else '-')] += 1
        # Spearman over random builds only, per weapon; also main-stat points against everything.
        randoms = [r['stats'] for r in d['randoms']]
        rvar = [p for p in var if varies([r[p] for r in randoms])]
        ranks = {p: rank([r[p] for r in randoms]) for p in rvar}
        points = {k: [r['panel'][k] for r in d['randoms']] for k in PANEL}
        for k in PANEL:
            if varies(points[k]):
                ranks['panel.' + k] = rank(points[k])
        for a, b in combinations(list(ranks), 2):
            if (c := pearson(ranks[a], ranks[b])) is not None:
                (major if a.startswith('panel.') and b.startswith('panel.') else rho)[key(a, b)].append(c)
    summarize = lambda table: {k: dict(weapons=len(v), median=round(statistics.median(v), 4),
                                       positive=round(sum(x > 0.3 for x in v) / len(v), 3),
                                       negative=round(sum(x < -0.3 for x in v) / len(v), 3)) for k, v in table.items() if len(v) >= 5}

    # Single changes: how often two stats move in the same change, and in which benefit direction.
    pairs = defaultdict(lambda: [0, 0, 0])  # same direction, opposite direction, only one moved
    slider = defaultdict(lambda: defaultdict(Counter))
    slider_moves = Counter()
    isolation = {p: Counter() for p in REPRESENTATIVE}
    for d in data:
        for change in d['interventions']:
            delta = change['delta']
            moving = {p for p in stats if moved(delta, d['stock'], p)}
            for a, b in combinations([p for p in stats if p in delta], 2):
                if a in moving and b in moving:
                    pairs[key(a, b)][0 if (delta[a] > 0) == (delta[b] > 0) else 1] += 1
                elif a in moving or b in moving:
                    pairs[key(a, b)][2] += 1
            rep = [p for p in REPRESENTATIVE if p in moving]
            families = {FAMILY[p.split('.')[0]] for p in rep}
            for p in rep:
                isolation[p]['moves'] += 1
                isolation[p]['family_only'] += families == {FAMILY[p.split('.')[0]]}
                isolation[p]['alone'] += not [q for q in rep if q != p and not (p.startswith('raw.') and q.startswith('raw.'))]
            if change['kind'] == 'tune':
                kind = change['tune'].split(':tune:')[1].split(':')[0]
                slider_moves[kind] += 1
                for p in rep:
                    if better.get(p):
                        good = (delta[p] * change['value'] > 0) == (better[p] > 0)
                        slider[kind][p]['better_at_plus' if good else 'worse_at_plus'] += 1
    comove = {}
    for k, (same, opposite, single) in pairs.items():
        a, b = k.split('|')
        both = same + opposite
        if both < 20:
            continue
        sign = better.get(a, 0) * better.get(b, 0)
        comove[k] = dict(shared=both, coupling=round(both / (both + single), 4), same_direction=round(same / both, 4),
                         same_benefit=None if sign == 0 else round((same if sign > 0 else opposite) / both, 4))

    summary = dict(weapons=len(data), mode=data[0]['mode'], changes=sum(len(d['interventions']) for d in data),
                   random_builds=sum(len(d['randoms']) for d in data), failures=sum(d['failures'] for d in data),
                   inventory=inventory, exact={k: dict(v) for k, v in exact.items()},
                   ratios={k: sorted(v)[:12] for k, v in ratios.items()},
                   random_build_spearman=summarize(rho), main_stat_spearman=summarize(major), single_changes=comove,
                   sliders={k: dict(moves=slider_moves[k], stats={p: dict(c) for p, c in v.items()}) for k, v in slider.items()},
                   isolation={p: dict(c) for p, c in isolation.items() if c})
    (out / 'summary.json').write_text(json.dumps(summary, indent=1), 'utf-8')
    print(f"{summary['weapons']} weapons, {summary['changes']} single changes, {summary['random_builds']} random builds, "
          f"{summary['failures']} failures -> {out / 'summary.json'}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    c = sub.add_parser('collect')
    c.add_argument('--mode', default='sol', choices=('sol', 'bd', 'mp'))
    c.add_argument('--randoms', type=int, default=400)
    c.add_argument('--jobs', type=int, default=6)
    a = sub.add_parser('analyze')
    for p in (c, a):
        p.add_argument('--out', default=str(ROOT / '.scratch/stat-relationships'))
    args = parser.parse_args()
    collect(args) if args.command == 'collect' else analyze(args)


if __name__ == '__main__':
    main()
