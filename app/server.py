"""Lokaler HTTP-Server: liefert die Oberfläche aus und stellt die JSON-API bereit.

Sicherheit: bindet nur an 127.0.0.1, jede API-Anfrage braucht das zufällige Sitzungs-Token,
das beim Start erzeugt und nur in die eigene Seite eingebettet wird.
"""
from __future__ import annotations

import difflib
import json
import mimetypes
import os
import secrets
import shutil
import subprocess
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from . import gitops, setup_ops, vault
from .github_api import GitHub, GitHubError

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
CONFIG_DIR = os.path.join(os.path.expanduser("~"), ".config", "gitduo")
CONFIG_FILE = os.path.join(CONFIG_DIR, "config.json")


class Config:
    def __init__(self, path=CONFIG_FILE):
        self.path = path
        self.data = {"token": "", "recent": [], "clone_dir": os.path.join(os.path.expanduser("~"), "GitHub"),
                     "theme": "dark", "lang": "de", "last_repo": ""}
        try:
            with open(path) as fh:
                self.data.update(json.load(fh))
        except Exception:
            pass

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w") as fh:
            json.dump(self.data, fh, indent=2)
        os.chmod(tmp, 0o600)
        os.replace(tmp, self.path)

    def add_recent(self, path):
        rec = [p for p in self.data["recent"] if p != path]
        self.data["recent"] = [path] + rec[:14]
        self.data["last_repo"] = path
        self.save()


class State:
    def __init__(self, config, demo=None):
        self.config = config
        self.demo = demo                  # dict mit fake GitHub + Pfaden, oder None
        self.repo = None
        self.session = secrets.token_urlsafe(24)
        self.lock = threading.Lock()
        self.ssh_dir = os.path.join(os.path.expanduser("~"), ".ssh")
        if demo:   # Demo darf weder ~/.gitconfig noch ~/.ssh verändern
            base = os.path.dirname(demo["work"])
            self.ssh_dir = os.path.join(base, "ssh")
            os.environ["GIT_CONFIG_GLOBAL"] = os.path.join(base, "gitconfig")
        self.last_seen = None          # Zeitpunkt der letzten Anfrage der Oberfläche

    def token(self):
        return "" if self.demo else self.config.data.get("token", "")

    def gh(self):
        if self.demo:
            return self.demo["github"]
        tok = self.token()
        if not tok:
            raise GitHubError("Nicht mit GitHub verbunden – bitte rechts oben ein Token eintragen")
        return GitHub(tok)

    def need_repo(self):
        if not self.repo:
            raise gitops.GitError("Kein lokales Repository geöffnet")
        return self.repo


def side_by_side(a, b, context=None):
    """Liefert Zeilenpaare für eine zweispaltige Diff-Ansicht."""
    a_lines = (a or "").splitlines()
    b_lines = (b or "").splitlines()
    rows = []
    sm = difflib.SequenceMatcher(None, a_lines, b_lines, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                rows.append({"t": "eq", "l": a_lines[i1 + k], "r": b_lines[j1 + k], "ln": i1 + k + 1, "rn": j1 + k + 1})
        else:
            n = max(i2 - i1, j2 - j1)
            for k in range(n):
                li, rj = i1 + k, j1 + k
                rows.append({"t": tag,
                             "l": a_lines[li] if li < i2 else None, "ln": li + 1 if li < i2 else None,
                             "r": b_lines[rj] if rj < j2 else None, "rn": rj + 1 if rj < j2 else None})
    return rows


def build_api(state: State):
    S = state

    def repo():
        return S.need_repo()

    def gh_target(p):
        o, r = p.get("owner"), p.get("repo")
        if not o or not r:
            raise GitHubError("Kein GitHub-Repository ausgewählt")
        return o, r

    # ---------------------------------------------------------------- general
    def app_info(p):
        return {"demo": bool(S.demo), "config": {k: v for k, v in S.config.data.items() if k != "token"},
                "has_token": bool(S.token()) or bool(S.demo), "repo": repo_info({}) if S.repo else None,
                "git": subprocess.run(["git", "--version"], capture_output=True, text=True).stdout.strip(),
                "gh_cli": bool(shutil.which("gh"))}

    def set_pref(p):
        for k in ("theme", "lang", "clone_dir", "setup"):
            if k in p:
                S.config.data[k] = p[k]
        S.config.save()
        return True

    def list_dir(p):
        path = os.path.abspath(os.path.expanduser(p.get("path") or "~"))
        if not os.path.isdir(path):
            path = os.path.expanduser("~")
        dirs, files = [], []
        try:
            for n in sorted(os.listdir(path), key=str.lower):
                fp = os.path.join(path, n)
                if os.path.isdir(fp) and (not n.startswith(".") or p.get("hidden")):
                    dirs.append({"name": n, "git": os.path.isdir(os.path.join(fp, ".git"))})
                elif p.get("files") and os.path.isfile(fp) and n.lower().endswith(tuple(p["files"])):
                    files.append({"name": n, "size": os.path.getsize(fp)})
        except PermissionError:
            pass
        return {"path": path, "parent": os.path.dirname(path), "dirs": dirs, "files": files,
                "is_git": os.path.isdir(os.path.join(path, ".git"))}

    def ping(p):
        return True

    def log(p):
        return list(gitops.LOG)[-int(p.get("n", 200)):]

    # ---------------------------------------------------------------- repo
    def open_repo(p):
        S.repo = gitops.Repo(p["path"], token_provider=S.token)
        S.config.add_recent(S.repo.path)
        return repo_info({})

    def init_repo(p):
        gitops.init(os.path.expanduser(p["path"]))
        return open_repo({"path": p["path"]})

    def close_repo(p):
        S.repo = None
        return True

    def repo_info(p):
        info = repo().info()
        if S.demo and not info.get("github") and info["remotes"]:
            info["github"] = {"remote": "origin", "owner": "demo-user", "repo": S.demo["github"].main_name}
        return info

    def status(p):
        return repo().status()

    def graph(p):
        return repo().graph(limit=p.get("limit", 400), all_refs=p.get("all", True), search=p.get("search", ""))

    def commit_details(p):
        return repo().commit_details(p["sha"])

    def diff(p):
        r = repo()
        text = r.diff_file(p["path"], staged=p.get("staged", False), sha=p.get("sha"),
                           untracked=p.get("untracked", False))
        return {"diff": text, "hunks": len(r.split_hunks(text)[1])}

    def stage(p):
        repo().stage(p["paths"]); return True

    def stage_all(p):
        repo().stage_all(); return True

    def unstage(p):
        repo().unstage(p["paths"]); return True

    def unstage_all(p):
        repo().unstage_all(); return True

    def discard(p):
        repo().discard(p["paths"], untracked=p.get("untracked", False)); return True

    def hunk(p):
        repo().apply_hunk(p["path"], int(p["index"]), p["mode"]); return True

    def commit(p):
        return repo().commit(p.get("message", ""), amend=p.get("amend", False))

    def last_message(p):
        return repo().last_message()

    def branches(p):
        r = repo()
        return {**r.branches(), "tags": r.tags(), "remotes": r.remotes()}

    def checkout(p):
        return repo().checkout(p.get("name"), create=p.get("create", False), start=p.get("start"), track=p.get("track"))

    def create_branch(p):
        return repo().create_branch(p["name"], start=p.get("start"), checkout=p.get("checkout", False))

    def delete_branch(p):
        return repo().delete_branch(p["name"], force=p.get("force", False))

    def rename_branch(p):
        return repo().rename_branch(p["old"], p["new"])

    def merge(p):
        return repo().merge(p["name"], no_ff=p.get("no_ff", False), squash=p.get("squash", False))

    def rebase(p):
        return repo().rebase(p["onto"])

    def abort(p):
        return repo().abort(p["what"])

    def continue_op(p):
        return repo().continue_op(p["what"])

    def create_tag(p):
        return repo().create_tag(p["name"], sha=p.get("sha"), message=p.get("message", ""))

    def delete_tag(p):
        return repo().delete_tag(p["name"])

    def push_tag(p):
        return repo().push_tag(p["name"], remote=p.get("remote", "origin"))

    def cherry_pick(p):
        return repo().cherry_pick(p["sha"])

    def revert(p):
        return repo().revert(p["sha"])

    def reset(p):
        return repo().reset(p["sha"], p.get("mode", "mixed"))

    def stashes(p):
        return repo().stashes()

    def stash_save(p):
        return repo().stash_save(p.get("message", ""), untracked=p.get("untracked", True))

    def stash_action(p):
        return repo().stash_action(p["action"], p["ref"])

    def stash_diff(p):
        return repo().stash_diff(p["ref"])

    def fetch(p):
        return repo().fetch(p.get("remote"))

    def pull(p):
        return repo().pull(rebase=p.get("rebase", False))

    def push(p):
        r = repo()
        info = r.info()
        remote = p.get("remote") or (info["upstream"].split("/")[0] if info["upstream"] else "origin")
        return r.push(remote=remote, branch=p.get("branch") or info["branch"], force=p.get("force", False),
                      set_upstream=p.get("set_upstream", not info["upstream"]), tags=p.get("tags", False))

    def delete_remote_branch(p):
        return repo().delete_remote_branch(p["remote"], p["branch"])

    def add_remote(p):
        return repo().add_remote(p["name"], p["url"])

    def remove_remote(p):
        return repo().remove_remote(p["name"])

    def resolve(p):
        repo().resolve(p["path"], p.get("side", "mark")); return True

    def files(p):
        return repo().files(p.get("ref", "HEAD"))

    def show_file(p):
        return {"text": repo().show_file(p.get("ref", "HEAD"), p["path"])}

    def file_history(p):
        return repo().file_history(p["path"])

    def blame(p):
        return repo().blame(p["path"])

    def git_raw(p):
        import shlex
        args = shlex.split(p["cmd"])
        if args and args[0] == "git":
            args = args[1:]
        net = bool(args) and args[0] in ("fetch", "pull", "push", "clone", "ls-remote")
        return repo().run_raw(args, network=net)

    # ---------------------------------------------------------------- GitHub
    def gh_set_token(p):
        tok = (p.get("token") or "").strip()
        if S.demo:
            return S.demo["github"].user()
        if p.get("from_gh_cli"):
            r = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True)
            tok = r.stdout.strip()
            if not tok:
                raise GitHubError("GitHub CLI liefert kein Token (zuerst 'gh auth login' ausführen)")
        user = GitHub(tok).user() if tok else None
        S.config.data["token"] = tok
        S.config.save()
        return user

    def gh_logout(p):
        S.config.data["token"] = ""
        S.config.save()
        return True

    def gh_user(p):
        return S.gh().user()

    def gh_repos(p):
        return S.gh().repos()

    def gh_create_repo(p):
        return S.gh().create_repo(p["name"], p.get("description", ""), p.get("private", True), p.get("auto_init", True))

    def gh_repo(p):
        return S.gh().repo(*gh_target(p))

    def _linked_remote(o, r):
        """Liefert alle Remotes des lokalen Repos, die auf owner/repo zeigen."""
        if not S.repo:
            return []
        import re as _re
        return [rem for rem in S.repo.remotes() if (lambda m: m and m.group(1).lower() == o.lower() and m.group(2).lower() == r.lower())(
            _re.search(r"github\.com[:/]([^/]+)/(.+?)(?:\.git)?/?$", rem["url"]))]

    def gh_update_repo(p):
        o, r = gh_target(p)
        gh = S.gh()
        fields = {k: p.get(k) for k in ("name", "description", "homepage", "private", "archived", "default_branch", "has_issues", "has_wiki") if k in p}
        if fields.get("name") == r:
            fields.pop("name")
        if "name" in fields:
            import re as _re
            if not _re.match(r"^[A-Za-z0-9._-]{1,100}$", fields["name"]):
                raise GitHubError("Ungültiger Name: erlaubt sind Buchstaben, Ziffern, '-', '_' und '.' (max. 100 Zeichen)")
        res = gh.update_repo(o, r, **fields) if fields else gh.repo(o, r)
        if "topics" in p:
            gh.set_topics(o, res.get("name", r), [x.strip().lower() for x in p["topics"] if x.strip()])
            res["topics"] = [x.strip().lower() for x in p["topics"] if x.strip()]
        updated_remote = []
        if fields.get("name") and p.get("update_remote", True):
            import re as _re
            for rem in _linked_remote(o, r):
                new_url = _re.sub(r"(github\.com[:/]" + _re.escape(o) + r"/)" + _re.escape(r) + r"((?:\.git)?/?)$",
                                  lambda m: m.group(1) + fields["name"] + m.group(2), rem["url"], flags=_re.I)
                if new_url != rem["url"]:
                    S.repo.set_remote_url(rem["name"], new_url)
                    updated_remote.append({"remote": rem["name"], "url": new_url})
        return {"repo": res, "updated_remote": updated_remote}

    def gh_delete_repo(p):
        o, r = gh_target(p)
        if (p.get("confirm") or "").strip().lower() != f"{o}/{r}".lower():
            raise GitHubError("Sicherheitsabfrage: bitte den vollständigen Namen besitzer/repository eintippen")
        try:
            S.gh().delete_repo(o, r)
        except GitHubError as e:
            if str(e).startswith("GitHub 403"):
                raise GitHubError("GitHub 403: Keine Berechtigung zum Löschen. Das Token braucht das Recht 'delete_repo' "
                                  "(neues Token erzeugen, z.B. über den Konto-Assistenten Schritt 4) – oder Repository auf github.com unter Settings → Danger Zone löschen.")
            raise
        removed = []
        if p.get("remove_remote"):
            for rem in _linked_remote(o, r):
                S.repo.remove_remote(rem["name"])
                removed.append(rem["name"])
        return {"deleted": f"{o}/{r}", "removed_remote": removed}

    def gh_branches(p):
        return S.gh().branches(*gh_target(p))

    def gh_contents(p):
        return S.gh().contents(*gh_target(p), path=p.get("path", ""), ref=p.get("ref"))

    def gh_commits(p):
        return S.gh().commits(*gh_target(p), sha=p.get("ref"))

    def gh_commit(p):
        return S.gh().commit(*gh_target(p), p["sha"])

    def gh_issues(p):
        return S.gh().issues(*gh_target(p), state=p.get("state", "open"))

    def gh_create_issue(p):
        return S.gh().create_issue(*gh_target(p), p["title"], p.get("body", ""))

    def gh_issue_state(p):
        return S.gh().set_issue_state(*gh_target(p), int(p["number"]), p["state"])

    def gh_comments(p):
        return S.gh().comments(*gh_target(p), int(p["number"]))

    def gh_add_comment(p):
        return S.gh().add_comment(*gh_target(p), int(p["number"]), p["body"])

    def gh_pulls(p):
        return S.gh().pulls(*gh_target(p), state=p.get("state", "open"))

    def gh_create_pull(p):
        return S.gh().create_pull(*gh_target(p), p["title"], p["head"], p["base"], p.get("body", ""), p.get("draft", False))

    def gh_pull_files(p):
        return S.gh().pull_files(*gh_target(p), int(p["number"]))

    def gh_merge_pull(p):
        return S.gh().merge_pull(*gh_target(p), int(p["number"]), p.get("method", "merge"))

    def gh_releases(p):
        return S.gh().releases(*gh_target(p))

    def gh_create_release(p):
        return S.gh().create_release(*gh_target(p), p["tag"], p.get("name", ""), p.get("body", ""),
                                     p.get("target"), p.get("draft", False), p.get("prerelease", False))

    def gh_runs(p):
        return S.gh().runs(*gh_target(p))

    def gh_clone(p):
        target = os.path.expanduser(p.get("target") or os.path.join(S.config.data["clone_dir"], p["repo"]))
        if os.path.exists(target) and os.listdir(target):
            raise gitops.GitError(f"Zielordner ist nicht leer: {target}")
        url = p.get("url") or f"https://github.com/{p['owner']}/{p['repo']}.git"
        gitops.clone(url, target, token=S.token())
        return open_repo({"path": target})

    # ---------------------------------------------------------------- Abgleich lokal <-> GitHub
    def sync_overview(p):
        """Vergleicht lokale Branches mit den GitHub-Branches (nach fetch)."""
        r = repo()
        info = repo_info({})
        remote = (info.get("github") or {}).get("remote", "origin")
        br = r.branches()
        remote_names = {b["name"].split("/", 1)[1]: b for b in br["remote"] if b["name"].startswith(remote + "/")}
        rows = []
        names = sorted(set([b["name"] for b in br["local"]]) | set(remote_names))
        for n in names:
            loc = next((b for b in br["local"] if b["name"] == n), None)
            rem = remote_names.get(n)
            ahead = behind = None
            if loc and rem:
                cnt = r._run(["rev-list", "--left-right", "--count", f"{n}...{remote}/{n}"], log=False, check=False).split()
                if len(cnt) == 2:
                    ahead, behind = int(cnt[0]), int(cnt[1])
            if loc and rem:
                st = "gleich" if ahead == 0 and behind == 0 else "abweichend"
            elif loc:
                st = "nur lokal"
            else:
                st = "nur GitHub"
            rows.append({"name": n, "local": loc["sha"] if loc else None, "remote": rem["sha"] if rem else None,
                         "ahead": ahead, "behind": behind, "status": st, "current": bool(loc and loc["current"])})
        return {"remote": remote, "rows": rows, "info": info}

    def sync_files(p):
        """Dateiunterschiede zwischen lokalem Stand und GitHub-Branch."""
        r = repo()
        remote = p.get("remote", "origin")
        branch = p["branch"]
        local_ref = "WORKTREE" if p.get("worktree") else branch
        remote_ref = f"{remote}/{branch}"
        if local_ref == "WORKTREE":
            out = r._run(["diff", "--name-status", remote_ref], log=False, check=False)
            files = [{"code": ln.split("\t")[0][0], "path": ln.split("\t")[-1]} for ln in out.splitlines() if "\t" in ln]
            for u in r.status()["unstaged"]:
                if u["code"] == "?":
                    files.append({"code": "A", "path": u["path"]})
        else:
            files = r.diff_refs(remote_ref, branch)
        return {"files": files, "local_ref": local_ref, "remote_ref": remote_ref}

    def sync_file_diff(p):
        r = repo()
        left = None
        if p.get("source") == "api":
            try:
                c = S.gh().contents(*gh_target(p), path=p["path"], ref=p["branch"])
                left = c.get("text")
            except GitHubError:
                left = None
        else:
            left = r.show_file(f"{p.get('remote', 'origin')}/{p['branch']}", p["path"])
        right = r.show_file("WORKTREE" if p.get("worktree") else p["branch"], p["path"])
        # links = lokal, rechts = GitHub (wie die Fensteraufteilung)
        return {"rows": side_by_side(right, left), "left_exists": right is not None, "right_exists": left is not None}

    def open_path(p):
        """Datei/Ordner mit dem Standardprogramm des Systems öffnen (xdg-open)."""
        r = repo()
        target = os.path.realpath(os.path.join(r.path, p.get("path", "")))
        if not target.startswith(os.path.realpath(r.path)):
            raise gitops.GitError("Pfad außerhalb des Repositorys")
        opener = shutil.which("xdg-open") or shutil.which("open")
        if not opener:
            raise gitops.GitError("xdg-open nicht gefunden")
        subprocess.Popen([opener, target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True

    # ---------------------------------------------------------------- Assistent "Neues GitHub-Konto"
    def setup_check_username(p):
        name = (p.get("name") or "").strip()
        problems = setup_ops.check_username_format(name)
        if problems:
            return {"name": name, "valid": False, "problems": problems, "available": None}
        try:
            gh = S.demo["github"] if S.demo else GitHub(S.token())
            taken = gh.user_exists(name)
            return {"name": name, "valid": True, "problems": [], "available": not taken}
        except GitHubError as e:
            return {"name": name, "valid": True, "problems": [], "available": None, "error": str(e)}

    def setup_open_url(p):
        return setup_ops.open_url(p["url"], demo=bool(S.demo))

    def setup_token_url(p):
        return setup_ops.token_url()

    def setup_identity(p):
        return setup_ops.get_identity()

    def setup_set_identity(p):
        return setup_ops.set_identity(p.get("name", ""), p.get("email", ""), p.get("default_branch", "main"))

    def setup_ssh_status(p):
        return setup_ops.ssh_status(S.ssh_dir)

    def setup_ssh_keygen(p):
        if S.demo and not shutil.which("ssh-keygen"):     # Demo ohne openssh: Beispielschlüssel
            os.makedirs(S.ssh_dir, exist_ok=True)
            with open(os.path.join(S.ssh_dir, "id_ed25519.pub"), "w") as fh:
                fh.write("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoSchluesselNurFuerDieDemo0123456789abc " + (p.get("email") or "demo") + "\n")
            return setup_ops.ssh_status(S.ssh_dir)
        return setup_ops.ssh_keygen(S.ssh_dir, p.get("email", ""), p.get("passphrase", ""))

    def setup_ssh_upload(p):
        st = setup_ops.ssh_status(S.ssh_dir)
        if not st["key"]:
            raise gitops.GitError("Kein öffentlicher SSH-Schlüssel vorhanden")
        gh = S.gh()
        body = " ".join(st["key"].split()[:2])
        if any(" ".join(k.get("key", "").split()[:2]) == body for k in gh.ssh_keys()):
            return {"already": True}
        return gh.add_ssh_key(p.get("title") or f"GitDuo {__import__('socket').gethostname()}", st["key"])

    def setup_ssh_test(p):
        login = (S.demo["github"].user()["login"] if S.demo else "")
        return setup_ops.ssh_test(S.ssh_dir, demo=bool(S.demo), demo_user=login)

    # ---------------------------------------------------------------- verschlüsselte Kontodaten-Datei
    def _vault_dir():
        return os.path.dirname(S.demo["work"]) if S.demo else vault.default_dir()

    def vault_info(p):
        last = S.config.data.get("vault_path", "")
        path = last or os.path.join(_vault_dir(), vault.default_name(p.get("username")))
        return {"backend": vault.backend(), "default_path": os.path.join(_vault_dir(), vault.default_name(p.get("username"))),
                "last_path": last, "path": path, "exists": os.path.exists(path), "min_password": vault.MIN_PASSWORD}

    def vault_exists(p):
        return os.path.exists(os.path.expanduser(p["path"]))

    def vault_save(p):
        data = p.get("data") or {}
        if p.get("include_token"):
            tok = "ghp_DEMO0000000000000000000000000000demo" if S.demo else S.config.data.get("token", "")
            if tok:
                data.setdefault("token", {})["wert"] = tok
        r = vault.save(p["path"], p["password"], data)
        S.config.data["vault_path"] = r["path"]
        S.config.save()
        return r

    def vault_open(p):
        r = vault.load(p["path"], p["password"])
        S.config.data["vault_path"] = r["path"]
        S.config.save()
        return r

    return {k: v for k, v in locals().items() if callable(v) and k not in ("repo", "gh_target", "S", "state", "_vault_dir", "_linked_remote")}


def make_handler(state: State):
    api = build_api(state)

    class Handler(BaseHTTPRequestHandler):
        server_version = "GitDuo"

        def log_message(self, fmt, *args):
            pass

        def _send(self, code, body, ctype="application/json; charset=utf-8"):
            if isinstance(body, str):
                body = body.encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlparse(self.path).path
            if path in ("/", "/index.html"):
                with open(os.path.join(STATIC, "index.html"), encoding="utf-8") as fh:
                    html = fh.read().replace("__SESSION__", state.session)
                return self._send(200, html, "text/html; charset=utf-8")
            if path.startswith("/static/"):
                fp = os.path.realpath(os.path.join(STATIC, path[len("/static/"):]))
                if fp.startswith(os.path.realpath(STATIC)) and os.path.isfile(fp):
                    with open(fp, "rb") as fh:
                        return self._send(200, fh.read(), mimetypes.guess_type(fp)[0] or "application/octet-stream")
            if path.startswith("/docs/"):
                docs = os.path.realpath(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs"))
                fp = os.path.realpath(os.path.join(docs, path[len("/docs/"):]))
                if fp.startswith(docs) and os.path.isfile(fp):
                    with open(fp, "rb") as fh:
                        return self._send(200, fh.read(), mimetypes.guess_type(fp)[0] or "application/octet-stream")
            self._send(404, json.dumps({"ok": False, "error": "nicht gefunden"}))

        def do_POST(self):
            path = urlparse(self.path).path
            if not path.startswith("/api/"):
                return self._send(404, "{}")
            if self.headers.get("X-Session") != state.session:
                return self._send(403, json.dumps({"ok": False, "error": "Ungültige Sitzung – Seite neu laden"}))
            import time as _t
            state.last_seen = _t.time()
            name = path[5:]
            fn = api.get(name)
            if not fn:
                return self._send(404, json.dumps({"ok": False, "error": f"Unbekannte Funktion {name}"}))
            try:
                length = int(self.headers.get("Content-Length") or 0)
                params = json.loads(self.rfile.read(length) or b"{}")
                if name.startswith("gh_") and name != "gh_clone":
                    data = fn(params)          # Netzwerkaufrufe blockieren git-Aktionen nicht
                else:
                    with state.lock:
                        data = fn(params)
                self._send(200, json.dumps({"ok": True, "data": data}))
            except (gitops.GitError, GitHubError) as e:
                self._send(200, json.dumps({"ok": False, "error": str(e)}))
            except KeyError as e:
                self._send(200, json.dumps({"ok": False, "error": f"Parameter fehlt: {e}"}))
            except Exception as e:
                traceback.print_exc()
                self._send(200, json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}))

    return Handler


def serve(state: State, port=0):
    httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(state))
    return httpd
