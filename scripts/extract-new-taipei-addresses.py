"""新北市 115 年門牌。用 python3 -I 執行，以區碼連續批次處理全檔。"""

import argparse
import collections
import csv
import gzip
import hashlib
import itertools
import json
import re
import runpy
import unicodedata
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
load = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load("region", HERE / "extract-region.py")
snapshot = load("snapshot", HERE / "normalized-snapshot.py")
SOURCE = dict(
    filename="addresses.csv",
    cacheDirectory="new-taipei-addresses",
    url="https://data.ntpc.gov.tw/api/datasets/d7b568ab-3819-40c8-a6e7-a6b199443101/csv/file",
    catalogUrl="https://data.gov.tw/dataset/168887",
    downloadDate="2026-12-14",
    date="2026-12-08",
    version="目錄更新日期，檔案未另列生效日",
    sha256="4a2484528a61922ec0ea6d41f9039452d17a52c188c58f0d09ac49a7bfc16726",
    license="政府資料開放授權條款-第1版",
)
HEADER = ["countycode", "areacode", "village", "neighbor", "street、road、section", "area", "lane", "alley", "number", "x_3826", "y_3826"]
ALIASES = {
    "瓦磘里": "瓦[磘]里",
    "瓦■里": "瓦[磘]里",
    "灰磘里": "灰[磘]里",
    "灰■里": "灰[磘]里",
    "獇寮里": "[獇]寮里",
    "■寮里": "[獇]寮里",
    "濓洞里": "濂洞里",
    "濓新里": "濂新里",
    "石[石曹]里": "石[曹]里",
    "永?里": "永舘里",
    "?廷里": "峯廷里",
    "?洞里": "濂洞里",
    "爪?里": "爪峯里",
}


def school_matches(rows, schools, name, villages):
    targets = collections.defaultdict(list)
    for school in schools:
        prefix = "新北市" + name
        if prefix not in school["address"]:
            continue
        text = school["address"].split(prefix)[1].strip()
        village = next((v for v in villages if v and text.startswith(v)), "")
        text = text[len(village) :]
        alternate = re.sub(
            "([1-9])段", lambda m: "零一二三四五六七八九"[int(m[1])] + "段", text
        )
        if alternate != text:
            targets[alternate].append((school, village))
    hits = collections.defaultdict(list)
    if targets:
        for row in rows:
            text = unicodedata.normalize(
                "NFKC", "".join(row[k] for k in region.ADDRESS_FIELDS[4:9])
            )
            if text in targets and row["x"]:
                hits[text].append(row)
    for text, matches in hits.items():
        if len(matches) != 1:
            continue
        for s, village in targets[text]:
            if not village or matches[0]["village"] == village:
                yield dict(
                    schoolCode=s["code"],
                    level=s["level"],
                    directoryAddress=s["address"],
                    address=text,
                    reason="路段阿拉伯數字轉中文後同區唯一門牌，里名如有標載亦核對。",
                    expectedCount=1,
                    sourceRows=[matches[0]["sourceRow"]],
                )


def write_area(folder, area, sources, shape, batch, schools):
    code = area["code"]
    config = dict(
        region=dict(
            code=code, name=area["name"], countyCode="65000", countyName="新北市"
        ),
        addressRegionCode=code,
        coordinateReferenceSystem="EPSG:3826",
        aliases=[],
    )
    villages = region.extract_villages(dict(config, sources=sources), shape)
    names = {v["name"] for v in villages}
    omitted = [
        dict(
            code=v["code"],
            note=v["note"],
            reason="官方圖形未編定村里，保留原圖形供追溯。",
        )
        for v in villages
        if not v["name"]
    ]
    if omitted:
        config["omittedVillages"] = omitted
    rows, exclusions, aliases = [], {}, collections.Counter()
    for i, values in batch:
        if len(values) != 11 or values[0] != "65000":
            raise ValueError(i)
        fields = dict(zip(region.ADDRESS_FIELDS, values))
        rows.append(dict(sourceRow=i, **fields))
        for axis in ("x", "y"):
            if "e" in fields[axis].lower():
                rows[-1]["source" + axis.upper()] = fields[axis]
                rows[-1][axis] = format(Decimal(fields[axis]), "f")
        v = values[2]
        reason = None
        if not all(values[-2:]):
            reason = "來源座標空白，無法建立登記點。"
        elif values[3] == "000":
            reason = "來源鄰為 000，不是正整數。"
        elif code == "65000210" and v in ("金美里", "美田里"):
            reason = "來源區碼為三芝區，里名屬金山區，無法依登記區碼定位，不改派。"
        elif v not in names:
            if ALIASES[v] not in names:
                raise ValueError((code, v, sorted(names)))
            aliases[v] += 1
        if reason:
            item = exclusions.setdefault(
                tuple(values),
                dict(
                    sourceRow=i,
                    fields=fields,
                    reason=reason,
                    sourceSha256=SOURCE["sha256"],
                    expectedCount=0,
                ),
            )
            item["expectedCount"] += 1
    config["aliases"] = [
        {
            "from": k,
            "to": ALIASES[k],
            "expectedCount": n,
            "reason": "戶政字形或缺字與同區里界對照，原欄位保留。",
        }
        for k, n in aliases.items()
    ]
    if exclusions:
        config["sourceExclusions"] = list(exclusions.values())
    mappings = list(school_matches(rows, schools, area["name"], names))
    if mappings:
        config["schoolAddressMappings"] = mappings
    data = dict(
        formatVersion=1,
        config=config,
        sources={
            k: {f: v for f, v in s.items() if f != "cacheDirectory"}
            for k, s in sources.items()
        },
        villages=villages,
        addresses=rows,
    )
    snapshot.write_snapshot(
        folder,
        json.dumps(
            data, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode(),
    )
    (folder / "config.json").write_text(
        json.dumps(dict(config, sources=sources), ensure_ascii=False, indent=2) + "\n"
    )
    print(code, len(rows), len(exclusions), len(mappings), flush=True)
    return len(rows)


def build(args):
    with gzip.open(ROOT / "data/administration/input.json.gz") as f:
        areas = {
            a["code"]: a for a in json.load(f)["regions"] if a["countyCode"] == "65000"
        }
    directory = json.loads(
        (args.data_root / "school-directory/moe-115/snapshot.json").read_bytes()
    )
    sources = dict(
        addresses=SOURCE,
        villages=dict(
            directory["sources"]["administration"], license=SOURCE["license"]
        ),
    )
    files = {}
    for key, s in sources.items():
        path = args.raw / s["cacheDirectory"] / s["filename"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != s["sha256"]:
            raise ValueError(path)
        files[key] = path
    total = 0
    with files["addresses"].open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f, strict=True)
        if next(reader) != HEADER:
            raise ValueError("門牌欄名不同")
        for code, batch in itertools.groupby(
            enumerate(reader, 2), lambda pair: pair[1][1]
        ):
            area = areas.pop(code)
            total += write_area(
                args.data_root / "regions" / code,
                area,
                sources,
                files["villages"],
                batch,
                directory["schools"],
            )
    if areas or total != 1995591:
        raise ValueError("不符合官方目錄總量或行政快照")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--raw",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    build(parser.parse_args())
