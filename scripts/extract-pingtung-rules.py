"""Reconcile both 115 PDF tables and reviewed transcription. Run with python3 -I.
Transcription: optional town: then village, numbers or !exclusions, +partners,
?review reason or @street. * is a whole township. ~ introduces a locality.
"""

import argparse
import gzip
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://portal.ptc.edu.tw/bulletin/"
LICENSE = "屏東縣政府教育處公開學區公告，註明出處，附件未另載開放授權"
PINS = {
    "primary": (
        "B115000302",
        "34348",
        14,
        "d67d5c835f8e654bc44b0d916329beabf2aa42f8fd1a568c8f5e1ee0bd7ea522",
        "ff76d6c02f4e540aff8b7a1ccb334b254facf87d7eaa98b09f8d7b8875b572c7",
    ),
    "junior": (
        "B115000301",
        "34349",
        6,
        "2ad780fd50ed9433ee56b751dd6b73f0179adbda76fa8ec3ee383cc0dba3e2b4",
        "d691da336a43518ff2fba148e954c609b0c85290d4f43a9a983e4a79df2c7854",
    ),
}
ALIASES = {
    "廈北村": "厦北村",
    "廈南村": "厦南村",
    "褔田村": "福田村",
    "崎峰村": "崎峯村",
    "響林村": "响林村",
    "瓦磘村": "瓦[磘]村",
    "瓦嗂村": "瓦[磘]村",
    "溪州村": "溪洲村",
    "新鍾村": "新鐘村",
    "涼山村": "凉山村",
    "硫磺村": "硫黃村",
    "焰塭村": "燄溫村",
}
REVIEW = {
    "重列": "豐榮里11、12、15鄰兩校重列，未註明共同學區",
    "仁愛路": "以仁愛路東西側為界",
    "瑞光路": "以瑞光路三段為界",
    "北興路": "以北興路為界",
    "竹林": "竹林分校列全村，廣安另列15至17鄰，未註明共同學區",
    "圳寮": "玉泉村10、11、13鄰圳寮部落",
    "新路": "丹路村新路社區",
    "竹圍": "麟洛列竹圍全村與豐田共同，豐田、東勢另按鄰劃分",
    "玉光": "玉光列全村，佳冬另列15、16鄰，未註明共同學區",
    "大同": "羌園、昌隆均列大同村1至15鄰，未註明共同學區",
    "帆船": "公告帆船路與門牌船帆路名稱不同，須核對本分校",
    "農場": "瑪家農場",
    "園區": "位於長治鄉慈濟大愛園區",
    "馬士": "佳平村6至7鄰馬士部落",
    "成德": "萬安列成德村成志路17、18鄰，五溝僅列17鄰共同",
    "新置": "新置村（老籐林、新置、明發、農場）",
    "口社": "高泰、瑪家均列口社，未註明共同學區",
    "外六寮": "美濃區吉洋里外六寮",
    "路別": "備註列全鄰共同，學區欄另限路名",
}


# One-sided statements must remain an explicit, reviewed exception.
UNPAIRED = {
    "P:009:2": "長興只列香楊全村，民生備註列共同鄰別。",
    "P:020:5": "忠孝只列豐年全里，屏大附小備註列1至20鄰。",
    "P:030:8": "麟洛列竹圍全村，豐田僅列部分鄰且備註只提東勢。",
    "P:053:7": "跨縣市吉洋國小沒有屏東公告列。",
    "P:054:5": "跨縣市吉洋國小沒有屏東公告列。",
    "P:065:5": "五溝列17鄰共同，萬安學區欄限成志路，保安路待核對。",
    "P:065:6": "五溝列17鄰共同，萬安學區欄限成志路，沿山路二段待核對。",
    "P:086:2": "潮東列崙東全里，萬隆備註另列8、9鄰共同。",
    "P:128:2": "大光備註列16鄰共同，水泉學區欄另列大光路，16鄰均為砂尾路。",
    "P:130:2": "水泉學區欄列大光路，大光備註僅列鄰別。",
    "P:157:3": "萬安列成志路，五溝僅列17鄰共同。",
    "P:157:4": "萬安列成德村18鄰，五溝備註只列17鄰。",
    "J:181:11": "至正列德和村與長治共同，長治列未提德和。",
    "J:181:12": "至正列玉泉村10、11、12鄰共同，九如僅列全村。",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def extract(raw, refresh):
    sources, lines = [], []
    for level, (sn, aid, pages, pdf_hash, page_hash) in PINS.items():
        folder = raw / ("pingtung-" + level)
        link = f"attachment.php?b_sn={sn}&a_sn={aid}"
        page = (folder / "page.html").read_bytes()
        pdf = folder / (level + ".pdf")
        if (
            digest(pdf.read_bytes()) != pdf_hash
            or digest(page) != page_hash
            or link not in page.decode()
        ):
            raise ValueError(level + " source mismatch")
        metadata = {
            "date": "2026-01-27",
            "downloadDate": "2026-12-14",
            "license": LICENSE,
            "level": level,
            "cacheDirectory": folder.name,
        }
        sources.append(
            dict(
                metadata,
                filename=pdf.name,
                url=BASE + link,
                sha256=pdf_hash,
                pages=pages,
                version="115.1.23",
            )
        )
        sources.append(
            dict(
                metadata,
                filename="page.html",
                url=BASE + "view.php?sn=" + sn,
                sha256=page_hash,
            )
        )
        if refresh:
            import pymupdf

            with pymupdf.open(pdf) as doc:
                if len(doc) != pages:
                    raise ValueError(pdf)
                for i, p in enumerate(doc, 1):
                    lines.append(f"{level} {i}")
                    for table in p.find_tables().tables:
                        for row in table.extract():
                            lines.append(
                                "|".join("".join((s or "").split()) for s in row)
                            )
    return sources, "\n".join(lines) + "\n"


def read_rows(lines):
    rows = []
    for line in lines.splitlines():
        if "|" not in line:
            level, number = line.split()
            page = int(number)
            continue
        title, district, note = line.split("|")
        if title.startswith("屏東縣") or title == "學校名稱":
            continue
        if "一覽表" in title:
            town = title.replace("(大學區制)", "").split("各國民")[0]
            heading = (page, title)
            continue
        if title:
            rows.append((level, town, title, heading, []))
        for column, text in [("district", district), ("notes", note)]:
            if text:
                rows[-1][-1].append((page, column, text))
    return rows


def school_key(name):
    if name in ["國立屏東大學實小", "屏大附小"]:
        return "屏大附小"
    return re.split(
        "高中|國小|國中",
        name.removeprefix("市立").removeprefix("縣立").removeprefix("私立"),
    )[0].replace("霧台", "霧臺")


def official_scope(word, town, towns, villages, mappings):
    if ":" in word:
        town, word = word.split(":")
    code = towns[town.replace("霧台鄉", "霧臺鄉")]
    if word == "*":
        return {"kind": "region", "regionCode": code}
    if word.startswith("~"):
        return {"kind": "unmapped", "regionCode": code, "locality": word[1:]}
    name, exclude, numbers = re.fullmatch(r"([^0-9!]+)(!?)([0-9,-]*)", word).groups()
    full = (
        name
        if name.endswith(("村", "里"))
        else name + ("里" if town == "恆春鎮" else "村")
    )
    v = villages[code, ALIASES.get(full, full)]
    if name != v["name"]:
        mappings[code, name] = dict(
            **v,
            sourceName=name,
            reason="公告省略村里尾字或同鄉鎮市異寫，依 NLSC 村里名稱核對。",
        )
    scope = {
        "kind": "village",
        "regionCode": code,
        "villageCode": v["villageCode"],
        "sourceName": name,
    }
    if numbers:
        scope["kind"] = "neighborhoods"
        scope["exclude" if exclude else "neighborhoods"] = [
            list(map(int, n.split("-"))) if "-" in n else int(n)
            for n in numbers.split(",")
        ]
    return scope


def build(args):
    data = args.data_root / "district-rules/pingtung-115"

    def publish(file, obj):
        content = (
            obj
            if isinstance(obj, str)
            else json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
        ).encode()
        if args.check:
            if (data / file).read_bytes() != content:
                raise ValueError(file + " differs")
        else:
            (data / file).write_bytes(content)
        return {"file": file, "sha256": digest(content)}

    sources, extracted = extract(args.raw, args.extract_pdf)
    if args.extract_pdf:
        publish("tables.txt", extracted)
    tables = (data / "tables.txt").read_bytes()
    if (
        digest(tables)
        != "849c83a6e40ea8384edcb7eb88eb08fdfb3764c20128ff17da3e74980c4b18c1"
    ):
        raise ValueError("unreviewed PDF table extraction")
    rows = read_rows(tables.decode())
    transcript = (data / "transcription.txt").read_text().splitlines()
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    admin = json.loads(
        gzip.decompress((ROOT / "data/administration/input.json.gz").read_bytes())
    )
    towns = {
        r["name"]: r["code"]
        for r in admin["regions"]
        if r["countyCode"] == "10013" or r["code"] == "64000310"
    }
    villages = {
        (v["regionCode"], v["name"]): {
            "villageCode": v["code"],
            "regionCode": v["regionCode"],
            "name": v["name"],
        }
        for v in admin["villages"]
        if v["regionCode"] in towns.values() and v["name"]
    }
    directory = {}
    for s in snapshot["schools"]:
        if s["countyCode"] != "10013" and s["code"] != "124699":
            continue
        short = (
            s["name"]
            .removeprefix("縣立")
            .removeprefix("市立")
            .removeprefix("私立")
            .replace("附設國中", "國中部")
        )
        if s["name"] == "國立屏東大學實小":
            short = "屏大附小"
        region = next(
            code
            for town, code in towns.items()
            if town in s["address"].replace("台", "臺")
        )
        directory[s["level"], school_key(s["name"])] = dict(
            s, shortName=short, regionCode=region
        )
    fragments, entries, mappings, used = [], [], {}, {}
    for (level, town, title, heading, cells), line in zip(
        rows, transcript, strict=True
    ):
        name, *tokens = line.split()
        if title != name or not tokens:
            raise ValueError(line)
        owner = school_key(title)
        school = directory[level, owner]
        row = f"{level[0].upper()}:{len(entries) + 1:03}"
        entry = {
            "rowId": row,
            "sourceRowId": title,
            "schoolCode": school["code"],
            "level": level,
            "regionCode": school["regionCode"],
            "statements": [],
            "notes": [],
            "omitted": [],
        }
        if title.endswith("分校"):
            entry["branchName"] = title.split("國小")[1]
        entries.append(entry)
        ids = []
        if "大學區制" in heading[1]:
            cells.insert(0, (heading[0], "heading", heading[1]))
        for i, (page, column, text) in enumerate(cells, 1):
            fid = f"{row}:{i}"
            fragments.append(
                {
                    "id": fid,
                    "rowId": row,
                    "column": column,
                    "page": page,
                    "sourceText": text,
                    "filename": level + ".pdf",
                }
            )
            ids.append(fid)
        original = "／".join(
            "".join(t for _, c, t in cells if c == col)
            for col in ["heading", "district", "notes"]
            if any(c == col for _, c, _ in cells)
        )
        for token in tokens:
            clause, _, street = token.partition("@")
            clause, _, reason = clause.partition("?")
            word, *others = clause.split("+")
            scope = official_scope(word, town, towns, villages, mappings)
            selected = [directory[level, k] for k in [owner, *others]]
            for s in selected:
                used[level, s["code"]] = s
            label = "、".join(sorted(s["shortName"] for s in selected)) + (
                "共同學區" if others else ""
            )
            statement = {
                "id": f"{row}:{len(entry['statements']) + 1}",
                "scope": scope,
                "schools": sorted(s["code"] for s in selected),
                "label": label,
                "role": "primary",
                "fragmentIds": ids,
                "sourceText": original,
                "filename": level + ".pdf",
                "page": next(p for p, c, _ in cells if c != "heading"),
            }
            if s_page := next(
                (
                    p
                    for p, c, t in cells
                    if c != "heading"
                    and scope.get("sourceName", scope.get("locality", "")) in t
                ),
                None,
            ):
                statement["page"] = s_page
            if scope["regionCode"] == "64000310":
                statement["crossCounty"] = {"sourceText": original}
            if reason:
                statement["condition"] = {"kind": "unknown", "text": REVIEW[reason]}
                if scope["kind"] == "village":
                    scope["kind"] = "local"
                    statement["interpretation"] = {"reason": REVIEW[reason]}
            if street:
                # A range covering every numeric house number represents a whole street.
                statement["necessaryCondition" if reason else "condition"] = dict(
                    kind="range",
                    street=street,
                    field="number",
                    **{"from": 0, "to": 9007199254740991},
                )
            entry["statements"].append(statement)

    unmatched = set()
    for e in entries:
        for s in e["statements"]:
            if len(s["schools"]) < 2:
                continue

            def key(a):
                scope = {k: v for k, v in a["scope"].items() if k != "sourceName"}
                return scope, a["schools"], a.get("condition")

            owners = {
                f["schoolCode"]
                for f in entries
                if f["level"] == e["level"]
                for a in f["statements"]
                if key(s) == key(a)
            }
            missing = sorted(set(s["schools"]) - owners)
            if missing:
                unmatched.add(s["id"])
                s["unpaired"] = {"page": s["page"], "reason": UNPAIRED[s["id"]]}
    if unmatched != UNPAIRED.keys() or len(entries) != 214 or len(fragments) != 461:
        raise ValueError("reviewed source inventory changed")
    ids = [e["rowId"] for e in entries]
    pdf, web, *attachments = sources
    announcement = {
        "id": "pingtung-115-20260127",
        "authority": "屏東縣政府教育處",
        "countyCode": "10013",
        "academicYear": 115,
        "date": web["date"],
        "originalDate": "2026-01-23",
        "name": "屏東縣115學年度各國民小學、國民中學基本學區範圍一覽表",
        "filename": pdf["filename"],
        "url": web["url"],
        "fileUrl": pdf["url"],
        "license": LICENSE,
        "downloadDate": pdf["downloadDate"],
        "sha256": pdf["sha256"],
        "pages": pdf["pages"],
        "regions": sorted(c for c in towns.values() if c.startswith("10013")),
        "attachments": [web, *attachments],
    }
    # Longzhi notes spell the same village 香揚 while the main table uses 香楊.
    v = villages[towns["長治鄉"], "香楊村"]
    mappings[towns["長治鄉"], "香揚村"] = dict(
        **v,
        sourceName="香揚村",
        reason="長治國中備註異寫，學區欄及中正國中均為香楊村。",
    )
    raw = json.loads(
        gzip.decompress(
            (args.data_root / "regions/10013010/input.json.gz").read_bytes()
        )
    )
    result = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": True,
        "transcribedRows": ids,
        "rowInventory": publish("row-ids.json", ids),
        "fragmentInventory": publish("source-fragments.json", fragments),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": digest(moe.read_bytes()),
        },
        "directorySources": snapshot["sources"]["directories"],
        "directory": list(used.values()),
        "villageSource": raw["sources"]["villages"],
        "villageNames": list(villages.values()),
        "nameMappings": list(mappings.values()),
        "entries": entries,
        "announcementGaps": json.loads((data / "announcement-gaps.json").read_bytes()),
    }
    publish("rules.json", result)
    print(
        len(entries),
        "rows",
        len(fragments),
        "fragments",
        sum(len(e["statements"]) for e in entries),
        "statements",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--raw",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--extract-pdf", action="store_true")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
