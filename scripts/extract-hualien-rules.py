"""Reconcile the seven pages of 府教學字第1140213462B號 with the MOE directory."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
PDF_SHA = "4abd550b3af112606d4727cc72fb2b21646e7b07337b8a5e825a32a77a891050"
PAGE_SHA = "43916f004010f796c2dd3f1f24f7779ecd8951d5c99cd68976cfc26e5500f45e"
PAGE = "https://csa.hl.gov.tw/hlnews/News_Content.aspx?n=23197&s=196779"
PDF = "https://ws.hl.gov.tw/Download.ashx?u=LzAwMS9VcGxvYWQvNTExL3JlbGZpbGUvMjE1NDgvMTk2Nzc5LzE0ZjEzM2IwLTUyOWEtNDBhMS1iMTc3LWNhYWIzZTI0OWEyYi5wZGY%3D&n=5pWZ5a24MTE0MDIxMzQ2MkIucGRm&icon=..pdf"
LICENSE = "花蓮縣政府公報第114年16期府函，附件未另載授權"
REGIONS = {name: f"10015{i:02}0" for i, name in enumerate(
    "花蓮市 鳳林鎮 玉里鎮 新城鄉 吉安鄉 壽豐鄉 光復鄉 豐濱鄉 瑞穗鄉 富里鄉 秀林鄉 萬榮鄉 卓溪鄉".split(), 1)}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_rows(raw, schools):
    pdf = raw / "115.pdf"
    page = (raw / "page.html").read_bytes()
    if digest(pdf.read_bytes()) != PDF_SHA or digest(page) != PAGE_SHA:
        raise ValueError("Source SHA-256 mismatch")
    if "上版日期：114-10-29" not in page.decode() or PDF.split("%")[0] not in page.decode():
        raise ValueError("Publication mismatch")
    text = subprocess.check_output(["pdftotext", "-layout", pdf, "-"]).decode()
    pages = text.split("花蓮縣立國民中學學區劃分表")[1].rstrip().split("\f")
    if len(pages) != 7:
        raise ValueError("Expected seven pages")
    # School names are vertically centered. Read the two columns independently,
    # joining wrapped lines and 吉安國中's continuation on page 2.
    names, groups = [], []
    part = ""
    town = None
    for n, content in enumerate(pages, 1):
        for line in content.splitlines():
            line = "".join(line.split())
            if not line or line.isdigit() or line == "學校名稱所屬學區":
                continue
            if line.startswith("花蓮縣") and line.endswith("國民小學學區劃分表"):
                town = line[3:6]
                continue
            if line[:4] in schools or line[:5] in schools:
                school = line[:4] if line[:4] in schools else line[:5]
                names.append(school)
                line = line[len(school):]
            if not line:
                continue
            if not part:
                start = n
            part += line
            if part.endswith("。"):
                if not re.match("（[２-６]）", part):
                    groups.append([])
                groups[-1].append((start, town, part))
                part = ""
    if part or len(groups) != len(names) or sorted(names) != sorted(schools):
        raise ValueError((len(groups), len(names), set(schools) - set(names), part))
    return list(zip(names, groups))


def numbers(spec):
    return [list(map(int, s.split("-"))) if "-" in s else int(s) for s in spec.split(",")]


def addresses(prefix, spec):
    # A dash in the gazette can denote either a range or a subnumber.
    # Subnumbers are explicitly transcribed with 之 below.
    result = []
    for s in spec.split(","):
        if "-" in s:
            a, b = map(int, s.split("-"))
            result.extend(f"{prefix}{i}號" for i in range(a, b+1))
        else:
            result.append(prefix + s + "號")
    return result


def nanpu(first, last):
    return [f"南埔新村{i}號{floor}" for i in range(first, last+1)
            for floor in ("", "二樓", "三樓", "四樓", "五樓")]


# Page 4. Each list is the positive side of a pair of complementary clauses.
# Page 6 repeats the 干城村 list for 銅門國小.
LISTS = {
    "福14": addresses("舊村六街", "121,123,125,127,135,137,139,141,143,145,147,149,151"),
    "福15": addresses("吉昌三街", "223,225,229,231,233,235,237,239")
           + addresses("吉昌三街227巷", "1-3,5,6,8") + addresses("吉昌三街241巷", "1-3,5,6")
           + addresses("福興路166巷", "1,3,5,7,9,11,13,15,17,19,21,23,25,27") + ["福興路168號"]
           + addresses("舊村四街12巷", "2,6,10,12,16,18,20,22,26,28,30") + addresses("舊村四街12巷8弄", "1-3,5,6"),
    "福20": addresses("舊村六街", "122,126,128,128之1,132,136,138,140,142,146,148,150,152")
           + addresses("舊村六街120巷", "1,3,5,7,11,13,15,17") + addresses("舊村六街120巷9弄", "1,3,5,6,6之1,8")
           + addresses("舊村六街156巷", "6,8,10,12,16,20,22,26,28") + addresses("舊村六街156巷18弄", "1,3,5,6,8,10"),
    "吉9": ["中央路二段200巷9號"] + addresses("中央路二段", "236,238,238之1")
          + addresses("中央路三段99巷", "10,16,18") + addresses("中山路三段", "101之1,101之2")
          + addresses("吉興一街321巷", "51,52之1,72,76") + ["吉興一街323號"] + addresses("吉興一街345巷", "27,41,47,51"),
    "勝4": addresses("勝安一街", "1-3,1之3,5-7,9-12") + addresses("慈惠三街", "17,19,21,23,27,29,31,33,35,37"),
    "勝25": ["自強路49之1號"],
    "勝36": addresses("中原路一段", "295,297,339,341,345,347") + ["北安街135號"],
    "仁1": addresses("中正路二段", "6,58,60,64,66,68,68之1,78之1,80,82,86,88,90,126,136,146"),
    "仁31": addresses("中正路二段", "291,291之1,299") + nanpu(1, 10),
    "仁33": nanpu(11, 18),
    "干3": addresses("博愛街11巷", "1-3,5-13,15-21,23,25-33,35-38,40") + addresses("博愛街13巷", "30,32")
          + ["博愛街15號"] + addresses("博愛街17巷", "2,6,8,10,12") + addresses("博愛街19巷", "1-3,6")
          + addresses("博愛街22巷", "1-3,5,6,8,10,12,16"),
    "水源": ["水源街24號", "水源街25號"],
}
# Positive lists take precedence over the other school's unlisted remainder.
SPECIAL = {
    "吉安國小": "吉安村13-27,29-31 慶豐村3-59 福興村1-14,20-24 福興村15@福15",
    "稻香國小": "稻香村 永興村1-6,9-14,20 福興村14@福14 福興村15-19 福興村20@福20 吉安村8-12",
    "北昌國小": "北昌村 吉昌村 勝安村4-18,27-36 勝安村25@勝25",
    "化仁國小": "東昌村 仁安村 仁和村1-23,37-38 仁和村31@仁31 仁和村33@仁33",
    "宜昌國小": ("仁里村 宜昌村 南昌村 勝安村1-3,19-26,37 勝安村4@勝4 勝安村36@勝36 "
               "仁和村1@仁1 仁和村31-36 慶豐村1-2 吉安村1-7,28 吉安村9@吉9 永安村29"),
    "南華國小": "南華村 干城村1-9,11-12",
}


def parse_scopes(owner, town, text):
    body = re.sub("^（[１-６]）", "", text.rstrip("。"))
    if body[:3] in REGIONS:
        town, body = body[:3], body[3:]
    area, _, sharing = body.partition("與")
    partners = []
    if sharing:
        if not sharing.endswith("同為自由學區"):
            raise ValueError(text)
        partners = sharing.removesuffix("同為自由學區").split("、")
    if owner in SPECIAL and "號" in area and not partners:
        specs = SPECIAL[owner].split()
    elif "博愛街" in area:
        specs = ["干城村3@干3", "干城村10"]
    else:
        area = area.replace("民勤里1鄰水源街24、25號", "民勤里1鄰@水源")
        specs = []
        for item in area.replace("鄰", "").replace("及", "、").split("、"):
            if item[0].isdigit():
                specs[-1] += "," + item
            else:
                specs.append(item)
    for spec in specs:
        unit, _, condition = spec.partition("@")
        yield town, unit[:3], unit[3:], condition, [owner, *partners]


def build(args):
    folder = args.data_root / "district-rules/hualien-115"
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    if digest(moe.read_bytes()) != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae":
        raise ValueError("MOE snapshot changed")
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for s in snapshot["schools"]:
        if s["countyCode"] != "10015" or not s["name"].startswith(("縣立", "國立")):
            continue
        name = s["name"].removeprefix("縣立").replace("國立東華大學附設實小", "東華附小")
        region = next(code for town, code in REGIONS.items() if "花蓮縣" + town in s["address"])
        schools[name] = dict(s, shortName=name, regionCode=region)
    villages = {}
    for town, code in REGIONS.items():
        raw = json.loads(gzip.decompress((args.data_root / "regions" / code / "input.json.gz").read_bytes()))
        for v in raw["villages"]:
            if v["name"]:
                villages[town, v["name"]] = dict(villageCode=v["code"], regionCode=code, name=v["name"])
    rows = read_rows(args.raw, schools)
    shared = {}
    for name, parts in rows:
        for _, _, text in parts:
            if text.endswith("全部為自由學區。"):
                shared.setdefault((schools[name]["level"], text.removesuffix("全部為自由學區。")[-3:]), []).append(name)
    entries, fragments = [], []
    for owner, parts in rows:
        school = schools[owner]
        level = school["level"]
        row = level[0].upper() + ":" + school["code"]
        statements = []
        entry = dict(rowId=row, sourceRowId=owner, schoolCode=school["code"], level=level,
                     regionCode=school["regionCode"], statements=statements, notes=[], omitted=[])
        entries.append(entry)
        for i, (page, heading, text) in enumerate(parts, 1):
            fid = f"{row}:district:{i}"
            fragments.append(dict(id=fid, rowId=row, column="district", page=page, sourceText=text))

            def add(scope, targets, condition=None, optional=False):
                targets = sorted(targets)
                label = "、".join(targets) + ("開放學區（申請入學）" if optional else "自由學區" if len(targets) > 1 else "")
                statement = dict(id=f"{row}:{len(statements)+1}", fragmentIds=[fid], scope=scope,
                                 schools=sorted(schools[x]["code"] for x in targets), label=label,
                                 role="optional" if optional else "primary", page=page, sourceText=text)
                if condition:
                    statement["condition"] = condition
                statements.append(statement)

            if text.endswith("全部為自由學區。"):
                town = text.removesuffix("全部為自由學區。")[-3:]
                add(dict(kind="region", regionCode=REGIONS[town]), shared[level, town])
                continue
            if text.endswith("開放學區（申請入學）。"):
                add(dict(kind="county", countyCode="10015"), [owner], optional=True)
                continue
            for town, name, spec, key, targets in parse_scopes(owner, heading, text):
                v = villages[town, name]
                scope = dict(kind="village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=name)
                if spec:
                    scope.update(kind="neighborhoods", neighborhoods=numbers(spec))
                add(scope, targets, dict(kind="addresses", addresses=LISTS[key]) if key else None)
                if key == "勝4":
                    for street, lane in [("勝安一街", 8), ("慈惠三街", 25), ("慈惠三街", 39)]:
                        add(scope, targets, {"kind": "range", "field": "lane", "street": street, "from": lane, "to": lane})

    if len(fragments) != 216 or sum(len(e["statements"]) for e in entries) != 467:
        raise ValueError("Unexpected fragment or statement count")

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
    publication = dict(date="2025-10-29", downloadDate="2026-12-14", license=LICENSE, url=PAGE)
    announcement = dict(id="hualien-115-20251029", authority="花蓮縣政府", countyCode="10015", academicYear=115,
                        name="花蓮縣公立國民中小學學區劃分表（府教學字第1140213462B號）",
                        filename="115.pdf", fileUrl=PDF, sha256=PDF_SHA, pages=7, regions=list(REGIONS.values()),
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
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument("--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/hualien-rules115")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
