"""Unprivileged account releases. Service control is an injected, fixed operation."""
import fcntl
import hashlib
import json
import os
import shutil
import sqlite3
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path

from model import ReleaseError, digest_file, identifier, manifest, read_json, regular_file, snapshot


def database_version(path):
    with closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as connection:
        return connection.execute("SELECT MAX(version) FROM marketplace_account_version").fetchone()[0]


def database_digest(path, retained_only=False):
    digest = hashlib.sha256()
    with closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as connection:
        if retained_only:
            tables = ("user", "account", "session", "verification", "marketplace_account_administrators", "marketplace_smtp_settings")
            for table in tables:
                rows = connection.execute('SELECT * FROM "' + table + '" ORDER BY rowid').fetchall()
                digest.update(repr((table, rows)).encode())
            optional = ("marketplace_account_status", "marketplace_account_user_audit", "marketplace_catalog_display", "marketplace_catalog_display_audit")
            present = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            for table in optional:
                if table not in present:
                    continue
                rows = connection.execute('SELECT * FROM "' + table + '" ORDER BY rowid').fetchall()
                # New empty ledgers must not change the preservation digest during an additive migration.
                if rows:
                    digest.update(repr((table, rows)).encode())
        else:
            for line in connection.iterdump():
                digest.update(line.encode())
    return digest.hexdigest()


def backup_database(source, target):
    # Connections are scoped to functions as sqlite's context manager only commits.
    source_db = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    target_db = sqlite3.connect(target)
    try:
        source_db.backup(target_db)
    finally:
        target_db.close()
        source_db.close()
    target.chmod(0o600)


def atomic_json(path, data):
    temporary = path.with_name("." + path.name + "-" + uuid.uuid4().hex)
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    temporary.chmod(0o600)
    os.replace(temporary, path)


def current_release(root):
    link = root / "current"
    if not link.is_symlink():
        raise ReleaseError("current_release_missing")
    value = os.readlink(link)
    if not value.startswith("releases/") or value.count("/") != 1:
        raise ReleaseError("unsafe_current_release")
    release = identifier(value.removeprefix("releases/"))
    target = root / "releases" / release
    if target.is_symlink() or not target.is_dir():
        raise ReleaseError("current_release_missing")
    return release


def promote(root, release):
    temporary = root / (".current-" + uuid.uuid4().hex)
    temporary.symlink_to("releases/" + identifier(release))
    os.replace(temporary, root / "current")


def tree_size(root):
    size = 0
    for path in root.rglob("*"):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ReleaseError("unsafe_static_file")
        if path.is_file():
            size += path.stat().st_size
    return size


class Publisher:
    def __init__(self, base, web, runtime):
        self.base = Path(base)
        self.accounts = self.base / "accounts"
        self.web = Path(web)
        self.runtime = runtime
        self.state = self.accounts / "release-state"
        self.database = self.accounts / "data/accounts.sqlite"
        self.config = self.accounts / "config.json"

    @contextmanager
    def locked(self):
        if self.state.is_symlink():
            raise ReleaseError("unsafe_host_paths")
        self.state.mkdir(mode=0o700, exist_ok=True)
        with (self.state / "publish.lock").open("a") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as cause:
                raise ReleaseError("another_release_is_running") from cause
            yield

    def status(self):
        receipt = self.state / "last.json"
        return {"accountsRelease": current_release(self.accounts), "webRelease": current_release(self.web),
                "databaseVersion": database_version(self.database), "health": self.runtime.health(),
                "pendingReview": (self.state / "pending.json").exists(),
                "lastRelease": read_json(receipt) if receipt.exists() else None}

    def check(self, release):
        release = identifier(release)
        stage = self.base / "accounts-staging" / release
        data = manifest(stage, release)
        for path in (self.accounts, self.web, self.accounts / "releases", self.accounts / "data", self.web / "releases", stage.parent):
            if path.is_symlink() or not path.is_dir():
                raise ReleaseError("unsafe_host_paths")
        if self.database.is_symlink() or self.config.is_symlink():
            raise ReleaseError("unsafe_host_paths")
        if (self.state / "pending.json").exists():
            raise ReleaseError("previous_release_requires_review")
        config = read_json(self.config)
        if not isinstance(config, dict) or config.get("databasePath") != str(self.database):
            raise ReleaseError("unexpected_database_path")
        previous = current_release(self.accounts)
        previous_web = current_release(self.web)
        if previous != data["baseRelease"] or previous_web != data["baseWebRelease"]:
            raise ReleaseError("stale_base_release")
        if (self.accounts / "releases" / release).exists() or (self.web / "releases" / release).exists():
            raise ReleaseError("release_already_exists")
        if database_version(self.database) > data["databaseVersion"]:
            raise ReleaseError("database_downgrade_rejected")
        self.runtime.authorize()
        payload_size = 0
        for name, digest in data["files"].items():
            source = regular_file(stage, name)
            payload_size += source.stat().st_size
            if payload_size > 256 * 1024 * 1024:
                raise ReleaseError("release_too_large")
            if digest_file(source) != digest:
                raise ReleaseError("release_digest_mismatch")
        needed = tree_size(self.web / "releases" / previous_web) + payload_size + self.database.stat().st_size * 4 + 128 * 1024 * 1024
        if shutil.disk_usage(self.base).free < needed or shutil.disk_usage(self.web).free < needed:
            raise ReleaseError("insufficient_free_space")
        if not self.runtime.active() or not self.runtime.health().get("ready"):
            raise ReleaseError("existing_service_unhealthy")
        return data

    def publish(self, release):
        with self.locked():
            return self._publish(identifier(release))

    def _publish(self, release):
        data = self.check(release)
        work = self.state / (release + "-" + uuid.uuid4().hex)
        work.mkdir(mode=0o700)
        receipt = {"releaseId": release, "baseRelease": data["baseRelease"], "baseWebRelease": data["baseWebRelease"],
                   "startedAt": int(time.time()), "outcome": "preparing", "phase": "snapshot"}
        backup = work / "accounts.sqlite"
        receipt["backupPath"] = str(backup)
        previous_health = self.runtime.health()
        stop_attempted = False
        start_attempted = False
        before_start_digest = None
        try:
            payload = snapshot(self.base / "accounts-staging" / release, work / "payload", data)
            # Test the actual migration against a private copy before interrupting users.
            trial = work / "trial.sqlite"
            backup_database(self.database, trial)
            trial_config = read_json(self.config)
            trial_config["databasePath"] = str(trial)
            atomic_json(work / "trial.json", trial_config)
            expected = database_digest(trial, retained_only=True)
            self.runtime.migrate(payload / "accounts.js", work / "trial.json")
            if database_version(trial) != data["databaseVersion"] or database_digest(trial, retained_only=True) != expected:
                raise ReleaseError("migration_preservation_failed")
            next_accounts = self.accounts / "releases" / release
            next_web = self.web / "releases" / release
            next_accounts.mkdir(mode=0o700)
            shutil.copyfile(payload / "accounts.js", next_accounts / "accounts.js")
            (next_accounts / "accounts.js").chmod(0o600)
            shutil.copytree(self.web / "releases" / data["baseWebRelease"], next_web)
            shutil.copytree(payload / "web", next_web, dirs_exist_ok=True)
            for path in [next_web, *next_web.rglob("*")]:
                path.chmod(0o755 if path.is_dir() else 0o644)
            receipt["phase"] = "stopping"
            self._checkpoint(work, receipt)
            stop_attempted = True
            self.runtime.control("stop")
            if self.runtime.active():
                raise ReleaseError("service_did_not_stop")
            backup_database(self.database, backup)
            expected = database_digest(backup, retained_only=True)
            receipt["phase"] = "migration"
            self._checkpoint(work, receipt)
            self.runtime.migrate(next_accounts / "accounts.js", self.config)
            if database_version(self.database) != data["databaseVersion"] or database_digest(self.database, retained_only=True) != expected:
                raise ReleaseError("migration_preservation_failed")
            before_start_digest = database_digest(self.database)
            promote(self.accounts, release)
            receipt["phase"] = "starting"
            self._checkpoint(work, receipt)
            start_attempted = True
            self.runtime.control("start")
            health = self.runtime.wait_health()
            if not health.get("ready") or (previous_health.get("mailReady") and not health.get("mailReady")):
                raise ReleaseError("new_service_unhealthy")
            promote(self.web, release)
            receipt.update(outcome="succeeded", phase="complete", health=health)
        except Exception as cause:
            receipt["errorCode"] = str(cause) if isinstance(cause, ReleaseError) else "release_io_failed"
            receipt["outcome"] = "rejected"
            if stop_attempted:
                receipt["outcome"] = self._recover(data, backup, start_attempted, before_start_digest)
            # Failed release directories are retained for review, never overwritten on retry.
            self._receipt(work, receipt)
            if not stop_attempted or receipt["outcome"] == "rolled-back":
                (self.state / "pending.json").unlink(missing_ok=True)
            raise ReleaseError(receipt["errorCode"] + "; outcome=" + receipt["outcome"]) from cause
        self._receipt(work, receipt)
        (self.state / "pending.json").unlink(missing_ok=True)
        return receipt

    def _recover(self, data, backup, started, baseline):
        try:
            self.runtime.control("stop")
            if self.runtime.active():
                return "needs-review-service-state"
            # Once a new process ran, restore only if *all* database content is unchanged.
            if started and (baseline is None or database_digest(self.database) != baseline):
                self.runtime.control("start")
                return "needs-review-database-changed"
            if backup.exists():
                for suffix in ("-wal", "-shm"):
                    Path(str(self.database) + suffix).unlink(missing_ok=True)
                temporary = self.database.with_suffix(".restore")
                shutil.copyfile(backup, temporary)
                temporary.chmod(0o600)
                os.replace(temporary, self.database)
            promote(self.accounts, data["baseRelease"])
            promote(self.web, data["baseWebRelease"])
            self.runtime.control("start")
            return "rolled-back" if self.runtime.wait_health().get("ready") else "needs-review-original-service"
        except Exception:
            return "needs-review-recovery-failed"

    def _receipt(self, work, receipt):
        receipt["finishedAt"] = int(time.time())
        atomic_json(work / "receipt.json", receipt)
        atomic_json(self.state / "last.json", receipt)

    def _checkpoint(self, work, receipt):
        atomic_json(work / "receipt.json", receipt)
        atomic_json(self.state / "pending.json", {"releaseId": receipt["releaseId"], "work": str(work), "phase": receipt["phase"]})
