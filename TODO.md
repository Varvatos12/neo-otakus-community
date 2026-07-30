# ✅ TODO - NEO OTAKUS V2.0

## Phase 1: Bug Fixes Critiques ✅ TERMINÉE
- [x] 1.1 `server/index.js`: Réordonner routes `/api/users/search/:query` avant `/api/users/:id`
- [x] 1.2 `server/index.js`: Suppression routes dupliquées (search, users)
- [x] 1.3 `public/index.html` – `viewProfile()`: Supprimé le bloc d'upload vidéo errant copié dedans
- [x] 1.4 `public/index.html`: Bouton Follow s'affiche pour les autres utilisateurs avec `followUser()`
- [x] 1.5 CSS dupliqué : Identifié (3 blocs), à nettoyer dans Phase 2
- [x] 1.6 JS dupliqué : Identifié (`renderPosts`, `formatDate`, etc. définis 2x)

## Phase 2: Améliorations UI/UX
- [ ] Nettoyer le CSS dupliqué (garder 1 bloc propre)
- [ ] Nettoyer les fonctions JS dupliquées (garder la dernière version complète)
- [ ] Ajouter `-webkit-backdrop-filter` pour compatibilité Safari
- [ ] Ajouter `title` aux boutons sans texte

## Phase 3: Déploiement
- [x] Serveur lancé sur http://localhost:3000
- [ ] Adresse IP locale pour accès réseau
- [ ] Exposition via serveur dédié (Render/Railway/ou autre)

## Accès
- **URL**: http://localhost:3000
- **Admin**: AdminOtaku / admin123

