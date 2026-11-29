#!/usr/bin/env bash
# inject-web.sh — install the office-lobby WEB overlay into a Hermes web dashboard.
#
# The web dashboard is a static SPA served by Hermes from its `web_dist` dir.
# This copies web/office-overlay.js in and adds a SYNCHRONOUS <script> at the
# top of <head> (sync: the overlay's WebSocket wrapper must install before the
# app's gateway socket connects).
#
# USAGE:  ./scripts/inject-web.sh [WEB_DIST]    (default: Heremes' web_dist)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$HERE/web/office-overlay.js"

WEB_DIST="${1:-} "
if [ -z "${1:-}" ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
  echo "usage: $0 <web_dist_dir>" 1>&2
  echo "  e.g. ./inject-web.sh /opt/hermes/hermes_cli/web_dist" 1>&2
  exit 1
fi
WEB_DIST="${1}"

[ -d "$WEB_DIST" ] || { echo "error: $WEB_DIST is not a directory" 1>&2; exit 1; }
[ -f "$WEB_DIST/index.html" ] || { echo "error: no index.html in $WEB_DIST" 1>&2; exit 1; }

cp "$SRC" "$WEB_DIST/office-overlay.js"
if grep -q 'office-overlay.js' "$WEB_DIST/index.html"; then
  echo "already injected — updated office-overlay.js"
else
  sed -i '0,/<head>/s#<head>#<head>\n    <script src="/office-overlay.js"></script>#' "$WEB_DIST/index.html"
  echo "injected <script src="/office-overlay.js"> into <head>"
fi
echo "done: reload the dashboard — the 🏢 Office button appears bottom-right."
