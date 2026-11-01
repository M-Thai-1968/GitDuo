"""Demo-Modus: erzeugt ein Beispiel-Repository samt simuliertem GitHub-Konto.

Damit lässt sich das Programm ohne GitHub-Token ausprobieren (Start: python3 start.py --demo).
Das "GitHub" im Demo-Modus liest Dateien, Branches und Commits aus einem lokalen Bare-Repository,
Issues, Pull Requests, Releases und Actions sind Beispieldaten.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import time

from .github_api import GitHubError

DEMO_USER = "demo-user"
DEMO_REPO = "wetterstation"


def _git(cwd, *args, env_time=None):
    env = dict(os.environ, GIT_AUTHOR_NAME="Demo User", GIT_AUTHOR_EMAIL="demo@example.com",
               GIT_COMMITTER_NAME="Demo User", GIT_COMMITTER_EMAIL="demo@example.com")
    if env_time:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = f"{env_time} +0100"
    subprocess.run(["git", "-c", "init.defaultBranch=main", *args], cwd=cwd, check=True,
                   capture_output=True, env=env)


def _write(root, rel, text):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as fh:
        fh.write(text)


def create_demo(base):
    """Legt base/origin.git (Remote) und base/wetterstation (Arbeitskopie) an."""
    if os.path.isdir(base):
        shutil.rmtree(base)
    os.makedirs(base)
    origin = os.path.join(base, "origin.git")
    work = os.path.join(base, DEMO_REPO)
    other = os.path.join(base, "_kollege")
    _git(base, "init", "--bare", origin)
    _git(base, "clone", origin, work)
    for k, v in (("user.name", "Demo User"), ("user.email", "demo@example.com")):
        _git(work, "config", k, v)

    t = int(time.time()) - 86400 * 30
    step = [t]

    def commit(msg, files, who=work, author=None):
        for rel, txt in files.items():
            _write(who, rel, txt)
        _git(who, "add", "-A")
        step[0] += 3600 * 9
        args = ["commit", "-m", msg]
        if author:
            args = ["-c", f"user.name={author}", "commit", "-m", msg, f"--author={author} <{author.lower().replace(' ', '.')}@example.com>"]
        _git(who, *args, env_time=step[0])

    commit("Initiales Projekt: README und Grundstruktur", {
        "README.md": "# Wetterstation\n\nKleines Python-Projekt zum Auslesen eines BME280-Sensors.\n",
        "src/main.py": "from sensor import read\n\n\ndef main():\n    t, h, p = read()\n    print(t, h, p)\n\n\nif __name__ == '__main__':\n    main()\n",
        "src/sensor.py": "def read():\n    # Platzhalter\n    return 21.5, 45.0, 1013.2\n",
        ".gitignore": "__pycache__/\n*.log\n"})
    commit("Konfigurationsdatei hinzugefügt", {
        "config.yaml": "intervall_s: 60\nsensor: bme280\nadresse: 0x76\n"})
    _git(work, "push", "-u", "origin", "main")

    _git(work, "checkout", "-b", "feature/display")
    commit("Display-Ausgabe (SSD1306) begonnen", {
        "src/display.py": "class Display:\n    def show(self, text):\n        print('[OLED]', text)\n"})
    commit("Display: Temperatur und Luftfeuchte anzeigen", {
        "src/display.py": "class Display:\n    def show(self, text):\n        print('[OLED]', text)\n\n    def werte(self, t, h):\n        self.show(f'{t:.1f} C  {h:.0f} %')\n"})
    _git(work, "checkout", "main")
    commit("Sensor: echte I2C-Abfrage", {
        "src/sensor.py": "import smbus2\n\n\ndef read(adresse=0x76):\n    bus = smbus2.SMBus(1)\n    # vereinfachte Abfrage\n    return 21.5, 45.0, 1013.2\n"})
    step[0] += 3600
    _git(work, "merge", "--no-ff", "-m", "Merge branch 'feature/display'", "feature/display", env_time=step[0])
    _git(work, "tag", "-a", "v1.0", "-m", "Version 1.0")
    _git(work, "push", "origin", "main", "--tags")
    _git(work, "push", "origin", "feature/display")

    _git(work, "checkout", "-b", "feature/logging")
    commit("Logging in CSV-Datei", {
        "src/logger.py": "import csv\nimport time\n\n\ndef schreibe(datei, werte):\n    with open(datei, 'a', newline='') as fh:\n        csv.writer(fh).writerow([time.time(), *werte])\n"})
    _git(work, "push", "-u", "origin", "feature/logging")
    _git(work, "checkout", "main")
    _git(work, "checkout", "-b", "bugfix/druck-einheit")
    commit("Luftdruck in hPa statt Pa", {
        "src/sensor.py": "import smbus2\n\n\ndef read(adresse=0x76):\n    bus = smbus2.SMBus(1)\n    # vereinfachte Abfrage, Druck in hPa\n    return 21.5, 45.0, 1013.2\n"})
    _git(work, "checkout", "main")
    _git(work, "checkout", "-b", "feature/kalibrierung")
    commit("Kalibrierung vorbereitet", {
        "src/sensor.py": "import smbus2\n\n\ndef read(adresse=0x76):\n    bus = smbus2.SMBus(1)\n    # Abfrage mit Kalibrierwerten\n    return 21.5, 45.0, 1013.2\n"})
    _git(work, "checkout", "main")

    # Kollege pusht einen Commit nach origin/main  -> lokal "behind"
    _git(base, "clone", origin, other)
    step[0] += 3600 * 5
    commit("README: Installationsanleitung ergänzt", {
        "README.md": "# Wetterstation\n\nKleines Python-Projekt zum Auslesen eines BME280-Sensors.\n\n## Installation\n\n```\npip install smbus2\npython3 src/main.py\n```\n"},
        who=other, author="Anna Kollegin")
    _git(other, "push", "origin", "main")
    shutil.rmtree(other)

    # Lokaler Commit, noch nicht gepusht -> "ahead"
    commit("Intervall konfigurierbar gemacht", {
        "src/main.py": "import time\nimport yaml\nfrom sensor import read\n\n\ndef main():\n    cfg = yaml.safe_load(open('config.yaml'))\n    while True:\n        t, h, p = read()\n        print(t, h, p)\n        time.sleep(cfg['intervall_s'])\n\n\nif __name__ == '__main__':\n    main()\n"})
    _git(work, "fetch", "--all")

    # Stash
    _write(work, "config.yaml", "intervall_s: 30\nsensor: bme280\nadresse: 0x77\n")
    _git(work, "stash", "push", "-m", "Test mit Adresse 0x77")

    # Offene Änderungen
    _write(work, "src/sensor.py", "import smbus2\n\n\ndef read(adresse=0x76):\n    \"\"\"Liest Temperatur, Feuchte und Druck.\"\"\"\n    bus = smbus2.SMBus(1)\n    # vereinfachte Abfrage\n    return 21.5, 45.0, 1013.2\n\n\ndef kalibrieren(offset=0.0):\n    return offset\n")
    _write(work, "README.md", "# Wetterstation\n\nKleines Python-Projekt zum Auslesen eines BME280-Sensors (Raspberry Pi).\n")
    _git(work, "add", "README.md")
    _write(work, "docs/hardware.md", "# Hardware\n\n- Raspberry Pi 4\n- BME280 an I2C (SDA/SCL)\n")
    return work, origin


class FakeGitHub:
    """Simuliert die benötigten GitHub-Endpunkte auf Basis des lokalen Bare-Repositories."""

    def __init__(self, origin):
        self.origin = origin
        now = int(time.time())
        self._issues = [
            {"number": 7, "title": "Messwerte springen bei Kälte", "state": "open", "user": {"login": "anna-k"},
             "labels": [{"name": "bug", "color": "d73a4a"}], "comments": 2, "created_at": self._iso(now - 86400 * 2),
             "body": "Unter 0 °C liefert der Sensor sporadisch 85 °C.", "html_url": "#"},
            {"number": 5, "title": "Werte per MQTT senden", "state": "open", "user": {"login": DEMO_USER},
             "labels": [{"name": "enhancement", "color": "a2eeef"}], "comments": 0, "created_at": self._iso(now - 86400 * 6),
             "body": "Optional MQTT-Broker konfigurierbar machen.", "html_url": "#"},
            {"number": 3, "title": "Dokumentation der Verkabelung", "state": "closed", "user": {"login": DEMO_USER},
             "labels": [{"name": "documentation", "color": "0075ca"}], "comments": 1, "created_at": self._iso(now - 86400 * 20),
             "body": "", "html_url": "#"},
        ]
        self._comments = {7: [{"user": {"login": DEMO_USER}, "body": "Kannst du ein Log anhängen?", "created_at": self._iso(now - 86400)},
                              {"user": {"login": "anna-k"}, "body": "Ja, kommt heute Abend.", "created_at": self._iso(now - 80000)}]}
        self._pulls = [
            {"number": 8, "title": "Logging in CSV-Datei", "state": "open", "user": {"login": DEMO_USER},
             "head": {"ref": "feature/logging"}, "base": {"ref": "main"}, "draft": False, "mergeable_state": "clean",
             "created_at": self._iso(now - 86400 * 3), "body": "Schreibt alle Messwerte in eine CSV-Datei.", "html_url": "#"},
            {"number": 4, "title": "Display-Ausgabe", "state": "closed", "merged_at": self._iso(now - 86400 * 12),
             "user": {"login": DEMO_USER}, "head": {"ref": "feature/display"}, "base": {"ref": "main"}, "draft": False,
             "created_at": self._iso(now - 86400 * 14), "body": "", "html_url": "#"},
        ]
        self._releases = [{"tag_name": "v1.0", "name": "Version 1.0", "draft": False, "prerelease": False,
                           "published_at": self._iso(now - 86400 * 12), "author": {"login": DEMO_USER},
                           "body": "Erste stabile Version mit Display-Ausgabe.", "html_url": "#"}]
        self._runs = [
            {"id": 3, "name": "Tests", "head_branch": "main", "status": "completed", "conclusion": "success",
             "event": "push", "run_number": 14, "created_at": self._iso(now - 3600 * 5), "html_url": "#"},
            {"id": 2, "name": "Tests", "head_branch": "feature/logging", "status": "completed", "conclusion": "failure",
             "event": "pull_request", "run_number": 13, "created_at": self._iso(now - 86400 * 3), "html_url": "#"},
            {"id": 1, "name": "Lint", "head_branch": "main", "status": "in_progress", "conclusion": None,
             "event": "push", "run_number": 12, "created_at": self._iso(now - 600), "html_url": "#"},
        ]
        self.main_name = DEMO_REPO
        now = int(time.time())
        self._repos = [
            self._repo_obj(DEMO_REPO, False, "Raspberry-Pi-Wetterstation mit BME280", "Python", 4, now - 3600),
            self._repo_obj("dotfiles", True, "Meine Konfigurationsdateien", "Shell", 0, now - 86400 * 9),
            self._repo_obj("can-tool", True, "CAN-Bus Analyse mit Python", "Python", 1, now - 86400 * 20),
        ]
        self._repos[0]["topics"] = ["raspberry-pi", "sensor", "python"]

    @staticmethod
    def _iso(ts):
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))

    def _g(self, *args):
        p = subprocess.run(["git", *args], cwd=self.origin, capture_output=True, text=True, errors="replace")
        return p.stdout

    # ------------------------------------------------------------------
    def user(self):
        return {"login": DEMO_USER, "id": 12345678, "name": "Demo User", "email": None, "public_repos": 3, "avatar_url": "",
                "html_url": "#", "plan": {"name": "free"}}

    def _repo_obj(self, name, private, desc, lang, stars, upd):
        return {"name": name, "full_name": f"{DEMO_USER}/{name}", "owner": {"login": DEMO_USER},
                "private": private, "description": desc, "language": lang, "stargazers_count": stars,
                "forks_count": 0, "open_issues_count": 2 if name == DEMO_REPO else 0, "default_branch": "main",
                "updated_at": self._iso(upd), "html_url": "#", "homepage": "", "topics": [], "archived": False,
                "has_issues": True, "has_wiki": False,
                "clone_url": f"file://{self.origin}" if name == DEMO_REPO else f"https://github.com/{DEMO_USER}/{name}.git"}

    def user_exists(self, name):
        return name.lower() in ("demo-user", "anna-k", "octocat", "admin", "github", "test")

    def ssh_keys(self):
        return getattr(self, "_keys", [])

    def add_ssh_key(self, title, key):
        self._keys = self.ssh_keys() + [{"id": len(self.ssh_keys()) + 1, "title": title, "key": key}]
        return self._keys[-1]

    def repos(self):
        return list(self._repos)

    def repo(self, o, r):
        for x in self._repos:
            if x["name"].lower() == r.lower():
                return x
        raise GitHubError("GitHub 404: Repository nicht gefunden")

    def update_repo(self, o, r, **fields):
        x = self.repo(o, r)
        new = fields.get("name")
        if new and new.lower() != r.lower() and any(y["name"].lower() == new.lower() for y in self._repos):
            raise GitHubError("GitHub 422: name already exists on this account")
        for k, v in fields.items():
            if v is not None:
                x[k] = v
        if new:
            if r == self.main_name:
                self.main_name = new
            x["full_name"] = f"{DEMO_USER}/{new}"
            if not x["clone_url"].startswith("file://"):
                x["clone_url"] = f"https://github.com/{DEMO_USER}/{new}.git"
        x["updated_at"] = self._iso(int(time.time()))
        return x

    def set_topics(self, o, r, names):
        self.repo(o, r)["topics"] = names
        return {"names": names}

    def delete_repo(self, o, r):
        x = self.repo(o, r)
        self._repos.remove(x)
        return {}

    def create_repo(self, name, description="", private=True, auto_init=True):
        if any(y["name"].lower() == name.lower() for y in self._repos):
            raise GitHubError("GitHub 422: name already exists on this account")
        obj = self._repo_obj(name, private, description, None, 0, int(time.time()))
        self._repos.insert(0, obj)
        return obj

    def branches(self, o, r):
        out = self._g("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads")
        return [{"name": ln.split()[0], "commit": {"sha": ln.split()[1]}, "protected": ln.split()[0] == "main"}
                for ln in out.splitlines() if ln.strip()]

    def contents(self, o, r, path="", ref=None):
        ref = ref or "main"
        path = path.strip("/")
        typ = self._g("cat-file", "-t", f"{ref}:{path}" if path else f"{ref}^{{tree}}").strip()
        if typ == "blob":
            return {"type": "file", "path": path, "size": len(self._g("show", f"{ref}:{path}")),
                    "sha": "", "html_url": "#", "text": self._g("show", f"{ref}:{path}")}
        out = self._g("ls-tree", "-l", f"{ref}:{path}" if path else ref)
        items = []
        for ln in out.splitlines():
            meta, name = ln.split("\t", 1)
            m = meta.split()
            items.append({"name": name, "path": f"{path}/{name}".strip("/"),
                          "type": "dir" if m[1] == "tree" else "file",
                          "size": int(m[3]) if m[3] != "-" else 0})
        items.sort(key=lambda i: (i["type"] != "dir", i["name"].lower()))
        return {"type": "dir", "items": items}

    def commits(self, o, r, sha=None, per_page=60):
        out = self._g("log", f"--max-count={per_page}", "--format=%H\x1f%an\x1f%ae\x1f%at\x1f%s", sha or "main")
        res = []
        for ln in out.splitlines():
            f = ln.split("\x1f")
            res.append({"sha": f[0], "html_url": "#", "author": {"login": f[1].lower().replace(" ", "-")},
                        "commit": {"message": f[4], "author": {"name": f[1], "email": f[2], "date": self._iso(int(f[3]))}}})
        return res

    def commit(self, o, r, sha):
        files = []
        for ln in self._g("show", "--format=", "--numstat", sha).splitlines():
            a, d, p = ln.split("\t")
            files.append({"filename": p, "additions": int(a), "deletions": int(d), "status": "modified"})
        return {"sha": sha, "files": files}

    def compare(self, o, r, base, head):
        ahead = int(self._g("rev-list", "--count", f"{base}..{head}").strip() or 0)
        behind = int(self._g("rev-list", "--count", f"{head}..{base}").strip() or 0)
        return {"ahead_by": ahead, "behind_by": behind, "status": "diverged" if ahead and behind else "ahead" if ahead else "behind" if behind else "identical",
                "files": [{"filename": ln.split("\t")[-1], "status": "modified"} for ln in self._g("diff", "--name-status", base, head).splitlines()]}

    def issues(self, o, r, state="open"):
        return [i for i in self._issues if state == "all" or i["state"] == state]

    def create_issue(self, o, r, title, body="", labels=None):
        n = max([i["number"] for i in self._issues] + [p["number"] for p in self._pulls]) + 1
        it = {"number": n, "title": title, "body": body, "state": "open", "user": {"login": DEMO_USER},
              "labels": [], "comments": 0, "created_at": self._iso(int(time.time())), "html_url": "#"}
        self._issues.insert(0, it)
        return it

    def set_issue_state(self, o, r, number, state):
        for i in self._issues:
            if i["number"] == number:
                i["state"] = state
                return i
        return {}

    def comments(self, o, r, number):
        return self._comments.get(number, [])

    def add_comment(self, o, r, number, body):
        c = {"user": {"login": DEMO_USER}, "body": body, "created_at": self._iso(int(time.time()))}
        self._comments.setdefault(number, []).append(c)
        for i in self._issues:
            if i["number"] == number:
                i["comments"] += 1
        return c

    def pulls(self, o, r, state="open"):
        return [p for p in self._pulls if state == "all" or p["state"] == state]

    def create_pull(self, o, r, title, head, base, body="", draft=False):
        n = max([i["number"] for i in self._issues] + [p["number"] for p in self._pulls]) + 1
        pr = {"number": n, "title": title, "state": "open", "user": {"login": DEMO_USER}, "head": {"ref": head},
              "base": {"ref": base}, "draft": draft, "body": body, "created_at": self._iso(int(time.time())), "html_url": "#"}
        self._pulls.insert(0, pr)
        return pr

    def pull_files(self, o, r, number):
        for p in self._pulls:
            if p["number"] == number:
                out = self._g("diff", "--numstat", f"{p['base']['ref']}...{p['head']['ref']}")
                res = []
                for ln in out.splitlines():
                    a, d, f = ln.split("\t")
                    res.append({"filename": f, "additions": int(a), "deletions": int(d), "status": "added" if d == "0" else "modified"})
                return res
        return []

    def merge_pull(self, o, r, number, method="merge"):
        for p in self._pulls:
            if p["number"] == number:
                p["state"] = "closed"
                p["merged_at"] = self._iso(int(time.time()))
        return {"merged": True, "message": "Pull Request (Demo) als gemergt markiert"}

    def releases(self, o, r):
        return self._releases

    def create_release(self, o, r, tag, name="", body="", target=None, draft=False, prerelease=False):
        rel = {"tag_name": tag, "name": name or tag, "body": body, "draft": draft, "prerelease": prerelease,
               "published_at": self._iso(int(time.time())), "author": {"login": DEMO_USER}, "html_url": "#"}
        self._releases.insert(0, rel)
        return rel

    def runs(self, o, r):
        return self._runs
