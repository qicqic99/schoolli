"""逐頁核對基隆市 115 學年度學區表並保留重列範圍。"""
import argparse
from collections import defaultdict
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
PDF_SHA = "1437a334b4acbab10bba5f57187a5c149cbd1f23464207fc9b10934beb784158"
PAGE_SHA = "3cb67b20e1f69a12bd620d812c4643d7679c3667ed63fcf919e600eed9affb36"
PAGE = "https://www.klcg.gov.tw/tw/education/3489-305686.html"
PDF = "https://www.klcg.gov.tw/wSite/public/Attachment/01008/f1755770131586.pdf"
REGIONS = {name: f"100170{i}0" for i, name in enumerate("中正區 七堵區 暖暖區 仁愛區 中山區 安樂區 信義區".split(), 1)}
# pdftotext -layout 每校最後行。跨區列以 tuple 記下各區格尾行，避免垂直置中的區名錯配。
ENDS = [
    [6, 7, (10, 11), 14, (17, 18), 21, 24, 27, 30, (33, 34), 37, 40, 41, 42, 43],
    [4, 7, 10, 11, 12, 15, 18, 19, 20, (22, 24), (26, 27), (28, 31), (33, 34), 37, 38, 39, 40, 43, 46],
    [2, (4, 5), (8, 9), 10, 13, 14, (16, 17), 20, 21, 22, 23, 24, 27, 28, (29, 30, 31), 34, 35, 38, 39, 40],
]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_pdf(raw):
    pdf = raw / "115.pdf"
    page = (raw / "page.html").read_bytes()
    if digest(pdf.read_bytes()) != PDF_SHA or digest(page) != PAGE_SHA:
        raise ValueError("公告或附件 SHA-256 不符")
    if "發布日期：2025/08/21" not in page.decode() or PDF.split(".tw")[1] not in page.decode():
        raise ValueError("公告頁日期或連結不符")
    pages = subprocess.check_output(["pdftotext", "-layout", pdf, "-"]).decode().rstrip().split("\f")
    rows = []
    for p, ends in enumerate(ENDS, 1):
        lines = ["".join(line.split()) for line in pages[p-1].splitlines()]
        start = 3 if p == 1 else 1
        if lines[start-1] != "校別區別學區所屬里別":
            raise ValueError(lines[:start])
        for end in ends:
            cells = []
            names, tags = [], []
            for stop in end if isinstance(end, tuple) else [end]:
                body = ""
                for line in lines[start:stop]:
                    match = re.match(r"^(.{2}(?:國中|高中|國小)|\(.{4}學校\))", line)
                    if match:
                        token = match[0]
                        (tags if token.startswith("(") else names).append(token)
                        line = line[len(token):]
                    body += line
                town, = [t for t in REGIONS if t in body]
                cells.append((town, body.replace(town, "", 1)))
                start = stop
            name, = names
            rows.append((p, name, cells, tags))
        if start != len(lines):
            raise ValueError((p, start, len(lines)))
    notes = re.findall(r"[一二三四五六]、.*?。", "".join(pages[3].split()))
    if len(pages) != 4 or "備註：" + "".join(notes) != "".join(pages[3].split()) or len(notes) != 6:
        raise ValueError("備註有異動")
    return rows, notes


def parse_cell(body):
    # 中興國小義和里原文沒有括號。
    for item in re.split("、(?=[一-龥])", body):
        match = re.fullmatch(r"(.{2})(?:（?(不含)?第([0-9、-]+)鄰）?)?", item)
        if not match:
            raise ValueError(item)
        name, exclude, spec = match.groups()
        numbers = set()
        if spec:
            for part in spec.split("、"):
                ends = list(map(int, part.split("-")))
                numbers.update(range(ends[0], ends[-1]+1))
        yield name + "里", item, bool(exclude or not spec), numbers


def partition(clauses):
    # 僅依公告明列的鄰切分，未列舉的鄰保留為補集，不限於目前有門牌的鄰。
    explicit = set().union(*(c[3] for c in clauses))
    groups = defaultdict(list)
    for n in sorted(explicit):
        owners = tuple(i for i, (_, _, negative, nums) in enumerate(clauses) if (n in nums) != negative)
        if owners:
            groups[owners].append(n)
    for owners, nums in groups.items():
        yield owners, dict(kind="neighborhoods", neighborhoods=nums)
    rest = tuple(i for i, c in enumerate(clauses) if c[2])
    if rest:
        yield rest, dict(kind="neighborhoods", exclude=sorted(explicit)) if explicit else dict(kind="village")


def build(args):
    folder = args.data_root / "district-rules/keelung-115"
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    if digest(moe.read_bytes()) != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae":
        raise ValueError("教育部名錄有異動")
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for s in snapshot["schools"]:
        if s["countyCode"] == "10017" and s["name"].startswith("市立"):
            name = s["name"].removeprefix("市立").removesuffix("附設國中")
            code, = [c for t, c in REGIONS.items() if "基隆市" + t in s["address"]]
            schools[name] = dict(s, shortName=name, regionCode=code)
    villages = {}
    for town, code in REGIONS.items():
        raw = json.loads(gzip.decompress((args.data_root / "regions" / code / "input.json.gz").read_bytes()))
        if raw["config"]["region"]["name"] != town:
            raise ValueError(town)
        for v in raw["villages"]:
            if v["name"]:
                villages[town, v["name"]] = dict(villageCode=v["code"], regionCode=code, name=v["name"])
    rows, notes = read_pdf(args.raw)
    if sorted(x[1] for x in rows) != sorted(schools):
        raise ValueError("列名與市立學校不符")
    entries, fragments = {}, []
    groups = defaultdict(list)
    for page, name, cells, tags in rows:
        school = schools[name]
        level = school["level"]
        row = level[0].upper() + ":" + school["code"]
        entry = dict(rowId=row, sourceRowId=name, schoolCode=school["code"], level=level,
                     regionCode=school["regionCode"], statements=[], notes=[], omitted=[])
        entries[name] = entry

        def fragment(column, p, text):
            fid = f"{row}:{column}"
            fragments.append(dict(id=fid, rowId=row, column=column, page=p, sourceText=text))
            return dict(fragmentIds=[fid], page=p, sourceText=text)

        for town, body in cells:
            for village, item, negative, numbers in parse_cell(body):
                ref = fragment(town + village, page, town + item)
                groups[level, town, village].append((name, ref, negative, numbers))
        for tag in tags:
            entry["notes"].append(dict(**fragment("tag", page, tag), tags=[tag[1:5]]))
        for i, note in enumerate(notes, 1):
            if i in (3, 6):
                if name == rows[0][1]:
                    entry["omitted"].append(dict(**fragment(f"general{i}", 4, note),
                                                 reason="全表通則，雙語學校依原學區" if i == 3 else "全表聯絡資訊"))
            elif name in note:
                ref = fragment(f"note{i}", 4, note)
                if i == 2:
                    entry["statements"].append(dict(**ref, id=row + ":open", scope=dict(kind="county", countyCode="10017"),
                                                    schools=[school["code"]], role="optional", noteTags=["實驗教育"],
                                                    label=name + "全市開放學區"))
                else:
                    entry["notes"].append(dict(**ref, tags=["總量管制"] if i == 1 else ["過渡規定", "年級限定"]))
    for (_, town, village), clauses in groups.items():
        v = villages[town, village]
        for owners, spec in partition(clauses):
            scope = dict(**spec, regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=village)
            names = "、".join(clauses[i][0] for i in owners)
            for i in owners:
                name, ref, _, _ = clauses[i]
                e = entries[name]
                s = dict(**ref, id=f"{e['rowId']}:{len(e['statements'])+1}", scope=scope,
                         schools=[e["schoolCode"]], label=name, role="primary")
                if len(owners) > 1:
                    s["condition"] = dict(kind="unknown", text=name + "列有" + ref["sourceText"],
                                          summary="多校列入同一範圍，未註明共同學區", pendingLabel="待核對：" + names)
                e["statements"].append(s)
    entries = list(entries.values())

    fragment_ids = {f["id"] for f in fragments}
    used = {fid for e in entries for key in ("statements", "notes", "omitted")
            for item in e[key] for fid in item["fragmentIds"]}
    if len(fragments) != 389 or len(fragment_ids) != len(fragments) or used != fragment_ids:
        raise ValueError("公告片段遺漏或重複")
    if len(entries) != 54 or sum(len(e["statements"]) for e in entries) != 373:
        raise ValueError("學校或陳述筆數異動")

    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (folder / file).read_bytes() != content:
                raise ValueError(f"{file} differs")
        else:
            folder.mkdir(parents=True, exist_ok=True)
            (folder / file).write_bytes(content)
        return dict(file=file, sha256=digest(content))

    ids = [e["rowId"] for e in entries]
    publication = dict(date="2025-08-21", downloadDate="2026-12-15", license="政府資料開放授權條款-第1版", url=PAGE)
    announcement = dict(id="keelung-115-20250821", authority="基隆市政府教育處", countyCode="10017", academicYear=115,
                        name="基隆市115學年度國民中小學學區劃分表（114年8月18日修正）",
                        filename="115.pdf", fileUrl=PDF, sha256=PDF_SHA, pages=4, regions=list(REGIONS.values()),
                        attachments=[dict(filename="page.html", sha256=PAGE_SHA, **publication)], **publication)
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=digest(moe.read_bytes())),
                  directorySources=snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=raw["sources"]["villages"], villageNames=list(villages.values()),
                  nameMappings=[], entries=entries, announcementGaps=[])
    output("rules.json", result)
    print(len(entries), "schools", len(fragments), "fragments", sum(len(e["statements"]) for e in entries), "statements")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=os.getenv("KEELUNG_DATA_ROOT", ROOT / "data"))
    parser.add_argument("--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/keelung-115")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
