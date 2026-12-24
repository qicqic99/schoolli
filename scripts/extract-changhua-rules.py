"""Read both dated Changhua district tables, verifying all row boundaries and source hashes."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://www.chcg.gov.tw/DTO/education/"
PAGE = BASE + "07other/other01_con.aspx?topsn=4889&cate_id=4890&data_id=20009"
LICENSE = BASE + "00home/sa01.aspx"
HASHES = {
    "page": "1dac80ff5cd465d4ea090b8cb92cb152eff6f6596e90d429ebf4204d24e3a318",
    "license": "a165011d70c3ce0e7d146d707b303d1de0da6c0987a2ddf28f8e8712c01945ee",
    "482252.pdf": "cd134bfbf24c7634f1866bcf02418c6eb67093092cb034db0724446af927eba9",
    "592239.pdf": "b2ebb68dbe8142badd321013ee3fd938c909949b55aa9a0a7dce2a662f299f6e",
    "493153.pdf": "e514b4d522eb889e3db5360d4c40c2592dcc055bfc9901785e08bccf3a8b5e2e",
}
# First line of each school cell in pdftotext -layout, counted across pages.
STARTS = {
    "primary": [
        [4,7,10,13,14,19,22,23,26,27,30,31,34,37,40,43,46,47,*range(50,56),58,61,62,65,68],
        [77,80,83,86,89,92,93,94,97,100,103,104,107,108,109,114,117,120,121,124,128,131,132,133,136,137,140,143],
        [148,149,152,154,155,156,158,159,160,163,166,167,170,*range(173,178),182,185,190,193,196,197,198,201,202,205,206,210],
        [216,219,222,223,226,229,232,235,238,241,*range(244,248),251,252,*range(255,271),274,275],
        [283,288,291,*range(294,298),*range(299,307),*range(309,314),*range(316,322),*range(324,329),*range(331,340),342],
        [347,350,351,354,355,*range(358,363),365,369,370],
    ],
    "junior": [
        [4,11,16,23,27,34,42,47], [57,64,68,76,80,84,89,96,105],
        [115,120,122,125,130,133,137,141,146,152,155,157],
        [169,172,175,178,181,185,190,192,197,200,205,211,214,218],
    ],
}
# The published PDF cuts this cell off at the table border. The 育德 row states the
# same shared pair in full, so only the parse is completed; sourceText stays as printed.
CUT_OFF = {("592239.pdf", "香田"): "小)"}
BRANCHES = {"建和分校":"平和", "民靖分校":"竹塘", "西畔分校":"成功"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pdf_rows(path, level):
    text = subprocess.check_output(["pdftotext", "-layout", str(path), "-"]).decode()
    lines = text.split("\n")
    for page, starts in enumerate(STARTS[level], 1):
        end = next(i for i, line in enumerate(lines, 1) if line.strip() == f"第{page}頁")
        if lines[starts[0]-2].strip() and "學區村里鄰" not in lines[starts[0]-2]:
            raise ValueError(starts)
        for first, last in zip(starts, starts[1:] + [end]):
            title, body = "", ""
            for line in lines[first-1:last-1]:
                line = re.sub(r"^\S{2}[鄉市鎮]", "   ", line)
                cell = re.search(r"^ +(\S+)", line)
                if cell and cell.start(1) < 10:
                    title += cell[1]
                    line = line[cell.end():]
                body += "".join(line.split())
            if not title or not body:
                raise ValueError((first, title, body))
            yield page, first, title, body


def school_key(name):
    return re.sub(r"國中小|國小|國中|高中", "", name.replace("附設國中", "").replace("國際", "")
                  .replace("(國中部)", "").replace("(國小部)", "").replace("(", "").replace(")", ""))


def directory(snapshot, regions):
    schools = {}
    for s in snapshot["schools"]:
        if s["countyCode"] != "10007" or not s["name"].startswith("縣立"):
            continue
        name = s["name"][2:]
        code = next(code for name_, code in regions.items() if "彰化縣" + name_ in s["address"])
        key = (s["level"], school_key(name))
        if key in schools:
            raise ValueError(key)
        short = name.replace("附設國中", "國中部").replace("國(中)小", "國中小國小部").replace("國中(小)", "國中小國中部")
        schools[key] = dict(s, shortName=short, regionCode=code)
    return schools


def parts(body):
    # Junior shared headings govern all clauses until the next heading.
    blocks = re.split(r"以下共同學區，自由就讀", body)
    for i, block in enumerate(blocks):
        if i:
            names, text = block.split("：")
            yield "以下共同學區，自由就讀" + block, text, names
        else:
            for item in re.split(r"、(?![^()（）]*[)）])", block):
                yield item, item, None


def numbers(spec):
    result = []
    for item in spec.replace("鄰", "").replace("-", "~").split("、"):
        values = list(map(int, item.split("~")))
        result.append(values[0] if len(values) == 1 else values)
    return result


def listed(*addresses):
    return dict(kind="addresses", addresses=list(addresses))


def span(street, start, end, parity=None):
    condition = {"kind":"range", "street":street, "lane":"", "from":start, "to":end}
    if parity:
        condition["parity"] = parity
    return condition


def uncertain(street, start, end, addresses):
    values = []
    for number in addresses[street]:
        match = re.match(r"^[建臨](\d+)",number)
        if match and start <= int(match[1]) <= end:
            values.append(street + number)
    return dict(kind="unknown", text="建號或臨時門牌是否適用公告號段待核對", necessary=listed(*sorted(values)))


def special(owner, village, emit, addresses):
    if (owner, village) in [("芬園","同安村"), ("同安","同安村")]:
        street = "進安路" if owner == "芬園" else "大彰路三段"
        emit("1~4" if owner == "芬園" else "5~12、14~24")
        # Street-only rule. Enumerate exact source addresses, including 臨/建 prefixes.
        emit("13", condition=listed(*sorted(addresses[street])))
    elif owner == "育新" and village == "頂粘村":
        emit("12", condition=listed("頂粘街454號"))
        emit("13", condition=span("頂粘街",417,453))
        emit("14", condition=span("頂粘街",407,416))
        emit("13", condition=uncertain("頂粘街",417,453,addresses))
    elif (owner,village) in [("管嶼","頂粘村"),("大興","大崙村")]:
        emit()
    elif owner == "東興" and village == "大崙村":
        emit("1、12", condition=span("彰鹿路四段",1,149))
        emit("1", condition=uncertain("彰鹿路四段",1,149,addresses))
        emit("1", condition=listed("大崙街58之1號","大崙街58之2號","大崙街58號之1","大崙街58號之2"))
    elif owner == "北斗" and village == "西德里":
        emit("9")
        emit("1", condition=span("斗苑路一段",254,352,"even"))
        emit("1", condition=listed(*(f"斗苑路一段270巷{n}號" for n in (1,2,3,5))))
        emit("1", condition=span("西德街",1,2))
        emit("1", condition=listed("西德街4號","西德街8號","西德街8之2號"))
        emit("1", condition=span("西德街",9,10))
        emit("1", condition=span("西德街",15,16))
        emit("1", condition=span("中華路",267,273,"odd"))
        emit("4", condition=span("斗苑路一段",380,386,"even"))
    elif owner == "萬來" and village == "西德里":
        emit("2~3、4、5~8、10~20")
        emit("1", condition=span("斗苑路一段",291,355,"odd"))
        emit("1", condition=listed("新厝巷1號","新厝巷4號","新厝巷4之1號"))
        emit("1", condition=span("舜苑街",266,268))
    else:
        return False
    return True


def split_scope(owner, village, suffix, emit, shared, addresses):
    if special(owner, village, emit, addresses):
        return
    value = unicodedata.normalize("NFKC", suffix).replace("(", "").replace(")", "")
    if value.endswith("鄰以後"):
        emit("不含1~" + str(int(value[:-3])-1))
    elif "共同學區" in value:
        units, names = re.split("屬?共同學區,自由就讀", value)
        units = units.rstrip(",")
        if owner in ("育德","香田") and village == "外竹里":
            emit("不含1", condition=dict(kind="unknown", text="兩校均列外竹里，僅明示第1鄰共同學區"))
        if "," in units:
            main, units = units.split(",")
            emit(main)
        emit(units.removeprefix("惟"), names)
    else:
        emit(value, shared)


def transcribe(body, owner, region, regions, villages, addresses, fragment, add):
    for raw, text, shared in parts(body):
        source = fragment(raw)
        if text in ("自由學區(彰化縣)", "且自由學區(彰化縣)"):
            add(dict(kind="county", countyCode="10007"), source, optional=True)
            continue
        default = region
        if text.startswith("秀水鄉(全部)福興鄉："):
            add(dict(kind="region",regionCode=region),source)
            text = text.split("：")[1]
        if owner == "秀水" and text != "秀水鄉" and "秀水鄉(全部)福興鄉：" in body:
            default = regions["福興鄉"]
        if text.startswith("伸港鄉(全部)"):
            add(dict(kind="region",regionCode=region),source)
            text = text.removeprefix("伸港鄉(全部)")
        if text == "埤頭鄉(不含新庄村)":
            for (code, name), v in villages.items():
                if code == region and name != "新庄村":
                    add(dict(kind="village",regionCode=code,villageCode=v["villageCode"],sourceName=name),source)
            continue
        if text in regions:
            add(dict(kind="region",regionCode=regions[text]),source)
            continue
        clauses = re.split(r"、(?![^()]*\))",text) if shared else [text]
        for clause in clauses:
            code = default
            if clause[:3] in regions:
                code, clause = regions[clause[:3]], clause[3:]
            village, suffix = clause[:3], clause[3:]
            if owner == "彰興" and village in ("白沙村","岩竹村"):
                code = regions["花壇鄉"]
            official = ALIASES.get(village,village)
            if (code,official) not in villages:
                raise ValueError((owner,code,village,raw,[k[1] for k in villages if k[0]==code]))
            v = villages[code,official]

            def emit(spec="", targets=None, condition=None):
                scope = dict(kind="village", regionCode=code, villageCode=v["villageCode"], sourceName=village)
                if spec not in ("", "全部"):
                    scope["kind"] = "neighborhoods"
                    scope["exclude" if spec.startswith("不含") else "neighborhoods"] = numbers(spec.removeprefix("不含"))
                add(scope, source, targets, condition)

            split_scope(owner, village, suffix, emit, shared, addresses)


ALIASES = {"台西村":"臺西村","和豐村":"和豊村","豐崙村":"豊崙村","上豐村":"上豊村","陜西村":"陝西村","圳乾村":"圳墘村","南瑤里":"南瑶里","磚磘里":"磚[磘]里","磚瑤里":"磚[磘]里","瓦磘村":"瓦[磘]村",
           "新館村":"新舘村","舊館村":"舊舘村","南館村":"南舘村","埤腳村":"埤脚村"}


def build(args):
    data = args.data_root / "district-rules/changhua-current"
    if not args.check:
        data.mkdir(parents=True, exist_ok=True)
    for file, sha in HASHES.items():
        if digest((args.raw / file).read_bytes()) != sha:
            raise ValueError(f"Unexpected {file}")
    regions, villages, addresses = {}, {}, {}
    for path in sorted((args.data_root / "regions").glob("10007???/input.json.gz")):
        raw = json.loads(gzip.decompress(path.read_bytes()))
        region = raw["config"]["region"]
        code = region["code"]
        regions[region["name"]] = code
        for v in raw["villages"]:
            villages[code,v["name"]] = dict(villageCode=v["code"],regionCode=code,name=v["name"])
        if region["name"] == "福興鄉":
            for a in raw["addresses"]:
                if (a["village"],a["neighborhood"],a["street"]) in [
                        ("頂粘村","13","頂粘街"),("大崙村","1","彰鹿路四段")] and not a["lane"]:
                    addresses.setdefault(a["street"],set()).add(a["number"])
        if region["name"] == "芬園鄉":
            for a in raw["addresses"]:
                if a["village"] == "同安村" and a["neighborhood"] == "13":
                    addresses.setdefault(a["street"],set()).add("".join(a[k] for k in ("street","locality","lane","alley","number")))
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    schools = directory(snapshot, regions)
    entries, fragments, mappings = [], [], []
    for level, file in [("primary","592239.pdf"),("junior","493153.pdf")]:
        for page, line, title, body in pdf_rows(args.raw / file, level):
            start = len(fragments)
            owner = school_key(BRANCHES.get(title,title))
            school = schools[level,owner]
            row = ("P:" if level == "primary" else "J:") + school["code"]
            if title in BRANCHES:
                row += ":branch"
            entry = dict(rowId=row,sourceRowId=title,schoolCode=school["code"],level=level,
                         regionCode=school["regionCode"],statements=[],notes=[],omitted=[])
            if title in BRANCHES:
                entry["branchName"] = title
            entries.append(entry)
            cut = CUT_OFF.get((file, title), "")

            def fragment(text):
                text = text.removesuffix(cut)
                fid = f"{row}:f{len(entry['statements'])+1}"
                fragments.append(dict(id=fid,rowId=row,column="district",page=page,sourceText=text,filename=file,line=line))
                return dict(fragmentIds=[fid], sourceText=text,page=page,filename=file)

            def add(scope, source, targets=None, condition=None, optional=False):
                selected = [schools[level,school_key(k)] for k in targets.split("、")] if targets else [school]
                if school not in selected:
                    raise ValueError((owner,targets))
                label = "、".join(sorted(s["shortName"] for s in selected))
                label += "自由學區" if optional else "共同學區" if len(selected)>1 else ""
                statement = dict(id=f"{row}:{1+len(entry['statements'])}",scope=scope,**source,
                                 schools=sorted(s["code"] for s in selected),label=label,
                                 role="optional" if optional else "primary")
                if condition:
                    if "necessary" in condition:
                        statement["necessaryCondition"] = condition.pop("necessary")
                    statement["condition"] = condition
                if scope.get("sourceName") in ALIASES:
                    mapping = dict(regionCode=scope["regionCode"],sourceName=scope["sourceName"],
                                   villageCode=scope["villageCode"],reason="公告用字與同區 NLSC 村里名稱不同，對應至 " + ALIASES[scope["sourceName"]])
                    if mapping not in mappings:
                        mappings.append(mapping)
                entry["statements"].append(statement)

            transcribe(body + cut, owner, regions["鹿港鎮"] if title == "鹿港國中" else school["regionCode"], regions, villages, addresses, fragment, add)
            # Only separators between clauses and PDF layout whitespace are discarded.
            recovered = "".join(f["sourceText"] for f in fragments[start:])
            if body.replace("、", "") != recovered.replace("、", ""):
                raise ValueError(f"Lost text in {file}:{line}")
    if len(entries) != 218 or len(schools)!=215 or len(regions)!=26:
        raise ValueError("Incomplete Changhua inventory")
    # Three explicit exceptions to broader assignments. Never auto-resolve other overlaps.
    overrides = {
        ("東興","大崙村"):("大興","大興列明排除東興國小的彰鹿路與大崙街指定門牌"),
        ("育新","頂粘村"):("管嶼","管嶼列明排除育新國小的指定門牌"),
        ("彰興國中","北口村"):("花壇國中","北口村列彰興國中，1至12鄰共同學區優先，其餘取代花壇鄉通則"),
    }
    for entry in entries:
        for statement in entry["statements"]:
            scope = statement["scope"]
            key = entry["sourceRowId"],scope.get("sourceName")
            if key not in overrides or statement.get("necessaryCondition") or len(statement["schools"])>1:
                continue
            target,reason = overrides[key]
            broad, = [s for e in entries if e["sourceRowId"]==target for s in e["statements"]
                      if s["scope"]["kind"]=="region" or (s["scope"]["kind"]=="village" and s["scope"]["villageCode"]==scope["villageCode"])]
            statement["overrides"] = [dict(statementId=broad["id"], reason=reason)]
    publish(args, data, entries, fragments, mappings, schools, regions, villages, moe, snapshot, raw)


def publish(args, data, entries, fragments, mappings, schools, regions, villages, moe, snapshot, raw):
    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (data / file).read_bytes() != content:
                raise ValueError(f"{file} differs")
        else:
            (data / file).write_bytes(content)
        return dict(file=file, sha256=digest(content))

    def source(file, date, **extra):
        url = {"page":PAGE, "license":LICENSE}.get(file, BASE + f"getFile.aspx?file_id={file[:-4]}&file=2&type=2&did=20009")
        return dict(filename=file, url=url, date=date, downloadDate="2026-12-24", sha256=HASHES[file],
                    license="彰化縣政府著作權聲明（註明出處）", licenseUrl=LICENSE, **extra)

    # General exceptions have no address scope. Keep their wording without inferring
    # sibling status, employment, enrollment caps, or former neighborhood assignment.
    policy = subprocess.check_output(["pdftotext", "-layout", str(args.raw / "482252.pdf"), "-"]).decode()
    page_two = "".join(policy.split("\f")[1].split())
    exceptions = "六新增里鄰者" + page_two.split("六新增里鄰者",1)[1].split("八學校應時常",1)[0]
    restrictions = "十學區內" + page_two.split("十學區內",1)[1].split("資料來源",1)[0]
    policy_notes = [dict(page=2, filename="482252.pdf", sourceText=t, status="pending")
                    for t in [exceptions, restrictions]]
    announcement = source("592239.pdf","2026-12-17",level="primary",pages=6)
    announcement["fileUrl"] = announcement["url"]
    announcement.update(id="changhua-current-20261217",authority="彰化縣政府教育處",countyCode="10007",
                        academicYear=115,academicYearUnlabelled=True,policyNotes=policy_notes,name="彰化縣各國民小學、國民中學學區劃分表（國小115年12月17日、國中114年1月17日更新）",
                        url=PAGE,regions=list(regions.values()),
                        attachments=[source("493153.pdf","2025-01-17",level="junior",pages=4,academicYear="未標示"),
                                     source("482252.pdf","2024-04-16",pages=2,name="彰化縣國民中小學學區劃分要點"),
                                     source("page","2026-12-22"),source("license","2026-12-24",dateBasis="查閱日")])
    ids = [e["rowId"] for e in entries]
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json",ids),fragmentInventory=output("source-fragments.json",fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json",sha256=digest(moe.read_bytes())),
                  directorySources=snapshot["sources"]["directories"],directory=list(schools.values()),
                  villageSource=raw["sources"]["villages"],villageNames=list(villages.values()),
                  nameMappings=mappings,entries=entries,announcementGaps=[])
    output("rules.json",result)
    print(len(entries),"rows",len(fragments),"fragments",sum(len(e["statements"]) for e in entries),"statements")
if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root",type=Path,default=ROOT/"data")
    parser.add_argument("--raw",type=Path,default=Path.home()/".cache/taiwan-school-district-map/raw/changhua-education-1151217")
    parser.add_argument("--check",action="store_true")
    build(parser.parse_args())
