"""Rebuild Nantou snapshots with original county/town names alongside NLSC codes."""

import argparse
import csv
import gzip
import hashlib
import json
import runpy
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / "data"
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot
HEADER = ["省市縣市", "鄉鎮市區", "村里", "鄰", "街或路段", "地區", "巷", "弄", "號", "橫座標", "縱座標"]


def build(args):
    with gzip.open(ROOT / "administration/input.json.gz") as f:
        towns = {t["name"]: t["code"] for t in json.load(f)["regions"] if t["countyCode"] == "10008"}
    if len(towns) != 13:
        raise ValueError(towns)
    records = {code: [] for code in towns.values()}
    configs = {}
    sources = {}
    for name, code in towns.items():
        config = json.loads((args.data_root / "regions" / code / "config.json").read_bytes())
        if config["region"] != {"name": name, "code": code, "countyName": "南投縣", "countyCode": "10008"}:
            raise ValueError(code)
        if configs and config["sources"] != sources:
            raise ValueError("Inconsistent county sources")
        sources = config["sources"]
        configs[code] = config
    paths = {}
    for key, source in sources.items():
        path = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(path)
        paths[key] = path
    with paths["addresses"].open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f, strict=True)
        if next(reader) != HEADER:
            raise ValueError("Unexpected CSV header")
        for i, values in enumerate(reader, 2):
            county, town = values[:2]
            if county != "南投縣" or town not in towns or len(values) != 11 or reader.line_num != i:
                raise ValueError(f"Unexpected source row {i}: {values}")
            code = towns[town]
            records[code].append(
                dict(
                    sourceRow=i,
                    sourceCounty=county,
                    sourceRegion=town,
                    **dict(zip(region.ADDRESS_FIELDS, ["10008", code, *values[2:]])),
                )
            )
    for code, config in configs.items():
        villages = region.extract_villages(config, paths["villages"])
        sources = config.pop("sources")
        for source in sources.values():
            source.pop("cacheDirectory")
        snapshot = {
            "formatVersion": 1,
            "config": config,
            "sources": sources,
            "villages": villages,
            "addresses": records[code],
        }
        content = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        output = args.output_dir or args.data_root / "regions"
        print(code, len(records[code]), write_snapshot(output / code, content)["sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT)
    parser.add_argument(
        "--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw"
    )
    parser.add_argument("--output-dir", type=Path)
    build(parser.parse_args())
