"""Hilfsfunktionen für den Assistenten "Neues GitHub-Konto einrichten".

Hinweis: GitHub bietet keine API zum Anlegen von Konten. Registrierung, Sicherheitsrätsel und
E-Mail-Bestätigung erledigt die Person selbst im Browser – dieses Modul übernimmt alles davor und danach.
"""
from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess

from .gitops import GitError

ALLOWED_URLS = ("https://github.com/", "https://docs.github.com/")
USERNAME_RE = re.compile(r"^(?!-)(?!.*--)[A-Za-z0-9-]{1,39}(?<!-)$")


def check_username_format(name: str):
    """Prüft die GitHub-Regeln für Benutzernamen. Liefert eine Liste von Problemen (leer = ok)."""
    problems = []
    if not name:
        return ["Bitte einen Benutzernamen eingeben"]
    if len(name) > 39:
        problems.append("höchstens 39 Zeichen")
    if re.search(r"[^A-Za-z0-9-]", name):
        problems.append("nur Buchstaben a–z, Ziffern und Bindestrich erlaubt")
    if name.startswith("-") or name.endswith("-"):
        problems.append("darf nicht mit Bindestrich beginnen oder enden")
    if "--" in name:
        problems.append("keine zwei Bindestriche hintereinander")
    return problems


def open_url(url: str, demo=False):
    if not url.startswith(ALLOWED_URLS):
        raise GitError("Nur GitHub-Adressen können geöffnet werden")
    if demo:
        return {"opened": False, "demo": True, "url": url}
    opener = shutil.which("xdg-open")
    if not opener:
        return {"opened": False, "url": url}
    subprocess.Popen([opener, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"opened": True, "url": url}


def token_url(scopes=("repo", "workflow", "read:org", "admin:public_key", "delete_repo")):
    desc = f"GitDuo ({socket.gethostname()})"
    from urllib.parse import quote
    return f"https://github.com/settings/tokens/new?scopes={','.join(scopes)}&description={quote(desc)}"


# ------------------------------------------------------------------ git-Identität
def _git_global(*args):
    p = subprocess.run(["git", "config", "--global", *args], capture_output=True, text=True)
    return p.returncode, p.stdout.strip(), p.stderr.strip()


def get_identity():
    return {"name": _git_global("user.name")[1], "email": _git_global("user.email")[1],
            "default_branch": _git_global("init.defaultBranch")[1]}


def set_identity(name: str, email: str, default_branch: str = "main"):
    if not name.strip() or not email.strip() or "@" not in email:
        raise GitError("Bitte Name und gültige E-Mail-Adresse angeben")
    for k, v in (("user.name", name.strip()), ("user.email", email.strip()),
                 ("init.defaultBranch", (default_branch or "main").strip())):
        rc, _, err = _git_global(k, v)
        if rc:
            raise GitError(err or f"git config {k} fehlgeschlagen")
    return get_identity()


# ------------------------------------------------------------------ SSH
def ssh_status(ssh_dir: str):
    pub = os.path.join(ssh_dir, "id_ed25519.pub")
    key = None
    if os.path.isfile(pub):
        with open(pub) as fh:
            key = fh.read().strip()
    else:
        for alt in ("id_ecdsa.pub", "id_rsa.pub"):
            p = os.path.join(ssh_dir, alt)
            if os.path.isfile(p):
                pub = p
                with open(p) as fh:
                    key = fh.read().strip()
                break
    return {"exists": key is not None, "path": pub if key else os.path.join(ssh_dir, "id_ed25519.pub"),
            "key": key, "ssh_keygen": bool(shutil.which("ssh-keygen")), "ssh": bool(shutil.which("ssh"))}


def ssh_keygen(ssh_dir: str, email: str, passphrase: str = ""):
    if not shutil.which("ssh-keygen"):
        raise GitError("ssh-keygen fehlt (sudo apt install openssh-client)")
    target = os.path.join(ssh_dir, "id_ed25519")
    if os.path.exists(target):
        raise GitError(f"Es gibt bereits einen Schlüssel: {target} – wird nicht überschrieben")
    os.makedirs(ssh_dir, mode=0o700, exist_ok=True)
    p = subprocess.run(["ssh-keygen", "-t", "ed25519", "-C", email or "gitduo", "-f", target, "-N", passphrase or ""],
                       capture_output=True, text=True)
    if p.returncode:
        raise GitError(p.stderr.strip() or "ssh-keygen fehlgeschlagen")
    return ssh_status(ssh_dir)


def ssh_test(ssh_dir: str, demo=False, demo_user="demo-user"):
    if demo:
        return {"ok": True, "message": f"Hi {demo_user}! You've successfully authenticated, but GitHub does not provide shell access. (Demo)"}
    if not shutil.which("ssh"):
        raise GitError("ssh fehlt (sudo apt install openssh-client)")
    key = os.path.join(ssh_dir, "id_ed25519")
    args = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10"]
    if os.path.exists(key):
        args += ["-i", key]
    p = subprocess.run(args + ["git@github.com"], capture_output=True, text=True, timeout=30)
    out = (p.stderr + p.stdout).strip()
    # GitHub antwortet bei Erfolg mit Exit-Code 1 und "Hi <name>! You've successfully authenticated"
    return {"ok": "successfully authenticated" in out, "message": out}
