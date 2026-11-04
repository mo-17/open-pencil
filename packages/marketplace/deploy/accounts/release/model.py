"""Private, bounded release manifests; all installed payloads run as deploy."""
import hashlib
import json
import re
from pathlib import Path, PurePosixPath


class ReleaseError(Exception):
    pass


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", value):
        raise ReleaseError("invalid_release_id")
    return value


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ReleaseError("duplicate_manifest_key")
        result[key] = value
    return result


def read_json(path):
    if path.stat().st_size > 1024 * 1024:
        raise ReleaseError("metadata_too_large")
    try:
        return json.loads(path.read_text(), object_pairs_hook=unique_object)
    except (ValueError, UnicodeError) as cause:
        raise ReleaseError("invalid_json") from cause


def regular_file(root, relative):
    current = root
    if root.is_symlink() or not root.is_dir():
        raise ReleaseError("unsafe_release_directory")
    for part in PurePosixPath(relative).parts:
        current = current / part
        if current.is_symlink():
            raise ReleaseError("release_symlink_rejected")
    if not current.is_file():
        raise ReleaseError("release_file_missing")
    return current


def manifest(stage, release):
    data = read_json(regular_file(stage, "release.json"))
    keys = {"format", "version", "releaseId", "baseRelease", "baseWebRelease", "databaseVersion", "files"}
    if not isinstance(data, dict) or set(data) != keys:
        raise ReleaseError("invalid_manifest_fields")
    if data["format"] != "openpencil.marketplace.accounts-release" or type(data["version"]) is not int or data["version"] != 1:
        raise ReleaseError("unsupported_manifest")
    if identifier(data["releaseId"]) != release:
        raise ReleaseError("release_id_mismatch")
    identifier(data["baseRelease"])
    identifier(data["baseWebRelease"])
    if type(data["databaseVersion"]) is not int or not 1 <= data["databaseVersion"] <= 10000:
        raise ReleaseError("invalid_database_version")
    files = data["files"]
    if not isinstance(files, dict) or not 2 <= len(files) <= 5000 or "accounts.js" not in files:
        raise ReleaseError("invalid_release_files")
    for name, digest in files.items():
        if not isinstance(name, str) or len(name) > 240 or "\\" in name:
            raise ReleaseError("invalid_release_path")
        path = PurePosixPath(name)
        if path.is_absolute() or str(path) != name or any(part.startswith(".") for part in path.parts):
            raise ReleaseError("invalid_release_path")
        if name != "accounts.js" and (len(path.parts) < 2 or path.parts[0] != "web" or path.suffix not in {".html", ".js", ".css", ".json", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".vtt"}):
            raise ReleaseError("unsupported_release_file")
        if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ReleaseError("invalid_file_digest")
    return data


def digest_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def snapshot(stage, destination, data):
    total = 0
    destination.mkdir(mode=0o700)
    for name, digest in data["files"].items():
        source = regular_file(stage, name)
        total += source.stat().st_size
        if total > 256 * 1024 * 1024:
            raise ReleaseError("release_too_large")
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Copy before hashing: later edits to a staging file cannot change this release.
        with source.open("rb") as incoming, target.open("xb") as outgoing:
            copied = 0
            for chunk in iter(lambda: incoming.read(1024 * 1024), b""):
                copied += len(chunk)
                if copied > 256 * 1024 * 1024:
                    raise ReleaseError("release_too_large")
                outgoing.write(chunk)
        target.chmod(0o600)
        if target.stat().st_size > 256 * 1024 * 1024 or digest_file(target) != digest:
            raise ReleaseError("release_digest_mismatch")
    return destination
