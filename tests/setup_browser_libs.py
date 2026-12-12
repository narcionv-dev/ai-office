#!/usr/bin/env python3
"""Fetch the shared libraries Playwright's Chromium needs (no root).

Debian trixie .deb files are downloaded from deb.debian.org and unpacked into
/workspace/.browserlibs/root. verify.py prepends that path to LD_LIBRARY_PATH.
"""

import lzma
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

BASE = "https://deb.debian.org/debian"
SUITE = "trixie"
OUT = Path("/workspace/.browserlibs")
ROOT = OUT / "root"
DEBS = OUT / "debs"

SEEDS = [
    "libnspr4",
    "libnss3",
    "libatk1.0-0t64",
    "libatk-bridge2.0-0t64",
    "libdbus-1-3",
    "libcups2t64",
    "libxkbcommon0",
    "libasound2t64",
    "libcairo2",
    "libpango-1.0-0",
    "libxcomposite1",
    "libxdamage1",
    "libxfixes3",
    "libxrandr2",
    "libatspi2.0-0t64",
    "libgbm1",
    "libdrm2",
    "libxshmfence1",
    "libepoxy0",
]


def fetch(url, dest=None, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": "ai-office-setup/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read()
    if dest:
        Path(dest).parent.mkdir(parents=True, exist_ok=True)
        Path(dest).write_bytes(data)
        return None
    return data


def load_index():
    idx_path = OUT / "Packages.xz"
    if not idx_path.exists():
        print("· downloading Packages.xz")
        fetch(f"{BASE}/dists/{SUITE}/main/binary-amd64/Packages.xz", idx_path)
    raw = lzma.decompress(idx_path.read_bytes()).decode("utf-8", "replace")
    packages = {}
    provides = {}
    for block in raw.split("\n\n"):
        if not block.strip():
            continue
        fields = {}
        last = None
        for line in block.splitlines():
            if line.startswith(" ") and last:
                fields[last] += " " + line.strip()
                continue
            if ":" in line:
                k, v = line.split(":", 1)
                fields[k.strip()] = v.strip()
                last = k.strip()
        name = fields.get("Package")
        if not name:
            continue
        packages[name] = {
            "filename": fields.get("Filename"),
            "depends": fields.get("Depends", ""),
            "version": fields.get("Version", ""),
        }
        for prov in fields.get("Provides", "").split(","):
            prov = prov.strip().split("(")[0].strip()
            if prov:
                provides.setdefault(prov, name)
    return packages, provides


DEP_SPLIT = re.compile(r"\s*,\s*")
ALT_SPLIT = re.compile(r"\s*\|\s*")


def dep_names(expr):
    out = []
    for clause in DEP_SPLIT.split(expr or ""):
        if not clause:
            continue
        for alt in ALT_SPLIT.split(clause):
            name = alt.split("(")[0].split("[")[0].strip()
            name = name.split(":")[0]
            if name:
                out.append(name)
    return out


def resolve(seeds, packages, provides):
    chosen = {}
    queue = list(seeds)
    while queue:
        name = queue.pop(0)
        if name in chosen:
            continue
        real = name if name in packages else provides.get(name)
        if not real:
            print(f"  ! package not found: {name}")
            continue
        chosen[real] = packages[real]
        for dep in dep_names(packages[real]["depends"]):
            if dep not in chosen:
                queue.append(dep)
    return chosen


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    DEBS.mkdir(parents=True, exist_ok=True)
    packages, provides = load_index()
    print(f"· index: {len(packages)} packages")

    # try t64/non-t64 variants of the seeds
    seeds = []
    for s in SEEDS:
        if s in packages:
            seeds.append(s)
        elif s.endswith("t64") and s[:-3] in packages:
            seeds.append(s[:-3])
        else:
            seeds.append(s)

    chosen = resolve(seeds, packages, provides)
    print(f"· resolving {len(chosen)} packages (with dependencies)")

    for i, (name, meta) in enumerate(sorted(chosen.items()), 1):
        fn = meta["filename"]
        if not fn:
            continue
        dest = DEBS / Path(fn).name
        if not dest.exists():
            print(f"  [{i}/{len(chosen)}] {name} {meta['version']}")
            try:
                fetch(f"{BASE}/{fn}", dest)
            except Exception as exc:
                print(f"    ! download failed: {exc}")
                continue
        subprocess.run(["dpkg", "-x", str(dest), str(ROOT)], check=False)

    # remove symlinks that point nowhere, report library dirs
    libdirs = set()
    for so in ROOT.rglob("*.so*"):
        if so.is_file():
            libdirs.add(str(so.parent))
    print("\n· library dirs:")
    for d in sorted(libdirs):
        print("   ", d)
    (OUT / "libpath").write_text(":".join(sorted(libdirs)), encoding="utf-8")
    print("\n· LD_LIBRARY_PATH saved to", OUT / "libpath")


if __name__ == "__main__":
    sys.exit(main())
