"""Rebuild the 13 Taoyuan snapshots from the pinned TGOS CSV and NLSC archive."""

import argparse
import csv
import hashlib
import json
import runpy
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot


def read_addresses(path, code):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader) != region.ADDRESS_CSV_HEADER:
            raise ValueError("unexpected CSV header")
        for i, row in enumerate(reader, 2):
            if len(row) != 11 or row[0] != "68" or reader.line_num != i:
                raise ValueError(f"unexpected CSV record {i}")
            if row[1] == code:
                fields = dict(zip(region.ADDRESS_FIELDS, row))
                # The validator requires a five-digit county code. Keep TGOS's two digits too.
                fields.update(sourceCountyCode=row[0], countyCode="68000")
                yield dict(sourceRow=i, **fields)


def build(args):
    seen = set()
    total = 0
    for index in range(1, 14):
        code = f"68000{index:02}0"
        folder = args.data_root / "regions" / code
        config = json.loads((folder / "config.json").read_bytes())
        sources = config.pop("sources")
        paths = {}
        for key, source in sources.items():
            path = args.cache_dir / source.pop("cacheDirectory") / source["filename"]
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
                raise ValueError(f"Missing or changed {path}, expected {source['url']}")
            paths[key] = path
        if config["addressRegionCode"] != f"680{index:02}00" or config["region"]["code"] != code:
            raise ValueError(code)
        villages = region.extract_villages(dict(config, sources=sources), paths["villages"])
        records = list(read_addresses(paths["addresses"], config["addressRegionCode"]))
        if not records:
            raise ValueError(f"no records for {code}")
        total += len(records)
        seen.update(row["sourceRow"] for row in records)
        snapshot = {
            "formatVersion": 1,
            "config": config,
            "sources": sources,
            "villages": villages,
            "addresses": records,
        }
        content = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        output = args.output_dir / code if args.output_dir else folder
        print(code, len(records), write_snapshot(output, content), flush=True)
    if total != len(seen) or total != paths["addresses"].read_bytes().count(b"\n") - 1:
        raise ValueError("incomplete source coverage")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument(
        "--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw"
    )
    parser.add_argument("--output-dir", type=Path)
    build(parser.parse_args())
