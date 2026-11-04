"""One-time, reviewed account-service access to the existing signed catalog data."""
import argparse
import hashlib
import json
import os
import pwd
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

UNIT = Path('/etc/systemd/system/openpencil-marketplace-accounts.service')
LIB = Path('/usr/local/lib/openpencil-marketplace-release')
POLICY = Path('/etc/sudoers.d/openpencil-marketplace-accounts-release')
BACKUP = Path('/var/backups/openpencil-marketplace-plugin-access-20261028')
ACCOUNT_DATA = '/home/deploy/openpencil-marketplace/accounts/data'
CATALOG_DATA = '/home/deploy/openpencil-marketplace/data'
BASE_HASH = '7abfd47b56c11c47c37c17cae9b0f19835060c3ccc9da23957b48fe615271f9b'
EXPANDED_HASH = '0ad174df2149507c38e23d457c50821f69913b5762c03e195e3be034d7e47da7'
RULE = 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl stop openpencil-marketplace-accounts.service, /usr/bin/systemctl start openpencil-marketplace-accounts.service\n'
TOOL_HASHES = {'command.py': '421fc5973e876919d33932ba640576686dacdc25c3a4071c2dda4ce59933215f', 'engine.py': '1e5c0c17b5bb5e5d3077a2c5bb4d117a2b0dd93a4d4ca2fd23befe183dfc8057', 'model.py': 'c020ddb69ea660a824a2167e3909076a26fbb2d8cb589e68207fe5d4c20c4f4b'}


def digest(content):
    return hashlib.sha256(content).hexdigest()


def expanded_service(content):
    if digest(content) == EXPANDED_HASH:
        return content
    if digest(content) != BASE_HASH:
        raise RuntimeError('Account service differs from the reviewed unit.')
    old = ('ReadWritePaths=' + ACCOUNT_DATA + '\n').encode()
    new = ('ReadWritePaths=' + ACCOUNT_DATA + ' ' + CATALOG_DATA + '\n').encode()
    if content.count(old) != 1:
        raise RuntimeError('Expected one exact write-scope directive.')
    result = content.replace(old, new)
    if digest(result) != EXPANDED_HASH:
        raise RuntimeError('Expanded unit checksum mismatch.')
    return result


def protected(path):
    info = path.lstat()
    if path.is_symlink() or info.st_uid != 0 or info.st_mode & 0o022:
        raise RuntimeError('Root-owned, non-writable path required: ' + str(path))


def checked(args):
    return subprocess.check_output(args, text=True, timeout=30).strip()


def atomic(path, content, mode):
    descriptor, name = tempfile.mkstemp(prefix='.openpencil-access-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(content)
            os.fchmod(stream.fileno(), mode)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def health():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(30):
        try:
            with opener.open('http://127.0.0.1:43123/marketplace/api/accounts/health', timeout=2) as response:
                value = json.loads(response.read(4096))
            if isinstance(value, dict) and value.get('ready') is True and type(value.get('mailReady')) is bool:
                return {key: value[key] for key in ('ready', 'mailReady')}
        except (OSError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError('Account service did not become ready.')


def mount_writable(content, path):
    """Inspect the most specific mount covering a directory inside the service."""
    candidates = []
    for line in content.splitlines():
        fields = line.split()
        if len(fields) < 6:
            continue
        mount = fields[4].replace('\\040', ' ').replace('\\011', '\t').replace('\\134', '\\')
        if path == mount or path.startswith(mount.rstrip('/') + '/'):
            candidates.append((len(mount), 'rw' in fields[5].split(',')))
    return max(candidates, default=(0, False))[1]


def verify_effective_mount():
    pid = checked(['/usr/bin/systemctl', 'show', UNIT.name, '-p', 'MainPID', '--value'])
    if not pid.isdecimal() or int(pid) < 1:
        raise RuntimeError('Expected a running account service.')
    mounts = (Path('/proc') / pid / 'mountinfo').read_text()
    if not all(mount_writable(mounts, path) for path in (ACCOUNT_DATA, CATALOG_DATA)):
        raise RuntimeError('Account service data mounts are not writable.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    for path in (UNIT, UNIT.parent, LIB, LIB.parent, POLICY, POLICY.parent):
        protected(path)
    if checked(['/usr/bin/systemctl', 'show', UNIT.name, '-p', 'FragmentPath', '--value']) != str(UNIT):
        raise RuntimeError('Unexpected service fragment.')
    if checked(['/usr/bin/systemctl', 'show', UNIT.name, '-p', 'DropInPaths', '--value']):
        raise RuntimeError('Review service drop-ins first.')
    # deploy cannot read root's 0440 policy; the privileged apply verifies its bytes.
    if os.geteuid() == 0 and POLICY.read_text() != RULE:
        raise RuntimeError('Existing fixed sudo policy differs.')
    original = UNIT.read_bytes()
    candidate = expanded_service(original)
    data = Path(CATALOG_DATA)
    if data.is_symlink() or not data.is_dir() or data.stat().st_uid != pwd.getpwnam('deploy').pw_uid:
        raise RuntimeError('Expected the existing deploy-owned catalog data directory.')
    source = Path(__file__).resolve().parent
    if set(TOOL_HASHES) != {'command.py', 'engine.py', 'model.py'}:
        raise RuntimeError('Incomplete reviewed tool hashes.')
    payloads = {}
    previous = {}
    for name, expected in TOOL_HASHES.items():
        content = (source / name).read_bytes()
        if digest(content) != expected:
            raise RuntimeError('Release tool checksum mismatch: ' + name)
        protected(LIB / name)
        payloads[name] = content
        previous[name] = (LIB / name).read_bytes()
    if not args.apply:
        print(json.dumps({'check': 'passed', 'writeScopes': [ACCOUNT_DATA, CATALOG_DATA],
                          'unitChecksum': digest(candidate), 'sudoPolicyUnchanged': True,
                          'exactSudoPolicyChecked': os.geteuid() == 0}))
        return
    if os.geteuid() != 0:
        raise RuntimeError('Applying this one-time service access requires sudo.')
    before_health = health()
    protected(BACKUP.parent)
    BACKUP.mkdir(mode=0o700, exist_ok=True)
    protected(BACKUP)
    BACKUP.chmod(0o700)
    for name, content in {'original.service': original, **previous}.items():
        target = BACKUP / name
        if not target.exists():
            atomic(target, content, 0o600)
        else:
            protected(target)
    try:
        atomic(UNIT, candidate, 0o644)
        LIB.chmod(0o755)
        for name, content in payloads.items():
            atomic(LIB / name, content, 0o644)
        checked(['/usr/bin/systemctl', 'daemon-reload'])
        checked(['/usr/bin/systemctl', 'restart', UNIT.name])
        state = health()
        if before_health['mailReady'] and not state['mailReady']:
            raise RuntimeError('Mail readiness regressed.')
        verify_effective_mount()
    except BaseException:
        atomic(UNIT, original, 0o644)
        for name, content in previous.items():
            atomic(LIB / name, content, 0o644)
        checked(['/usr/bin/systemctl', 'daemon-reload'])
        checked(['/usr/bin/systemctl', 'restart', UNIT.name])
        health()
        raise
    print(json.dumps({'accessConfigured': True, 'writeScopes': [ACCOUNT_DATA, CATALOG_DATA],
                      'unitChecksum': digest(candidate), 'health': state, 'sudoPolicyUnchanged': True,
                      'backup': str(BACKUP)}))


if __name__ == '__main__':
    os.umask(0o077)
    main()
