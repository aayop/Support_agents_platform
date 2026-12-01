from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.auth import service
from app.modules.auth.deps import get_current_user
from app.modules.auth.models import User
from app.modules.auth.schemas import LoginIn, RefreshIn, RegisterIn, TokenOut, UserOut

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/register", status_code=201, response_model=UserOut)
def register(data: RegisterIn, db: Session = Depends(get_db)) -> UserOut:
    user = service.register_customer(db, data)
    return service.to_user_out(user)


@router.post("/login", response_model=TokenOut)
def login(data: LoginIn, db: Session = Depends(get_db)) -> TokenOut:
    user = service.authenticate(db, data.email, data.password)
    return service.issue_tokens(db, user)


@router.post("/refresh", response_model=TokenOut)
def refresh(data: RefreshIn, db: Session = Depends(get_db)) -> TokenOut:
    return service.rotate_refresh_token(db, data.refresh_token)


@router.post("/logout", status_code=204)
def logout(data: RefreshIn, db: Session = Depends(get_db)) -> Response:
    service.logout(db, data.refresh_token)
    return Response(status_code=204)


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)) -> UserOut:
    return service.to_user_out(user)
