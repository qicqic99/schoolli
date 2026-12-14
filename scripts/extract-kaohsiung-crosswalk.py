"""Audit July 2026 changes using exact matches across two Civil Affairs snapshots."""

import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from itertools import groupby
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    "kaohsiung-june/june.csv": "11800ac90440acee97fc40d544c3be8c58e8f61cf348014b5b4ed996d3af9968",
    "kaohsiung-addresses/addresses.csv": "9d1d724dba96c8cbc9f9f4667c3e19dac3db74b8fe0b1dd813b7de8a76aad658",
}
# Only these areas subdivide a former school zone within a village.
AFFECTED = {
    "6400300": "新上里 新超里 福山里 福榮里 福愛里 福華里 菜公里 菜福里 高鐵里 崇聖里",
    "6400400": "清豐里 清翔里",
    "6401700": "八卦里 八德里",
}


def towns(file):
    with file.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        next(rows)
        for code, group in groupby(rows, key=lambda row: row[1]):
            if code in AFFECTED:
                yield code, group


def crosswalk(raw):
    for name, sha in FILES.items():
        if hashlib.sha256((raw / name).read_bytes()).hexdigest() != sha:
            raise ValueError(name)
    result = {}
    for (before, june), (after, december) in zip(
        *(towns(raw / name) for name in FILES), strict=True
    ):
        if before != after:
            raise ValueError(after)
        old = defaultdict(set)
        for row in june:
            old[tuple(row[4:])].add(row[2] + str(int(row[3])))
        for row in december:
            if row[2] not in AFFECTED[after].split():
                continue
            key = after + row[2]
            counts = result.setdefault(key, {}).setdefault(str(int(row[3])), Counter())
            origins = old.get(tuple(row[4:]), ())
            counts[next(iter(origins)) if len(origins) == 1 else "?"] += 1
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    out = args.data_root / "district-rules/kaohsiung-city-115/crosswalk.json"
    result = crosswalk(args.cache_dir)
    content = (
        json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode()
    if args.check:
        if out.read_bytes() != content:
            raise ValueError(out)
    else:
        out.write_bytes(content)
    print(
        len(result), sum(map(len, result.values())), hashlib.sha256(content).hexdigest()
    )
