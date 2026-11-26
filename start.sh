#!/bin/bash
# Startet Tonwerk: bevorzugt AppImage, sonst Quellcode mit Electron
D="$(cd "$(dirname "$0")" && pwd)"
for a in "$HOME/Applications/Tonwerk.AppImage" "$D/dist/Tonwerk-1.0.0.AppImage"; do
  [ -x "$a" ] && APPIMAGE_EXTRACT_AND_RUN=1 exec "$a" --no-sandbox "$@"
done
export PATH="$HOME/.local/node22/bin:$PATH"
cd "$D" && exec ./node_modules/.bin/electron . --no-sandbox "$@"
