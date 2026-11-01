# GitDuo

Zwei-Fenster-Browser für Git unter Linux Mint: **links das lokale Repository, rechts das GitHub-Konto.**

## Schnellstart

```bash
sudo apt install git          # falls noch nicht vorhanden
./install.sh                  # Starter im Menü (Entwicklung → GitDuo)
python3 start.py              # oder direkt starten
python3 start.py --demo       # Ausprobieren ohne GitHub-Token
```

Keine pip-Pakete nötig – nur Python 3 (bei Mint vorinstalliert) und git.
Mit Chrome/Chromium öffnet sich ein eigenes App-Fenster, sonst der Standardbrowser.

## Funktionen

**Lokal (links):** Commit-Graph aller Branches · Staging pro Datei und pro Hunk · Commit/Amend/Commit & Push ·
Branches (anlegen, auschecken, umbenennen, löschen, veröffentlichen) · Merge (FF/no-ff/squash) · Rebase ·
Cherry-Pick · Revert · Reset soft/mixed/hard · Tags · Stash · Konflikte lösen · Datei-Historie & Blame · Remotes

**GitHub (rechts):** Repositories (suchen, klonen, neu anlegen, umbenennen, Beschreibung/Themen/Sichtbarkeit ändern, archivieren, löschen) · Abgleich lokal ↔ GitHub mit Seite-an-Seite-Diff ·
Dateien & Commits je Branch · Issues · Pull Requests (anlegen, mergen, lokal auschecken) · Releases · Actions

**Konto-Assistent:** Neues GitHub-Konto einrichten – Benutzername prüfen, Registrierung (im Browser), 2FA, Token mit vorausgewählten Rechten, Git-Identität (noreply-Adresse), SSH-Schlüssel erzeugen/hochladen/testen, alle Kontodaten verschlüsselt in einer passwortgeschützten Infodatei sichern (GnuPG AES-256, Öffnen/Bearbeiten über 🔒), erstes Repository.

**Außerdem:** Befehlsprotokoll, git-Konsole, Hell/Dunkel, Deutsch/Englisch.

## Handbuch

`docs/Handbuch.html` (im Programm: **Hilfe** oder `F1`) bzw. `docs/Handbuch.pdf` – mit Screenshots aller Funktionen.
Screenshots neu erzeugen: `python3 tools/make_screenshots.py` (benötigt Chrome/Chromium).

## Struktur

```
start.py                 Start, Optionen (--demo, --repo, --port, --no-browser, --keep-running)
app/gitops.py            git-Befehle
app/github_api.py        GitHub REST API
app/server.py            lokaler Server (nur 127.0.0.1, Sitzungs-Token)
app/demo.py              Demo-Repository + simuliertes GitHub
app/static/              Oberfläche (HTML/CSS/JS, offline)
docs/                    Handbuch + Screenshots
tools/make_screenshots.py
```

Konfiguration und Token: `~/.config/gitduo/config.json` (Dateirechte 600).
