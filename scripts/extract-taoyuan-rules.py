"""Verify and compile Taoyuan's 115 tables (python3 -I, PyMuPDF 1.28.2).

transcription.jsonl fields: PDF district, first page, P/J, printed owner,
MOE code, address district, printed village, printed qualifier, decisions.
Each decision starts with inclusive units (* means entire village), then
alternative conditions. Prefix selectors enumerate addresses in this snapshot.
"""

import argparse
import gzip
import hashlib
import itertools
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
LEVEL = {"P": "primary", "J": "junior"}
LICENSE = "https://webopenapi.tycg.gov.tw/cp.aspx?n=3423"


def digest(content):
    return hashlib.sha256(content).hexdigest()


def expand(text):
    if text == "*":
        return [0]
    result = set()
    for part in text.split(","):
        pair = list(map(int, part.split("-")))
        if len(pair) > 2 or not 1 <= pair[0] <= pair[-1] <= 100:
            raise ValueError(text)
        result.update(range(pair[0], pair[-1] + 1))
    return sorted(result)


def read_tables(raw, sources):
    rows, notes = {}, []
    for source in sources:
        path = raw / source["filename"]
        if digest(path.read_bytes()) != source["sha256"]:
            raise ValueError(path)
        source["licenseUrl"] = LICENSE
        town = path.stem
        level = None
        with pymupdf.open(path) as doc:
            source["pages"] = len(doc)
            for page_no, page in enumerate(doc, 1):
                # The district column alone has horizontal rules longer than 180 pt.
                lines = [
                    d["rect"] for d in page.get_drawings() if d["rect"].width > 180 and d["rect"].height < 2
                ]
                ys = []
                for y in sorted(r.y0 for r in lines):
                    if not ys or y - ys[-1] > 3:
                        ys.append(y)

                def text(x, y, right, bottom, page=page):
                    return re.sub(r"\s+", "", page.get_text(clip=(x, y, right, bottom)))

                if ys:
                    title = text(0, 0, 650, ys[1])
                    if "國民" in title:
                        if town + "115學年度國民" not in title:
                            raise ValueError(title)
                        level = "P" if "國民小學" in title else "J"
                    left, right = lines[0].x0, lines[0].x1
                    for y, bottom in itertools.pairwise(ys[1:]):
                        name = text(0, y, left, bottom)
                        if name:
                            key = (town, page_no, level, name)
                            if key in rows:
                                raise ValueError(key)
                            rows[key] = []
                        elif key[0] != town or key[2] != level:
                            raise ValueError("unexpected continuation")
                        rows[key].append((page_no, text(left, y, right, bottom)))
                footer = text(0, ys[-1] if ys else 0, 650, 900)
                for note in re.split("[•⚫◎]", footer):
                    if not re.fullmatch(r"\d?(?:備註：)?", note):
                        notes.append((town, page_no, level, note))
    return rows, notes


def village_key(town, printed):
    return town, printed.removeprefix("◎").removesuffix("里") + "里"


def address_condition(condition, rows):
    if "prefix" in condition:
        matches = {a for a in rows if a.startswith(condition["prefix"])} - set(condition.get("exclude", []))
    elif "exceptListed" in condition:
        matches = rows - set(condition["exceptListed"])
    elif "except" in condition:
        matches = set()
        for address in rows:
            match = re.fullmatch(condition["except"] + r"(\d+)(?:之\d+)?號.*", address)
            if not match or int(match[1]) == condition.get("boundary"):
                matches.add(address)
    else:
        return condition
    if not matches:
        raise ValueError(condition)
    return {"kind": "addresses", "addresses": sorted(matches)}


def build(args):
    folder = args.data_root / "district-rules/taoyuan-city-115"
    sources = json.loads((folder / "sources.json").read_bytes())
    rows, notes = read_tables(args.raw, sources)
    clauses = [json.loads(line) for line in (folder / "transcription.jsonl").read_text().splitlines()]
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    directory = {(x["code"], x["level"]): x for x in snapshot["schools"]}
    with gzip.open(ROOT / "data/administration/input.json.gz") as stream:
        admin = json.load(stream)
    regions = {(r["countyCode"], r["name"]): r["code"] for r in admin["regions"]}
    names, addresses, counts = {}, defaultdict(set), Counter()
    requested = {
        village_key(u, v)
        for _, _, _, _, _, u, v, _, specs in clauses
        if any(len(spec) > 1 for spec in specs)
    }
    codes = sorted(code for (county, _), code in regions.items() if county == "68000")
    for code in codes:
        with gzip.open(args.data_root / "regions" / code / "input.json.gz") as stream:
            raw = json.load(stream)
        town = raw["config"]["region"]["name"]
        for v in raw["villages"]:
            names[town, v["name"]] = {"villageCode": v["code"], "regionCode": code, "name": v["name"]}
        for row in raw["addresses"]:
            key = (town, row["village"])
            unit = (*key, int(row["neighborhood"]))
            counts[unit] += 1
            if key in requested:
                address = "".join(row[k] for k in ("street", "locality", "lane", "alley", "number"))
                addresses[unit].add(unicodedata.normalize("NFKC", address))

    entries, schools, fragments, partners = {}, {}, [], defaultdict(set)
    grouped = defaultdict(list)
    for t, p, l, owner, c, u, v, token, specs in clauses:
        grouped[t, p, l, owner].append((c, u, v, token, specs))
        if v.startswith("◎"):
            for units, *conditions in specs:
                for number in expand(units):
                    for cond in conditions or [None]:
                        partners[l, village_key(u, v), number, json.dumps(cond)].add(c)
    if rows.keys() != grouped.keys():
        raise ValueError(rows.keys() ^ grouped.keys())

    def evidence(entry, t, p, value, column):
        row = entry["rowId"]
        fid = f"{row}:{len(fragments) + 1}"
        source = {"page": p, "filename": t + ".pdf", "sourceText": value}
        fragments.append(dict(id=fid, rowId=row, column=column, **source))
        return dict(fragmentIds=[fid], **source)

    def scope(key, numbers):
        village = names[key]
        obj = {
            "kind": "village",
            "regionCode": village["regionCode"],
            "villageCode": village["villageCode"],
            "sourceName": village["name"],
        }
        if numbers != [0]:
            obj.update(kind="neighborhoods", neighborhoods=numbers)
        return obj

    def add(entry, source, selected, extent, role="primary"):
        obj = dict(
            id=entry["rowId"] + ":" + str(len(entry["statements"]) + 1),
            scope=extent,
            schools=sorted(selected),
            role=role,
            **source,
        )
        entry["statements"].append(obj)
        return obj

    free = []
    by_row = {}
    for key, parts in rows.items():
        t, p, l, owner = key
        level = LEVEL[l]
        c = grouped[key][0][0]
        school = directory[c, level]
        town = next(
            n
            for county, n in regions
            if county == school["countyCode"]
            and school["address"]
            .split("]")[-1]
            .removeprefix("桃園市")
            .removeprefix("新北市")
            .removeprefix("新竹縣")
            .startswith(n)
        )
        region = regions[school["countyCode"], town]
        if owner.removeprefix("新竹縣")[3:5] not in school["name"]:
            raise ValueError(key)
        schools[c, level] = dict(
            school,
            shortName=school["name"][2:]
            .replace("附設國中", "國中部")
            .replace("國(中)小", "國小")
            .replace("國中(小)", "國中"),
            regionCode=region,
        )
        rid = l + ":" + c
        entry = entries.setdefault(
            rid,
            {
                "rowId": rid,
                "sourceRowId": rid,
                "schoolCode": c,
                "level": level,
                "regionCode": region,
                "statements": [],
                "notes": [],
                "omitted": [],
                "sourceRows": [],
            },
        )
        raw_text = "".join(value for _, value in parts)
        entry["sourceRows"].append(
            {
                "filename": t + ".pdf",
                "page": p,
                "lastPage": parts[-1][0],
                "owner": owner,
                "sourceText": raw_text,
            }
        )
        by_row[key] = entry
        pos = 0
        for code, u, v, token, specs in grouped[key]:
            if c != code:
                raise ValueError(owner)
            while pos < len(raw_text) and raw_text[pos] in "、，,。":
                pos += 1
            if raw_text.startswith("蘆竹區：", pos):
                pos += 4
            value = v + token
            if not raw_text.startswith(value, pos):
                raise ValueError((key, value, raw_text[pos:]))
            page = p if pos < len(parts[0][1]) else parts[-1][0]
            pos += len(value)
            src = evidence(entry, t, page, value, "district")
            if page != parts[-1][0] and pos > len(parts[0][1]):
                fragments[-1]["lastPage"] = parts[-1][0]
            k = village_key(u, v)
            for units, *conditions in specs:
                for condition in conditions or [None]:
                    sets = defaultdict(list)
                    for number in expand(units):
                        selected = (
                            partners[l, k, number, json.dumps(condition)] if v.startswith("◎") else {c}
                        )
                        if v.startswith("◎") and len(selected) < 2:
                            raise ValueError((key, v, number))
                        sets[tuple(sorted(selected))].append(number)
                    for selected, numbers in sets.items():
                        statement = add(entry, src, selected, scope(k, numbers))
                        if u != t:
                            statement["scopeInference"] = "本列另以「蘆竹區：」標明跨區範圍。"
                        if len(selected) > 1:
                            free.append((u, l, k[1], statement, entry))
                        if "生效" in token:
                            statement["noteTags"] = ["有效期間"]
                        if condition:
                            cond = condition.copy()
                            pool = set().union(*(addresses[(*k, n)] for n in numbers))
                            if "necessary" in cond:
                                statement["necessaryCondition"] = address_condition(
                                    cond.pop("necessary"), pool
                                )
                            statement["condition"] = address_condition(cond, pool)
                        if units == "*" and "除外" in token:
                            statement["interpretation"] = {
                                "kind": "exception",
                                "reason": "本里僅列排除門牌及其對列，整里回退適用，例外依對列門牌判讀。",
                            }
        if raw_text[pos:].strip("、，,。"):
            raise ValueError((key, raw_text[pos:]))

    for t, p, l, note in notes:
        if "實驗教育" in note:
            (entry,) = [
                e for (a, _, y, o), e in by_row.items() if a == t and y == l and note.startswith(o[3:])
            ]
            src = evidence(entry, t, p, note, "notes")
            st = add(
                entry, src, [entry["schoolCode"]], {"kind": "county", "countyCode": "68000"}, "optional"
            )
            st["noteTags"] = ["實驗教育", "有效期間"]
            continue
        area, owners = note.split("為", 1)
        candidates = []
        for u, y, v, st, e in free:
            if t != u or y != l or v[:-1] not in area:
                continue
            short = [schools[c, LEVEL[l]]["shortName"][:2] for c in st["schools"]]
            if all(name in owners for name in short):
                candidates.append((len(short), st, e))
        if not candidates:
            raise ValueError(note)
        size = max(x[0] for x in candidates)
        if len({tuple(st["schools"]) for count, st, _ in candidates if count == size}) != 1:
            raise ValueError("ambiguous free school note: " + note)
        # One footer can summarize multiple villages and rows. Store it once
        # per participating school and link it only to the matching free set.
        refs = {}
        for count, st, entry in candidates:
            if count != size:
                continue
            if entry["rowId"] not in refs:
                refs[entry["rowId"]] = evidence(entry, t, p, note, "notes")["fragmentIds"][0]
            st["fragmentIds"].append(refs[entry["rowId"]])
    for u, l, v, st, e in free:
        if len(st["fragmentIds"]) == 1:
            raise ValueError((u, l, v, st["id"]))

    for e in entries.values():
        for st in e["statements"]:
            members = [schools[c, e["level"]] for c in st["schools"]]
            st["label"] = "、".join(m["shortName"] for m in members) + (
                "自由學區" if len(members) > 1 else ""
            )
            if any(m["countyCode"] != "68000" for m in members):
                st["crossCounty"] = {
                    "sourceText": "、".join(
                        entries[("P" if e["level"] == "primary" else "J") + ":" + m["code"]]["sourceRows"][
                            0
                        ]["owner"]
                        for m in members
                        if m["countyCode"] != "68000"
                    )
                }
    local = [
        st
        for e in entries.values()
        for st in e["statements"]
        if st["scope"].get("sourceName") == "內海里"
        and st["scope"]["regionCode"] == "68000060"
        and e["level"] == "primary"
    ]
    (broad,) = [st for st in local if st["scope"]["kind"] == "village"]
    (narrow,) = [st for st in local if st["scope"]["kind"] == "neighborhoods"]
    narrow["overrides"] = [
        {"statementId": broad["id"], "reason": "大園國小另列內海里13至15鄰，優先於內海國小整里。"}
    ]

    def output(file, value):
        content = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()
        path = folder / file
        if args.check:
            if path.read_bytes() != content:
                raise ValueError(file + " differs")
        else:
            path.write_bytes(content)
        return {"file": file, "sha256": digest(content)}

    # A whole-village exclusion only loses to the explicitly paired addresses.
    for e in entries.values():
        for st in e["statements"]:
            k = (st["scope"].get("regionCode"), st["scope"].get("sourceName"))
            if k not in {("68000080", "大智里"), ("68000030", "仁和里")} or not st.get("condition"):
                continue
            (base,) = [
                other
                for owner in entries.values()
                if owner["level"] == e["level"]
                for other in owner["statements"]
                if other["scope"].get("villageCode") == st["scope"]["villageCode"]
                and other["scope"]["kind"] == "village"
                and "除外" in other["sourceText"]
            ]
            st["overrides"] = [
                {"statementId": base["id"], "reason": "另一校整里明列除外，指定門牌適用本列。"}
            ]

    gaps = json.loads((folder / "announcement-gaps.json").read_bytes())
    for gap in gaps:
        (k,) = [k for k, v in names.items() if v["villageCode"] == gap["scope"]["villageCode"]]
        if sum(counts[(*k, n)] for n in gap["scope"]["neighborhoods"]) != gap["expectedRecords"]:
            raise ValueError(gap)
    main = sources[0]
    ann = {
        "id": "taoyuan-city-115-20260213",
        "authority": "桃園市政府教育局",
        "countyCode": "68000",
        "academicYear": 115,
        "date": main["date"],
        "originalDate": "2025-12-31",
        "name": "桃園市各區115學年度國民中小學學區一覽表",
        "filename": main["filename"],
        "url": "https://www.tyc.edu.tw/cp.aspx?n=6141",
        "fileUrl": main["url"],
        "license": main["license"],
        "licenseUrl": LICENSE,
        "downloadDate": main["downloadDate"],
        "sha256": main["sha256"],
        "pages": main["pages"],
        "regions": codes,
        "attachments": sources[1:],
    }
    result = {
        "formatVersion": 1,
        "announcement": ann,
        "complete": True,
        "transcribedRows": list(entries),
        "rowInventory": output("row-ids.json", list(entries)),
        "fragmentInventory": output("source-fragments.json", fragments),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": digest(moe.read_bytes()),
        },
        "directorySources": snapshot["sources"]["directories"],
        "directory": list(schools.values()),
        "villageSource": raw["sources"]["villages"],
        "villageNames": list(names.values()),
        "nameMappings": [],
        "entries": list(entries.values()),
        "announcementGaps": gaps,
    }
    output("rules.json", result)
    print(
        len(rows),
        "rows",
        len(entries),
        "schools",
        len(fragments),
        "fragments",
        sum(len(e["statements"]) for e in entries.values()),
        "statements",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/taoyuan-rules"
    )
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
