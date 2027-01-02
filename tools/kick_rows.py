"""Which firing-kick row (WeaponFiringAnimTable) does a weapon use? Scores rival rows on a recording of single aimed shots.

    python tools/kick_rows.py <video> --rows 汤姆逊,AR57 [--shots ms,ms,...]

Record 15+ single aimed shots about 1 s apart: red dot sight, no laser fitted (its beam is red too), no mouse input, 1920x1080, 60 FPS, ammo counter visible.
Tracks the red dot near the screen centre and fits each row's own sideways return curve to every shot. A row's shots must
fall in its random range plus its fixed path (GunKickTrans, read at the shot's start); right is positive. `outside` counts
the shots that cannot come from the row. Prove the setup on a gun with a known row first: the M4A1 (row M4A1).
SCALE was measured on the M4A1 and the Thompson with this dot at default sensitivity and field of view.
Row names as `client_table.py rows WeaponFiringAnimTable --merged` prints them. Needs ffmpeg and numpy.
"""
import argparse
import json
import re
import subprocess
import sys
from collections import deque
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
SCALE, START_MS, MARGIN = 25.5, 30, 0.05  # px per row unit; kick start after the ammo counter; row units
BOX, FRAMES, WINDOW = 240, 36, slice(4, 32)
EXPORTER = Path.home() / 'df-gamedata/exporter/bin/Release/net10.0/dfx.exe'
CURVES = Path(__file__).resolve().parents[1] / '.scratch/kick-curves'  # one folder per client version


def dots(frame):
    """Red spots of one frame: (x, y) from the box's corner, weighted by how red they are."""
    red = frame[..., 0] - np.maximum(frame[..., 1], frame[..., 2])
    on, found = red > 45, []
    for y, x in zip(*np.nonzero(on)):
        if not on[y, x]:
            continue
        on[y, x], queue, spot = False, deque([(y, x)]), []
        while queue:
            i, j = queue.popleft()
            spot.append((i, j))
            for u in range(max(i - 1, 0), min(i + 2, BOX)):
                for w in range(max(j - 1, 0), min(j + 2, BOX)):
                    if on[u, w]:
                        on[u, w] = False
                        queue.append((u, w))
        if 2 <= len(spot) <= 120:
            p = np.array(spot)
            weight = red[p[:, 0], p[:, 1]].astype(float)
            found.append(np.array([(p[:, 1] * weight).sum(), (p[:, 0] * weight).sum()]) / weight.sum())
    return found


def track(video, shots):
    """Sideways dot position (px from its rest) in the frames after each shot; nan where the flash hides it."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-vf', f'fps=60,crop={BOX}:{BOX}:{960 - BOX // 2}:{540 - BOX // 2}',
                          '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    frames = np.frombuffer(raw, np.uint8).reshape(-1, BOX, BOX, 3).astype(np.int16)
    paths = []
    for ms in shots:
        k = round(ms * .06)
        before = [d for f in range(max(k - 12, 0), max(k - 3, 0)) for d in dots(frames[f])]
        if not before or k + FRAMES > len(frames):
            continue
        nearest = min(before, key=lambda d: np.hypot(*(d - BOX / 2)))
        rest = last = np.median([d for d in before if np.hypot(*(d - nearest)) < 4], axis=0)
        path = []
        for f in range(k, k + FRAMES):
            near = [d for d in dots(frames[f]) if np.hypot(*(d - rest)) < 45]
            if near:
                last = min(near, key=lambda d: np.hypot(*(d - last)))
            path.append(last[0] - rest[0] if near else np.nan)
        paths.append(path)
    return np.array(paths, float).reshape(-1, FRAMES)


def evaluate(keys, t):
    """A cubic client curve at times t; 0 outside its keys."""
    out = np.zeros_like(t, dtype=float)
    for a, b in zip(keys, keys[1:]):
        h = b['Time'] - a['Time']
        on = (t >= a['Time']) & (t <= b['Time'])
        u = (t[on] - a['Time']) / h
        out[on] = ((2 * u**3 - 3 * u**2 + 1) * a['Value'] + (u**3 - 2 * u**2 + u) * h * a['LeaveTangent']
                   + (3 * u**2 - 2 * u**3) * b['Value'] + (u**3 - u**2) * h * b['ArriveTangent'])
    return out


def sizes(paths, curve, life):
    """Kick size of each shot in row units: the return curve's weight in its path, beside a constant."""
    shape = evaluate(curve, (np.arange(FRAMES) * 1000 / 60 - START_MS)[WINDOW] / 1000 / life)
    out = []
    for path in paths[:, WINDOW]:
        seen = np.isfinite(path)
        if seen.sum() > 20:
            out.append(np.linalg.lstsq(np.c_[shape, np.ones_like(shape)][seen], path[seen], rcond=None)[0][0] / SCALE)
    return np.array(out)


def load_curve(asset):
    """The keys of a client curve asset; the first call exports every kick curve (a few seconds)."""
    from client_table import export_root
    folder = CURVES / export_root().parts[-3]
    if not folder.exists():
        subprocess.run([EXPORTER, 'json', r'Curve/Weapon_Fire/(huitan|lujing)/.*\.uasset$', folder], check=True, stdout=subprocess.DEVNULL)
    tail = asset.split('.')[0].split('/Weapon_Fire/')[1]
    hits = list(folder.rglob(tail + '.json'))
    if not hits:
        sys.exit(f'No curve {asset} in {folder}')
    data = json.loads(hits[0].read_text('utf-8'))
    data = data[0] if isinstance(data, list) else data
    curves = data.get('Properties', data)
    curve = curves.get('FloatCurve') or curves.get('FloatCurves')
    return (curve[0] if isinstance(curve, list) else curve)['Keys']


def expected(row, curve_of):
    """(return curve, life, lowest, highest size) of a row, the fixed path included."""
    kick = row['RandomKick']
    path = sum(item['KickTransScaleBase'] * curve_of(item['TranslationCurve']['AssetPathName'])[0]['Value']
               for item in kick['GunKickTrans']['KickTransItems'])
    back = kick['CurveBlendOutYaw']
    return curve_of(back['CurveFloat']['AssetPathName']), back['LifeSpan'], kick['RandomYaw']['MinValue'] + path, kick['RandomYaw']['MaxValue'] + path


def main():
    from client_table import table
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('video')
    parser.add_argument('--rows', required=True)
    parser.add_argument('--shots')
    args = parser.parse_args()
    rows = table('WeaponFiringAnimTable', merged=True)
    short = {key.split(':')[-1]: row for key, row in reversed(rows.items())} | rows
    missing = [name for name in args.rows.split(',') if name not in short]
    if missing:
        sys.exit(f'No WeaponFiringAnimTable row {missing}')
    if args.shots:
        shots = [float(ms) for ms in args.shots.split(',')]
    else:
        text = subprocess.run([sys.executable, str(Path(__file__).with_name('shot_times.py')), args.video], capture_output=True, text=True, check=True).stdout
        times = json.loads(re.search(r'at ms (\[.*?\])', text)[1])
        # Single shots only: the kick of the shot before must be over, and the next one not begun.
        shots = [t for i, t in enumerate(times) if (i == 0 or t - times[i - 1] > 700) and (i + 1 == len(times) or times[i + 1] - t > 700)]
    paths = track(args.video, shots)
    for name in args.rows.split(','):
        curve, life, low, high = expected(short[name], load_curve)
        found = sizes(paths, curve, life)
        if len(found) < 2:
            sys.exit(f'Only {len(found)} of {len(shots)} shots show the dot: is it red and near the screen centre?')
        outside = int(((found < low - MARGIN) | (found > high + MARGIN)).sum())
        print(f'{name}: {len(found)} shots, mean {found.mean():+.2f} ± {2 * found.std(ddof=1) / len(found) ** .5:.2f}, '
              f'row {(low + high) / 2:+.2f} ({low:+.2f} to {high:+.2f}), outside {outside}')


if __name__ == '__main__':
    main()
