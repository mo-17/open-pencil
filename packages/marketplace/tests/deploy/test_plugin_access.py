"""Exact service-scope changes and release preflight protection."""
import hashlib
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = next(p for p in Path(__file__).resolve().parents if (p / 'bun.lock').is_file())
TOOLS = ROOT / 'packages/marketplace/deploy/accounts/release'
sys.path.insert(0, str(TOOLS))
from command import HostRuntime
from model import ReleaseError
spec = importlib.util.spec_from_file_location('plugin_access', TOOLS / 'plugin-access.py')
access = importlib.util.module_from_spec(spec)
spec.loader.exec_module(access)


class PluginAccess(unittest.TestCase):
    def test_effective_mount_uses_the_specific_directory_permission(self):
        mounts = '1 0 1:1 / / rw - ext4 /dev/root rw\n2 1 1:1 /home /home ro - ext4 /dev/root rw\n'
        self.assertFalse(access.mount_writable(mounts, access.CATALOG_DATA))
        mounts += '3 2 1:1 /data ' + access.CATALOG_DATA + ' rw - ext4 /dev/root rw\n'
        self.assertTrue(access.mount_writable(mounts, access.CATALOG_DATA))
        self.assertFalse(access.mount_writable(mounts, access.ACCOUNT_DATA))
        self.assertFalse(access.mount_writable(mounts, access.CATALOG_DATA + '-other'))

    def test_only_catalog_directory_is_added_and_application_remains_unprivileged(self):
        original = ('[Service]\nUser=deploy\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=read-only\nReadWritePaths=' + access.ACCOUNT_DATA + '\n').encode()
        expected = original.replace((access.ACCOUNT_DATA + '\n').encode(), (access.ACCOUNT_DATA + ' ' + access.CATALOG_DATA + '\n').encode())
        with patch.object(access, 'BASE_HASH', hashlib.sha256(original).hexdigest()), patch.object(access, 'EXPANDED_HASH', hashlib.sha256(expected).hexdigest()):
            self.assertEqual(access.expanded_service(original), expected)
            self.assertEqual(access.expanded_service(expected), expected)
            with self.assertRaises(RuntimeError):
                access.expanded_service(original.replace(b'User=deploy', b'User=root'))
            with self.assertRaises(RuntimeError):
                access.expanded_service(original + b'ReadWritePaths=/etc\n')

    def test_preflight_requires_write_scope_before_migration_or_service_stop(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            (base / 'accounts').mkdir()
            (base / 'accounts/config.json').write_text('{}')
            runtime = HostRuntime(base)
            runtime.verify_marketplace_write_scope()
            (base / 'accounts/marketplace.json').write_text('{}')
            with patch('command.subprocess.run', return_value=subprocess.CompletedProcess([], 0, stdout=str(base / 'accounts/data'))):
                with self.assertRaisesRegex(ReleaseError, 'plugin_data_write_scope'):
                    runtime.verify_marketplace_write_scope()
            with patch('command.subprocess.run', return_value=subprocess.CompletedProcess([], 0, stdout=str(base / 'accounts/data') + ' ' + str(base / 'data'))):
                runtime.verify_marketplace_write_scope()


if __name__ == '__main__':
    unittest.main()
