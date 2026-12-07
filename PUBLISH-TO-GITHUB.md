# Publier le code générique dans un nouveau dépôt public

Cette version générique est destinée au dépôt public `yhrespon/yh-panel-manager`. Le dépôt source privé d’origine reste séparé et ne doit pas être utilisé comme destination de publication.

## 1. Créer le dépôt vide

Sur GitHub, créez `yh-panel-manager` sous le compte `yhrespon`, choisissez **Public**, et ne cochez pas l'ajout automatique d'un README, d'un `.gitignore` ou d'une licence (ces fichiers sont déjà dans l'archive).

## 2. Extraire l'archive

```bash
mkdir -p /opt/yh-panel-manager
tar -xzf CONTROL-PANEL-PUBLIC-SOURCE.tar.gz -C /opt/yh-panel-manager --strip-components=1
cd /opt/yh-panel-manager
```

## 3. Vérifier et publier

```bash
./ops/check-public-tree.sh
find . -type f \( -name '*.sqlite*' -o -name '*.db' -o -name '*.pem' -o -name '*.key' -o -name '*.crt' -o -name '*.enc' -o -name '.env' -o -name '*.bak' \) -print
git init -b main
git add -A
git diff --cached --check
git status --short
git commit -m "Initial public release"
git remote add origin https://github.com/yhrespon/yh-panel-manager.git
git push -u origin main
```

N'exécutez `git push` qu'après avoir vérifié que la liste des fichiers ne contient aucune donnée privée. Ne copiez jamais le `.env` de votre VPS.

## 4. Déploiement par les utilisateurs

Chaque utilisateur clone son propre dépôt, lance `sudo bash deploy/install.sh`, puis choisit le nom du panel, son domaine, le mode TLS, les ports et les identifiants administrateur. Les chemins SSH/ZiVPN/DNSTT/edge peuvent être personnalisés dans son fichier `.env`.

Le script installe le panel web et son service systemd. Il ne déploie pas automatiquement tous les services tunnel (SSH, ZiVPN, HAProxy/edge, DNSTT) : ces composants doivent être installés et configurés séparément. Tester sur un VPS vierge avant toute utilisation en production.
