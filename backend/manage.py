"""Commandes d'administration (sans Docker ni interface).

Exemples, depuis le dossier backend :
    python manage.py create-user --email admin@example.com --role admin
    python manage.py create-user --email agent1@example.com --role support_agent --department "Support technique"
"""
import argparse
import getpass
import sys

from app.db.session import Base, SessionLocal, engine
from app.modules.auth import models as _auth  # noqa: F401
from app.modules.auth.service import create_user, normalize_email, seed_roles
from app.modules.conversations import models as _conversations  # noqa: F401
from app.modules.knowledge import models as _knowledge  # noqa: F401
from app.modules.tickets import models as _tickets  # noqa: F401
from app.modules.tickets.service import seed_categories


def main() -> int:
    parser = argparse.ArgumentParser(description="Administration de Support AI Platform")
    sub = parser.add_subparsers(dest="command", required=True)
    cu = sub.add_parser("create-user", help="Créer un utilisateur (admin, agent ou client)")
    cu.add_argument("--email", required=True)
    cu.add_argument("--role", choices=["customer", "support_agent", "admin"], required=True)
    cu.add_argument("--full-name")
    cu.add_argument("--department", default="general")
    cu.add_argument("--max-load", type=int, default=10)
    args = parser.parse_args()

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
