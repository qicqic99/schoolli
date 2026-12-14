"""Rebuild the 16 Taitung inputs, keeping the entire 號樓 field in number."""

import argparse
import csv
import hashlib
import json
import runpy
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load("region", HERE / "extract-region.py")
write_snapshot = load("snapshot", HERE / "normalized-snapshot.py").write_snapshot
HEADER = [
    "省市縣市代碼",
    "鄉鎮市區代碼",
    "村里",
    "鄰",
    "街、路段",
    "地區",
    "巷",
    "弄",
    "號樓",
    "橫坐標",
    "縱坐標",
]


def checked_path(root, source):
    path = root / source.pop("cacheDirectory") / source["filename"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
        raise ValueError(f"Source changed: {path}")
    return path


def build(args):
    inputs = {}
    paths = {}
    for i in range(1, 17):
        code = f"10014{i:02}0"
        folder = args.data_root / "regions" / code
        config = json.loads((folder / "config.json").read_bytes())
        sources = config.pop("sources")
        for key, source in sources.items():
            path = checked_path(args.cache_dir, source)
            if path != paths.setdefault(key, path):
                raise ValueError(f"Inconsistent county sources: {code}")
        if config["region"]["code"] != code or config["addressRegionCode"] != code[:-1]:
            raise ValueError(code)
        villages = region.extract_villages(dict(config, sources=sources), paths["villages"])
        inputs[code[:-1]] = {
            "formatVersion": 1,
            "config": config,
            "sources": sources,
            "villages": villages,
            "addresses": [],
        }
    with paths["addresses"].open(encoding="cp950", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != HEADER:
            raise ValueError("Unexpected Taitung CSV header")
        for row in rows:
            fields = dict(zip(region.ADDRESS_FIELDS, row, strict=True))
            if row[0] != "10014" or row[1] not in inputs:
                raise ValueError(f"Unexpected region at line {rows.line_num}")
            inputs[row[1]]["addresses"].append(dict(sourceRow=rows.line_num, **fields))
    for town, snapshot in inputs.items():
        output = (args.output_dir or args.data_root / "regions") / (town + "0")
        data = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        print(town, len(snapshot["addresses"]), write_snapshot(output, data))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument(
        "--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw"
    )
    parser.add_argument("--output-dir", type=Path)
    build(parser.parse_args())
