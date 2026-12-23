"""Compile reviewed Tainan 116 PDF cells, school codes and mirrored scopes.

transcription.tsv is PyMuPDF table text excluding layout whitespace. codes.tsv
maps physical rows to MOE codes. scopes.tsv gives file, town, village, units
(* whole, ! except) and owner row numbers (+ common column, otherwise basic).
"""

import argparse
import gzip
import hashlib
import json
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LEVEL = {"5": "primary", "6": "junior"}
NAMES = {
    "晉江里": "晋江里",
    "檨林里": "[檨]林里",
    "那拔里": "[那]拔里",
    "石曹里": "石[曹]里",
    "塭南里": "[塭]南里",
    "公塭里": "公[塭]里",
}
LIMITS = {
    "5": {
        10,
        32,
        36,
        41,
        43,
        45,
        47,
        55,
        72,
        139,
        156,
        165,
        178,
        186,
        190,
        192,
        193,
        198,
    },
    "6": {1, 3, 9, 12, 21, 42, 47, 58, 65},
}
OPEN = "實驗教育學校，可招收設籍本市學生。"
# 兩校都把同一範圍列為基本學區，公告未註明共同學區。
DOUBLED = {
    ("5", "32,38"): "待核對：海東、鎮海國小均將塩田里8鄰列為基本學區，未註明共同學區",
    ("6", "8,9"): "待核對：中山、建興國中均列為基本學區，未註明共同學區",
}
# 表末備註(二)(三)說明里鄰調整，附在受影響的學校。
RENUMBERED = {
    ("5", "109"): "(二)",
    ("6", "14"): "(二)",
    ("6", "15"): "(二)",
    ("6", "35"): "(三)",
}
SCIENCE_PARK = [
    ("新市區", "三舍 大洲 社內 豐華"),
    ("善化區", "文昌 坐駕 南關 胡厝"),
]


def sha(b):
    return hashlib.sha256(b).hexdigest()


def pdf_cells(paths):
    import pymupdf

    for i, path in zip(LEVEL, paths):
        with pymupdf.open(path) as doc:
            for page, sheet in enumerate(doc, 1):
                for table in sheet.find_tables().tables:
                    for row in table.extract():
                        yield [i, str(page)] + [
                            "".join((value or "").split()) for value in row
                        ]


def verify(folder, args):
    sources = json.loads((folder / "sources.json").read_bytes())
    files = []
    for s in sources:
        path = args.cache_dir / s["cacheDirectory"] / s["filename"]
        if not path.is_file() or sha(path.read_bytes()) != s["sha256"]:
            raise ValueError(f"Missing or changed {path}, download {s['url']}")
        files.append(path)
    for name in ("5.pdf", "6.pdf"):
        copies = [s["sha256"] for s in sources if s["filename"] == name]
        if len(copies) != 4 or len(set(copies)) != 1:
            raise ValueError(f"Republished {name} differs")

    def lines(path):
        text = subprocess.check_output(["pdftotext", "-raw", str(path), "-"]).decode()
        return "".join(text.split())

    # Include headings and page numbers so no PDF cell can silently disappear.
    table = (folder / "transcription.tsv").read_text().splitlines()
    for i, level, pages in [("5", "小", 23), ("6", "中", 11)]:
        heading = f"臺南市116學年度國民{level}學學區一覽表"
        content = "".join(
            "".join(row.split("\t")[2:]) for row in table if row.startswith(i + "\t")
        )
        numbers = "".join(str(n) for n in range(1, pages + 1))
        if Counter(lines(files[int(i) - 5])) != Counter(heading + content + numbers):
            raise ValueError(f"{i}.pdf text inventory mismatch")
    if args.extract_pdf:
        text = "".join("\t".join(row) + "\n" for row in pdf_cells(files[:2]))
        if text != (folder / "transcription.tsv").read_text():
            raise ValueError("PDF table differs from transcription")
    return sources


def units(spec):
    return [
        list(map(int, x.split("-"))) if "-" in x else int(x) for x in spec.split(",")
    ]


def build(args):
    folder = args.data_root / "district-rules/tainan-city-116"
    sources = verify(folder, args)
    moe = args.data_root / "school-directory/moe-115/snapshot.json"
    snapshot = json.loads(moe.read_bytes())
    schools = {(s["level"], s["code"]): s for s in snapshot["schools"]}
    regions, villages = {}, {}
    for i in range(1, 38):
        code = f"67000{i:02}0"
        raw = json.loads(
            gzip.decompress(
                (args.data_root / "regions" / code / "input.json.gz").read_bytes()
            )
        )
        name = raw["config"]["region"]["name"]
        regions[name] = code
        for v in raw["villages"]:
            villages[name, v["name"]] = dict(
                regionCode=code, villageCode=v["code"], name=v["name"]
            )
    villages["中埔鄉", "三層村"] = dict(
        regionCode="10010130", villageCode="10010130019", name="三層村"
    )
    regions["中埔鄉"] = "10010130"

    def tsv(file):
        return [line.split("\t") for line in (folder / file).read_text().splitlines()]

    cells, footers, footer_pages = {}, {}, {}
    for i, p, n, town, title, basic, joint in tsv("transcription.tsv"):
        if n == "備註":
            footers[i] = title or town
            footer_pages[i] = int(p)
        elif n.isdigit():
            cells[i, n] = (int(p), title, basic, joint)
    if list(cells) != [
        (i, str(n)) for i, k in (("5", 212), ("6", 65)) for n in range(1, k + 1)
    ]:
        raise ValueError("PDF row inventory differs")

    def footnote(i, mark):
        """Return one numbered item of the closing note, without its mark."""
        marks = ["(一)", "(二)", "(三)", "(四)"]
        text = footers[i].split(mark)[1]
        following = marks[marks.index(mark) + 1 :]
        return text.split(following[0])[0] if following else text

    directory, entries, fragments, refs, mappings = {}, {}, [], {}, []

    def school(i, code):
        s = schools[LEVEL[i], code]
        town = next(
            t for t in regions if "市" + t in s["address"] or "縣" + t in s["address"]
        )
        directory[i, code] = dict(
            s, regionCode=regions[town], shortName=s["name"].removeprefix("市立")
        )
        return directory[i, code]

    def evidence(i, n, column, text, page, source=None):
        e = entries[i, n]
        fid = ("P" if i == "5" else "J") + ":" + n + ":" + column
        src = source or sources[int(i) - 5]
        record = dict(
            page=page,
            sourceText=text,
            filename=src["filename"],
            cacheDirectory=src["cacheDirectory"],
        )
        fragments.append(
            dict(id=fid, rowId=e["rowId"], sourceRowId=n, column=column, **record)
        )
        refs[i, n, column] = dict(fragmentIds=[fid], **record)
        return refs[i, n, column]

    def add(i, n, scope, targets, ref, **extra):
        e = entries[i, n]
        names = [directory[i, k]["shortName"] for k in targets]
        label = "、".join(names) + ("共同學區" if len(names) > 1 else "")
        st = dict(
            id=e["rowId"] + ":" + str(len(e["statements"]) + 1),
            scope=scope,
            schools=targets,
            label=label,
            role="primary",
            **ref,
        )
        st.update(extra)
        e["statements"].append(st)
        return st

    def scope(t, v, spec="*", source_name=None):
        item = villages[t, v]
        obj = dict(
            regionCode=item["regionCode"],
            villageCode=item["villageCode"],
            sourceName=source_name or v,
            kind="village",
        )
        if spec != "*":
            obj["kind"] = "neighborhoods"
            obj["exclude" if spec.startswith("!") else "neighborhoods"] = units(
                spec.lstrip("!")
            )
        if source_name and source_name != v:
            why = "公告與同區官方里名異體字或造字標記不同"
            mapping = dict(**item, sourceName=source_name, reason=why)
            if mapping not in mappings:
                mappings.append(mapping)
        return obj

    def entry(i, n, code, title):
        s = school(i, code)
        row = ("P" if i == "5" else "J") + ":" + n
        e = dict(
            rowId=row,
            sourceRowId=n,
            schoolCode=code,
            level=LEVEL[i],
            regionCode=s["regionCode"],
            sourceSchoolName=title,
            statements=[],
            notes=[],
            omitted=[],
        )
        if title.endswith("分校"):
            e["branchName"] = title[-4:]
        entries[i, n] = e
        return e

    codes = {}
    for i, n, town, title, code in tsv("codes.tsv"):
        page, source_title, basic, joint = cells[i, n]
        if title != source_title:
            raise ValueError(title)
        codes[i, n] = code
        if code == "-":
            # The entry contract requires an existing owner. Group adjacent
            # physical rows for storage only. No P192 code in P193 decisions.
            if (i, n) != ("5", "193"):
                raise ValueError(title)
            e = entries[i, n] = entries[i, "192"]
            e["sourceRowIds"] = ["192", "193"]
            e["unlistedSchool"] = dict(
                noteTags=["總量管制"],
                sourceRowId=n,
                name=title,
                page=page,
                sourceText=basic,
            )
        else:
            e = entry(i, n, code, title)
            if (i, n) == ("5", "192"):
                e["rowId"] = "P:192-193"
            if (i, n) == ("5", "166"):
                # 南科實中國小部不在教育部國小名錄，暫存於新市國小列，
                # 判讀不借用國中部或新市國小代碼。
                entries["5", "備註一"] = e
                e["rowId"] = "P:166-備註一"
                e["sourceRowIds"] = ["166", "備註一"]
                e["unlistedSchool"] = dict(
                    sourceRowId="備註一",
                    name="南科實中(國小部)",
                    page=footer_pages["5"],
                    sourceText=footnote("5", "(一)"),
                )
        if basic:
            evidence(i, n, "basic", basic, page)
        if joint.endswith(OPEN):
            ref = evidence(i, n, "open", OPEN, page)
            add(
                i,
                n,
                dict(kind="county", countyCode="67000"),
                [code],
                ref,
                role="optional",
                noteTags=["實驗教育"],
            )
            joint = joint.removesuffix(OPEN)
        if joint:
            evidence(i, n, "joint", joint, page)
        if int(n) in LIMITS[i] and code != "-":
            text = footnote(i, "(三)" if i == "5" else "(四)")
            ref = evidence(i, n, "limit", text, footer_pages[i])
            e["notes"].append(dict(**ref, tags=["總量管制"]))
        if (i, n) in RENUMBERED:
            text = footnote(i, RENUMBERED[i, n])
            ref = evidence(i, n, "renumbered", text, footer_pages[i])
            e["notes"].append(dict(**ref, tags=["歷史說明"]))
    if set(codes) != set(cells):
        raise ValueError("School crosswalk differs")
    for i, t, v, spec, group in tsv("scopes.tsv"):
        rows = group.split(",")
        targets = sorted({codes[i, x.rstrip("+")] for x in rows} - {"-"})
        name = NAMES.get(v, v)
        for row in rows:
            n = row.rstrip("+")
            ref = refs[i, n, "joint" if row.endswith("+") else "basic"]
            if v.removesuffix("里") not in ref["sourceText"]:
                raise ValueError((i, n, v))
            if (i, n) == ("5", "193"):
                text = "沙崙高中(國小部)" + ref["sourceText"]
                add(
                    i,
                    n,
                    scope(t, name, spec, v),
                    [],
                    dict(ref, sourceText=text),
                    label="沙崙高中國小部（未列於教育部國小名錄）",
                    sourceRowId=n,
                    condition=dict(
                        kind="unknown",
                        text=text,
                        pendingLabel="待核對：沙崙高中國小部未列於教育部國小名錄",
                    ),
                )
            elif (i, group) in DOUBLED:
                add(
                    i,
                    n,
                    scope(t, name, spec, v),
                    [codes[i, n]],
                    ref,
                    condition=dict(
                        kind="unknown",
                        text=entries[i, n]["sourceSchoolName"] + "基本學區",
                        pendingLabel=DOUBLED[i, group],
                    ),
                )
            else:
                add(i, n, scope(t, name, spec, v), targets, ref)

    school("6", "104518")
    cross = refs["6", "26", "joint"]
    add(
        "6",
        "26",
        scope("中埔鄉", "三層村"),
        sorted(["104518", codes["6", "26"]]),
        cross,
        crossCounty=dict(sourceText=cross["sourceText"]),
        unpaired=dict(page=6, reason="嘉義縣中埔國中不在本市學校表"),
    )
    entry("6", "備註一", "110328", "南科實中(國中部)")
    for i, part in (("5", "國小部"), ("6", "國中部")):
        text = footnote(i, "(一)")
        ref = evidence(i, "備註一", "district", text, footer_pages[i])
        for t, vs in SCIENCE_PARK:
            for v in vs.split():
                if v not in text:
                    raise ValueError((i, v))
                area = scope(t, v + "里")
                area["kind"] = "local"
                add(
                    i,
                    "備註一",
                    area,
                    ["110328"] if i == "6" else [],
                    ref,
                    sourceRowId="備註一",
                    interpretation=dict(
                        kind="local",
                        reason=f"表末另列南科實中{part}範圍，入學資格及分發須另核對",
                    ),
                    condition=dict(
                        kind="unknown",
                        text=f"南科實中{part}招生資格",
                        pendingLabel=f"待核對：另列南科實中{part}學區，須核對招生資格",
                    ),
                    **(
                        dict(noteTags=["實驗教育"])
                        if i == "6"
                        else dict(label="南科實中國小部（未列於教育部國小名錄）")
                    ),
                )
    gaps = []
    for t, v, spec, count, pages, why in [
        ("安南區", "南興里", "25", 1, [6, 7], "南興國小只列2至10鄰，土城國小列1鄰"),
    ]:
        gaps.append(
            dict(
                id="P-" + villages[t, v]["villageCode"],
                scope=scope(t, v, spec),
                level="primary",
                expectedRecords=count,
                pages=pages,
                reason=why,
            )
        )

    def output(file, obj):
        content = (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()
        if args.check:
            if (folder / file).read_bytes() != content:
                raise ValueError(file + " differs")
        else:
            (folder / file).write_bytes(content)
        return dict(file=file, sha256=sha(content))

    if {f["id"] for f in fragments} != {
        fid
        for e in entries.values()
        for item in e["statements"] + e["notes"]
        for fid in item["fragmentIds"]
    }:
        raise ValueError("Unaccounted source cell")
    items = list({e["rowId"]: e for e in entries.values()}.values())
    ids = [e["rowId"] for e in items]
    primary = sources[0]
    announcement = dict(
        id="tainan-city-116-20261216",
        authority="臺南市政府教育局",
        countyCode="67000",
        academicYear=116,
        name="臺南市116學年度國民小學、國民中學學區一覽表",
        originalDate=primary["date"],
        **dict(primary, url=sources[2]["url"]),
        fileUrl=primary["url"],
        pages=23,
        regions=list(regions.values())[:-1],
        attachments=[dict(sources[1], pages=11, level="junior"), *sources[2:]],
    )
    output("announcement-gaps.json", gaps)
    result = dict(
        formatVersion=1,
        announcement=announcement,
        complete=True,
        transcribedRows=ids,
        rowInventory=output("row-ids.json", ids),
        fragmentInventory=output("source-fragments.json", fragments),
        schoolDirectory=dict(
            file="../../school-directory/moe-115/snapshot.json",
            sha256=sha(moe.read_bytes()),
        ),
        directorySources=snapshot["sources"]["directories"],
        directory=list(directory.values()),
        villageSource=raw["sources"]["villages"],
        villageNames=list(villages.values()),
        nameMappings=mappings,
        entries=items,
        announcementGaps=gaps,
    )
    output("rules.json", result)
    print(
        len(items),
        "entries",
        len(fragments),
        "fragments",
        sum(len(e["statements"]) for e in items),
        "statements",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--extract-pdf", action="store_true")
    build(parser.parse_args())
