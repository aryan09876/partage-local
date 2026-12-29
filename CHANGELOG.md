# Journal des versions

## 3.0.1 — 29 décembre 2026

- Windows : `mettre-a-jour.cmd`, à double-cliquer dans le dossier de Partage pour mettre à jour (demande l'autorisation administrateur).
- Windows : supprimer un fichier pendant son envoi vers Google Drive renvoyait une erreur ; la suppression attend maintenant que l'envoi s'arrête.

## 3.0.0 — 29 décembre 2026

Nouvelle interface et beaucoup de nouveautés. Vos fichiers, liens, notes, réglages et mot de passe sont conservés.

**Mettre à jour :** `./partage update` (Linux, macOS) ou `.\partage update` (Windows, terminal administrateur). Depuis la 2.x, faites d'abord `./partage backup` si vous voulez une copie de sauvegarde. Rechargez ensuite la page sur vos appareils.

### Interface
- Nouvelle interface : barre latérale (presse-papiers, fichiers, notes, activité, réglages), blocs arrondis, mode clair et sombre, pensée aussi pour le téléphone.
- Réglages organisés en rubriques : Général (apparence, nom de l'appareil, notifications), Sécurité (mot de passe, clés d'accès), Partage (valeurs par défaut, liens actifs), Stockage (espace, nettoyage, Google Drive).
- « Ouvrir sur un autre appareil » : un seul menu pour choisir l'adresse, QR code.
- Reconnexion automatique du direct après une coupure ou un redémarrage du serveur, et bandeau « Serveur injoignable » avec les adresses de secours (réseau local, Tailscale).

### Presse-papiers
- Suivi : qui a envoyé chaque texte et quels appareils l'ont copié.
- Envoi à un appareil précis.
- Textes secrets : masqués, effacés partout après un délai réglable, protégeables par mot de passe.

### Notes et procédures
- La page d'une note ne déborde plus sur téléphone quand elle contient une longue ligne de commande.
- Variables `{{nom}}` remplies une fois pour toute la note, jeux de valeurs enregistrés, export en script `.sh`.
- Cases à cocher, blocs de code avec bouton Copier, images collées.
- Téléchargement en `.txt` ou en PDF.

### Fichiers
- Étiquettes et filtre multi-choix sur les fichiers, les notes et l'activité.
- « Enregistrer dans Photos » sur téléphone (dans l'appli et sur les liens publics).
- Fenêtre de stockage : les plus gros fichiers, leur emplacement, aperçu et suppression.

### Google Drive (facultatif)
- Copie des fichiers dans un dossier « Partage » du Drive, à la demande ou automatiquement.
- Connexion par code (google.com/device) ou par redirection (client « Application Web »), choix du compte.
- Partage n'y supprime jamais rien ; un fichier supprimé avant ou pendant son envoi est annulé.
- Espace du serveur et du Drive affichés côte à côte ; erreur claire si l'API Drive est désactivée.

### Accès et sécurité
- Clés d'accès pour les scripts (presse-papiers seulement, lecture seule, lecture et envoi, accès complet), avec expiration ; la révocation coupe aussi les flux ouverts.
- Liste des appareils connectés avec leur adresse ; « Oublier cet appareil ».
- Changement du mot de passe depuis l'interface : toutes les sessions et flux ouverts sont coupés.
- Les textes adressés à un appareil ne sont envoyés qu'à lui et à leur auteur.
- Fichiers de l'interface versionnés : plus besoin de vider le cache après une mise à jour.

### Gestionnaire
- `partage update` : affiche les changements, sauvegarde la configuration, les liens et les notes avant d'installer, vérifie la version de Node.js, met à jour la définition du service, et indique comment revenir en arrière en cas de problème.
- `partage update --check` pour voir les nouveautés sans installer, `partage version` pour la version installée.

## 2.0.0 — 2 novembre 2026

Gestionnaire multiplateforme (`partage install`, `status`, `set`, `backup`, `doctor`, `update`…), service systemd, tâche planifiée Windows ou launchd, pare-feu, HTTPS avec autorité de certification locale, Tailscale Funnel.
