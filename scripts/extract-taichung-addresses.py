"""Rebuild Taichung inputs from the pinned monthly CSV, preserving all 13 fields."""

import argparse
import csv
import gzip
import hashlib
import json
import runpy
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot
HEADER = [
    "省市縣市代碼",
    "鄉鎮市區代碼",
    "村里",
    "鄰",
    "街、路段",
    "地區",
    "巷",
    "弄",
    "號",
    "TWD97橫坐標",
    "TWD97縱坐標",
    "WGS84經度",
    "WGS84緯度",
]
EXCLUDED = {53120, 53121, 53122, 99931, 123356, 224483, 916851, 994002, 994003}
SOURCE = {
    "filename": "11511.csv",
    "cacheDirectory": "taichung-addresses",
    "url": "https://drive.usercontent.google.com/download?id=1EM4u-STa8zgjEf-DG-cQit5jI1bbKPjG&export=download&confirm=t",
    "catalogUrl": "https://data.gov.tw/dataset/177460",
    "downloadDate": "2026-12-14",
    "date": "2026-11",
    "version": "臺中市115年11月GIS門牌號碼",
    "license": "政府資料開放授權條款-第1版",
    "sha256": "76af583f26aa4c28e0881d186b2869737543aca83c5b9f36add7e1a5c031fec2",
    "indexUrl": "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=d3502cca-dc77-4d1a-b5b2-25237203811d",
    "indexSha256": "470c83441e7cd6c986e08ebbf95cda52d2dd882f045f03ed164bd96c0920df18",
}


def check(path, digest):
    with path.open("rb") as stream:
        if hashlib.sha256(stream.read()).hexdigest() != digest:
            raise ValueError(f"changed source {path}")


def build(args):
    root = HERE.parent / "data"
    villages = json.loads((root / "regions/63000010/config.json").read_bytes())[
        "sources"
    ]["villages"]
    files = {}
    for key, src in {"addresses": SOURCE, "villages": villages}.items():
        files[key] = args.cache_dir / src["cacheDirectory"] / src["filename"]
        check(files[key], src["sha256"])
    check(files["addresses"].with_name("index.csv"), SOURCE["indexSha256"])
    with gzip.open(root / "administration/input.json.gz") as stream:
        towns = {
            "660" + r["code"][-3:] + "0": {
                "code": r["code"],
                "name": r["name"],
                "countyCode": "66000",
                "countyName": "臺中市",
            }
            for r in json.load(stream)["regions"]
            if r["countyCode"] == "66000"
        }
    if len(towns) != 29:
        raise ValueError("expected 29 regions")
    # Keep rows in source order, bounding peak memory by the largest district.
    with tempfile.TemporaryDirectory(dir=args.data_root) as tmp:
        streams = {
            k: (Path(tmp) / k).open("w+", encoding="utf8", newline="") for k in towns
        }
        writers = {k: csv.writer(v) for k, v in streams.items()}
        with files["addresses"].open(encoding="utf8", newline="") as f:
            reader = csv.reader(f, strict=True)
            if next(reader) != HEADER:
                raise ValueError("unexpected CSV header")
            for n, row in enumerate(reader, 2):
                if len(row) != 13 or row[0] != "66":
                    raise ValueError(f"CSV row {n}")
                writers[row[1]].writerow([n, *row])
        for key, town in towns.items():
            streams[key].seek(0)
            save(args, town, key, csv.reader(streams[key]), villages, files["villages"])
            streams[key].close()


def save(args, town, key, rows, villages, path):
    code = town["code"]
    folder = args.data_root / "regions" / code
    sources = {"addresses": SOURCE, "villages": villages}
    config = {
        "region": town,
        "addressRegionCode": key,
        "coordinateReferenceSystem": "EPSG:3826",
        "aliases": [],
    }
    shapes = region.extract_villages(dict(config, sources=sources), path)
    for v in shapes:
        if not v["name"]:
            config.setdefault("omittedVillages", []).append(
                {
                    "code": v["code"],
                    "note": v["note"],
                    "reason": "NLSC 未編定村里，無登記里名。",
                }
            )
    if key == "6602200":
        config["aliases"] = [
            {
                "from": "龜壳里",
                "to": "龜[壳]里",
                "expectedCount": 512,
                "reason": "大安區同名，NLSC 以方括號標記壳字。",
            }
        ]
    records = []
    for n, county, *values in rows:
        fields = dict(zip(region.ADDRESS_FIELDS, ["66000", *values[:10]], strict=True))
        records.append(
            dict(
                sourceRow=int(n),
                **fields,
                sourceCountyCode=county,
                longitude=values[10],
                latitude=values[11],
            )
        )
        if int(n) in EXCLUDED:
            reason = (
                "北區無南陽里，門牌行政區與里名不符。"
                if n == "224483"
                else "鄰別為空或 000，無法判讀登記鄰。"
            )
            config.setdefault("sourceExclusions", []).append(
                {
                    "sourceRow": int(n),
                    "fields": fields,
                    "sourceSha256": SOURCE["sha256"],
                    "expectedCount": 1,
                    "reason": reason,
                }
            )
    if (folder / "config.json").exists():
        mappings = json.loads((folder / "config.json").read_bytes()).get(
            "schoolAddressMappings"
        )
        if mappings:
            config["schoolAddressMappings"] = mappings
    snapshot = {
        "formatVersion": 1,
        "config": config,
        "sources": {
            k: {a: b for a, b in v.items() if a != "cacheDirectory"}
            for k, v in sources.items()
        },
        "villages": shapes,
        "addresses": records,
    }
    content = json.dumps(
        snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()
    output = args.output_dir / code if args.output_dir else folder
    print(code, len(records), write_snapshot(output, content)["sha256"], flush=True)
    (output / "config.json").write_text(
        json.dumps(dict(config, sources=sources), ensure_ascii=False, indent=2) + "\n",
        encoding="utf8",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    build(parser.parse_args())
