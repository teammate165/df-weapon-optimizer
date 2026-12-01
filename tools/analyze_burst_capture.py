"""Summarize shot events and pre-shot camera observations from game footage."""

import argparse
import csv
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import median


def distribution(values):
    return {
        "count": len(values),
        "min": min(values),
        "median": median(values),
        "max": max(values),
    } if values else {"count": 0}


def analyze(path, rounds):
    trials = defaultdict(lambda: defaultdict(list))
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            clip, trial = row["clip"].strip(), row["trial"].strip()
            burst, shot = int(row["burst"]), int(row["shot"])
            time, x, y = (float(row[field]) for field in ("t_ms", "x_px", "y_px"))
            if not clip or not trial or burst not in (1, 2) or not 1 <= shot <= rounds:
                raise ValueError(f"Invalid clip, trial or shot identifier: {row}")
            if not all(math.isfinite(value) for value in (time, x, y)) or time < 0:
                raise ValueError(f"Invalid timestamp or position: {row}")
            trials[clip, trial][burst].append((shot, time, x, y))
    if not trials:
        raise ValueError("The CSV contains no shot observations")

    output, intervals, gaps, residuals = [], [], [], []
    for (clip, trial), bursts in trials.items():
        if 1 not in bursts:
            raise ValueError(f"{clip}/{trial} has no first burst")
        for shots in bursts.values():
            shots.sort()
            if [point[0] for point in shots] != list(range(1, rounds + 1)):
                raise ValueError(f"{clip}/{trial} has a missing or duplicate shot")
            if any(b[1] <= a[1] for a, b in zip(shots, shots[1:])):
                raise ValueError(f"{clip}/{trial} has non-increasing timestamps")
        _, _, origin_x, origin_y = bursts[1][0]
        entry = {"clip": clip, "trial": trial, "bursts": []}
        for burst, shots in sorted(bursts.items()):
            deltas = [b[1] - a[1] for a, b in zip(shots, shots[1:])]
            intervals.extend(deltas)
            entry["bursts"].append({
                "burst": burst,
                "within_burst_ms": deltas,
                "camera_from_initial_px": [[x - origin_x, y - origin_y] for _, _, x, y in shots],
            })
        if 2 in bursts:
            _, time, x, y = bursts[2][0]
            gap = time - bursts[1][-1][1]
            if gap <= 0:
                raise ValueError(f"{clip}/{trial} has overlapping or reversed bursts")
            residual = math.hypot(x - origin_x, y - origin_y)
            entry.update(between_burst_ms=gap, second_burst_residual_px=residual)
            gaps.append(gap)
            residuals.append(residual)
        output.append(entry)
    return {
        "rounds_per_burst": rounds,
        "within_burst_ms": distribution(intervals),
        "between_burst_ms": distribution(gaps),
        "second_burst_residual_px": distribution(residuals),
        "trials": output,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="Shot observations in one capture condition")
    parser.add_argument("--rounds", type=int, required=True, help="Expected shots in each full burst")
    args = parser.parse_args()
    if args.rounds < 2:
        parser.error("--rounds must be at least 2")
    try:
        print(json.dumps(analyze(args.csv, args.rounds), indent=2, allow_nan=False))
    except (OSError, ValueError, KeyError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
