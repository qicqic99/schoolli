"""臺北 115。以 python3 -I 執行，--check 比對成品，--extract-pdf 另以 PyMuPDF 2.2 重擷取表格。"""

import argparse
import csv
import gzip
import hashlib
import itertools
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = Path.home() / ".cache/taiwan-school-district-map/raw/taipei-rules115"
CATALOG = "https://data.taipei/dataset/detail?id=678c5215-f14a-47e3-92bd-da43f9d7c7a9"
JUNIOR = "https://www.doe.gov.taipei/News_Content.aspx?n=6948C3CBF6631855&sms=69B4E6B26379EE4E&s=1F50E7C87BDFCFFC"
LICENSE = "政府資料開放授權條款-第1版"
PDF_LICENSE = "臺北市政府網站開放資料宣告（附件未另標授權）"
SOURCES = {
    "pPdf": {
        "filename": "f62ab9b9-4f94-4a7c-b38f-ddb00a39569c.pdf",
        "cacheDirectory": "taipei-rules115",
        "url": "https://www-ws.gov.taipei/001/Upload/311/relfile/14031/9406402/f62ab9b9-4f94-4a7c-b38f-ddb00a39569c.pdf",
        "date": "2026-03-16",
        "downloadDate": "2026-12-14",
        "sha256": "eab64e13c25e8900ae1e247f7c79e01c069368f08311b26fffb50c99b640911e",
        "license": PDF_LICENSE,
        "pages": 17,
        "dateBasis": "PDF 建檔日",
    },
    "jPdf": {
        "filename": "j.pdf",
        "cacheDirectory": "taipei-rules115",
        "url": "https://www-ws.gov.taipei/Download.ashx?u=LzAwMS9VcGxvYWQvMzQyL3JlbGZpbGUvMzY5NjcvOTUzMDQ1OC9iYzgzY2FkNi00NDMzLTRmYjItYmNkNi1jMGRlN2EwYjkwMDAucGRm&n=6Ie65YyX5biCMTE15a245bm05bqm5ZyL5rCR5Lit5a245a245Y2A5LiA6Ka96KGoLnBkZg%3d%3d&icon=..pdf",
        "date": "2026-01-23",
        "downloadDate": "2026-12-14",
        "sha256": "df15c2c1c7e4f14108232525a0b8203e806d3120f3a612b83bcdeeef86040374",
        "license": PDF_LICENSE,
        "pages": 21,
        "dateBasis": "教育局資料更新日",
    },
    "pCsv": {
        "filename": "p.csv",
        "cacheDirectory": "taipei-rules115",
        "url": "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=4ebe14e0-5539-4b43-985c-d3a0a5b351c9",
        "date": "2026-09-16",
        "downloadDate": "2026-12-14",
        "sha256": "f9d13818df11c38e3f7499a829f0d72db746e085c30a7699b99896c3910a5b58",
        "license": LICENSE,
        "catalogUrl": CATALOG,
    },
    "jCsv": {
        "filename": "j.csv",
        "cacheDirectory": "taipei-rules115",
        "url": "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=bb9a06d4-69b1-4987-8660-858790f389b3",
        "date": "2026-09-16",
        "downloadDate": "2026-12-14",
        "sha256": "458d61c0ca46082f1b6aa5da0c57dec8ebf3d74ca58aeb94aee40f517e589fe6",
        "license": LICENSE,
        "catalogUrl": CATALOG,
    },
}
AREAS = {
    a + "區": str(63000000 + i * 10)
    for i, a in enumerate(
        [
            "松山",
            "信義",
            "大安",
            "中山",
            "中正",
            "大同",
            "萬華",
            "文山",
            "南港",
            "內湖",
            "士林",
            "北投",
        ],
        1,
    )
}
AREAS.update({"汐止區": "65000110", "淡水區": "65000100"})
ALIASES = {"柳郷里": "柳鄉里", "恒安里": "恆安里", "糖?里": "糖廍里"}
GRADES = {
    "臨江里": [(1, 5, "6年級仍為三興單一學區"), (7, 7, "6年級仍為三興單一學區")],
    "新營里": [(10, 14, "4-6年級仍為東門單一學區")],
    "南福里": [(22, 25, "4-6年級仍為東門單一學區")],
    "隆和里": [(3, 3, "6年級仍為延平單一學區"), (4, 4, "5至6年級仍為延平單一學區")],
    "天和里": [(18, 18, "6年級仍為三玉單一學區")],
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verified(path, expected):
    if sha(path.read_bytes()) != expected:
        raise ValueError(f"{path}: SHA-256 mismatch")
    return path


def extract_table(path, primary):
    import pymupdf

    result = []
    with pymupdf.open(path) as doc:
        for i, page in enumerate(doc, 1):
            if not primary and i == 18:
                # 明德跨頁續文沒有表頭和格線。
                text = re.sub(r"\s+", "", page.get_text()).split("一覽表")[1]
                a, b = text.split("士林區")
                result.extend(
                    [[i, "", "", "", "", "北投區", a], [i, "", "", "", "", "士林區", b]]
                )
                continue
            for table in page.find_tables().tables:
                for row in table.extract()[2:]:
                    cells = [
                        re.sub(r"\s+", "", x or "").replace("\uf06c", "●") for x in row
                    ]
                    if primary:
                        if cells[2] or cells[3]:
                            result.append([i, *cells[:4]])
                    else:
                        # 格線壓住最後一行，從同頁文字補回被切斷的兩句。
                        for end, tail in [
                            ("成淵、建成共同學", "區。"),
                            ("明義：實踐、萬芳、木", "柵共同學區。"),
                        ]:
                            if cells[5].endswith(end):
                                if end + tail not in re.sub(
                                    r"\s+", "", page.get_text()
                                ):
                                    raise ValueError(end)
                                cells[5] += tail
                        result.append([i, *cells[:6]])
    return "".join("\t".join(map(str, row)) + "\n" for row in result).encode()


def short(k):
    k = k.removeprefix("市立").removeprefix("國立").removesuffix("(國中部)")
    return {
        "臺北教大實小": "國北",
        "國北教大附小": "國北",
        "北市大附小": "市大附小",
        "?公國中": "瑠公",
        "北市大附中": "大理",
        "和平實驗國小": "和平",
    }.get(k, re.sub("(實驗國小|國小|實小|國中|實中|高中)$", "", k))


def clauses(body, primary):
    # 只在解析副本補分隔符。逐字來源另存，缺標點處與同校 CSV、對列交叉比對。
    body = (
        body.translate(str.maketrans("（）﹝﹞：～~", "()():--"))
        .replace("『試辦』", "")
        .replace(",,", ",")
    )
    body = re.sub(r"\([^()]*年級[^()]*\)", "", body)
    if primary:
        for part in re.split("[◎●]", body):
            if not part:
                continue
            m = re.match("【(.*?)】:?", part)
            yield (part[m.end() :] if m else part).strip("。"), m[1] if m else ""
        return
    for before, after in [
        ("松隆(1-6鄰)、興雅", "松隆(1-6鄰):興雅"),
        ("德華蘭雅", "德華:蘭雅"),
        ("福安士林", "福安、士林"),
        ("4義信", "4.義信"),
        ("3社新", "3.社新"),
        ("1.2.4-17", "1、2、4-17"),
        ("3建功", "3.建功"),
        ("1、集英。2、", "1.集英。2."),
        (")景興、民族", "):景興、民族"),
        (")民族", "):民族"),
        (")螢橋", "):螢橋"),
    ]:
        body = body.replace(before, after)
    body = re.sub(r"學府:(\([^)]+\))", r"學府\1:", body)
    for part in re.split(r"。|[0-9]+\.", body):
        if not part:
            continue
        x, _, s = part.replace("::", ":").partition(":")
        yield (
            x,
            s.replace("共同學區", "")
            .replace("國中", "")
            .replace("及", "、")
            .replace("建成忠孝", "建成、忠孝"),
        )


def ranges(text):
    for a in re.split("、(?![0-9])", text):
        m = re.fullmatch(r"([^()]+)(?:\(([0-9、,鄰-]+)\))?", a)
        if not m:
            raise ValueError(a)
        village = m[1].removesuffix("里全").removesuffix("里") + "里"
        if not m[2]:
            yield village, 1, 999
            continue
        for r in re.split("[、,]", m[2].replace("鄰25", "、25").replace("鄰", "")):
            n = list(map(int, r.split("-")))
            if not 1 <= n[0] <= n[-1] < 99:
                raise ValueError(a)
            yield village, n[0], n[-1]


def build(args):
    data = args.data_root / "district-rules/taipei-city-115"
    data.mkdir(parents=True, exist_ok=True)

    def write(filename, content):
        path = data / filename
        if args.check:
            if path.read_bytes() != content:
                raise ValueError(f"{path}: differs from sources")
        else:
            path.write_bytes(content)
        return {"file": filename, "sha256": sha(content)}

    def output(filename, obj):
        return write(
            filename, (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        )

    files = {
        key: verified(args.raw / source["filename"], source["sha256"])
        for key, source in SOURCES.items()
    }
    admin = json.loads(
        gzip.decompress((ROOT / "data/administration/input.json.gz").read_bytes())
    )
    by_area = {
        (v["regionCode"], v["name"]): {
            "regionCode": v["regionCode"],
            "villageCode": v["code"],
            "name": v["name"],
        }
        for v in admin["villages"]
        if v["regionCode"] in AREAS.values()
    }
    village_source = json.loads(
        (ROOT / "data/administration/sources.json").read_bytes()
    )["sources"]["villages"]
    moe = verified(
        args.data_root / "school-directory/moe-115/snapshot.json",
        "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae",
    )
    snapshot = json.loads(moe.read_bytes())
    entries, fragments, directory, mappings, diffs = [], [], [], {}, []
    villages = {
        v["villageCode"]: v
        for v in by_area.values()
        if v["regionCode"].startswith("63000")
    }

    def add_level(l, level):
        primary = l == "p"
        pdf = files[l + "Pdf"]
        pages = subprocess.check_output(
            ["pdftotext", "-layout", pdf, "-"], text=True
        ).split("\f")[:-1]
        if len(pages) != SOURCES[l + "Pdf"]["pages"] or "115學年度國民" + (
            "小" if primary else "中"
        ) + "學學區一覽表" not in re.sub(r"\s+", "", pages[0]):
            raise ValueError(pdf)
        table = level + ".tsv"
        if args.extract_pdf:
            write(table, extract_table(pdf, primary))
        verified(
            data / table,
            "4d84d9048a7ff1be6471c61bb6fc56e5ac5fa1c30ae2a4246ce41397eeeb0bae"
            if primary
            else "85d746d477a278f73e17c2689939b81fe6b8e36c9b56ad146a2fdffae2d95176",
        )
        with files[l + "Csv"].open(encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f, strict=True)
            if next(reader) != [
                "序號",
                "學等",
                "學校名稱",
                "學校代碼",
                "縣市",
                "鄉鎮市區",
                "村里",
                "（起始）鄰",
                "（結束）鄰",
                "共同學區學校",
            ]:
                raise ValueError("CSV header")
            rows = list(reader)
        schools = {a[2]: a[3].removesuffix("J") for a in rows}
        names = {short(k): c for k, c in schools.items()}
        names.update(
            {
                "國北附小": "330601",
                "白雲(新北市)": "014657",
                "竹圍(新北市)": "014722",
                "金龍(新北市)": "014798",
                "新北市樟樹": "014468",
            }
        )
        by_code = {s["code"]: s for s in snapshot["schools"] if s["level"] == level}
        owners = {}
        for school, code in schools.items():
            s = by_code[code]
            region = AREAS[s["address"].split("臺北市")[1][:3]]
            directory.append(
                dict(s, shortName=s["name"].removeprefix("市立"), regionCode=region)
            )
            owners[code] = {
                "rowId": l.upper() + ":" + code,
                "sourceRowId": [],
                "schoolCode": code,
                "level": level,
                "regionCode": region,
                "statements": [],
                "notes": [],
                "omitted": [],
            }
        entries.extend(owners.values())

        def fragment(owner, kind, page, source, **extra):
            entry = owners[owner]
            f = dict(
                id=f"{entry['rowId']}:{kind}:{len(fragments) + 1}",
                rowId=entry["rowId"],
                column=kind,
                page=page,
                sourceText=source,
                **extra,
            )
            fragments.append(f)
            return f

        def statement(owner, refs, scope, partners, **extra):
            e = owners[owner]
            label = "、".join(
                by_code[c]["name"].removeprefix("市立") for c in partners
            ) + ("共同學區" if len(partners) > 1 else "")
            stmt = {
                "id": f"{e['rowId']}:{len(e['statements']) + 1}",
                "fragmentIds": [r["id"] for r in refs],
                "sourceText": "\n".join(r["sourceText"] for r in refs),
                "page": refs[0]["page"],
                "scope": scope,
                "schools": partners,
                "label": label,
                "role": "primary",
            }
            stmt.update(extra)
            e["statements"].append(stmt)
            return stmt

        evidence = defaultdict(list)

        def register(owner, area, village, a, b, partners, ref):
            if owner not in partners or not 1 <= a <= b <= 999:
                raise ValueError(ref)
            if not primary and (area, village) in [
                ("信義區", "黎和里"),
                ("信義區", "黎孝里"),
                ("信義區", "芳和里"),
                ("士林區", "永欣里"),
            ]:
                # 信義、蘭雅國中區分欄沿用前項；同列 CSV 與跨區對列及官方里名一致。
                area = "北投區" if village == "永欣里" else "大安區"
            v = by_area[AREAS[area], ALIASES.get(village, village)]
            villages[v["villageCode"]] = v
            if v["name"] != village:
                mappings[village] = {
                    "regionCode": v["regionCode"],
                    "sourceName": village,
                    "villageCode": v["villageCode"],
                    "reason": f"比對同校 CSV、公告及 NLSC 里界，{village} 對應 {v['name']}。",
                }
            evidence[v["villageCode"]].append(
                (a, 999 if b == 99 and a == 1 else b, owner, partners, ref, village)
            )

        records = []
        for i, line in enumerate((data / table).read_text().splitlines(), 1):
            fields = line.split("\t")
            page = int(fields[0])
            if primary:
                _, school, _home, area, body = fields
                if school and school != "國小":
                    owner = names[short(school)]
                    owners[owner]["sourceRowId"].append(f"{page}頁 {school}")
                if area.startswith("※"):
                    ref = fragment(owner, "district", page, area)
                    statement(
                        owner,
                        [ref],
                        {"kind": "county", "countyCode": "63000"},
                        [owner],
                        role="optional",
                        label=area,
                    )
                    continue
                if not area:
                    records[-1][3] += body
                    records[-1][4] = page
                    continue
            else:
                _, num, _home, school, c, area, body = fields
                if num:
                    owner = {"333504": "333304", "33350": "333508"}.get(c, c)
                    owners[owner]["sourceRowId"].append(f"{num} {school} {c}")
            records.append([page, owner, area, body, page])
        if not all(e["sourceRowId"] for e in owners.values()):
            raise ValueError("PDF school inventory")
        for page, owner, area, body, end in records:
            ref = fragment(owner, "district", page, area + " " + body, endPage=end)
            for x, s in clauses(body, primary):
                target = area.removeprefix("新北市")
                if x.startswith("新北市汐止區"):
                    target, x = "汐止區", x.removeprefix("新北市汐止區")
                partners = (
                    tuple(sorted(names[k] for k in s.split("、"))) if s else (owner,)
                )
                for village, a, b in ranges(x):
                    register(owner, target, village, a, b, partners, ref)
        for i, row in enumerate(rows, 1):
            num, grade, k, c, county, area, village, a, b, s = row
            if (
                int(num) != i
                or grade != ("國小" if primary else "國中")
                or c.removesuffix("J") != schools[k]
                or county != ("新北市" if AREAS[area].startswith("65") else "臺北市")
            ):
                raise ValueError(row)
            owner = schools[k]
            partners = tuple(
                sorted(schools[name] for name in [k] + (s.split("，") if s else []))
            )
            ref = fragment(owner, "csv", 1, ",".join(row), csvRow=i)
            register(owner, area, village, int(a), int(b), partners, ref)
        for code, records in sorted(evidence.items()):
            v = villages[code]
            grades = GRADES.get(v["name"], []) if primary else []
            bounds = sorted({z for a, b, *_ in records + grades for z in (a, b + 1)})
            for lo, stop in itertools.pairwise(bounds):
                hi = stop - 1
                applicable = [r for r in records if r[0] <= lo <= r[1]]
                if not applicable:
                    continue

                def claims(kind, applicable=applicable):
                    return sorted(
                        {(r[2], r[3]) for r in applicable if r[4]["column"] == kind}
                    )

                pdf_claims, csv_claims = claims("district"), claims("csv")
                grade = next((g for a, b, g in grades if a <= lo <= b), None)
                if pdf_claims != csv_claims or grade:
                    diffs.append(
                        {
                            "level": level,
                            "regionCode": v["regionCode"],
                            "village": v["name"],
                            "start": lo,
                            "end": hi,
                            "pdf": pdf_claims,
                            "csv": csv_claims,
                            "grade": grade,
                        }
                    )
                for owner, partners in sorted(set(pdf_claims + csv_claims)):
                    matches = [r for r in applicable if r[2:4] == (owner, partners)]
                    refs = [r[4] for r in matches]
                    scope = {
                        "kind": "village",
                        "regionCode": v["regionCode"],
                        "villageCode": code,
                        "sourceName": matches[0][5],
                    }
                    if lo != 1 or hi != 999:
                        scope["kind"] = "neighborhoods"
                        if hi == 999:
                            scope["exclude"] = [[1, lo - 1]]
                        else:
                            scope["neighborhoods"] = [lo if lo == hi else [lo, hi]]
                    stmt = statement(owner, refs, scope, partners)
                    if refs[0]["column"] == "csv":
                        # CSV 無頁碼，沿用對應學校所在 PDF 起始頁，原始序號另列。
                        stmt["page"] = next(
                            f["page"]
                            for f in fragments
                            if f["column"] == "district"
                            and f["rowId"] == owners[owner]["rowId"]
                        )
                        stmt["sourceText"] = (
                            "CSV（頁碼指對應學校公告起頁）" + stmt["sourceText"]
                        )
                    if grade:
                        if not any(grade in r["sourceText"] for r in refs):
                            raise ValueError(grade)
                        stmt["noteTags"] = ["年級限定", "過渡規定"]
                        stmt["condition"] = {
                            "kind": "unknown",
                            "text": "其餘年級（" + grade + "）",
                            "pendingLabel": "待核對年級：" + grade,
                        }
                        # 年級不在門牌欄位內。分列例外與其餘年級，避免把單一學區誤顯示為共同學區。
                        single = names[grade.split("仍為")[1].removesuffix("單一學區")]
                        if single not in partners:
                            raise ValueError(grade)
                        if owner == single:
                            statement(
                                owner,
                                [r for r in refs if r["column"] == "district"],
                                scope,
                                [single],
                                condition={
                                    "kind": "unknown",
                                    "text": grade,
                                    "pendingLabel": "待核對年級：" + grade,
                                },
                                noteTags=["年級限定", "過渡規定"],
                            )
                    if pdf_claims != csv_claims:
                        source = (
                            "公告與 CSV 均列"
                            if len({r["column"] for r in refs}) == 2
                            else (
                                "公告列"
                                if refs[0]["column"] == "district"
                                else "CSV 列"
                            )
                        )
                        stmt["condition"] = {
                            "kind": "unknown",
                            "text": source + "，來源範圍或共同學校不一致",
                            "pendingLabel": "學區資料不一致，請向教育局核對",
                        }
                    if v["regionCode"].startswith("65") or any(
                        by_code[k]["countyCode"] != "63000" for k in partners
                    ):
                        stmt["crossCounty"] = {"sourceText": stmt["sourceText"]}
                        if len(partners) > 1:
                            stmt["unpaired"] = {
                                "page": stmt["page"],
                                "reason": "臺北市公告未收錄新北市學校對列。",
                            }
                    if (
                        not primary
                        and owner in ("323505", "413502")
                        and v["name"] in ("黎和里", "黎孝里", "芳和里", "永欣里")
                    ):
                        stmt["scopeInference"] = (
                            "區分欄沿用前項，依同校 CSV、共同學校對列及 NLSC 里名確認行政區。"
                        )
                    if (
                        primary
                        and v["regionCode"] == "63000030"
                        and (v["name"], lo)
                        in [("臥龍里", 8), ("龍門里", 4), ("龍生里", 14)]
                    ):
                        stmt["noteTags"] = ["過渡規定"]
        for e in owners.values():
            e["sourceRowId"] = "／".join(e["sourceRowId"])

    add_level("p", "primary")
    add_level("j", "junior")
    ids = [e["rowId"] for e in entries]
    used = {f for e in entries for s in e["statements"] for f in s["fragmentIds"]}
    if len(used) != len(fragments) or len(ids) != 212 or len(set(ids)) != 212:
        raise ValueError("來源核銷失敗")
    gap = {
        "id": "futai-primary-115-n19",
        "scope": {
            "kind": "neighborhoods",
            "regionCode": "63000020",
            "villageCode": by_area["63000020", "富台里"]["villageCode"],
            "sourceName": "富台里",
            "neighborhoods": [19],
        },
        "level": "primary",
        "pages": [2, 3],
        "reason": "雙永、博愛國小在國小一覽表及 CSV 的富台里範圍只列 1–18 鄰，未列門牌快照第 19 鄰。",
        "expectedRecords": 124,
    }
    output("announcement-gaps.json", [gap])
    output("differences.json", diffs)
    announcement = dict(
        SOURCES["jPdf"],
        id="taipei-city-115-20260916",
        authority="臺北市政府教育局",
        countyCode="63000",
        academicYear=115,
        date="2026-09-16",
        originalDate="2026-01-23",
        name="臺北市115學年度國民中小學學區一覽表及里鄰學區對照表",
        url=JUNIOR,
        fileUrl=SOURCES["jPdf"]["url"],
        regions=list(AREAS.values())[:12],
        attachments=[SOURCES[k] for k in ["pPdf", "pCsv", "jCsv"]],
    )
    announcement["dateBasis"] = (
        "兩學級 CSV 更新日，國中一覽表更新日見 originalDate，國小 PDF 建檔日見附件"
    )
    rules = {
        "formatVersion": 1,
        "announcement": announcement,
        "complete": True,
        "transcribedRows": ids,
        "rowInventory": output("row-ids.json", ids),
        "fragmentInventory": output("source-fragments.json", fragments),
        "schoolDirectory": {
            "file": "../../school-directory/moe-115/snapshot.json",
            "sha256": sha(moe.read_bytes()),
        },
        "directorySources": snapshot["sources"]["directories"],
        "directory": directory,
        "villageSource": village_source,
        "villageNames": list(villages.values()),
        "nameMappings": list(mappings.values()),
        "entries": entries,
        "announcementGaps": [gap],
    }
    output("rules.json", rules)
    print(
        len(ids),
        "校級",
        len(fragments),
        "片段",
        sum(len(e["statements"]) for e in entries),
        "陳述",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument("--raw", type=Path, default=RAW)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--extract-pdf", action="store_true")
    build(parser.parse_args())
