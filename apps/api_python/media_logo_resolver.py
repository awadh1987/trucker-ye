"""Universal server-side tenant brand logo resolver for Trucker OS PDF & print engines.

Resolves any stored logo representation (local confined disk path, `/api/v2/media/...`,
`/uploads/...`, full `https://<tenant>/...` mapped to local disk, or existing `data:image/...` URI)
into an inline base64 `data:image/...;base64,...` URI with optional WEBP->PNG conversion for
WeasyPrint/PDF compatibility and zero HTTP loopback or auth failures.
"""
from __future__ import annotations

import base64
import io
import os
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

MAX_LOGO_BYTES = 2 * 1024 * 1024

_EXT_TO_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".gif": "image/gif",
}


def _confined_roots() -> list[Path]:
    env_uploads = (os.getenv("TRUCKER_UPLOADS_DIR") or "").strip()
    candidates = [
        Path(env_uploads) if env_uploads else Path("/srv/trucker-ye/data/uploads"),
        Path("/srv/trucker-ye/data"),
        Path("/srv/trucker-ye/app/apps/web-marketplace/public"),
    ]
    roots: list[Path] = []
    for p in candidates:
        try:
            rp = p.resolve()
            if rp.exists() and rp not in roots:
                roots.append(rp)
        except OSError:
            continue
    return roots


def _is_svg_safe(raw: bytes) -> bool:
    import re

    content = raw.decode("utf-8", errors="ignore").lower()
    forbidden = (
        "<script",
        "<foreignobject",
        "<object",
        "<embed",
        "<iframe",
        "<animate",
        "<set",
        "<use",
        "xlink:href",
        "javascript:",
        "vbscript:",
        "data:text/html",
    )
    if any(tok in content for tok in forbidden):
        return False
    if re.search(r"\bon[a-z]+\s*=", content):
        return False
    return True


def _convert_webp_to_png(raw: bytes) -> tuple[bytes, str]:
    try:
        from PIL import Image  # type: ignore

        with Image.open(io.BytesIO(raw)) as img:
            out = io.BytesIO()
            img.convert("RGBA").save(out, format="PNG")
            return out.getvalue(), "image/png"
    except Exception:
        return raw, "image/webp"


def resolve_tenant_logo_data_uri(
    raw_logo_url: Optional[str],
    *,
    convert_webp_to_png: bool = True,
) -> Optional[str]:
    """Resolve any tenant logo reference into a self-contained base64 data URI."""
    raw = (raw_logo_url or "").strip()
    if not raw:
        return None

    # 1. Existing inline data:image/... URI
    if raw.lower().startswith("data:image/"):
        header, _, payload = raw.partition(",")
        if not payload:
            return None
        if ";base64" in header.lower():
            try:
                decoded = base64.b64decode(payload, validate=False)
            except Exception:
                return None
            if not decoded or len(decoded) > MAX_LOGO_BYTES:
                return None
            mime = header[5:].split(";")[0].strip().lower()
            if mime == "image/svg+xml" and not _is_svg_safe(decoded):
                return None
            if mime == "image/webp" and convert_webp_to_png:
                decoded, mime = _convert_webp_to_png(decoded)
            return f"data:{mime};base64,{base64.b64encode(decoded).decode('ascii')}"
        return None

    # 2. Map full https://<tenant>/... URL back to local path
    rel_path = raw
    if raw.lower().startswith(("http://", "https://")):
        parsed = urlparse(raw)
        rel_path = parsed.path or ""

    if ".." in rel_path or "\\" in rel_path or "\x00" in rel_path:
        return None

    # Normalize `/api/v2/media/...` -> relative to `/srv/trucker-ye/data/uploads`
    candidates_rel: list[str] = []
    if rel_path.startswith("/api/v2/media/"):
        candidates_rel.append(rel_path[len("/api/v2/media/"):].lstrip("/"))
    elif rel_path.startswith("/v2/media/"):
        candidates_rel.append(rel_path[len("/v2/media/"):].lstrip("/"))
    elif rel_path.startswith("/uploads/"):
        candidates_rel.append(rel_path[len("/uploads/"):].lstrip("/"))
        candidates_rel.append(rel_path.lstrip("/"))
    elif rel_path.startswith("/"):
        candidates_rel.append(rel_path.lstrip("/"))
    else:
        candidates_rel.append(rel_path)

    roots = _confined_roots()
    for root in roots:
        for rel in candidates_rel:
            try:
                candidate = (root / rel).resolve()
                candidate.relative_to(root)
            except (ValueError, OSError):
                continue
            if not candidate.is_file():
                continue
            ext = candidate.suffix.lower()
            mime = _EXT_TO_MIME.get(ext)
            if not mime:
                continue
            try:
                data = candidate.read_bytes()
            except OSError:
                continue
            if not data or len(data) > MAX_LOGO_BYTES:
                continue
            if ext == ".svg" and not _is_svg_safe(data):
                continue
            if mime == "image/webp" and convert_webp_to_png:
                data, mime = _convert_webp_to_png(data)
            return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"

    return None
