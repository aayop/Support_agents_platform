# Frontend — Support AI Platform

React 18 + TypeScript + Tailwind CSS, construit avec Vite.

## Prérequis

Node.js 18 ou plus (20 LTS recommandé). Vérifiez avec `node --version`.

## Démarrage (Windows, PowerShell)

```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

Ouvrez http://localhost:5173. Le backend doit tourner sur http://localhost:8000 :
Vite relaie automatiquement les appels `/api` vers lui (voir `vite.config.ts`), il n'y a donc pas de CORS à configurer.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement avec rechargement à chaud |
| `npm test` | Tests (Vitest + Testing Library) |
| `npm run typecheck` | Vérification TypeScript |
| `npm run build` | Build de production dans `dist/` |

## Structure

```
src/
├── api/         client HTTP (jeton, rafraîchissement automatique), types, appels par module
├── auth/        contexte de session, gardes de routes (connexion, rôle), page d'accueil par rôle
├── components/  Button, TextField, AppShell (navigation par rôle), BrandMark
├── pages/       connexion, inscription, accès refusé, page introuvable, pages à venir
├── lib/         traduction des erreurs de l'API en messages lisibles
└── test/        configuration et utilitaires de test
```

## Session et sécurité

- Le jeton d'accès (15 min) reste **en mémoire**. Le jeton de rafraîchissement est dans `localStorage` pour survivre à un
  rechargement : c'est un compromis (un script malveillant pourrait le lire). Les cookies httpOnly seraient plus sûrs mais
  demandent un changement du backend (décision D6).
- Les rafraîchissements sont à usage unique côté serveur : le client partage un seul appel entre requêtes simultanées.
  Ouvrir l'application dans deux onglets en même temps peut occasionnellement déconnecter l'un des deux.
- Les gardes de routes ne servent qu'à l'ergonomie : l'autorisation réelle est faite par le backend à chaque requête.

## Base de connaissances (administrateur)

- Bases : création, modification (nom, description, découpage), suppression avec confirmation explicite si la base contient des documents.
- Import : glisser-déposer ou sélection, plusieurs fichiers envoyés l'un après l'autre ; chaque refus est détaillé (format, taille, doublon).
- Suivi : le tableau se rafraîchit toutes les 2,5 s tant qu'un document est en cours de traitement, puis s'arrête.
- États : Prêt, Échec (avec le motif et quoi faire), Quarantaine (avec les passages suspects, à approuver ou remplacer).
- Actions : voir les extraits (page et section), réindexer, remplacer par une nouvelle version, supprimer (confirmation en ligne).

## Étapes suivantes

Tickets (client puis agent) et file des escalades.
