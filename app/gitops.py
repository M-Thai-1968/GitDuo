"""Git-Operationen für das lokale Repository (Wrapper um die git-Kommandozeile)."""
from __future__ import annotations

import os
import re
import subprocess
import threading
from collections import deque
from datetime import datetime

LOG = deque(maxlen=400)          # Befehlsprotokoll für die Oberfläche
_LOG_LOCK = threading.Lock()
_FIELD = "\x1f"
_RECORD = "\x1e"

ASKPASS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "askpass.sh")


class GitError(Exception):
    pass


def _log(cmd, rc, out, err):
    with _LOG_LOCK:
        LOG.append({
            "time": datetime.now().strftime("%H:%M:%S"),
            "cmd": "git " + " ".join(cmd),
            "rc": rc,
            "out": (out or "")[-2000:],
            "err": (err or "")[-2000:],
        })


class Repo:
    def __init__(self, path: str, token_provider=None):
        self.path = os.path.abspath(os.path.expanduser(path))
        self.token_provider = token_provider
        if not os.path.isdir(self.path):
            raise GitError(f"Ordner existiert nicht: {self.path}")
        top = self._run(["rev-parse", "--show-toplevel"], log=False).strip()
        self.path = top

    # ------------------------------------------------------------------ basics
    def _env(self, network=False):
        env = dict(os.environ)
        env["GIT_TERMINAL_PROMPT"] = "0"
        env["LC_ALL"] = "C"
        if network and self.token_provider:
            tok = self.token_provider()
            if tok:
                env["GIT_ASKPASS"] = ASKPASS
                env["GITDUO_TOKEN"] = tok
        return env

    def _run(self, args, input_text=None, log=True, network=False, check=True, cwd=None):
        base = ["-c", "core.quotepath=off", "-c", "color.ui=false"]
        try:
            p = subprocess.run(
                ["git"] + base + list(args), cwd=cwd or self.path, input=input_text,
                capture_output=True, text=True, env=self._env(network),
                timeout=300, errors="replace")
        except FileNotFoundError:
            raise GitError("git ist nicht installiert (sudo apt install git)")
        except subprocess.TimeoutExpired:
            raise GitError("Zeitüberschreitung bei: git " + " ".join(args))
        if log:
            _log(list(args), p.returncode, p.stdout, p.stderr)
        if check and p.returncode != 0:
            raise GitError((p.stderr or p.stdout or "git-Fehler").strip())
        return p.stdout

    def run_raw(self, args, network=False):
        """Freier git-Befehl aus der Konsole der Oberfläche."""
        p = subprocess.run(["git"] + args, cwd=self.path, capture_output=True, text=True,
                           env=self._env(network), timeout=300, errors="replace")
        _log(args, p.returncode, p.stdout, p.stderr)
        return {"rc": p.returncode, "out": p.stdout, "err": p.stderr}

    # ------------------------------------------------------------------ status
    def info(self):
        branch = self._run(["rev-parse", "--abbrev-ref", "HEAD"], log=False, check=False).strip()
        head = self._run(["rev-parse", "--short", "HEAD"], log=False, check=False).strip()
        upstream = self._run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
                             log=False, check=False).strip()
        ahead = behind = 0
        if upstream and "fatal" not in upstream:
            cnt = self._run(["rev-list", "--left-right", "--count", "HEAD...@{u}"],
                            log=False, check=False).split()
            if len(cnt) == 2:
                ahead, behind = int(cnt[0]), int(cnt[1])
        else:
            upstream = ""
        remotes = self.remotes()
        gh = None
        for r in remotes:
            m = re.search(r"github\.com[:/]([^/]+)/(.+?)(?:\.git)?/?$", r["url"])
            if m:
                gh = {"remote": r["name"], "owner": m.group(1), "repo": m.group(2)}
                if r["name"] == "origin":
                    break
        gitdir = self._run(["rev-parse", "--git-dir"], log=False).strip()
        gitdir = os.path.join(self.path, gitdir) if not os.path.isabs(gitdir) else gitdir
        state = ""
        for f, s in (("MERGE_HEAD", "merge"), ("REBASE_HEAD", "rebase"),
                     ("CHERRY_PICK_HEAD", "cherry-pick"), ("REVERT_HEAD", "revert")):
            if os.path.exists(os.path.join(gitdir, f)):
                state = s
        if os.path.isdir(os.path.join(gitdir, "rebase-merge")) or os.path.isdir(os.path.join(gitdir, "rebase-apply")):
            state = "rebase"
        return {"path": self.path, "name": os.path.basename(self.path), "branch": branch,
                "head": head, "upstream": upstream, "ahead": ahead, "behind": behind,
                "remotes": remotes, "github": gh, "state": state}

    def status(self):
        out = self._run(["status", "--porcelain=v1", "-z", "--untracked-files=all"], log=False)
        staged, unstaged, conflicts = [], [], []
        parts = out.split("\0")
        i = 0
        while i < len(parts):
            entry = parts[i]
            i += 1
            if len(entry) < 4:
                continue
            x, y, path = entry[0], entry[1], entry[3:]
            orig = None
            if x in "RC":
                orig = parts[i]
                i += 1
            if (x, y) in (("D", "D"), ("A", "U"), ("U", "D"), ("U", "A"), ("D", "U"), ("A", "A"), ("U", "U")):
                conflicts.append({"path": path, "code": x + y})
                continue
            if x == "?":
                unstaged.append({"path": path, "code": "?"})
                continue
            if x != " ":
                staged.append({"path": path, "code": x, "orig": orig})
            if y != " ":
                unstaged.append({"path": path, "code": y})
        return {"staged": staged, "unstaged": unstaged, "conflicts": conflicts}

    # ------------------------------------------------------------------ graph
    def graph(self, limit=400, all_refs=True, search=""):
        fmt = _FIELD.join(["%H", "%P", "%an", "%ae", "%at", "%s", "%D"]) + _RECORD
        args = ["log", "--topo-order", f"--max-count={int(limit)}", f"--format={fmt}"]
        if all_refs:
            args += ["--exclude=refs/stash", "--all"]
        if search:
            args += ["-i", f"--grep={search}"]
        out = self._run(args, log=False, check=False)
        commits = []
        for rec in out.split(_RECORD):
            rec = rec.strip("\n")
            if not rec:
                continue
            f = rec.split(_FIELD)
            if len(f) < 7:
                continue
            refs = [r.strip() for r in f[6].split(",") if r.strip()]
            commits.append({"sha": f[0], "parents": f[1].split() if f[1] else [],
                            "author": f[2], "email": f[3], "time": int(f[4] or 0),
                            "subject": f[5], "refs": refs})
        return self._layout(commits)

    @staticmethod
    def _layout(commits):
        """Spur-Berechnung (Lanes) für den Commit-Graphen."""
        lanes = []           # pro Spalte: erwarteter Commit-Hash oder None
        colors = []
        next_color = [0]
        known = {c["sha"] for c in commits}

        def new_color():
            next_color[0] += 1
            return (next_color[0] - 1) % 8

        for c in commits:
            sha = c["sha"]
            before = list(lanes)
            before_colors = list(colors)
            hits = [i for i, h in enumerate(lanes) if h == sha]
            if hits:
                col = hits[0]
            else:
                col = lanes.index(None) if None in lanes else len(lanes)
                if col == len(lanes):
                    lanes.append(None)
                    colors.append(new_color())
                else:
                    colors[col] = new_color()
            color = colors[col]
            for i in hits[1:]:
                lanes[i] = None
            parents = [p for p in c["parents"] if p in known]
            outs = []
            if parents:
                lanes[col] = parents[0]
                outs.append(col)
                for p in parents[1:]:
                    if p in lanes:
                        outs.append(lanes.index(p))
                    else:
                        k = lanes.index(None) if None in lanes else len(lanes)
                        if k == len(lanes):
                            lanes.append(p)
                            colors.append(new_color())
                        else:
                            lanes[k] = p
                            colors[k] = new_color()
                        outs.append(k)
            else:
                lanes[col] = None
            while lanes and lanes[-1] is None:
                lanes.pop()
                colors.pop()
            c["col"] = col
            c["color"] = color
            c["into"] = hits
            c["through"] = [i for i, h in enumerate(before) if h is not None and h != sha]
            c["through_colors"] = [before_colors[i] for i in c["through"]]
            c["outs"] = outs
            c["out_colors"] = [colors[k] if k < len(colors) else color for k in outs]
            c["width"] = max(len(before), len(lanes), col + 1)
        return commits

    def commit_details(self, sha):
        fmt = _FIELD.join(["%H", "%P", "%an", "%ae", "%at", "%cn", "%ct", "%B"])
        out = self._run(["show", "-s", f"--format={fmt}", sha], log=False)
        f = out.split(_FIELD)
        files = []
        parents = f[1].split()
        if parents:
            ns = self._run(["diff", "--name-status", "-M", parents[0], sha], log=False, check=False)
        else:
            ns = self._run(["show", "--format=", "--name-status", sha], log=False, check=False)
        for line in ns.splitlines():
            p = line.split("\t")
            if len(p) >= 2:
                files.append({"code": p[0][0], "path": p[-1], "orig": p[1] if len(p) == 3 else None})
        stat = self._run(["show", "--format=", "--shortstat", sha], log=False, check=False).strip()
        return {"sha": f[0], "parents": parents, "author": f[2], "email": f[3],
                "time": int(f[4]), "committer": f[5], "ctime": int(f[6]),
                "message": f[7].strip(), "files": files, "stat": stat}

    # ------------------------------------------------------------------ diffs
    def diff_file(self, path, staged=False, sha=None, untracked=False):
        if sha:
            parents = self._run(["rev-list", "--parents", "-n", "1", sha], log=False).split()[1:]
            if parents:
                return self._run(["diff", parents[0], sha, "--", path], log=False, check=False)
            return self._run(["show", "--format=", sha, "--", path], log=False, check=False)
        if untracked:
            return self._run(["diff", "--no-index", "--", "/dev/null", path], log=False, check=False)
        args = ["diff"] + (["--cached"] if staged else []) + ["--", path]
        return self._run(args, log=False, check=False)

    def diff_refs(self, a, b):
        out = self._run(["diff", "--name-status", "-M", a, b], log=False, check=False)
        files = []
        for line in out.splitlines():
            p = line.split("\t")
            if len(p) >= 2:
                files.append({"code": p[0][0], "path": p[-1]})
        return files

    def show_file(self, ref, path):
        if ref in ("", "WORKTREE"):
            fp = os.path.join(self.path, path)
            if not os.path.isfile(fp):
                return None
            with open(fp, "r", errors="replace") as fh:
                return fh.read()
        p = subprocess.run(["git", "show", f"{ref}:{path}"], cwd=self.path, capture_output=True,
                           text=True, errors="replace")
        return p.stdout if p.returncode == 0 else None

    # ------------------------------------------------------------------ staging
    def stage(self, paths):
        self._run(["add", "-A", "--"] + paths)

    def stage_all(self):
        self._run(["add", "-A"])

    def unstage(self, paths):
        has_head = self._run(["rev-parse", "--verify", "HEAD"], log=False, check=False).strip()
        if has_head:
            self._run(["reset", "-q", "HEAD", "--"] + paths)
        else:
            self._run(["rm", "--cached", "-q", "--"] + paths)

    def unstage_all(self):
        self._run(["reset", "-q"], check=False)

    def discard(self, paths, untracked=False):
        if untracked:
            for p in paths:
                fp = os.path.join(self.path, p)
                if os.path.isfile(fp) and os.path.realpath(fp).startswith(self.path):
                    os.remove(fp)
            _log(["clean (untracked)"] + paths, 0, "", "")
        else:
            self._run(["checkout", "--"] + paths)

    @staticmethod
    def split_hunks(diff_text):
        lines = diff_text.splitlines(keepends=True)
        header, hunks, cur = [], [], None
        for ln in lines:
            if ln.startswith("@@"):
                cur = [ln]
                hunks.append(cur)
            elif cur is None:
                header.append(ln)
            else:
                cur.append(ln)
        return "".join(header), ["".join(h) for h in hunks]

    def apply_hunk(self, path, index, mode):
        """mode: stage | unstage | discard"""
        staged = mode == "unstage"
        diff = self.diff_file(path, staged=staged)
        header, hunks = self.split_hunks(diff)
        if index < 0 or index >= len(hunks):
            raise GitError("Hunk nicht gefunden – bitte Ansicht aktualisieren")
        patch = header + hunks[index]
        if not patch.endswith("\n"):
            patch += "\n"
        args = {"stage": ["apply", "--cached", "--recount", "-"],
                "unstage": ["apply", "--cached", "-R", "--recount", "-"],
                "discard": ["apply", "-R", "--recount", "-"]}[mode]
        self._run(args, input_text=patch)

    def commit(self, message, amend=False):
        if not message.strip() and not amend:
            raise GitError("Bitte eine Commit-Nachricht eingeben")
        args = ["commit", "-m", message] if message.strip() else ["commit", "--no-edit"]
        if amend:
            args.append("--amend")
        return self._run(args)

    def last_message(self):
        return self._run(["log", "-1", "--format=%B"], log=False, check=False).strip()

    # ------------------------------------------------------------------ branches / tags
    def branches(self):
        fmt = _FIELD.join(["%(refname)", "%(refname:short)", "%(objectname:short)", "%(upstream:short)",
                           "%(upstream:track)", "%(HEAD)", "%(committerdate:unix)", "%(contents:subject)"])
        out = self._run(["for-each-ref", f"--format={fmt}", "refs/heads", "refs/remotes"], log=False)
        local, remote = [], []
        for line in out.splitlines():
            f = line.split(_FIELD)
            if len(f) < 8:
                continue
            item = {"ref": f[0], "name": f[1], "sha": f[2], "upstream": f[3], "track": f[4],
                    "current": f[5] == "*", "time": int(f[6] or 0), "subject": f[7]}
            if f[0].startswith("refs/heads/"):
                local.append(item)
            elif not f[0].endswith("/HEAD"):
                remote.append(item)
        return {"local": local, "remote": remote}

    def tags(self):
        fmt = _FIELD.join(["%(refname:short)", "%(objectname:short)", "%(*objectname:short)",
                           "%(creatordate:unix)", "%(contents:subject)"])
        out = self._run(["for-each-ref", "--sort=-creatordate", f"--format={fmt}", "refs/tags"], log=False)
        res = []
        for line in out.splitlines():
            f = line.split(_FIELD)
            if len(f) >= 5:
                res.append({"name": f[0], "sha": f[2] or f[1], "time": int(f[3] or 0), "subject": f[4]})
        return res

    def checkout(self, name, create=False, start=None, track=None):
        if track:
            local = track.split("/", 1)[1]
            exists = self._run(["rev-parse", "--verify", "--quiet", f"refs/heads/{local}"], log=False, check=False).strip()
            if exists:
                return self._run(["checkout", local])
            return self._run(["checkout", "-b", local, "--track", track])
        args = ["checkout"] + (["-b", name] if create else [name])
        if create and start:
            args.append(start)
        return self._run(args)

    def create_branch(self, name, start=None, checkout=False):
        if checkout:
            return self.checkout(name, create=True, start=start)
        return self._run(["branch", name] + ([start] if start else []))

    def delete_branch(self, name, force=False):
        return self._run(["branch", "-D" if force else "-d", name])

    def rename_branch(self, old, new):
        return self._run(["branch", "-m", old, new])

    def merge(self, name, no_ff=False, squash=False):
        args = ["merge"]
        if no_ff:
            args.append("--no-ff")
        if squash:
            args.append("--squash")
        args.append(name)
        return self._run(args)

    def rebase(self, onto):
        return self._run(["rebase", onto])

    def abort(self, what):
        return self._run([what, "--abort"])

    def continue_op(self, what):
        env_editor = ["-c", "core.editor=true"]
        return self._run(env_editor + [what, "--continue"])

    def create_tag(self, name, sha=None, message=""):
        args = ["tag"] + (["-a", name, "-m", message] if message else [name])
        if sha:
            args.append(sha)
        return self._run(args)

    def delete_tag(self, name):
        return self._run(["tag", "-d", name])

    def _is_merge(self, sha):
        return len(self._run(["rev-list", "--parents", "-n", "1", sha], log=False).split()) > 2

    def cherry_pick(self, sha):
        return self._run(["cherry-pick"] + (["-m", "1"] if self._is_merge(sha) else []) + [sha])

    def revert(self, sha):
        # Merge-Commits werden gegenüber dem ersten Elternteil (Hauptlinie) rückgängig gemacht
        return self._run(["revert", "--no-edit"] + (["-m", "1"] if self._is_merge(sha) else []) + [sha])

    def reset(self, sha, mode="mixed"):
        if mode not in ("soft", "mixed", "hard"):
            raise GitError("Ungültiger Reset-Modus")
        return self._run(["reset", f"--{mode}", sha])

    # ------------------------------------------------------------------ stash
    def stashes(self):
        fmt = _FIELD.join(["%gd", "%H", "%at", "%gs"])
        out = self._run(["stash", "list", f"--format={fmt}"], log=False, check=False)
        res = []
        for line in out.splitlines():
            f = line.split(_FIELD)
            if len(f) >= 4:
                res.append({"ref": f[0], "sha": f[1], "time": int(f[2] or 0), "message": f[3]})
        return res

    def stash_save(self, message="", untracked=True):
        args = ["stash", "push"]
        if untracked:
            args.append("-u")
        if message:
            args += ["-m", message]
        return self._run(args)

    def stash_action(self, action, ref):
        if action not in ("apply", "pop", "drop"):
            raise GitError("Ungültige Stash-Aktion")
        return self._run(["stash", action, ref])

    def stash_diff(self, ref):
        return self._run(["stash", "show", "-p", "--include-untracked", ref], log=False, check=False) or \
            self._run(["stash", "show", "-p", ref], log=False, check=False)

    # ------------------------------------------------------------------ remotes
    def remotes(self):
        # Rohwerte aus der Konfiguration (ohne url.insteadOf-Umschreibung, damit set-url das Protokoll behält)
        out = self._run(["config", "--get-regexp", r"^remote\..*\.url$"], log=False, check=False)
        res = []
        for line in out.splitlines():
            key, _, url = line.partition(" ")
            name = key[len("remote."):-len(".url")]
            if name and name not in [r["name"] for r in res]:
                res.append({"name": name, "url": url.strip()})
        order = self._run(["remote"], log=False, check=False).split()
        res.sort(key=lambda r: order.index(r["name"]) if r["name"] in order else 999)
        return res

    def add_remote(self, name, url):
        return self._run(["remote", "add", name, url])

    def set_remote_url(self, name, url):
        return self._run(["remote", "set-url", name, url])

    def remove_remote(self, name):
        return self._run(["remote", "remove", name])

    def fetch(self, remote=None, prune=True):
        args = ["fetch"] + (["--prune"] if prune else []) + ([remote] if remote else ["--all"])
        return self._run(args, network=True)

    def pull(self, rebase=False):
        return self._run(["pull"] + (["--rebase"] if rebase else ["--no-rebase"]), network=True)

    def push(self, remote="origin", branch=None, force=False, set_upstream=False, tags=False):
        args = ["push"]
        if force:
            args.append("--force-with-lease")
        if set_upstream:
            args.append("-u")
        if tags:
            args += [remote, "--tags"]
        else:
            args.append(remote)
            if branch:
                args.append(branch)
        return self._run(args, network=True)

    def push_tag(self, name, remote="origin"):
        return self._run(["push", remote, f"refs/tags/{name}"], network=True)

    def delete_remote_branch(self, remote, branch):
        return self._run(["push", remote, "--delete", branch], network=True)

    # ------------------------------------------------------------------ conflicts
    def resolve(self, path, side):
        if side in ("ours", "theirs"):
            self._run(["checkout", f"--{side}", "--", path])
        self._run(["add", "--", path])

    # ------------------------------------------------------------------ files
    def files(self, ref="HEAD"):
        if ref == "WORKTREE":
            out = self._run(["ls-files", "-co", "--exclude-standard"], log=False, check=False)
        else:
            out = self._run(["ls-tree", "-r", "--name-only", ref], log=False, check=False)
        return sorted(set(out.splitlines()))

    def file_history(self, path, limit=100):
        fmt = _FIELD.join(["%H", "%an", "%at", "%s"])
        out = self._run(["log", "--follow", f"--max-count={limit}", f"--format={fmt}", "--", path], log=False, check=False)
        res = []
        for line in out.splitlines():
            f = line.split(_FIELD)
            if len(f) >= 4:
                res.append({"sha": f[0], "author": f[1], "time": int(f[2]), "subject": f[3]})
        return res

    def blame(self, path):
        out = self._run(["blame", "--line-porcelain", "--", path], log=False, check=False)
        rows, cur = [], {}
        for line in out.splitlines():
            if re.match(r"^[0-9a-f]{40} ", line):
                cur = {"sha": line[:40]}
            elif line.startswith("author "):
                cur["author"] = line[7:]
            elif line.startswith("author-time "):
                cur["time"] = int(line[12:])
            elif line.startswith("\t"):
                cur["line"] = line[1:]
                rows.append(dict(cur))
        return rows


def clone(url, target_dir, token=None):
    os.makedirs(os.path.dirname(os.path.abspath(target_dir)) or ".", exist_ok=True)
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    if token:
        env["GIT_ASKPASS"] = ASKPASS
        env["GITDUO_TOKEN"] = token
    p = subprocess.run(["git", "clone", url, target_dir], capture_output=True, text=True,
                       env=env, timeout=1800, errors="replace")
    _log(["clone", url, target_dir], p.returncode, p.stdout, p.stderr)
    if p.returncode != 0:
        raise GitError(p.stderr.strip() or "Klonen fehlgeschlagen")
    return target_dir


def init(path):
    os.makedirs(path, exist_ok=True)
    p = subprocess.run(["git", "init", "-b", "main", path], capture_output=True, text=True)
    if p.returncode != 0:
        p = subprocess.run(["git", "init", path], capture_output=True, text=True)
    _log(["init", path], p.returncode, p.stdout, p.stderr)
    if p.returncode != 0:
        raise GitError(p.stderr.strip())
    return path
