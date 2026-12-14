"""Compile reviewed cells of Taichung's 115 school tables. Use python3 -I."""

import argparse
import gzip
import hashlib
import html
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = Path.home() / ".cache/taiwan-school-district-map/raw/taichung-rules115"
LEVEL = {"P": "primary", "J": "junior"}


def read(file):
    return json.loads(file.read_bytes())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_pdf(transcription):
    import pymupdf

    actual = []
    for letter, file in [("P", "P3.pdf"), ("J", "J.pdf")]:
        with pymupdf.open(RAW / file) as doc:
            for page, sheet in enumerate(doc, 1):
                (table,) = sheet.find_tables().tables
                rows = [
                    [re.sub(r"\s+", "", c or "") for c in r] for r in table.extract()
                ]
                for col in range(2, len(rows[0])):
                    if rows[0][col]:
                        key = letter + rows[0][col]
                        if transcription["schools"][key][0] != rows[1][col]:
                            raise ValueError(f"{key} name changed")
                    actual.append((key, page, rows[2][col], rows[3][col]))
                    if len(rows) == 7 and rows[4][col]:
                        actual.append((key, page, rows[2][col], rows[4][col]))
                    if len(rows) == 8 and rows[5][col]:
                        actual.append((key, page, rows[4][col], rows[5][col]))
    if actual != [
        (c["row"], c["page"], c["town"], c["text"]) for c in transcription["cells"]
    ]:
        raise ValueError("district or notes column changed")


def compare_page(T, directory, towns):
    """Compare wording only. A difference is not necessarily a change of school."""
    text = (
        Path.home() / ".cache/taiwan-school-district-map/raw/taichung-rules115/page"
    ).read_text()
    rows = re.findall(
        r'<td data-th="行政區">([^<]*)</td>\s*<td data-th="學校名稱"[^>]*>\s*(.*?)\s*</td>\s*<td data-th="學區劃分"[^>]*>(.*?)</td>',
        text,
        re.DOTALL,
    )
    V = {s["code"]: s["regionCode"] for s in directory.values()}
    town = {code: name for name, code in towns.items()}

    def name(n):
        return (
            n.replace("臺中市", "")
            .replace("國民中小學", "國中小")
            .replace("國民中學", "國中")
            .replace("國民小學", "國小")
            .replace("高級中學", "高中")
            .replace("工業高中", "高工")
            .replace("國中部", "")
            .replace("综", "綜")
            .replace("烏石坑", "烏石")
        )

    def norm(t):
        return re.sub(r"\s+", "", unicodedata.normalize("NFKC", t).replace("臺", "台"))

    out = []
    seen = set()
    for k, (n, code) in T["schools"].items():
        if k == "J28":
            continue
        t = town[V[code]] if code else "大雅區"
        hits = [
            (j, nn, x)
            for j, (tt, nn, x) in enumerate(rows)
            if t == tt
            and (
                name(nn).removeprefix(t) == name(n)
                or (n == "梨山國小" and name(nn) == "梨山國中小")
            )
        ]
        pdf = "".join(
            c["text"]
            for c in T["cells"]
            if c["row"] == k or k == "J27" and c["row"] == "J28"
        )
        if len(hits) == 1:
            j, _nn, x = hits[0]
            seen.add(j)
            x = html.unescape(x).strip()
            status = "相符" if norm(pdf) == norm(x) else "文字有異"
        else:
            status = "查詢頁未配對"
            x = ""
        out.append(
            {"row": k, "name": n, "town": t, "status": status, "pdf": pdf, "query": x}
        )
    for j, (t, n, x) in enumerate(rows):
        if j not in seen:
            out.append(
                {
                    "row": None,
                    "name": n,
                    "town": t,
                    "status": "全市表未配對",
                    "query": x,
                }
            )
    return out


def build(args):
    folder = args.data_root / "district-rules/taichung-city-115"

    def save(name, value):
        data = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if data != (folder / name).read_bytes():
                raise ValueError(name + " differs")
        else:
            (folder / name).write_bytes(data)
        return {"file": name, "sha256": digest(data)}

    sources = read(folder / "sources.json")
    for src in sources:
        if digest((RAW / src["filename"]).read_bytes()) != src["sha256"]:
            raise ValueError(src["url"])
    T = read(folder / "transcription.json")
    if args.extract_pdf:
        verify_pdf(T)
    directoryPath = "../../school-directory/moe-115/snapshot.json"
    data = (folder / directoryPath).read_bytes()
    if (
        digest(data)
        != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae"
    ):
        raise ValueError("MOE snapshot changed")
    moe = json.loads(data)
    with gzip.open(ROOT / "data/administration/input.json.gz") as stream:
        admin = json.load(stream)
    towns = {
        r["name"]: r["code"] for r in admin["regions"] if r["countyCode"] == "66000"
    }
    villages = {
        v["code"]: {
            "regionCode": v["regionCode"],
            "villageCode": v["code"],
            "name": v["name"],
        }
        for v in admin["villages"]
        if v["countyCode"] == "66000" and v["name"]
    }
    names = T["schools"]
    entries = {}
    directory = {}
    fragments = []
    aliases = {}
    rowids = []
    for key, (name, code) in names.items():
        row = key[0] + ":" + key[1:]
        if key == "J28":
            continue
        rowids.append(row)
        if not code:
            if key != "P239":
                raise ValueError(key)
            continue
        level = LEVEL[key[0]]
        (sc,) = [
            s
            for s in moe["schools"]
            if s["level"] == level and s["code"] == code and s["countyCode"] == "66000"
        ]
        (region,) = [r for t, r in towns.items() if "臺中市" + t in sc["address"]]
        directory.setdefault((code, level), dict(sc, shortName=name, regionCode=region))
        entry = {
            "rowId": row,
            "sourceRowId": "27、28" if key == "J27" else key[1:],
            "schoolCode": code,
            "level": level,
            "regionCode": region,
            "notes": [],
            "statements": [],
            "omitted": [],
        }
        if key in ("P193", "P198"):
            entry["branchName"] = name.split("國小")[1]
        entries[row] = entry
    for idx, c in enumerate(T["cells"], 1):
        key = c["row"]
        row = "J:27" if key == "J28" else key[0] + ":" + key[1:]
        fid = f"{row}:{idx}"
        fragments.append(
            {
                "id": fid,
                "rowId": row,
                "sourceRowId": key[1:],
                "school": names[key][0],
                "page": c["page"],
                "region": c["town"],
                "sourceText": c["text"],
                "file": "P3.pdf" if key[0] == "P" else "J.pdf",
            }
        )
        if key == "P239":
            continue
        e = entries[row]
        for x in c["statements"]:
            scope = x["scope"]
            vid = scope.get("villageCode")
            if vid:
                scope.update(
                    kind="neighborhoods"
                    if "neighborhoods" in scope or "exclude" in scope
                    else "village",
                    regionCode=vid[:8],
                )
                v = scope["sourceName"]
                if v != villages[vid]["name"]:
                    aliases[vid, v] = {
                        "regionCode": vid[:8],
                        "sourceName": v,
                        "villageCode": vid,
                        "reason": f"公告{v}對應同區 NLSC {villages[vid]['name']}，保留原表字形。",
                    }
            codes = [names[k][1] for k in x["schools"]]
            label = "、".join(
                directory[code, e["level"]]["shortName"] for code in codes
            ) + ("共同學區" if len(codes) > 1 else "")
            if x["sourceText"] not in c["text"]:
                raise ValueError(fid)
            st = dict(
                x,
                id=f"{row}:{len(e['statements']) + 1}",
                fragmentIds=[fid],
                label=label,
                page=c["page"],
                role=x.get("role", "primary"),
                schools=codes,
            )
            if st.get("condition", {}).get("kind") == "unknown":
                cond = st["condition"]
                cond["text"] = x["sourceText"]
                if "necessary" in cond:
                    st["necessaryCondition"] = cond.pop("necessary")
            if key == "J74" and "南投" in st["sourceText"]:
                st["crossCounty"] = {"sourceText": st["sourceText"]}
            e["statements"].append(st)
    comparison = compare_page(T, directory, towns)
    save("comparison.json", comparison)
    for key, tag, text in [
        ("P9", "年級限定", "樹德里（全里：111學年度起2-6年級 ）、"),
        ("P61", "新生限定", "臺中市北屯區文心國小新生入學學區表"),
    ]:
        (item,) = [x for x in comparison if x["row"] == key]
        if text not in item["query"]:
            raise ValueError("query note changed")
        row = "P:" + key[1:]
        fid = row + ":query"
        fragments.append(
            {
                "id": fid,
                "rowId": row,
                "sourceText": text,
                "file": "page",
                "column": "查詢頁",
            }
        )
        entries[row]["notes"].append(
            {
                "fragmentIds": [fid],
                "tags": [tag, "歷史說明"],
                "sourceText": "教育局查詢頁另載「"
                + text
                + "」，115 全市表未列此限制。",
                "file": "page",
                "page": next(x["page"] for x in fragments if x["rowId"] == row),
            }
        )
    signatures = defaultdict(set)
    for e in entries.values():
        for st in e["statements"]:
            if len(st["schools"]) < 2:
                continue
            signature = json.dumps(
                [st["scope"], st["schools"], st.get("condition")], sort_keys=True
            )
            signatures[signature].add(e["schoolCode"])
    for e in entries.values():
        for st in e["statements"]:
            if len(st["schools"]) < 2:
                continue
            signature = json.dumps(
                [st["scope"], st["schools"], st.get("condition")], sort_keys=True
            )
            if signatures[signature] != set(st["schools"]):
                st["unpaired"] = {
                    "page": st["page"],
                    "reason": "全市表未以完全相同的里鄰範圍及條件對列，保留本校欄原文。",
                }
    announcement = dict(
        sources[2],
        id="taichung-city-115",
        countyCode="66000",
        authority="臺中市政府教育局",
        academicYear=115,
        name="115學年度臺中市國民小學及國民中學學區表",
        regions=sorted(towns.values()),
        attachments=[s for s in sources if s != sources[2]],
    )
    rules = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": len(entries) == len(rowids),
        "transcribedRows": list(entries),
        "rowInventory": save("row-ids.json", rowids),
        "fragmentInventory": save("source-fragments.json", fragments),
        "schoolDirectory": {"file": directoryPath, "sha256": digest(data)},
        "directorySources": moe["sources"]["directories"],
        "directory": list(directory.values()),
        "villageSource": read(args.data_root / "regions/66000010/config.json")[
            "sources"
        ]["villages"],
        "villageNames": list(villages.values()),
        "nameMappings": list(aliases.values()),
        "entries": list(entries.values()),
        "announcementGaps": read(folder / "announcement-gaps.json"),
    }
    rules["unresolvedRows"] = [
        {
            "rowId": "P:239",
            "page": 84,
            "school": names["P239"][0],
            "reason": "115 教育部名錄僅有國中部，無國小部校級。大雅區及西屯區共同學區尚不能列入判讀。",
            "regions": [towns["大雅區"], towns["西屯區"]],
        }
    ]
    save("rules.json", rules)
    print(
        len(entries),
        len(fragments),
        sum(len(e["statements"]) for e in entries.values()),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument("--check", action="store_true")
    parser.add_argument(
        "--extract-pdf",
        action="store_true",
        help="compare all source cells with PyMuPDF 2.2",
    )
    build(parser.parse_args())
