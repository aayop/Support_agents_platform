"""Calibre les seuils de confiance de la recherche sur VOS documents, via l'API en fonctionnement.

Préparez un fichier JSON :
    {"answerable": ["Quel est le délai de livraison ?", ...],      # des questions dont la réponse est dans les documents
     "unanswerable": ["Recette de couscous ?", ...]}               # des questions hors sujet ou sans réponse

Utilisation (API démarrée, compte admin ou agent) :
    python scripts/calibrate_thresholds.py questions.json --email admin@example.com
"""
import argparse
import getpass
import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.rag.calibration import recommend, sweep  # noqa: E402


def best_score(client: httpx.Client, query: str, kb_ids: list[str] | None) -> float:
    body: dict = {"query": query, "top_k": 1}
    if kb_ids:
        body["knowledge_base_ids"] = kb_ids
    response = client.post("/api/v1/ai/search", json=body)
    response.raise_for_status()
    hits = response.json()["hits"]
    return hits[0]["score"] if hits else 0.0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("questions", help="fichier JSON de questions")
    parser.add_argument("--api", default="http://localhost:8000")
    parser.add_argument("--email", required=True)
    parser.add_argument("--kb", action="append", help="identifiant d'une base (répétable) ; toutes par défaut")
    parser.add_argument("--max-false-accept", type=float, default=0.05)
    args = parser.parse_args()

    data = json.loads(Path(args.questions).read_text(encoding="utf-8"))
    with httpx.Client(base_url=args.api, timeout=60) as client:
        login = client.post("/api/v1/auth/login", json={"email": args.email, "password": getpass.getpass("Mot de passe : ")})
        login.raise_for_status()
        client.headers["Authorization"] = f"Bearer {login.json()['access_token']}"
        answerable = [best_score(client, q, args.kb) for q in data["answerable"]]
        unanswerable = [best_score(client, q, args.kb) for q in data["unanswerable"]]

    print(f"\nQuestions répondables : {len(answerable)}   non répondables : {len(unanswerable)}")
    print(f"Meilleurs scores répondables     : min {min(answerable):.3f}  médiane {sorted(answerable)[len(answerable)//2]:.3f}  max {max(answerable):.3f}")
    print(f"Meilleurs scores non répondables : min {min(unanswerable):.3f}  médiane {sorted(unanswerable)[len(unanswerable)//2]:.3f}  max {max(unanswerable):.3f}\n")
    print("seuil   rappel   fausses acceptations")
    for p in sweep(answerable, unanswerable)[:: max(1, len(answerable + unanswerable) // 15)]:
        print(f"{p.threshold:.3f}   {p.recall:6.0%}   {p.false_accept:6.0%}")

    rec = recommend(answerable, unanswerable, max_false_accept=args.max_false_accept)
    print(f"\nRecommandation : seuil bas {rec.low}  seuil haut {rec.high}  "
          f"(rappel {rec.recall_at_low:.0%}, fausses acceptations {rec.false_accept_at_low:.0%})")
    for warning in rec.warnings:
        print(f"ATTENTION : {warning}")
    print("\nÀ mettre dans backend\\.env puis redémarrer l'API :")
    print(f"CONFIDENCE_LOW={rec.low}\nCONFIDENCE_HIGH={rec.high}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
