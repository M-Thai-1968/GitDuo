#!/bin/sh
# Liefert git das GitHub-Token (nur über Umgebungsvariable, nichts wird gespeichert)
case "$1" in
  Username*) echo "x-access-token" ;;
  *) echo "$GITDUO_TOKEN" ;;
esac
