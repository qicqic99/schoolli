"""確認版本庫只含程式：正式資料、建置輸出、內部紀錄與個資不得進入提交。

預設檢查目前的索引。加上 --history 時檢查所有提交曾出現的物件。
"""

import gzip
import re
import subprocess
import sys

FORBIDDEN = re.compile(r"(data|dist|\.data-release|\.build|\.scratch)/|\.env(\.|$)")
# 現有最大檔為 543 KB 的斗六測試樣本。
LIMIT = 700_000
PRIVATE = {
    "電子郵件": rb"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|tw|io|me)\b",
    "本機路徑": rb"/(?:home|Users)/[\w.-]+/|[A-Z]:\\+Users\\+",
    "金鑰": rb"gh[pousr]_\w{20,}|github_pat_\w+|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY",
}
ALLOWED = re.compile(rb".*@users\.noreply\.github\.com|noreply@anthropic\.com")


def git(*args, **options):
    return subprocess.run(["git", *args], check=True, capture_output=True, **options).stdout


def objects(history):
    if not history:
        for entry in git("ls-files", "-s", "-z").decode().split("\0")[:-1]:
            meta, name = entry.split("\t", 1)
            yield meta.split()[1], name
        return
    for line in git("rev-list", "--objects", "--all").decode().splitlines():
        sha, _, name = line.partition(" ")
        yield sha, name


def problems(history):
    entries = list(objects(history))
    batch = git("cat-file", "--batch", input="\n".join(sha for sha, _ in entries).encode() + b"\n")
    offset = 0
    for _, name in entries:
        end = batch.index(b"\n", offset)
        _, kind, size = batch[offset:end].split()
        content = batch[end + 1 : end + 1 + int(size)]
        offset = end + 2 + int(size)
        if name and FORBIDDEN.match(name + ("/" if kind == b"tree" else "")):
            yield f"{name}：不應提交的路徑"
        if kind == b"tree":
            continue
        if len(content) > LIMIT:
            yield f"{name}：{len(content):,} 位元組，超過 {LIMIT:,}"
        if content.startswith(b"\x1f\x8b"):
            content = gzip.decompress(content)
        for label, pattern in PRIVATE.items():
            for found in set(re.findall(pattern, content)):
                if not ALLOWED.fullmatch(found):
                    yield f"{name or '提交訊息'}：疑似{label} {found.decode(errors='replace')}"


def main():
    found = sorted(set(problems("--history" in sys.argv[1:])))
    if found:
        raise SystemExit("\n".join(found))
    print("版本庫只含程式與文件")


if __name__ == "__main__":
    main()
