"""Rebuild Tainan's 37 snapshots from the 114 CSV and 115 village geometry."""

import argparse
import csv
import hashlib
import itertools
import json
import runpy
import sys
import unicodedata
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
region = load("region", HERE / "extract-region.py")
write_snapshot = load("snapshot", HERE / "normalized-snapshot.py").write_snapshot
HEADER = [
    "縣市別代碼",
    "地址-行政區域代碼",
    "村里",
    "鄰",
    "街路段",
    "地區",
    "巷",
    "弄",
    "號",
    "橫座標[E 坐標]",
    "縱座標[N 坐標]",
]
# 官田戶政新舊里鄰門牌對照表 p1–15 東庄、p16–20 西庄，依新鄰序列出舊鄰。
OLD_UNITS = {"東庄里": [14, 13, 3, 2, 1, 5, 4, 6, 7], "西庄里": [8, 9, 10, 11, 12]}
CROSSWALK = {
    str(old): (v, str(new))
    for v, units in OLD_UNITS.items()
    for new, old in enumerate(units, 1)
}
# 民政局新舊里鄰門牌對照表。未列 doorplates 者整鄰改編，其餘只移動列出的門牌號。
RENUMBERING = json.loads((HERE / "tainan-renumbering.json").read_bytes())


def renumber(row, moved):
    """Return the new neighborhood for a doorplate the bureau reassigned."""
    parts = (row[k] for k in ("street", "locality", "lane", "alley", "number"))
    text = "".join(unicodedata.normalize("NFKC", "".join(parts)).split())
    doorplate = text[: text.find("號") + 1]
    found = [
        i
        for i, move in enumerate(RENUMBERING)
        if (move["regionCode"], move["village"], move["from"])
        == (row["regionCode"], row["village"], row["neighborhood"])
        and doorplate in move.get("doorplates", [doorplate])
    ]
    if len(found) > 1:
        raise ValueError(f"Ambiguous renumbering: {row}")
    if found:
        moved[found[0]] += 1
        return RENUMBERING[found[0]]["to"]


def records(stream):
    rows = csv.reader(stream, strict=True)
    if next(rows) != HEADER:
        raise ValueError("Unexpected CSV header")
    moved = Counter()
    for i, values in enumerate(rows, 2):
        row = dict(zip(region.ADDRESS_FIELDS, values, strict=True), sourceRow=i)
        if row["countyCode"] != "67000":
            raise ValueError(i)
        if row["village"] == "東西庄里":
            if row["regionCode"] != "6701000":
                raise ValueError(i)
            row.update(
                sourceVillage=row["village"], sourceNeighborhood=row["neighborhood"]
            )
            row["village"], row["neighborhood"] = CROSSWALK[row["neighborhood"]]
        elif target := renumber(row, moved):
            row.update(
                sourceVillage=row["village"], sourceNeighborhood=row["neighborhood"]
            )
            row["neighborhood"] = target
        yield row
    for i, move in enumerate(RENUMBERING):
        if moved[i] != move["records"]:
            raise ValueError(f"Renumbered {moved[i]} records: {move}")


def build(args):
    configs = {}
    paths = {}
    for n in range(1, 38):
        code = f"67000{n:02}0"
        config = json.loads(
            (args.data_root / "regions" / code / "config.json").read_bytes()
        )
        configs[config["addressRegionCode"]] = config
        for key, source in config["sources"].items():
            path = args.cache_dir / source["cacheDirectory"] / source["filename"]
            pair = (path, source["sha256"])
            if key == "crosswalk":
                key = code
            if key in paths and paths[key] != pair:
                raise ValueError(key)
            if key not in paths and (
                not path.is_file()
                or hashlib.sha256(path.read_bytes()).hexdigest() != pair[1]
            ):
                raise ValueError(f"Missing or changed {path}, download {source['url']}")
            paths[key] = pair
    with paths["addresses"][0].open(encoding="utf-8-sig", newline="") as stream:
        for town, group in itertools.groupby(
            records(stream), key=lambda row: row["regionCode"]
        ):
            config = configs.pop(town)
            code = config["region"]["code"]
            villages = region.extract_villages(config, paths["villages"][0])
            sources = config.pop("sources")
            for source in sources.values():
                source.pop("cacheDirectory")
            snapshot = dict(
                formatVersion=1,
                config=config,
                sources=sources,
                villages=villages,
                addresses=list(group),
            )
            content = json.dumps(
                snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False
            ).encode()
            output = (args.output_dir or args.data_root / "regions") / code
            print(
                code,
                len(snapshot["addresses"]),
                write_snapshot(output, content)["sha256"],
                flush=True,
            )
    if configs:
        raise ValueError(f"Missing districts: {list(configs)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache/taiwan-school-district-map/raw",
    )
    parser.add_argument("--output-dir", type=Path)
    build(parser.parse_args())
