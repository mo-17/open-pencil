"""One-time root setup. Invoke with python3 -I; never imports staged Python code."""
import argparse
import hashlib
import json
import os
import pwd
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

LIB = Path("/usr/local/lib/openpencil-marketplace-release")
COMMAND = Path("/usr/local/bin/openpencil-marketplace-release")
POLICY = Path("/etc/sudoers.d/openpencil-marketplace-accounts-release")
UNIT = Path("/etc/systemd/system/openpencil-marketplace-accounts.service")
FILES = ("command.py", "engine.py", "model.py")
RULE = "deploy ALL=(root) NOPASSWD: /usr/bin/systemctl stop openpencil-marketplace-accounts.service, /usr/bin/systemctl start openpencil-marketplace-accounts.service\n"


def protected(path):
    info = path.lstat()
    if path.is_symlink() or info.st_uid != 0 or info.st_mode & 0o022:
        raise RuntimeError("Root-owned non-writable path required: " + str(path))


def checked(command):
    return subprocess.run(command, check=True, capture_output=True, text=True, timeout=20).stdout.strip()


def install_file(path, content, mode):
    descriptor, name = tempfile.mkstemp(prefix=".openpencil-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(content)
            os.fchmod(handle.fileno(), mode)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def install_programs(directory, payloads):
    # mkdir's requested mode is reduced by the private installation umask.
    # These root-owned modules contain no secrets and must be readable by deploy.
    directory.chmod(0o755)
    for name, content in payloads.items():
        install_file(directory / name, content, 0o644)


def main():
    parser = argparse.ArgumentParser(description="One-time restricted marketplace release setup.")
    parser.add_argument("--publish", help="Publish this already reviewed staged release after setup.")
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise RuntimeError("One-time setup requires the server administrator (sudo).")
    if args.publish and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", args.publish):
        raise RuntimeError("Invalid release id.")
    source = Path(__file__).resolve().parent
    hashes = json.loads((source / "tool-hashes.json").read_text())
    if set(hashes) != set(FILES):
        raise RuntimeError("Incomplete release tool hashes.")
    payloads = {}
    for name in FILES:
        content = (source / name).read_bytes()
        if hashlib.sha256(content).hexdigest() != hashes[name]:
            raise RuntimeError("Release tool checksum mismatch: " + name)
        payloads[name] = content
    for path in (Path("/usr"), Path("/usr/local"), LIB.parent, COMMAND.parent, POLICY.parent, UNIT, UNIT.parent):
        protected(path)
    if checked(["/usr/bin/systemctl", "show", UNIT.name, "-p", "FragmentPath", "--value"]) != str(UNIT):
        raise RuntimeError("Unexpected service fragment.")
    if checked(["/usr/bin/systemctl", "show", UNIT.name, "-p", "DropInPaths", "--value"]):
        raise RuntimeError("Review service drop-ins before granting release control.")
    if UNIT.read_bytes() != (source / "expected.service").read_bytes():
        raise RuntimeError("Service differs from the reviewed deploy-only unit.")
    if pwd.getpwnam("deploy").pw_uid == 0:
        raise RuntimeError("Deployment identity must be unprivileged.")
    for root in (Path("/var/www/openpencil-marketplace"), Path("/home/deploy/openpencil-marketplace/accounts")):
        if root.is_symlink() or root.stat().st_uid != pwd.getpwnam("deploy").pw_uid:
            raise RuntimeError("Expected existing deploy-owned site paths.")
    LIB.mkdir(mode=0o755, exist_ok=True)
    protected(LIB)
    if POLICY.exists():
        protected(POLICY)
        if POLICY.read_text() != RULE:
            raise RuntimeError("Existing release policy differs; manual review required.")
    visudo = shutil.which("visudo", path="/usr/sbin:/sbin:/usr/bin")
    if not visudo:
        raise RuntimeError("visudo is required.")
    # Validate without installing before replacing any policy file.
    with tempfile.TemporaryDirectory(prefix="openpencil-policy-") as temporary:
        candidate = Path(temporary) / "policy"
        candidate.write_text(RULE)
        candidate.chmod(0o440)
        checked([visudo, "-cf", str(candidate)])
    install_programs(LIB, payloads)
    wrapper = '#!/usr/bin/python3 -I\nimport runpy,sys\nsys.path.insert(0,"/usr/local/lib/openpencil-marketplace-release")\nrunpy.run_module("command",run_name="__main__")\n'
    install_file(COMMAND, wrapper.encode(), 0o755)
    new_policy = not POLICY.exists()
    install_file(POLICY, RULE.encode(), 0o440)
    try:
        checked([visudo, "-c"])
    except Exception:
        if new_policy:
            POLICY.unlink()
        raise
    print("Configured: fixed stop/start permission for the marketplace account service only.", flush=True)
    print("Daily updates: openpencil-marketplace-release publish <release-id>", flush=True)
    if args.publish:
        result = subprocess.run(["/usr/sbin/runuser", "-u", "deploy", "--", str(COMMAND), "publish", args.publish])
        if result.returncode:
            raise RuntimeError("Setup completed; publication failed. Inspect openpencil-marketplace-release status as deploy.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Exception as cause:
        print("Setup stopped: " + str(cause), file=sys.stderr)
        sys.exit(1)
