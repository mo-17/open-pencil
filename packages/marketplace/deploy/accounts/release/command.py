#!/usr/bin/python3
"""Fixed host CLI, run as deploy; no application package ever runs as root."""
import argparse
import json
import os
import pwd
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from engine import Publisher
from model import ReleaseError

BASE = Path("/home/deploy/openpencil-marketplace")
WEB = Path("/var/www/openpencil-marketplace")
UNIT = "openpencil-marketplace-accounts.service"
HEALTH = "http://127.0.0.1:43123/marketplace/api/accounts/health"


class HostRuntime:
    def __init__(self, base=BASE, health=HEALTH):
        self.base = Path(base)
        self.health_url = health

    def authorize(self):
        for action in ("stop", "start"):
            result = subprocess.run(["/usr/bin/sudo", "-n", "-l", "/usr/bin/systemctl", action, UNIT],
                                    capture_output=True, timeout=10)
            if result.returncode:
                raise ReleaseError("one_time_administrator_setup_required")
        self.verify_marketplace_write_scope()

    def verify_marketplace_write_scope(self):
        config = json.loads((self.base / "accounts/config.json").read_text())
        if not config.get("marketplace") and not (self.base / "accounts/marketplace.json").exists():
            return
        required = str(self.base / "data")
        result = subprocess.run(["/usr/bin/systemctl", "show", UNIT, "-p", "ReadWritePaths", "--value"],
                                capture_output=True, text=True, timeout=10)
        if result.returncode or required not in result.stdout.split():
            raise ReleaseError("one_time_plugin_data_write_scope_required")

    def active(self):
        return subprocess.run(["/usr/bin/systemctl", "is-active", "--quiet", UNIT],
                              capture_output=True, timeout=10).returncode == 0

    def control(self, action):
        if action not in ("stop", "start"):
            raise ReleaseError("unsupported_service_action")
        result = subprocess.run(["/usr/bin/sudo", "-n", "/usr/bin/systemctl", action, UNIT],
                                capture_output=True, timeout=60)
        if result.returncode:
            raise ReleaseError("service_" + action + "_failed")

    def migrate(self, bundle, config):
        result = subprocess.run([
            "/bin/bash", "-c", 'set -a; source "$1"; set +a; exec "$2" "$3" migrate "$4"',
            "accounts-release-migration", str(self.base / "accounts/accounts.env"),
            str(self.base / "current/bun"), str(bundle), str(config)
        ], capture_output=True, timeout=90)
        if result.returncode:
            raise ReleaseError("migration_failed")

    def health(self):
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(self.health_url, timeout=3) as response:
                data = json.loads(response.read(4096))
            if not isinstance(data, dict) or type(data.get("ready")) is not bool or type(data.get("mailReady")) is not bool:
                return {"ready": False}
            return {"ready": data["ready"], "mailReady": data["mailReady"]}
        except (OSError, ValueError, urllib.error.URLError):
            return {"ready": False}

    def wait_health(self):
        for attempt in range(12):
            health = self.health()
            if self.active() and health.get("ready"):
                return health
            if attempt < 11:
                time.sleep(1)
        return {"ready": False}


def main():
    parser = argparse.ArgumentParser(description="Publish a reviewed OpenPencil marketplace account release.")
    parser.add_argument("command", choices=("status", "check", "publish"))
    parser.add_argument("release", nargs="?")
    args = parser.parse_args()
    if os.geteuid() == 0 or os.geteuid() != pwd.getpwnam("deploy").pw_uid:
        raise ReleaseError("run_as_deploy_without_sudo")
    publisher = Publisher(BASE, WEB, HostRuntime())
    if args.command == "status":
        if args.release:
            raise ReleaseError("status_takes_no_release")
        output = publisher.status()
    else:
        if not args.release:
            raise ReleaseError("release_id_required")
        output = publisher.check(args.release) if args.command == "check" else publisher.publish(args.release)
        if args.command == "check":
            output = {"releaseId": output["releaseId"], "hostPreflight": "passed", "payloadHashes": "passed"}
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ReleaseError, OSError, subprocess.SubprocessError) as cause:
        code = str(cause) if isinstance(cause, ReleaseError) else "host_operation_failed"
        print(json.dumps({"error": code}), file=sys.stderr)
        sys.exit(1)
