"""Commandes d'administration (sans Docker ni interface).

Exemples, depuis le dossier backend :
    python manage.py create-user --email admin@example.com --role admin
    python manage.py create-user --email agent1@example.com --role support_agent --department "Support technique"
    python manage.py embed-check          # vérifie le modèle d'embeddings configuré (n'ouvre pas Qdrant)
"""
import argparse
import getpass
import sys

from app.db.session import Base, SessionLocal, engine
from app.modules.auth import models as _auth  # noqa: F401
from app.modules.auth.service import create_user, normalize_email, seed_roles
from app.modules.ai import models as _ai  # noqa: F401
from app.modules.conversations import models as _conversations  # noqa: F401
from app.modules.knowledge import models as _knowledge  # noqa: F401
from app.modules.tickets import models as _tickets  # noqa: F401
from app.modules.tickets.service import seed_categories


def embed_check() -> int:
    """Charge le modèle d'embeddings configuré et vérifie qu'il classe correctement quelques phrases (FR, EN)."""
    import time

    from app.core.config import get_settings
    from app.rag.embeddings import EmbeddingUnavailable
    from app.rag.factory import get_embedder

    settings = get_settings()
    print(f"Fournisseur : {settings.embedding_provider}  modèle : {settings.embedding_model}")
    started = time.perf_counter()
    try:
        embedder = get_embedder()
    except EmbeddingUnavailable as exc:
        print(f"ÉCHEC : {exc}", file=sys.stderr)
        return 1
    print(f"Chargé en {time.perf_counter() - started:.1f} s  (nom : {embedder.name}, dimension : {embedder.dim})")

    passages = {
        "livraison (FR)": "Le délai de livraison standard est de cinq jours ouvrés en France métropolitaine.",
        "retours (FR)": "Vous disposez de trente jours après la réception du colis pour retourner un article.",
        "mot de passe (FR)": "Pour réinitialiser votre mot de passe, cliquez sur le lien envoyé par email.",
        "sans rapport (FR)": "Pour préparer un couscous marocain, faites cuire la semoule à la vapeur.",
    }
    queries = {
        "Quel est le délai de livraison ?": "livraison (FR)",
        "Comment retourner un article ?": "retours (FR)",
        "J'ai oublié mon mot de passe": "mot de passe (FR)",
        "What is the delivery time?": "livraison (FR)",          # question en anglais, document en français
        "Je veux me faire rembourser": "retours (FR)",           # synonyme : aucun mot en commun avec le document
    }
    vectors = dict(zip(passages, embedder.embed_passages(list(passages.values()))))
    good = 0
    print("\nMeilleur passage pour chaque question (score cosinus) :")
    for query, expected in queries.items():
        q = embedder.embed_query(query)
        scores = {name: sum(a * b for a, b in zip(q, v)) for name, v in vectors.items()}
        ranked = sorted(scores.items(), key=lambda kv: -kv[1])
        ok = ranked[0][0] == expected
        good += ok
        print(f"  {'OK ' if ok else 'ERR'} {query!r:40} -> {ranked[0][0]:18} {ranked[0][1]:.3f}  (suivant : {ranked[1][1]:.3f}, dernier : {ranked[-1][1]:.3f})")
    print(f"\n{good}/{len(queries)} questions classées correctement.")
    print(f"Seuils par défaut : haut {embedder.default_thresholds[0]}  bas {embedder.default_thresholds[1]}  "
          "(à calibrer : scripts/calibrate_thresholds.py)")
    if settings.embedding_provider == "hashing":
        print("NOTE : « hashing » compare des mots, pas le sens : les questions en anglais ou par synonyme échouent. "
              "Pour un vrai test sémantique, utilisez EMBEDDING_PROVIDER=sentence-transformers.")
    return 0 if good >= len(queries) - 2 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Administration de Support AI Platform")
    sub = parser.add_subparsers(dest="command", required=True)
    cu = sub.add_parser("create-user", help="Créer un utilisateur (admin, agent ou client)")
    cu.add_argument("--email", required=True)
    cu.add_argument("--role", choices=["customer", "support_agent", "admin"], required=True)
    cu.add_argument("--full-name")
    cu.add_argument("--department", default="general")
    cu.add_argument("--max-load", type=int, default=10)
    sub.add_parser("embed-check", help="Vérifier le modèle d'embeddings configuré")
    args = parser.parse_args()

    if args.command == "embed-check":
        return embed_check()

    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_roles(db)
        seed_categories(db)
        password = getpass.getpass("Mot de passe (10 caractères min., lettre + chiffre) : ")
        if len(password) < 10 or not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
            print("Mot de passe trop faible.", file=sys.stderr)
            return 1
        user = create_user(db, email=normalize_email(args.email), password=password, role_name=args.role,
                           full_name=args.full_name, department=args.department, max_load=args.max_load)
        print(f"Utilisateur créé : {user.email} ({args.role})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
