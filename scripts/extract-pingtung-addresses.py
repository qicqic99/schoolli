"""Reproduce the 33 Pingtung snapshots with python3 -I from the CP950 source."""

import argparse
import csv
import gzip
import hashlib
import json
import runpy
import sys
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
load = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load("region", HERE / "extract-region.py")
write_snapshot = load("snapshot", HERE / "normalized-snapshot.py").write_snapshot
ALIASES = {
    "下?里": "下廍里",
    "?北村": "厦北村",
    "?南村": "厦南村",
    "三?村": "三廍村",
    "瓦?村": "瓦[磘]村",
    "瓦■村": "瓦[磘]村",
    "崎?村": "崎峯村",
    "?林村": "响林村",
    "?山村": "凉山村",
}
SOURCE = {
    "filename": "addresses.csv",
    "cacheDirectory": "pingtung-addresses",
    "url": "https://www-ws.pthg.gov.tw/Upload/2015pthg/0/relfile/0/0/f8e414e9-e224-41af-9178-c40890489764.csv",
    "catalogUrl": "https://data.gov.tw/dataset/170847",
    "date": "2026-09-14",
    "downloadDate": "2026-12-14",
    "version": "屏東縣全縣門牌檔 1150914（目錄標 UTF-8，實測 CP950）",
    "sha256": "73583aa44e67aeccacdf2c6ffb0b4efee1954d2247ffe5bc7a2a2019f7d7914f",
    "license": "政府資料開放授權條款-第1版",
}


def read_addresses(path):
    raw = path.read_bytes()
    if raw.decode("cp950").encode("cp950") != raw:
        raise ValueError("CP950 round trip failed")
    groups = defaultdict(list)
    with path.open(encoding="cp950", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != [
            "街、路段" if h == "街路段" else h for h in region.ADDRESS_CSV_HEADER
        ]:
            raise ValueError("unexpected address header")
        for values in rows:
            if len(values) != 11 or values[0] != "10013":
                raise ValueError(rows.line_num)
            groups[values[1] + "0"].append(
                dict(
                    sourceRow=rows.line_num, **dict(zip(region.ADDRESS_FIELDS, values))
                )
            )
    return groups


def exceptions(rows):
    excluded = {}
    for row in rows:
        if row["village"] == "三和村" and row["regionCode"] == "1001328":
            reason = "瑪家鄉三和村未列於本版 NLSC 村里界，無法對應村里代碼。"
        elif not row["neighborhood"]:
            reason = "來源鄰別空白。" if row["village"] else "來源村里與鄰別空白。"
        else:
            continue
        fields = {k: row[k] for k in region.ADDRESS_FIELDS}
        item = excluded.setdefault(
            tuple(fields.values()),
            {
                "sourceSha256": SOURCE["sha256"],
                "sourceRow": row["sourceRow"],
                "fields": fields,
                "reason": reason,
                "expectedCount": 0,
            },
        )
        item["expectedCount"] += 1
    return list(excluded.values())


# Only change numerical notation within the same street section or lane.
# The exact source rows and directory spellings are checked on every rebuild.
SITES = {
    "134522": (153636, "萬丹路二段5號"),
    "134621": (163939, "社皮路二段550號"),
    "134762": (332597, "楓林二巷22之2號"),
    "134763": (331711, "丹路一巷39號"),
}


def school_mappings(rows, schools):
    import unicodedata

    mappings = []
    by_row = {r["sourceRow"]: r for r in rows}
    for code, (number, address) in SITES.items():
        if number not in by_row:
            continue
        row = by_row[number]
        text = "".join(
            row[k] for k in ["street", "locality", "lane", "alley", "number"]
        )
        school = schools[code]
        suffix = (
            address.replace("二段", "2段").replace("二巷", "2巷").replace("一巷", "1巷")
        )
        if unicodedata.normalize("NFKC", text) != address or not school[
            "address"
        ].replace("-", "之").endswith(row["village"] + suffix):
            raise ValueError(code)
        mappings.append(
            {
                "schoolCode": code,
                "level": school["level"],
                "directoryAddress": school["address"],
                "address": address,
                "reason": "名錄與同村唯一門牌僅段、巷數字寫法不同，之號依專案正規化。",
                "expectedCount": 1,
                "sourceRows": [number],
            }
        )
    return mappings


def build(args):
    admin = json.loads(
        gzip.decompress((ROOT / "data/administration/input.json.gz").read_bytes())
    )
    towns = {
        r["code"]: r["name"] for r in admin["regions"] if r["countyCode"] == "10013"
    }
    village_source = {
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
    sources = {"addresses": SOURCE, "villages": village_source}
    paths = {}
    for key, s in sources.items():
        paths[key] = args.raw / s["cacheDirectory"] / s["filename"]
        if hashlib.sha256(paths[key].read_bytes()).hexdigest() != s["sha256"]:
            raise ValueError(s["url"])
    schools = {
        s["code"]: s
        for s in json.loads(
            (args.data_root / "school-directory/moe-115/snapshot.json").read_bytes()
        )["schools"]
    }
    groups = read_addresses(paths["addresses"])
    if groups.keys() != towns.keys() or len(towns) != 33:
        raise ValueError("town inventory differs")
    for code, name in towns.items():
        rows = groups[code]
        counts = Counter(row["village"] for row in rows)
        aliases = [
            {
                "from": k,
                "to": v,
                "expectedCount": counts[k],
                "reason": "縣府缺字，依同鄉鎮市其餘字形及 NLSC 村里界核對。",
            }
            for k, v in ALIASES.items()
            if counts[k]
        ]
        config = {
            "region": {
                "code": code,
                "name": name,
                "countyCode": "10013",
                "countyName": "屏東縣",
            },
            "addressRegionCode": code[:-1],
            "coordinateReferenceSystem": "EPSG:3826",
            "aliases": aliases,
        }
        villages = region.extract_villages(
            dict(config, sources=sources), paths["villages"]
        )
        omitted = [
            {
                "code": v["code"],
                "note": v["note"],
                "reason": "NLSC 未編定村里圖形無村名，不列入判讀。",
            }
            for v in villages
            if not v["name"]
        ]
        if omitted:
            config["omittedVillages"] = omitted
        excluded = exceptions(rows)
        if excluded:
            config["sourceExclusions"] = excluded
        mappings = school_mappings(rows, schools)
        if mappings:
            config["schoolAddressMappings"] = mappings
        snapshot = {
            "formatVersion": 1,
            "config": config,
            "sources": {
                k: {f: v for f, v in s.items() if f != "cacheDirectory"}
                for k, s in sources.items()
            },
            "villages": villages,
            "addresses": rows,
        }
        dest = args.data_root / "regions" / code
        with TemporaryDirectory() as tmp:
            out = Path(tmp) if args.check else dest
            write_snapshot(
                out,
                json.dumps(
                    snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False
                ).encode(),
            )
            (out / "config.json").write_text(
                json.dumps(dict(config, sources=sources), ensure_ascii=False, indent=2)
                + "\n"
            )
            if args.check:
                for f in out.iterdir():
                    if f.read_bytes() != (dest / f.name).read_bytes():
                        raise ValueError(f"{code}/{f.name} differs")
        print(code, name, len(rows), sum(e["expectedCount"] for e in excluded))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--raw",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
