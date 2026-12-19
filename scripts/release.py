"""Cut a release: bump the version, date the changelog, commit and tag.

    python scripts/release.py patch      0.1.0 -> 0.1.1  (bug fixes only)
    python scripts/release.py minor      0.1.0 -> 0.2.0  (new features)
    python scripts/release.py major      0.1.0 -> 1.0.0  (breaking changes)
    python scripts/release.py 0.3.0      an exact version
    add --dry-run to see what would change without writing anything

What it does:
  1. Checks the working tree is clean and CHANGELOG.md has entries under "## [Unreleased]".
  2. Writes the new version into manifest.json and package.json / package-lock.json (whichever exist).
  3. Moves the Unreleased entries under "## [X.Y.Z] - today" and updates the links at the bottom.
  4. Commits "Release vX.Y.Z" and makes an annotated tag vX.Y.Z holding those notes.
It never pushes. Push with:  git push --follow-tags

Standard library only, so the same file works in any project: copy it to scripts/release.py.
"""

import datetime
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHANGELOG = ROOT / "CHANGELOG.md"
VERSION_FILES = ["manifest.json", "package.json"]  # every one that exists gets the new version
LOCKFILE = ROOT / "package-lock.json"


def die(msg):
    sys.exit(f"release: {msg}")


def git(*args):
    r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        die(f"git {' '.join(args)} failed:\n{r.stderr.strip()}")
    return r.stdout.strip()


def parse(v):
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", v)
    if not m:
        die(f"'{v}' is not a MAJOR.MINOR.PATCH version")
    return tuple(int(x) for x in m.groups())


def bump(current, how):
    major, minor, patch = parse(current)
    if how == "major":
        return f"{major + 1}.0.0"
    if how == "minor":
        return f"{major}.{minor + 1}.0"
    if how == "patch":
        return f"{major}.{minor}.{patch + 1}"
    if parse(how) <= parse(current):
        die(f"{how} is not higher than the current {current}")
    return how


def set_version(text, new):
    # Replace only the first top-level "version" so the file's own formatting is kept.
    out, n = re.subn(r'("version"\s*:\s*")[^"]*(")', rf"\g<1>{new}\g<2>", text, count=1)
    if not n:
        die("no \"version\" field found")
    return out


def repo_url():
    r = subprocess.run(["git", "remote", "get-url", "origin"], cwd=ROOT, capture_output=True, text=True)
    url = r.stdout.strip()
    m = re.match(r"(?:https://github\.com/|git@github\.com:)(.+?)(?:\.git)?$", url)
    return f"https://github.com/{m.group(1)}" if m else None


def update_changelog(text, old, new, today):
    m = re.search(r"^## \[Unreleased\][^\n]*\n(.*?)(?=^## \[|^\[Unreleased\]:|\Z)", text, re.S | re.M)
    if not m:
        die("CHANGELOG.md has no '## [Unreleased]' heading")
    notes = m.group(1).strip()
    if not notes:
        die("nothing under '## [Unreleased]' in CHANGELOG.md. Write down what changed first.")
    section = f"## [Unreleased]\n\n## [{new}] - {today}\n\n{notes}\n\n"
    text = text[: m.start()] + section + text[m.end():]

    url = repo_url()
    if url:
        has_old_tag = bool(git("tag", "--list", f"v{old}"))
        new_link = (f"{url}/compare/v{old}...v{new}" if has_old_tag else f"{url}/releases/tag/v{new}")
        unreleased = f"[Unreleased]: {url}/compare/v{new}...HEAD"
        if re.search(r"^\[Unreleased\]:.*$", text, re.M):
            text = re.sub(r"^\[Unreleased\]:.*$", f"{unreleased}\n[{new}]: {new_link}", text, count=1, flags=re.M)
        else:
            text = text.rstrip("\n") + f"\n\n{unreleased}\n[{new}]: {new_link}\n"
    return text, notes


def main():
    # Windows consoles can't print every character a changelog may hold (⋯, →): show "?" instead of crashing.
    sys.stdout.reconfigure(errors="replace")
    sys.stderr.reconfigure(errors="replace")
    args = [a for a in sys.argv[1:] if a != "--dry-run"]
    dry = "--dry-run" in sys.argv
    if len(args) != 1:
        die(__doc__.split("\n\n")[1])

    files = [ROOT / f for f in VERSION_FILES if (ROOT / f).exists()]
    if not files:
        die(f"none of {VERSION_FILES} found")
    if not CHANGELOG.exists():
        die("CHANGELOG.md not found")
    if not dry and git("status", "--porcelain"):
        die("commit or stash your changes first (git status is not clean)")

    old = json.loads(files[0].read_text(encoding="utf-8"))["version"]
    new = bump(old, args[0])
    if git("tag", "--list", f"v{new}"):
        die(f"tag v{new} already exists")
    today = datetime.date.today().isoformat()

    changes = {f: set_version(f.read_text(encoding="utf-8"), new) for f in files}
    if LOCKFILE.exists():
        lock = json.loads(LOCKFILE.read_text(encoding="utf-8"))
        lock["version"] = new
        lock.get("packages", {}).get("", {})["version"] = new
        changes[LOCKFILE] = json.dumps(lock, indent=2, ensure_ascii=False) + "\n"
    log, notes = update_changelog(CHANGELOG.read_text(encoding="utf-8"), old, new, today)
    changes[CHANGELOG] = log

    print(f"{old} -> {new}\n\nRelease notes:\n{notes}\n\nFiles: {', '.join(p.name for p in changes)}")
    if dry:
        print("\n--dry-run: nothing written.")
        return

    for path, text in changes.items():
        eol = "\r\n" if b"\r\n" in path.read_bytes() else "\n"  # keep the file's own line endings
        path.write_text(text, encoding="utf-8", newline=eol)
    git("add", *[str(p) for p in changes])
    git("commit", "-m", f"Release v{new}")
    # verbatim: otherwise git drops the "### Added" headings as comment lines
    git("tag", "-a", "--cleanup=verbatim", f"v{new}", "-m", f"v{new}\n\n{notes}")
    print(f"\nCommitted and tagged v{new}. Push with:  git push --follow-tags")


if __name__ == "__main__":
    main()
