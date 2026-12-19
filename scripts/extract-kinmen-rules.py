"""核對金門縣府教學字第1120007505號函修正表，逐欄保留原文。"""
import argparse
from bisect import bisect_right
from collections import defaultdict
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
PDF = "https://www.km.edu.tw/ischool/news/attached/2851/1120206%E9%87%91%E9%96%80%E7%B8%A3%E5%90%84%E5%9C%8B%E6%B0%91%E4%B8%AD%E5%B0%8F%E5%AD%B8%E5%AD%B8%E5%8D%80%E5%8A%83%E5%88%86%E4%B8%80%E8%A6%BD%E8%A1%A8(%E5%85%AC%E5%91%8A).pdf"
PDF_SHA = "48261da7b929aac33a79c010172b9b2f9803e2b862555c654a0c210da59b921c"
REGIONS = {name: f"09020{i:02}0" for i, name in enumerate("金城鎮 金沙鎮 金湖鎮 金寧鄉 烈嶼鄉 烏坵鄉".split(), 1)}
BRANCH = "垵湖分校"
PARENT = "賢庵國小"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_rows(path):
    if digest(path.read_bytes()) != PDF_SHA:
        raise ValueError("金門公告 PDF 已變更")
    xml = subprocess.check_output(["pdftotext", "-bbox", str(path), "-"])
    # 表格的列界線與欄界線（pt）。末兩校共用的備考只在西口列擷取一次。
    breaks = [173, 208, 254, 284, 300, 366, 379, 406, 420, 487, 526, 540, 554,
              569, 584, 613, 629, 667, 682, 697, 711, 726, 741, 770]
    rows = [[[] for _ in range(4)] for _ in range(len(breaks) + 1)]
    for word in ET.fromstring(xml).findall(".//{*}word"):
        x, y = float(word.get("xMin")), float(word.get("yMin"))
        if y < 110:
            continue
        column = bisect_right([120, 170, 420], x)
        i = bisect_right(breaks, y)
        if column == 3 and i == len(breaks):
            i -= 1
        rows[i][column].append((round(y), x, word.text))
    return [["".join(w for _, _, w in sorted(cell)) for cell in row] for row in rows]


def build(args):
    folder = args.data_root / "district-rules/kinmen-current"
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    if digest(moe.read_bytes()) != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae":
        raise ValueError("MOE snapshot changed")
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for school in snapshot["schools"]:
        if school["countyCode"] != "09020":
            continue
        name = {"714503": "金寧中小學（國中部）", "714602": "金寧中小學（國小部）"}.get(
            school["code"], school["name"].removeprefix("縣立"))
        code = next(code for town, code in REGIONS.items() if "金門縣" + town in school["address"])
        schools[name] = dict(school, shortName=name, regionCode=code)
    villages, records = {}, defaultdict(list)
    for code in REGIONS.values():
        raw = json.loads(gzip.decompress((args.data_root / "regions" / code / "input.json.gz").read_bytes()))
        for v in raw["villages"]:
            if v["name"]:
                villages[v["name"]] = dict(villageCode=v["code"], regionCode=code, name=v["name"])
        for a in raw["addresses"]:
            records[a["village"]].append(a)

    rows = read_rows(args.raw / "table.pdf")
    entries, fragments, cells = {}, [], {}
    for i, (owner, town, district, remark) in enumerate(rows, 1):
        school = schools[PARENT if owner == BRANCH else owner]
        level = school["level"]
        row = f"{level[0].upper()}:{i:02}"
        entry = dict(rowId=row, sourceRowId=owner, schoolCode=school["code"], level=level,
                     regionCode=REGIONS[town], statements=[], notes=[], omitted=[])
        if owner == BRANCH:
            entry["branchName"] = owner
        entries[owner] = entry
        for column, text in [("district", district), ("remark", remark)]:
            if text:
                fragment = dict(id=f"{row}:{column}", rowId=row, column=column, page=1, sourceText=text)
                fragments.append(fragment)
                cells[owner, column] = fragment
    if set(entries) != set(schools) | {BRANCH}:
        raise ValueError("公告與教育部名錄不符")

    def scope(name):
        village = villages[name]
        return dict(kind="village", regionCode=village["regionCode"],
                    villageCode=village["villageCode"], sourceName=name)

    def add(owner, name, targets=None, condition=None, column="district", **extra):
        entry = entries[owner]
        f = cells[owner, column]
        targets = targets or [owner]
        label = "、".join(targets) + ("共同學區" if len(targets) > 1 else "")
        statement = dict(id=f"{entry['rowId']}:{len(entry['statements'])+1}", fragmentIds=[f["id"]],
                         scope=scope(name), schools=sorted(set(entries[t]["schoolCode"] for t in targets)),
                         label=label, role="primary", page=1, sourceText=f["sourceText"], **extra)
        if condition:
            statement["condition"] = condition
        entry["statements"].append(statement)
        return statement

    def exact(village, locality):
        # 只列舉地區欄原字相同的完整門牌，既不補字，也不用鄰界外推。
        texts = sorted({"".join(a[k] for k in ("street", "locality", "lane", "alley", "number"))
                        for a in records[village] if a["locality"] == locality})
        if not texts:
            raise ValueError((village, locality))
        return dict(kind="addresses", addresses=texts)

    def street(road):
        return {"kind": "range", "street": road, "from": 0, "to": 9007199254740991}

    def shared(owner, name, other, condition, column="remark"):
        return add(owner, name, [owner, *other], condition, column,
                   unpaired=dict(page=1, reason="此共同學區見本列備考，他校未逐項對列。"))

    jn, pn = "金寧中小學（國中部）", "金寧中小學（國小部）"
    jc, jh, js = "金城國中", "金湖國中", "金沙國中"
    zz, jd, hp, gn = "中正國小", "金鼎國小", "湖埔國小", "古寧國小"
    # 村里範圍含「不含」陳述的其餘門牌，同層完整門牌或道路條件優先。
    defaults = {
        jc: "東門里 西門里 南門里 北門里 古城里 賢庵里 珠沙里",
        jh: "新市里 山外里 新湖里 瓊林里 正義里 料羅里 蓮庵里 溪湖里 大洋里",
        jn: "安美村 盤山村 后盤村 古寧村 湖埔村",
        js: "汶沙里 浦山里 何斗里 三山里 光前里 官嶼里 西園里",
        "烈嶼國中": "林湖村 上林村 西口村 上岐村 黃埔村",
        zz: "東門里 西門里 南門里 北門里", "金湖國小": "新市里 山外里 新湖里",
        pn: "安美村", "金沙國小": "汶沙里", PARENT: "賢庵里 珠沙里", "古城國小": "古城里",
        "開瑄國小": "瓊林里", "正義國小": "正義里", "柏村國小": "料羅里 蓮庵里",
        "多年國小": "溪湖里 大洋里", jd: "盤山村 后盤村", gn: "古寧村", hp: "湖埔村",
        "何浦國小": "浦山里 何斗里", "安瀾國小": "三山里 光前里", "述美國小": "官嶼里 西園里",
        "卓環國小": "林湖村", "西口國小": "西口村 黃埔村", "上岐國小": "上岐村",
    }
    for owner, names in defaults.items():
        for name in names.split():
            add(owner, name)
    for owner in ("西口國小", "上岐國小"):
        add(owner, "上林村", ["西口國小", "上岐國小"], column="remark" if owner == "西口國小" else "district")
    for owner, village, names in [
        (jc, "湖埔村", "埔邊 埔後"), (zz, "湖埔村", "埔邊 埔後"),
        (jc, "金水里", "後豐港 前水頭 謝厝"), (jc, "榜林村", "上后垵 下后垵 后湖 昔果山"),
        ("金沙國小", "光前里", "后水頭"), (PARENT, "榜林村", "上后垵 下后垵"),
        ("古城國小", "金水里", "前水頭 謝厝"), ("開瑄國小", "后盤村", "后沙"),
        (BRANCH, "榜林村", "后湖 昔果山"), ("卓環國小", "黃埔村", "后頭"),
        ("卓環國小", "上林村", "南塘 后井"),
    ]:
        for name in names.split():
            add(owner, village, condition=exact(village, name))
    # 榜林與東州雖然兩列並列，備考只明定伯玉路一段為共同學區。
    for name in ("榜林", "東州"):
        for owner in (jc, jn, zz, jd):
            add(owner, "榜林村", condition=dict(kind="unknown", text=f"榜林村-{name}兩校重列，未明載共同學區"),
                necessaryCondition=exact("榜林村", name))
    for owner in (jh, js):
        add(owner, "后盤村", [jh, js], exact("后盤村", "后沙"))
    for name in ("瓊林", "珩厝"):
        shared(jh, "瓊林里", [js], exact("瓊林里", name))
    for name in ("頂埔下", "下埔下"):
        shared(jn, "湖埔村", [jc], exact("湖埔村", name))
        shared(hp, "湖埔村", [zz], exact("湖埔村", name))
    shared(pn, "安美村", [gn], exact("安美村", "西浦頭"))
    add(PARENT, "珠沙里", [PARENT, BRANCH], exact("珠沙里", "泗湖"), "remark")
    for owner in (PARENT, "古城國小"):
        for village, condition in [("金水里", exact("金水里", "後豐港")),
                                   ("賢庵里", street("官路邊")), ("賢庵里", exact("賢庵里", "古區"))]:
            add(owner, village, [PARENT, "古城國小"], condition, "remark")
    for road in ("慈湖路一段", "環島西路二段", "伯玉路一段"):
        for village, addresses in records.items():
            if not any(a["street"] == road for a in addresses):
                continue
            shared(jn, village, [jc], street(road))
            if road == "慈湖路一段":
                shared(hp, village, [zz], street(road))
            elif road == "環島西路二段":
                shared(zz, village, [hp, gn], street(road))
            else:
                for owner in (zz, jd):
                    add(owner, village, [zz, jd], street(road), "remark")

    # 沒有自然村欄的街路只用於縮小待查範圍，不推定屬於哪一個聚落。
    for village, owners in [("榜林村", (jc, jn, zz, jd, PARENT, BRANCH)),
                            ("金水里", (jc, PARENT, "古城國小"))]:
        roads = sorted({a["street"] for a in records[village] if not a["locality"]} - {"伯玉路一段"})
        for road in roads:
            for owner in owners:
                add(owner, village, condition=dict(kind="unknown", text=f"{village}{road}未載自然村，請核對公告聚落"),
                    necessaryCondition=street(road))
    missing = add("金沙國小", "光前里")
    missing["scope"] = dict(kind="unmapped", regionCode=REGIONS["金沙鎮"], locality="建東農莊")
    gaps = [dict(id=f"{level}-{villages[name]['villageCode']}", scope=scope(name), level=level,
                 pages=[1], reason=f"公告唯一一頁國中與國小均未列烏坵鄉{name}。", expectedRecords=count)
            for name, count in [("大坵村", 5), ("小坵村", 3)] for level in ("primary", "junior")]
    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (folder / file).read_bytes() != content:
                raise ValueError(f"{file} differs")
        else:
            folder.mkdir(parents=True, exist_ok=True)
            (folder / file).write_bytes(content)
        return dict(file=file, sha256=digest(content))

    ids = [e["rowId"] for e in entries.values()]
    announcement = dict(id="kinmen-current-20230206", authority="金門縣政府", countyCode="09020",
                        academicYear=115, academicYearUnlabelled=True, date="2023-02-06", downloadDate="2026-12-15",
                        name="金門縣各國民中小學學區劃分一覽表（府教學字第1120007505號函修正）",
                        filename="table.pdf", url=PDF, fileUrl=PDF, sha256=PDF_SHA, pages=1,
                        license="金門縣政府公告，附件未另載授權", regions=list(REGIONS.values()), attachments=[])
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=digest(moe.read_bytes())),
                  directorySources=snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=raw["sources"]["villages"], villageNames=list(villages.values()),
                  nameMappings=[], entries=list(entries.values()), announcementGaps=gaps)
    output("announcement-gaps.json", gaps)
    output("rules.json", result)
    print(len(entries), "列", len(fragments), "片段", sum(len(e["statements"]) for e in entries.values()), "陳述")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=os.environ.get("KINMEN_DATA_ROOT", ROOT / "data"))
    parser.add_argument("--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/kinmen-rules")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
