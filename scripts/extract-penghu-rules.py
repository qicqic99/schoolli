"""核對澎湖教育處全縣表、馬公市 115 學年度表及志清分班停辦公報。"""
import argparse
import gzip
import hashlib
import html
import json
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("PENGHU_DATA_ROOT", ROOT / "data"))
RAW = Path.home() / ".cache/taiwan-school-district-map/raw/penghu-rules"
HOST = "https://www.penghu.gov.tw"
PAGE = HOST + "/edu/home.jsp?id=130"
PDF = HOST + "/websitedowndoc?file=edu/202506041056250.pdf&filedisplay=%E6%BE%8E%E6%B9%96%E7%B8%A3%E5%90%84%E5%9C%8B%E4%B8%AD%E5%B0%8F%E5%AD%B8%E5%8D%80%E5%8A%83%E5%88%86%E8%A1%A81140206.pdf"
BULLETIN = HOST + "/uploaddowndoc?file=govpaper%2F202412161029510.pdf&filedisplay=%E6%BE%8E%E6%B9%96%E7%B8%A3%E6%94%BF%E5%BA%9C%E5%85%AC%E5%A0%B1%E7%AC%AC12%E6%9C%9F.pdf&flag=pdf"
LICENSE = "政府網站資料開放宣告（註明出處）"
DOWNLOAD = "2026-12-15"
PDF_SHA = "bab624a292e368f2c41fe7a580bcd53915dc2573fb56340f40771ff77281e487"
MOE_SHA = "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae"
ATTACHMENTS = [
    ("page.html", PAGE, "2024-08-08", "5f2cfa7102eebbef26fc0910e7e5d955ec6a005220f65d50dc7cf9f1ce3f9813"),
    ("makun.html", HOST + "/makun/home.jsp?id=142", "2026-02-23", "bef323c51bb6750d23d164975a0e2a63025cf7fb810f0565a1846ef5b8b06ee7"),
    ("bulletin.pdf", BULLETIN, "2024-12-16", "fd6ee8dfe009aefd55198d1d39242e1219ff35d080a7894ff22b8bac5bad6c50"),
    ("license.html", HOST + "/edu/home.jsp?id=90", "2017-06-19", "a8fc3520838d45968ec718e175a3c4807b749dfa20fe7b663baa6ce83b959e80"),
    ("makun-license.html", "https://ris.penghu.gov.tw/makun/home.jsp?id=11", "2017-06-20", "3a13a7ac60034af287b15b5e445b6d1246b0728f69ee1bec67006ccb9e8b2304"),
]
BRANCHES = {"馬公國小虎井分班": "虎井分班", "中正國中虎井分部": "虎井分部"}
ALIASES = {"嵵裡里": "[嵵]裡里", "東嶼坪": "東坪村", "西嶼坪": "西坪村"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked(file, sha):
    data = file.read_bytes()
    if digest(data) != sha:
        raise ValueError(f"{file}: SHA-256 mismatch")
    return data


def compact(text):
    return re.sub(r"\s+", "", text)


def source_lines(raw):
    for filename, _, _, sha in ATTACHMENTS:
        checked(raw / filename, sha)
    checked(raw / "districts.pdf", PDF_SHA)
    if PDF.removeprefix(HOST) not in (raw / "page.html").read_text():
        raise ValueError(PAGE)
    bulletin = subprocess.check_output(["pdftotext", "-layout", "-f", "34", "-l", "34", raw / "bulletin.pdf", "-"]).decode()
    history = "志清國中於本（113）學年度停止招生，114年整併為「湖西國中志清分班」，115學年停辦後，該校空間規劃為本縣教師研習中心。"
    if history not in compact(bulletin):
        raise ValueError(history)
    text = subprocess.check_output(["pdftotext", "-layout", raw / "districts.pdf", "-"]).decode()
    lines = [""] + [compact(x) for x in text.rstrip().split("\n")]
    if len(lines) != 99 or lines[1] != "澎湖縣各國中小學學區劃分表(114年2月06日)":
        raise ValueError("PDF layout changed")
    # 直排鄉市欄與橫排儲存格交錯，行號依 pdftotext -layout（含空行）。
    for n in (5, 16, 40, 41, 42, 43, 46, 47, 48, 51, 55, 58, 60, 65, 69, 70, 83, 84, 86, 88, 90, 93):
        lines[n] = lines[n][1:]
    makun = compact(html.unescape(re.sub("<[^>]*>", "", (raw / "makun.html").read_text())))
    if "115學年度澎湖縣馬公市各國中小學學區劃分表" not in makun or "114年12月23日府教國字第11409159932號函" not in makun:
        raise ValueError("馬公市公告版本異動")
    return lines, makun, history


def build(args):
    folder = DATA / "district-rules/penghu-current"
    snapshot = json.loads(checked(DATA / "school-directory/moe-115/snapshot.json", MOE_SHA))
    lines, makun, history = source_lines(args.raw)
    towns, villages = {}, {}
    for i in range(1, 7):
        code = f"10016{i:02}0"
        data = json.loads(gzip.decompress((DATA / "regions" / code / "input.json.gz").read_bytes()))
        towns[data["config"]["region"]["name"]] = code
        for v in data["villages"]:
            if v["name"]:
                villages[v["name"]] = dict(villageCode=v["code"], name=v["name"], regionCode=code)
    if len(villages) != 96:
        raise ValueError("村里清單異動")
    mappings = []
    for source, name in ALIASES.items():
        v = villages[name]
        reason = "NLSC 以方括號標示嵵字" if source == "嵵裡里" else f"望安鄉{name}門牌地區欄為{source}"
        mappings.append(dict(sourceName=source, **v, reason=reason))
    schools = {}
    for s in snapshot["schools"]:
        if s["countyCode"] == "10016":
            name = s["name"].removeprefix("縣立").replace("時裡國小", "嵵裡國小")
            code = next(c for town, c in towns.items() if "澎湖縣" + town in s["address"])
            schools[name] = dict(s, shortName=name, regionCode=code)
    entries, fragments = {}, []
    for name in [*schools, *BRANCHES]:
        branch = BRANCHES.get(name, "")
        s = schools[name.removesuffix(branch)]
        row = s["level"][0].upper() + ":" + s["code"] + (":1" if branch else "")
        entries[name] = dict(rowId=row, sourceRowId=name, schoolCode=s["code"], level=s["level"],
                             regionCode=s["regionCode"], statements=[], notes=[], omitted=[])
        if branch:
            entries[name]["branchName"] = branch

    def fragment(owner, page, text, file="districts.pdf", column="district"):
        entry = entries[owner]
        row = entry["rowId"]
        fid = f"{row}:{column}:{len(fragments)+1}"
        fragments.append(dict(id=fid, rowId=row, column=column, page=page, sourceText=text, filename=file))
        return dict(fragmentIds=[fid], page=page, sourceText=text, filename=file)

    def note(owner, page, text, tags, file="districts.pdf"):
        entries[owner]["notes"].append(dict(**fragment(owner, page, text, file, "note"), tags=tags))

    def add(page, text, targets, areas, *, unknown=None, optional=False, label=None, unspecified=False):
        for owner in targets:
            entry = entries[owner]
            source = fragment(owner, page, text)
            for village, numbers in areas:
                scope = dict(kind="county", countyCode="10016")
                if village:
                    v = villages[ALIASES.get(village, village)]
                    scope = dict(kind="village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=village)
                    if numbers:
                        scope.update(kind="neighborhoods", neighborhoods=numbers)
                st = dict(id=f'{entry["rowId"]}:{len(entry["statements"])+1}', **source, scope=scope,
                          schools=[] if unspecified else sorted(entries[t]["schoolCode"] for t in targets),
                          label=label or "、".join(targets) + ("自由學區" if len(targets) > 1 else ""),
                          role="optional" if optional else "primary")
                if optional:
                    st["noteTags"] = ["實驗教育", "有效期間", "總量管制"]
                if unknown:
                    scope["kind"] = "local"
                    st["condition"] = dict(kind="unknown", text=unknown)
                    st["interpretation"] = dict(kind="local", reason=unknown)
                entry["statements"].append(st)

    def areas(text):
        parts = []
        for item in re.split("、(?![0-9])", text.rstrip("。")):
            name, _, spec = item.partition("(")
            nums = []
            if spec:
                for part in spec.removesuffix("鄰)").split("、"):
                    nums.append(list(map(int, part.split("至"))) if "至" in part else int(part))
            parts.append((name, nums))
        return parts

    # 同一個跨列國中格依各國小列分段；鄰組註記只改國小。
    groups = {}

    def pair(n, junior, primary, body=None):
        page = 1 if n < 49 else 2 if n < 89 else 3
        if body is None:
            body = lines[n].removeprefix(junior).removeprefix(primary)
        if page == 1 and primary+body.rstrip("。").replace("重光里、", "重光里") not in makun:
            raise ValueError(body)
        p = primary if primary in BRANCHES else primary + "國小"
        group = next(line for line in (39, 47, 58, 68, 82, 87, 93) if n < line)
        members = groups.setdefault(group, set())
        members.add(p)
        scope = areas(body)
        original = body.replace("重光里、", "重光里")
        if junior:
            members.add(junior)
            add(page, original, [junior], scope)
        if primary in ("嵵裡", "五德"):
            add(page, original, [p], scope[:-1])
            add(page, original, [p], scope[-1:], unknown="井垵里同列五德與嵵裡兩校，未分鄰或明列原學區優先校")
        else:
            add(page, original, [p], scope)

    for n, p in [(5, "馬公"), (6, "中正"), (8, "中興"), (9, "文澳")]:
        pair(n, "馬公國中", p)
    for n, p, body in [(18, "馬公", None), (19, "中正", lines[19]+lines[21]), (23, "中興", None),
                       (24, "文光", lines[24]+"、"+lines[26])]:
        pair(n, "文光國中", p, body)
    for n, p in [(30, "石泉"), (31, "中山"), (33, "興仁"), (34, "東衛")]:
        pair(n, "中正國中", p)
    if "前寮里為石泉國小、中山國小自由學區" not in makun or "馬公市桶盤里。" not in makun:
        raise ValueError("馬公市自由學區條款有異動")
    add(1, lines[32], ["中正國中"], areas("前寮里"))
    add(1, lines[32].removeprefix("中正國中"), ["石泉國小", "中山國小"], areas("前寮里"))
    pair(37, "中正國中虎井分部", "馬公國小虎井分班")
    for n, p in [(41, "山水"), (42, "風櫃"), (44, "五德"), (46, "嵵裡")]:
        pair(n, "澎南國中", p)
    for text, village, numbers, partner in [
        (lines[10], "東文里", [[11, 15]], "石泉"),
        (lines[11]+lines[12], "西文里", [11, 12, 17, 18, 20, 24], "中興"),
        (lines[13], "西文里", [21, 22, 23], "石泉"),
        (lines[14], "東文里", [16, 17, 18], "中山"),
        (lines[15]+lines[16], "案山里", [14, 15], "中山"),
    ]:
        if text not in makun:
            raise ValueError(text)
        add(1, text+lines[17], ["文澳國小", partner+"國小"], [(village, numbers)])
    road = lines[27].split("註：")[1]+lines[28].removeprefix("自由學區")
    if road not in makun:
        raise ValueError(road)
    add(1, "原(文光國中、馬公國中)自由學區註："+road, ["馬公國中", "文光國中"],
        areas("陽明里、光復里"), unknown=road+"依六路門牌落點與里界圈列陽明、光復兩里待核對，無法依門牌確定路側。")

    juniors = [k for k, s in schools.items() if s["level"] == "junior"]
    pair(49, "湖西國中", "湖西", lines[49]+lines[51])
    for n, p in [(52, "西溪"), (53, "龍門"), (54, "隘門"), (55, "成功")]:
        pair(n, "湖西國中", p)
    pair(56, "", "沙港", lines[56].removeprefix("湖西國中志清分班沙港"))
    note("湖西國中", 2, lines[56], ["歷史說明", "過渡規定"])
    note("湖西國中", 34, history, ["歷史說明"], "bulletin.pdf")
    add(2, lines[57], juniors, areas(lines[57].removeprefix("全縣國中自由學區")), label="全縣國中自由學區")
    for n, p in [(60, "中屯"), (61, "講美"), (63, "赤崁"), (65, "後寮")]:
        pair(n, "白沙國中", p)
    pair(66, "鳥嶼國中", "鳥嶼")
    pair(67, "吉貝國中", "吉貝")
    experiment = lines[70]+lines[71]+lines[73]+lines[74]
    add(2, experiment, ["合橫國小"], [("", [])], optional=True, label="合橫國小（112–115學年度實驗教育）")
    groups[82] = {"合橫國小"}
    for n, p in [(75, "大池"), (76, "池東"), (78, "內垵"), (79, "外垵")]:
        pair(n, "西嶼國中", p)
    west = areas("合界村、橫礁村、竹灣村、小門村")
    add(2, lines[80]+lines[81], sorted(groups[82]-{"西嶼國中"}), west, label="西嶼鄉國小自由學區")
    add(2, experiment, ["合橫國小"], west[:2])
    add(2, lines[80]+lines[81], ["西嶼國中"], west)
    for statement in entries["西嶼國中"]["statements"][-4:]:
        statement["scopeInference"] = "西嶼國中欄跨全鄉，四村自由學區註明僅國小適用。"
    pair(84, "望安國中", "望安")
    pair(85, "將澳國中", "將軍")
    pair(86, "", "花嶼", lines[86].removeprefix("全縣國中自由學區花嶼"))
    add(2, lines[86], juniors, areas("花嶼村"), label="全縣國中自由學區")
    pair(89, "七美國中", "七美")
    pair(91, "七美國中", "雙湖")
    # 共同自由學區是有餘額時的選項。全縣 optional 會誤把其他鄉市納入。
    for n, owners in groups.items():
        text = lines[n]+lines[n+1]
        if text != lines[39]+lines[40] or (n <= 47 and text not in makun):
            raise ValueError(text)
        for owner in sorted(owners):
            note(owner, 1 if n <= 47 else 2 if n < 89 else 3, text, ["總量管制"])
            entries[owner]["notes"][-1]["groupSchools"] = sorted(owners)
    # 末列未寫「全縣」且未列校名，與第 2 頁兩處明寫全縣的條款分開。
    islands = lines[97]+lines[96]+lines[98]
    # 合併列沒有指定學校，按鄉市及學級掛在當地首列，判讀的候選集合留空。
    for primary, junior, names in [
        ("馬公國小", "馬公國中", "桶盤里"),
        ("中屯國小", "白沙國中", "員貝村、大倉村"),
        ("望安國小", "望安國中", "東嶼坪、西嶼坪、東吉村"),
    ]:
        for owner in (primary, junior):
            add(3, islands, [owner], areas(names), unspecified=True,
                unknown="國中、國小自由學區未列適用學校及地域範圍", label="自由學區（公告未列適用學校）")

    if len(entries) != 49 or not all(e["statements"] for e in entries.values()):
        raise ValueError("學校或分班列異動")

    def output(filename, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2)+"\n").encode()
        file = folder / filename
        if args.check:
            if file.read_bytes() != content:
                raise ValueError(f"{filename} differs")
        else:
            folder.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content)
        return dict(file=filename, sha256=digest(content))

    attachments = [dict(filename=f, url=url, sha256=sha, date=date, downloadDate=DOWNLOAD, license=LICENSE)
                   for f, url, date, sha in ATTACHMENTS]
    attachments[1].update(academicYear=115, regionCode="10016010", originalDate="2025-12-23",
                          name="115學年度澎湖縣馬公市各國中小學學區劃分表（府教國字第11409159932號函）")
    announcement = dict(id="penghu-current-20250206", authority="澎湖縣政府教育處", countyCode="10016",
                        academicYear=115, academicYearUnlabelled=True, date="2025-02-06",
                        name="澎湖縣各國中小學學區劃分表", license=LICENSE, url=PAGE, fileUrl=PDF,
                        filename="districts.pdf", sha256=PDF_SHA, pages=3, downloadDate=DOWNLOAD,
                        regions=list(towns.values()), attachments=attachments)
    ids = [e["rowId"] for e in entries.values()]
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=MOE_SHA),
                  directorySources=snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=data["sources"]["villages"], villageNames=list(villages.values()),
                  nameMappings=mappings, entries=list(entries.values()), announcementGaps=[])
    output("rules.json", result)
    print(len(ids), "rows", len(fragments), "fragments", sum(len(e["statements"]) for e in entries.values()), "statements")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", type=Path, default=RAW)
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
