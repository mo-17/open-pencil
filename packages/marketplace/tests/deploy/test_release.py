"""Failure-path acceptance for the fixed, unprivileged release command."""
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = next(parent for parent in Path(__file__).resolve().parents if (parent / "bun.lock").is_file())
sys.path.insert(0, str(ROOT / "packages/marketplace/deploy/accounts/release"))
from engine import Publisher, database_digest, database_version
from model import ReleaseError, snapshot
from setup import install_programs


class Runtime:
    def __init__(self, host):
        self.host = host
        self.running = True
        self.actions = []
        self.migrations = 0
        self.fail_live_migration = False
        self.corrupt_trial = False
        self.corrupt_display = False
        self.unhealthy = False
        self.write_after_start = False
        self.mail_regression = False

    def authorize(self):
        pass

    def active(self):
        return self.running

    def current_new(self):
        return os.readlink(self.host.accounts / "current") == "releases/next"

    def health(self):
        return {"ready": self.running and not (self.current_new() and self.unhealthy),
                "mailReady": not (self.current_new() and self.mail_regression)}

    def wait_health(self):
        return self.health()

    def control(self, action):
        self.actions.append(action)
        self.running = action == "start"
        if action == "start" and self.current_new() and self.write_after_start:
            with sqlite3.connect(self.host.database) as db:
                db.execute("INSERT OR IGNORE INTO user VALUES ('new-registration','new@example.test')")

    def migrate(self, bundle, config):
        self.migrations += 1
        target = json.loads(config.read_text())["databasePath"]
        with sqlite3.connect(target) as db:
            db.execute("INSERT OR IGNORE INTO marketplace_account_version VALUES (3)")
            db.execute("CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, email TEXT)")
            if self.corrupt_display:
                db.execute("DELETE FROM marketplace_catalog_display")
            if self.corrupt_trial:
                db.execute("DELETE FROM session")
        if self.fail_live_migration and self.migrations == 2:
            raise ReleaseError("migration_failed")


class ReleaseAcceptance(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="openpencil-release-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        base = self.root / "private"
        web = self.root / "public"
        accounts = base / "accounts"
        (accounts / "releases/original").mkdir(parents=True)
        (accounts / "releases/original/accounts.js").write_text("original bundle")
        (accounts / "data").mkdir()
        (accounts / "accounts.env").write_text("TEST_SECRET=secret-only-in-private-config")
        (web / "releases/original/learn").mkdir(parents=True)
        (web / "releases/original/learn/index.html").write_text("existing classroom")
        (web / "releases/original/index.html").write_text("existing marketplace")
        (accounts / "current").symlink_to("releases/original")
        (web / "current").symlink_to("releases/original")
        self.host = Publisher(base, web, None)
        self.runtime = Runtime(self.host)
        self.host.runtime = self.runtime
        with sqlite3.connect(self.host.database) as db:
            db.execute("CREATE TABLE marketplace_account_version (version INTEGER PRIMARY KEY)")
            db.execute("INSERT INTO marketplace_account_version VALUES (2)")
            for table in ("user", "account", "session", "verification", "marketplace_account_administrators", "marketplace_smtp_settings"):
                db.execute('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, value TEXT)')
                db.execute('INSERT INTO "' + table + '" VALUES (?,?)', (table, "retained-" + table))
        self.host.config.write_text(json.dumps({"databasePath": str(self.host.database), "port": 43123}))
        self.stage = base / "accounts-staging/next"
        (self.stage / "web/admin").mkdir(parents=True)
        (self.stage / "accounts.js").write_text("next bundle")
        (self.stage / "web/admin/index.html").write_text("user directory and verification history")
        self.data = {"format": "openpencil.marketplace.accounts-release", "version": 1, "releaseId": "next",
                     "baseRelease": "original", "baseWebRelease": "original", "databaseVersion": 3,
                     "files": {name: hashlib.sha256((self.stage / name).read_bytes()).hexdigest()
                               for name in ("accounts.js", "web/admin/index.html")}}
        self.save_manifest()
        self.original = database_digest(self.host.database)

    def save_manifest(self):
        (self.stage / "release.json").write_text(json.dumps(self.data))

    def assert_original_service(self):
        self.assertEqual(os.readlink(self.host.accounts / "current"), "releases/original")
        self.assertEqual(os.readlink(self.host.web / "current"), "releases/original")
        self.assertEqual(database_digest(self.host.database), self.original)
        self.assertTrue(self.runtime.running)

    def test_success_preserves_accounts_sessions_smtp_and_classroom(self):
        before = database_digest(self.host.database, retained_only=True)
        result = self.host.publish("next")
        self.assertEqual(result["outcome"], "succeeded")
        self.assertEqual(self.runtime.actions, ["stop", "start"])
        self.assertEqual(database_version(self.host.database), 3)
        self.assertEqual(database_digest(self.host.database, retained_only=True), before)
        self.assertEqual((self.host.web / "current/learn/index.html").read_text(), "existing classroom")
        self.assertEqual((self.host.web / "current/admin/index.html").read_text(), "user directory and verification history")
        self.assertEqual((self.host.accounts / "accounts.env").read_text(), "TEST_SECRET=secret-only-in-private-config")
        self.assertEqual(Path(result["backupPath"]).stat().st_mode & 0o777, 0o600)
        self.assertFalse((self.host.state / "pending.json").exists())
        self.assertNotIn("secret-only", json.dumps(self.host.status()))

    def test_corrupt_package_never_interrupts_service(self):
        (self.stage / "accounts.js").write_text("modified after upload")
        with self.assertRaisesRegex(ReleaseError, "digest_mismatch"):
            self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])
        self.assert_original_service()

    def test_stale_base_never_interrupts_service(self):
        self.data["baseRelease"] = "outdated"
        self.save_manifest()
        with self.assertRaisesRegex(ReleaseError, "stale_base"):
            self.host.publish("next")
        self.assert_original_service()

    def test_unsafe_paths_and_symlinks_rejected(self):
        for path in ("../accounts.env", "/etc/passwd", "web/../accounts.env", "web/.env", "web/admin/run.sh"):
            with self.subTest(path=path):
                self.data["files"] = {"accounts.js": "a" * 64, path: "b" * 64}
                self.save_manifest()
                with self.assertRaises(ReleaseError):
                    self.host.publish("next")
        self.assert_original_service()

    def test_public_payload_cannot_follow_private_symlink(self):
        (self.stage / "web/admin/index.html").unlink()
        (self.stage / "web/admin/index.html").symlink_to(self.host.accounts / "accounts.env")
        with self.assertRaisesRegex(ReleaseError, "symlink"):
            self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])

    def test_static_copy_rejects_existing_symlink(self):
        (self.host.web / "current/leak.html").symlink_to(self.host.accounts / "accounts.env")
        with self.assertRaisesRegex(ReleaseError, "unsafe_static"):
            self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])

    def test_trial_migration_detects_identity_loss_before_downtime(self):
        self.runtime.corrupt_trial = True
        with self.assertRaisesRegex(ReleaseError, "preservation_failed"):
            self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])
        self.assert_original_service()

    def test_trial_preserves_catalog_display_and_account_operation_history(self):
        with sqlite3.connect(self.host.database) as db:
            for table in ("marketplace_catalog_display", "marketplace_catalog_display_audit", "marketplace_account_user_audit"):
                db.execute('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, value TEXT)')
                db.execute('INSERT INTO "' + table + '" VALUES (?,?)', (table, "retained content"))
        self.original = database_digest(self.host.database)
        self.runtime.corrupt_display = True
        with self.assertRaisesRegex(ReleaseError, "preservation_failed"):
            self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])
        self.assert_original_service()

    def test_failed_live_migration_restores_database_and_service(self):
        self.runtime.fail_live_migration = True
        with self.assertRaisesRegex(ReleaseError, "outcome=rolled-back"):
            self.host.publish("next")
        self.assert_original_service()
        self.assertFalse((self.host.state / "pending.json").exists())

    def test_failed_start_without_writes_safely_rolls_back(self):
        self.runtime.unhealthy = True
        with self.assertRaisesRegex(ReleaseError, "outcome=rolled-back"):
            self.host.publish("next")
        self.assert_original_service()

    def test_mail_readiness_regression_rolls_back(self):
        self.runtime.mail_regression = True
        with self.assertRaisesRegex(ReleaseError, "outcome=rolled-back"):
            self.host.publish("next")
        self.assert_original_service()

    def test_new_registration_is_never_erased_by_rollback(self):
        self.runtime.unhealthy = True
        self.runtime.write_after_start = True
        with self.assertRaisesRegex(ReleaseError, "needs-review-database-changed"):
            self.host.publish("next")
        with sqlite3.connect(self.host.database) as db:
            self.assertEqual(db.execute("SELECT value FROM user WHERE id='new-registration'").fetchone()[0], "new@example.test")
        self.assertEqual(database_version(self.host.database), 3)
        self.assertEqual(os.readlink(self.host.accounts / "current"), "releases/next")
        self.assertTrue(self.host.status()["pendingReview"])
        with self.assertRaisesRegex(ReleaseError, "requires_review"):
            self.host.publish("next")

    def test_concurrent_publication_is_rejected(self):
        with self.host.locked():
            with self.assertRaisesRegex(ReleaseError, "another_release"):
                self.host.publish("next")
        self.assert_original_service()

    def test_database_downgrade_is_rejected(self):
        self.data["databaseVersion"] = 1
        self.save_manifest()
        with self.assertRaisesRegex(ReleaseError, "downgrade"):
            self.host.publish("next")

    def test_duplicate_manifest_fields_are_rejected(self):
        (self.stage / "release.json").write_text('{"version":1,"version":2}')
        with self.assertRaisesRegex(ReleaseError, "duplicate_manifest"):
            self.host.publish("next")

    def test_snapshot_is_independent_of_later_staging_edits(self):
        destination = self.root / "snapshot"
        snapshot(self.stage, destination, self.data)
        (self.stage / "web/admin/index.html").write_text("changed later")
        self.assertEqual((destination / "web/admin/index.html").read_text(), "user directory and verification history")

    def test_insufficient_space_does_not_stop_service(self):
        with patch("engine.shutil.disk_usage", return_value=type("Disk", (), {"free": 0})()):
            with self.assertRaisesRegex(ReleaseError, "insufficient_free_space"):
                self.host.publish("next")
        self.assertEqual(self.runtime.actions, [])

    def test_installed_programs_remain_readable_with_private_umask(self):
        previous = os.umask(0o077)
        try:
            library = self.root / "installed-programs"
            library.mkdir(mode=0o755)
            source = ROOT / "packages/marketplace/deploy/accounts/release"
            payloads = {name: (source / name).read_bytes() for name in ("command.py", "engine.py", "model.py")}
            install_programs(library, payloads)
        finally:
            os.umask(previous)
        self.assertEqual(library.stat().st_mode & 0o777, 0o755)
        for path in library.iterdir():
            self.assertEqual(path.stat().st_mode & 0o777, 0o644)
        result = subprocess.run([sys.executable, "-B", str(library / "command.py"), "--help"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
