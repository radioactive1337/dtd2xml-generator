"""Database query service for hybrid XML data population."""

from __future__ import annotations

import asyncio
import hashlib
import logging
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

import asyncpg
import oracledb
from lxml import etree
from pydantic import BaseModel

from app.config import DatabaseConfig, load_database_settings
from app.core.dtd_models import DTDSchema
from app.core.logging_config import truncate
from app.core.xml_tree import (
    ProtectedAttrs,
    element_path,
    find_elements_by_dot_path,
    is_fillable_attribute_value,
)
from app.services.oracle_client import ensure_oracle_thick_mode, map_oracle_client_error
from app.services.sql_safety import validate_readonly_select
from app.user_context import UserContext

logger = logging.getLogger(__name__)

_POOL_MIN_SIZE = 1
_POOL_MAX_SIZE = 10


def _create_oracle_pool(cfg: DatabaseConfig, password: str) -> oracledb.ConnectionPool:
    ensure_oracle_thick_mode(required=True)
    if oracledb.is_thin_mode():
        raise RuntimeError("Oracle thick mode is required but the driver is still in thin mode.")
    return oracledb.create_pool(
        user=cfg.user, password=password, dsn=_oracle_dsn(cfg),
        min=_POOL_MIN_SIZE, max=_POOL_MAX_SIZE, increment=1,
    )


async def _create_pool(cfg: DatabaseConfig, password: str):
    driver = cfg.driver.lower()
    if driver == "postgresql":
        return await asyncpg.create_pool(
            host=cfg.host, port=cfg.port, user=cfg.user, password=password,
            database=cfg.database, min_size=_POOL_MIN_SIZE, max_size=_POOL_MAX_SIZE,
        )
    if driver in {"oracle", "oracledb"}:
        return await asyncio.to_thread(_create_oracle_pool, cfg, password)
    raise ValueError(f"Unsupported database driver: {cfg.driver}")


@dataclass
class _PoolEntry:
    config: DatabaseConfig
    password_digest: bytes = field(repr=False)
    creation: asyncio.Task = field(repr=False)
    users: int = 0
    idle: asyncio.Event = field(default_factory=asyncio.Event)

    async def close_when_idle(self) -> None:
        await self.idle.wait()
        try:
            pool = await self.creation
        except Exception:
            return  # Failed creation has no connections to release.
        try:
            if self.config.driver.lower() == "postgresql":
                await pool.close()
            else:
                await asyncio.to_thread(pool.close)
        except Exception:
            logger.exception("Could not close database pool [alias=%s]", self.config.alias)


_pools: dict[tuple[str, str], _PoolEntry] = {}
_pool_lock = asyncio.Lock()
_closing: set[asyncio.Task] = set()


def _retire(key: tuple[str, str]) -> None:
    # Called under the registry lock. No new borrower can see this entry.
    entry = _pools.pop(key)
    task = asyncio.create_task(entry.close_when_idle())
    _closing.add(task)
    task.add_done_callback(_closing.discard)


async def invalidate_db_alias(alias: str) -> None:
    async with _pool_lock:
        for key in list(_pools):
            if key[1] == alias:
                _retire(key)


@asynccontextmanager
async def _borrow_pool(user: UserContext, alias: str):
    key = (user.user_id, alias)
    async with _pool_lock:
        settings = load_database_settings(alias)
        if settings is None:
            for other in list(_pools):
                if other[1] == alias:
                    _retire(other)
            raise ValueError(f"Database alias '{alias}' not found in connections")

        cfg, password = settings
        digest = hashlib.sha256(password.encode()).digest()
        for other, entry in list(_pools.items()):
            if other[1] == alias and (entry.config != cfg or entry.password_digest != digest):
                _retire(other)
        entry = _pools.get(key)
        if entry is None:
            # Concurrent requests share initialization without holding the
            # registry lock during driver I/O.
            entry = _PoolEntry(cfg, digest, asyncio.create_task(_create_pool(cfg, password)))
            _pools[key] = entry
        entry.users += 1
        entry.idle.clear()

    try:
        try:
            pool = await asyncio.shield(entry.creation)
        except Exception:
            async with _pool_lock:
                if _pools.get(key) is entry:
                    _pools.pop(key)
            raise
        yield cfg.driver.lower(), pool
    except Exception as exc:
        logger.error("Database operation failed [alias=%s driver=%s error=%s]",
                     alias, cfg.driver, type(exc).__name__)
        raise
    finally:
        entry.users -= 1
        if not entry.users:
            entry.idle.set()


async def close_db_pools() -> None:
    async with _pool_lock:
        for key in list(_pools):
            _retire(key)
    if _closing:
        await asyncio.gather(*list(_closing))


class SqlMapping(BaseModel):
    """Declarative mapping from a SQL query result to XML element attributes."""

    query: str
    target_element: str
    fields: dict[str, str]  # db_column -> xml_attribute (optionally prefixed with @)
    db_alias: str | None = None
    target_path: str | None = None


def _normalize_value(value: Any) -> Any:
    if hasattr(value, "read"):
        return value.read()
    return value


def _rows_to_dicts(columns: list[str], rows: list[tuple[Any, ...]]) -> list[dict[str, Any]]:
    normalized_columns = [col.lower() for col in columns]
    return [
        {
            col: _normalize_value(val)
            for col, val in zip(normalized_columns, row, strict=True)
        }
        for row in rows
    ]


def _oracle_dsn(cfg: DatabaseConfig) -> str:
    if cfg.sid:
        return oracledb.makedsn(cfg.host, cfg.port, sid=cfg.sid)
    return oracledb.makedsn(cfg.host, cfg.port, service_name=cfg.database)


def _oracle_columns_sync(pool: oracledb.ConnectionPool, sql: str) -> list[str]:
    conn = pool.acquire()
    try:
        with conn.cursor() as cursor:
            cursor.execute(sql)
            if cursor.description is None:
                return []
            return [col[0].lower() for col in cursor.description]
    finally:
        pool.release(conn)


def _oracle_ping_sync(pool: oracledb.ConnectionPool) -> None:
    conn = pool.acquire()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT 1 FROM DUAL")
            cursor.fetchone()
    finally:
        pool.release(conn)


def _oracle_query_sync(
    pool: oracledb.ConnectionPool,
    sql: str,
) -> list[dict[str, Any]]:
    """Run Oracle SQL via synchronous thick-mode connection pool.

    ``connect_async`` can still attempt thin mode on some Windows setups even after
    ``init_oracle_client()``, so thick mode queries use the sync driver in a worker
    thread instead.
    """
    conn = pool.acquire()
    try:
        with conn.cursor() as cursor:
            cursor.arraysize = 1
            cursor.prefetchrows = 1
            cursor.execute(sql)
            if cursor.description is None:
                return []
            columns = [col[0] for col in cursor.description]
            row = cursor.fetchone()
            if row is None:
                return []
            return _rows_to_dicts(columns, [row])
    finally:
        pool.release(conn)


async def _oracle_call(func, *args):
    # Cancelling an asyncio waiter does not stop the Oracle worker thread.
    # Retain the lease until the worker has released its connection.
    worker = asyncio.create_task(asyncio.to_thread(func, *args))
    try:
        return await asyncio.shield(worker)
    except asyncio.CancelledError:
        await asyncio.gather(worker, return_exceptions=True)
        raise
    except oracledb.Error as exc:
        mapped = map_oracle_client_error(exc)
        if mapped is not None:
            raise mapped from exc
        raise


class DBService:
    """Execute SQL queries against configured database aliases."""

    def __init__(self, user: UserContext) -> None:
        self.user = user

    async def test_connection(self, alias: str) -> str:
        async with _borrow_pool(self.user, alias) as (driver, pool):
            if driver == "postgresql":
                async with pool.acquire() as conn:
                    await conn.fetchval("SELECT 1")
            else:
                await _oracle_call(_oracle_ping_sync, pool)
            return f"Connected ({driver})"

    async def run_query(self, alias: str, sql: str) -> list[dict[str, Any]]:
        sql = validate_readonly_select(sql)
        async with _borrow_pool(self.user, alias) as (driver, pool):
            if driver != "postgresql":
                return await _oracle_call(_oracle_query_sync, pool, sql)
            async with pool.acquire() as conn:
                await conn.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
                row = await conn.fetchrow(sql)
                if row is None:
                    return []
                return [{k.lower(): v for k, v in dict(row).items()}]

    async def get_query_columns(self, alias: str, sql: str) -> list[str]:
        sql = validate_readonly_select(sql)
        async with _borrow_pool(self.user, alias) as (driver, pool):
            if driver != "postgresql":
                return await _oracle_call(_oracle_columns_sync, pool, sql)
            async with pool.acquire() as conn:
                await conn.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
                prepared = await conn.prepare(sql)
                return [attr.name.lower() for attr in prepared.get_attributes()]

    async def populate_xml(
        self,
        xml_text: str,
        schema: DTDSchema,
        alias: str,
        sql: str,
    ) -> str:
        rows = await self.run_query(alias, sql)
        if not rows:
            raise ValueError("SQL query returned no rows")

        row = rows[0]
        root = etree.fromstring(xml_text.encode("utf-8"))
        self._apply_row_to_element(root, row, schema)
        return etree.tostring(
            root,
            pretty_print=True,
            encoding="UTF-8",
            xml_declaration=False,
        ).decode("UTF-8")

    def _apply_row_to_element(
        self,
        el: etree._Element,
        row: dict[str, Any],
        schema: DTDSchema,
    ) -> None:
        elem_def = schema.elements.get(el.tag)
        lower_row = {k.lower(): v for k, v in row.items()}

        for attr_name in list(el.attrib.keys()):
            value = self._find_value(attr_name, lower_row)
            if value is not None:
                el.set(attr_name, str(value))

        if elem_def and elem_def.content_model.kind == "PCDATA":
            for key, value in lower_row.items():
                if key == el.tag.lower() or key in (el.tag.lower(),):
                    el.text = str(value)
                    break
            else:
                if lower_row:
                    el.text = str(next(iter(lower_row.values())))

        for child in el:
            self._apply_row_to_element(child, row, schema)

    def _find_value(self, name: str, row: dict[str, Any]) -> Any:
        if name in row:
            return row[name]
        lower = name.lower()
        if lower in row:
            return row[lower]
        for key, value in row.items():
            if key.lower() == lower:
                return value
        return None

    async def apply_overrides(
        self,
        xml_text: str,
        sql_mappings: list[SqlMapping],
        *,
        fill_empty_only: bool = False,
        schema: DTDSchema | None = None,
    ) -> tuple[str, ProtectedAttrs, list[str]]:
        """Stage-1 pipeline: inject DB values into specific elements by tag or path.

        For every mapping, the first row of the SQL result is fetched once and its
        columns are written to the declared XML attributes of every matching element
        in the tree.  When ``target_path`` is set, only the element at that dot-path
        is updated; otherwise all elements with ``target_element`` are matched.
        When ``fill_empty_only`` is true, already-filled attributes are left in place
        and still marked protected. Returns the updated XML, protected attribute
        slots, and non-fatal warnings.
        """
        root = etree.fromstring(xml_text.encode("utf-8"))
        protected: set[tuple[tuple[str, int], ...], str] = set()
        warnings: list[str] = []

        active_mappings = [
            mapping
            for mapping in sql_mappings
            if mapping.query.strip() and mapping.target_element and mapping.db_alias
        ]

        async def _fetch_mapping_rows(mapping: SqlMapping) -> list[dict[str, Any]]:
            db_alias = mapping.db_alias
            if not db_alias:
                raise ValueError("db_alias is required for active mappings")
            try:
                return await self.run_query(db_alias, mapping.query)
            except Exception:
                logger.exception(
                    "DB override mapping failed [alias=%s element=%s path=%s fields=%s query=%s]",
                    mapping.db_alias,
                    mapping.target_element,
                    mapping.target_path,
                    list(mapping.fields.keys()),
                    truncate(mapping.query),
                )
                raise

        rows_by_mapping = await asyncio.gather(
            *[_fetch_mapping_rows(mapping) for mapping in active_mappings]
        )

        for mapping, rows in zip(active_mappings, rows_by_mapping, strict=True):
            if not rows:
                msg = (
                    f"DB override returned no rows "
                    f"[alias={mapping.db_alias} element={mapping.target_element}]"
                )
                logger.warning("%s query=%s", msg, truncate(mapping.query))
                warnings.append(msg)
                continue

            row = rows[0]
            lower_row: dict[str, str] = {
                k.lower(): str(v) for k, v in row.items() if v is not None
            }

            if mapping.target_path and mapping.target_path.strip():
                elements = find_elements_by_dot_path(root, mapping.target_path)
                if not elements:
                    msg = (
                        f"target_path not found: {mapping.target_path} "
                        f"(element={mapping.target_element})"
                    )
                    logger.warning(msg)
                    warnings.append(msg)
                    continue
            else:
                elements = list(root.iter(mapping.target_element))

            for el in elements:
                for db_col, xml_attr in mapping.fields.items():
                    value = lower_row.get(db_col.lower())
                    if value is None:
                        continue
                    # Accept both "inn" and "@inn" as XML attribute name notation.
                    attr_name = xml_attr.lstrip("@")
                    if not attr_name:
                        continue
                    if attr_name not in el.attrib:
                        warn = (
                            f"Skipped XML attribute '{attr_name}' on "
                            f"{mapping.target_element}: not present on the original element"
                        )
                        if warn not in warnings:
                            warnings.append(warn)
                        continue
                    if fill_empty_only:
                        existing = el.get(attr_name)
                        if existing is not None:
                            attr_def = None
                            if schema is not None:
                                elem_def = schema.elements.get(el.tag)
                                attr_def = (
                                    elem_def.attributes.get(attr_name) if elem_def else None
                                )
                            if not is_fillable_attribute_value(existing, attr_def=attr_def):
                                protected.add((element_path(el), attr_name))
                                continue
                    el.set(attr_name, value)
                    protected.add((element_path(el), attr_name))

        xml_out = etree.tostring(
            root,
            pretty_print=True,
            encoding="UTF-8",
            xml_declaration=False,
        ).decode("UTF-8")
        return xml_out, frozenset(protected), warnings


async def populate_with_db(
    user: UserContext,
    xml_text: str,
    schema: DTDSchema,
    alias: str,
    sql: str,
) -> str:
    """Populate XML by mapping the first SQL result row onto matching nodes."""
    return await DBService(user).populate_xml(xml_text, schema, alias, sql)


async def apply_db_overrides(
    user: UserContext,
    xml_text: str,
    sql_mappings: list[SqlMapping],
    *,
    fill_empty_only: bool = False,
    schema: DTDSchema | None = None,
) -> tuple[str, ProtectedAttrs, list[str]]:
    """Stage-1 of the fill pipeline: targeted DB injections before Git/LLM."""
    return await DBService(user).apply_overrides(
        xml_text,
        sql_mappings,
        fill_empty_only=fill_empty_only,
        schema=schema,
    )
