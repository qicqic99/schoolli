"""Publish fixed-header normalized gzip inputs and their hash manifests."""
import gzip
import hashlib
import io
import json


def write_snapshot(directory, content, *, extra_manifest=None, include_compression=True, sort_manifest_keys=False):
    output = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=output, compresslevel=9, mtime=0) as stream:
        stream.write(content)
    compressed = output.getvalue()
    manifest = {'formatVersion': 1, 'file': 'input.json.gz'}
    if include_compression:
        manifest['compression'] = {'format': 'gzip', 'level': 9, 'mtime': 0, 'filename': ''}
    manifest['sha256'] = hashlib.sha256(compressed).hexdigest()
    manifest['bytes'] = len(compressed)
    manifest.update(extra_manifest or {})
    directory.mkdir(parents=True, exist_ok=True)
    (directory/'input.json.gz').write_bytes(compressed)
    (directory/'input-manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, sort_keys=sort_manifest_keys, indent=2)+'\n', encoding='utf8')
    return manifest
