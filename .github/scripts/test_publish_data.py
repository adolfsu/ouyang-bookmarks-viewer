"""Simulate two runners using throwaway repositories with synthetic data."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
from io import BytesIO
from unittest.mock import patch
import subprocess
import sys
import tempfile
import unittest

from publish_data import OUTPUTS, verify_live

SCRIPT = Path(__file__).resolve().with_name("publish_data.py")


class PublishTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.origin = self.root / "origin.git"
        self.env = dict(os.environ, DEFAULT_BRANCH="main", GITHUB_REPOSITORY_ID="fixture",
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                        GIT_ALLOW_PROTOCOL="file", GIT_TERMINAL_PROMPT="0")
        self.git(self.root, "init", "--bare", "-b", "main", str(self.origin))
        seed = self.clone("seed")
        for path in OUTPUTS.values():
            (seed / path).parent.mkdir(parents=True, exist_ok=True)
            (seed / path).write_bytes(b"demo\n")
        self.git(seed, "add", *OUTPUTS.values())
        self.git(seed, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-m", "initial")
        self.git(seed, "push", "origin", "main")

    def git(self, cwd, *args):
        return subprocess.run(["git", *args], cwd=cwd, env=self.env, capture_output=True,
                              check=True).stdout.strip()

    def clone(self, name):
        self.git(self.root, "clone", str(self.origin), name)
        return self.root / name

    def publish(self, cwd, kind):
        return subprocess.run([sys.executable, str(SCRIPT), kind], cwd=cwd, env=self.env,
                              capture_output=True, timeout=45)

    def test_concurrent_jobs_and_no_change(self):
        jobs = [(self.clone(kind), kind) for kind in OUTPUTS]
        for directory, kind in jobs:
            (directory / OUTPUTS[kind]).write_text(kind + "\n", encoding="utf8", newline="\n")
        with ThreadPoolExecutor(2) as pool:
            for result in pool.map(lambda job: self.publish(*job), jobs):
                self.assertEqual(result.returncode, 0, result.stderr[-500:])
        check = self.clone("check")
        for kind, path in OUTPUTS.items():
            self.assertEqual((check / path).read_text().strip(), kind)
            self.assertEqual(self.publish(check, kind).returncode, 0)
        self.assertEqual(self.git(self.origin, "rev-list", "--count", "main"), b"3")

    def test_stale_output_and_unrelated_files_rejected(self):
        first, second = self.clone("first"), self.clone("second")
        for directory in (first, second):
            (directory / OUTPUTS["rankings"]).write_text(directory.name + "\n", encoding="utf8", newline="\n")
        self.assertEqual(self.publish(first, "rankings").returncode, 0)
        self.assertNotEqual(self.publish(second, "rankings").returncode, 0)
        (first / "unrelated").write_bytes(b"fixture")
        self.git(first, "add", "unrelated")
        self.assertNotEqual(self.publish(first, "bookmarks").returncode, 0)
        self.assertEqual(self.git(self.origin, "rev-list", "--count", "main"), b"2")

    @patch("publish_data.time.sleep")
    @patch("publish_data.urlopen")
    def test_deployment_check(self, fetch, sleep):
        with patch("publish_data.Path.read_bytes", return_value=b"new"):
            fetch.side_effect = [BytesIO(b"old"), BytesIO(b"new")]
            verify_live(OUTPUTS["rankings"])
            self.assertEqual(fetch.call_count, 2)
            request = fetch.call_args.args[0]
            self.assertEqual(request.get_header("User-agent"), "Portal-Deployment-Check/4.0")
            self.assertEqual(request.get_header("Cache-control"), "no-cache")
            fetch.side_effect = TimeoutError()
            with self.assertRaises(RuntimeError):
                verify_live(OUTPUTS["bookmarks"])
