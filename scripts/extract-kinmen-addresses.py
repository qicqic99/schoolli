"""Rebuild the six Kinmen snapshots from the pinned UTF-8 JSON and NLSC ZIP."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import tempfile
import unicodedata

HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
snapshot = load_module("snapshot", HERE / "normalized-snapshot.py")
tm2 = load_module("tm2", HERE / "tm2.py")
FIELDS = "CountyCode TownCode Village Neighborhood Road Area Lane Alley HouseNumber XCoordinate YCoordinate".split()


def extract(args, target):
    configs = {}
    for i in range(1, 7):
        code = f"09020{i:02}0"
        config = json.loads((args.data_root / "regions" / code / "config.json").read_bytes())
        if config["addressRegionCode"] != code[:-1] or config["region"]["code"] != code:
            raise ValueError(code)
        configs[code[:-1]] = config
    sources = configs["0902001"]["sources"]
    files = {}
    for key, source in sources.items():
        path = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {path}")
        files[key] = path
    addresses = {code: [] for code in configs}
    rows = json.loads(files["addresses"].read_bytes())
    for n, record in enumerate(rows, 1):
        if (set(record) != set(FIELDS) or record["CountyCode"] != "09020"
                or not all(isinstance(value, str) for value in record.values())):
            raise ValueError(f"Invalid record {n}")
        row = dict(zip(region.ADDRESS_FIELDS, (record[field] for field in FIELDS)))
        row.update(sourceRow=n, sourceX=row["x"], sourceY=row["y"])
        row["x"], row["y"] = tm2.rezone(row["sourceX"], row["sourceY"])
        addresses[row["regionCode"]].append(row)
    for key, config in configs.items():
        if config["sources"] != sources:
            raise ValueError(f"Inconsistent sources for {key}")
        by_row = {a["sourceRow"]: a for a in addresses[key]}
        for mapping in config.get("schoolAddressMappings", []):
            if "evidence" in mapping:
                evidence = mapping["evidence"]
                page = (args.cache_dir / evidence["cacheDirectory"] / "index.html").read_bytes()
                if hashlib.sha256(page).hexdigest() != evidence["sha256"] or evidence["quote"] not in page.decode():
                    raise ValueError(f"School address evidence changed: {mapping['schoolCode']}")
            for n in mapping["sourceRows"]:
                a = by_row[n]
                text = "".join(a[k] for k in ("street", "locality", "lane", "alley", "number"))
                if unicodedata.normalize("NFKC", text) != mapping["address"]:
                    raise ValueError(f"School address mismatch on row {n}")
        data = dict(formatVersion=1, config={k: v for k, v in config.items() if k != "sources"},
                    sources={k: {f: v for f, v in s.items() if f != "cacheDirectory"} for k, s in sources.items()},
                    villages=region.extract_villages(config, files["villages"]), addresses=addresses[key])
        folder = target / (key + "0")
        snapshot.write_snapshot(folder, json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode())
        if args.check:
            for name in ("input.json.gz", "input-manifest.json"):
                if (folder / name).read_bytes() != (args.data_root / "regions" / folder.name / name).read_bytes():
                    raise ValueError(f"{folder.name}/{name} differs")
        print(folder.name, len(addresses[key]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=os.environ.get("KINMEN_DATA_ROOT", HERE.parent / "data"))
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        extract(args, Path(tmp) if args.check else args.data_root / "regions")
