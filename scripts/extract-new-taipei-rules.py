"""以鎖定的 PDF 表格與市府 CSV 交叉核銷。python3 -I，重取表格需 PyMuPDF。"""

import argparse
import csv
import gzip
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--data-root", type=Path, default=ROOT / "data")
parser.add_argument(
    "--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw"
)
parser.add_argument("--check", action="store_true")
parser.add_argument("--extract-pdf", action="store_true")
args = parser.parse_args()
dest = args.data_root / "district-rules/new-taipei-city-115"
dest.mkdir(parents=True, exist_ok=True)
raw = args.raw / "new-taipei-rules115"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def output(name, obj):
    b = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
    if args.check:
        if (dest / name).read_bytes() != b:
            raise ValueError(name)
    else:
        (dest / name).write_bytes(b)
    return dict(file=name, sha256=sha(b))


def norm(s):
    return unicodedata.normalize("NFKC", re.sub(r"\s", "", s or ""))


sources = {}
for file, checksum, url, date in [
    (
        "p.pdf",
        "46077c85b460411301d4b849524a488150c80453af03fe4443de3fe4efa4ba68",
        "https://www.ntpc.gov.tw/uploaddowndoc?dis=anounce&file=anounce%2F202605141528270.pdf&filedisplay=x.pdf&flag=doc",
        "2026-05-14",
    ),
    (
        "j.pdf",
        "64db88b93d5c91e2e8f590697b3978a094d05f5609b740f396fb0d717d3a0dba",
        "https://www.banqiao.ntpc.gov.tw/userfiles/3010500/files/20260709-01.pdf",
        "2026-07-08",
    ),
    (
        "p.csv",
        "83f380d5ffd1d04ba628f1c4d9280ffca3bdf339a6c78f6dc50c91acee251f69",
        "https://data.ntpc.gov.tw/api/datasets/c8a74727-102f-49ee-94df-0b3116edff5e/csv/file",
        "115學年",
    ),
    (
        "j.csv",
        "67abfc0a57438cf9bcae51ad3561f6ebdbd151189d3c65c22200e96e1e64a3a0",
        "https://data.ntpc.gov.tw/api/datasets/3170b117-f14b-4675-8bd8-3406da91a888/csv/file",
        "115學年",
    ),
]:
    if sha((raw / file).read_bytes()) != checksum:
        raise ValueError(file)
    sources[file] = dict(
        filename=file,
        url=url,
        date=date,
        sha256=checksum,
        downloadDate="2026-12-14",
        cacheDirectory=raw.name,
        license="政府資料開放授權條款-第1版"
        if file.endswith("csv")
        else "政府公告，附件未另載授權",
    )
sources["p.pdf"]["dateBasis"] = "115年5月修正，日取自市府檔案時間戳"
sources["j.pdf"]["documentNumber"] = "新北教中字第1151295478號函"
for t in "pj":
    sources[t + ".csv"]["catalogUrl"] = (
        sources[t + ".csv"]["url"].replace("/api/", "/").removesuffix("/csv/file")
    )
if args.extract_pdf:
    import pymupdf

    tables = {}
    for t in "pj":
        with pymupdf.open(raw / (t + ".pdf")) as doc:
            tables[t] = [[tab.extract() for tab in p.find_tables().tables] for p in doc]
    output("tables.json", tables)
if (
    sha((dest / "tables.json").read_bytes())
    != "9a84cb76f0ea5d701b3b01088287e5d0197a52772ef0376fa43902fbe0a3f010"
):
    raise ValueError("公告表格轉寫 SHA-256 不符")
tables = json.loads((dest / "tables.json").read_bytes())
moe = args.data_root / "school-directory/moe-115/snapshot.json"
if (
    sha(moe.read_bytes())
    != "f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae"
):
    raise ValueError("教育部名錄 SHA-256 不符")
directory = json.loads(moe.read_bytes())
with gzip.open(ROOT / "data/administration/input.json.gz") as f:
    admin = json.load(f)
areas = {
    x["name"]: x["code"]
    for x in admin["regions"]
    if x["countyCode"] == "65000"
    or x["name"] in ("南港區", "八德區")
    and x["countyCode"] in ("63000", "68000")
}
villages = {
    (x["code"][:8], x["name"]): x["code"]
    for x in admin["villages"]
    if x["code"][:8] in areas.values() and x["name"]
}
names = {v: k[1] for k, v in villages.items()}
school_data = {}


def key(name):
    return (
        name.replace("自由學區", "")
        .replace("賢孝校區", "賢孝")
        .split("區")[-1][:2]
        .replace("鳯鳴", "鳳鳴")
    )


def school(t, name, county="65000"):
    choices = [
        s
        for s in directory["schools"]
        if s["countyCode"] == county
        and s["level"][0] == t
        and s["name"].startswith("市立" + key(name))
    ]
    if len(choices) != 1:
        raise ValueError((t, name, len(choices)))
    s = choices[0]
    code = s["code"]
    school_data[t, code] = dict(
        s,
        shortName=s["name"][2:],
        regionCode=next(
            x["code"]
            for x in admin["regions"]
            if x["countyCode"] == county and x["name"] in s["address"]
        ),
    )
    return code


def pdf_rows(t):
    rows = []
    for page, tabs in enumerate(tables[t][: 82 if t == "p" else 29], 1):
        for tab in tabs:
            for row in tab:
                name, base, free, *notes = [re.sub(r"\s", "", v or "") for v in row]
                if name == "學校名稱" or row[0] is None:
                    continue
                if name:
                    rows.append([page, name, base, free, notes[0], "".join(notes[1:])])
                else:
                    for j, x in enumerate(
                        [base, free, notes[0], "".join(notes[1:])], 2
                    ):
                        rows[-1][j] += x
    rows = [[*r[:4], "\n".join(filter(None, r[4:]))] for r in rows]
    # 第13頁萬里另表，無法由格線讀取。
    if t == "j":
        rows.append(
            [
                13,
                "萬里國中",
                "萬里、龜吼、野柳、中幅、北基、崁腳、溪底、雙興(除9鄰)等里",
                "大鵬、磺潭、雙興(9鄰)等里(金山高中國中部、萬里國中自由學區)",
                "",
            ]
        )
    return rows


def csv_rows(t):
    with (raw / (t + ".csv")).open(encoding="utf-8-sig", newline="") as f:
        return [
            [r[k] for k in ("district", "sname", "pzoon", "fzoon", "mark")]
            for r in csv.DictReader(f, strict=True)
        ]


aliases = {
    "崁腳里": "崁脚里",
    "峰廷里": "峯廷里",
    "公館里": "公舘里",
    "瓦磘里": "瓦[磘]里",
    "灰磘里": "灰[磘]里",
    "濓洞里": "濂洞里",
    "濓新里": "濂新里",
    "獇寮里": "[獇]寮里",
    "五峰里": "五峯里",
    "爪峰里": "爪峯里",
    "更尞里": "更寮里",
    "永館里": "永舘里",
}
mappings = {}


def village(area, v):
    real = aliases.get(v, v) if (areas[area], v) not in villages else v
    code = villages.get((areas[area], real))
    if not code:
        options = [
            (a, k)
            for a, k in areas.items()
            if (k, real) in villages and k.startswith("65")
        ]
        if len(options) != 1:
            raise ValueError((area, v, options))
        code = villages[options[0][1], real]
    if real != v:
        mappings[code, v] = dict(
            regionCode=code[:8],
            sourceName=v,
            villageCode=code,
            reason="依同區公告及官方里界核對異體字。",
        )
    return code


def parse_area(text, area):
    text = (
        text.replace("宜安里永和區", "宜安里、永和區")
        .replace("11-14、21-25鄰、中誠里5鄰)", "11-14、21-25鄰)、中誠里5鄰")
        .replace("中正里正義街", "中正里(正義街)")
        .replace("大發里6鄰福德一路177巷", "大發里(6鄰福德一路177巷)")
        .replace("崁頂里10鄰(新市六路一段以南)", "崁頂里(10鄰新市六路一段以南)")
    )
    text = re.sub(r"里([0-9-]+鄰)\)", r"里(\1)", text)
    if "平和、延壽、延祿" in text:
        area = "土城區"
    if "大鵬、磺潭" in text:
        area = "萬里區"
    if "新生里(15-18鄰)" in text:
        area = "永和區"
    text = (
        text.replace("三峽文化部落", "三峽區")
        .replace("臺北市", "")
        .replace("桃園市", "")
        .replace("自由學區", "")
        .replace("等里", "")
        .replace("等里", "")
        .strip("。、")
    )
    text = re.sub("[一二三四五六七八九十]+、", "、", text).strip("、")
    if text.startswith("全區"):
        for (a, v), k in villages.items():
            if a == areas[area]:
                yield k, v, "1-12" if v == "和美里" and "除和美" in text else ""
        return
    text = text.replace("里中興路三段所屬", "里(中興路三段所屬)").replace(
        "6鄰【福德1路177巷除外】", "6鄰福德1路177巷除外"
    )
    while text:
        if text[:3] in areas:
            area, text = text[:3], text[3:]
        m = re.match(
            r"([^、(\d]{2,3}?)里?(?:\(([^)]*)\)|([第\d][\d、~\-至第]*鄰))?(?:、|$)",
            text,
        )
        if not m:
            raise ValueError(text)
        v = m[1] + "里"
        yield village(area, v), v, m[2] or m[3] or ""
        text = text[m.end() :]


def choices(t, text):
    county = "65000"
    out = set()
    for name in (
        text.replace("福營與新泰", "福營、新泰")
        .replace("、竹圍國小自強分校", "")
        .split("、")
    ):
        if "桃園市" in name:
            county = "68000"
        if "臺北市" in name:
            county = "63000"
        name = name.replace("桃園市", "").replace("臺北市", "")
        out.add(school(t, name, county))
    return tuple(sorted(out))


references = []


def parse_free(t, text):
    text = text.replace("國中新埔國中", "新埔國中").replace(
        "土庫里(石碇、和平、深坑區深坑國小自由學區)",
        "土庫里【石碇、和平、深坑區深坑國小自由學區】",
    )
    text = re.sub(
        r",?(?:[一五]、)?(?:安慶里|六合里\(1-10鄰\))有兄[姊姐]在修德國小就讀者,可選擇修德國小就讀。?",
        "",
        text,
    )
    if t == "j" and text.endswith("自由學區"):
        text += ")"
    # 以其他學校的基本學區為範圍，依基本欄再展開。
    for ref in re.findall(
        r"[一二三四五]、([^()【】]*?各里)(?:\([^()]*?自由學區\))?", text
    ):
        yield "@" + ref, None
    text = re.sub(r"[一二三四五]、[^()【】]*?各里(?:\([^()]*?自由學區\))?", "", text)
    text = text.replace("【福德1路177巷除外】", "福德1路177巷除外").strip("。")
    if "因地理環境特殊" in text:
        yield "六股里6鄰", "金山、三和"
        return
    pat = r"([^【】]+)【([^】]+)】" if t == "p" else r"(.+?)\(([^()]*?自由學區)\)"
    while text:
        m = re.match(pat, text)
        if not m:
            raise ValueError(text)
        yield m[1], m[2]
        text = text[m.end() :].strip("。")


fragments = []
entries = {}
issues = set()
ruleset = defaultdict(list)


def addrow(t, index, page, area, name, fields, source, active=True):
    area = norm(area)
    name = norm(name)
    code = school(t, name)
    rowid = t.upper() + ":" + code + (":branch" if "賢孝" in name else "")
    e = entries.setdefault(
        rowid,
        dict(
            rowId=rowid,
            sourceRowId=[],
            schoolCode=code,
            level={"p": "primary", "j": "junior"}[t],
            regionCode=school_data[t, code]["regionCode"],
            statements=[],
            notes=[],
            omitted=[],
        ),
    )
    if "賢孝" in name:
        e["branchName"] = "賢孝校區"
    ref = f"{source}{index}"
    e["sourceRowId"].append(ref + " " + name)
    for col, rawtext in zip(("base", "free", "notes"), fields):
        if not rawtext.strip():
            continue
        fid = f"{rowid}:{ref}:{col}"
        f = dict(
            id=fid,
            rowId=rowid,
            column=col,
            page=page,
            sourceText=rawtext,
            filename=t + "." + source,
        )
        fragments.append(f)
        if not active:
            e["omitted"].append(
                dict(
                    fragmentIds=[fid],
                    reason="第26至29頁另有7月1日起實施表，保留原表供追溯。",
                )
            )
            continue
        text = norm(rawtext)
        if col == "notes":
            tags = [
                tag
                for word, tag in [
                    ("額滿", "總量管制"),
                    ("缺額", "總量管制"),
                    ("名為限", "總量管制"),
                    ("里辦公處證明", "過渡規定"),
                    ("實驗", "實驗教育"),
                    ("年級", "年級限定"),
                    ("新生", "新生限定"),
                    ("學年度", "有效期間"),
                    ("調整", "過渡規定"),
                    ("兄", "過渡規定"),
                ]
                if word in text
            ] or ["歷史說明"]
            e["notes"].append(
                dict(
                    fragmentIds=[fid],
                    sourceText=rawtext,
                    page=page,
                    tags=list(dict.fromkeys(tags)),
                )
            )
            continue
        try:
            for scope, label in (
                [(text, None)] if col == "base" else parse_free(t, text)
            ):
                try:
                    if scope.startswith("@"):
                        references.append((f, scope[1:]))
                        continue
                    schools = choices(t, label) if label else (code,)
                    if code not in schools:
                        issues.add((t, index, "owner", name, label))
                    for v, sourceName, cond in parse_area(scope, area):
                        ruleset[t, v].append((f, schools, sourceName, cond))
                except (ValueError, StopIteration) as ex:
                    issues.add((t, index, col, str(ex), scope))
        except ValueError as ex:
            issues.add((t, index, col, str(ex)))


for t in "pj":
    pdf = pdf_rows(t)
    rows = csv_rows(t)
    pages = {}
    for i, (page, name, *fields) in enumerate(pdf):
        if t == "p":
            idx = i + 1 if 141 <= i < 154 else 141 if i == 154 else i
        else:
            idx = next(
                n
                for n, x in enumerate(rows)
                if key(x[1]) == key(name) and ("賢孝" in name) == ("賢孝" in x[1])
            )
        area = rows[idx][0]
        if t == "p" and idx in [24, 74]:
            area = "板橋區" if idx == 24 else "中和區"
        if t == "j" and i == 22:
            area = "三峽區"
        active = not (
            t == "j" and page < 26 and idx in [32, 34, 51, 52, 53, 42, 43, 44, 45]
        )
        if active:
            pages[idx] = page
        addrow(t, i + 1, page, area, name, fields, "pdf", active)
        if name == "永和國中福和國中":
            pages[20] = page
            addrow(t, i + 1, page, area, "福和國中", fields, "pdf")
    for i, (area, name, *fields) in enumerate(rows):
        if t == "p" and i in [24, 74]:
            area = "板橋區" if i == 24 else "中和區"
        addrow(t, i + 1, pages[i], area, name, fields, "csv")
if issues:
    raise ValueError(sorted(issues))


def owner(f):
    return entries[f["rowId"]]["schoolCode"]


def short(t, code):
    return school_data[t, code]["shortName"]


def label(t, schools):
    return "、".join(short(t, c) for c in schools) + (
        "自由學區" if len(schools) > 1 else ""
    )


def emit(t, fs, schools, scope, condition=None, role="primary", summary=None):
    fs = sorted(fs, key=lambda x: x["filename"])
    e = entries[fs[0]["rowId"]]
    s = dict(
        id=e["rowId"] + ":" + str(len(e["statements"]) + 1),
        fragmentIds=[x["id"] for x in fs],
        scope=scope,
        role=role,
        page=fs[0]["page"],
        sourceText="\n".join(dict.fromkeys(x["sourceText"] for x in fs)),
        schools=list(schools),
        label=label(t, schools),
    )
    if condition:
        s["condition"] = condition
    if summary:
        s["summary"] = summary
    if any(
        school_data[t, c]["countyCode"] != "65000" for c in schools
    ) or not scope.get("regionCode", "65").startswith("65"):
        s["crossCounty"] = dict(sourceText=s["sourceText"])
    e["statements"].append(s)
    return s


def make_scope(v, name, ns=None):
    scope = dict(regionCode=v[:8], villageCode=v, sourceName=name, kind="village")
    if ns is not None:
        scope.update(kind="neighborhoods", neighborhoods=sorted(ns))
    return scope


# 涉及全市自由學區的國小名冊為公告末兩頁，國中見備註。
for page, tab in enumerate(tables["p"][82:], 83):
    for row in tab[0][1:]:
        code = school("p", norm(row[3]))
        rid = "P:" + code
        f = dict(
            id=rid + ":appendix:" + row[0],
            rowId=rid,
            column="appendix",
            page=page,
            sourceText="全市自由學區學校一覽表 " + "".join(x or "" for x in row),
            filename="p.pdf",
        )
        fragments.append(f)
        emit("p", [f], [code], dict(kind="county", countyCode="65000"), role="optional")
for f in fragments:
    if (
        f["filename"] == "j.pdf"
        and f["column"] == "notes"
        and "全市自由學區" in f["sourceText"]
    ):
        e = entries[f["rowId"]]
        e["notes"] = [n for n in e["notes"] if f["id"] not in n["fragmentIds"]]
        emit(
            "j",
            [f],
            [owner(f)],
            dict(kind="county", countyCode="65000"),
            role="optional",
        )["noteTags"] = ["有效期間"]


def decode(cond):
    c = (
        cond.replace("及貴子路67巷", "")
        .replace("部分", "")
        .replace("至", "-")
        .replace("~", "-")
    )
    c = re.sub(
        r"中華路以[東西]|,車子路以南.*|新市六路一段以南|新興街84-90號15樓雙號除外|福德[一1]路177巷(?:除外)?",
        "",
        c,
    )
    if "新興街" in c:
        c = c.replace("、5鄰新興街84-90號15樓雙號", "")
    if "三民路" in c:
        return (set(), False) if "除" in c else ({8}, False)
    if not re.search("[0-9]", c):
        return set(), False
    nums = set()
    for piece in re.sub("[第鄰除外]", "", c).split("、"):
        bounds = list(map(int, piece.split("-")))
        nums.update(range(bounds[0], bounds[-1] + 1))
    return nums, "除" in c


for f, ref in references:
    if ref == "中和區各里":
        emit(
            "j",
            [f],
            [owner(f)],
            dict(kind="region", regionCode=areas["中和區"]),
            role="optional",
        )
        continue
    targets = {school("j", s) for s in ["中山", "中正", "清水", "樹林"] if s in ref}
    for (t, v), records in ruleset.items():
        if t != "j":
            continue
        for g, schools, src, c in list(records):
            if (
                g["column"] == "base"
                and owner(g) in targets
                and f["filename"] == g["filename"]
            ):
                if key(short("j", owner(f))) in ["清水", "中正", "重慶"]:
                    ruleset[t, v].append(
                        (f, tuple(sorted([owner(g), school("j", "重慶")])), src, c)
                    )
                else:
                    ns, exclude = decode(c)
                    if exclude:
                        raise ValueError(c)
                    emit(
                        "j",
                        [f],
                        [owner(f)],
                        make_scope(v, src, ns or None),
                        role="optional",
                    )


def unknown(text):
    return dict(kind="unknown", text=text)


def number(street, a, b, parity=None, lane=""):
    return dict(
        kind="range",
        field="number",
        street=street,
        lane=lane,
        **{"from": a, "to": b},
        **({"parity": parity} if parity else {}),
    )


def conditions(t, v, n, c, schools):
    if (
        t == "j"
        and v[:8] == areas["永和區"]
        and any(key(short(t, s)) in ("永和", "福和") for s in schools)
    ):
        return [unknown("身分證尾數單號永和、雙號福和，另須確認在學兄姊及入學方案")]
    if "幸福路" in c:
        if "除" in c:
            return [None]
        return [
            dict(kind="parity", street="幸福路", field="number", lane="", parity="odd"),
            dict(kind="parity", street="幸福路", field="lane", parity="odd"),
        ]
    if "三泰路" in c:
        return [unknown(c)] if n not in [7, 8] else []
    if "車子路" in c and "除外" in c:
        return [unknown(c)]
    if "三民路" in c and "除" not in c:
        return [number("三民路", 96, 106)]
    if c == "正義街" or "中興路三段" in c:
        return [
            dict(
                kind="range",
                field="number",
                street=c.removesuffix("所屬"),
                **{"from": 0, "to": 9007199254740991},
            )
        ]
    if "中興北街" in c:
        return [unknown("中興北街臨近新莊區化成路")]
    if "部分24" in c and n in [24, 25]:
        if key(short(t, schools[0])) == "林口":
            if n == 24:
                return [
                    number("中正路", 1, 1, lane="514巷"),
                    number("文化一路二段", 36, 92, "even"),
                    number("信義路", 57, 59, "odd"),
                ]
            return [
                number("中正路", 1, 11, "odd", "476巷"),
                number("中正路", 478, 512, "even"),
            ]
        if n == 24:
            return [
                number("中正路", 15, 31, "odd", "514巷"),
                number("信義路", 53, 55, "odd"),
            ]
        return [dict(kind="addresses", addresses=alley_addresses)]
    if "福德" in c and n == 6:
        return [unknown(c)]
    return [None]


# 既有 range 不分弄，逐筆核對巷、弄及號後改列完整門牌。
alley_addresses = []
with gzip.open(args.data_root / "regions/65000170/input.json.gz") as f:
    for a in json.load(f)["addresses"]:
        if (
            a["village"] == "文湖里"
            and int(a["neighborhood"]) == 25
            and a["street"] == "中正路"
            and norm(a["lane"]) == "514巷"
        ):
            alley = norm(a["alley"])
            if (
                1
                <= int(re.match(r"\d+", norm(a["number"]))[0])
                <= {"4弄": 4, "6弄": 9}[alley]
            ):
                alley_addresses.append(
                    norm(
                        "".join(
                            a[k]
                            for k in ["street", "locality", "lane", "alley", "number"]
                        )
                    )
                )
alley_addresses = sorted(set(alley_addresses))
diffs = []


# 把所有來源所列鄰號切成判讀相同的組，未列鄰號保留整里或排除語義。
def partition(t, v, records):
    indexed = []
    for f, schools, src, c in records:
        nums, exclude = decode(c)
        indexed.append((f, schools, src, c, nums, exclude))
    explicit = set().union(*(r[4] for r in indexed))

    groups = defaultdict(set)
    for n in [None, *sorted(explicit)]:
        applies = [r for r in indexed if not r[4] or (n in r[4]) != r[5]]
        if not applies:
            continue
        answers = []
        for ext in ("pdf", "csv"):
            opts = {r[1] for r in applies if r[0]["filename"].endswith(ext)}
            answers.append(
                {
                    s
                    for s in opts
                    if not any(len(s) == 1 and set(s) < set(x) for x in opts)
                }
            )
        difference = answers[0] != answers[1]
        if difference:
            diffs.append(
                dict(
                    level=t,
                    villageCode=v,
                    village=names[v],
                    number=n,
                    exclude=sorted(explicit) if n is None else [],
                    pdf=sorted(answers[0]),
                    csv=sorted(answers[1]),
                )
            )
        for f, schools, src, c, _, _ in applies:
            for cond in conditions(t, v, n, c, schools):
                if difference:
                    cond = unknown(
                        (
                            "公告 PDF"
                            if f["filename"].endswith("pdf")
                            else "開放資料 CSV"
                        )
                        + "（兩來源里鄰或學校不一致）"
                        + ("，" + c if "以南" in c else "")
                    )
                groups[
                    (
                        f["rowId"],
                        src,
                        schools,
                        json.dumps(cond, ensure_ascii=False),
                        n is None,
                        n,
                    )
                ].add(f["id"])
        if t == "j" and v == "65000100010" and n == 5:
            for f, schools, src, c, _, _ in indexed:
                if "新興街" in c and "除外" not in c:
                    cond = dict(
                        kind="addresses",
                        addresses=[f"新興街{x}號十五樓" for x in [84, 86, 88, 90]],
                    )
                    groups[(f["rowId"], src, schools, json.dumps(cond), False, n)].add(
                        f["id"]
                    )
    merged = defaultdict(set)
    for (rid, src, schools, cond, other, n), ids in groups.items():
        merged[(rid, src, schools, cond, tuple(sorted(ids)), other)].add(n)
    for (rid, src, schools, cond, ids, other), numbers in merged.items():
        scope = make_scope(v, src)
        if None in numbers:
            missing = explicit - numbers
            if missing:
                scope.update(kind="neighborhoods", exclude=sorted(missing))
        else:
            scope.update(kind="neighborhoods", neighborhoods=sorted(numbers))
        emit(t, [by_id[i] for i in ids], schools, scope, json.loads(cond))


by_id = {f["id"]: f for f in fragments}
for (t, v), recs in ruleset.items():
    partition(t, v, recs)


def extra(t, name, area, ranges, reason, schools=None, field="notes", role="primary"):
    code = school(t, name)
    rid = t.upper() + ":" + code
    f = next(
        f
        for f in fragments
        if f["rowId"] == rid
        and f["column"] == field
        and f["filename"].endswith("pdf")
        and not any(f["id"] in o["fragmentIds"] for o in entries[rid]["omitted"])
    )
    notes = entries[rid]["notes"]
    tags = next((n["tags"] for n in notes if f["id"] in n["fragmentIds"]), ["過渡規定"])
    notes[:] = [n for n in notes if f["id"] not in n["fragmentIds"]]
    for v, ns in ranges:
        scope = (
            make_scope(village(area, v), v, ns)
            if v
            else dict(kind="region", regionCode=areas[area])
        )
        s = emit(
            t,
            [f],
            sorted(school(t, x) for x in schools) if schools else [code],
            scope,
            unknown(reason) if reason else None,
            role,
        )
        s["noteTags"] = tags


for name, area in [("興穀", "三重區"), ("三光", "三重區"), ("國泰", "新莊區")]:
    extra("p", name, area, [(None, None)], None, role="optional")
# 兄姊隨讀、里辦公處證明及永和報到後的缺額申請留在原校備註。
# 修德的隨讀與自由學區共用片段，透過既有陳述保留附註。
xiude = entries["P:" + school("p", "修德")]
for statement in xiude["statements"]:
    if "有兄姊在修德國小就讀者" in statement["sourceText"]:
        statement["noteTags"] = ["過渡規定"]
        break

extra(
    "p",
    "育英",
    "淡水區",
    [("新崁里", [15, 16, 17]), ("崁頂里", [13, 16, 17])],
    "原崁頂里設籍及分里過渡至120學年度",
)
extra(
    "p",
    "淡海",
    "淡水區",
    [("新崁里", [15, 16, 17]), ("崁頂里", [13, 16])],
    "原崁頂里設籍及分里過渡至120學年度",
)
extra(
    "p",
    "新市",
    "淡水區",
    [("新市里", [10]), ("新春里", [13])],
    "公司田溪南北及分里過渡至120學年度",
    ["新市", "新興"],
)
extra(
    "p",
    "育英",
    "淡水區",
    [("新崁里", [15])],
    "原崁頂里17鄰，分里過渡至120學年度",
    ["新市", "育英"],
)
extra(
    "j",
    "正德",
    "淡水區",
    [("新春里", [13])],
    "原崁頂里3鄰公司田溪以南，過渡至117學年度",
)
extra(
    "j", "正德", "淡水區", [("沙崙里", [8])], "113年9月1日以前出生者", ["淡水", "正德"]
)

# 光復同一備註另列無須兄姊在學即可選讀的板橋範圍。
guangfu = school("p", "光復")
base_scopes = defaultdict(set)
for e in entries.values():
    if e["level"] != "primary":
        continue
    for s in e["statements"]:
        scope = s["scope"]
        if (
            s["role"] == "primary"
            and scope.get("regionCode") == areas["板橋區"]
            and "villageCode" in scope
            and not s.get("condition")
        ):
            base_scopes[json.dumps(scope, sort_keys=True)].update(s["schools"])
ranges = []
for k, allowed in base_scopes.items():
    scope = json.loads(k)
    if guangfu not in allowed and (
        scope["sourceName"] == "宏翠里"
        or any(key(short("p", c)) in ["海山", "莒光", "埔墘"] for c in allowed)
    ):
        ranges.append(scope)
entry = entries["P:" + guangfu]
fragment = next(
    f for f in fragments
    if f["rowId"] == entry["rowId"] and f["column"] == "notes" and f["filename"] == "p.pdf"
)
entry["notes"] = [n for n in entry["notes"] if fragment["id"] not in n["fragmentIds"]]
for scope in ranges:
    emit("p", [fragment], [guangfu], scope, role="optional")["noteTags"] = ["過渡規定"]
# 車子路以南無法由門牌確認，保留達觀選項。
extra("j", "達觀", "新店區", [("德安里", range(1, 18))], "車子路以南", field="base")
gaps = []
for t, v, nums, pages, count in [
    ("p", "65000030025", [49], [23, 25], 91),
    ("p", "65000110021", [90], [33, 34, 35], 11),
    ("p", "65000170008", [31], [80, 81], 1),
    ("p", "65000170007", [24, 25], [81, 82], 7),
    ("j", "65000170007", [24, 25], [29], 7),
    ("j", "65000100010", [17], [27, 28], 1),
]:
    gaps.append(
        dict(
            id=t + "-" + v,
            scope=make_scope(v, names[v], nums),
            pages=pages,
            level="primary" if t == "p" else "junior",
            reason=f"{names[v]}第{'、'.join(map(str, nums))}鄰未見於現行表及市府 CSV 所列鄰別。",
            expectedRecords=count,
        )
    )
statements = [(e, s) for e in entries.values() for s in e["statements"]]


def signature(e, s):
    return json.dumps(
        [e["level"], s["scope"], s["schools"], s.get("condition")], sort_keys=True
    )


# 省略對列只限已核對的跨市、單方 CSV、條件式備註及和美里鼻頭分部。
reviewed_unpaired = {
    "P:014603:19",  # 聯翠里 CSV 另列兩校
    "P:014713:11", "P:014817:9", "P:014817:10", "P:014817:11",  # 淡水分里過渡
    "P:013603:5", "P:013603:6", "P:013603:8",  # 淡海 CSV
    "J:014546:13", "J:014566:26",  # 和美里、沙崙里
}
paired = defaultdict(set)
for e, s in statements:
    paired[signature(e, s)].add(e["schoolCode"])
for e, s in statements:
    if len(s["schools"]) > 1 and set(s["schools"]) - paired[signature(e, s)]:
        if not s.get("crossCounty") and s["id"] not in reviewed_unpaired:
            raise ValueError(f"新出現的缺對列需核對 {s['id']}")
        s["unpaired"] = dict(
            page=s["page"],
            reason="跨縣市學校或對列範圍、條件不完全相同，保留本列名單。",
        )
used = {
    i
    for e in entries.values()
    for key1 in ["statements", "notes", "omitted"]
    for item in e[key1]
    for i in item["fragmentIds"]
}
for f in fragments:
    if f["id"] not in used:
        raise ValueError(("未核銷來源", f))
if len(fragments) != len(used) or len(fragments) != 1450 or len(entries) != 293:
    raise ValueError("來源片段或校區列數不同，請重新核對公告")
for e in entries.values():
    e["sourceRowId"] = "／".join(e["sourceRowId"])
ids = list(entries)
announcement = dict(
    sources["j.pdf"],
    id="new-taipei-city-115-20260708",
    authority="新北市政府教育局",
    countyCode="65000",
    academicYear=115,
    name="新北市115學年度各公立國民中小學學區一覽表",
    originalDate="2026-01-28",
    fileUrl=sources["j.pdf"]["url"],
    url="https://www.tamsui.ris.ca.ntpc.gov.tw/Site/Knowledge?wnd_id=300",
    regions=sorted(c for c in areas.values() if c.startswith("65")),
    attachments=[s for k, s in sources.items() if k != "j.pdf"],
)
rules = dict(
    formatVersion=1,
    announcement=announcement,
    complete=len(used) == len(fragments),
    transcribedRows=ids,
    rowInventory=output("row-ids.json", ids),
    fragmentInventory=output("source-fragments.json", fragments),
    schoolDirectory=dict(
        file="../../school-directory/moe-115/snapshot.json",
        sha256=sha(moe.read_bytes()),
    ),
    directorySources=directory["sources"]["directories"],
    directory=list(school_data.values()),
    villageSource=directory["sources"]["administration"],
    villageNames=[
        dict(regionCode=k[:8], villageCode=k, name=n) for k, n in names.items()
    ],
    nameMappings=list(mappings.values()),
    entries=list(entries.values()),
    announcementGaps=gaps,
)
output("announcement-gaps.json", gaps)
output("differences.json", diffs)
output("rules.json", rules)
print(len(entries), len(statements), len(fragments), len(diffs))
