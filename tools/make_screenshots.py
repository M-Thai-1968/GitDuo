#!/usr/bin/env python3
"""Erzeugt die Handbuch-Screenshots automatisch (Demo-Modus + Headless-Chrome).

Aufruf:  python3 tools/make_screenshots.py
Benötigt google-chrome oder chromium.
"""
import os
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "screenshots")
SHOTS = ["uebersicht", "commit", "kontextmenue", "aenderungen", "branches", "stash", "dateien", "blame",
         "abgleich", "ghcommits", "issues", "pulls", "releases", "actions", "verbinden", "klonen",
         "neuerbranch", "mergen", "neuerpr", "neuesrepo", "push", "protokoll", "hell", "englisch", "konflikt",
         "konto1", "konto1b", "konto2", "konto3", "konto4", "konto5", "konto6", "konto7",
         "konto7a", "konto8", "konto9", "konto10",
         "repomenue", "repobearbeiten", "repoloeschen", "repoliste"]
PORT = 8799


def main():
    chrome = next((shutil.which(b) for b in ("google-chrome", "chromium", "chromium-browser") if shutil.which(b)), None)
    if not chrome:
        sys.exit("Chrome/Chromium nicht gefunden")
    os.makedirs(OUT, exist_ok=True)
    only = sys.argv[1:] or SHOTS
    srv = subprocess.Popen([sys.executable, os.path.join(ROOT, "start.py"), "--demo", "--no-browser", "--port", str(PORT)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2.5)
    try:
        for i, name in enumerate(SHOTS, 1):
            if name not in only:
                continue
            target = os.path.join(OUT, f"{i:02d}_{name}.png")
            subprocess.run([chrome, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                            "--window-size=1600,950", "--virtual-time-budget=9000",
                            f"--screenshot={target}", f"http://127.0.0.1:{PORT}/?shot={name}"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
            print("✔", os.path.basename(target))
    finally:
        srv.terminate()


if __name__ == "__main__":
    main()
