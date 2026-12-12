"""XML export endpoints."""

from __future__ import annotations

import re
from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse

from app.api.routes.generate import get_last_generated
from app.auth.sessions import get_current_user
from app.user_context import UserContext

router = APIRouter(prefix="/export", tags=["export"])

_ENCODING = re.compile(r"""^(\ufeff?\s*<\?xml\s+[^?]*?\bencoding\s*=\s*['"])([^'"]+)(?=['"])""", re.I)


def _xml_bytes(text: str) -> bytes:
    match = _ENCODING.match(text)
    if match:
        encoding = match[2].lower()
        if encoding in {"windows-1251", "cp1251", "cp-1251", "x-cp1251"}:
            try:
                return text.removeprefix("\ufeff").encode("cp1251")
            except UnicodeEncodeError:
                pass  # Keep the new characters by switching the entire file to UTF-8.
        if encoding != "utf-8":
            text = text[:match.start(2)] + "UTF-8" + text[match.end(2):]
    return text.encode("utf-8")


@router.get("/xml")
async def export_xml(
    schema_id: str = Query(...),
    filename: str = Query(default="generated.xml"),
    xml_text: str | None = Query(default=None),
    user: UserContext = Depends(get_current_user),
) -> StreamingResponse:
    content = xml_text or get_last_generated(user, schema_id)
    if not content:
        raise HTTPException(
            status_code=404,
            detail="No XML found. Generate XML first or pass xml_text parameter.",
        )

    if not filename.endswith(".xml"):
        filename = f"{filename}.xml"

    buffer = BytesIO(_xml_bytes(content))
    return StreamingResponse(
        buffer,
        media_type="application/xml",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
