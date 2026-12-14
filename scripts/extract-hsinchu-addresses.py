"""Rebuild all three Hsinchu inputs from pinned UTF-8 CSV and NLSC geometry."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import runpy
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
load_module = runpy.run_path(str(HERE / "python-module.py"))["load_module"]
extract_villages = load_module("region", HERE / "extract-region.py").extract_villages
write_snapshot = load_module("snapshot", HERE / "normalized-snapshot.py").write_snapshot
HEADER = "省市縣市代碼,鄉鎮市區代碼,村里,鄰,地址,橫座標,縱座標".split(",")
ADDRESS = re.compile(r"([^\d]+)(\d+(?:之\d+)?巷)?(\d+弄)?(\d+(?:之\d+)*號.*)")


def split_address(text):
    match = ADDRESS.fullmatch(text)
    if not match:
        raise ValueError(f"unrecognized address: {text}")
    prefix, lane, alley, number = match.groups("")
    street, locality = prefix, ""
    if prefix in {"光明新村", "美之城", "古賢", "舊港", "十塊寮"}:
        street, locality = "", prefix
    elif prefix in {"光復路二段清大東院", "光復路二段清大西院"}:
        street, locality = prefix[:5], prefix[5:]
    elif not prefix.endswith(("街", "路", "道", "段")):
        raise ValueError(f"unreviewed prefix: {prefix}")
    if street + locality + lane + alley + number != text:
        raise ValueError(f"round trip failed: {text}")
    return dict(street=street, locality=locality, lane=lane, alley=alley, number=number)


def addresses(path, code):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows) != HEADER:
            raise ValueError(f"{path}: unexpected header")
        for i, row in enumerate(rows, 2):
            county, town, village, unit, text, x, y = row
            if (county, town) != ("10018", code) or not re.fullmatch("[1-9][0-9]*", unit):
                raise ValueError(f"{path}:{i}: unexpected region or neighborhood")
            yield dict(sourceRow=i, countyCode=county, regionCode=town, village=village,
                       neighborhood=unit, sourceAddress=text, **split_address(text), x=x, y=y)


def build(args, code):
    folder = args.data_root / "regions" / code
    config = json.loads((folder / "config.json").read_bytes())
    sources = config.pop("sources")
    paths = {}
    for key, source in sources.items():
        path = args.cache_dir / source.pop("cacheDirectory") / source["filename"]
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError(f"Missing or changed {path}, expected {source['url']}")
        paths[key] = path
    villages = extract_villages(dict(config, sources=sources), paths["villages"])
    records = list(addresses(paths["addresses"], config["addressRegionCode"]))
    snapshot = dict(formatVersion=1, config=config, sources=sources, villages=villages, addresses=records)
    content = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    output = args.output_dir / code if args.output_dir else folder
    print(code, len(records), write_snapshot(output, content))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=HERE.parent / "data")
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/taiwan-school-district-map/raw")
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    for code in ("10018010", "10018020", "10018030"):
        build(args, code)
