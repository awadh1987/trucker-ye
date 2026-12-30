#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PYTHON_BIN="${PYTHON_BIN:-python3}"
"$PYTHON_BIN" "$SCRIPT_DIR/generate_assets.py"
makensis -V3 "$SCRIPT_DIR/installer.nsi"
if [[ -f "$SCRIPT_DIR/installer-webapp.nsi" ]]; then
  makensis -V3 "$SCRIPT_DIR/installer-webapp.nsi"
fi
ls -lh "$SCRIPT_DIR/dist/"*.exe
