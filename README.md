# Partage local

**Partage de fichiers en réseau local, rapide et sans dépendance.** Envoyez des fichiers de n'importe quelle taille depuis un navigateur, partagez-les par un lien court (`https://votre-serveur/AB3K`), échangez du texte et des notes en direct entre vos appareils.

Un seul programme Node.js, aucune dépendance, aucune base de données : installez-le sur un ordinateur, un Raspberry Pi, un Jetson ou un serveur, et ouvrez-le depuis tous les appareils du réseau.

![Partage local](docs/app.png)

## Fonctionnalités

- **Presse-papiers partagé avec suivi** : chaque texte indique qui l'a envoyé et qui l'a copié ; envoi à un appareil précis ; **textes secrets** masqués, effacés partout après un délai et protégeables par mot de passe.
- **Notes et procédures** : variables (`{{site}}`, `{{vlan_id}}`…) à remplir une fois pour toute la procédure, jeux de valeurs enregistrés, export en script `.sh`, cases à cocher, blocs de code copiables, images collées, téléchargement en `.txt` ou en **PDF**.
- **Envoi sans limite de taille** : fichiers découpés en morceaux envoyés en parallèle, reprise automatique après une coupure, glisser-déposer de fichiers et de dossiers, collage (Ctrl+V) d'images et de captures.
- **Liens courts** de 4 caractères (`/AB3K`) pour un ou **plusieurs fichiers** ou dossiers : page de téléchargement élément par élément ou en ZIP, expiration, nombre de téléchargements limité, **mot de passe facultatif**.
- **Notes partagées** : un bloc-notes avec un lien court, lisible par tous (ou protégé par mot de passe), **modifiable uniquement par la personne qui l'a créé**, mis à jour en direct chez les lecteurs.
- **Étiquettes et filtres** sur les fichiers, les notes et l'activité.
- **Enregistrer dans Photos** : sur téléphone, les photos et vidéos vont directement dans la galerie (feuille de partage du système), aussi depuis un lien public.
- **Google Drive** (facultatif) : copie des fichiers reçus dans un dossier « Partage » de votre Drive, automatiquement ou à la demande. Partage n'y supprime jamais rien.
- **Clés d'accès** pour les scripts et autres outils (presse-papiers seulement, lecture seule, lecture et envoi, accès complet), avec expiration et révocation immédiate.
- **Appareils connectés** en direct, avec leur nom et leur adresse.
- **Temps réel** : progression des envois, activité, nouveaux fichiers, tout s'affiche instantanément sur tous les écrans. Reconnexion automatique après une coupure, avec les adresses de secours (réseau local, Tailscale) si le serveur devient injoignable.
- Aperçus (images, vidéos, sons, PDF, texte), vue en grille, sélection multiple, téléchargement de dossiers en ZIP (streaming, ZIP64), QR codes.
- **HTTPS** avec une autorité de certification locale générée automatiquement, HTTP/2, redirection HTTP → HTTPS sur le même port.
- Interface soignée, claire et sombre, pensée aussi pour le téléphone.
- Fonctionne sous **Linux, Windows et macOS**.

| Lien de partage | Note sur téléphone | Mode sombre |
|---|---|---|
| ![Lien public](docs/public-link.png) | ![Note](docs/note-mobile.png) | ![Mode sombre](docs/app-dark.png) |

## Installation

Il faut **Node.js 20 ou plus récent** ([nodejs.org](https://nodejs.org)) et `git`.

### Linux et macOS

```bash
git clone https://github.com/aryan09876/partage-local.git
cd partage-local
./partage install
```

### Windows

Ouvrez un terminal **en tant qu'administrateur** (clic droit sur « Terminal » ou « PowerShell » → Exécuter en tant qu'administrateur) :

```powershell
git clone https://github.com/aryan09876/partage-local.git
cd partage-local
.\partage install
```

L'installation pose quelques questions (avec des valeurs par défaut) : **port**, **qui peut accéder** (cette machine, le réseau local ou tout le réseau), **HTTPS**, **mot de passe**, **dossier de stockage**. Elle installe ensuite un service qui démarre avec la machine et redémarre tout seul en cas de problème (systemd sous Linux, tâche planifiée sous Windows, launchd sous macOS), et ouvre le port dans le pare-feu (ufw, firewalld ou pare-feu Windows) uniquement pour le réseau choisi.

Installation sans question (script, provisionnement) :

```bash
PARTAGE_PASSWORD='un mot de passe solide' ./partage install --yes --port 4892 --access lan --https auto
```

## Mettre à jour

Vos fichiers, liens, notes, réglages et mot de passe sont conservés. Dans le dossier où vous avez installé Partage :

```bash
cd partage-local
./partage update            # Linux et macOS
```

```powershell
cd partage-local
.\partage update            # Windows, dans un terminal administrateur
```

Sous Windows, vous pouvez aussi **double-cliquer sur `mettre-a-jour.cmd`** dans le dossier de Partage : il demande l'autorisation administrateur, puis fait la même chose et laisse la fenêtre ouverte pour lire le résultat. Ce fichier n'existe qu'à partir de la version 3.0.1 : la première fois, depuis une 2.x, passez par `.\partage update`.

La commande télécharge la nouvelle version depuis GitHub, affiche les changements, **sauvegarde d'abord** la configuration, les liens et les notes (`partage-avant-maj-….tar.gz` dans le même dossier), installe, puis redémarre le service. Rechargez ensuite la page sur vos appareils.

- `partage update --check` montre les nouveautés sans rien installer ; `partage version` affiche la version installée.
- **Depuis une version 2.x**, la même commande fonctionne, mais c'est encore l'ancien gestionnaire qui l'exécute : il ne fait ni la sauvegarde ni la liste des changements. Pour garder une copie, lancez d'abord `./partage backup`.
- Si vous lancez Partage sans service (`node server.js`) : `git pull`, puis relancez `node server.js`.
- Si vous avez téléchargé un ZIP au lieu de `git clone` : faites `partage backup`, réinstallez avec `git clone`, puis replacez `partage.env`, `auth.json`, `certs/` et `data/` dans le nouveau dossier.

Les changements de chaque version sont dans [CHANGELOG.md](CHANGELOG.md).

## Gestion

| Commande | Effet |
|---|---|
| `partage status` | état du service et adresses |
| `partage start` · `stop` · `restart` | démarrer, arrêter, redémarrer |
| `partage logs [-f]` | journaux (`-f` : en continu) |
| `partage config` | configuration actuelle |
| `partage set port 8080` | changer le port (pare-feu mis à jour, redémarrage) |
| `partage set access local` | `local` (cette machine), `lan` (réseau local + Tailscale), `all`, ou un sous-réseau `10.0.0.0/8` |
| `partage set https off` | HTTPS (`auto`) ou HTTP simple (`off`) |
| `partage set dir /data/partage` | dossier des fichiers partagés |
| `partage set public-url https://partage.exemple.fr` | adresse utilisée dans les liens courts |
| `partage set code-length 6` | longueur des codes courts (4 à 12) |
| `partage password` | changer le mot de passe (déconnecte toutes les sessions) |
| `partage certs [nom …]` | régénérer le certificat HTTPS (noms ou IP en plus) |
| `partage funnel on [8443]` | rendre Partage accessible depuis internet via [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) |
| `partage backup [--with-files]` | archive de la configuration, des liens et des notes |
| `partage doctor` | diagnostic complet |
| `partage update [--check]` | mise à jour depuis GitHub, avec sauvegarde, et redémarrage (`--check` : voir sans installer) |
| `partage version` | version installée |
| `mettre-a-jour.cmd` | Windows : mise à jour en double-cliquant |
| `partage uninstall [--purge]` | retirer le service (`--purge` : effacer aussi configuration, liens et notes) |

Sous Linux et macOS, les commandes qui en ont besoin demandent elles-mêmes `sudo`.

## Liens courts, mot de passe et notes

- Un lien court ressemble à `https://votre-serveur/AB3K`. L'alphabet évite les caractères ambigus (ni `0`/`O`, ni `1`/`I`/`L`) et la casse n'a pas d'importance : un code dicté au téléphone fonctionne toujours.
- Pour obtenir des liens du type `https://partage.exemple.fr/AB3K`, faites pointer votre nom de domaine vers le serveur (proxy inverse, tunnel Cloudflare, Tailscale Funnel…) puis `partage set public-url https://partage.exemple.fr`.
- Un code de 4 caractères offre environ 920 000 combinaisons : une adresse IP qui essaie trop de codes inexistants est bloquée 15 minutes. Pour un contenu sensible, **ajoutez un mot de passe** au lien (ou allongez les codes avec `code-length`).
- Une note reçoit un **lien de lecture** (à partager) et un **lien d'édition** secret. La clé d'édition est gardée dans le navigateur du créateur ; elle n'apparaît que dans le fragment de l'adresse (`#k=…`), qui n'est jamais envoyé au serveur dans l'URL.

## Google Drive (facultatif)

Partage peut copier les fichiers reçus dans un dossier « Partage » de votre Drive. Il n'a accès qu'aux fichiers qu'il y a lui-même créés et n'y supprime jamais rien. Il faut une fois créer un identifiant Google :

1. Dans la [console Google Cloud](https://console.cloud.google.com/), créez un projet et **activez l'API Google Drive** (« API et services », « Bibliothèque »).
2. Dans **Google Auth Platform**, configurez l'écran de consentement, puis dans **Audience**, cliquez sur « Publier l'application » (sinon seuls les « utilisateurs test » peuvent se connecter, et la connexion expire au bout de 7 jours).
3. Dans **Clients**, créez un ID client :
   - **Application Web** si Partage a une adresse publique en HTTPS (`partage set public-url …`) : ajoutez l'URI de redirection `https://votre-adresse/api/drive/callback` ;
   - sinon **TV et appareils à saisie limitée** : la connexion se fait avec un code à saisir sur google.com/device.
4. Dans Partage, **Réglages**, **Stockage**, **Google Drive** : collez l'ID et le code secret, puis « Connecter mon compte Google ».

## HTTPS

Avec `https auto`, Partage crée une **autorité de certification locale** et un certificat pour toutes les adresses de la machine (sans openssl, sous tous les systèmes). Le navigateur affiche un avertissement tant que vous n'avez pas installé `certs/ca.crt` sur l'appareil (lien « Installer le certificat de sécurité » sur la page de connexion). Si un certificat `certs/tailscale.crt` / `.key` est présent, il est servi automatiquement pour son nom `*.ts.net`.

## Configuration

`partage install` écrit `partage.env` à côté du programme (le serveur le lit au démarrage ; les variables d'environnement restent prioritaires) :

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `4892` | port HTTP/HTTPS |
| `HOST` | `0.0.0.0` | adresse d'écoute (`127.0.0.1` = cette machine seulement) |
| `SHARE_DIR` | `./storage` | fichiers partagés |
| `DATA_DIR` | `./data` | liens, notes, presse-papiers, historique |
| `AUTH_FILE` | `./auth.json` | empreinte du mot de passe |
| `CERT_DIR` | `./certs` | certificats HTTPS |
| `HTTPS` | `auto` | `auto` (si certificat présent) ou `off` |
| `PUBLIC_URL` | — | adresse publique des liens courts |
| `SHORT_CODE_LENGTH` | `4` | longueur des codes (4 à 12) |
| `CHUNK_MB` | `16` | taille des morceaux d'envoi |
| `TRUST_PROXY` | `on` | accepter `X-Forwarded-For` venant de `127.0.0.1` (proxy local) |
| `LOG_FILE` | — | journal dans un fichier (Windows, macOS) |

Lancement manuel, sans service : `node server.js` (mot de passe : `node server.js --set-password`).

## Sécurité

- Accès par mot de passe (scrypt), cookie `HttpOnly`/`Secure`, blocage progressif après 5 essais ratés.
- Chemins strictement confinés au dossier de stockage ; noms interdits sous Windows refusés ou corrigés.
- Mots de passe des liens et notes stockés en empreinte scrypt ; clé d'édition des notes stockée en empreinte SHA-256.
- Clés d'accès stockées en empreinte ; leur secret n'est affiché qu'une fois, à la création. En-tête `Authorization: Bearer pk_…` (ou `X-API-Key`).
- Identifiants Google Drive gardés dans `data/drive.json` (lisible par le seul service), jamais renvoyés à la page.
- Si Partage est exposé sur internet, utilisez un mot de passe solide et HTTPS.

Signaler une faille : ouvrez une *issue* sans détail exploitable, ou contactez le mainteneur en privé via GitHub.

## Développement

```bash
npm test          # tests de bout en bout (instance isolée, aucun effet sur votre installation)
node server.js    # lancer le serveur
```

| Fichier | Rôle |
|---|---|
| `server.js` | serveur HTTP/HTTPS (Node.js, aucune dépendance) |
| `manage.js` | gestionnaire multiplateforme (`partage …`) |
| `certs.js` | génération de certificats X.509 sans openssl |
| `public/` | interface (HTML, CSS, JavaScript sans framework) |
| `test/` | tests (`node --test`) |

Les contributions sont bienvenues : ouvrez une *issue* pour discuter d'un changement, puis une *pull request* avec les tests qui passent.

## English

**Partage local** is a fast, zero-dependency LAN file sharing server written in Node.js: unlimited-size resumable uploads, 4-character short links (`/AB3K`) for one or many files with optional password, expiry and download limits, live shared notes and procedures with variables that only their creator can edit, a shared clipboard with copy tracking and self-destructing secrets, optional Google Drive backup, API keys, and real-time updates on every screen. To update an existing install: `./partage update` (`.\partage update` on Windows). It runs on Linux, Windows and macOS: `git clone`, then `./partage install` (or `partage install` in an elevated Windows terminal). The interface is in French.

## Licence

[MIT](LICENSE)
