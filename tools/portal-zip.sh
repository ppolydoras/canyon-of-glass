#!/bin/sh
# Builds the game as one zip for game portals (itch.io, Newgrounds, Game Jolt), with index.html at the root.
# usage: sh tools/portal-zip.sh [output.zip]
set -e
cd "$(dirname "$0")/.."
out="${1:-canyon-of-glass-web.zip}"
rm -f "$out"
zip -q -X -r "$out" index.html style.css move.js game.js icon.svg icon-32.png icon-180.png icon-192.png icon-512.png music voice
echo "$out"
