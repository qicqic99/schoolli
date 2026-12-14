"""Rebuild the 13 Hualien snapshots from the pinned Big5 CSV and NLSC ZIP."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import unicodedata

HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
snapshot = load_module("snapshot", HERE / "normalized-snapshot.py")


def extract(args, target):
    configs = {}
    for i in range(1, 14):
        code = f"10015{i:02}0"
        config = json.loads((args.data_root / "regions" / code / "config.json").read_bytes())
        if config["addressRegionCode"] != code[:-1] or config["region"]["code"] != code:
            raise ValueError(code)
        configs[code[:-1]] = config
    evidence = (args.cache_dir / "hualien-sites/dayu.html").read_bytes()
    if (hashlib.sha256(evidence).hexdigest() != "ee48fb140f485038e73b35514624969e9b0283d84d6f232a9cd91c2cc95f8eaf"
            or "花蓮縣玉里鎮大禹里225號" not in evidence.decode()):
        raise ValueError("大禹國小校址證據有異動")
    sources = configs["1001501"]["sources"]
    files = {}
    for key, source in sources.items():
        path = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {path}")
        files[key] = path
    addresses = {code: [] for code in configs}
    with files["addresses"].open(encoding="big5", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != region.ADDRESS_CSV_HEADER:
            raise ValueError("Unexpected CSV header")
        for n, row in enumerate(rows, 2):
            if len(row) != 11 or n != rows.line_num or row[0] != "10015":
                raise ValueError(f"Invalid row {n}")
            addresses[row[1]].append(dict(sourceRow=n, **dict(zip(region.ADDRESS_FIELDS, row))))
    for key, config in configs.items():
        if config["sources"] != sources:
            raise ValueError(f"Inconsistent sources for {key}")
        by_row = {a["sourceRow"]: a for a in addresses[key]}
        for mapping in config.get("schoolAddressMappings", []):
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
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        extract(args, Path(tmp) if args.check else args.data_root / "regions")
