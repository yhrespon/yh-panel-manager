#!/bin/bash
set -e

if [[ $EUID -ne 0 ]]; then
   echo "Error: This script must be run as root."
   exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Mise à jour de FIFASTORE (panel web)..."
npm install --omit=dev

if systemctl list-unit-files | grep -q "^control-panel.service"; then
    systemctl restart control-panel
    echo "✅ Service control-panel redémarré."
else
    echo "⚠️ The control-panel service does not exist yet — run deploy/install.sh first."
fi
