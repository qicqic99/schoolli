"""Rebuild or check the Chiayi City 115 transcription against both pinned public files."""
import argparse
import csv
import gzip
import hashlib
import json
import re
import subprocess
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/district-rules/chiayi-city-115"
CACHE = Path.home() / ".cache/taiwan-school-district-map/raw/chiayi-rules115"
PDF_URL = "https://icmp-ws.chiayi.gov.tw/Download.ashx?u=LzAwMS9VcGxvYWQvNDMzL3JlbGZpbGUvMTIxOTIvOTI2MjI2LzE3OTkzZTNjLTQzMTItNDIxOS05ZWNlLWUzN2VhYzkxYmNiOC5wZGY%3d&n=5ZiJ576p5biC5ZCE5ZyL5rCR5Lit5bCP5a24MTE15a245bm05bqm5a245Y2A5LiA6Ka96KGoLnBkZg%3d%3d"
CSV_URL = "https://data.chiayi.gov.tw/opendata/api/getResource?oid=926c08ec-8cf5-4763-84ba-4a1410200dec&rid=e5d36aee-fddd-4487-b7e7-f1aa1a3fcc14"
PDF_SHA = "fee370a4af53b386e1c26993cdb635cf01b26be78f1364998a4b380310a94fc4"
CSV_SHA = "c40549e328bd637ff1357a64f417f0bfc235180784711ae1b895470e12b9322f"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pinned(directory, filename, expected, url):
    path = directory / filename
    if not path.is_file() or digest(path.read_bytes()) != expected:
        raise ValueError(f"Missing or changed {path}. Source: {url}")
    return path


def pdf_rows(pdf):
    text = subprocess.check_output(["pdftotext", "-layout", pdf, "-"], text=True)
    result = []
    for page, contents in enumerate(text.split("\f"), 1):
        for line in contents.splitlines():
            match = re.match(r"^(\S{4})\s+(.+)$", line)
            if match and match[1].endswith(("國中", "實中", "國小", "附小")):
                result.append([match[1], page, match[2]])
            elif line.startswith(("（女生）", "（男生）")):
                result[-1][2] += line[4:].strip()
            elif line.startswith("       ") and line.strip() and not line.strip().isdigit() and "一覽表" not in line and "學年度學區" not in line:
                result[-1][2] += line.strip()
    return [(name, page, re.sub(r"\s+", "", text)) for name, page, text in result]


def compare_csv(csv_file, rows):
    groups = {}
    with csv_file.open(encoding="utf-8-sig", newline="") as source:
        for item in csv.DictReader(source):
            name = re.split(r"[(（]", item["校名"])[0]
            text = item["學區範圍"]
            if name == "北興國中":
                text = item["校名"][5:7] + text
            groups[name] = groups.get(name, "") + text
    def normalize(text):
        # The CSV substitutes '?' for 磘 in two rows and omits some final stops.
        return re.sub(r"[\s。]", "", unicodedata.normalize("NFKC", text.replace("磚?里", "磚磘里")))
    if list(groups) != [row[0] for row in rows]:
        raise ValueError("CSV and PDF school row inventory differs")
    for name, _, text in rows:
        if normalize(text) != normalize(groups[name]):
            raise ValueError(f"{name}: CSV/PDF scope text differs")


def conditions(token):
    if "/" not in token:
        return {"kind": "unknown", "text": token}
    street, lane, *bounds = token.split("/")
    if not bounds:
        n = int(lane.removesuffix("巷"))
        return {"kind": "range", "field": "lane", "street": street, "from": n, "to": n}
    low, high = map(int, bounds[0].split("-"))
    return {"kind": "range", "street": street, "lane": "" if lane == "直號" else lane, "from": low, "to": high}


def build(args):
    pdf = pinned(args.raw, "announcement.pdf", PDF_SHA, PDF_URL)
    csv_file = pinned(args.raw, "districts.csv", CSV_SHA, CSV_URL)
    rows = pdf_rows(pdf)
    compare_csv(csv_file, rows)
    admin = json.loads(gzip.decompress((ROOT / "data/administration/input.json.gz").read_bytes()))
    villages = {v["name"]: dict(villageCode=v["code"], regionCode=v["regionCode"], name=v["name"])
                for v in admin["villages"] if v["countyCode"] == "10020"}
    village_source = json.loads((ROOT / "data/administration/sources.json").read_text())["sources"]["villages"]
    moe = ROOT / "data/school-directory/moe-115/snapshot.json"
    directory_snapshot = json.loads(moe.read_bytes())
    schools = {}
    for s in directory_snapshot["schools"]:
        if s["countyCode"] != "10020" or s["name"].startswith("私立"):
            continue
        short = {"國立嘉義大學附小": "嘉大附小", "市立大業實驗國中": "大業實中"}.get(s["name"], s["name"].removeprefix("市立"))
        region = {"東區": "10020010", "西區": "10020020"}[s["address"].split("嘉義市")[1][:2]]
        schools[short] = dict(s, shortName=short, regionCode=region)

    entries, fragments = [], []
    by_name = {}
    for name, page, text in rows:
        school = schools[name]
        row_id = ("J:" if school["level"] == "junior" else "P:") + school["code"]
        entry = dict(rowId=row_id, sourceRowId=name, schoolCode=school["code"], level=school["level"],
                     regionCode=school["regionCode"], statements=[], notes=[], omitted=[])
        entries.append(entry)
        if name in ("嘉義國中", "蘭潭國中"):
            text = ("（女生）" if name == "嘉義國中" else "（男生）") + text
        # Keep clauses that govern several villages (including qualification notes) together.
        parts = re.findall(r"[^。]+。?", text)
        if name == "北興國中":
            parts = []
            for gender, body in re.findall(r"(男生|女生)(.*?)(?=女生|$)", text):
                history, current = body.split("、", 1)
                parts.extend([gender + history, gender + current])
        for i, part in enumerate(parts, 1):
            fragment = dict(id=f"{row_id}:district:{i}", rowId=row_id, column="district", page=page, sourceText=part)
            fragments.append(fragment)
            if "100至102學年度" in part:
                entry["notes"].append(dict(fragmentIds=[fragment["id"]], tags=["有效期間","歷史說明"], page=page, sourceText=part))
        by_name[name] = entry
    if set(schools) != set(by_name):
        raise ValueError("Directory/public PDF rows differ")

    for line in (DATA / "transcription.txt").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        if line in by_name:
            owner, entry = line, by_name[line]
            continue
        tokens = line.split()
        gender = {"男": "male", "女": "female"}.get(tokens[0])
        if gender:
            tokens.pop(0)
        for token in tokens:
            match = re.fullmatch(r"([^0-9+@!]+)(!?)([0-9,-]*)(?:\+([^@]+))?(?:@(.+))?", token)
            if not match:
                raise ValueError(token)
            village, exclude, numbers, partner, rule = match.groups()
            name = village + "里"
            v = villages["磚[磘]里" if name == "磚磘里" else name]
            scope = dict(kind="neighborhoods" if numbers else "village", regionCode=v["regionCode"], villageCode=v["villageCode"], sourceName=name)
            if numbers:
                scope["exclude" if exclude else "neighborhoods"] = [
                    list(map(int, n.split("-"))) if "-" in n else int(n) for n in numbers.split(",")]
            parts = [f for f in fragments if f["rowId"] == entry["rowId"] and name in f["sourceText"]]
            if owner == "北興國中":
                parts = [f for f in parts if f["sourceText"].startswith("男生" if gender == "male" else "女生")]
            if owner == "興安國小" and partner:
                # The shared-scope heading and last two numbered clauses span multiple sentences.
                parts = [f for f in fragments if f["rowId"] == entry["rowId"] and
                         ("共同學區" in f["sourceText"] or (name in f["sourceText"] and (not rule or rule.split("/")[1] in f["sourceText"])))]
            if not parts:
                raise ValueError(f"{owner}: no PDF evidence for {token}")
            names = sorted([owner, partner] if partner else [owner])
            s = dict(id=f"{entry['rowId']}:{len(entry['statements'])+1}", fragmentIds=[f["id"] for f in parts],
                     sourceText="".join(f["sourceText"] for f in parts), page=parts[0]["page"], scope=scope,
                     schools=sorted(schools[n]["code"] for n in names), label="、".join(names), role="primary")
            if partner:
                s["label"] += "共同學區"
            if rule:
                s["condition"] = conditions(rule)
                if gender:
                    s["studentGender"] = gender
            elif gender:
                s["condition"] = dict(kind="student", gender=gender)
            if owner == "玉山國中" and partner == "北園國中":
                s["unpaired"] = dict(page=1, reason="玉山國中明列福安里19鄰共同學區；北園國中列19鄰，未重述共同學區。")
            if owner == "宣信國小" and partner == "興安國小":
                s["noteTags"] = ["總量管制"]
            entry["statements"].append(s)

    def output(filename, obj):
        data = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        path = DATA / filename
        if args.check:
            if path.read_bytes() != data:
                raise ValueError(f"{path} differs from sources")
        else:
            path.write_bytes(data)
        return {"file": filename, "sha256": digest(data)}

    ids = [e["rowId"] for e in entries]
    announcement = dict(id="chiayi-city-115-20260114", authority="嘉義市政府教育處", countyCode="10020",
                        academicYear=115, date="2026-01-14", originalDate="2026-01-14",
                        name="嘉義市各國民中小學115學年度學區一覽表", filename="announcement.pdf",
                        url="https://edu.chiayi.gov.tw/News_Content.aspx?n=4524&s=926226", fileUrl=PDF_URL,
                        downloadDate="2026-12-12", sha256=PDF_SHA, pages=2,
                        regions=["10020010", "10020020"], attachments=[dict(filename="districts.csv", url=CSV_URL,
                            catalogUrl="https://data.gov.tw/dataset/52485", downloadDate="2026-12-12", sha256=CSV_SHA)])
    result = dict(formatVersion=1, announcement=announcement, complete=True, transcribedRows=ids,
                  rowInventory=output("row-ids.json", ids), fragmentInventory=output("source-fragments.json", fragments),
                  schoolDirectory=dict(file="../../school-directory/moe-115/snapshot.json", sha256=digest(moe.read_bytes())),
                  directorySources=directory_snapshot["sources"]["directories"], directory=list(schools.values()),
                  villageSource=village_source, villageNames=list(villages.values()),
                  nameMappings=[dict(regionCode="10020020", sourceName="磚磘里", villageCode="10020020018",
                                     reason="公告 PDF 為磚磘里；NLSC 名稱將異體字加方括號，官方 CSV 的磘字缺字。")],
                  entries=entries)
    result["announcementGaps"] = json.loads((DATA / "announcement-gaps.json").read_bytes())
    output("rules.json", result)
    print(f"{len(entries)} schools, {len(fragments)} fragments, {sum(len(e['statements']) for e in entries)} statements")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--raw", type=Path, default=CACHE)
    build(parser.parse_args())
