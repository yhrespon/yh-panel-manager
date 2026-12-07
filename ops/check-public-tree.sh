#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

bad=0
while IFS= read -r -d '' file; do
  rel="${file#./}"
  case "$rel" in
    .git/*|node_modules/*|.env.example) continue ;;
  esac
  base="$(basename "$rel")"
  case "$base" in
    .env|.env.*|*.sqlite|*.sqlite3|*.sqlite-*|*.db|*.db-*|*.pem|*.key|*.crt|*.p12|*.pfx|*.enc|*.bak|*.backup|*.log|*.tar|*.tar.gz|*.zip)
      printf 'FICHIER À EXCLURE : %s\n' "$rel"; bad=1 ;;
  esac
  if file "$file" 2>/dev/null | grep -qiE 'SQLite|private key|certificate'; then
    printf 'CONTENU SENSIBLE POSSIBLE : %s\n' "$rel"; bad=1
  fi
done < <(find . -type f -print0)

if grep -RIlE 'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-|batevps\\.space|d[0-9a-z]{10,}\.cloudfront\.net' . \
  --exclude-dir=.git --exclude-dir=node_modules --exclude='*.woff2' --exclude='check-public-tree.sh' >/tmp/control-panel-public-scan.txt; then
  echo 'CHAÎNES SENSIBLES POSSIBLES :'
  cat /tmp/control-panel-public-scan.txt
  bad=1
fi

if (( bad )); then
  echo 'ÉCHEC : examiner les éléments signalés avant toute publication.' >&2
  exit 1
fi
echo 'OK : aucun candidat évident détecté. Ce contrôle ne remplace pas une revue manuelle des secrets.'
