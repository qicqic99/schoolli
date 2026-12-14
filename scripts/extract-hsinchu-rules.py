"""Verify Hsinchu's two 115 district tables against reviewed row and column breaks."""
import argparse
import gzip
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://www.hc.edu.tw/edub/basic/"
DATE = "2026-12-14"
FILES = {
    "115ps.pdf": ("schoolarea/115ps.pdf", "a6a55945e579c80b0352eb4312753a0051ff6ea44b9dfc46be9300709afec699"),
    "115jh.pdf": ("schoolarea/115jh.pdf", "c7a4e6a80334642b86af8b95bca45538261f4ba62a7a5be050c860f81237a6ff"),
    "page.html": ("schoolArea.aspx", "1ac16d2ad642130e9a561d6888d3476c5dfc801e110e9da421a5355b32c450e5"),
    "news.html": ("Detail_News.aspx?fid=44820", "1f80ac175016154d644eadf3c32832af11865115b9b65db6a22a142de0a6a55b"),
}
# Zero-based PDF layout line numbers. Strip district headings only in the first column.
HEADINGS = {"P1": {11:"東", 36:"區"}, "P3": {27:"北", 34:"區"}, "P4": {38:"香", 48:"山"},
            "P5": {6:"區"}, "J1": {12:"東", 22:"區"}, "J3": {10:"北", 13:"區"},
            "J4": {2:"香", 4:"山", 6:"區"}}
CONTINUATIONS = {"P2": {1,47}, "P3": {4,14,25,29}, "P5": {17},
                 "J1": {11,16,23}, "J2": {5,23}, "J3": {24,42}}
LEVEL = {"P":"primary", "J":"junior"}
REGIONS = {"東區":"10018010", "北區":"10018020", "香山區":"10018030"}
LIMITS = {"竹光國中":"7、8、9", "光武國中":"7、8、9", "三民國中":"7、8、9",
          "培英國中":"7、8、9", "建功高中國中部":"7、8", "育賢國中":"7",
          "三民國小":"1、2、3、4、5、6", "關埔國小":"1、2、3、4、5、6"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_sources(raw):
    sources = {}
    for file, (url, sha) in FILES.items():
        path = raw / file
        if not path.is_file() or digest(path.read_bytes()) != sha:
            raise ValueError(f"Missing or changed {path}: {BASE + url}")
        sources[file] = dict(filename=file, url=BASE + url, downloadDate=DATE, sha256=sha,
                             license="新竹市教育網著作權說明，合理範圍利用請註明出處，未見另列開放授權",
                             licenseUrl="https://www.hc.edu.tw/publicfile/relatedWeb.aspx#tab5")
    if "2025/12/31" not in (raw / "news.html").read_text():
        raise ValueError("announcement date")
    page_html = (raw / "page.html").read_text()
    transfers = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page_html, re.S):
        cells = ["".join(html.unescape(re.sub("<[^>]+>", "", cell)).split())
                 for cell in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, re.S)]
        if len(cells) == 2 and cells[0] in LIMITS and cells[1] != LIMITS[cells[0]]:
            transfers[cells[0]] = cells[1]
    if set(transfers) != set(LIMITS):
        raise ValueError("transfer table")
    web = html.unescape(re.sub("<[^>]+>", "", page_html))
    web = "".join(web.split())
    pages = {}
    for prefix, file, count in [("P","115ps.pdf",5), ("J","115jh.pdf",4)]:
        text = subprocess.check_output(["pdftotext", "-layout", str(raw / file), "-"]).decode()
        parts = text.rstrip().split("\f")
        if len(parts) != count or "114.12公告" not in "".join(parts[0].split()):
            raise ValueError(file)
        for n, part in enumerate(parts, 1):
            lines = ["".join(line.split()) for line in part.rstrip().splitlines()]
            if lines.pop() != str(n):
                raise ValueError("page number")
            pages[prefix + str(n)] = lines
    return sources, pages, web, transfers


def partial_rows(page, lines, start, end, school, whole):
    # Remove only reviewed left-column prefixes, consuming each exactly once.
    prefixes = school.replace("★", "★|").split("|")
    if whole != "-":
        prefixes.extend(whole.split("|"))
    parts = []
    for i in range(start, end):
        text = lines[i]
        heading = HEADINGS.get(page, {}).get(i, "")
        if not text.startswith(heading):
            raise ValueError((page, i, text))
        text = text[len(heading):]
        for prefix in prefixes[:]:
            if text.startswith(prefix):
                text = text[len(prefix):]
                prefixes.remove(prefix)
        if not text:
            continue
        if i in CONTINUATIONS.get(page, set()):
            parts[-1] += text
        else:
            parts.append(text)
    if prefixes:
        raise ValueError((page, school, prefixes))
    return parts


def read_rows(path, pages):
    rows = [line.split() for line in path.read_text().splitlines() if line and not line.startswith("#")]
    for page, lines in pages.items():
        local = [(int(i), school, whole) for p, i, school, whole in rows if p == page]
        if local[0][0] != {"P1":5, "J1":6}.get(page, 0):
            raise ValueError(page)
        for j, (start, school, whole) in enumerate(local):
            end = local[j+1][0] if j+1 < len(local) else {"P5":29, "J4":25}.get(page, len(lines))
            parts = partial_rows(page, lines, start, end, school, whole)
            yield page, school.replace("|", ""), whole.replace("|", ""), parts


def directory(snapshot):
    schools = {}
    for s in snapshot["schools"]:
        name = s["name"]
        if s["countyCode"] != "10018" or not (name.startswith("市立") or s["code"] == "180601"):
            continue
        if "華德福" in name:
            continue
        short = name.removeprefix("市立").replace("高中附設國中", "高中國中部").replace("國立清華大學附小", "清大附小")
        region = next(code for district, code in REGIONS.items() if "新竹市" + district in s["address"])
        key = short.removesuffix("高中國中部").removesuffix("國中").removesuffix("國小")
        schools[s["level"], key] = dict(s, shortName=short, regionCode=region)
    return schools


def parse_clauses(parts, villages):
    village = None
    for part in parts:
        if not part[0].isdigit():
            village = part[:2]
            body = part[2:]
        else:
            body = part
        if not village or village + "里" not in villages:
            raise ValueError(part)
        groups = re.fullmatch(r"([0-9、-]+)?鄰?(?:調整)?為?(.*)", body)
        numbers, rest = groups.groups()
        partners = []
        if rest.endswith("共同學區"):
            partners = rest.removesuffix("共同學區").removesuffix("之").split("、")
            # 內湖國中茄苳里對列為香山高中國中部，該列簡寫「香中」。
            partners = ["香山" if p == "香中" else p for p in partners]
        elif rest not in ("", "國立清華大學附設實驗國民小學未能入學者", "（未能入學者分發西門國小）"):
            raise ValueError(part)
        yield village, numbers, partners, part


def build(args):
    data = args.data_root / "district-rules/hsinchu-city-115"
    sources, pages, web, transfers = read_sources(args.raw)
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    schools = directory(snapshot)
    villages = {}
    for code in REGIONS.values():
        raw = json.loads(gzip.decompress((args.data_root / "regions" / code / "input.json.gz").read_bytes()))
        for v in raw["villages"]:
            if v["name"]:
                if v["name"] in villages:
                    raise ValueError(v["name"])
                villages[v["name"]] = dict(villageCode=v["code"], regionCode=code, name=v["name"])
    entries, fragments = [], []
    for page, title, whole, parts in read_rows(data / "transcription.txt", pages):
        level = LEVEL[page[0]]
        name = title.lstrip("★").replace("國立清華大學附設實驗國民小學", "清大附小")
        owner = name.removesuffix("高中國中部").removesuffix("國中").removesuffix("國小")
        school = schools[level, owner]
        row = page[0] + ":" + school["code"]
        entry = dict(rowId=row, sourceRowId=title, schoolCode=school["code"], level=level,
                     regionCode=school["regionCode"], statements=[], notes=[], omitted=[])
        entries.append(entry)
        pdf = "115ps.pdf" if page[0] == "P" else "115jh.pdf"
        last = 5 if level == "primary" else 4

        def evidence(text, column="district", n=int(page[1]), file=pdf):
            fid = f"{row}:{column}:{1+len(entry['statements'])+len(entry['notes'])}"
            fragments.append(dict(id=fid, rowId=row, column=column, page=n, sourceText=text, filename=file))
            return dict(fragmentIds=[fid], sourceText=text, page=n, filename=file)

        def add(scope, targets, source, optional=False):
            selected = [schools[level, k] for k in targets]
            label = "、".join(sorted(s["shortName"] for s in selected))
            label += "開放學區" if optional else "共同學區" if len(selected) > 1 else ""
            statement = dict(id=f"{row}:{1+len(entry['statements'])}", scope=scope, **source,
                             schools=sorted(s["code"] for s in selected), label=label,
                             role="optional" if optional else "primary")
            entry["statements"].append(statement)
            return statement

        def scope_for(base, numbers=None):
            v = villages[base + "里"]
            scope = dict(kind="village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=v["name"])
            if numbers:
                scope.update(kind="neighborhoods", neighborhoods=[
                    list(map(int, n.split("-"))) if "-" in n else int(n) for n in numbers.split("、")])
            return scope

        if whole != "-":
            source = evidence(whole)
            for base in whole.split("、"):
                add(scope_for(base), [owner], source)
        for base, numbers, partners, part in parse_clauses(parts, villages):
            if partners and owner not in partners:
                raise ValueError((owner, part))
            source = evidence(part)
            if part[0].isdigit():
                source["fragmentIds"] = [heading_id, *source["fragmentIds"]]
                source["sourceText"] = base + part
            else:
                heading_id = source["fragmentIds"][0]
            statement = add(scope_for(base, numbers), partners or [owner], source)
            if "未能入學者" in part and owner == "西門":
                statement.update(condition=dict(kind="unknown", text="國立清華大學附設實驗國民小學未能入學者",
                                                pendingLabel="清大附小未能入學者分發西門國小，須核對錄取結果"))
        footer = "".join(pages[page[0] + str(last)][29 if last == 5 else 25:]).replace("備註", "")
        common, _, opening = footer.partition("3、")
        entry["notes"].append(dict(**evidence(common, "notes", last), tags=["過渡規定", "新生限定"]))
        sunset = re.search("學區劃分調整，訂有實施期程及落日條款：.*?（113年公告，115學年度執行）。", web)[0]
        entry["notes"].append(dict(**evidence(sunset, "notes", 1, "page.html"), tags=["有效期間", "過渡規定"]))
        if title.startswith("★"):
            if not opening:
                raise ValueError(title)
            add(dict(kind="county", countyCode="10018"), [owner], evidence("3、" + opening, "notes", last), True)
        if name in LIMITS:
            text = name + LIMITS[name]
            if text not in web:
                raise ValueError(text)
            entry["notes"].append(dict(**evidence("115學年度實施班級總量限制學校及其實施年級：" + text,
                                                  "notes", 1, "page.html"), tags=["總量管制", "年級限定"]))
            entry["notes"].append(dict(**evidence("115學年度單一學區轉分發學校：" + name + "－" + transfers[name],
                                                  "notes", 1, "page.html"), tags=["總量管制", "新生限定"]))
    if len(entries) != len(schools) or len(set(e["schoolCode"] for e in entries)) != len(entries):
        raise ValueError("school inventory mismatch")

    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (data / file).read_bytes() != content:
                raise ValueError(f"{file} differs")
        else:
            (data / file).write_bytes(content)
        return dict(file=file, sha256=digest(content))

    ids = [e["rowId"] for e in entries]
    sources["115jh.pdf"].update(pages=4, level="junior", date="2025-12-31")
    sources["news.html"]["date"] = "2025-12-31"
    primary = sources.pop("115ps.pdf")
    announcement = dict(id="hsinchu-city-115-20251231", authority="新竹市政府教育處", countyCode="10018",
                        academicYear=115, date="2025-12-31", originalDate="2025-12-31",
                        name="新竹市各國民中小學115學年度學區劃分表", filename=primary["filename"],
                        url=sources["news.html"]["url"], fileUrl=primary["url"], license=primary["license"],
                        licenseUrl=primary["licenseUrl"],
                        downloadDate=DATE, sha256=primary["sha256"], pages=5,
                        regions=list(REGIONS.values()), attachments=list(sources.values()))
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=digest(moe.read_bytes())),
                  directorySources=snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=raw["sources"]["villages"], villageNames=list(villages.values()),
                  nameMappings=[], entries=entries,
                  announcementGaps=json.loads((data / "announcement-gaps.json").read_bytes()))
    output("rules.json", result)
    print(len(entries), "schools", len(fragments), "fragments", sum(len(e["statements"]) for e in entries), "statements")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument("--raw", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw/hsinchu-rules115")
    parser.add_argument("--check", action="store_true")
    build(parser.parse_args())
