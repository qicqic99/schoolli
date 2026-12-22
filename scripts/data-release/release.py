"""Build and restore versioned SchoolLi data packs (Python standard library)."""

import argparse
import hashlib
import io
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from region_snapshot import TRIO, prepare_region, verify_region

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def filename(value):
    require(
        isinstance(value, str)
        and all(re.fullmatch(r"[\w-][\w.-]*", p) for p in value.split("/")),
        "invalid path",
    )
    return value


def inventory(scope):
    policy = json.loads((HERE / "policy.json").read_text())
    groups = (
        policy["publicFiles"]
        if scope == "public"
        else json.loads((HERE / "local-files.json").read_text())
    )
    groups = {k: list(v) for k, v in groups.items()}
    groups.setdefault("shared", [])
    seen = set()
    for group, names in groups.items():
        require(group == "shared" or re.fullmatch("[0-9]{5}", group), "invalid county")
        require(group == "shared" or names, "empty county package")
        for name in names:
            filename(name)
            require(
                name not in seen and "pending-district-rules" not in name.split("/"),
                name,
            )
            seen.add(name)
    pins = policy["publicHashes"] if scope == "public" else {}
    if scope == "public":
        require(set(pins) == seen, "incomplete public hashes")
    for name in policy["notices"]:
        filename(name)
        require(name not in seen, "duplicate notice")
        seen.add(name)
    for names in groups.values():
        names.extend(policy["notices"])
    stripped = (
        set(policy.get("stripSchoolAddressMappings", []))
        if scope == "public"
        else set()
    )
    for code in stripped:
        require(
            re.fullmatch("[0-9]{8}", code)
            and all(region_path(code, f) in groups.get(code[:5], []) for f in TRIO),
            "incomplete transformation policy",
        )
    return policy["version"], groups, pins, stripped


def region_path(code, filename):
    return f"data/regions/{code}/{filename}"


def read_source(name, pins):
    path = ROOT / name
    require(path.resolve() == path and path.is_file(), "missing or symlink: " + name)
    data = path.read_bytes()
    if name in pins:
        require(digest(data) == pins[name], "unreviewed data version: " + name)
    return data


def region_codes(names):
    return sorted(
        {name.split("/")[2] for name in names if name.startswith("data/regions/")}
    )


def archive_name(scope, group):
    return ("LOCAL-ONLY-" if scope == "local-only" else "") + group + ".zip"


def transformed_pins(codes):
    if not codes:
        return {}
    pins = json.loads((HERE / "transformed-sha256.json").read_bytes())
    require(
        set(pins) == {region_path(code, f) for code in codes for f in TRIO},
        "incomplete transformed file hashes",
    )
    return pins


def package_info(scope, group, names):
    layers = sorted({name.split("/")[1] for name in names if name.startswith("data/")})
    return {
        "filename": archive_name(scope, group),
        "regionCount": len(region_codes(names)),
        "layers": layers,
    }


def write_member(z, files, derived, name, data):
    if name in derived:
        require(
            digest(data) == derived[name],
            "unexpected transformed SHA-256: " + name,
        )
    z.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    files[name] = {"size": len(data), "sha256": digest(data)}


def pack(args, stage):
    version, groups, pins, stripped = inventory(args.scope)
    derived = transformed_pins(stripped)
    manifest = {"schema": 1, "version": version, "scope": args.scope, "packages": {}}
    for group, names in sorted(groups.items()):
        archive = stage / archive_name(args.scope, group)
        files = {}
        with ZipFile(archive, "w") as z:
            regional = set()
            if args.scope == "public":
                for code in region_codes(names):
                    paths = {f: region_path(code, f) for f in TRIO}
                    require(
                        set(paths.values()) <= set(names), "incomplete region inputs"
                    )
                    source = {f: read_source(path, pins) for f, path in paths.items()}
                    for f, data in prepare_region(
                        code, source, code in stripped
                    ).items():
                        write_member(z, files, derived, paths[f], data)
                    regional.update(paths.values())
            for name in sorted(set(names) - regional):
                write_member(z, files, derived, name, read_source(name, pins))
        manifest["packages"][group] = dict(
            **package_info(args.scope, group, names),
            files=files,
            size=archive.stat().st_size,
            sha256=digest(archive.read_bytes()),
        )
    raw = (
        json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    ).encode()
    (stage / "manifest.json").write_bytes(raw)
    print("manifest SHA-256", digest(raw))


class SecureRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        require(urlsplit(newurl).scheme == "https", "redirect requires HTTPS")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(address, limit):
    url = urlsplit(address)
    if url.scheme:
        require(
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in ("localhost", "127.0.0.1", "::1")
            ),
            "HTTPS required",
        )
        stream = build_opener(SecureRedirect).open(address, timeout=60)
    else:
        path = Path(address).absolute()
        require(path.resolve() == path, "symlink in input path")
        stream = path.open("rb")
    with stream:
        data = stream.read(limit + 1)
    require(len(data) <= limit, "file too large")
    return data


def download(args, stage):
    if args.scope == "local-only":
        require(
            not urlsplit(args.manifest).scheme,
            "local-only requires a local manifest path",
        )
    if args.scope == "local-only":
        require(args.sha256, "local-only requires an explicit --sha256")
    if args.sha256 is None:
        version = json.loads((HERE / "policy.json").read_bytes())["version"]
        args.sha256 = digest(read_source(f"releases/{version}/manifest.json", {}))
    raw = fetch(args.manifest, 8 << 20)
    require(digest(raw) == args.sha256, "manifest SHA-256 mismatch")

    def unique_fields(pairs):
        values = dict(pairs)
        require(len(values) == len(pairs), "duplicate manifest field")
        return values

    m = json.loads(raw, object_pairs_hook=unique_fields)
    require(isinstance(m, dict) and type(m.get("schema")) is int, "invalid manifest")
    version, groups, pins, stripped = inventory(args.scope)
    require(
        (m["schema"], m["scope"], m["version"]) == (1, args.scope, version),
        "manifest version/scope mismatch",
    )
    require(set(m["packages"]) == set(groups), "incomplete package list")
    selected = set(groups) if not args.county else {"shared", *args.county}
    require(selected <= groups.keys(), "unknown county")
    pins.update(transformed_pins(stripped))
    for group in sorted(selected):
        pkg = m["packages"][group]
        files = pkg["files"]
        require(set(files) == set(groups[group]), "unexpected file inventory")
        size = pkg["size"]
        require(type(size) is int and 0 <= size <= 1 << 30, "invalid archive size")
        metadata = package_info(args.scope, group, groups[group])
        require(
            all(pkg.get(k) == v for k, v in metadata.items()),
            "incorrect package description",
        )
        archive = metadata["filename"]
        address = (
            urljoin(args.manifest, archive)
            if urlsplit(args.manifest).scheme
            else str(Path(args.manifest).with_name(archive))
        )
        data = fetch(address, size)
        require(
            len(data) == size and digest(data) == pkg["sha256"],
            "archive SHA-256 mismatch: " + group,
        )
        with ZipFile(io.BytesIO(data)) as z:
            require(sorted(z.namelist()) == sorted(files), "unexpected archive members")
            for info in z.infolist():
                name = info.filename
                require(
                    (info.external_attr >> 16) & 0o170000 in (0, 0o100000),
                    "non-regular archive member",
                )
                require(
                    info.file_size == files[name]["size"]
                    and info.file_size <= 512 << 20,
                    "invalid file size",
                )
                if name in pins:
                    require(
                        files[name]["sha256"] == pins[name],
                        "unreviewed data version: " + name,
                    )
                member = z.read(info)
                if args.scope == "public" and name not in pins:
                    require(member == read_source(name, {}), "notice mismatch: " + name)
                require(
                    digest(member) == files[name]["sha256"],
                    "member SHA-256 mismatch: " + name,
                )
                path = stage / name
                path.parent.mkdir(parents=True, exist_ok=True)
                if path.exists():
                    require(path.read_bytes() == member, "inconsistent notice")
                else:
                    path.write_bytes(member)
        if args.scope == "public":
            for code in region_codes(files):
                region = {f: (stage / region_path(code, f)).read_bytes() for f in TRIO}
                verify_region(code, region, False)

    if args.scope == "public":
        (stage / "installed-counties.json").write_text(
            json.dumps(sorted(selected - {"shared"})) + "\n"
        )


def verify(directory):
    directory = directory.absolute()
    require(
        directory.resolve() == directory and directory.is_dir(),
        "invalid input directory",
    )
    _, groups, pins, stripped = inventory("public")
    pins.update(transformed_pins(stripped))
    receipt = directory / "installed-counties.json"
    require(
        receipt.is_file() and not receipt.is_symlink(),
        "missing or invalid installed-counties.json",
    )
    counties = json.loads(receipt.read_bytes())
    require(
        isinstance(counties, list)
        and counties
        and counties == sorted(set(counties))
        and all(c != "shared" and c in groups for c in counties),
        "invalid installed counties",
    )
    expected = {name for c in ["shared", *counties] for name in groups[c]}
    allowed_dirs = {parent for name in expected for parent in Path(name).parents}
    seen = set()
    for path in directory.rglob("*"):
        rel = path.relative_to(directory)
        require(not path.is_symlink(), "unexpected symlink: " + str(rel))
        if path.is_dir():
            require(rel in allowed_dirs, "unexpected directory: " + str(rel))
            continue
        if path == receipt:
            continue
        name = rel.as_posix()
        require(path.is_file() and name in expected, "unexpected file: " + name)
        wanted = pins[name] if name in pins else digest(read_source(name, {}))
        require(
            digest(path.read_bytes()) == wanted, "installed SHA-256 mismatch: " + name
        )
        seen.add(name)
    require(
        seen == expected,
        "missing installed files: " + ", ".join(sorted(expected - seen)),
    )
    return {
        "counties": counties,
        "ruleCounties": [
            c
            for c in counties
            if any(
                n.startswith("data/district-rules/") and n.endswith("/rules.json")
                for n in groups[c]
            )
        ],
    }


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    for command in ("pack", "download"):
        p = sub.add_parser(command)
        p.add_argument("--scope", choices=["public", "local-only"], default="public")
        p.add_argument("--out", type=Path)
        if command == "download":
            p.add_argument(
                "--manifest",
                help="manifest.json path or HTTPS URL (default: local pack, then GitHub Release)",
            )
            p.add_argument("--sha256", help="trusted manifest SHA-256")
            p.add_argument(
                "--county", action="append", help="county code (default: all)"
            )
    check = sub.add_parser("verify")
    check.add_argument(
        "--input-dir", type=Path, default=ROOT / ".data-release/public/download"
    )
    args = parser.parse_args()
    if args.command == "download" and args.manifest is None:
        local = ROOT / ".data-release" / args.scope / "pack/manifest.json"
        policy = json.loads((HERE / "policy.json").read_bytes())
        args.manifest = (
            policy["downloadUrl"]
            if args.scope == "public" and not local.exists()
            else str(local)
        )
        print("manifest", args.manifest)
    if args.command == "verify":
        print(json.dumps(verify(args.input_dir)))
        return
    out = (args.out or ROOT / ".data-release" / args.scope / args.command).absolute()
    require(
        not out.exists()
        and not out.is_symlink()
        and out.resolve() == out
        and ROOT / "data" not in (out, *out.parents),
        "choose an unused output outside data/",
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        stage = Path(temp) / "stage"
        stage.mkdir()
        (pack if args.command == "pack" else download)(args, stage)
        os.rename(stage, out)
    print(out)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, BadZipFile) as error:
        raise SystemExit(str(error))
