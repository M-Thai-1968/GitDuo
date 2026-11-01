#!/usr/bin/env python3
"""GitDuo – Zwei-Fenster-Browser: lokales Git-Repository | GitHub-Konto.

Start:
    python3 start.py                 normaler Start, öffnet ein Programmfenster
    python3 start.py --demo          Demo mit Beispiel-Repository und simuliertem GitHub
    python3 start.py --repo PFAD     direkt ein Repository öffnen
    python3 start.py --port 8765     festen Port verwenden
    python3 start.py --no-browser    nur Server starten (Adresse wird angezeigt)
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app import gitops                       # noqa: E402
from app.server import Config, State, serve  # noqa: E402

APP_BROWSERS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
                "brave-browser", "microsoft-edge", "vivaldi"]


def open_window(url):
    """Öffnet die Oberfläche bevorzugt als eigenes App-Fenster (ohne Adressleiste)."""
    for b in APP_BROWSERS:
        exe = shutil.which(b)
        if exe:
            profile = os.path.join(os.path.expanduser("~"), ".config", "gitduo", "browser-profile")
            subprocess.Popen([exe, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1600,950",
                              "--no-first-run", "--no-default-browser-check"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return b
    webbrowser.open(url)
    return "Standardbrowser"


def main():
    ap = argparse.ArgumentParser(description="GitDuo – lokales Repository und GitHub nebeneinander")
    ap.add_argument("--demo", action="store_true", help="Demo-Modus mit Beispieldaten")
    ap.add_argument("--repo", help="Repository beim Start öffnen")
    ap.add_argument("--port", type=int, default=0, help="Port (Standard: frei wählen)")
    ap.add_argument("--no-browser", action="store_true", help="kein Fenster öffnen")
    ap.add_argument("--config", help="alternative Konfigurationsdatei")
    ap.add_argument("--keep-running", action="store_true", help="nicht beenden, wenn das Fenster geschlossen wird")
    a = ap.parse_args()

    if not shutil.which("git"):
        print("Fehler: git ist nicht installiert.  ->  sudo apt install git")
        sys.exit(1)

    demo = None
    if a.demo:
        from app.demo import FakeGitHub, create_demo
        base = os.path.join(tempfile.gettempdir(), "gitduo-demo")
        print("Erzeuge Demo-Repository unter", base, "...")
        work, origin = create_demo(base)
        demo = {"github": FakeGitHub(origin), "work": work}
        cfg = Config(os.path.join(base, "config.json"))
        cfg.data["clone_dir"] = os.path.join(base, "klone")
    else:
        cfg = Config(a.config) if a.config else Config()

    state = State(cfg, demo=demo)
    start_repo = a.repo or (demo["work"] if demo else cfg.data.get("last_repo"))
    if start_repo:
        try:
            state.repo = gitops.Repo(start_repo, token_provider=state.token)
            cfg.add_recent(state.repo.path)
        except gitops.GitError as e:
            print("Hinweis:", e)

    httpd = serve(state, a.port)
    url = f"http://127.0.0.1:{httpd.server_address[1]}/"
    print(f"GitDuo läuft: {url}")
    print("Beenden mit Strg+C")
    if not a.no_browser:
        threading.Timer(0.4, lambda: print("Fenster geöffnet mit:", open_window(url))).start()
    if not a.no_browser and not a.keep_running:
        def watchdog():
            import time
            while True:
                time.sleep(10)
                if state.last_seen and time.time() - state.last_seen > 90:
                    print("Fenster geschlossen – GitDuo wird beendet.")
                    httpd.shutdown()
                    return
        threading.Thread(target=watchdog, daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nBeendet.")


if __name__ == "__main__":
    main()
