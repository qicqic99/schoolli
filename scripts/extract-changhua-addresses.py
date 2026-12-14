"""Reproduce all Changhua inputs from the pinned CP950 CSV and NLSC archive."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import runpy
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot


def extract(args):
    configs = {}
    paths = {}
    for folder in sorted((args.data_root / "regions").glob("10007???")):
        config = json.loads((folder / "config.json").read_bytes())
        sources = config.pop("sources")
        if configs and sources != pinned:
            raise ValueError(f"{folder}: inconsistent sources")
        pinned = sources
        if config["region"]["code"] != folder.name or config["addressRegionCode"] != folder.name:
            raise ValueError(folder)
        configs[folder.name] = config
    if len(configs) != 26:
        raise ValueError("Expected 26 Changhua regions")
    for key, source in pinned.items():
        path = args.cache_dir / source.pop("cacheDirectory") / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"Changed {path}, expected {source['url']}")
        paths[key] = path

    records = {code: [] for code in configs}
    with paths["addresses"].open(encoding="cp950", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != "省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號,橫座標,縱座標".split(","):
            raise ValueError("Unexpected Changhua header")
        for i, row in enumerate(rows, 2):
            if len(row) != 11 or row[0] != "10007" or row[1] not in configs or i != rows.line_num:
                raise ValueError(f"Invalid address row {i}")
            records[row[1]].append(dict(sourceRow=i, **dict(zip(region.ADDRESS_FIELDS, row))))
    for code, config in configs.items():
        villages = region.extract_villages(dict(config, sources=pinned), paths["villages"])
        snapshot = dict(formatVersion=1, config=config, sources=pinned, villages=villages, addresses=records.pop(code))
        content = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        output = args.output_dir or args.data_root / "regions"
        print(code, len(snapshot["addresses"]), write_snapshot(output / code, content)["sha256"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--output-dir", type=Path)
    extract(parser.parse_args())
