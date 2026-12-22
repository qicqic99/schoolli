"""Round-trip checks with a small isolated release policy."""

import gzip
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/data-release/release.py"


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        folder = self.root / "scripts/data-release"
        folder.mkdir(parents=True)
        self.script = folder / "release.py"
        shutil.copyfile(SCRIPT, self.script)
        shutil.copy(SCRIPT.with_name("region_snapshot.py"), folder)
        groups = {
            "shared": ["data/common"],
            "63000": ["data/taipei"],
            "64000": ["data/kaohsiung"],
        }
        pins = {}
        (self.root / "data").mkdir()
        for paths in groups.values():
            for name in paths:
                (self.root / name).write_text(name)
                pins[name] = hashlib.sha256(name.encode()).hexdigest()
        (self.root / "NOTICE").write_text("fixture")
        (folder / "policy.json").write_text(
            json.dumps(
                {
                    "version": "sample",
                    "publicFiles": groups,
                    "publicHashes": pins,
                    "notices": ["NOTICE"],
                }
            )
        )
        (folder / "local-files.json").write_text(json.dumps(groups))
        self.pack = self.root / "pack"
        self.restored = self.root / "restored"
        self.cli("pack", "--out", self.pack)
        self.manifest = self.pack / "manifest.json"
        self.pin = hashlib.sha256(self.manifest.read_bytes()).hexdigest()

    def cli(self, *args, ok=True):
        result = subprocess.run(
            [sys.executable, self.script, *args], check=False, capture_output=True
        )
        self.assertEqual(result.returncode == 0, ok, result.stderr)

    def restore(self, *args, ok=True):
        self.cli(
            "download",
            "--manifest",
            self.manifest,
            "--sha256",
            self.pin,
            "--out",
            self.restored,
            *args,
            ok=ok,
        )

    def test_default_pinned_release(self):
        trusted = self.root / "releases/sample"
        trusted.mkdir(parents=True)
        shutil.copy(self.manifest, trusted)
        default_pack = self.root / ".data-release/public/pack"
        shutil.copytree(self.pack, default_pack)
        self.cli("download", "--out", self.restored)
        altered = default_pack / "manifest.json"
        altered.write_bytes(altered.read_bytes() + b" ")
        new = self.root / "failed"
        self.cli("download", "--out", new, ok=False)
        self.assertFalse(new.exists())
        private = self.root / "private"
        self.cli("pack", "--scope", "local-only", "--out", private)
        self.cli(
            "download",
            "--scope",
            "local-only",
            "--manifest",
            private / "manifest.json",
            "--out",
            new,
            ok=False,
        )
        self.assertFalse(new.exists())

    def test_download_checks_notice_before_delivery(self):
        (self.root / "NOTICE").write_text("modified")
        self.restore(ok=False)
        self.assertFalse(self.restored.exists())

    def test_public_bundle(self):
        script = self.script.with_name("bundle.py")
        shutil.copy(SCRIPT.with_name("bundle.py"), script)
        sealed = self.root / "releases/sample"
        sealed.mkdir(parents=True)
        shutil.copy(self.manifest, sealed)

        def bundle(output, ok=True):
            result = subprocess.run(
                [sys.executable, script, "--input-dir", self.pack, "--out", output],
                capture_output=True,
                check=False,
            )
            self.assertEqual(result.returncode == 0, ok, result.stderr)

        output = self.root / "national.zip"
        bundle(output)
        with ZipFile(output) as archive:
            self.assertEqual(
                archive.namelist(), sorted(p.name for p in self.pack.iterdir())
            )
            for info in archive.infolist():
                self.assertEqual(info.compress_type, 0)
                self.assertEqual(
                    archive.read(info), (self.pack / info.filename).read_bytes()
                )
        second = self.root / "repeat.zip"
        bundle(second)
        self.assertEqual(second.read_bytes(), output.read_bytes())
        bundle(output, ok=False)
        second.unlink()
        extra = self.pack / "extra"
        extra.touch()
        bundle(second, ok=False)
        extra.unlink()
        target = self.pack / "shared.zip"
        data = target.read_bytes()
        target.write_bytes(bytes([data[0] ^ 1]) + data[1:])
        bundle(second, ok=False)
        self.assertFalse(second.exists())

    def test_subset(self):
        self.restore("--county", "63000")
        self.assertEqual(
            {p.name for p in self.restored.rglob("*") if p.is_file()},
            {"common", "taipei", "NOTICE", "installed-counties.json"},
        )
        self.restore(ok=False)

    def test_full(self):
        self.restore()
        for p in (self.root / "data").iterdir():
            self.assertEqual(
                p.read_bytes(), (self.restored / "data" / p.name).read_bytes()
            )

    def test_damage(self):
        (self.pack / "64000.zip").write_bytes(b"bad")
        self.restore(ok=False)
        self.assertFalse(self.restored.exists())

    def test_missing_and_changed(self):
        path = self.root / "data/taipei"
        path.unlink()
        self.cli("pack", "--out", self.restored, ok=False)
        path.write_text("changed")
        self.cli("pack", "--out", self.restored, ok=False)
        path.unlink()
        path.symlink_to(self.root / "data/common")
        self.cli("pack", "--out", self.restored, ok=False)

    def test_path_traversal(self):
        archive = self.pack / "63000.zip"
        with ZipFile(archive, "a") as package:
            package.writestr("../escape", b"bad")
        meta = json.loads(self.manifest.read_bytes())
        raw = archive.read_bytes()
        meta["packages"]["63000"].update(
            size=len(raw), sha256=hashlib.sha256(raw).hexdigest()
        )
        self.manifest.write_text(json.dumps(meta))
        self.pin = hashlib.sha256(self.manifest.read_bytes()).hexdigest()
        self.restore(ok=False)
        self.assertFalse((self.root / "escape").exists())
        self.assertFalse(self.restored.exists())

    def test_reproducible_and_unknown_files(self):
        (self.root / "data/unknown").write_text("private")
        second = self.root / "second"
        self.cli("pack", "--out", second)
        for item in self.pack.iterdir():
            self.assertEqual(item.read_bytes(), (second / item.name).read_bytes())

    def use_release_url(self, address):
        policy = self.script.with_name("policy.json")
        policy.write_text(
            json.dumps({**json.loads(policy.read_text()), "downloadUrl": address})
        )
        trusted = self.root / "releases/sample"
        trusted.mkdir(parents=True)
        shutil.copy(self.pack / "manifest.json", trusted)

    def test_http(self):
        handler = partial(SimpleHTTPRequestHandler, directory=self.pack)
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                self.manifest = f"http://127.0.0.1:{server.server_port}/manifest.json"
                self.restore("--county", "63000")
                self.use_release_url(self.manifest)
                out = self.root / "from-release"
                self.cli("download", "--county", "64000", "--out", out)
                self.assertTrue((out / "data/kaohsiung").is_file())
            finally:
                server.shutdown()
                worker.join()

    def test_modified_member(self):
        archive = self.pack / "63000.zip"
        with ZipFile(archive, "w") as z:
            z.writestr("data/taipei", "data/Taipei")
            z.writestr("NOTICE", "fixture")
        meta = json.loads(self.manifest.read_bytes())
        raw = archive.read_bytes()
        meta["packages"]["63000"].update(
            size=len(raw), sha256=hashlib.sha256(raw).hexdigest()
        )
        self.manifest.write_text(json.dumps(meta))
        self.pin = hashlib.sha256(self.manifest.read_bytes()).hexdigest()
        self.restore(ok=False)
        self.assertFalse(self.restored.exists())

    def test_malformed(self):
        self.manifest.write_bytes(b"[]")
        self.pin = hashlib.sha256(b"[]").hexdigest()
        self.restore(ok=False)

    def test_strip_mappings_and_keep_exact_coordinates(self):
        sys.path.insert(0, str(SCRIPT.parent))
        from region_snapshot import prepare_region

        code = "63000010"
        folder = self.root / "data/regions" / code
        folder.mkdir(parents=True)
        source = {"sha256": "a" * 64}
        config = {
            "region": {"code": code, "countyCode": "63000"},
            "schoolAddressMappings": [{"note": "commas, }, nested"}],
            "aliases": [],
        }
        snapshot = (
            json.dumps(
                {
                    "config": config,
                    "sources": {"addresses": source},
                    "addresses": ["numeric-placeholder"],
                }
            )
            .replace('"numeric-placeholder"', "1.02345000000000000000000009")
            .encode()
        )
        packed = gzip.compress(snapshot)
        metadata = {
            "formatVersion": 1,
            "file": "input.json.gz",
            "bytes": len(packed),
            "sha256": hashlib.sha256(packed).hexdigest(),
        }
        files = {
            "input.json.gz": packed,
            "config.json": json.dumps(
                dict(config, sources={"addresses": source})
            ).encode(),
            "input-manifest.json": json.dumps(metadata).encode(),
        }
        result = prepare_region(code, files, True)
        self.assertIn(
            b"1.02345000000000000000000009", gzip.decompress(result["input.json.gz"])
        )
        self.assertNotIn(
            b"schoolAddressMappings", gzip.decompress(result["input.json.gz"])
        )
        self.assertNotIn(b"schoolAddressMappings", result["config.json"])
        self.assertEqual(
            json.loads(result["input-manifest.json"])["sha256"],
            hashlib.sha256(result["input.json.gz"]).hexdigest(),
        )
        with self.assertRaises(ValueError):
            prepare_region(code, files, False)
        policy_path = self.script.with_name("policy.json")
        policy = json.loads(policy_path.read_text())
        transformed = {}
        for name, data in files.items():
            path = folder / name
            path.write_bytes(data)
            key = str(path.relative_to(self.root))
            policy["publicFiles"]["63000"].append(key)
            policy["publicHashes"][key] = hashlib.sha256(data).hexdigest()
            transformed[key] = hashlib.sha256(result[name]).hexdigest()
        policy["stripSchoolAddressMappings"] = [code]
        policy_path.write_text(json.dumps(policy))
        self.script.with_name("transformed-sha256.json").write_text(
            json.dumps(transformed)
        )
        newpack = self.root / "transformed"
        self.cli("pack", "--out", newpack)
        self.manifest = newpack / "manifest.json"
        self.pin = hashlib.sha256(self.manifest.read_bytes()).hexdigest()
        self.restore()
        for name, data in result.items():
            self.assertEqual(
                (self.restored / folder.relative_to(self.root) / name).read_bytes(),
                data,
            )
            self.assertEqual((folder / name).read_bytes(), files[name])

    def test_verify(self):
        self.restore()

        def verify(ok):
            self.cli("verify", "--input-dir", self.restored, ok=ok)

        verify(True)
        extra = self.restored / "extra"
        extra.write_text("private")
        verify(False)
        extra.unlink()
        notice = self.restored / "NOTICE"
        notice.write_text("changed")
        verify(False)
        notice.unlink()
        notice.symlink_to(self.root / "NOTICE")
        verify(False)
        notice.unlink()
        notice.write_text("fixture")
        target = self.restored / "data/kaohsiung"
        target.write_text("changed")
        verify(False)
        target.unlink()
        verify(False)

    def test_scope_and_pin(self):
        self.restore("--scope", "local-only", ok=False)
        self.pin = "0" * 64
        self.restore(ok=False)
        self.assertFalse(self.restored.exists())


if __name__ == "__main__":
    unittest.main()
