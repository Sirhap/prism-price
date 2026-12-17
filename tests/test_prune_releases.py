"""Run from the project root with python3 -B -m unittest discover -s tests -p test_prune_releases.py."""
import tempfile
import unittest
from pathlib import Path

from deploy.huoshan.prune_releases import MODULES, prune


class ReleaseRetention(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.modules = self.base / "shared/node_modules"
        (self.modules / "miniflare").mkdir(parents=True)
        self.releases = self.base / "releases"
        self.bundles = self.base / "backups"
        self.history = self.base / ".successful-releases"
        self.current = self.base / "current"
        self.names = [self.make_release(i) for i in range(1, 6)]

    def make_release(self, index):
        commit = str(index) * 40
        name = f"20261217-00000{index}-{commit[:12]}"
        path = self.releases / name
        (path / "deploy/huoshan").mkdir(parents=True)
        (path / "deploy/huoshan/server.mjs").touch()
        (path / MODULES).symlink_to(self.modules)
        (path / "public").mkdir()
        (path / "public/index.html").touch()
        (path / "RELEASE_COMMIT").write_text(commit + "\n")
        bundle = self.bundles / name
        bundle.mkdir(parents=True)
        (bundle / "release.tar.gz").touch()
        (bundle / "home.html").touch()
        return name

    def switch(self, name):
        self.current.unlink(missing_ok=True)
        self.current.symlink_to(self.releases / name)

    def test_failed_version_is_excluded_and_rollback_is_kept(self):
        first, second, _, failed, latest = self.names
        self.switch(second)
        self.assertEqual(prune(self.base, second, first, True), (0, 0))
        self.assertTrue((self.releases / first).exists())
        self.switch(latest)
        # The operator rolled back to first. The two intermediate builds never passed.
        self.assertEqual(prune(self.base, latest, first), (2, 2))
        self.assertTrue((self.bundles / failed).exists())
        self.assertEqual(self.history.read_text().splitlines(), [second, first])
        self.assertEqual(prune(self.base, latest, first, True), (2, 2))
        for parent in [self.releases, self.bundles]:
            self.assertEqual({p.name for p in parent.iterdir()}, {latest, first, second})
        self.assertEqual(prune(self.base, latest, first, True), (0, 0))

    def test_protect_shared_runtime_symlinks_and_maintenance_files(self):
        owner, old, third, previous, latest = self.names
        runtime = self.releases / owner / MODULES
        runtime.unlink()
        self.modules.rename(runtime)
        for name in self.names[1:]:
            link = self.releases / name / MODULES
            link.unlink()
            link.symlink_to(runtime)
        migration = self.bundles / old / "pre-migration.sqlite"
        migration.touch()
        linked = self.bundles / "20260101-120000-aaaaaaaaaaaa"
        linked.symlink_to(self.bundles / latest)
        (self.releases / old / "state").mkdir()
        self.history.write_text(third + "\n")
        self.switch(latest)
        prune(self.base, latest, previous, True)
        self.assertTrue((self.current / MODULES / "miniflare").is_dir())
        self.assertTrue((self.releases / old / "state").is_dir())
        self.assertTrue(migration.is_file())
        self.assertFalse((migration.parent / "release.tar.gz").exists())
        self.assertTrue((linked / "release.tar.gz").exists())

    def test_orphan_archive_and_unrelated_or_linked_directories(self):
        old, orphan, third, previous, latest = self.names
        self.history.write_text(third + "\n")
        self.switch(latest)
        (self.releases / orphan).rename(self.releases / "manual")
        (self.releases / orphan).symlink_to(self.current)
        (self.bundles / old).rename(self.bundles / "migration")
        prune(self.base, latest, previous, True)
        self.assertFalse((self.bundles / orphan).exists())
        self.assertFalse((self.releases / old).exists())
        self.assertTrue((self.releases / "manual").is_dir())
        self.assertTrue((self.bundles / "migration/release.tar.gz").is_file())
        self.assertTrue((self.releases / orphan).is_symlink())
        self.assertTrue((self.current / "public/index.html").is_file())

    def test_changed_current_or_incomplete_rollback_aborts_before_deletion(self):
        first, _, third, previous, latest = self.names
        self.history.write_text(third + "\n")
        self.switch(previous)
        with self.assertRaises(ValueError):
            prune(self.base, latest, previous, True)
        self.switch(latest)
        (self.releases / third / "RELEASE_COMMIT").write_text("wrong")
        with self.assertRaises(ValueError):
            prune(self.base, latest, previous, True)
        self.assertTrue((self.bundles / first / "release.tar.gz").exists())
        self.assertTrue((self.releases / first).exists())
        self.assertEqual(self.history.read_text().splitlines(), [third])
