"""Validate the checked-in 2026-12-15 public release without rebuilding ZIPs."""

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/data-release"))
from release import (
    ROOT,
    digest,
    inventory,
    package_info,
    read_source,
    region_codes,
    transformed_pins,
)

version, groups, pins, stripped = inventory("public")
assert version == "2026-12-15"
manifest = json.loads((ROOT / "releases" / version / "manifest.json").read_bytes())
assert (manifest["version"], manifest["scope"], manifest["schema"]) == (
    version,
    "public",
    1,
)
packages = manifest["packages"]
assert packages.keys() == groups.keys() and "shared" in groups and len(groups) == 21
withheld_rules = {"10013", "10014", "10018", "63000"}
expected_rules = set(groups) - withheld_rules - {"shared"}
notices = {
    "DATA-LICENSE.md",
    "DATA-SOURCES.md",
    "docs/data-sources/addresses.md",
    "docs/data-sources/district-announcements.md",
}
assert set(groups["shared"]) - pins.keys() == notices
expected = {**pins, **transformed_pins(stripped)}
expected.update({name: digest(read_source(name, {})) for name in notices})
rules = set()
regions = set()
rule_regions = set()
for county, names in groups.items():
    pkg = packages[county]
    assert all(
        pkg[key] == value
        for key, value in package_info("public", county, names).items()
    ), county
    assert pkg["size"] > 0 and re.fullmatch("[a-f0-9]{64}", pkg["sha256"]), county
    assert set(pkg["files"]) == set(names), county
    codes = set(region_codes(names))
    assert all(code.startswith(county) for code in codes), county
    regions.update(codes)
    for name, item in pkg["files"].items():
        assert item["sha256"] == expected[name] and item["size"] >= 0, name
        if name.startswith("data/district-rules/") and name.endswith("/rules.json"):
            assert county not in rules, county
            rules.add(county)
            rule_regions.update(codes)
            if (ROOT / "data").is_dir():
                rule = json.loads(read_source(name, pins))
                assert set(rule["announcement"]["regions"]) == codes, name
assert len(regions) == 352 and len(rule_regions) == 288 and rules == expected_rules
print(
    "Verified 21 public packages, 352 regions, 288 regions with rules and four notices."
)
