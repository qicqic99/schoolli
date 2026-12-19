"""從教育處查詢快照核銷苗栗縣各校學區。只讀原始快取。"""
import argparse
from collections import Counter, defaultdict
import gzip
import hashlib
import html
import json
import os
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("MIAOLI_DATA_ROOT", ROOT / "data"))
CACHE = Path.home() / ".cache/taiwan-school-district-map/raw/miaoli-rules"
MANIFEST = "ee57bdec7f7e22ee67e18e90ddd1b44cb89b5f468c8b305f4b56ded826625393"
LICENSE = "苗栗縣政府教育處網站資料開放宣告（應註明出處）"
BRANCHES = {"三灣國小大坪分校": "三灣國小", "育英國小龍騰分校": "育英國小", "烏眉國小楓樹分校": "烏眉國小"}
ALIASES = {"上館里": "上舘里", "山腳里": "山脚里", "士林": "士林村"}
CROSS = {"新竹市內湖國小": "183622", "新竹市香山高中國中部": "183307"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def tables(cache):
    data = (cache / "manifest.json").read_bytes()
    if digest(data) != MANIFEST:
        raise ValueError("查詢清單已變動")
    manifest = json.loads(data)
    contents = {}
    for file, source in manifest.items():
        body = (cache / file).read_bytes()
        if digest(body) != source["sha256"]:
            raise ValueError(file)
        contents[file] = body.decode()

    def rows(file):
        records = []
        for tr in re.findall("<tr[^>]*>(.*?)</tr>", contents[file], re.S):
            cells = [html.unescape(re.sub("<[^>]*>", "", x)).strip()
                     for x in re.findall("<td[^>]*>(.*?)</td>", tr, re.S)]
            if len(cells) >= 3:
                records.append(tuple(cells[:3]))
        return records

    county = [(i + 1, *row) for i in range(8)
              for row in rows(f"AreaSearch-{i}.php" if i else "AreaSearch.php")]
    towns = []
    for i in range(1, 19):
        file = f"town{i}.php"
        part = rows(file)
        if not part or f"共 {len(part)} 筆資料" not in contents[file]:
            raise ValueError(file)
        selected = re.search(rf'<option value="{i}" selected=.selected.>(.*?)</option>', contents[file])[1]
        if any(town != selected for town, _, _ in part):
            raise ValueError(f"{file} 鄉鎮市不符")
        towns.extend(part)
    if len(county) != 149 or len(set(towns)) != 149 or Counter(towns) != Counter(x[1:] for x in county):
        raise ValueError("全縣分頁與分鄉鎮市查詢不一致")
    shared = rows("AreaFree.php")
    opened = rows("AreaOpen.php")
    full = rows("AreaFull.php")
    if (len(shared), len(opened), len(full)) != (22, 19, 10) or set(shared) - set(towns):
        raise ValueError("共同、自由、總量管制表有異動")
    return manifest, county, opened, full


def parts(text):
    # 造橋國中豐湖村的左右括號不成對，分段時兩種括號同等處理。
    if "\r\n" in text:
        yield from text.splitlines()
        return
    start = depth = 0
    for i, ch in enumerate(text):
        if ch in "（(【":
            depth += 1
        if ch in "）)】":
            depth -= 1
        if not depth and ch == "、":
            yield text[start:i]
            start = i + 1
    if depth:
        raise ValueError(text)
    yield text[start:]


def numbers(spec):
    result = []
    for n in re.split("[、及]", spec.replace("鄰", "")):
        if not re.fullmatch(r"\d+(?:[-~]\d+)?", n):
            raise ValueError(spec)
        pair = list(map(int, re.split("[-~]", n)))
        result.append(pair if len(pair) == 2 else pair[0])
    return result


def school_name(s):
    name = s["name"].removeprefix("縣立")
    if name.startswith("國立"):
        return name
    return name.replace("高中附設國中", "高中(國中部)").replace(
        "國中(小)", "國中小(國中)").replace("國(中)小", "國中小(國小)")


def read_inputs():
    villages, regions = {}, {}
    locations = defaultdict(list)
    for i in range(1, 19):
        code = f"10005{i:02}0"
        data = json.loads(gzip.decompress((DATA / "regions" / code / "input.json.gz").read_bytes()))
        town = data["config"]["region"]["name"]
        regions[town] = code
        for v in data["villages"]:
            villages[town, v["name"]] = dict(villageCode=v["code"], regionCode=code, name=v["name"])
        for a in data["addresses"]:
            v = a["village"]
            if v in ("南港里", "龍洞村", "內湖里", "城南里"):
                address = "".join(a[k] for k in ("street", "locality", "lane", "alley", "number"))
                locations[v, int(a["neighborhood"])].append((a["locality"], unicodedata.normalize("NFKC", address)))
    return regions, villages, locations, data["sources"]["villages"]


def parse_part(town, owner, text, villages):
    clean = re.sub(r"\s|。|\(自115年3月1日起，頭份市新增..里\)", "", text)
    clean = clean.split("(大學區")[0]
    prefix = re.match(r"^..[鄉鎮市]", clean)
    if prefix:
        town, clean = clean[:3], clean[3:]
    m = re.fullmatch(r"(.+?[村里]|士林)(.*)", clean)
    if not m:
        raise ValueError(text)
    name, detail = m.groups()
    if (town, name) not in villages:
        town = {("頭份市", "公館里"): "竹南鎮", ("卓蘭鎮", "新開村"): "大湖鄉", ("西湖鄉", "中和里"): "後龍鎮",
                ("西湖鄉", "福寧里"): "後龍鎮"}.get((town, name), town)
        if owner == "國立卓蘭高中附設國中" and name in ("梅園村", "象鼻村", "士林村"):
            town = "泰安鄉"
    official = ALIASES.get(name, name)
    if name == "公館里" and town == "竹南鎮":
        official = "公舘里"
    v = villages[town, official]
    return v, name, detail.strip("()（）【】")


def build(args):
    folder = DATA / "district-rules/miaoli-current"
    manifest, rows, opened, full = tables(args.raw)
    regions, villages, locations, village_source = read_inputs()
    moe = DATA / "school-directory/moe-115/snapshot.json"
    sha = digest(moe.read_bytes())
    if sha != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae":
        raise ValueError("教育部名錄已變動")
    snapshot = json.loads(moe.read_bytes())
    schools = {}
    for s in snapshot["schools"]:
        if s["countyCode"] == "10005" and not s["name"].startswith("私立"):
            name = school_name(s)
            code = next(c for t, c in regions.items() if "苗栗縣" + t in s["address"])
            schools[name] = dict(s, shortName=name, regionCode=code)
    codes = {name: s["code"] for name, s in schools.items()} | CROSS
    codes.update({name: codes[parent] for name, parent in BRANCHES.items()})
    synonyms = {n.replace("(", "").replace(")", ""): n for n in codes}
    synonyms.update({n.replace("(", "").replace(")", "") + "部": n for n in codes if "國中小(" in n})
    synonyms["卓蘭實中"] = "國立卓蘭高中附設國中"
    entries, fragments, mappings = [], [], []
    for index, (page, town, owner, raw) in enumerate(rows, 1):
        school = schools[BRANCHES.get(owner, owner)]
        if school["regionCode"] != regions[town]:
            raise ValueError(owner)
        row = f"ML{index:03}"
        entry = dict(rowId=row, sourceRowId=owner, schoolCode=school["code"], level=school["level"],
                     regionCode=regions[town], statements=[], notes=[], omitted=[])
        if owner in BRANCHES:
            entry["branchName"] = owner.removeprefix(BRANCHES[owner])
        entries.append(entry)

        def fragment(text, p=page, column="district"):
            fid = f"{row}:{len(fragments)+1}"
            fragments.append(dict(id=fid, rowId=row, column=column, page=p, sourceText=text))
            return dict(fragmentIds=[fid], page=p, sourceText=text)

        def add(scope, targets=None, condition=None, **extra):
            names = sorted(targets or [owner])
            label = "、".join(names) + ("共同學區" if len(names) > 1 else "")
            statement = dict(id=f"{row}:{len(entry['statements'])+1}", scope=scope,
                             schools=sorted(codes[n] for n in names), label=label,
                             role="primary", **source, **extra)
            if condition:
                statement["condition"] = condition
            if any(n in CROSS for n in names):
                statement.update(crossCounty=dict(sourceText=text),
                                 unpaired=dict(page=page, reason="新竹市學校不在苗栗縣查詢列內"))
            if scope["regionCode"] != regions[town] and not text.startswith(tuple(regions)):
                statement["scopeInference"] = "依同列明寫的鄉鎮市或共同學區另一校對列核對所屬地區"
            entry["statements"].append(statement)

        for text in parts(raw):
            source = fragment(text)
            if text == "龍騰分校-龍騰村(1-10鄰、13鄰)":
                entry["omitted"].append(dict(reason="與育英國小龍騰分校獨立列完全相同，依分校列判讀", **source))
                continue
            if "全國招生" in text:
                entry["admissionNotes"] = [dict(sourceText=text, page=page)]
                # 全國招生沒有保證自由轉入；介面目前會把 optional 一律標為全縣可自由轉入。
                entry["omitted"].append(dict(reason="招生資格不屬門牌學區，未宣告全縣自由轉入", **source))
                continue
            if "大學區" in text:
                entry["admissionNotes"] = [dict(sourceText=text, page=page,
                    reason="大坪分校大學區限指定四鄉鎮市，不能表示為全縣自由轉入")]
            v, name, detail = parse_part(town, owner, text, villages)
            scope = dict(kind="village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=name)
            if name != v["name"]:
                mapping = dict(regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=name,
                               reason=f"教育處用字或省略村名後綴，對應同區官方村里界{v['name']}")
                if mapping not in mappings:
                    mappings.append(mapping)

            def group(spec):
                return dict(scope, kind="neighborhoods", neighborhoods=numbers(spec))

            if name == "城南里" and "128" in detail:
                if owner == "坪頂國小":
                    add(group("12"))
                    add(group("11"), condition=dict(kind="addresses", addresses=[
                        f"城南{i}號" for i in (128, 129, 130, 133, 134, 135)]))
                else:
                    add(group("11、13"))
            elif name == "內湖里" and "103" in detail:
                if owner == "通霄國中":
                    add(group("9、11、17"))
                    addresses = {a for loc, a in locations[name, 10] if re.match(r"內湖10[3-6](之|號)", a)}
                    addresses.update(f"內湖{i}號" for i in range(103, 107))
                    add(group("10"), condition=dict(kind="addresses", addresses=sorted(addresses)))
                else:
                    add(group("1-8、10、12-16"))
            elif name == "龍洞村" and "8鄰" in detail:
                loc = "南坑" if "南坑" in detail else "張屋"
                add(group("5、9-11" if loc == "南坑" else "1-4、6、7、12"))
                add(group("8"), condition=dict(kind="addresses", addresses=sorted(
                    {a for key, a in locations[name, 8] if key == loc})))
            elif name == "南港里" and "南北坑" in detail:
                # 此版每鄰僅一地區，逐筆核對後才將同一地區的整鄰合併。
                excluded = "除外" in detail
                selected = []
                for n in range(1, 20):
                    loc, = {k for k, _ in locations[name, n]}
                    if (loc in ("南北坑", "山邊")) != excluded:
                        selected.append(str(n))
                add(group("、".join(selected)), condition=dict(kind="unknown", text=owner+"與另一校重列南北坑及山邊以外範圍")
                    if excluded else None, interpretation=dict(kind="locality", reason="逐筆核對本版地區欄，鄰內地名一致"))
            elif name in ("蕉埔里", "中和里") and school["level"] == "junior":
                add(scope, condition=dict(kind="unknown", text=owner+"與另一校重列，未標為共同學區"))
            elif name == "平興村" and "共同" in detail:
                add(group("5-7"), ["大西國中", "造橋國中"])
                if owner == "造橋國中":
                    add(group("1-4、8-10"), condition=dict(kind="unknown", text="造橋國中列兩校共同，大西國中只列5至7鄰"),
                        targets=["造橋國中", "大西國中"], unpaired=dict(page=page, reason="共同範圍不一致"))
            elif name == "豐湖村" and school["level"] == "junior":
                if owner == "新港國中小(國中)":
                    add(group("2-12"))
                add(group("1"), ["新港國中小(國中)", "造橋國中"])
            elif (name, owner) in [("大埔里", "大埔國小"), ("豐湖村", "造橋國小")] and detail in ("1鄰、2鄰", "1鄰"):
                add(group(detail), [owner, "頂埔國小" if name == "大埔里" else "新港國中小(國小)"])
            elif "共同學區" in detail:
                spec, _, names = detail.rpartition("：")
                targets = [synonyms[n] for n in names.removesuffix("共同學區").split("、")]
                if owner not in targets:
                    raise ValueError(text)
                add(group(spec) if spec else scope, targets)
            else:
                add(scope if not detail or detail == "可就讀文隆分部" else group(detail))
        for area, name, status in full:
            if (area, name) == (town, owner):
                entry["notes"].append(dict(tags=["總量管制", "年級限定"], **fragment("總量管制："+status, 10, "note")))
        for area, name, since in opened:
            if (area, name) == (town, owner) or (name == "西湖國小瑞湖分校（已廢校）" and owner == "西湖國小"):
                entry["notes"].append(dict(tags=["歷史說明" if "已廢校" in name else "有效期間"],
                    **fragment(f"自由學區：{name}，開辦年度{since}", 9, "note")))

    if len(fragments) != 740 or sum(len(e["statements"]) for e in entries) != 714:
        raise ValueError("公告轉寫數量有異動")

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
    files = sorted(manifest, key=lambda f: (0 if f.startswith("AreaSearch") else
                   1 if f == "AreaOpen.php" else 2 if f == "AreaFull.php" else 3, len(f), f))
    attachments = [dict(filename=f, license=LICENSE, date="2026-12-15", downloadDate="2026-12-15",
                        **manifest[f]) for f in files]
    announcement = dict(id="miaoli-current-20261215", authority="苗栗縣政府教育處", countyCode="10005",
                        academicYear=115, academicYearUnlabelled=True, name="苗栗縣政府教育處學區查詢",
                        filename="manifest.json", fileUrl=manifest["AreaSearch.php"]["url"], sha256=MANIFEST,
                        pages=10, regions=list(regions.values()), attachments=attachments,
                        date="2026-12-15", downloadDate="2026-12-15", license=LICENSE, url=manifest["AreaSearch.php"]["url"])
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=sha),
                  directorySources=snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=village_source, villageNames=list(villages.values()), nameMappings=mappings,
                  entries=entries, announcementGaps=json.loads((folder / "announcement-gaps.json").read_bytes()))
    output("rules.json", result)
    print(len(entries), "列", len(fragments), "片段", sum(len(e["statements"]) for e in entries), "陳述")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", type=Path, default=CACHE)
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
