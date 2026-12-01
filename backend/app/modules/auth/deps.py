import uuid

import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.security import decode_access_token
from app.db.session import get_db
from app.modules.auth.models import User

_bearer = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None:
        raise ApiError(401, "NOT_AUTHENTICATED", "Authentification requise",
                       headers={"WWW-Authenticate": "Bearer"})
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = uuid.UUID(payload["sub"])
    except jwt.ExpiredSignatureError:
        raise ApiError(401, "TOKEN_EXPIRED", "Jeton expiré", headers={"WWW-Authenticate": "Bearer"})
    except (jwt.InvalidTokenError, ValueError):
        raise ApiError(401, "TOKEN_INVALID", "Jeton invalide", headers={"WWW-Authenticate": "Bearer"})

    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise ApiError(401, "TOKEN_INVALID", "Jeton invalide", headers={"WWW-Authenticate": "Bearer"})
    return user


def require_roles(*allowed: str):
    """Dépendance RBAC : le contrôle est fait côté serveur sur chaque route (FR-004)."""

    def checker(user: User = Depends(get_current_user)) -> User:
        if user.role.name not in allowed:
            raise ApiError(403, "FORBIDDEN", "Droits insuffisants pour cette action")
        return user

    return checker
