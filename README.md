# FIFASTORE — Panel de gestion SSH et ZiVPN auto-hébergé

Panel web Node.js pour gérer une hiérarchie **administrateur → sous-administrateurs → revendeurs → clients**, avec gestion des comptes SSH et ZiVPN et suivi des quotas. L'application interagit avec les outils système Linux et les services de tunnel présents sur le VPS.

> **Important :** ce dépôt contient le logiciel, pas une copie d'un serveur en production. Il ne contient volontairement aucune base de données, aucun compte client, mot de passe, certificat privé, clé, session ni sauvegarde personnelle. L'installation du panel web ne déploie pas à elle seule l'ensemble de la pile SSH/HAProxy/DNSTT/ZiVPN : les services correspondants doivent être installés et configurés séparément.

## Fonctionnalités incluses dans ce code

- Connexion administrateur, sous-administrateur et revendeur.
- Gestion des revendeurs rattachés à un sous-administrateur.
- Gestion des comptes clients SSH et ZiVPN.
- Quotas, dates d'expiration, limites et états de verrouillage.
- Application périodique des règles d'expiration/verrouillage.
- Journal d'activité, pages web et sauvegarde/restauration du panel et de certaines données système.

Les protocoles effectivement utilisables dépendent des services installés et des chemins déclarés dans `.env`. ZiVPN ne fournit pas nécessairement de comptage de trafic par mot de passe : voir la limite documentée dans `docs/` (à compléter selon le déploiement).

## Prérequis

- Ubuntu 24.04 LTS recommandé (22.04 peut fonctionner selon les paquets disponibles).
- Accès root (le panel crée/modifie des comptes Linux et des fichiers système).
- Node.js 20.x et npm.
- Git, curl, OpenSSL.
- Pour le mode Nginx : Nginx et Certbot.
- Une installation de services tunnel compatible avec les fonctions que vous souhaitez activer (SSH, ZiVPN, HAProxy/edge, DNSTT, etc.).
- Un domaine pointant vers le VPS pour obtenir un certificat public.

## Installation guidée sur Ubuntu 24.04

1. Connectez-vous au VPS en SSH comme root.
2. Lancez cette commande unique (elle télécharge le dépôt public, installe le code dans `/opt/yh-panel-manager` puis ouvre l'assistant d'installation) :

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/yhrespon/yh-panel-manager/main/deploy/bootstrap.sh)
```

Vous pouvez aussi installer manuellement :

```bash
apt update && apt install -y git curl ca-certificates
git clone https://github.com/yhrespon/yh-panel-manager.git /opt/yh-panel-manager
cd /opt/yh-panel-manager
bash deploy/install.sh
```

L'installateur demande le nom affiché (FIFASTORE par défaut), le domaine ou utilise l'IP du VPS, le mode TLS, les ports, un domaine CloudFront facultatif et les identifiants du premier administrateur. Le domaine CloudFront est ajouté comme Cloud Host initial ; vous pouvez ensuite gérer plusieurs domaines (ajout, activation par défaut et suppression) dans Admin → Système. Chaque installation configure ses propres domaines : FIFASTORE ne crée pas automatiquement de distribution AWS. Utilisez un mot de passe unique et conservez-le dans un gestionnaire sécurisé. Le script doit être relu et adapté à votre VPS avant exécution, notamment si les ports 80/443 sont déjà utilisés par HAProxy ou un autre service.

6. Vérifiez le service :

```bash
systemctl status control-panel --no-pager
journalctl -u control-panel -n 100 --no-pager
```

7. Ouvrez l'adresse HTTPS affichée à la fin de l'installation, puis connectez-vous avec l'administrateur initial. Changez immédiatement le mot de passe si vous avez utilisé une valeur temporaire.

## Installation manuelle / configuration

L'installateur est la méthode recommandée. Pour une installation manuelle, créez `.env` à partir de l'exemple, définissez un secret de session fort et vérifiez les chemins de tous les services système :

```bash
cp .env.example .env
nano .env
# Définir SESSION_SECRET avec la sortie de : openssl rand -hex 32
# Laisser DEFAULT_ADMIN_PASS vide pour générer un mot de passe initial aléatoire.
npm ci --omit=dev
node server.js
```

`config.js` lit les paramètres depuis `.env`. Ne commitez jamais `.env`. Pour une installation manuelle, laissez `DEFAULT_ADMIN_PASS` vide : un mot de passe aléatoire sera créé au premier démarrage et affiché dans les journaux du processus. Récupérez-le immédiatement, connectez-vous puis changez-le. Protégez les journaux et ne partagez jamais cette valeur. La base SQLite du panel est créée au premier démarrage dans `db/panel.sqlite3` (ou à l'emplacement `PANEL_DB_FILE`).

## Services et intégration système

Le panel doit tourner avec les privilèges nécessaires pour créer/verrouiller des comptes Linux et écrire dans les fichiers SSH/ZiVPN configurés. Vérifiez notamment :

- `SSH_USERS_DB` et `BANDWIDTH_DIR` pour la gestion SSH et les mesures de trafic ;
- `ZIVPN_CONFIG_FILE` et `ZIVPN_META_FILE` pour ZiVPN ;
- `MENU_SCRIPT_PATH` pour les commandes du menu système ;
- `EDGE_CERT_INFO_FILE` et `DNSTT_CONFIG_FILE` pour les informations de connexion ;
- les unités systemd réellement présentes sur votre VPS.

Ne remplacez pas les configurations réseau/HAProxy d'un serveur existant sans sauvegarde et sans vérifier les ports déjà utilisés.

## Sauvegarde et migration

Utilisez la commande de maintenance `control-panel backup` si elle est installée. Pour une migration complète du serveur, cette sauvegarde applicative seule ne suffit pas : il faut aussi sauvegarder séparément les fichiers de configuration et services de tunnel, les données système nécessaires et les certificats, puis restaurer sur un VPS compatible. Ne copiez pas les clés d'identité SSH de l'ancien hôte (`/etc/ssh/ssh_host_*`) vers le nouveau VPS. Gardez les archives chiffrées hors du dépôt Git.

## Sécurité avant publication

- Ne jamais ajouter `.env`, bases SQLite, exports clients, sauvegardes, certificats ou clés privées.
- Ne jamais publier les fichiers `/etc/control-panel` ou `/etc/zivpn` d'un serveur réel.
- Vérifier les secrets codés en dur avant chaque release.
- Restreindre l'accès réseau au panel et utiliser HTTPS.
- Les scripts d'installation et de restauration exécutent des opérations privilégiées : auditez-les avant exécution.

## Structure

```text
config.js                 Configuration via variables d'environnement
server.js                 Entrée Express
db/database.js            Schéma SQLite et migrations
routes/                   Routes admin / sous-admin / revendeur
lib/                      Gestion clients, quotas, tunnels et sauvegardes
cron/                     Application périodique des règles
views/                    Interfaces EJS
public/                   CSS, JavaScript et polices
deploy/                   Installation, systemd, Nginx et maintenance
```

## Licence

Le code original de FIFASTORE est distribué sous licence MIT (voir `LICENSE`). Les polices Inter et JetBrains Mono fournies dans `public/fonts/` restent sous licence SIL Open Font License 1.1 ; leur texte et leurs avis de copyright sont dans `public/fonts/OFL.txt`. Les dépendances Node.js conservent leurs licences respectives : consultez les métadonnées et licences de chaque paquet avant toute redistribution séparée.
