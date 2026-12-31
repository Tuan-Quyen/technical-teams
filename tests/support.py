"""What every test file shares: the plugin's modules on the path, a case with regex and temp-folder helpers, git."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from os.path import abspath, dirname, exists, join, realpath

REPO = dirname(dirname(abspath(__file__)))
ROOT = join(REPO, 'plugins', 'team')
TOOL = join(ROOT, 'tools', 'team_state.py')
SKILLS = join(ROOT, 'skills')
sys.dont_write_bytecode = True  # no __pycache__ in the plugin's folders
os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
for _d in (dirname(TOOL), *(join(SKILLS, k, 'scripts') for k in ('triage-board', 'control-center', 'retrospect'))):
    sys.path.insert(0, _d)


def read(f):
    with open(f, encoding='utf-8') as h:
        return h.read()


def put(f, text):
    """Write a file, its folder included; anything but text is written as JSON."""
    os.makedirs(dirname(f), exist_ok=True)
    with open(f, 'w', encoding='utf-8', newline='') as h:
        h.write(text if isinstance(text, str) else json.dumps(text, ensure_ascii=False))
    return f


def load(f):
    return json.loads(read(f))


def jsonl(rows):
    return '\n'.join(json.dumps(r, ensure_ascii=False) for r in rows)


def git(cwd, *args, check=True):
    """git's output, trimmed; a failure raises."""
    r = subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', *args], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding='utf-8')
    if check and r.returncode:
        raise AssertionError(f'git {args}: {r.stderr}')
    return r.stdout.strip()


def repo(d, *more):
    """Make d a git repository with everything in it committed."""
    git(d, 'init', '-q', '-b', 'main')
    git(d, 'add', '-A')
    git(d, 'commit', '-qm', 'init', *more)
    return d


def node_check(js):
    """node's syntax error in a page's script, '' when it parses; None without node."""
    node = shutil.which('node')
    if not node:
        return None
    return subprocess.run([node, '--check', '-'], input=js, encoding='utf-8', stdout=subprocess.PIPE, stderr=subprocess.PIPE).stderr


class Case(unittest.TestCase):
    maxDiff = None

    def tmp(self, prefix='tt-'):
        d = realpath(tempfile.mkdtemp(prefix=prefix))
        self.addCleanup(shutil.rmtree, d, True)
        return d

    def match(self, text, rx, msg=None):
        self.assertTrue(re.search(rx, text or ''), f"{msg or ''} no /{rx}/ in:\n{text}")

    def no_match(self, text, rx, msg=None):
        self.assertFalse(re.search(rx, text or ''), f"{msg or ''} /{rx}/ in:\n{text}")

    def eq(self, got, want, msg=None):
        self.assertEqual(got, want, msg)

    def ok(self, x, msg=None):
        self.assertTrue(x, msg)

    def exists(self, *path):
        return exists(join(*path))


main = unittest.main
