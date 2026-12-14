#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

/srv/trucker-ye/venv/bin/python "$SCRIPT_DIR/generate_assets.py"
makensis -V3 "$SCRIPT_DIR/installer.nsi"
ls -lh "$SCRIPT_DIR/dist/trucker-desktop-setup.exe"
