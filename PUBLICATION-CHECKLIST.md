# Contrôle avant publication publique

- [x] Retrait des fichiers SQLite runtime/WAL/SHM de l'archive source.
- [x] Retrait des copies `.bak` / `.backup` identifiées.
- [x] Ajout de `config.js` et `.env.example` manquants dans l'export reçu.
- [x] Remplacement de l'hôte CloudFront personnel codé dans le payload par le placeholder `[host]`.
- [x] `.gitignore` renforcé pour les bases, secrets, certificats, archives et sessions.
- [x] Confirmation du titulaire : autorisation de redistribution du code original sous MIT.
- [x] Ajout de `LICENSE` (MIT) pour le code du projet.
- [x] Ajout de l'avis SIL OFL 1.1 pour les polices Inter et JetBrains Mono.
- [ ] Tester l'installation sur un VPS Ubuntu 24.04 vierge (pas sur le VPS de production).
- [ ] Tester création, blocage et réactivation des sous-administrateurs/revendeurs/clients.
- [ ] Tester sauvegarde/restauration sur une instance de test.
- [ ] Faire une revue de sécurité complète des scripts privilégiés.

**État :** paquet de code nettoyé, documenté et licencié pour revue/publication. Il n'est pas encore certifié installable en production : les tests sur VPS Ubuntu 24.04 vierge, les tests hiérarchiques, la restauration et la revue de sécurité restent indispensables. La licence MIT couvre le code original du projet, pas les dépendances ni les composants tiers soumis à leurs propres licences.
