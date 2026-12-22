"""Shot times from an in-game recording: rounds from the ammo counter, timing refined on the audio.

    python tools/shot_times.py <video> [<video> ...] [--from S] [--to S] [--crop W:H:X:Y] [--sheet <dir>]

Each counter change is one event, good to a video frame. The audio then aligns the events to each other on a 0.5 ms grid
by matching their loudness shapes: trust its mean gap over many shots, not a single gap (up to about 21 ms off).
Reloads and flicker also change the counter, so check the --sheet picture (one tile per change) and cut with --from/--to.
Shots in consecutive frames merge into one change. The default --crop is the 1920x1080 HUD's magazine count.
Needs ffmpeg, ffprobe and numpy.
"""
import argparse
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 48000


def refine(samples, events):
    """Counter times (ms) moved to where the audio around each event best matches the mean shot."""
    high = samples.copy()
    high[1:] -= .97 * samples[:-1]
    hop = RATE // 2000  # 0.5 ms
    count = len(high) // hop
    log = np.log(np.sqrt((high[:count * hop].reshape(-1, hop) ** 2).mean(1)) + 1e-3)
    before, after, reach = 16, 50, 34  # 8 ms before to 25 ms after the shot; search one video frame each way
    lag = 120
    starts = [round(2 * t) for t in events if before + lag + reach < 2 * t < count - after - lag - reach]
    if len(starts) < 3:
        return []
    # The counter lags or leads the sound by a constant: take the shift with the sharpest common rise.
    rise = lambda shift: sum(log[t + shift:t + shift + 6].mean() - log[t + shift - 16:t + shift].mean() for t in starts)
    shift = max(range(-lag, lag + 1), key=rise)
    starts = [t + shift for t in starts]

    def window(t):
        part = log[t - before:t + after]
        return (part - part.mean()) / (part.std() + 1e-9)

    anchors = list(starts)
    for _ in range(6):
        template = np.mean([window(t) for t in starts], 0)
        starts = [max(range(t - reach, t + reach + 1), key=lambda at: window(at) @ template) for t in anchors]
    return [t / 2 for t in starts]


def run(*command):
    return subprocess.run(command, capture_output=True, check=True).stdout


def counter_changes(video, crop, sheet):
    """Times (ms) of the frames where the cropped counter changes; optionally a picture of each."""
    width, height = map(int, crop.split(':')[:2])
    raw = run('ffmpeg', '-v', 'error', '-i', video, '-an', '-vf', f'format=gray,crop={crop}', '-vsync', '0',
              '-f', 'rawvideo', 'pipe:1')
    frames = np.frombuffer(raw, 'u1').reshape(-1, height, width)
    times = sorted(float(t) for t in run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                         'packet=pts_time', '-of', 'csv=p=0', video).decode().replace(',', '').split())
    digits = frames > 140
    changed = [i for i in range(1, len(digits)) if (digits[i] != digits[i - 1]).mean() > .03]
    changed = [i for i in changed if i - 1 not in changed]  # a digit can blend over consecutive frames
    if sheet and changed:
        Path(sheet).mkdir(parents=True, exist_ok=True)
        tiles = frames[[changed[0] - 1, *changed]]
        rows = -(-len(tiles) // 12)
        tiles = np.concatenate([tiles, np.zeros((rows * 12 - len(tiles), height, width), 'u1')])
        picture = tiles.reshape(rows, 12, height, width).swapaxes(1, 2).reshape(rows * height, 12 * width)
        target = Path(sheet) / (Path(video).stem + '.png')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{12 * width}x{rows * height}',
                        '-i', 'pipe:0', str(target)], input=picture.tobytes(), check=True)
        print(f'  sheet {target}')
    return [round(times[i] * 1000) for i in changed]


def show(name, times):
    gaps = np.diff(times)
    mean = f', mean gap {gaps.mean():.1f} ms ({60000 / gaps.mean():.0f} RPM)' if len(gaps) else ''
    print(f'  {name}: {len(times)}{mean}\n    at ms {times}\n    gaps  {gaps.tolist()}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('videos', nargs='+')
    parser.add_argument('--from', dest='start', type=float, default=0, help='ignore events before this second')
    parser.add_argument('--to', dest='end', type=float, default=float('inf'), help='ignore events after this second')
    parser.add_argument('--crop', default='56:37:1790:915')
    parser.add_argument('--sheet', help='write a picture of every counter change into this directory')
    args = parser.parse_args()
    keep = lambda times: [t for t in times if args.start * 1000 <= t <= args.end * 1000]
    for video in args.videos:
        print(video)
        events = keep(counter_changes(video, args.crop, args.sheet))
        show('counter changes', events)
        audio = run('ffmpeg', '-v', 'error', '-i', video, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', 'pipe:1')
        show('audio', refine(np.frombuffer(audio, '<f4').copy(), events))


if __name__ == '__main__':
    sys.exit(main())
