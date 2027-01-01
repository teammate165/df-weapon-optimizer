"""Vertical camera climb of trigger pulls in an in-game recording, in pixels against each pull's first frame.

    python tools/recoil_climb.py <video> --pull 4.60:5.10 [--pull ...] [--shots 0.100,0.167,0.233] [--crops W:H:X:Y,W:H:X:Y]

Tracks two still background areas, one either side of the sight, by phase correlation of their edges; their mean cancels
camera roll. The areas must show wall or scenery only, no gun, hands or HUD: check one frame first. A wrong lock shows as
two crops that disagree by more than a few pixels once the gun has settled. --pull is START:END in seconds, START just
before the first shot and END before the mouse moves. --shots are the shots' times after START (shot_times.py, or the first
frame that jumps): it prints the climb held after each shot and its share of the total, which tells recoil rules apart.
Pixels per degree depend on the clip's field of view and sight (21 and 25 seen at 1080p): measure them per clip, never reuse.
It reads up and down only. The camera also tilts 1 to 2 degrees per shot, which an area above the centre shows as a sideways
jerk: for sideways movement solve turn and roll together from matched scene points.
"""
import argparse
import subprocess

import numpy as np


def spectrum(frame):
    """Windowed spectrum of the frame's edges, so muzzle flash brightness does not move the match."""
    gy, gx = np.gradient(frame.astype(float))
    edges = np.hypot(gx, gy)
    return np.fft.fft2((edges - edges.mean()) * np.outer(np.hanning(frame.shape[0]), np.hanning(frame.shape[1])))


def climb(frames):
    """How far down the scene moved in each frame against the first, in pixels (down = the camera climbed)."""
    first, height, out = spectrum(frames[0]), frames.shape[1], []
    for frame in frames:
        cross = spectrum(frame) * np.conj(first)
        match = np.fft.ifft2(cross / (np.abs(cross) ** .7 + 1e-6)).real
        y, x = np.unravel_index(match.argmax(), match.shape)
        above, peak, below = (match[(y + step) % height, x] for step in (-1, 0, 1))
        y = y + .5 * (above - below) / (above - 2 * peak + below)
        out.append(y - height if y > height / 2 else y)
    return np.array(out)


def held(times, values, shots, settle=.012):
    """Median climb between each shot and the next; after the last, from 90 to 190 ms later (its kick has settled)."""
    spans = [(a + settle, b + .004) for a, b in zip(shots, shots[1:])] + [(shots[-1] + .09, shots[-1] + .19)]
    return [float(np.median(values[(times > a) & (times <= b)])) for a, b in spans]


def run(*command):
    return subprocess.run(command, capture_output=True, check=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('video')
    parser.add_argument('--pull', action='append', required=True, metavar='START:END')
    parser.add_argument('--shots', help='shot times in seconds after START, for every pull')
    parser.add_argument('--crops', default='520:330:240:260,640:400:1100:120', help='two areas of a 1920x1080 frame')
    args = parser.parse_args()
    packets = run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', args.video)
    times = np.array(sorted(float(line.split(',')[0]) for line in packets.decode().split()))
    areas = []
    for crop in args.crops.split(','):
        width, height = map(int, crop.split(':')[:2])
        raw = run('ffmpeg', '-v', 'error', '-i', args.video, '-an', '-vf', f'crop={crop},format=gray', '-vsync', 'passthrough',
                  '-f', 'rawvideo', 'pipe:1')
        areas.append(np.frombuffer(raw, 'u1').reshape(-1, height, width))
    for pull in args.pull:
        start, end = map(float, pull.split(':'))
        inside = np.where((times[:len(areas[0])] >= start) & (times[:len(areas[0])] <= end))[0]
        left, right = (climb(area[inside]) for area in areas)
        after, mean = times[inside] - start, (left + right) / 2
        print(f'{pull}  ms:climb(left/right)\n  ' + ' '.join(f'{t * 1000:.0f}:{m:.0f}({a:.0f}/{b:.0f})' for t, m, a, b in zip(after, mean, left, right)))
        if args.shots:
            steps = held(after, mean, [float(shot) for shot in args.shots.split(',')])
            print('  held after each shot: ' + ', '.join(f'{step:.1f} px ({step / steps[-1]:.2f})' for step in steps))


if __name__ == '__main__':
    main()
