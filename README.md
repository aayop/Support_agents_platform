# Support AI Platform

Plateforme de support client : LLM, RAG, agent à outils (LangGraph) et gestion automatisée des tickets. PFA Data & AI Engineering, EMSI Casablanca.

## Deux modes de fonctionnement

| | Sans Docker (cette machine) | Avec Docker (autre machine) |
|---|---|---|
| Base relationnelle | SQLite | PostgreSQL |
| Base vectorielle | Qdrant en mode local (fichiers) | Serveur Qdrant |
| Lancement | `scripts/dev.ps1` | `docker compose up --build` |

Le basculement se fait uniquement dans le fichier `.env` (voir `.env.example`).

## Démarrage sans Docker (Windows, PowerShell)
.\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000

```powershell
copy .env.example .env
.\scripts\dev.ps1
```

API : http://localhost:8000 — Swagger : http://localhost:8000/docs

## Tests

```powershell
cd backend
.\.venv\Scripts\python -m pytest
```

## Démarrage avec Docker (sur la machine qui l'a)

```bash
cp .env.example .env
docker compose up --build
```

Les fichiers Docker n'ont pas encore été exécutés : prévoir de corriger d'éventuelles erreurs au premier lancement.

## Frontend

```powershell
cd frontend
npm install
npm run dev
```

Application sur http://localhost:5173 (le backend doit tourner sur le port 8000). Détails dans `frontend/README.md`.

## Structure

- `backend/app/modules` : auth, conversations, tickets, knowledge, analytics
- `backend/app/rag` : pipeline RAG
- `backend/app/agent` : graphe LangGraph, outils, prompts, garde-fous
- `backend/app/classification` : classification LLM + règles
- `backend/app/integrations` : clients LLM et API métier (interfaces)
- `frontend/` : React + TypeScript (à créer avec Vite)
- `evaluation/` : jeux de données et scripts d'évaluation
- `docs/` : cahier des charges, UML, API, guide utilisateur
