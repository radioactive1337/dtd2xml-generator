"""Signed cookie session helpers."""

from __future__ import annotations

import hmac
import os
import secrets

from fastapi import Depends, HTTPException, Request
from starlette.middleware.sessions import SessionMiddleware

from app.auth.users import UserRecord, get_user_by_id, is_user_admin, touch_user
from app.config import get_session_secret, is_auth_disabled
from app.user_context import UserContext, dev_user_context, get_user_context_for_session

SESSION_USER_ID = "user_id"
SESSION_DISPLAY_NAME = "display_name"


def _admin_stamp(user_id: str, password: str) -> str:
    # Session cookies are signed but readable. Never put a password or an
    # unkeyed password hash in them.
    return hmac.digest(
        get_session_secret().encode(), f"admin-v1:{user_id}:{password}".encode(), "sha256"
    ).hex()


def install_session_middleware(app) -> None:
    app.add_middleware(
        SessionMiddleware,
        secret_key=get_session_secret(),
        session_cookie="xmlgen_session",
        max_age=60 * 60 * 24 * 30,
        same_site="lax",
        https_only=os.getenv("SESSION_SECURE", "").lower() in {"1", "true", "yes"},
    )


def set_session_user(request: Request, user: UserRecord, password: str | None = None) -> None:
    stamp = None
    if user.is_admin:
        expected = os.getenv("ADMIN_PASSWORD", "")
        if not expected.strip():
            raise HTTPException(503, detail={
                "code": "admin_password_not_configured",
                "message": "Вход администратора отключён. Задайте ADMIN_PASSWORD на сервере.",
            })
        if not password:
            raise HTTPException(401, detail={
                "code": "admin_password_required", "message": "Введите пароль администратора.",
            })
        if not secrets.compare_digest(password.encode(), expected.encode()):
            raise HTTPException(401, detail={
                "code": "invalid_admin_password", "message": "Неверный пароль администратора.",
            })
        stamp = _admin_stamp(user.id, expected)

    request.session.clear()
    if stamp:
        request.session["admin_stamp"] = stamp
    request.session[SESSION_USER_ID] = user.id
    request.session[SESSION_DISPLAY_NAME] = user.display_name
    touch_user(user.id)


def clear_session(request: Request) -> None:
    request.session.clear()


def get_session_user_id(request: Request) -> str | None:
    value = request.session.get(SESSION_USER_ID)
    if not value:
        return None
    return str(value)


def session_record(request: Request) -> UserRecord | None:
    user_id = get_session_user_id(request)
    if not user_id:
        return None
    record = get_user_by_id(user_id)
    if record and record.is_admin:
        password = os.getenv("ADMIN_PASSWORD", "")
        if not password.strip() or not secrets.compare_digest(
            request.session.get("admin_stamp", ""), _admin_stamp(user_id, password)
        ):
            record = None
    if record is None:
        clear_session(request)
    return record


async def get_current_user(request: Request) -> UserContext:
    if is_auth_disabled():
        return dev_user_context()

    record = session_record(request)
    if record is None:
        raise HTTPException(status_code=401, detail="Not authenticated")

    return get_user_context_for_session(record.id, record.display_name)


async def get_current_admin(request: Request) -> UserContext:
    if is_auth_disabled():
        raise HTTPException(status_code=403, detail="Admin access requires authentication")

    user = await get_current_user(request)
    if not is_user_admin(user.user_id):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


async def get_optional_user(request: Request) -> UserContext | None:
    if is_auth_disabled():
        return dev_user_context()
    record = session_record(request)
    if record is None:
        return None
    return get_user_context_for_session(record.id, record.display_name)


CurrentUser = Depends(get_current_user)
