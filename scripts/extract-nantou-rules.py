"""Transcribe Nantou 115 PDF tables, retaining physical rows even for closed schools."""

import argparse
import gzip
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "data"
DATE = "2026-12-14"
LICENSE = "政府資料開放授權條款-第1版"
BASE = "https://data.nantou.gov.tw/dataset/31775505-f06e-4550-bb93-9d039b68afdd/resource/"
NOTICE = "https://khrps.ntct.edu.tw/p/406-1120-490779%2Cr1656.php?Lang=zh-tw"
ATTACHMENTS = "https://ghps.ntct.edu.tw/p/406-1039-490646%2Cr2776.php?Lang=zh-tw"
NEWS = "https://mdnkids.com/content.asp?Link_String_=242100000IGAKFB"
HASHES = {
    "P.pdf": "fa889854b479e83fe934878591f20625efc2c96c453b48e51998b716fc33afa2",
    "J.pdf": "cfcca9908a746811daaddc4f391fdea566728d031e75e4db8998c7c55f1b027a",
    "index.html": "dab28a8e5db50f01ef11f62401cb92e9b4716ae93562b3097ff91f464adce671",
    "notice.html": "98262f49e98a287d1f7ad7f9a0fb373a90139a462eafd89a9dae241930020696",
    "mergers.html": "816c79b0979bebe46d0e32aab5c728b5956d349a4e420eb6b346587ff903be8c",
    "2.pdf": "78c4f29b6372196b09f1163d1a4c17fbef1cc37d1e2d8343770c4082a809d686",
    "3.pdf": "7a71e4b16acf3cb8af7d20497b541b179dd6809572430aa5c580335b63c1131d",
    "4.pdf": "8aba245c4848bf3cf3f5efe95224a79c5e14706fa8573e1d7419d40d59e7f007",
}
# Zero-based pdftotext -layout lines. Middle-aligned school names frequently
# occur after the first line of district text, so fix the physical row spans.
P_SPANS = [
    {3: 5, 9: 12, 14: 18, 19: 23, 25: 28, 34: 36, 39: 41, 53: 55, 56: 58, 59: 61, 65: 67},
    {4: 7, 14: 22, 27: 33, 38: 40, 41: 43, 46: 47, 59: 61, 63: 65},
    {5: 7, 15: 17, 19: 21, 29: 30, 32: 34, 38: 40, 54: 56, 57: 59, 64: 65},
    {2: 4, 9: 11, 13: 14, 20: 21},
]
J_STARTS = [
    [4, 8, 11, 18, 28],
    [2, 9, 16, 23, 28, 31, 34, 39],
    [2, 8, 13, 18, 23, 28, 35, 41],
    [2, 4, 7, 11, 17, 21, 27, 29, 33, 36, 39],
]
MERGERS = {"大鞍國小": "前山國小", "瑞竹國中": "竹山國中", "瑞峰國中": "鹿谷國中"}
FREE = {
    ("埔里鎮", "水頭里"): ("11,14-17", "南光國小", "麒麟國小"),
    ("草屯鎮", "敦和里"): ("22", "敦和國小", "新庄國小"),
    ("魚池鄉", "共和村"): ("12-13", "魚池國小", "共和國小"),
    ("國姓鄉", "南港村"): ("12-15", "北山國小", "南港國小"),
    ("仁愛鄉", "力行村"): ("1,7", "力行國小", "紅葉國小"),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pages(path):
    return subprocess.check_output(["pdftotext", "-layout", str(path), "-"]).decode().rstrip("\f").split("\f")


def rows(path):
    for page, text in enumerate(pages(path), 1):
        lines = text.splitlines()
        if path.name == "J.pdf":
            starts = J_STARTS[page - 1]
            for start, end in zip(starts, starts[1:] + [len(lines)]):
                block = "".join(lines[start:end]).replace(" ", "")
                block = block.replace("旭光高中草屯鎮", "旭光高中國中部草屯鎮").replace(
                    "鄰）。國中部", "鄰）。"
                )
                m = re.search(r"(旭光高中國中部|..國中)(..[市鎮鄉])", block)
                yield page, m[2], m[1], block[: m.start()] + block[m.end() :]
            continue
        i = 2 if page == 1 else 1
        while i < len(lines):
            if not lines[i].strip() or lines[i].strip() == str(page):
                i += 1
                continue
            end = P_SPANS[page - 1].get(i, i)
            block = lines[i : end + 1]
            i = end + 1
            (center,) = [line for line in block if re.match(r"^ ?..[市鎮鄉]\s", line)]
            town = center.strip()[:3]
            if len(block) == 3 and block[2].strip().endswith(("分班", "分校", "校")):
                school = block[0].strip() + block[2].strip()
                body = center.strip()[3:].strip()
            else:
                school = center.split()[1]
                body = "".join(block).replace(" ", "").replace(town + school, "", 1)
            yield page, town, school, body


def units(value):
    return [
        int(x) if "-" not in x else list(map(int, x.split("-")))
        for x in value.replace("鄰", "").replace("、", ",").split(",")
    ]


def build(args):
    data = args.data_root / "district-rules/nantou-115"
    data.mkdir(exist_ok=True, parents=True)
    paths = {}
    for name, sha in HASHES.items():
        path = args.raw / ("nantou-115" if name in ("P.pdf", "J.pdf") else "nantou-attachments") / name
        if digest(path.read_bytes()) != sha:
            raise ValueError(path)
        paths[name] = path
    urls = re.findall('href="(/app/index.php[?]Action=downloadfile[^"]+)"', paths["index.html"].read_text())
    notice = re.search(
        "瑞竹國民中學、瑞峰國民中學及大鞍國民小學.*?接併學校。", paths["notice.html"].read_text()
    )[0]
    with gzip.open(ROOT / "administration/input.json.gz") as f:
        admin = json.load(f)
    towns = {r["name"]: r["code"] for r in admin["regions"] if r["countyCode"] == "10008"}
    villages = {}
    for v in admin["villages"]:
        if v["countyCode"] == "10008" or v["code"] == "66000190013":
            villages[v["regionCode"], v["name"]] = {
                "villageCode": v["code"],
                "regionCode": v["regionCode"],
                "name": v["name"],
            }
    moe = ROOT / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for school in snapshot["schools"]:
        if school["countyCode"] != "10008" or not school["name"].startswith("縣立"):
            continue
        (town,) = [name for name in towns if "南投縣" + name in school["address"]]
        name = school["name"][2:].replace("高中附設國中", "高中國中部")
        schools[name] = dict(school, shortName=name, regionCode=towns[town])
    entries, fragments, physical = {}, [], []

    def transcribe(kind, level, n, page, town, title, body):
        source_id = f"{kind}:{n:03}"
        closed = "停辦" in body
        owner = (
            re.search("學區併入(.+?國小)", body)[1]
            if closed
            else MERGERS.get(title, title.split("國小")[0] + "國小" if kind == "P" else title)
        )
        branch = "" if closed or title in MERGERS else title[len(owner) :]
        school = schools[owner]
        code = school["code"]
        row_id = kind + ":" + code + (":" + branch if branch else "")
        if towns[town] != school["regionCode"] or level != school["level"]:
            raise ValueError(title)
        entry = entries.setdefault(
            row_id,
            {
                "rowId": row_id,
                "schoolCode": code,
                "level": level,
                "regionCode": towns[town],
                "statements": [],
                "notes": [],
                "omitted": [],
                "sourceRowIds": [],
            },
        )
        entry["sourceRowIds"].append(source_id)
        if branch:
            entry["branchName"] = branch
        physical.append(
            {"id": source_id, "rowId": row_id, "page": page, "town": town, "title": title, "sourceText": body}
        )

        def evidence(text, filename=kind + ".pdf", p=page, column="district"):
            fid = source_id + ":" + str(len(fragments) + 1)
            fragments.append(
                {
                    "id": fid,
                    "rowId": row_id,
                    "sourceRowId": source_id,
                    "page": p,
                    "sourceText": text,
                    "column": column,
                    "filename": filename,
                }
            )
            return {"fragmentIds": [fid], "page": p, "sourceText": text}

        if closed:
            entry["notes"].append(dict(**evidence(title + "：" + body), tags=["歷史說明"]))
            return
        if title in MERGERS:
            entry["notes"].append(dict(**evidence(notice, "notice.html", 1, "notes"), tags=["過渡規定"]))
        main, _, experiment = body.partition("*")
        if experiment:
            entry["statements"].append(
                dict(
                    **evidence("*" + experiment),
                    id=source_id + ":opt",
                    role="optional",
                    scope={"kind": "county", "countyCode": "10008"},
                    schools=[code],
                    label=owner,
                    noteTags=["實驗教育"],
                )
            )
        ev = evidence((title + "：" if title in MERGERS else "") + main)

        def add(area, village, nums="", names=None, pending=None, **extra):
            region = "66000190" if area == "新社區" else towns[area]
            v = villages[region, village.replace("硘磘里", "硘[磘]里")]
            scope = {
                "kind": "village",
                "regionCode": region,
                "villageCode": v["villageCode"],
                "sourceName": village,
            }
            if nums:
                scope.update(kind="neighborhoods", neighborhoods=units(nums))
            names = names or [owner]
            if title in MERGERS:
                pending = f"公告列{title}，115學年度停辦，請確認學籍移轉與接併學校（{owner}）"
            if pending:
                extra["condition"] = {
                    "kind": "unknown",
                    "text": pending,
                    "pendingLabel": "待核對：" + pending,
                }
            if area == "新社區":
                extra["crossCounty"] = {"sourceText": main}
            statement = dict(
                ev,
                id=source_id + ":" + str(len(entry["statements"]) + 1),
                role="primary",
                scope=scope,
                schools=[schools[x]["code"] for x in names],
                label="、".join(names),
                **extra,
            )
            entry["statements"].append(statement)
            return statement

        if kind == "P":
            district = main.split("。")[0].removeprefix("原學區：")
            district = district.split("(與")[0].replace("中山里(註1)、", "")
            district = district.replace("、中山里(註1)", "")
            for m in parse_ranges(district, town):
                area, village, nums = m
                free = FREE.get((area, village))
                if free and owner in free[1:] and nums.replace("、", ",").replace("鄰", "") == free[0]:
                    continue
                add(area, village, nums)
            for (area, village), (nums, a, b) in FREE.items():
                if title in [a, b]:
                    if village not in body or not ("自由學區" in body or "共同學區" in body):
                        raise ValueError(title)
                    add(area, village, nums, [a, b])
            if branch == "萬大分校":
                add(town, "親愛村", "1-17")
            if owner in ("雲林國小", "前山國小") and title == owner:
                supplement = "2.pdf" if owner == "雲林國小" else "3.pdf"
                refs = [
                    evidence("".join(s.split()), supplement, i)
                    for i, s in enumerate(pages(paths[supplement]), 1)
                ]

                def attach(s):
                    s["fragmentIds"].extend(r["fragmentIds"][0] for r in refs)

                if owner == "雲林國小":
                    attach(add(town, "中山里", "1-3,5,7,9,11,15,17"))
                else:
                    attach(add(town, "中山里", "4,6,8,10,12-14,16,18-35"))
                    # 4.pdf is scanned. On p.32 only these eight doors moved from 18 to 17.
                    doors = [f"頂林路{x}號" for x in [43, 49, 51, 53, 55, 57, 59, 61]]
                    moved = evidence("中山里018鄰調整為017鄰：" + "、".join(doors), "4.pdf", 32)
                    s = add(town, "中山里", "17", condition={"kind": "addresses", "addresses": doors})
                    attach(s)
                    s["fragmentIds"].extend(moved["fragmentIds"])
                    s["sourceText"] += moved["sourceText"]
                    add(
                        town,
                        "中山里",
                        "7",
                        pending="鯉南路26之8巷須核對93年協調會議決議（雲林、前山國小）",
                        necessaryCondition={
                            "kind": "range",
                            "street": "鯉南路",
                            "lane": "26之8巷",
                            "from": 0,
                            "to": 9007199254740991,
                        },
                    )
        else:
            for part in main.split("。"):
                if not part or part.startswith("※112年"):
                    continue
                if part.startswith("臺中市新社區"):
                    add("新社區", "福興里", "14-17", pending="跨縣共同學區未列另一校，請向臺中市確認")
                    continue
                pair = re.match("※共同學區（(.+?)）：", part)
                area = town
                if pair:
                    part = part[pair.end() :]
                elif "：" in part:
                    area, part = part.split("：")
                for a, v, u in parse_ranges(part, area):
                    add(a, v, u, [owner, pair[1]] if pair else None)
        if "※112年" in main:
            if owner in ("文山國小", "光榮國小", "中興國中"):
                village, unit = ("福山里", "7") if owner == "文山國小" else ("營北里", "43")
                add(
                    town,
                    village,
                    unit,
                    pending=f"{village}{unit}鄰部分戶別得依原鄰入學，須查1120042519號函",
                )
            entry["notes"].append(
                dict(
                    **evidence("※112年" + main.split("※112年")[1].split("。")[0] + "。", column="notes"),
                    tags=["過渡規定"],
                )
            )

    for kind, level in [("P", "primary"), ("J", "junior")]:
        for n, (page, town, title, body) in enumerate(rows(paths[kind + ".pdf"]), 1):
            transcribe(kind, level, n, page, town, title, body)
    if {e["schoolCode"] for e in entries.values()} != {s["code"] for s in schools.values()}:
        raise ValueError("School roster mismatch")

    # One engine entry per active campus. Closed-school rows must remain
    # traceable without inventing a campus or a non-directory school code.
    physical_bytes = (json.dumps(physical, ensure_ascii=False, indent=2) + "\n").encode()
    if digest(physical_bytes) != "0fc938a3f8ceaae72b0992948fbc0dcef590b650af3b5027aa9d985578ddf904":
        raise ValueError("PDF layout or physical row inventory changed")
    if {row["id"] for row in physical} != {fragment["sourceRowId"] for fragment in fragments}:
        raise ValueError("Physical row missing from fragment inventory")
    used = {
        fid
        for entry in entries.values()
        for key in ("statements", "notes")
        for item in entry[key]
        for fid in item["fragmentIds"]
    }
    if used != {f["id"] for f in fragments}:
        raise ValueError("Unaccounted source fragment")

    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (data / file).read_bytes() != content:
                raise ValueError(file)
        else:
            (data / file).write_bytes(content)
        return {"file": file, "sha256": digest(content)}

    attachments = []
    for file, url in [
        ("J.pdf", BASE + "ffb44c93-5376-4967-874c-be7d67ced34e/download/115.pdf"),
        ("notice.html", NOTICE),
        ("index.html", ATTACHMENTS),
        ("mergers.html", NEWS),
        *[(f"{i}.pdf", "https://ghps.ntct.edu.tw" + urls[i]) for i in (2, 3, 4)],
    ]:
        meta = {
            "filename": file,
            "url": url,
            "downloadDate": DATE,
            "sha256": HASHES[file],
            "date": "2026-03-10",
            "license": "未標明開放授權，僅供事實核對",
        }
        if file == "index.html":
            meta.pop("date")
        elif file == "J.pdf":
            meta.update(pages=4, level="junior", license=LICENSE, date="2026-03-04")
        elif file == "mergers.html":
            meta.update(date="2026-02-01")
        elif file.endswith(".pdf"):
            meta.update(pages={"2.pdf": 1, "3.pdf": 2, "4.pdf": 48}[file], date="2026-03-01")
        attachments.append(meta)
    announcement = {
        "id": "nantou-115-20260304",
        "authority": "南投縣政府",
        "countyCode": "10008",
        "academicYear": 115,
        "date": "2026-03-04",
        "originalDate": "2026-03-04",
        "name": "115學年度南投縣各國民小學及國民中學學區劃分表",
        "filename": "P.pdf",
        "url": "https://data.gov.tw/dataset/38292",
        "fileUrl": BASE + "ba4aa724-51c8-414a-aae7-9005b8bc3675/download/115.pdf",
        "license": LICENSE,
        "downloadDate": DATE,
        "sha256": HASHES["P.pdf"],
        "pages": 4,
        "regions": list(towns.values()),
        "attachments": attachments,
    }
    with gzip.open(args.data_root / "regions/10008010/input.json.gz") as f:
        raw = json.load(f)
    alias = villages["10008040", "硘[磘]里"]
    rules = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": True,
        "transcribedRows": list(entries),
        "rowInventory": output("row-ids.json", list(entries)),
        "fragmentInventory": output("source-fragments.json", fragments),
        "sourceRows": output("source-rows.json", physical),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": digest(moe.read_bytes()),
        },
        "directorySources": snapshot["sources"]["directories"],
        "directory": list(schools.values()),
        "villageSource": raw["sources"]["villages"],
        "villageNames": list(villages.values()),
        "nameMappings": [dict(alias, sourceName="硘磘里", reason="公告與門牌未列 NLSC 組字括號")],
        "entries": list(entries.values()),
        "announcementGaps": json.loads((data / "announcement-gaps.json").read_bytes()),
    }
    output("rules.json", rules)
    print(len(physical), len(entries), len(fragments), sum(len(e["statements"]) for e in entries.values()))


def parse_ranges(text, town):
    text = text.replace("臺中市", "").replace("（", "(").replace("）", ")")
    while text:
        m = re.match(
            r"(?:(..[鄉鎮市區]))?(.{2,4}?[里村])(?:\(([0-9,、鄰-]+)\)|第?([0-9,、鄰-]+鄰))?(?:、|$)", text
        )
        if not m:
            raise ValueError((town, text))
        if m[1]:
            town = m[1]
        yield town, m[2], m[3] or m[4] or ""
        text = text[m.end() :]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT)
    parser.add_argument("--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
