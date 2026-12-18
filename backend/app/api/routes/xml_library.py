"""XML library API: shared reference documents and per-user personal repository."""

from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.auth.sessions import get_current_user
from app.config import (
    ReferenceXmlSettings,
    get_reference_xml_settings,
    git_auth_configured,
    reference_xml_cache_dir,
    reference_xml_requires_https_token,
    reference_xml_root,
    resolve_git_auth,
)
from app.api.routes.dtd import get_merged_schema
from app.core.xml_tree import git_push_attribute_fill_error
from app.services import reference_xml_service as ref_service
from app.services.attribute_rules_service import (
    format_push_rule_error,
    push_warnings_ack_detail,
    validate_document,
)
from app.services.git_identity_service import ensure_git_commit_author
from app.services.git_push_service import push_document
from app.services.personal_document_storage import library_write_lock, publish_json
from app.services.personal_folder_service import (
    create_folder,
    delete_folder,
    list_folders,
    rename_folder,
    resolve_folder_assignment,
)
from app.services.reference_xml_sync import GitAuth, load_sync_state, sync_reference_repository
from app.services.xml_structure_service import XmlParseError, peek_root_element
from app.services.xml_share_service import (
    ShareDocumentRequest,
    ShareDocumentResponse,
    share_document,
)
from app.user_context import UserContext

router = APIRouter(prefix="/xml-library", tags=["xml-library"])
logger = logging.getLogger(__name__)


class SharedStatusResponse(BaseModel):
    enabled: bool
    configured: bool = False
    push_enabled: bool = False
    git_configured: bool = False
    git_auth_required: bool = False
    last_sync: str | None = None
    commit_sha: str | None = None
    categories_count: int = 0
    message: str | None = None


class SyncResponse(BaseModel):
    status: str
    commit_sha: str | None = None
    synced_at: str
    message: str


class PushToGitRequest(BaseModel):
    xml_text: str
    filename: str
    root_element: str = ""
    schema_id: str
    commit_message: str | None = None
    acknowledge_warnings: bool = False


class PushToGitResponse(BaseModel):
    status: str
    commit_sha: str | None = None
    path: str
    message: str
    overwritten: bool = False
    warnings: list[str] = Field(default_factory=list)


class CategoryResponse(BaseModel):
    name: str
    document_count: int
    root_element: str | None = None


class DocumentSummaryResponse(BaseModel):
    doc_id: str
    title: str
    filename: str


class SharedDocumentResponse(BaseModel):
    xml_text: str
    title: str
    category: str
    filename: str
    doc_id: str


class PersonalDocumentSummary(BaseModel):
    name: str
    schema_id: str = ""
    category: str = ""
    folder: str = ""
    description: str = ""
    created_at: str = ""
    updated_at: str = ""
    shared_by_id: str | None = None
    shared_by_name: str | None = None
    shared_at: str | None = None


class PersonalDocumentData(BaseModel):
    name: str
    schema_id: str = ""
    category: str = "free-document"
    folder: str = ""
    description: str = ""
    created_at: str | None = None
    updated_at: str | None = None
    xml_text: str = ""
    content_version: str | None = None
    shared_by_id: str | None = None
    shared_by_name: str | None = None
    shared_at: str | None = None


class PersonalFolderListResponse(BaseModel):
    folders: list[str]


class PersonalFolderNameRequest(BaseModel):
    name: str = Field(min_length=1)


class PersonalDocumentFolderRequest(BaseModel):
    folder: str = ""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _safe_name(name: str) -> str:
    if not re.match(r"^[\w\-. ()]+$", name):
        raise HTTPException(status_code=400, detail="Invalid document name")
    return name


def _require_settings() -> ReferenceXmlSettings:
    settings = get_reference_xml_settings()
    if settings is None:
        raise HTTPException(
            status_code=503,
            detail="Reference XML library is not configured",
        )
    return settings


def _require_push_settings() -> ReferenceXmlSettings:
    settings = _require_settings()
    if not settings.push_enabled:
        raise HTTPException(status_code=503, detail="Git push is not enabled")
    return settings


def _git_auth_for_user(user: UserContext, settings: ReferenceXmlSettings) -> GitAuth:
    token, git_user = resolve_git_auth(user)
    if reference_xml_requires_https_token(settings) and not token:
        raise HTTPException(
            status_code=400,
            detail="Git token is not configured. Add it in Settings.",
        )
    return GitAuth(token=token, git_user=git_user)


def _require_root() -> Path:
    root = reference_xml_root()
    if root is None or not root.is_dir():
        raise HTTPException(
            status_code=503,
            detail="Reference XML library is not configured",
        )
    return root


def _personal_path(user: UserContext, name: str) -> Path:
    user.xml_documents_dir.mkdir(parents=True, exist_ok=True)
    return user.xml_documents_dir / f"{_safe_name(name)}.json"


@router.get("/shared/status", response_model=SharedStatusResponse)
async def shared_status(
    user: UserContext = Depends(get_current_user),
) -> SharedStatusResponse:
    settings = get_reference_xml_settings()
    if settings is None:
        return SharedStatusResponse(enabled=False, configured=False)

    root = reference_xml_root()
    cache_dir = reference_xml_cache_dir()
    state = load_sync_state(cache_dir) if cache_dir else {}
    categories_count = len(ref_service.list_categories(root)) if root and root.is_dir() else 0
    auth_required = reference_xml_requires_https_token(settings)

    return SharedStatusResponse(
        enabled=True,
        configured=root is not None and root.is_dir(),
        push_enabled=settings.push_enabled,
        git_configured=git_auth_configured(user),
        git_auth_required=auth_required,
        last_sync=state.get("last_sync"),
        commit_sha=state.get("commit_sha"),
        categories_count=categories_count,
        message=state.get("message"),
    )


@router.post("/shared/sync", response_model=SyncResponse)
async def shared_sync(
    user: UserContext = Depends(get_current_user),
) -> SyncResponse:
    settings = _require_settings()
    git_auth = _git_auth_for_user(user, settings)
    result = await sync_reference_repository(settings, git_auth=git_auth)
    return SyncResponse(
        status=result.status,
        commit_sha=result.commit_sha,
        synced_at=result.synced_at,
        message=result.message,
    )


def _root_element_from_xml(xml_text: str) -> str:
    """Folder name for Git push: always the document element, never the UI selection."""
    try:
        name = peek_root_element(xml_text)
    except XmlParseError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Не удалось определить корневой элемент документа: {exc}",
        ) from exc
    if ":" in name:
        name = name.rsplit(":", 1)[-1]
    return name


@router.post("/shared/push", response_model=PushToGitResponse)
async def push_to_git(
    body: PushToGitRequest,
    user: UserContext = Depends(get_current_user),
) -> PushToGitResponse:
    settings = _require_push_settings()
    schema = get_merged_schema(user, body.schema_id)
    fill_error = git_push_attribute_fill_error(body.xml_text, schema)
    if fill_error:
        raise HTTPException(status_code=400, detail=fill_error)

    rule_report = validate_document(body.xml_text, schema, context="git_push")
    rule_error = format_push_rule_error(rule_report)
    if rule_error:
        raise HTTPException(status_code=400, detail=rule_error)
    if rule_report.has_warnings and not body.acknowledge_warnings:
        raise HTTPException(status_code=409, detail=push_warnings_ack_detail(rule_report))
    push_warnings = [v.message for v in rule_report.warnings]

    root_element = _root_element_from_xml(body.xml_text)
    git_auth = _git_auth_for_user(user, settings)
    author_name, author_email = ensure_git_commit_author(user, settings)
    result = await push_document(
        settings,
        git_auth=git_auth,
        root_element=root_element,
        filename=body.filename,
        xml_text=body.xml_text,
        author_name=author_name,
        author_email=author_email,
        commit_message=body.commit_message,
    )
    if result.status == "ok":
        await sync_reference_repository(settings, git_auth=git_auth)
    return PushToGitResponse(
        status=result.status,
        commit_sha=result.commit_sha,
        path=result.path,
        message=result.message,
        overwritten=result.overwritten,
        warnings=push_warnings,
    )


@router.get("/shared/categories", response_model=list[CategoryResponse])
async def list_shared_categories(
    root_element: str | None = Query(default=None),
    _user: UserContext = Depends(get_current_user),
) -> list[CategoryResponse]:
    root = _require_root()
    return [
        CategoryResponse(
            name=c.name,
            document_count=c.document_count,
            root_element=c.root_element,
        )
        for c in ref_service.list_categories(root, root_element=root_element)
    ]


@router.get(
    "/shared/categories/{category}",
    response_model=list[DocumentSummaryResponse],
)
async def list_shared_documents(
    category: str,
    _user: UserContext = Depends(get_current_user),
) -> list[DocumentSummaryResponse]:
    root = _require_root()
    return [
        DocumentSummaryResponse(doc_id=d.doc_id, title=d.title, filename=d.filename)
        for d in ref_service.list_documents(root, category)
    ]


@router.get(
    "/shared/categories/{category}/{doc_id}",
    response_model=SharedDocumentResponse,
)
async def load_shared_document(
    category: str,
    doc_id: str,
    _user: UserContext = Depends(get_current_user),
) -> SharedDocumentResponse:
    root = _require_root()
    entry = ref_service.load_document(root, category, doc_id)
    return SharedDocumentResponse(
        xml_text=entry.xml_text,
        title=entry.title,
        category=entry.category,
        filename=entry.filename,
        doc_id=entry.doc_id,
    )


@router.get("/personal/folders", response_model=PersonalFolderListResponse)
def list_personal_folders(
    user: UserContext = Depends(get_current_user),
) -> PersonalFolderListResponse:
    return PersonalFolderListResponse(folders=list_folders(user))


@router.post("/personal/folders", response_model=PersonalFolderListResponse)
def create_personal_folder(
    body: PersonalFolderNameRequest,
    user: UserContext = Depends(get_current_user),
) -> PersonalFolderListResponse:
    return PersonalFolderListResponse(folders=create_folder(user, body.name))


@router.patch("/personal/folders/{name}", response_model=PersonalFolderListResponse)
def rename_personal_folder(
    name: str,
    body: PersonalFolderNameRequest,
    user: UserContext = Depends(get_current_user),
) -> PersonalFolderListResponse:
    return PersonalFolderListResponse(folders=rename_folder(user, name, body.name))


@router.delete("/personal/folders/{name}", response_model=PersonalFolderListResponse)
def delete_personal_folder(
    name: str,
    user: UserContext = Depends(get_current_user),
) -> PersonalFolderListResponse:
    return PersonalFolderListResponse(folders=delete_folder(user, name))


@router.get("/personal", response_model=list[PersonalDocumentSummary])
def list_personal_documents(
    schema_id: str | None = Query(default=None),
    user: UserContext = Depends(get_current_user),
) -> list[PersonalDocumentSummary]:
    user.xml_documents_dir.mkdir(parents=True, exist_ok=True)
    summaries: list[PersonalDocumentSummary] = []
    with library_write_lock(user.xml_documents_dir):
        for path in sorted(user.xml_documents_dir.glob("*.json")):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError) as exc:
                logger.warning("Skipping unreadable personal document %s: %s", path.name, exc)
                continue
            doc_schema = data.get("schema_id", "")
            if schema_id and doc_schema != schema_id:
                continue
            summaries.append(
                PersonalDocumentSummary(
                    name=data.get("name", path.stem),
                    schema_id=doc_schema,
                    category=data.get("category", ""),
                    folder=data.get("folder", "") or "",
                    description=data.get("description", ""),
                    created_at=data.get("created_at", ""),
                    updated_at=data.get("updated_at", ""),
                    shared_by_id=data.get("shared_by_id"),
                    shared_by_name=data.get("shared_by_name"),
                    shared_at=data.get("shared_at"),
                )
            )
    return summaries


@router.post("/share", response_model=ShareDocumentResponse)
def share_personal_document(
    body: ShareDocumentRequest,
    user: UserContext = Depends(get_current_user),
) -> ShareDocumentResponse:
    return share_document(user, body)


def _content_version(xml_text: str) -> str:
    return hashlib.sha256(xml_text.encode("utf-8")).hexdigest()


def _record_data(payload: dict) -> PersonalDocumentData:
    return PersonalDocumentData(**{
        **payload, "content_version": _content_version(payload.get("xml_text", "")),
    })


def _read_personal_record(path: Path, name: str) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Personal document '{name}' not found") from exc


@router.post("/personal", response_model=PersonalDocumentData)
def save_personal_document(
    document: PersonalDocumentData,
    user: UserContext = Depends(get_current_user),
    create_only: bool = False,
) -> PersonalDocumentData:
    path = _personal_path(user, document.name)
    with library_write_lock(path.parent):
        if create_only and path.exists():
            existing = _read_personal_record(path, document.name)
            raise HTTPException(status_code=409, detail={
                "code": "document_name_exists",
                "message": "Документ с таким именем уже существует",
                "name": existing["name"],
                "folder": existing.get("folder", ""),
                "content_version": _content_version(existing.get("xml_text", "")),
            })
        now = _utc_now()
        payload = document.model_dump(exclude={"content_version"})
        payload["folder"] = resolve_folder_assignment(user, document.folder)
        payload["created_at"] = document.created_at or now
        payload["updated_at"] = now
        publish_json(path, payload)
    return _record_data(payload)


@router.get("/personal/{name}", response_model=PersonalDocumentData)
def load_personal_document(
    name: str,
    user: UserContext = Depends(get_current_user),
) -> PersonalDocumentData:
    path = _personal_path(user, name)
    with library_write_lock(path.parent):
        return _record_data(_read_personal_record(path, name))


@router.put("/personal/{name}", response_model=PersonalDocumentData)
def update_personal_document(
    name: str,
    document: PersonalDocumentData,
    user: UserContext = Depends(get_current_user),
    expected_version: str | None = None,
) -> PersonalDocumentData:
    safe = _safe_name(name)
    if document.name != safe:
        raise HTTPException(status_code=400, detail="Document name in body must match URL")
    path = _personal_path(user, name)
    with library_write_lock(path.parent):
        existing = _read_personal_record(path, name)
        current_xml = existing.get("xml_text", "")
        version = _content_version(current_xml)
        if expected_version is not None and expected_version != version and document.xml_text != current_xml:
            raise HTTPException(status_code=409, detail={
                "code": "document_version_conflict",
                "message": "The library document has changed since it was opened",
                "name": existing["name"],
                "folder": existing.get("folder", ""),
                "content_version": version,
            })
        now = _utc_now()
        payload = document.model_dump(exclude={"content_version"})
        payload["folder"] = (
            existing.get("folder", "") if expected_version is not None
            else resolve_folder_assignment(user, document.folder)
        )
        payload["created_at"] = existing.get("created_at") or now
        payload["updated_at"] = now
        publish_json(path, payload)
    return _record_data(payload)


@router.patch("/personal/{name}/folder", response_model=PersonalDocumentData)
def move_personal_document(
    name: str,
    body: PersonalDocumentFolderRequest,
    user: UserContext = Depends(get_current_user),
) -> PersonalDocumentData:
    path = _personal_path(user, name)
    with library_write_lock(path.parent):
        data = _read_personal_record(path, name)
        data["folder"] = resolve_folder_assignment(user, body.folder)
        data["updated_at"] = _utc_now()
        publish_json(path, data)
    return _record_data(data)


@router.delete("/personal/{name}")
def delete_personal_document(
    name: str,
    user: UserContext = Depends(get_current_user),
) -> dict[str, str]:
    path = _personal_path(user, name)
    with library_write_lock(path.parent):
        try:
            path.unlink()
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Personal document '{name}' not found") from exc
    return {"status": "deleted", "name": name}
