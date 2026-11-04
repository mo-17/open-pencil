"""Hold the existing renewal locks while the canonical publication worker runs."""
import fcntl
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

profile_path, candidate, digest, bun, worker = sys.argv[1:]
profile = json.loads(Path(profile_path).read_text())
fd = os.open(profile['operationLockPath'], os.O_RDWR | os.O_NOFOLLOW)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    raise SystemExit('Another publication or automatic renewal is active.')
manual = Path(profile['manualLockPath'])
made_manual = False
child = None
try:
    manual.mkdir(mode=0o700)
    made_manual = True
    env = dict(os.environ)
    env['OPENPENCIL_MARKETPLACE_EXPANSION_LOCKED'] = '1'
    child = subprocess.Popen([bun, worker, profile_path, candidate, digest],
                             env=env, pass_fds=(fd,), start_new_session=True)
    code = child.wait()
except (KeyboardInterrupt, SystemExit):
    if child is not None and child.poll() is None:
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
    raise
finally:
    if made_manual:
        manual.rmdir()
    os.close(fd)
raise SystemExit(code)
