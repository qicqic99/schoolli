"""Rebuild the 38 Kaohsiung inputs in one pass over the city CSV."""

import argparse
import csv
import gzip
import hashlib
import json
import runpy
import sys
import unicodedata
from itertools import groupby
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load_module("region", HERE / "extract-region.py")
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot
SOURCE = dict(
    filename="addresses.csv",
    cacheDirectory="kaohsiung-addresses",
    url="https://data.kcg.gov.tw/File/ResourceDownload/e6bf5e8f-1baa-4000-b9bb-8ca49fdf73af",
    catalogUrl="https://data.kcg.gov.tw/DataSet/Detail/1d7e3a54-6884-4cb0-b07c-c7c9cd411414",
    downloadDate="2026-12-14",
    date="2026-12-04",
    version="115年12月門牌坐標資料",
    sha256="9d1d724dba96c8cbc9f9f4667c3e19dac3db74b8fe0b1dd813b7de8a76aad658",
    license="政府資料開放授權條款-第1版",
)


# (MOE code, December source row, normalized doorplate, pre-adjustment row and expected key if applicable)
SITES = {
    "64000030": (
        "533506",
        165764,
        "文府路401號",
        150529,
        "179774.09_2510307.37~64000030046~5~文府路401號",
    ),
    "64000050": ("553605", 349519, "大豐二路20號", None, None),
    "64000090": ("593614", 615202, "明鳳七街1號", None, None),
    "64000170": (
        "124636",
        1032246,
        "永仁街555號",
        1025500,
        "181482.59_2510004.41~64000170017~49~永仁街555號",
    ),
    "64000300": ("124528", 1246927, "旗甲路二段609號", None, None),
    "64000380": (
        "124731",
        1292053,
        "大光巷159號",
        1283838,
        "221494.672_2574910.94~64000380004~4~大光巷159號",
    ),
}


def school_mapping(code, rows, moe, prior):
    school, number, address, old, key = SITES[code]
    info = next(s for s in moe["schools"] if s["code"] == school)
    current = next(r for r in rows if r["sourceRow"] == number)
    actual = "".join(current[x] for x in region.ADDRESS_FIELDS[4:9])
    if unicodedata.normalize("NFKC", actual) != address:
        raise ValueError(school)
    item = dict(
        schoolCode=school,
        level=info["level"],
        directoryAddress=info["address"],
        address=address,
        expectedCount=1,
        sourceRows=[number],
        reason="同區唯一門牌，名錄及門牌的數字用字或豊、豐異寫。",
    )
    if old:
        original = prior[old]
        if (
            original[2] not in info["address"]
            or original[1] != current["regionCode"]
            or original[4:] != [current[x] for x in region.ADDRESS_FIELDS[4:]]
        ):
            raise ValueError(school)
        item.update(
            reason="教育部名錄使用7月編組前里名。6月、12月同區門牌五欄與坐標相同，依12月登記定位。",
            sourceSha256=SOURCE["sha256"],
            expectedAddressKeys=[key],
            evidence=dict(
                url="https://data.kcg.gov.tw/File/ResourceDownload/dd664f27-ddce-4721-88ef-3ece67308d77",
                quote=",".join(original),
                reviewDate="2026-12-14",
                pointType="門牌點",
                sourceRow=old,
                sha256=JUNE,
            ),
        )
    return item


JUNE = "11800ac90440acee97fc40d544c3be8c58e8f61cf348014b5b4ed996d3af9968"


def records(stream):
    reader = csv.reader(stream, strict=True)
    if next(reader) != region.ADDRESS_CSV_HEADER:
        raise ValueError("unexpected header")
    for i, values in enumerate(reader, 2):
        row = dict(zip(region.ADDRESS_FIELDS, values, strict=True))
        if (
            row["countyCode"] != "64"
            or not row["neighborhood"].isdigit()
            or not int(row["neighborhood"])
        ):
            raise ValueError(f"unexpected source row {i}")
        # The builder validates the canonical five-digit code. Retain the two-digit source separately.
        yield dict(row, countyCode="64000", sourceCountyCode="64", sourceRow=i)


def build(args):
    base = HERE.parent / "data"
    moe = json.loads(
        (args.data_root / "school-directory/moe-115/snapshot.json").read_bytes()
    )
    june = args.cache_dir / "kaohsiung-june/june.csv"
    if hashlib.sha256(june.read_bytes()).hexdigest() != JUNE:
        raise ValueError(june)
    need = {v[3] for v in SITES.values() if v[3]}
    with june.open(encoding="utf-8-sig", newline="") as stream:
        prior = {
            n: a for n, a in enumerate(csv.reader(stream, strict=True), 1) if n in need
        }
    admin = json.load(gzip.open(base / "administration/input.json.gz"))
    towns = {
        r["code"][:2] + r["code"][4:7] + "00": r
        for r in admin["regions"]
        if r["countyCode"] == "64000"
    }
    boundary = {
        "filename": "村里界_TWD97經緯度.zip",
        "cacheDirectory": "nlsc-1151126",
        "url": "https://www.tgos.tw/tgos/VirtualDir/Product/a04697c8-64db-450a-a105-3eb471c45abd/%E6%9D%91%E9%87%8C%E7%95%8C_TWD97%E7%B6%93%E7%B7%AF%E5%BA%A6.zip",
        "catalogUrl": "https://data.gov.tw/dataset/7438",
        "downloadDate": "2026-12-11",
        "date": "2026-11-26",
        "version": "VILLAGE_NLSC_1151126",
        "sha256": "7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb",
        "license": "政府資料開放授權條款-第1版",
    }
    sources = dict(addresses=SOURCE, villages=boundary)
    paths = {}
    for key, source in sources.items():
        paths[key] = args.cache_dir / source["cacheDirectory"] / source["filename"]
        if hashlib.sha256(paths[key].read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(source["url"])
    with paths["addresses"].open(encoding="utf-8-sig", newline="") as stream:
        for town, group in groupby(records(stream), key=lambda r: r["regionCode"]):
            r = towns.pop(town)
            code = r["code"]
            folder = args.data_root / "regions" / code
            rows = list(group)
            config = dict(
                region=dict(
                    code=code, name=r["name"], countyCode="64000", countyName="高雄市"
                ),
                addressRegionCode=town,
                coordinateReferenceSystem="EPSG:3826",
                aliases=[],
            )
            villages = region.extract_villages(
                dict(config, sources=sources), paths["villages"]
            )
            for village in villages:
                if village["code"] != "64000120037":
                    continue
                # Both clockwise SHP shells start at the same vertex. The shared
                # first point is ambiguous for extract_villages' containment test.
                geometry = village["geometry"]
                parts = geometry["coordinates"]
                if (
                    geometry["type"] != "Polygon"
                    or list(map(len, parts)) != [19, 32]
                    or parts[0][0] != parts[1][0]
                    or any(
                        sum(
                            (a[0] - b[0]) * (a[1] + b[1])
                            for a, b in zip(ring, ring[1:])
                        )
                        >= 0
                        for ring in parts
                    )
                ):
                    raise ValueError("國光里 SHP parts changed")
                village["geometry"] = dict(
                    type="MultiPolygon", coordinates=[[part] for part in parts]
                )
                config["geometryNotes"] = [
                    "國光里兩外環順時針，共用起點，依原 SHP 分為兩個面，所有座標及順序不變。"
                ]
            omitted = [
                dict(
                    code=v["code"],
                    note=v["note"],
                    reason="未編定村里，保留原圖形，不列入學區判讀。",
                )
                for v in villages
                if not v["name"]
            ]
            if omitted:
                config["omittedVillages"] = omitted
            if town == "6400200":
                config["aliases"] = [
                    {
                        "from": name,
                        "to": name + "里",
                        "expectedCount": n,
                        "reason": "民政局門牌欄省略里字，與同區 NLSC 里名對照。",
                    }
                    for name, n in [("北美術館", 11562), ("南美術館", 8540)]
                ]
            if code in SITES:
                config["schoolAddressMappings"] = [
                    school_mapping(code, rows, moe, prior)
                ]
            folder.mkdir(parents=True, exist_ok=True)
            file = folder / "config.json"
            content = (
                json.dumps(dict(config, sources=sources), ensure_ascii=False, indent=2)
                + "\n"
            ).encode()
            if args.check:
                if file.read_bytes() != content:
                    raise ValueError(file)
            else:
                file.write_bytes(content)
            snapshot = dict(
                formatVersion=1,
                config=config,
                sources={
                    k: {a: b for a, b in s.items() if a != "cacheDirectory"}
                    for k, s in sources.items()
                },
                villages=villages,
                addresses=rows,
            )
            raw = json.dumps(
                snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False
            ).encode()
            if args.check:
                import tempfile

                with tempfile.TemporaryDirectory() as tmp:
                    write_snapshot(Path(tmp), raw)
                    for f in Path(tmp).iterdir():
                        if (folder / f.name).read_bytes() != f.read_bytes():
                            raise ValueError(folder / f.name)
            else:
                write_snapshot(folder, raw)
            print(code, len(rows), flush=True)
    if towns:
        raise ValueError(towns.keys())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
