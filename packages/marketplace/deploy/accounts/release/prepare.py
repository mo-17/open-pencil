"""Prepare a checked directory for the fixed host publisher; no network or sudo."""
import argparse
import json
import shutil
from pathlib import Path, PurePosixPath

from model import ReleaseError, digest_file, identifier, manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", required=True)
    parser.add_argument("--base-release", required=True)
    parser.add_argument("--base-web-release", required=True)
    parser.add_argument("--database-version", type=int, required=True)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--web", type=Path, required=True)
    parser.add_argument("--web-file", action="append", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    data = {"format": "openpencil.marketplace.accounts-release", "version": 1,
            "releaseId": identifier(args.release), "baseRelease": identifier(args.base_release),
            "baseWebRelease": identifier(args.base_web_release), "databaseVersion": args.database_version, "files": {}}
    sources = {"accounts.js": args.bundle}
    for name in args.web_file:
        relative = PurePosixPath(name)
        if relative.is_absolute() or str(relative) != name or "\\" in name or any(part.startswith(".") for part in relative.parts):
            raise ReleaseError("invalid_web_file")
        sources["web/" + name] = args.web / name
    if args.output.exists():
        raise ReleaseError("output_already_exists")
    args.output.mkdir(parents=True, mode=0o700)
    for name, source in sources.items():
        if source.is_symlink() or not source.is_file():
            raise ReleaseError("source_must_be_regular_file")
        target = args.output / name
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        shutil.copyfile(source, target)
        target.chmod(0o600)
        data["files"][name] = digest_file(target)
    (args.output / "release.json").write_text(json.dumps(data, indent=2) + "\n")
    manifest(args.output, args.release)
    print("Prepared release: " + str(args.output))


if __name__ == "__main__":
    main()
