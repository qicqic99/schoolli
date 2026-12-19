"""宜蘭縣 115 學年度學區。從修正函所附的兩張 ODT 表逐格核銷。"""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path.home() / ".cache/taiwan-school-district-map/raw/yilan-rules115"
PAGE = "https://2blog.ilc.edu.tw/26064/2018/12/24/%e3%80%90%e5%ad%b8%e5%8d%80%e5%8a%83%e5%88%86%e3%80%91108%e5%ad%b8%e5%b9%b4%e5%ba%a6%e5%ae%9c%e8%98%ad%e7%b8%a3%e5%9c%8b%e6%b0%91%e4%b8%ad%e5%b0%8f%e5%ad%b8%e5%ad%b8%e5%8d%80%e5%8a%83%e5%88%86/"
EARLIER = "https://2blog.ilc.edu.tw/26064/wp-content/uploads/sites/1066/2018/12/02-115%E5%AD%B8%E5%B9%B4%E5%BA%A6%E5%AE%9C%E8%98%AD%E7%B8%A3%E5%9C%8B%E6%B0%91%E5%B0%8F%E5%AD%B8%E5%AD%B8%E5%8D%80%E5%8A%83%E5%88%86%E8%A1%A8%E5%AE%9A%E6%A1%880922.pdf"
HASHES = {
    "earlier.pdf": "c0a2ba1398517904e622f7381e4ba486edf2800430134e1019166a2ceed7df86",
    "page.html": "f4f51c2ac98e169908a2b22e573cb1038011156a612619c58bdd4cc88ba7de53",
    "primary.odt": "e864e134969c2a07ed38eeb8ceaf3c0b0337c759ae0f88fd26547d3924e08ccd",
    "junior.odt": "17bc35de869e7898984dc44725ae8210a27157411050fb33bd42bb6d2b09c653",
}
DRIVE = {"primary": "1Pg_cOXuNOAk2NNwWD_mwLBcm3HKfbgJ-", "junior": "1OQ4B1kACGxw8-IsWtlOG4ylyyfc-tOLv"}
MOE = "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae"
NLSC = "7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def checked(path, digest):
    data = path.read_bytes()
    if sha(data) != digest:
        raise ValueError(f"雜湊不符 {path}")
    return data


def read_rows(level):
    filename = level + ".odt"
    with zipfile.ZipFile(CACHE / filename) as doc:
        tree = ET.fromstring(doc.read("content.xml"))
    heading = "".join("".join(p.itertext()) for p in tree.findall(".//{*}text/{*}p"))
    if "115學年度" not in heading or "114年12月29日府教學字第1140220776" not in heading:
        raise ValueError(heading)
    rows = tree.findall(".//{*}table-row")
    if len(rows) != (80 if level == "primary" else 28):
        raise ValueError(filename)
    for number, cells in enumerate(rows[1:], 1):
        district, name, basic, common, notes = ("".join(c.itertext()).strip() for c in cells)
        if district:
            town = district[:3]
        if level == "primary" and number == 15:
            shared_basic = basic
        if level == "primary" and number in (16, 17):
            if not cells[2].tag.endswith("covered-table-cell"):
                raise ValueError(name)
            basic = shared_basic
        yield number, town, name, basic, common, notes


def numbers(spec):
    return [list(map(int, x.split("-"))) if "-" in x else int(x) for x in spec.split(",")]


def numeric(street, start=1, end=9007199254740991, **extra):
    return {"kind": "range", "street": street, "from": start, "to": end, **extra}


def lane(street, value):
    return numeric(street, value, value, field="lane")


def addresses(*items):
    return dict(kind="addresses", addresses=list(items))


def pending(reason):
    return dict(kind="unknown", text=reason, pendingLabel="待核對：" + reason)


# 逐格人工核對的特殊範圍。一般村里、鄰組由原文解析。
# 每項為村里、鄰組、門牌條件。! 表示排除。未列鄉鎮時依學校欄。
SPECIAL = {
    "P:4": "茭白里 北津里 新生里 梅洲里1-5,11-13",
    "P:31": "光武村 白鵝村 吳沙村1-26 玉光村!5,6 龍潭村9,10",
    "P:32": "龍潭村1-8,11-18 匏崙村 二結村4-8 吳沙村27 宜蘭市梅洲里6-10,14",
    "P:33": "玉田村 玉光村5,6 壯圍鄉美城村1-3",
    "P:34": "三民村1-10,12-23 林美村",
    "P:35": "吉祥村 古結村!7 壯六村5-10 美福村13-16",
    "P:36": "新社村9-13 古亭村 順和村3-15 永鎮村 功勞村2-11 美間村1-13 美城村5-12",
    "P:57": "八寶村 丸山村 順安村 永美村8-18,20-22 鹿埔村1-14 得安村15,16",
    "P:65": "尾塹村 大洲村 尚武村1-7 大義村1-7 大義村8,10",
    "P:67": "行健村 貴林村1-5 萬富村1-6 尚武村8-11 大義村9,11-12",
    "J:14": "吳沙村 光武村 龍潭村 二結村!1-3 匏崙村 白鵝村 玉光村 玉田村14-17",
    "J:15": "白雲村 玉石村 德陽村 大忠村 大義村 二龍村 時潮村 六結村 林美村 三民村 玉田村1-13,18-20",
    "J:24": "丸山村 中山村 順安村 鹿埔村 得安村 永美村8-18,20-22 群英村1 八寶村",
    "J:27": "南澳鄉 蘇澳鎮南強里 蘇澳鎮朝陽里",
}
MEICHENG = pending("玉田國小列美城村1至4鄰，古亭國小列4至12鄰，原鄰號不同")
YU = pending("玉光村1鄰1至4號未載街路或地區名，待比對門牌")
EXTRA = {
    "P:31": [("吳沙村27", pending("吳沙村27鄰77、78、79號未載街路或地區名，待比對門牌"))],
    "P:33": [("壯圍鄉美城村4", MEICHENG), ("壯圍鄉美城村3", addresses("美城三路166號"))],
    "P:34": [("玉光村1", YU)],
    "J:15": [("玉光村1", YU)],
    "P:35": [("功勞村1", numeric("壯六路")), ("功勞村1", numeric("中央路三段", 1, 193, lane="")),
             *(("功勞村1", lane("中央路三段", n)) for n in (123, 151)),
             ("壯六村5-10", addresses("壯六七路68巷16弄1號", "壯六七路68巷16弄3號", "壯六七路66號"))],
    "P:36": [("美城村4", MEICHENG), ("壯六村10", numeric("功勞路")), ("功勞村1", numeric("功勞路")),
             ("功勞村1", addresses("中央路三段287號")),
             *(("功勞村1", lane("中央路三段", n)) for n in (199, 218, 312, 318, 347))],
    "P:57": [("鹿埔村19", lane("華祥路", 279))],
    "P:67": [("大義村8", numeric("尚健三路二段", 5, 23, lane="88巷")),
             ("大義村8", addresses("大義七路365號", "大義七路369號", "尚健三路二段97號", "尚健三路二段99號", "尚健三路二段128號")),
             ("大義村10", numeric("上將路三段", 691, 743, parity="odd", lane=""))],
}


def yongmei(shared):
    parity = "even" if shared else "odd"
    yield dict(kind="parity", street="鹿安路", field="number", lane="", parity=parity)
    yield dict(kind="parity", street="鹿安路", field="lane", parity=parity)
    if shared:
        yield numeric("永安路")
        yield lane("美和路二段", 197)
    else:
        yield numeric("美和路二段", lane="")
        yield numeric("美和路二段", 1, 196, field="lane")
        yield numeric("美和路二段", 198, field="lane")


def parse_list(text):
    text = re.sub(r"\s", "", text).replace("～", "-").replace("~", "-").replace("及", "、")
    text = text.replace("（", "(").replace("）", ")").replace("等15鄰全部", "").replace("頭分等七村", "頭分村")
    text = text.removesuffix("。").removesuffix("(為三校共同學區)").removesuffix("。")
    text = text.replace("17鄰)", "17鄰") if text.endswith("17鄰)") else text
    for item in re.split(r"、(?=[^0-9])", text):
        name, spec = re.fullmatch(r"(.+?[村里])([()0-9鄰、除外-]*)", item).groups()
        yield name + ("!" if "除外" in spec else "") + re.sub("[()鄰除外]", "", spec).replace("、", ",")


def short_name(name, level):
    if name.startswith("慈心"):
        return "慈心華德福" + ("國小" if level == "primary" else "國中")
    if name.startswith("南澳") and level == "junior":
        return "南澳國中"
    if "國中小" in name or "國中(小)" in name or "國(中)小" in name:
        return name[:2] + ("國小" if level == "primary" else "國中")
    return name[:4]


def build(check):
    root = Path(os.environ.get("YILAN_DATA_ROOT", ROOT / "data"))
    folder = root / "pending-district-rules/yilan-115"
    for file, digest in HASHES.items():
        checked(CACHE / file, digest)
    earlier = subprocess.check_output(["pdftotext", "-layout", "-f", "7", "-l", "7", CACHE / "earlier.pdf", "-"]).decode()
    if "過嶺村。" not in earlier:
        raise ValueError("原公告過嶺村文字不符")
    page = (CACHE / "page.html").read_text()
    if "1140220776" not in page or not all(key in page for key in DRIVE.values()):
        raise ValueError("公告連結不符")
    admin = json.loads(gzip.decompress(checked(ROOT / "data/administration/input.json.gz",
        "494c4761cb12326f5968892b7aab178e6c01b27f658f44ec72f79f1d284f598f")))
    source = admin["sources"]["villages"]
    if source["sha256"] != NLSC:
        raise ValueError("村里界版本不符")
    checked(CACHE.parent / source["cacheDirectory"] / source["filename"], NLSC)
    regions = {r["name"]: r["code"] for r in admin["regions"] if r["countyCode"] == "10002"}
    villages = {(v["regionCode"], v["name"]): dict(villageCode=v["code"], regionCode=v["regionCode"], name=v["name"])
                for v in admin["villages"] if v["countyCode"] == "10002"}
    directory = json.loads(checked(root / "school-directory/moe-115/snapshot.json", MOE))
    schools = {}
    for s in directory["schools"]:
        if s["countyCode"] != "10002" or not s["name"].startswith("縣立"):
            continue
        name = short_name(s["name"][2:], s["level"])
        region = regions[s["address"].split("宜蘭縣")[1][:3]]
        if name in schools:
            raise ValueError(name)
        schools[name] = dict(s, shortName=name, regionCode=region)

    def scope(town, spec):
        if spec in regions:
            return dict(kind="region", regionCode=regions[spec])
        if spec[:3] in regions:
            town, spec = spec[:3], spec[3:]
        village, ns = spec[:3], spec[3:]
        if village == "忠孝村":
            return dict(kind="unmapped", regionCode=regions[town], locality=village, neighborhoods=numbers(ns))
        v = villages[regions[town], village]
        obj = dict(kind="village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=village)
        if ns:
            obj["kind"] = "neighborhoods"
            obj["exclude" if ns.startswith("!") else "neighborhoods"] = numbers(ns.lstrip("!"))
        return obj

    entries, fragments, rows, unresolved, mappings = [], [], [], [], []
    for level in DRIVE:
        for n, town, name, basic, common, notes in read_rows(level):
            rid = level[0].upper() + ":" + str(n)
            owner = short_name(name, level)
            rows.append(rid)
            base = dict(rowId=rid, sourceRowId=name, level=level, regionCode=regions[town])
            entry = dict(**base, statements=[], notes=[], omitted=[])
            if owner in schools:
                entry["schoolCode"] = schools[owner]["code"]
                if schools[owner]["regionCode"] != regions[town]:
                    raise ValueError(name)
                entries.append(entry)
            elif rid == "P:55":
                entry.update(reason="教育部115國小名錄未列慈心華德福國小部，不借用國中部代碼")
                unresolved.append(entry)
            else:
                raise ValueError(name)
            if rid in ("P:48", "P:58"):
                entry["branchName"] = name[-4:]

            def evidence(column, text, index=1):
                fid = f"{rid}:{column}:{index}"
                # ODT 為單一可重排表格。以表序及扣除標題列後的列序定位。
                ref = dict(page=1, tableRow=n, filename=level+".odt", sourceText=text)
                fragments.append(dict(id=fid, rowId=rid, column=column, **ref))
                return dict(fragmentIds=[fid], **ref)

            def add(spec, targets=None, condition=None, **extra):
                targets = sorted(set(targets or [owner]))
                area = scope(town, spec)
                if area.get("sourceName") == "頭分村" and rid == "J:17":
                    area["sourceName"] = "頭分"
                    mappings.append(dict(regionCode=area["regionCode"], villageCode=area["villageCode"],
                                         sourceName="頭分", reason="員山國中所屬學區列「頭分等七村」，同樂國小明列頭分村"))
                if "慈心華德福國小" in targets:
                    condition = pending("慈心華德福國小部缺教育部代碼，公告列三校共同學區")
                codes = sorted(schools[t]["code"] for t in targets if t != "慈心華德福國小")
                item = dict(id=f"{rid}:{len(entry['statements'])+1}", scope=area, schools=codes,
                            label="、".join(targets) + ("共同學區" if len(targets)>1 else ""),
                            role="primary", **ref, **extra)
                if condition:
                    item["condition"] = condition
                    # 公告僅列號碼，不能虛構 street。用必要條件排除範圍外門牌。
                    if rid in ("P:31", "P:34", "J:15"):
                        low, high = (77, 79) if rid == "P:31" else (1, 4)
                        item["necessaryCondition"] = {"kind": "range", "from": low, "to": high, "field": "number"}
                entry["statements"].append(item)

            if basic and rid != "P:38":
                ref = evidence("district", basic)
                if rid in ("P:16", "P:17"):
                    fragments[-1]["mergedFrom"] = "P:15"
                    fragments[-1]["tableRow"] = ref["tableRow"] = 15
                if rid in ("J:12", "J:16", "J:25"):
                    add(town)
                elif rid in SPECIAL:
                    for spec in SPECIAL[rid].split():
                        add(spec)
                    for spec, cond in EXTRA.get(rid, []):
                        add(spec, condition=cond)
                    if rid in ("P:57", "J:24"):
                        for cond in yongmei(False):
                            add("永美村7", condition=cond)
                else:
                    for spec in parse_list(basic):
                        if rid in ("P:15", "P:16", "P:17"):
                            add(spec, ["蘇澳國小", "士敏國小", "永樂國小"])
                        else:
                            add(spec)

            for i, text in enumerate(re.split(r"(?<=。)(?=\d+\.)", common), 1):
                if not text:
                    continue
                ref = evidence("shared", text, i)
                area, names = re.sub(r"^\d+\.", "", text).split("為")
                names = names.removesuffix("。").removesuffix("共同學區").removesuffix("學區")
                targets = [short_name(x, level) for x in re.split("[與、]", names)]
                if "永美村7鄰" in area or "7鄰鹿安路" in area:
                    if level == "junior":
                        add("冬山鄉清溝村", targets)
                        add("冬山鄉永美村1-6", targets)
                        add("冬山鄉群英村!1", targets)
                    for cond in yongmei(True):
                        add("冬山鄉永美村7", targets, cond)
                    continue
                if rid == "P:38":
                    add("忠孝村11,12", targets, pending("忠孝村未列現行村里界"),
                        unpaired=dict(page=1, reason="古亭國小列順和村，未列忠孝村"))
                    continue
                for spec in parse_list(area):
                    if area[:3] in regions and spec[:3] not in regions:
                        spec = area[:3] + spec
                    add(spec, targets)
                    if rid == "P:47":
                        entry["statements"][-1]["label"] = "內城國小（含化育分校）"
            if rid == "P:38":
                ref = evidence("district", basic)
                add("順和村1,2", ["過嶺國小", "古亭國小"])
                ref = evidence("previous", "過嶺村。")
                for obj in (ref, fragments[-1]):
                    obj.update(page=7, filename="earlier.pdf")
                    del obj["tableRow"]
                add("過嶺村", condition=pending("9月版列過嶺村，12月修正表未載，須向縣府確認"))
            if notes:
                ref = evidence("notes", notes)
                if "壯圍鄉公所" in notes:
                    entry["notes"].append(dict(tags=["過渡規定"], **ref))
                elif rid == "P:55":
                    entry["notes"].append(dict(tags=["實驗教育", "有效期間"], **ref))
                else:
                    tags = ["實驗教育", "有效期間"]
                    if "滿額" in notes or "不超過" in notes:
                        tags.append("總量管制")
                    entry["statements"].append(dict(id=f"{rid}:{len(entry['statements'])+1}", role="optional",
                        scope=dict(kind="county", countyCode="10002"), schools=[schools[owner]["code"]],
                        label=owner+"（不受學區限制）", noteTags=tags, **ref))

    def output(file, value):
        data = (json.dumps(value, ensure_ascii=False, indent=2)+"\n").encode()
        if check:
            checked(folder / file, sha(data))
        else:
            folder.mkdir(parents=True, exist_ok=True)
            (folder / file).write_bytes(data)
        return dict(file=file, sha256=sha(data))

    def attachment(file):
        url = PAGE if file == "page.html" else "https://drive.google.com/uc?export=download&id="+DRIVE[file.split(".")[0]]
        return dict(filename=file, url=url, date="2025-12-29", downloadDate="2026-12-15", sha256=HASHES[file],
                    license="宜蘭縣政府正式公告，附件未另載授權", cacheDirectory=CACHE.name)

    announcement = attachment("primary.odt")
    announcement.update(id="yilan-115-20251229", authority="宜蘭縣政府", countyCode="10002", academicYear=115,
                        name="115學年度宜蘭縣國民中小學學區劃分表（府教學字第1140220776號函修正）",
                        url=PAGE, fileUrl=announcement["url"], regions=list(regions.values()),
                        pageConvention="ODT 各一張表，page 為表序，tableRow 為不含表頭的資料列次序，非列印頁碼",
                        attachments=[attachment("junior.odt"), attachment("page.html"),
                                     dict(filename="earlier.pdf", sha256=HASHES["earlier.pdf"], url=EARLIER,
                                          date="2025-09-22", downloadDate="2026-12-15", cacheDirectory=CACHE.name,
                                          license="宜蘭縣政府前版公告，僅核對過嶺村，附件未另載授權")])
    result = dict(formatVersion=1, announcement=announcement, complete=not unresolved,
                  transcribedRows=[e["rowId"] for e in entries], unresolvedRows=unresolved,
                  rowInventory=output("row-ids.json", rows), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=MOE),
                  directorySources=directory["sources"]["directories"], directory=list(schools.values()),
                  villageSource=source, villageNames=list(villages.values()), nameMappings=mappings, entries=entries,
                  announcementGaps=[])
    output("rules.json", result)
    print(len(rows), "列", len(entries), "已對碼", len(fragments), "片段",
          sum(len(e["statements"]) for e in entries), "陳述", len(villages), "村里")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args().check)
