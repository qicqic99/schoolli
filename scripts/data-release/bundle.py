"""Combine the sealed public release without recompressing its ZIP shards."""

import argparse
import json
import os
import tempfile
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from release import ROOT, archive_name, digest, inventory, read_source, require


def bundle(source, output):
    version, groups, _, _ = inventory("public")
    trusted = read_source(f"releases/{version}/manifest.json", {})
    manifest = json.loads(trusted)
    require(
        manifest["scope"] == "public"
        and manifest["version"] == version
        and manifest["packages"].keys() == groups.keys(),
        "invalid trusted inventory",
    )
    files = {"manifest.json": (len(trusted), digest(trusted))}
    for group, package in manifest["packages"].items():
        name = archive_name("public", group)
        require(package["filename"] == name, "invalid package filename")
        files[name] = (package["size"], package["sha256"])
    require(
        source.resolve() == source.absolute() and source.is_dir(),
        "invalid source directory",
    )
    require(
        {p.name for p in source.iterdir()} == files.keys(),
        "unexpected or missing release files",
    )
    require(
        not os.path.lexists(output)
        and source.resolve() not in output.resolve().parents,
        "choose unused output outside the release directory",
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent) as temp:
        with ZipFile(temp, "w", compression=ZIP_STORED) as archive:
            for name, (size, pin) in sorted(files.items()):
                path = source / name
                require(
                    not path.is_symlink()
                    and path.is_file()
                    and path.stat().st_size == size,
                    "invalid file or size: " + name,
                )
                data = path.read_bytes()
                require(digest(data) == pin, "SHA-256 mismatch: " + name)
                archive.writestr(ZipInfo(name), data)
        temp.flush()
        os.link(temp.name, output)
    print(output)


if __name__ == "__main__":
    version = json.loads((ROOT / "scripts/data-release/policy.json").read_bytes())[
        "version"
    ]
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--input-dir", type=Path, default=ROOT / ".data-release/public/pack"
    )
    parser.add_argument(
        "--out", type=Path, default=ROOT / ".data-release" / f"SchoolLi-{version}.zip"
    )
    args = parser.parse_args()
    try:
        bundle(args.input_dir, args.out)
    except (OSError, ValueError) as error:
        raise SystemExit(str(error))
