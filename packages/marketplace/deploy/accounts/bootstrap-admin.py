#!/usr/bin/env python3
"""Create the initial administrator without placing passwords in arguments or files."""
import getpass
import json
import subprocess
import sys

if len(sys.argv) != 4 or not sys.stdin.isatty():
    raise SystemExit('Run interactively: bootstrap-admin.py /absolute/bun /absolute/accounts.js /absolute/config.json')
name = input('Administrator name: ').strip()
email = input('Administrator email: ').strip().lower()
password = getpass.getpass('Administrator password (12-128 characters): ')
confirmation = getpass.getpass('Confirm administrator password: ')
if password != confirmation:
    raise SystemExit('Passwords do not match; no account created.')
result = subprocess.run(
    [sys.argv[1], sys.argv[2], 'bootstrap-admin', sys.argv[3]],
    input=json.dumps({'name': name, 'email': email, 'password': password}),
    text=True,
    check=False,
)
raise SystemExit(result.returncode)
