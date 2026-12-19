"""以基隆市戶政科 11510 Big5 月檔與 NLSC 里界重做七區快照。"""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import runpy
import tempfile

HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
snapshot = load_module("snapshot", HERE / "normalized-snapshot.py")
HEADER = "省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,巷,弄,號,橫座標,縱座標".split(",")


def extract(args, target):
    configs = {}
    root = args.data_root / "regions"
    for i in range(1, 8):
        code = f"100170{i}0"
        config = json.loads((root / code / "config.json").read_bytes())
        town = config["region"]
        if town["code"] != code or town["countyCode"] != "10017" or config["addressRegionCode"] != code:
            raise ValueError(code)
        configs[town["name"]] = config
    sources = configs["中正區"]["sources"]
    files = {}
    for key, source in sources.items():
        path = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"SHA-256 不符 {path}")
        files[key] = path
    addresses = {town: [] for town in configs}
    with files["addresses"].open(encoding="big5", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != HEADER:
            raise ValueError("門牌欄位變更")
        for n, row in enumerate(rows, 2):
            if len(row) != 10 or n != rows.line_num or row[0] != "基隆市":
                raise ValueError(f"門牌第 {n} 列格式錯誤")
            # 名為代碼的兩欄實際填地名，無地區欄。另存原文以供逐列還原。
            code = configs[row[1]]["region"]["code"]
            fields = ["10017", code, *row[2:5], "", *row[5:]]
            addresses[row[1]].append(dict(sourceRow=n, sourceCountyName=row[0], sourceRegionName=row[1],
                                          **dict(zip(region.ADDRESS_FIELDS, fields, strict=True))))
    for town, config in configs.items():
        if config["sources"] != sources:
            raise ValueError(town)
        data = dict(formatVersion=1, config={k: v for k, v in config.items() if k != "sources"},
                    sources={k: {f: v for f, v in s.items() if f != "cacheDirectory"} for k, s in sources.items()},
                    villages=region.extract_villages(config, files["villages"]), addresses=addresses[town])
        folder = target / config["region"]["code"]
        snapshot.write_snapshot(folder, json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode())
        if args.check:
            for name in ("input.json.gz", "input-manifest.json"):
                if (folder / name).read_bytes() != (root / folder.name / name).read_bytes():
                    raise ValueError(f"{folder.name}/{name} 不符")
        print(folder.name, town, len(addresses[town]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=os.getenv("KEELUNG_DATA_ROOT", HERE.parent / "data"))
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        extract(args, Path(tmp) if args.check else args.data_root / "regions")
