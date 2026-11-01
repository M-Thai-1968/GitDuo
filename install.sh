#!/bin/sh
# Legt einen Starter für GitDuo im Anwendungsmenü an (Linux Mint / Cinnamon, MATE, Xfce).
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
chmod +x "$DIR/start.py" "$DIR/app/askpass.sh"

if ! command -v git >/dev/null 2>&1; then
  echo "git fehlt – bitte installieren:  sudo apt install git"
fi

APPS="$HOME/.local/share/applications"
mkdir -p "$APPS"
cat > "$APPS/gitduo.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=GitDuo
GenericName=Git-Client
Comment=Lokales Git-Repository und GitHub nebeneinander
Exec=python3 "$DIR/start.py"
Icon=$DIR/app/static/icon.svg
Terminal=false
Categories=Development;RevisionControl;
StartupNotify=true
EOF
chmod +x "$APPS/gitduo.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" 2>/dev/null || true

echo "Fertig. GitDuo ist jetzt im Menü unter 'Entwicklung' zu finden."
if ! command -v chromium >/dev/null 2>&1 && ! command -v google-chrome >/dev/null 2>&1 && ! command -v chromium-browser >/dev/null 2>&1; then
  echo "Tipp: Für ein eigenes Programmfenster Chromium installieren:  sudo apt install chromium"
fi
