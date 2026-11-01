"""Schlanker GitHub-REST-Client (nur Standardbibliothek)."""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.github.com"


class GitHubError(Exception):
    pass


class GitHub:
    def __init__(self, token: str):
        self.token = token.strip()

    # ------------------------------------------------------------------ core
    def _req(self, method, path, params=None, body=None, raw=False):
        url = path if path.startswith("http") else API + path
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(
                {k: v for k, v in params.items() if v not in (None, "")})
        if isinstance(body, dict):
            body = {k: v for k, v in body.items() if v is not None}
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("X-GitHub-Api-Version", "2022-11-28")
        req.add_header("User-Agent", "GitDuo")
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                payload = r.read()
                if raw:
                    return payload
                return json.loads(payload) if payload else {}
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read()).get("message", "")
            except Exception:
                msg = ""
            hint = {401: "Token ungültig oder abgelaufen",
                    403: "Keine Berechtigung (Token-Rechte/Scopes prüfen) oder Rate-Limit erreicht",
                    404: "Nicht gefunden (oder keine Berechtigung)",
                    422: "Ungültige Eingabe"}.get(e.code, "")
            raise GitHubError(f"GitHub {e.code}: {msg or hint} {('– ' + hint) if msg and hint else ''}".strip())
        except urllib.error.URLError as e:
            raise GitHubError(f"Keine Verbindung zu GitHub: {e.reason}")

    def _pages(self, path, params=None, max_pages=5):
        params = dict(params or {})
        params.setdefault("per_page", 100)
        out = []
        for page in range(1, max_pages + 1):
            params["page"] = page
            chunk = self._req("GET", path, params)
            if isinstance(chunk, dict):          # z.B. {"workflow_runs": [...]}
                return chunk
            out.extend(chunk)
            if len(chunk) < params["per_page"]:
                break
        return out

    # ------------------------------------------------------------------ user / repos
    def user(self):
        return self._req("GET", "/user")

    def user_exists(self, name):
        """Öffentliche Abfrage (ohne Token möglich): True = Name vergeben, False = frei."""
        try:
            self._req("GET", f"/users/{urllib.parse.quote(name)}")
            return True
        except GitHubError as e:
            if str(e).startswith("GitHub 404"):
                return False
            raise

    def ssh_keys(self):
        return self._req("GET", "/user/keys")

    def add_ssh_key(self, title, key):
        return self._req("POST", "/user/keys", body={"title": title, "key": key})

    def repos(self):
        return self._pages("/user/repos", {"sort": "updated",
                                           "affiliation": "owner,collaborator,organization_member"})

    def repo(self, o, r):
        return self._req("GET", f"/repos/{o}/{r}")

    def create_repo(self, name, description="", private=True, auto_init=True):
        return self._req("POST", "/user/repos", body={"name": name, "description": description,
                                                      "private": private, "auto_init": auto_init})

    def update_repo(self, o, r, **fields):
        """Umbenennen / Beschreibung / Homepage / Sichtbarkeit / Archivieren / Standard-Branch."""
        allowed = ("name", "description", "homepage", "private", "archived", "default_branch", "has_issues", "has_wiki")
        body = {k: v for k, v in fields.items() if k in allowed and v is not None}
        return self._req("PATCH", f"/repos/{o}/{r}", body=body)

    def set_topics(self, o, r, names):
        return self._req("PUT", f"/repos/{o}/{r}/topics", body={"names": names})

    def delete_repo(self, o, r):
        """Endgültig löschen – benötigt den Token-Scope delete_repo."""
        return self._req("DELETE", f"/repos/{o}/{r}")

    def branches(self, o, r):
        return self._pages(f"/repos/{o}/{r}/branches")

    def contents(self, o, r, path="", ref=None):
        path = urllib.parse.quote(path.strip("/"))
        res = self._req("GET", f"/repos/{o}/{r}/contents/{path}", {"ref": ref})
        if isinstance(res, dict) and res.get("type") == "file":
            text = None
            if res.get("encoding") == "base64" and res.get("content"):
                raw = base64.b64decode(res["content"])
                try:
                    text = raw.decode("utf-8")
                except UnicodeDecodeError:
                    text = None
            elif res.get("download_url"):
                try:
                    text = self._req("GET", res["download_url"], raw=True).decode("utf-8")
                except Exception:
                    text = None
            return {"type": "file", "path": res.get("path"), "size": res.get("size"),
                    "sha": res.get("sha"), "html_url": res.get("html_url"), "text": text}
        items = [{"name": i["name"], "path": i["path"], "type": i["type"], "size": i.get("size", 0)}
                 for i in res]
        items.sort(key=lambda i: (i["type"] != "dir", i["name"].lower()))
        return {"type": "dir", "items": items}

    def commits(self, o, r, sha=None, per_page=60):
        return self._req("GET", f"/repos/{o}/{r}/commits", {"sha": sha, "per_page": per_page})

    def commit(self, o, r, sha):
        return self._req("GET", f"/repos/{o}/{r}/commits/{sha}")

    def compare(self, o, r, base, head):
        return self._req("GET", f"/repos/{o}/{r}/compare/{urllib.parse.quote(base)}...{urllib.parse.quote(head)}")

    # ------------------------------------------------------------------ issues
    def issues(self, o, r, state="open"):
        items = self._pages(f"/repos/{o}/{r}/issues", {"state": state}, max_pages=3)
        return [i for i in items if "pull_request" not in i]

    def create_issue(self, o, r, title, body="", labels=None):
        return self._req("POST", f"/repos/{o}/{r}/issues",
                         body={"title": title, "body": body, "labels": labels or []})

    def set_issue_state(self, o, r, number, state):
        return self._req("PATCH", f"/repos/{o}/{r}/issues/{number}", body={"state": state})

    def comments(self, o, r, number):
        return self._req("GET", f"/repos/{o}/{r}/issues/{number}/comments", {"per_page": 100})

    def add_comment(self, o, r, number, body):
        return self._req("POST", f"/repos/{o}/{r}/issues/{number}/comments", body={"body": body})

    # ------------------------------------------------------------------ pull requests
    def pulls(self, o, r, state="open"):
        return self._pages(f"/repos/{o}/{r}/pulls", {"state": state}, max_pages=3)

    def create_pull(self, o, r, title, head, base, body="", draft=False):
        return self._req("POST", f"/repos/{o}/{r}/pulls",
                         body={"title": title, "head": head, "base": base, "body": body, "draft": draft})

    def pull_files(self, o, r, number):
        return self._req("GET", f"/repos/{o}/{r}/pulls/{number}/files", {"per_page": 100})

    def merge_pull(self, o, r, number, method="merge"):
        return self._req("PUT", f"/repos/{o}/{r}/pulls/{number}/merge", body={"merge_method": method})

    # ------------------------------------------------------------------ releases / actions
    def releases(self, o, r):
        return self._req("GET", f"/repos/{o}/{r}/releases", {"per_page": 30})

    def create_release(self, o, r, tag, name="", body="", target=None, draft=False, prerelease=False):
        return self._req("POST", f"/repos/{o}/{r}/releases",
                         body={"tag_name": tag, "name": name or tag, "body": body,
                               "target_commitish": target, "draft": draft, "prerelease": prerelease})

    def runs(self, o, r):
        res = self._req("GET", f"/repos/{o}/{r}/actions/runs", {"per_page": 25})
        return res.get("workflow_runs", [])
