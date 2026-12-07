# Restauration des sauvegardes et hiérarchie

La sauvegarde applicative créée par `lib/backups.js` comprend la base SQLite du panel, `users.db`, le répertoire de mesure de trafic et les fichiers de configuration/métadonnées ZiVPN présents sur le serveur.

Les tables sont restaurées dans l'ordre nécessaire aux relations : administrateurs, sous-administrateurs, revendeurs, clients, journal d'activité. Lors d'une restauration d'une ancienne archive qui ne possède pas de table `subadmins`, les sous-administrateurs locaux sont vidés et les liens de hiérarchie ne sont pas conservés par erreur.

Cette sauvegarde applicative n'est pas une image complète du VPS. Elle ne remplace pas la sauvegarde système chiffrée des certificats, configurations réseau, unités systemd et autres services. Les archives contenant les données réelles doivent rester privées et ne jamais être ajoutées au dépôt Git.
