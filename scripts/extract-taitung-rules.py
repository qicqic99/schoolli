"""Verify the 115 Taitung PDF row boundaries and compile reviewed scopes."""

import argparse
import gzip
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://www.boe.ttct.edu.tw/home2/"
FILES = {
    "115e-1141029.pdf": (
        "file/115e-1141029.pdf",
        "e59d3db7dc4cda08767120b1823019bbcc096ad2b55f9a1b318a1e9df3d81405",
    ),
    "115j-1141029.pdf": (
        "file/115j-1141029.pdf",
        "bea231debc551836e21dcb30750cafdbc40088dd821f2fd3578d642e53c19de7",
    ),
    "index.html": ("page04.php", "4824e475e5f4f6f9bec867908c20d930ef439316db0d66938ebef8625d331876"),
    "schools.html": ("page06.php", "e242f950270ed5527958ac766f1dc1c1e2b1d47ba2d43944563b4005180d68e9"),
}
BRANCHES = {
    "利吉分校": "富山",
    "新武分校": "初來",
    "利稻分校": "霧鹿",
    "振興分校": "萬安",
    "和平分校": "三民",
    "博愛分校": "忠孝",
    "愛國埔分校": "大鳥",
    "新化分校": "安朔",
}
SHORT = {
    "140601": "東大實小",
    "144322": "蘭嶼國中",
    "144681": "土坂國小",
    "144683": "台坂國小",
    "144698": "錦屛國小",
}
PENDING = {
    "初鹿村": "初鹿、東成兩校均列初鹿村，未標明國小分界或共同學區。",
    "美農村": "賓朗、東成兩校均列美農村，鄰別備註只指國中。",
    "北里村": "大王、新興兩校均列北里村，未註明是否共同學區。",
    "大竹村": "愛國埔分校只列「大竹村一部分」，未載分校鄰別。",
    "東河村": "國小表註「部份就讀新港國中、泰源國中」，未載分界。國中表三校均列東河國小。",
    "富源村": "國小表第3頁列卑南、寶桑、都蘭共同學區，國中表卑南列僅含卑南、寶桑。",
    "華源村": "國中表原華源分校學區與大王共同，國小表華源村列知本，原分校範圍待核對。",
}
EXPERIMENT = "實驗教育學校-依核定之實驗教育計畫辦理"
OPENING = "因成立「基層棒球科學化訓練課程發展中心」，114年1月至118年7月31日試辦為開放學區學校"


# The layout extractor interleaves lines of merged cells. Rejoin the affected
# cells in reading order. Keep the original line inventory for auditing.
HEADINGS = {
    22: "臺東市",
    56: "臺東市",
    83: "臺東市",
    103: "卑",
    105: "南鄉",
    123: "太麻里鄉",
    131: "大武",
    134: "鄉",
    137: "綠島鄉",
    142: "鹿野鄉",
    148: "關山鎮",
    153: "池上鄉",
    166: "東河鄉",
    175: "成功鎮",
    187: "長濱鄉",
    196: "金峰鄉",
    202: "達仁",
    205: "鄉",
    215: "蘭嶼鄉",
    226: "延平鄉",
    240: "海端鄉",
}
REJOINED = {
    5: "文化里1~7鄰新生國中／中山里7~11鄰、14~18鄰東海國中／民族里1鄰、3~4鄰、9~10鄰、15~20鄰新生國中",
    10: "中正里1~7鄰東海國中／中正里8~10鄰、12~17鄰、19~21鄰寶桑國中／中華里1~14鄰寶桑國中／成功里12~19鄰東海國中／建國里1~17鄰(全)寶桑國中",
    30: "中心里1~9鄰、11~21鄰新生國中／民族里2鄰、5~8鄰、11~14鄰、21~22鄰新生國中／民生里17~26鄰寶桑國中／仁和里1~19鄰、21鄰寶桑國中／新生里1~22鄰(全)寶桑國中",
    84: "富岡里1~17鄰／富岡里18、19鄰與富山國小共同學區／卑南國中、寶桑國中共同學區",
    88: "新園里1~8鄰、12~15鄰豐田國中／新園里9~11鄰、16鄰就讀卑南鄉大南國小",
    97: "初鹿村、嘉豐村、明峰村初鹿國中／嘉豐1~2鄰鹿野國中／嘉豐3~17鄰初鹿國中",
    101: "富山村、富源村卑南、寶桑、都蘭共同學區／富岡里18、19鄰(與富岡國小共同學區)卑南、寶桑共同學區",
    107: "利吉村卑南、寶桑共同學區",
    110: "東興村／臺東市新園里9~11鄰、16鄰／豐田國中",
    113: "泰安村／太平村／豐田國中／1~4鄰、6~9鄰與豐田國小共同學區",
    130: "大武村、大鳥村17~18鄰大武國中／大竹村富山部落12~13鄰大武國中／大鳥國小與大武國小共同學區",
    156: "振興村池上、關山共同學區",
    163: "東河村都蘭國中／部份就讀新港國中、泰源國中",
    171: "三民里、忠仁里1~14鄰及32~38鄰、忠智里1~5鄰新港國中",
    181: "長濱村、忠勇村長濱國中／忠勇村與三間國小共同學區",
    189: "三間村、忠勇村長濱國中／忠勇村與長濱國小共同學區",
    192: "樟原村、三間村16~20鄰（南溪部落）長濱國中",
    202: "土坂村大武、賓茂共同學區",
    206: "台坂村大武、賓茂共同學區",
    222: "武陵村、永康村桃源國中／與鹿野國中、瑞源國中共同學區",
    229: "紅葉村桃源國中／" + OPENING,
    234: "海端村1~6鄰（山平1~2鄰，山界3~5鄰，瀧下第6鄰）、關山鎮德高里18~33鄰海端國中",
    239: "崁頂村1~6鄰（崁頂部落、紅石部落）關山國中",
    242: "廣原村1~5鄰（大埔部落、龍泉部落）池上國中",
}


def readable(prefix, label, start, lines):
    letters = {a + i: c for a, name in HEADINGS.items() for i, c in enumerate(name)} if prefix == "P" else {}
    content = []
    for i, line in enumerate(lines, start):
        heading = letters.get(i, "")
        if not line.startswith(heading):
            raise ValueError((i, heading, line))
        content.append(line.removeprefix(heading))
    raw = "".join(content).replace(label, "", 1)
    for part in ["實驗教育學校-依核定", "之實驗教育計畫辦理"]:
        raw = raw.replace(part, "")
    value = REJOINED.get(start, raw) if prefix == "P" else raw
    if sorted(value.replace("／", "")) != sorted(raw):
        raise ValueError((label, raw, value))
    return label + "　" + value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_sources(raw):
    sources = {}
    for name, (url, sha) in FILES.items():
        if digest((raw / name).read_bytes()) != sha:
            raise ValueError(f"Source changed: {name}")
        sources[name] = {
            "filename": name,
            "url": BASE + url,
            "sha256": sha,
            "downloadDate": "2026-12-14",
            "license": "臺東縣政府教育處版權所有，頁面未列另行開放授權",
            "licenseUrl": BASE + "page04.php",
        }
    schools = re.sub("<[^>]*>|\\s+", "", (raw / "schools.html").read_text())
    for branch, owner in BRANCHES.items():
        if not re.search(owner + "國小.{0,100}?" + branch, schools):
            raise ValueError(branch)
    return sources


def read_rows(raw, transcription):
    for prefix, filename, starts, last in [
        ("P", "115e-1141029.pdf", [1, 40, 72, 117, 159, 209], 248),
        ("J", "115j-1141029.pdf", [1], 53),
    ]:
        pages = (
            subprocess.check_output(["pdftotext", "-layout", str(raw / filename), "-"])
            .decode()
            .strip()
            .split("\f")
        )
        lines = [""]
        rows = [line.split() for line in transcription.splitlines() if line.startswith(prefix)]
        if len(starts) != len(pages):
            raise ValueError(filename)
        for page, (start, text) in enumerate(zip(starts, pages), 1):
            if len(lines) != start or "115" not in text.splitlines()[0]:
                raise ValueError((filename, page))
            lines.extend("".join(line.split()) for line in text.splitlines() if line.strip())
            group = [
                (int(key[1:]), title, tokens)
                for key, title, *tokens in rows
                if start <= int(key[1:]) < len(lines)
            ]
            if group[0][0] != start + 4:
                raise ValueError((filename, start))
            for i, (a, title, tokens) in enumerate(group):
                b = group[i + 1][0] if i + 1 < len(group) else len(lines)
                label = (
                    title
                    if title in BRANCHES or title == "東大實小"
                    else title + ("國小" if prefix == "P" else "國中")
                )
                if b <= a or label not in "".join(lines[a:b]):
                    raise ValueError((filename, label, a, b))
                yield prefix, filename, page, title, label, tokens, a, lines[a:b]
        if len(lines) != last + 1:
            raise ValueError(filename)


def build(args):
    folder = args.data_root / "district-rules/taitung-115"
    sources = read_sources(args.raw)
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    regions, villages, schools = {}, {}, {}
    for i in range(1, 17):
        code = f"10014{i:02}0"
        raw = json.loads(gzip.decompress((args.data_root / "regions" / code / "input.json.gz").read_bytes()))
        regions[raw["config"]["region"]["name"]] = code
        for v in raw["villages"]:
            villages[i, v["name"]] = {"villageCode": v["code"], "regionCode": code, "name": v["name"]}
    for s in snapshot["schools"]:
        if s["countyCode"] != "10014" or not (s["name"].startswith("縣立") or s["code"] == "140601"):
            continue
        short = SHORT.get(s["code"], s["name"].removeprefix("縣立"))
        (town,) = [c for name, c in regions.items() if "臺東縣" + name in s["address"]]
        schools[s["level"], short.removesuffix("國小").removesuffix("國中")] = dict(
            s, shortName=short, regionCode=town
        )

    def scope(token):
        area, name, numbers = re.fullmatch(r"(\d*)(.{2}[村里])([0-9,-]*)", token).groups()
        official = "公舘村" if name == "公館村" else name
        (village,) = [v for (i, n), v in villages.items() if n == official and (not area or i == int(area))]
        result = {
            "kind": "village",
            "regionCode": village["regionCode"],
            "villageCode": village["villageCode"],
            "sourceName": name,
        }
        if numbers:
            result.update(
                kind="neighborhoods",
                neighborhoods=[
                    list(map(int, n.split("-"))) if "-" in n else int(n) for n in numbers.split(",")
                ],
            )
        return result

    entries, fragments, primary = [], [], {}
    transcription = (folder / "transcription.txt").read_text()
    for prefix, filename, page, title, label, tokens, start, lines in read_rows(args.raw, transcription):
        level = "primary" if prefix == "P" else "junior"
        owner = BRANCHES.get(title, title)
        school = schools[level, owner]
        row = f"{prefix}:{school['code']}" + (":" + title if title in BRANCHES else "")
        entry = {
            "rowId": row,
            "sourceRowId": label,
            "level": level,
            "schoolCode": school["code"],
            "regionCode": school["regionCode"],
            "statements": [],
            "notes": [],
            "omitted": [],
        }
        if title in BRANCHES:
            entry["branchName"] = title
        entries.append(entry)
        if prefix == "P":
            primary[title] = entry

        def evidence(text, key, column="district", row=row, page=page, filename=filename):
            fid = row + ":" + str(key)
            fragments.append(
                {
                    "id": fid,
                    "rowId": row,
                    "column": column,
                    "page": page,
                    "sourceText": text,
                    "filename": filename,
                }
            )
            return fid

        ids = [evidence(line, start + i) for i, line in enumerate(lines)]
        text = readable(prefix, label, start, lines)
        if "實驗教育學校" in "".join(lines):
            entry["notes"].append(
                {
                    "fragmentIds": [evidence(EXPERIMENT, "experiment", "notes")],
                    "page": page,
                    "sourceText": EXPERIMENT,
                    "filename": filename,
                    "tags": ["實驗教育"],
                }
            )
        for token in tokens:
            base, *partners = token.rstrip("?").split("+")
            selected = [schools[level, key] for key in [owner, *partners]]
            scopes = (
                [s["scope"] for s in primary[base[1:]]["statements"] if s["role"] == "primary"]
                if base.startswith("@")
                else [scope(base)]
            )
            for target in scopes:
                name = target["sourceName"]
                statement = {
                    "id": f"{row}:{len(entry['statements']) + 1}",
                    "scope": target,
                    "schools": sorted(s["code"] for s in selected),
                    "label": "、".join(s["shortName"] for s in selected) + ("共同學區" if partners else ""),
                    "role": "primary",
                    "page": page,
                    "sourceText": text,
                    "fragmentIds": ids,
                    "filename": filename,
                }
                if base.startswith("@"):
                    statement["scopeInference"] = (
                        f"國中表列{base[1:]}學區，對照國小表第{primary[base[1:]]['statements'][0]['page']}頁。"
                    )
                if level == "junior" and name in ("富源村", "華源村", "東河村"):
                    # Include the second table in the result shown to residents.
                    source_school = {"富源村": "富山", "華源村": "三和", "東河村": "東河"}[name]
                    (other,) = [
                        item
                        for item in primary[source_school]["statements"]
                        if item["scope"]["villageCode"] == target["villageCode"]
                    ]
                    statement["sourceText"] += f"（國小表第{other['page']}頁另載「{other['sourceText']}」）"
                    statement["relatedSource"] = {
                        "filename": other["filename"],
                        "page": other["page"],
                        "statementId": other["id"],
                    }
                if token.endswith("?"):
                    statement["condition"] = {
                        "kind": "unknown",
                        "text": PENDING[name],
                        "pendingLabel": PENDING[name],
                    }
                if (
                    partners
                    and name in ("富岡里", "富源村", "利吉村", "富山村", "華源村", "振興村")
                    and level == "junior"
                ):
                    statement["unpaired"] = {
                        "page": page,
                        "reason": "國中表共同學區僅見於本列，對校未另列該村里或分校。",
                    }
                if level == "primary" and (title, base) in [("豐田", "太平村5"), ("樟原", "三間村16-20")]:
                    other = "P:144628:2" if title == "豐田" else "P:144673:1"
                    statement["overrides"] = [
                        {"statementId": other, "reason": "公告明列特定鄰別，優先於同村整村列。"}
                    ]
                entry["statements"].append(statement)
        if title == "紅葉":
            entry["statements"].append(
                {
                    "id": row + ":open",
                    "role": "optional",
                    "scope": {"kind": "county", "countyCode": "10014"},
                    "label": "紅葉國小試辦開放學區",
                    "schools": [school["code"]],
                    "sourceText": OPENING,
                    "filename": filename,
                    "page": page,
                    "noteTags": ["有效期間"],
                    "fragmentIds": [evidence(OPENING, "open", "notes")],
                }
            )
    if {e["schoolCode"] for e in entries} != {s["code"] for s in schools.values()} or len(entries) != len(
        schools
    ) + len(BRANCHES):
        raise ValueError("School inventory mismatch")

    def output(file, value):
        data = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (folder / file).read_bytes() != data:
                raise ValueError(file + " differs")
        else:
            (folder / file).write_bytes(data)
        return {"file": file, "sha256": digest(data)}

    gaps = [
        {
            "id": "taitung-primary-" + str(n),
            "scope": scope(name + str(n)),
            "level": "primary",
            "pages": [1],
            "expectedRecords": 1,
            "reason": f"國小表第1頁{name}僅列1至{end}鄰（全），門牌另有第{n}鄰，無法確認是否屬該範圍。",
        }
        for name, n, end in [("新生里", 33, 22), ("豐里里", 19, 16)]
    ]
    output("announcement-gaps.json", gaps)
    ids = [e["rowId"] for e in entries]
    main = sources.pop("115e-1141029.pdf")
    sources["115j-1141029.pdf"].update(pages=1, level="junior", date="2025-10-29")
    announcement = dict(
        **main,
        id="taitung-115-20251029",
        authority="臺東縣政府教育處",
        countyCode="10014",
        academicYear=115,
        date="2025-10-29",
        dateSource="兩檔檔名1141029，頁面未另列發文日",
        name="臺東縣115學年度國民中小學學區劃分表",
        fileUrl=main["url"],
        pages=6,
        regions=list(regions.values()),
        attachments=list(sources.values()),
    )
    announcement["url"] = BASE + "page04.php"
    mapping = scope("公館村")
    result = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": True,
        "transcribedRows": ids,
        "rowInventory": output("row-ids.json", ids),
        "fragmentInventory": output("source-fragments.json", fragments),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": digest(moe.read_bytes()),
        },
        "directorySources": snapshot["sources"]["directories"],
        "directory": list(schools.values()),
        "villageSource": raw["sources"]["villages"],
        "villageNames": list(villages.values()),
        "nameMappings": [
            {
                "regionCode": mapping["regionCode"],
                "sourceName": "公館村",
                "villageCode": mapping["villageCode"],
                "reason": "綠島鄉公告公館村，NLSC 異體字公舘村。",
            }
        ],
        "entries": entries,
        "announcementGaps": gaps,
    }
    output("rules.json", result)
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
        "--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/taitung-boe"
    )
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
