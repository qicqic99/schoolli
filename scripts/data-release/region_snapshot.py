"""Remove the reviewed config field while preserving other JSON number spellings."""

import gzip
import hashlib
import io
import json
import re

FIELD = "schoolAddressMappings"
TRIO = ("config.json", "input.json.gz", "input-manifest.json")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def strip_field(raw):
    # Both encoders serialize keys literally. Verify unique spelling and use a
    # JSON decoder for the value so quoted commas and nested arrays survive.
    text = raw.decode()
    matches = list(re.finditer(r'"schoolAddressMappings"\s*:\s*', text))
    require(len(matches) == 1, "ambiguous mapping field")
    match = matches[0]
    _, end = json.JSONDecoder().raw_decode(text, match.end())
    before, after = text[: match.start()].rstrip(), text[end:].lstrip()
    if after.startswith(","):
        after = after[1:]
    else:
        require(before.endswith(","), "unexpected config layout")
        before = before[:-1]
    return (before + after).encode()


def verify_region(code, files, expect_mapping):
    config = json.loads(files["config.json"])
    manifest = json.loads(files["input-manifest.json"])
    packed = files["input.json.gz"]
    require(
        manifest["file"] == "input.json.gz"
        and manifest["formatVersion"] == 1
        and manifest["bytes"] == len(packed)
        and manifest["sha256"] == hashlib.sha256(packed).hexdigest(),
        "invalid region input manifest: " + code,
    )
    raw = gzip.decompress(packed)
    snapshot = json.loads(raw)
    embedded = snapshot["config"]
    require(
        config["region"]["code"] == code and config["region"]["countyCode"] == code[:5],
        "wrong region",
    )
    require(
        embedded == {k: v for k, v in config.items() if k != "sources"},
        "config mismatch: " + code,
    )
    require(
        (FIELD in embedded) == expect_mapping,
        "unreviewed mapping configuration: " + code,
    )
    for key, source in config["sources"].items():
        require(
            re.fullmatch("[0-9a-f]{64}", source["sha256"])
            and source["sha256"] == snapshot["sources"][key]["sha256"],
            "source hash mismatch: " + code,
        )
    return raw, manifest


def prepare_region(code, files, strip):
    raw, manifest = verify_region(code, files, strip)
    if not strip:
        return files
    buffer = io.BytesIO()
    with gzip.GzipFile(
        filename="", fileobj=buffer, mode="wb", compresslevel=9, mtime=0
    ) as stream:
        stream.write(strip_field(raw))
    compressed = buffer.getvalue()
    manifest.update(
        bytes=len(compressed), sha256=hashlib.sha256(compressed).hexdigest()
    )
    result = {
        "config.json": strip_field(files["config.json"]),
        "input.json.gz": compressed,
        "input-manifest.json": (
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        ).encode(),
    }
    verify_region(code, result, False)
    return result
