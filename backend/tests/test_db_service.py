"""Tests for database query service."""

from __future__ import annotations

import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import pytest_asyncio

from app import config
from app.config import DatabaseConfig
from app.services import db_service as db
from app.services.db_service import DBService, _oracle_dsn
from app.user_context import UserContext


def _oracle_cfg(**overrides) -> DatabaseConfig:
    defaults = {
        "alias": "ORACLE_DB",
        "driver": "oracle",
        "host": "db.example.com",
        "port": 1521,
        "database": "ORCLPDB1",
        "user": "app_user",
    }
    defaults.update(overrides)
    return DatabaseConfig(**defaults)


@pytest.fixture
def db_user(tmp_path) -> UserContext:
    root = tmp_path / "db-user"
    root.mkdir(parents=True, exist_ok=True)
    return UserContext(user_id="db-test", display_name="db", root=root)


def _save_db(password="secret", **overrides):
    cfg = _oracle_cfg(**overrides)
    raw = cfg.model_dump(exclude={"alias"})
    raw["password"] = password
    config._save_raw_shared_connections({"databases": {cfg.alias: raw}})


@pytest_asyncio.fixture(autouse=True)
async def _close_pools():
    yield
    await db.close_db_pools()


@pytest.mark.asyncio
async def test_run_query_rejects_unknown_driver(db_user):
    _save_db(driver="mysql")
    with pytest.raises(ValueError, match="Unsupported database driver: mysql"):
        await DBService(db_user).run_query("ORACLE_DB", "SELECT 1 FROM dual")


@pytest.mark.asyncio
async def test_run_query_oracle_returns_normalized_rows(db_user):
    _save_db()
    expected = [{"inn": "7701234567", "name": "Acme"}]
    with (
        patch.object(db, "_create_oracle_pool") as create,
        patch.object(db, "_oracle_query_sync", return_value=expected) as query,
    ):
        sql = "SELECT inn, name FROM company WHERE rownum = 1"
        assert await DBService(db_user).run_query("ORACLE_DB", sql) == expected
        query.assert_called_once_with(create.return_value, sql)


@pytest.mark.asyncio
async def test_run_query_rejects_non_select(db_user):
    _save_db()
    with pytest.raises(ValueError, match="Only SELECT queries are allowed"):
        await DBService(db_user).run_query("ORACLE_DB", "DROP TABLE company")


@pytest.mark.asyncio
async def test_get_query_columns_oracle_returns_description_columns(db_user):
    _save_db()
    with (
        patch.object(db, "_create_oracle_pool") as create,
        patch.object(db, "_oracle_columns_sync", return_value=["inn", "name"]) as columns,
    ):
        sql = "SELECT inn, name FROM company WHERE rownum = 1"
        assert await DBService(db_user).get_query_columns("ORACLE_DB", sql) == ["inn", "name"]
        columns.assert_called_once_with(create.return_value, sql)


def _pg_pool():
    pool = MagicMock()
    pool.close = AsyncMock()
    conn = pool.acquire.return_value.__aenter__.return_value
    conn.fetchrow.return_value = {"ID": 5}
    conn.prepare.return_value.get_attributes = MagicMock(return_value=[])
    return pool


@pytest.mark.asyncio
async def test_pool_shared_initialization_and_external_edit(db_user):
    _save_db(driver="postgresql")
    service = DBService(db_user)
    first, second = _pg_pool(), _pg_pool()
    with patch.object(db.asyncpg, "create_pool", new=AsyncMock(side_effect=[first, second])) as create:
        await asyncio.gather(*(service.test_connection("ORACLE_DB") for _ in range(5)))
        assert create.await_count == 1
        assert await service.run_query("ORACLE_DB", "SELECT 1") == [{"id": 5}]
        path = config._shared_connections_path()
        raw = json.loads(path.read_text())
        raw["databases"]["ORACLE_DB"]["password"] = "new-secret"
        path.write_text(json.dumps(raw))
        await service.get_query_columns("ORACLE_DB", "SELECT 1")
        assert create.await_count == 2
        assert create.await_args.kwargs["password"] == "new-secret"
        await db.close_db_pools()
        first.close.assert_awaited_once()
        second.close.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [
    {"host": "new-host"}, {"port": 1522}, {"user": "other"}, {"database": "other"},
    {"sid": "other"}, {"password": "other"}, {"driver": "postgresql"},
])
async def test_change_retires_all_users_and_drains_inflight(db_user, change):
    _save_db()
    other = UserContext("second", "second", db_user.root)
    old, idle = MagicMock(), MagicMock()
    new = _pg_pool() if "driver" in change else MagicMock()
    with patch.object(db, "_create_pool", side_effect=[old, idle, new]) as create:
        async with db._borrow_pool(db_user, "ORACLE_DB") as (_, active):
            assert active is old
            async with db._borrow_pool(other, "ORACLE_DB"):
                pass
            _save_db(**change)
            async with db._borrow_pool(other, "ORACLE_DB") as (_, replacement):
                assert replacement is new
            assert create.await_count == 3
            old.close.assert_not_called()
        await db.close_db_pools()
        for pool in (old, idle, new):
            pool.close.assert_called_once()


@pytest.mark.asyncio
async def test_deleted_alias_and_failed_initialization(db_user):
    _save_db()
    pool = MagicMock()
    with patch.object(db, "_create_pool", side_effect=[RuntimeError("offline"), pool]):
        with pytest.raises(RuntimeError, match="offline"):
            async with db._borrow_pool(db_user, "ORACLE_DB"):
                pass
        async with db._borrow_pool(db_user, "ORACLE_DB"):
            pass
        config._save_raw_shared_connections({"databases": {}})
        with pytest.raises(ValueError, match="not found"):
            await DBService(db_user).test_connection("ORACLE_DB")
        await db.close_db_pools()
        pool.close.assert_called_once()


@pytest.mark.asyncio
async def test_admin_update_and_delete_retire_pools_immediately(db_user):
    from app.api.routes.admin import admin_delete_database_alias, admin_update_database_alias
    from app.api.routes.config import DatabaseUpdateRequest

    _save_db(sid="old")
    first, second = MagicMock(), MagicMock()
    with patch.object(db, "_create_pool", side_effect=[first, second]):
        async with db._borrow_pool(db_user, "ORACLE_DB"):
            updated = await admin_update_database_alias(
                "ORACLE_DB", DatabaseUpdateRequest(sid=None, host="new"), db_user
            )
            assert updated.sid is None and updated.host == "new"
            assert not db._pools
            first.close.assert_not_called()
        async with db._borrow_pool(db_user, "ORACLE_DB") as (_, active):
            assert active is second
        await admin_delete_database_alias("ORACLE_DB", db_user)
        assert not db._pools
        await db.close_db_pools()
        first.close.assert_called_once()
        second.close.assert_called_once()


def test_oracle_dsn_uses_service_name_by_default():
    dsn = _oracle_dsn(_oracle_cfg())
    assert "ORCLPDB1" in dsn


def test_oracle_dsn_uses_sid_when_configured():
    dsn = _oracle_dsn(_oracle_cfg(database="", sid="ORCL"))
    assert "ORCL" in dsn
