#!/usr/bin/env bash
# Bootstrapper: downloads the public FIFASTORE source then starts the guided installer.
set -Eeuo pipefail
REPO="https://github.com/yhrespon/yh-panel-manager.git"
TARGET="/opt/yh-panel-manager"
if [[ $EUID -ne 0 ]]; then echo "Lancez avec sudo ou en root : bash bootstrap.sh" >&2; exit 1; fi
if ! command -v git >/dev/null 2>&1; then apt-get update -y; apt-get install -y git; fi
if [[ -e "$TARGET" ]]; then
  echo "Le dossier $TARGET existe déjà. Sauvegardez-le ou déplacez-le avant de continuer." >&2
  exit 1
fi
git clone --depth 1 "$REPO" "$TARGET"
cd "$TARGET"
exec bash deploy/install.sh
