"""Publish one validated output. The existing Pages integrations build main."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

OUTPUTS = {
    "bookmarks": "data/bookmarks.json",
    "rankings": "assets/rankings/data/leaderboards.js",
}


def git(*args, check=True):
    return subprocess.run(["git", *args], text=True, check=check, stdout=subprocess.PIPE)


def publish(kind, branch):
    path = OUTPUTS[kind]
    git("add", "--", path)
    staged = git("diff", "--cached", "--name-only").stdout.splitlines()
    if not staged:
        print("No changes")
        return False
    if staged != [path]:
        raise RuntimeError("Unexpected staged files")
    git("diff", "--cached", "--check")
    identity = ["-c", "user.name=github-actions[bot]", "-c",
                "user.email=41898282+github-actions[bot]@users.noreply.github.com"]
    git(*identity, "commit", "-m", "chore: sync " + kind, "--", path)
    for attempt in range(4):
        # After an interrupted push check the remote before retrying.
        git("fetch", "--no-tags", "origin", "refs/heads/" + branch)
        if git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD", check=False).returncode == 0:
            return True
        if attempt == 3:
            raise RuntimeError("Could not publish after three attempts")
        if git("diff", "--quiet", "HEAD^", "FETCH_HEAD", "--", path, check=False).returncode:
            raise RuntimeError("Output changed upstream. Regenerate from the latest default branch.")
        if git("merge-base", "--is-ancestor", "HEAD^", "FETCH_HEAD", check=False).returncode:
            raise RuntimeError("Unexpected upstream history")
        git(*identity, "rebase", "FETCH_HEAD")
        if git("push", "origin", "HEAD:refs/heads/" + branch, check=False).returncode == 0:
            return True
        time.sleep(2)


def verify_live(path):
    expected = hashlib.sha256(Path(path).read_bytes()).digest()
    url = "https://ouyang.loc.cc/" + path
    # Identify the site checker explicitly. The production edge rejects the
    # default Python-urllib client before it reaches the public static file.
    request = Request(url, headers={
        "User-Agent": "Portal-Deployment-Check/4.0",
        "Cache-Control": "no-cache",
    })
    reason = "content mismatch"
    for attempt in range(15):
        if attempt:
            time.sleep(8)
        try:
            with urlopen(request, timeout=8) as response:
                if hashlib.sha256(response.read()).digest() == expected:
                    print("Production file matches " + path)
                    return
                reason = "content mismatch"
        except (URLError, OSError) as error:
            reason = getattr(error, "code", type(error).__name__)
    raise RuntimeError(f"Production verification failed for {path} ({reason}). Check Pages.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=OUTPUTS)
    args = parser.parse_args()
    publish(args.kind, os.environ["DEFAULT_BRANCH"])
    if os.environ.get("GITHUB_REPOSITORY_ID") == "1421561903":
        verify_live(OUTPUTS[args.kind])
