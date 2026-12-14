"""Rebuild Chiayi County inputs, preserving all eleven CSV columns and source rows."""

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


def build(args):
    folders = sorted((args.data_root / "regions").glob("10010[0-9][0-9]0"))
    configs = [json.loads((folder / "config.json").read_bytes()) for folder in folders]
    groups = {config["addressRegionCode"]: [] for config in configs}
    if len(groups) != 18 or len(configs) != 18:
        raise ValueError("Expected 18 townships")
    sources = configs[0]["sources"]
    files = {}
    for key, source in sources.items():
        path = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {path}")
        files[key] = path
    with files["addresses"].open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        header = region.ADDRESS_CSV_HEADER.copy()
        header[4] = "街、路段"
        if next(rows) != header:
            raise ValueError("Unexpected CSV header")
        for index, row in enumerate(rows, 2):
            if len(row) != 11 or row[0] != "10010" or row[1] not in groups:
                raise ValueError(f"Invalid source row {index}")
            groups[row[1]].append(dict(sourceRow=index, **dict(zip(region.ADDRESS_FIELDS, row))))
    metadata = {k: {f: v for f, v in s.items() if f != "cacheDirectory"} for k, s in sources.items()}
    for folder, config in zip(folders, configs):
        code = config["addressRegionCode"]
        if (
            config["sources"] != sources
            or code + "0" != folder.name
            or config["region"]["code"] != folder.name
        ):
            raise ValueError(f"Inconsistent config {folder}")
        villages = region.extract_villages(config, files["villages"])
        config.pop("sources")
        data = {
            "formatVersion": 1,
            "config": config,
            "sources": metadata,
            "villages": villages,
            "addresses": groups[code],
        }
        content = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        output = args.output_dir / folder.name if args.output_dir else folder
        print(folder.name, len(groups[code]), write_snapshot(output, content)["sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument(
        "--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw"
    )
    parser.add_argument("--output-dir", type=Path)
    build(parser.parse_args())
