"""Compile the reviewed Kaohsiung tables. Run with python3 -I and pdftotext."""

import argparse
import gzip
import hashlib
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BRANCH = {
    "p148b": "灣裡分校",
    "p169b": "峰山分校",
    "p215": "新威分校",
    "j34b": "中安分校",
}
LEVEL = {"p": "primary", "j": "junior"}
# Only same-coverage changes. Split neighborhoods are handled by the crosswalk below.
MAPPED = {
    ("鼓山區", "龍水里"): ["北美術館里", "南美術館里"],
    ("左營區", "祥和里"): ["屏山里"],
    ("左營區", "廍北里"): ["廍後里"],
    ("左營區", "廍南里"): ["廍後里"],
    ("左營區", "中南里"): ["中北里"],
    ("楠梓區", "宏南里"): ["宏毅里"],
    ("鳳山區", "縣口里"): ["成功里"],
    ("鹽埕區", "博愛里"): ["北端里"],
    ("鹽埕區", "慈愛里"): ["北端里"],
    ("阿蓮區", "峰山里"): ["峯山里"],
}
# District numbers in the PDF, not MOE codes.
CAP = {
    "p": [21, 239, 52, 50, 64, 66, 110, 111, 108, 97, 155, 144, 112],
    "j": [6, 4, 11, 12, 15, 20, 23, 32, 44, 88, 7, 41, 45, 9, 47],
}
OPEN = {
    "j": [5, 13, 33, 51, 69, 49, 46, 81, 83, 87, 82, 79, 63, 64, 75, 27],
    "p": [
        76,
        9,
        75,
        79,
        25,
        26,
        42,
        30,
        44,
        45,
        18,
        22,
        2,
        3,
        98,
        122,
        55,
        60,
        62,
        166,
        162,
        174,
        190,
        210,
        208,
        211,
        206,
        222,
        220,
        168,
        228,
        54,
        223,
        217,
        205,
        46,
        48,
        183,
    ],
}
EXPERIMENT = [224, 231, 232, 230, 204, 175, 51]
ROADS = {
    "川東里": "九如3路南北側",
    "龍子里": "博愛一路以東",
    "翠屏里": "德惠路東西側",
    "明正里": "中山路東西側",
    "興化里": "漁港北4路以北",
    "山東里": "中山路以北",
    "過埤里": "鳳頂路東西側",
    "誠義里": "國泰路一段南北側及維武路以西",
    "協和里": "青年路一段以西",
    "南成里": "中山高速公路東西側",
    "二甲里": "中山高速公路東西側",
    "台上里": "嘉新東路以北",
    "獅山里": "181縣道(復興路)以東",
    "龍山里": "181縣道(復興路)以東",
}
REORG = "依高市府民區字第11432724800號及旗山戶政說明，115年7月1日里編組調整，學區不變。"
MIX = "新舊里鄰對照有多種學區或部分門牌無唯一舊登記，須核對調整前里鄰"


def digest(b):
    return hashlib.sha256(b).hexdigest()


def verify_cells(folder, cache, sources):
    for src in sources:
        if (
            digest((cache / src["cacheDirectory"] / src["filename"]).read_bytes())
            != src["sha256"]
        ):
            raise ValueError(src["url"])
    if (
        sources[0]["sha256"] != sources[3]["sha256"]
        or sources[1]["sha256"] != sources[4]["sha256"]
    ):
        raise ValueError("household repost differs")
    for filename, sha in [
        (
            "cells.tsv",
            "76a63c6af2074c7e44dd5c4db1e7176af7f0e5451231ec4bea8839024a727cd3",
        ),
        (
            "transcription.tsv",
            "6cd91d45efe27c3beb7576581148a4e5503fd02dfc068edd92d2bd3603040f1b",
        ),
    ]:
        if digest((folder / filename).read_bytes()) != sha:
            raise ValueError("review required: " + filename)
    cells = {}
    notes = {}
    counts = Counter()
    content = defaultdict(str)
    numbers = defaultdict(list)
    for line in (folder / "cells.tsv").read_text().splitlines():
        page, num, name, area, t = line.split("\t")
        k = page[0]
        counts[k] += 1
        idx = k + str(counts[k] + (k == "j"))
        content[page] += "".join(x for x in (num, name, area, t) if x not in ("_", "N"))
        if num.isdigit():
            numbers[k].append(int(num))
        if num == "N" or num.startswith("備註"):
            notes[idx] = (int(page[1:]), t if num == "N" else num)
        else:
            cells[idx] = (page, t)
    for k, total in [("p", 239), ("j", 93)]:
        if numbers[k] != list(range(1, total + 1)):
            raise ValueError(k)
        pdf = cache / "kaohsiung-rules115" / (k + ".pdf")
        pages = (
            subprocess.check_output(["pdftotext", "-raw", str(pdf), "-"])
            .decode()
            .split("\f")[:-1]
        )
        for i, page in enumerate(pages, 1):
            label = k + str(i)
            heading = (
                (
                    "編號學校名稱行政區學區"
                    + ("高雄市115學年度國民小學學區劃分一覽表" if i == 1 else "")
                )
                if k == "p"
                else "高雄市115學年度國民中學學區劃分一覽表115年1月9日高市教中字第11530239800號"
                + ("編號校名行政區里別" if i == 1 else "")
            )
            text = "".join(page.split())
            if Counter(text) != Counter(content[label] + heading + str(i)):
                raise ValueError("PDF page inventory " + label)
    return cells, notes


def numbers(text):
    return [
        [int(a), int(b)] if b else int(a)
        for a, b in re.findall(r"(\d+)(?:-(\d+))?", text)
    ]


def expand(values):
    return {
        n
        for v in values
        for n in ([v] if isinstance(v, int) else range(v[0], v[1] + 1))
    }


def changed_units(crosswalk, area, name, nums):
    # No nearest-point links. Require unanimous exact address + XY evidence for a definite assignment.
    for key, units in crosswalk.items():
        if key[:7] != area:
            continue
        village = key[7:]
        groups = defaultdict(list)
        for u, hits in units.items():
            origins = [
                (x.rstrip("0123456789"), int(re.search(r"\d+$", x)[0]))
                for x in hits
                if x != "?"
            ]
            matched = [
                o for o in origins if o[0] == name and (not nums or o[1] in nums)
            ]
            if not matched:
                continue
            ambiguous = len(matched) != len(origins) or ("?" in hits and bool(nums))
            groups[ambiguous].append(int(u))
        for pending, units in groups.items():
            yield village, sorted(units), pending


def build(args):
    folder = args.data_root / "district-rules/kaohsiung-city-115"

    def output(f, obj):
        b = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (folder / f).read_bytes() != b:
                raise ValueError(f)
        else:
            (folder / f).write_bytes(b)
        return dict(file=f, sha256=digest(b))

    sources = json.loads((folder / "sources.json").read_bytes())
    cells, notes = verify_cells(folder, args.cache_dir, sources)
    walk = json.loads((folder / "crosswalk.json").read_bytes())
    if (
        digest((folder / "crosswalk.json").read_bytes())
        != "72f886838138206136072c6b587da16f41d0aab5a52535892b07394420ae9514"
    ):
        raise ValueError("crosswalk changed")
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    towns = {}
    villages = {}
    aliases = []
    entries = {}
    frags = []
    directory = {}
    for file in sorted((args.data_root / "regions").glob("64000???/input.json.gz")):
        data = json.load(gzip.open(file))
        reg = data["config"]["region"]
        towns[reg["name"]] = reg["code"]
        for v in data["villages"]:
            if v["name"]:
                villages[reg["name"], v["name"]] = dict(
                    regionCode=reg["code"], villageCode=v["code"], name=v["name"]
                )
    if len(towns) != 38:
        raise ValueError("region inventory")
    rows = [
        line.split("\t")
        for line in (folder / "transcription.tsv").read_text().splitlines()
    ]
    for idx, page, key, code, area, items, text in rows:
        if key in entries:
            continue
        level = LEVEL[key[0]]
        s = next(
            s
            for s in snapshot["schools"]
            if s["code"] == code and s["level"] == level and s["countyCode"] == "64000"
        )
        region = next(c for n, c in towns.items() if "高雄市" + n in s["address"])
        short = (
            s["name"]
            .removeprefix("市立")
            .replace("附設國中", "國中部")
            .replace("國(中)小", "國中小國小部")
            .replace("國中(小)", "國中小國中部")
        )
        directory[code, level] = dict(s, regionCode=region, shortName=short)
        entry = dict(
            rowId=key[0].upper() + ":" + key[1:],
            sourceRowId=key[1:].rstrip("b"),
            schoolCode=code,
            level=level,
            regionCode=region,
            statements=[],
            notes=[],
            omitted=[],
        )
        if key in BRANCH:
            entry["branchName"] = BRANCH[key]
        entries[key] = entry

    def evidence(key, page, t, column="district"):
        e = entries[key]
        fid = e["rowId"] + ":" + str(1 + len(frags))
        source = dict(sourceText=t, page=page, filename=key[0] + ".pdf")
        frags.append(dict(id=fid, rowId=e["rowId"], column=column, **source))
        return dict(fragmentIds=[fid], **source)

    def note(key, page, text, tags):
        entries[key]["notes"].append(
            dict(**evidence(key, page, text, "notes"), tags=tags)
        )

    def statement(key, scope, who, source, condition=None, **kw):
        e = entries[key]
        codes = sorted(set(entries[x]["schoolCode"] for x in who))
        label = "、".join(directory[c, e["level"]]["shortName"] for c in codes) + (
            "自由學區" if len(codes) > 1 else ""
        )
        role = "optional" if scope["kind"] == "county" else "primary"
        st = dict(
            id=e["rowId"] + ":" + str(len(e["statements"]) + 1),
            scope=scope,
            schools=codes,
            label=label,
            role=role,
            **source,
            **kw,
        )
        if condition:
            st["condition"] = (
                dict(kind="unknown", text=condition)
                if isinstance(condition, str)
                else condition
            )
        e["statements"].append(st)
        return st

    for idx, page, key, code, area, items, text in rows:
        k = key[0]
        pg = int(page[1:])
        for offset, t in enumerate(text.split("|")):
            cell = k + str(int(idx[1:]) + offset)
            if cells.pop(cell) != (k + str(pg + offset), t):
                raise ValueError(cell)
        if not items:
            note(key, pg, text, ["新生限定"])
            continue
        source = evidence(key, pg, text.split("|")[0])
        if "|" in text:
            source["fragmentIds"] += evidence(key, pg + 1, text.split("|")[1])[
                "fragmentIds"
            ]
            source["sourceText"] = text.replace("|", "")
        for item in items.split():
            if item == "*":
                statement(
                    key, dict(kind="region", regionCode=towns[area]), [key], source
                )
                continue
            token, _, partners = item.partition("+")
            who = [key] + [k + x for x in partners.split(",") if x]
            zone = area
            if "區" in token:
                zone, token = token.split("區")
                zone += "區"
            name, ns = re.fullmatch("(.+里)([!0-9,-]*)", token).groups()
            nums = numbers(ns)
            a = towns[zone]
            town = a[:2] + a[4:7] + "00"
            kw = {}
            if zone != area or idx in ("j136", "j191", "j192", "j193", "j194"):
                kw["scopeInference"] = "依同市里名及自由學區另一校列核對所屬行政區。"
            if (zone, name) in [
                ("左營區", "復興里"),
                ("鳳山區", "海風里"),
                ("鳳山區", "誠正里"),
            ]:
                statement(
                    key,
                    dict(kind="unmapped", regionCode=a, locality=name),
                    who,
                    source,
                    interpretation=dict(
                        kind="unmapped",
                        reason="公告舊里名在本期官方里界及門牌均無同名里，不推定現行範圍。",
                    ),
                )
                continue
            if idx in ["p141", "j244"] and name in ["瑞竹里", "竹滬里"]:
                kw["unpaired"] = dict(
                    page=pg,
                    reason="瑞興國小僅列全里，中正國小明列6至12鄰自由學區。"
                    if idx == "p141"
                    else "湖內國中未列路竹區竹滬里，另見第11頁正義社區備註。",
                )
            if idx in ["p142", "p152"] and name == "善美里":
                kw["interpretation"] = dict(
                    kind="decision",
                    reason="表列各只寫一鄰自由學區，依第23頁第20項115學年度決議，17、28鄰均為自由學區。",
                )
            changed = (
                zone == "左營區"
                and name in ["聖南里", "聖西里", "福山里", "菜公里", "新上里"]
                or zone == "楠梓區"
                and name == "清豐里"
                or zone == "仁武區"
                and name == "八卦里"
            )
            targets = [(n, nums, False) for n in MAPPED.get((zone, name), [name])]
            if zone == "仁武區" and name in ["大灣里", "赤山里", "五和里"]:
                # A few identical doorplates crossed the old village boundary.
                # Include these candidates only as alternatives requiring review.
                for dest, units, _ in changed_units(walk, town, name, set()):
                    targets.append((dest, units, True))
            if changed:
                targets = list(changed_units(walk, town, name, expand(nums)))
                if not targets:
                    raise ValueError((idx, name, nums))
                kw["scopeInference"] = (
                    REORG
                    + "依6月與12月門牌五欄及坐標完全相同者核對新鄰，詳見crosswalk.json。"
                )
            for dest, values, pending in targets:
                official = villages[zone, dest]
                if name != dest:
                    alias = dict(
                        regionCode=a,
                        villageCode=official["villageCode"],
                        sourceName=name,
                        reason=(
                            "同址同坐標跨里，僅列可能學區，須核對原登記。"
                            if name in ["大灣里", "赤山里", "五和里"]
                            else REORG
                        )
                        if name != "峰山里"
                        else "阿蓮區公告峰山里，戶政和里界作峯山里。",
                    )
                    if alias not in aliases:
                        aliases.append(alias)
                scope = dict(
                    kind="village",
                    regionCode=a,
                    villageCode=official["villageCode"],
                    sourceName=name,
                )
                if values:
                    scope.update(kind="neighborhoods")
                    scope["exclude" if ns.startswith("!") else "neighborhoods"] = values
                reason = MIX if pending else None
                if (
                    k == "j"
                    and ns
                    and name in ROADS
                    and (name != "誠義里" or ns == "12")
                    and (name != "翠屏里" or zone == "楠梓區")
                ):
                    reason = ROADS[name] + "，須核對道路方位"
                if k == "p" and name == "港都里":
                    reason = "須核對公園路南北側"
                if zone == "鳳山區" and k == "p" and name in ["光明里", "新興里"]:
                    north = "p90" not in who
                    reason = (
                        "光遠路以北，須核對道路方位"
                        if north
                        else "光遠路以南，須核對道路方位"
                    )
                    if name == "光明里" and north:
                        who = ["p91", "p92"]
                        scope["neighborhoods"] = [[1, 15], [19, 21], [25, 27]]
                    extra = notes["p161"][1].split("3.原大東")[1].split("4.文衡")[0]
                    more = evidence(key, 13, "原大東" + extra, "notes")
                    combined = dict(
                        source,
                        fragmentIds=source["fragmentIds"] + more["fragmentIds"],
                        sourceText=source["sourceText"]
                        + "（第13頁備註）"
                        + more["sourceText"],
                    )
                    statement(key, scope, who, combined, reason, **kw)
                    continue
                if name == "文衡里" and idx in ("p151", "p158"):
                    if idx == "p151":
                        statement(key, scope, who, source)
                    clause = "文衡里（19至25鄰）自96學年度調整為自由學區（文德國小與文華國小）。"
                    if clause not in notes["p161"][1]:
                        raise ValueError("文衡里")
                    more = evidence(key, 13, clause, "notes")
                    combined = dict(
                        source,
                        fragmentIds=source["fragmentIds"] + more["fragmentIds"],
                        sourceText=source["sourceText"] + "（第13頁備註）" + clause,
                    )
                    statement(
                        key,
                        dict(scope, kind="neighborhoods", neighborhoods=[[19, 25]]),
                        ["p105", "p110"],
                        combined,
                    )
                    continue
                if idx == "p178":
                    reason = "內厝路以北、水源路以南，須核對道路方位"
                if name == "頂鹽里" and idx == "p270":
                    for street in ["公園南街", "公園東街"]:
                        statement(
                            key,
                            scope,
                            who,
                            source,
                            dict(
                                kind="range",
                                street=street,
                                field="number",
                                **{"from": 1, "to": 999999},
                            ),
                            **kw,
                        )
                    continue
                if k == "p" and name == "竹寮里" and partners:
                    for lo, hi in [(1, 16), (900, 950)]:
                        statement(
                            key,
                            scope,
                            who,
                            source,
                            dict(
                                kind="range",
                                street="竹寮路",
                                field="number",
                                **{"from": lo, "to": hi},
                            ),
                            interpretation=dict(
                                kind="address",
                                reason="國小表第15頁公館、僑紘號段聯集，之號依本號，另核對端點6之15、16之1。",
                            ),
                        )
                    continue
                if k == "p" and name == "湖內里" and partners:
                    street = "正義一路" if ns == "17-30" else "正義二路"
                    statement(
                        key,
                        scope,
                        who,
                        source,
                        dict(
                            kind="range",
                            street=street,
                            field="number",
                            **{"from": 1, "to": 999999},
                        ),
                        **kw,
                    )
                    continue
                statement(key, scope, who, source, reason, **kw)
    if cells or len(entries) != 335:
        raise ValueError((cells.keys(), len(entries)))
    # Split the municipal notes so current enrollment conditions stay with each affected school.
    owners = {
        72: 50,
        124: 13,
        125: 14,
        126: 31,
        127: 64,
        128: 58,
        129: 58,
        130: 52,
        131: 44,
        132: 52,
        133: 21,
        134: 84,
        135: 18,
        161: 95,
        168: 112,
        180: 120,
        189: 131,
        190: 131,
        195: 138,
        202: 139,
        206: 146,
        217: 148,
        225: 156,
        233: 164,
        248: 173,
        255: 181,
        263: 191,
        278: 200,
        314: 235,
    }
    for num, target in owners.items():
        pg, t = notes.pop("p" + str(num))
        tags = ["歷史說明"]
        if "年級" in t:
            tags += ["年級限定", "新生限定"]
        note("p" + str(target), pg, t, tags)
    p21 = notes.pop("p318")[1]
    p22 = notes.pop("p319")[1]
    p23 = notes.pop("p320")[1]
    hist, limits = p21.split("7.總量管制及空間充裕學校：")
    note("p224", 21, hist, ["歷史說明", "年級限定"])
    limit_end, opening = p22.split("(2)115學年度空間充裕學校：")
    opening, history = opening.split("8.108學年度")
    note("p31", 22, "8.108學年度" + history, ["歷史說明"])
    history, exp = p23.split("17.實驗教育學校：")
    exp, history2 = exp.split("18.本市那瑪夏區")
    history2, current = history2.split("20.115學年度")
    note("p164", 23, history, ["歷史說明"])
    note("p237", 23, "18.本市那瑪夏區" + history2, ["有效期間", "過渡規定"])
    for num in [96, 106, 68, 72, 66, 73, 158, 71]:
        note("p" + str(num), 23, "20.115學年度" + current, ["有效期間"])
    for num in [75, 79]:
        note(
            "p" + str(num),
            23,
            "設籍大林蒲地區" + history.split("設籍大林蒲地區")[1].split("(5)")[0],
            ["新生限定"],
        )
    note(
        "p72",
        7,
        "台灣中油公司所屬單位直系子女、高雄台灣積體電路製造股份有限公司所屬單位員工直系子女。",
        ["新生限定"],
    )
    note("j5", 1, "全市韓僑學生", ["新生限定"])
    note("j68", *notes.pop("j248"), ["過渡規定"])
    pg, t = notes.pop("j256")
    # The archived table identifies the community, not current school eligibility.
    # Retain both neighboring units for review; do not infer membership by street.
    for zone, name, unit in [("橋頭區", "頂鹽里", 1), ("梓官區", "典寶里", 14)]:
        v = villages[zone, name]
        for key in ["j72", "j73"]:
            statement(
                key,
                dict(
                    kind="neighborhoods",
                    regionCode=v["regionCode"],
                    villageCode=v["villageCode"],
                    sourceName=name,
                    neighborhoods=[unit],
                ),
                ["j72", "j73"],
                evidence(key, pg, t, "notes"),
                "須核對是否屬亞熱帶花園社區",
                scopeInference="104國小表第12頁明載社區在頂鹽里1鄰。115國小表第17、19頁及12月門牌顯示公園南、東街跨頂鹽里1鄰及典寶里14鄰，兩鄰列候選，未以街名推定個別社區資格。",
            )
    jlimit, jopen = notes.pop("j296")[1].split("二、空間充裕學校：")
    jopen, dapeng = jopen.split("三、大林蒲")
    note("j33", 14, "三、大林蒲" + dapeng, ["新生限定"])
    if notes:
        raise ValueError(notes.keys())
    for k, nums in CAP.items():
        for n in nums:
            key = k + str(n)
            if k == "p":
                note(key, 21, limits, ["總量管制"])
                note(key, 22, limit_end, ["總量管制"])
            else:
                note(key, 14, jlimit, ["總量管制"])
    for k, nums in OPEN.items():
        for n in nums:
            key = k + str(n)
            if k == "p":
                note(key, 22, "(2)115學年度空間充裕學校：" + opening, ["有效期間"])
            else:
                statement(
                    key,
                    dict(kind="county", countyCode="64000"),
                    [key],
                    evidence(key, 14, "二、空間充裕學校：" + jopen, "notes"),
                )
    for n in EXPERIMENT:
        key = "p" + str(n)
        statement(
            key,
            dict(kind="county", countyCode="64000"),
            [key],
            evidence(key, 23, "17.實驗教育學校：" + exp, "notes"),
            noteTags=["實驗教育"],
        )
    ids = [e["rowId"] for e in entries.values()]
    primary = sources[0]
    announcement = dict(
        id="kaohsiung-city-115-20260109",
        authority="高雄市政府教育局",
        countyCode="64000",
        academicYear=115,
        date="2026-01-08",
        originalDate="2025-12-03",
        name="高雄市115學年度國民小學、國民中學學區劃分一覽表",
        url=sources[2]["url"],
        fileUrl=primary["url"],
        filename="p.pdf",
        license=primary["license"],
        downloadDate=primary["downloadDate"],
        sha256=primary["sha256"],
        pages=23,
        regions=sorted(towns.values()),
        attachments=sources[1:],
    )
    result = dict(
        formatVersion=1,
        announcement=announcement,
        complete=True,
        transcribedRows=ids,
        rowInventory=output("row-ids.json", ids),
        fragmentInventory=output("source-fragments.json", frags),
        schoolDirectory=dict(
            file="../../school-directory/moe-115/snapshot.json",
            sha256=digest(moe.read_bytes()),
        ),
        directorySources=snapshot["sources"]["directories"],
        directory=list(directory.values()),
        villageSource=data["sources"]["villages"],
        villageNames=list(villages.values()),
        nameMappings=aliases,
        entries=list(entries.values()),
        announcementGaps=json.loads((folder / "announcement-gaps.json").read_bytes()),
    )
    output("rules.json", result)
    print(
        len(ids),
        "rows",
        len(frags),
        "fragments",
        sum(len(e["statements"]) for e in entries.values()),
        "statements",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
