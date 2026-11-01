"""Passwortgeschützte, verschlüsselte Infodatei mit den Kontodaten.

Verschlüsselung:
  * bevorzugt GnuPG, symmetrisch, AES-256, S2K mit SHA-512 und hoher Iterationszahl  (Endung .gpg)
    -> notfalls ohne GitDuo lesbar mit:  gpg -d Datei.gpg
  * Rückfall: OpenSSL AES-256-CBC mit PBKDF2 (600 000 Iterationen)                  (Endung .enc)
    -> notfalls lesbar mit:  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in Datei.enc

Sicherheit: Der Klartext wird nie auf die Festplatte geschrieben – er geht per Pipe direkt an gpg/openssl,
ebenso das Passwort (eigener Dateideskriptor, nicht in der Prozessliste sichtbar). Die Datei bekommt Rechte 600.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import datetime

from .gitops import GitError

FORMAT = "gitduo-kontodaten"
VERSION = 1
MIN_PASSWORD = 10


def backend():
    if shutil.which("gpg"):
        return "gpg"
    if shutil.which("openssl"):
        return "openssl"
    return None


def default_dir():
    home = os.path.expanduser("~")
    for d in ("Dokumente", "Documents"):
        if os.path.isdir(os.path.join(home, d)):
            return os.path.join(home, d)
    return home


def default_name(username):
    safe = "".join(c for c in (username or "konto") if c.isalnum() or c in "-_") or "konto"
    ext = ".gpg" if backend() == "gpg" else ".enc"
    return f"GitHub-Konto_{safe}{ext}"


def _run_with_pass(cmd_builder, password, data: bytes):
    """Startet gpg/openssl; Passwort über eigene Pipe, Daten über stdin."""
    r, w = os.pipe()
    try:
        cmd = cmd_builder(r)
        os.write(w, (password + "\n").encode())
        os.close(w)
        w = None
        p = subprocess.run(cmd, input=data, capture_output=True, pass_fds=(r,), timeout=120)
        return p
    finally:
        os.close(r)
        if w is not None:
            os.close(w)


def save(path, password, data: dict):
    path = os.path.abspath(os.path.expanduser(path))
    if len(password or "") < MIN_PASSWORD:
        raise GitError(f"Das Passwort muss mindestens {MIN_PASSWORD} Zeichen haben")
    be = backend()
    if not be:
        raise GitError("Weder gpg noch openssl gefunden (sudo apt install gnupg)")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    payload = dict(data)
    payload["_format"] = FORMAT
    payload["_version"] = VERSION
    payload["_gespeichert"] = datetime.now().isoformat(timespec="seconds")
    plain = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    tmp = path + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    if be == "gpg":
        p = _run_with_pass(lambda fd: ["gpg", "--batch", "--yes", "--quiet", "--no-symkey-cache", "--pinentry-mode", "loopback",
                                       "--passphrase-fd", str(fd), "--symmetric", "--cipher-algo", "AES256",
                                       "--s2k-mode", "3", "--s2k-digest-algo", "SHA512", "--s2k-count", "65011712",
                                       "--compress-algo", "none", "-o", tmp], password, plain)
    else:
        p = _run_with_pass(lambda fd: ["openssl", "enc", "-aes-256-cbc", "-salt", "-pbkdf2", "-iter", "600000", "-md", "sha256",
                                       "-pass", f"fd:{fd}", "-out", tmp], password, plain)
    if p.returncode != 0 or not os.path.exists(tmp):
        if os.path.exists(tmp):
            os.remove(tmp)
        raise GitError("Verschlüsselung fehlgeschlagen: " + p.stderr.decode(errors="replace").strip())
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
    return {"path": path, "backend": be, "size": os.path.getsize(path), "saved": payload["_gespeichert"]}


def _detect(path):
    with open(path, "rb") as fh:
        head = fh.read(16)
    if head.startswith(b"Salted__"):
        return "openssl"
    return "gpg"


def load(path, password):
    path = os.path.abspath(os.path.expanduser(path))
    if not os.path.isfile(path):
        raise GitError(f"Datei nicht gefunden: {path}")
    kind = _detect(path)
    if not shutil.which(kind):
        raise GitError(f"Zum Öffnen wird {kind} benötigt")
    if kind == "gpg":
        p = _run_with_pass(lambda fd: ["gpg", "--batch", "--quiet", "--no-symkey-cache", "--pinentry-mode", "loopback",
                                       "--passphrase-fd", str(fd), "--decrypt", path], password, b"")
    else:
        p = _run_with_pass(lambda fd: ["openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-md", "sha256",
                                       "-pass", f"fd:{fd}", "-in", path], password, b"")
    if p.returncode != 0:
        raise GitError("Falsches Passwort oder Datei beschädigt")
    try:
        data = json.loads(p.stdout.decode("utf-8"))
    except Exception:
        raise GitError("Datei ist entschlüsselt, aber keine GitDuo-Kontodatei")
    if data.get("_format") != FORMAT:
        raise GitError("Keine GitDuo-Kontodatei")
    return {"path": path, "backend": kind, "data": data}
