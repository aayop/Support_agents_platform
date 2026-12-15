import uuid
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ApiError
from app.core.security import (
    as_utc,
    burn_verification_time,
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    utcnow,
    verify_password,
)
from app.modules.auth.models import Customer, RefreshToken, Role, SupportAgent, User
from app.modules.auth.schemas import RegisterIn, TokenOut, UserOut

ROLES = ("customer", "support_agent", "admin")
MAX_FAILED_ATTEMPTS = 5
LOCK_MINUTES = 15


def seed_roles(db: Session) -> None:
    existing = set(db.scalars(select(Role.name)))
    for name in ROLES:
        if name not in existing:
            db.add(Role(name=name))
    db.commit()


def normalize_email(email: str) -> str:
    return email.strip().lower()


def to_user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        role=user.role.name,
        full_name=user.customer.full_name if user.customer else None,
        language=user.customer.language if user.customer else None,
        agent_id=user.agent.id if user.agent else None,
    )


def create_user(db: Session, *, email: str, password: str, role_name: str,
                full_name: str | None = None, language: str = "fr",
                department: str = "general", max_load: int = 10) -> User:
    role = db.scalar(select(Role).where(Role.name == role_name))
    if role is None:
        raise ValueError(f"Rôle inconnu : {role_name}")
    user = User(email=normalize_email(email), password_hash=hash_password(password), role_id=role.id)
    if role_name == "customer":
        user.customer = Customer(full_name=full_name or email, language=language)
    elif role_name == "support_agent":
        user.agent = SupportAgent(department=department, max_load=max_load)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def register_customer(db: Session, data: RegisterIn) -> User:
    email = normalize_email(data.email)
    if db.scalar(select(User.id).where(User.email == email)):
        raise ApiError(409, "EMAIL_ALREADY_REGISTERED", "Un compte existe déjà avec cet email")
    try:
        return create_user(db, email=email, password=data.password, role_name="customer",
                           full_name=data.full_name, language=data.language)
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "EMAIL_ALREADY_REGISTERED", "Un compte existe déjà avec cet email")


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(User.email == normalize_email(email)))
    invalid = ApiError(401, "INVALID_CREDENTIALS", "Email ou mot de passe incorrect")
    now = utcnow()

    if user is None:
        burn_verification_time(password)
        raise invalid

    locked_until = as_utc(user.locked_until)
    if locked_until and locked_until > now:
        raise ApiError(429, "ACCOUNT_TEMPORARILY_LOCKED",
                       "Trop de tentatives, réessayez dans quelques minutes")
    if locked_until and locked_until <= now:
        user.locked_until = None
        user.failed_attempts = 0

    if not verify_password(password, user.password_hash):
        user.failed_attempts += 1
        if user.failed_attempts >= MAX_FAILED_ATTEMPTS:
            user.locked_until = now + timedelta(minutes=LOCK_MINUTES)
        db.commit()
        raise invalid

    if not user.is_active:
        raise ApiError(403, "ACCOUNT_DISABLED", "Ce compte est désactivé")

    user.failed_attempts = 0
    user.locked_until = None
    db.commit()
    return user


def issue_tokens(db: Session, user: User, family_id: uuid.UUID | None = None) -> TokenOut:
    settings = get_settings()
    access, expires_in = create_access_token(user.id, user.role.name)
    refresh = new_refresh_token()
    db.add(RefreshToken(
        user_id=user.id,
        family_id=family_id or uuid.uuid4(),
        token_hash=hash_token(refresh),
        expires_at=utcnow() + timedelta(days=settings.refresh_token_days),
    ))
    db.commit()
    return TokenOut(access_token=access, refresh_token=refresh, expires_in=expires_in,
                    user=to_user_out(user))


def _revoke_family(db: Session, family_id: uuid.UUID) -> None:
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )


def rotate_refresh_token(db: Session, raw_token: str) -> TokenOut:
    stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    if stored is None:
        raise ApiError(401, "REFRESH_TOKEN_INVALID", "Jeton de rafraîchissement invalide")

    # Jeton déjà utilisé ou révoqué : possible vol, on révoque toute la famille (FR-003).
    if stored.used_at is not None or stored.revoked_at is not None:
        _revoke_family(db, stored.family_id)
        db.commit()
        raise ApiError(401, "REFRESH_TOKEN_REUSED", "Jeton de rafraîchissement déjà utilisé")

    if as_utc(stored.expires_at) <= utcnow():
        raise ApiError(401, "REFRESH_TOKEN_EXPIRED", "Jeton de rafraîchissement expiré")

    user = db.get(User, stored.user_id)
    if user is None or not user.is_active:
        raise ApiError(401, "REFRESH_TOKEN_INVALID", "Jeton de rafraîchissement invalide")

    stored.used_at = utcnow()
    db.commit()
    return issue_tokens(db, user, family_id=stored.family_id)


def logout(db: Session, raw_token: str) -> None:
    stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    if stored is not None:
        _revoke_family(db, stored.family_id)
        db.commit()
