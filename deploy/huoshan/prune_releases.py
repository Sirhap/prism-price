"""Keep three verified application releases. The caller holds the deployment lock."""
import argparse
import re
import shutil
import tempfile
from pathlib import Path

KEEP = 3
VERSION = re.compile(r"[0-9]{8}-[0-9]{6}-[0-9a-f]{12}")
MODULES = Path("deploy/huoshan/node_modules")
RELEASE_ENTRIES = {"RELEASE_COMMIT", "src", "public", "migrations", "deploy", "package.json",
                   "scripts", "local-sync"}
ARTIFACTS = (
    "activate-release.sh", "home.html", "admin.html", "asset.check", "sponsors.headers",
    "manifest.headers", "manifest.check", "icon.headers", "release.tar.gz",
)


def is_release(path):
    """Exclude manual directories, symlinks and unexpected state inside a checkout."""
    if not VERSION.fullmatch(path.name) or path.is_symlink() or not path.is_dir():
        return False
    marker = path / "RELEASE_COMMIT"
    if not marker.is_file() or marker.is_symlink():
        return False
    commit = marker.read_text().strip()
    return (
        re.fullmatch(r"[0-9a-f]{40}", commit) is not None
        and commit.startswith(path.name[-12:])
        and (path / "deploy/huoshan/server.mjs").is_file()
        and (path / "public/index.html").is_file()
        and not (path / "state").exists()
    )


def prune(base, active, previous, apply=False):
    releases, bundles = base / "releases", base / "backups"
    history = base / ".successful-releases"
    if any(p.is_symlink() for p in (releases, bundles, history)):
        raise ValueError("Unexpected symlink in release storage")
    if not VERSION.fullmatch(active) or not VERSION.fullmatch(previous) or previous == active:
        raise ValueError("Invalid release pair")
    if (base / "current").resolve(strict=True) != releases / active:
        raise ValueError("Active version changed")

    # Record successful switches only. A failed upload, failed health check or
    # manual rollback must never displace the actual predecessor.
    prior = history.read_text().splitlines() if history.exists() else []
    keep = list(dict.fromkeys([active, previous, *prior]))[:KEEP]
    runtimes = []
    for name in keep:
        path = releases / name
        if not VERSION.fullmatch(name) or not is_release(path):
            raise ValueError(f"Cannot verify retained release {name}")
        modules = path / MODULES
        if not (modules / "miniflare").is_dir():
            raise ValueError(f"Missing runtime dependencies in {name}")
        target = modules.resolve(strict=True)
        runtimes.append(target)
        if modules.is_symlink() and modules.readlink() != target:
            raise ValueError(f"Indirect runtime dependency link in {name}")

    print("Keeping", *keep, flush=True)
    if apply:
        with tempfile.NamedTemporaryFile("w", dir=base, delete=False) as out:
            out.writelines(name + "\n" for name in keep)
        Path(out.name).replace(history)
    if len(keep) < KEEP:
        return 0, 0

    removed = 0
    for path in sorted(releases.iterdir()):
        if path.name in keep or not is_release(path) or path.is_mount():
            continue
        # An old release may own the runtime shared by newer versions.
        if not (path / MODULES).is_symlink() or any(path in target.parents for target in runtimes):
            continue
        if any(entry.name not in RELEASE_ENTRIES for entry in path.iterdir()):
            continue
        if apply:
            shutil.rmtree(path)
        removed += 1

    purged = 0
    for folder in sorted(bundles.iterdir()):
        if folder.name in keep or not VERSION.fullmatch(folder.name):
            continue
        if folder.is_symlink() or not folder.is_dir() or folder.is_mount():
            continue
        if not (folder / "release.tar.gz").is_file():
            continue
        # Historic release folders can also contain unrelated maintenance files.
        if apply:
            for filename in ARTIFACTS:
                (folder / filename).unlink(missing_ok=True)
            if not any(folder.iterdir()):
                folder.rmdir()
        purged += 1
    return removed, purged


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("active")
    parser.add_argument("previous")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    counts = prune(Path("/opt/ldxp-cf-demo"), args.active, args.previous, args.apply)
    print("Removed" if args.apply else "Would remove", counts[0], "releases and", counts[1], "bundles")
