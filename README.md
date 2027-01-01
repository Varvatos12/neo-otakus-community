# Neo Otakus

Réseau social otaku : feed, vidéos, boutique, jeux, musique et chat (PV, groupes, salons publics, photos, vidéos, vocaux).

## Lancer en local

```bash
npm install
npm start
```

L'application écoute sur `http://localhost:3000` (ou le port de la variable `PORT`).

Comptes de démo (mot de passe `otaku123`) : `SakuraChan`, `LuffyKing`, `GojoSensei`, `MikuFan`.
Admin : `AdminOtaku` / `admin123`.

## Déployer sur Render depuis GitHub

Le fichier `render.yaml` (Blueprints) est prêt à la racine du dépôt.

1. Va sur [dashboard.render.com](https://dashboard.render.com) et connecte-toi avec GitHub.
2. Clique sur **New** puis **Blueprint**.
3. Choisis le dépôt `Varvatos12/neo-otakus-community`, puis la branche à déployer.
4. Vérifie le nom du service et clique sur **Apply**.
5. Render installe les dépendances (`npm install`), démarre `npm start` et vérifie l'état sur `/api/stats`.
6. Une fois le déploiement terminé, ouvre l'URL `https://<nom-du-service>.onrender.com`.

`JWT_SECRET` est généré automatiquement par Render. `PORT` est fourni par Render.

### Données persistantes

Le plan **free** de Render ne permet pas de disque persistant : la base SQLite (`data/`) et les fichiers envoyés (`uploads/`) sont perdus à chaque redéploiement ou redémarrage, et le service se met en veille après 15 minutes d'inactivité.

Pour garder les données :

1. Passe le service en plan payant **starter** dans le dashboard Render.
2. Dans `render.yaml`, décommente le bloc `disk` et les variables `DATA_DIR` / `UPLOADS_DIR`.
3. Pousse la modification : Render redéploie avec le disque monté sur `/var/data`.

L'application lit `DATA_DIR` et `UPLOADS_DIR` si ces variables existent.
