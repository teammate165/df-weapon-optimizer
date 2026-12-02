"""Count and sample selected text log records without printing whole lines."""
import argparse
from collections import deque
import json
import re
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("patterns", nargs="+")
    parser.add_argument("--first", type=int, default=1)
    parser.add_argument("--last", type=int, default=3)
    parser.add_argument("--width", type=int, default=300)
    args = parser.parse_args()
    if not 0 <= args.first <= 20 or not 0 <= args.last <= 20:
        parser.error("sample counts must be 0–20")
    if not 1 <= args.width <= 1000 or len(args.patterns) > 10:
        parser.error("width must be 1–1000 and at most 10 patterns are allowed")
    try:
        patterns = [re.compile(pattern) for pattern in args.patterns]
        counts = [0] * len(patterns)
        first = [[] for _ in patterns]
        last = [deque(maxlen=args.last) for _ in patterns]
        with args.log.open(encoding="utf-8-sig", errors="replace") as log:
            for number, line in enumerate(log, 1):
                for index, pattern in enumerate(patterns):
                    match = pattern.search(line)
                    if match is None:
                        continue
                    counts[index] += 1
                    value = match.group(0).rstrip("\r\n")
                    record = {
                        "line": number,
                        "match": value[:args.width],
                        "truncated": len(value) > args.width,
                    }
                    if len(first[index]) < args.first:
                        first[index].append(record)
                    last[index].append(record)
    except (OSError, re.error) as error:
        parser.error(str(error))
    for index, count in enumerate(counts):
        samples = {record["line"]: record for record in [*first[index], *last[index]]}
        print(json.dumps({"pattern_index": index + 1, "matching_lines": count,
                          "samples": list(samples.values())}))


if __name__ == "__main__":
    main()
