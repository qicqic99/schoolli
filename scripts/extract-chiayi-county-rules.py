"""Read the two pinned Chiayi County PDFs under python -I with PyMuPDF 1.25.5."""

import argparse
import gzip
import hashlib
import json
import re
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path.home() / ".cache/taiwan-school-district-map/raw"
FILES = {
    "258337.pdf": "0533cc28388be86afdcaf9211d138939242a393abdc0a040dfc17aec293f1c78",
    "258338.pdf": "5096e5a15cb08343a072a31aafa0ee2e8b56da7c1bc3b15069f489228f16bd6f",
    "258337.html": "0922d2844190b9448aa8d3c61b8e0ae1404119295e42ec9b7eeef1c9cd23c814",
    "258338.html": "b674263013879f81e8923604ead65b16146be6b5b02e514457a9509014ef6280",
    "104693.html": "bfb9f1f0fffa4fde35474695aec966a1175e79d445a000258f5614ca09f12c54",
    "104725.html": "b060a01fddb082aa83f834f86322104de9e7f14e96133fc9c042ce3c864204df",
}
ALIASES = {
    "雙溪里": "双溪里",
    "雙福村": "双福村",
    "豐收村": "豊收村",
    "豐稠村": "豊稠村",
    "鹽館村": "塩舘村",
    "塩館村": "塩舘村",
    "文峰村": "文峯村",
    "瑞峰村": "瑞峯村",
    "雙溪村": "双溪村",
    "舊卑里": "舊埤里",
    "頂楫村": "頂揖村",
    "下楫村": "下揖村",
    "瑞豊村": "瑞豐村",
}
# Table row numbers identify the two sides of each joint district.
JOINT = [
    ("東石鄉", "西崙村", [18, 23]),
    ("東石鄉", "掌潭村", [19, 23]),
    ("布袋鎮", "光復里1-6、興中里1-13、16-17", [20, 28]),
    ("中埔鄉", "鹽館村12", [48, 49]),
    ("中埔鄉", "石硦村4", [50, 55]),
    ("中埔鄉", "沄水村11-12", [54, 55]),
    ("民雄鄉", "西昌村", [65, 73]),
    ("大林鎮", "過溪里1-5、溝背里1-5、內林里1-5", [84, 87]),
    ("梅山鄉", "梅北村1-3", [89, 98]),
    ("竹崎鄉", "義隆村10-12", [99, 102]),
    ("竹崎鄉", "獅埜村14-15", [99, 109]),
    ("竹崎鄉", "紫雲村4-6", [101, 102]),
    ("番路鄉", "新福村1、11", list(range(110, 116))),
    ("番路鄉", "觸口村18-19", [*range(110, 115), *range(116, 125)]),
    ("番路鄉", "公田村8、公興村", [112, 114]),
]
JUNIOR_JOINT = [
    ("竹崎鄉", "灣橋村、鹿滿村、紫雲村、義隆村", [1, 22]),
    ("太保市", "東勢里1-9、11", [2, 3]),
    ("太保市", "過溝里", [3, 4]),
    ("民雄鄉", "北斗村、福樂村、雙福村、金興村、興南村", [17, 18]),
    ("番路鄉", "觸口村18-19", [23, 25]),
]
# The final number is the receiving school. These are local permissions only.
PERMISSIONS = [
    ("竹崎鄉", "灣橋村", [1, 18, 22], 18),
    ("竹崎鄉", "中和村、光華村", [1, 25], 25),
    ("中埔鄉", "和美村、和睦村", [13, 14], 14),
    ("中埔鄉", "富收村", [13, 14], 13),
    ("溪口鄉", "疊溪村", [19, 20], 20),
    ("梅山鄉", "太和村", [21, 25], 25),
    ("番路鄉", "公田村1-5、公興村", [23, 25], 25),
    ("阿里山鄉", "茶山村、新美村", [24, 25], 24),
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_sources(cache):
    paths = {}
    info = {}
    for name, digest in FILES.items():
        school = name.startswith("104")
        folder = "chiayi-county-schools" if school else "chiayi-county-rules115"
        path = cache / folder / name
        if sha(path.read_bytes()) != digest:
            raise ValueError(f"Changed source: {path}")
        paths[name] = path
        url = (
            "https://schbase.cyc.edu.tw/schbase/pub/sch_dsp.php?sch_id="
            if school
            else "https://edu.cyhg.gov.tw/News_Content.aspx?n=418&s="
        ) + path.stem
        info[name] = {
            "filename": name,
            "cacheDirectory": folder,
            "url": url,
            "sha256": digest,
            "academicYear": 115,
            "date": "115學年度" if school else "2026-11-04",
            "downloadDate": "2026-12-14",
            "license": "嘉義縣政府網站，未見附件另列開放授權，僅引用學區事實與必要原文。",
        }
        if name.endswith(".pdf"):
            html = path.with_suffix(".html").read_text(encoding="utf8")
            info[name].update(
                fileUrl=re.search('href="(https://ws-tm.cyhg.gov.tw/Download[^"]+)', html)[1],
                contentDate="2017-08-01" if name == "258337.pdf" else "2016-08-01",
                pages=12 if name == "258337.pdf" else 2,
            )
    for name, branch in [("104693.html", "大湖分校"), ("104725.html", "太和分校")]:
        if branch not in paths[name].read_text(encoding="utf8"):
            raise ValueError(f"Missing evidence for {branch}")
        info[name]["name"] = "嘉義縣教育資訊網 115學年度 " + branch + "所屬本校"
    return paths, info


def table(path, prefix):
    rows = {}
    with pymupdf.open(path) as pdf:
        for page in pdf:
            cells = page.find_tables().tables[0].extract()
            for row in cells[1:]:
                number, town, school, *values = ["".join((cell or "").split()) for cell in row]
                if number.startswith("說明") or not school:
                    continue
                if number:
                    current, region = number, town
                row_id = prefix + ":" + current + ("" if number else "b")
                if row_id in rows or len(values) != 4 or not values[0]:
                    raise ValueError(row_id)
                rows[row_id] = {
                    "page": page.number + 1,
                    "town": region,
                    "school": school,
                    "filename": path.name,
                    "cells": dict(zip(["district", "joint", "permission", "note"], values)),
                }
        instructions = "".join(pdf[-1].get_text().split()).split("說明：")[1].removesuffix(str(len(pdf)))
    if len(rows) != (130 if prefix == "P" else 25):
        raise ValueError(f"Unexpected number of rows: {path}")
    return rows, instructions


def areas(town, text):
    """Parse explicit township switches and village lists. Never infer a range end."""
    text = re.sub("[()鄰。]", "", text.replace("至", "-").replace("及", "、"))
    while text:
        text = text.lstrip("、")
        match = re.match(r"(.{2,3}?[鄉鎮市])(?:：|(全村)|(?=西昌村))", text)
        if match:
            town = match[1]
            text = text[match.end() :]
            if match[2]:
                yield town, "", []
            continue
        match = re.match(r"([^、0-9]{2,3}?[村里])([0-9、-]*)", text)
        if not match:
            raise ValueError((town, text))
        numbers = []
        for item in match[2].strip("、").split("、"):
            if item:
                pair = list(map(int, item.split("-")))
                numbers.append(pair if len(pair) == 2 else pair[0])
        yield town, match[1], numbers
        text = text[match.end() :]


def build(args):
    paths, sources = read_sources(args.cache_dir)
    rows, instructions = table(paths["258337.pdf"], "P")
    junior, junior_instructions = table(paths["258338.pdf"], "J")
    rows.update(junior)
    output = args.data_root / "district-rules/chiayi-county-115"
    directory_path = args.data_root / "school-directory/moe-115/snapshot.json"
    school_bytes = directory_path.read_bytes()
    if sha(school_bytes) != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae":
        raise ValueError("School directory version changed")
    school_data = json.loads(school_bytes)
    directory = {}
    towns, villages = {}, {}
    for path in sorted((args.data_root / "regions").glob("10010[0-9][0-9]0/input.json.gz")):
        with gzip.open(path) as stream:
            data = json.load(stream)
        code = path.parent.name
        towns[data["config"]["region"]["name"]] = code
        for v in data["villages"]:
            if v["name"]:
                villages[code, v["name"]] = v["code"]
    if len(towns) != 18:
        raise ValueError("Missing townships")
    mappings = {}
    fragments, entries, retired = {}, {}, []
    for rid, row in rows.items():
        for column, text in row["cells"].items():
            if text:
                fid = rid + ":" + column
                fragments[fid] = {
                    "id": fid,
                    "rowId": rid,
                    "column": column,
                    "page": row["page"],
                    "sourceText": text,
                    "filename": row["filename"],
                }
        level = "primary" if rid.startswith("P") else "junior"
        school = row["school"]
        if rid in ("P:37", "P:57"):
            retired.append(
                {
                    "rowId": rid,
                    "schoolName": school,
                    "page": row["page"],
                    "level": level,
                    "fragmentIds": [f for f in fragments if f.startswith(rid + ":")],
                    "reason": "115學年度教育部名錄無此校，公告未載現行承接校，不指派其他校號。",
                }
            )
            continue
        branch = None
        if rid.endswith("b"):
            branch, school = school, rows[rid[:-1]]["school"]
        if rid in ("P:96", "P:113"):
            branch = school[:2] + "分校"
            school = "仁和國小" if rid == "P:96" else "民和國小"
        name = {"排路國小": "排路華德福實驗國小", "豐山實驗教育學校": "豐山實驗國(中)小"}.get(
            school, school
        )
        name = (
            name.replace("高中(國中部)", "高中附設國中")
            .replace("國中小(國小部)", "國(中)小")
            .replace("國中小(國中部)", "國中(小)")
        )
        (item,) = [
            s
            for s in school_data["schools"]
            if s["countyCode"] == "10010" and s["level"] == level and s["name"] == "縣立" + name
        ]
        code = item["code"]
        # The PDF labels Guogou as Budai, but the ministry lists its campus in Dongshi.
        (region,) = [
            code
            for name, code in towns.items()
            if item["address"].split("]", 1)[1].startswith("嘉義縣" + name)
        ]
        directory[code] = dict(item, shortName=name.replace("附設國中", "國中部"), regionCode=region)
        entry = {
            "rowId": rid,
            "sourceRowId": rid[2:].rstrip("b"),
            "sourceName": row["school"],
            "sourceTown": row["town"],
            "schoolCode": code,
            "level": level,
            "regionCode": region,
            "statements": [],
            "notes": [],
            "omitted": [],
        }
        if branch:
            entry["branchName"] = branch
        entries[rid] = entry

    def emit(
        rid,
        column,
        town,
        village="",
        numbers=None,
        *,
        owners=None,
        pending="",
        role="primary",
        exclude=None,
        locality="",
        override=None,
    ):
        entry = entries[rid]
        region = towns[town]
        scope = {"kind": "region", "regionCode": region}
        if locality:
            scope.update(kind="unmapped", locality=locality)
        elif village:
            name = ALIASES.get(village, village)
            vid = villages[region, name]
            scope.update(kind="village", villageCode=vid, sourceName=village)
            if name != village:
                mappings[region, village] = {
                    "regionCode": region,
                    "sourceName": village,
                    "villageCode": vid,
                    "reason": f"{town}公告用字對照國土測繪中心村里名「{name}」。",
                }
            if numbers or exclude:
                scope.update(
                    kind="neighborhoods",
                    **({"neighborhoods": numbers} if numbers else {"exclude": exclude}),
                )
        codes = sorted({entries[i]["schoolCode"] for i in (owners if owners is not None else [rid])})
        fid = rid + ":" + column
        fragment = fragments[fid]
        label = "、".join(directory[c]["shortName"] for c in codes)
        statement = {
            "id": f"{rid}:{len(entry['statements']) + 1}",
            "scope": scope,
            "fragmentIds": [fid],
            "page": fragment["page"],
            "filename": fragment["filename"],
            "sourceText": fragment["sourceText"],
            "label": label or pending,
            "schools": codes,
            "role": role,
        }
        if pending:
            statement["condition"] = {
                "kind": "unknown",
                "text": pending,
                "pendingLabel": "待核對：" + pending,
            }
        if override:
            statement["overrides"] = [
                {"statementId": override, "reason": "公告另列特定鄰，依較細範圍判讀。"}
            ]
        entry["statements"].append(statement)
        return statement

    # Only these five specific ranges supersede another school's whole-village clause.
    overrides = {
        ("P:55", "深坑村"): "P:54:3",
        ("P:58", "古林村"): "P:62:1",
        ("P:104", "昇平村"): "P:102:2",
        ("P:115", "中崙村"): "P:55:2",
        ("J:23", "草山村"): "J:14:20",
    }
    for rid, entry in entries.items():
        row = rows[rid]
        text = row["cells"]["district"]
        if rid in ("J:5", "J:6"):
            # Both schools list the same area. Do not extend it to Yongqing's exclusions.
            for region, village in villages:
                if region != towns["朴子市"]:
                    continue
                exclude = {"仁和里": [1, [7, 13]], "大葛里": [[23, 27]]}.get(village)
                emit(rid, "district", "朴子市", village, owners=["J:5", "J:6"], exclude=exclude)
            text = text[text.index("東石鄉") :]
        if rid == "P:101":
            text = text.removesuffix("、和平村12-")
            emit(
                rid,
                "district",
                "竹崎鄉",
                "和平村",
                exclude=[[1, 11]],
                pending="鹿滿國小原文「和平村12-」缺少終點，請確認適用鄰別。",
            )
        for town, village, numbers in areas(row["town"], text):
            if village in ("建國四村", "凌雲二村", "茄苳村") and town in ("水上鄉", "竹崎鄉"):
                emit(rid, "district", town, locality=village)
                continue
            owners = ["J:5", "J:6"] if rid in ("J:5", "J:6") else None
            pending = ""
            if rid in ("J:1", "J:18") and town == "竹崎鄉" and village in ("坑頭村", "獅埜村", "義仁村"):
                pending = "竹崎高中國中部與大吉國中均列此村，未註明共同學區。"
            if rid in ("P:102", "P:104") and village == "桃源村":
                emit(
                    rid,
                    "district",
                    town,
                    village,
                    [1, 2],
                    pending="內埔、桃源國小重列桃源村1、2鄰，未註明共同學區。",
                )
                numbers = [[14, 17]] if rid == "P:102" else [[3, 13]]
            emit(
                rid,
                "district",
                town,
                village,
                numbers,
                owners=owners,
                pending=pending,
                override=overrides.get((rid, village)),
            )
        if row["cells"]["note"]:
            entry["notes"].append(
                {
                    "fragmentIds": [rid + ":note"],
                    "tags": ["歷史說明"],
                    "page": row["page"],
                    "sourceText": row["cells"]["note"],
                }
            )

    for prefix, groups in [("P:", JOINT), ("J:", JUNIOR_JOINT)]:
        for town, text, ids in groups:
            owners = [prefix + str(i) for i in ids]
            for rid in owners:
                for t, v, n in areas(town, text):
                    # The no-transfer clause adds Daji to the two schools for Wanqiao.
                    if v != "灣橋村":
                        emit(rid, "joint", t, v, n, owners=owners)
    emit(
        "P:50",
        "joint",
        "中埔鄉",
        "灣潭村",
        [6],
        pending="第6鄰列中山、灣潭國小共同，灣潭國小已不在115名錄。",
    )
    for prefix, groups in [("P:", [("太保市", "安仁里10-16", [2, 11], 2)]), ("J:", PERMISSIONS)]:
        for town, text, ids, target in groups:
            for i in ids:
                for t, v, n in areas(town, text):
                    # The site renders optional as county-wide. Express the actual local choices
                    # and explicitly distinguish the receiving school from the ordinary district.
                    owners = [prefix + str(j) for j in ids]
                    result = emit(prefix + str(i), "permission", t, v, n, owners=owners)
                    receiving = entries[prefix + str(target)]["schoolCode"]
                    base = "、".join(
                        directory[c]["shortName"] for c in result["schools"] if c != receiving
                    )
                    result["label"] = (
                        base + "（得免遷戶籍就讀" + directory[receiving]["shortName"] + "）"
                    )
                    if v == "灣橋村" and i in [1, 22]:
                        result["fragmentIds"].append(f"J:{i}:joint")
                        result["sourceText"] = (
                            rows[f"J:{i}"]["cells"]["joint"] + "；" + result["sourceText"]
                        )

    # The note describes a community, not an official cadastral unit. The registered
    # streets 日安一街 and 日安二街 are both in 新福村11鄰. Do not decide membership by name.
    day = emit(
        "P:110",
        "note",
        "番路鄉",
        "新福村",
        [11],
        owners=["P:110", "P:111", "P:112", "P:114"],
        pending="日安社區可至番路鄉內各國小就讀，與新福村第11鄰另列大埔國中小的適用範圍請洽教育處。",
    )
    day["interpretation"] = {
        "kind": "local",
        "reason": "全縣門牌僅新福村第11鄰有日安一街、日安二街，不據街名認定社區資格。",
    }
    day["unpaired"] = {"page": 10, "reason": "日安社區範圍僅載於民和國小備註。"}
    entries["P:110"]["notes"].clear()
    gaps = json.loads((output / "announcement-gaps.json").read_bytes())
    main = sources.pop("258337.pdf")
    for source in sources.values():
        if source["filename"] == "258338.pdf":
            source["name"] = "115學年度嘉義縣國中學區劃分表（內頁105年8月1日）"
        elif source["filename"].startswith("258"):
            source["name"] = (
                "115學年度嘉義縣國"
                + ("小" if source["filename"] == "258337.html" else "中")
                + "學區劃分表公告頁"
            )
    announcement = dict(
        main,
        id="chiayi-county-115-20261104",
        authority="嘉義縣政府教育處",
        countyCode="10010",
        name="115學年度嘉義縣國小、國中學區劃分表（內頁分署106年、105年）",
        originalDate=main["contentDate"],
        regions=list(towns.values()),
        attachments=list(sources.values()),
        instructions={"primary": instructions, "junior": junior_instructions},
    )

    def save(filename, value):
        content = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()
        path = output / filename
        if args.check:
            if path.read_bytes() != content:
                raise ValueError(f"Changed output: {path}")
        else:
            path.write_bytes(content)
        return {"file": filename, "sha256": sha(content)}

    used = [
        fid
        for e in entries.values()
        for item in e["statements"] + e["notes"]
        for fid in item["fragmentIds"]
    ]
    used.extend(fid for item in retired for fid in item["fragmentIds"])
    if set(used) != set(fragments):
        raise ValueError("Incomplete source inventory")
    rules = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": not retired,
        "transcribedRows": list(entries),
        "rowInventory": save("row-ids.json", list(rows)),
        "fragmentInventory": save("source-fragments.json", list(fragments.values())),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": sha(school_bytes),
        },
        "directorySources": school_data["sources"]["directories"],
        "directory": list(directory.values()),
        "villageSource": data["sources"]["villages"],
        "villageNames": [
            {"regionCode": r, "name": v, "villageCode": c} for (r, v), c in villages.items()
        ],
        "nameMappings": list(mappings.values()),
        "entries": list(entries.values()),
        "retiredRows": retired,
        "announcementGaps": gaps,
    }
    save("rules.json", rules)
    print(len(rows), len(entries), len(fragments), sum(len(e["statements"]) for e in entries.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument("--cache-dir", type=Path, default=CACHE)
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
