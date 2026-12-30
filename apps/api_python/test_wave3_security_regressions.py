"""Wave 3 targeted security & edge-case regression tests (QA-001)."""

from __future__ import annotations

import base64
import io
import zipfile

import pytest
from fastapi import HTTPException

from apps.api_python.custom_fields_service import _validate_single_value
from apps.api_python.driver_hrms_wps_service import _safe_csv_cell
from apps.api_python.enterprise_partners_router import _validate_asset_url
from apps.api_python.media_logo_resolver import _is_svg_safe
from apps.api_python.phase12_excel_importer import read_xlsx_sheets
from apps.api_python.tenant_db import normalize_async_dsn
from apps.api_python.workspace_webhooks_domains_router import _validate_webhook_url


def test_sec018_sqlite_path_confinement() -> None:
    with pytest.raises(ValueError, match="TRUCKER_TENANTS_DATA_DIR"):
        normalize_async_dsn("sqlite:////etc/passwd")
    with pytest.raises(ValueError, match="Invalid SQLite path"):
        normalize_async_dsn("sqlite:////srv/trucker-ye/data/../etc/passwd")


def test_sec018_pg_private_ip_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TRUCKER_ALLOW_PRIVATE_EXTERNAL_DB", raising=False)
    for dsn in (
        "postgresql://user:pass@127.0.0.1:5432/db",
        "postgresql://user:pass@169.254.169.254:5432/db",
        "postgresql://user:pass@10.0.0.5:5432/db",
        "postgresql://user:pass@192.168.1.10:5432/db",
    ):
        with pytest.raises(ValueError):
            normalize_async_dsn(dsn)


def test_sec013_webhook_ssrf_blocks_http_and_private_ips() -> None:
    with pytest.raises(HTTPException) as exc1:
        _validate_webhook_url("http://example.com/hook")
    assert exc1.value.status_code == 400
    for url in (
        "https://127.0.0.1/hook",
        "https://169.254.169.254/latest/meta-data/",
        "https://localhost/hook",
        "https://10.0.0.1/hook",
    ):
        with pytest.raises(HTTPException) as exc:
            _validate_webhook_url(url)
        assert exc.value.status_code == 400


def test_sec017_xlsx_rejects_doctype_xml() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe "boom">]><workbook/>',
        )
        zf.writestr("xl/_rels/workbook.xml.rels", "<Relationships/>")
    with pytest.raises(ValueError, match="Unsafe XML"):
        read_xlsx_sheets(buf.getvalue())


def test_sec020_svg_and_logo_url_validation() -> None:
    assert _is_svg_safe(b'<svg><circle r="10"/></svg>') is True
    assert _is_svg_safe(b'<svg><g onload="alert(1)"/></svg>') is False
    assert _is_svg_safe(b'<svg><script>alert(1)</script></svg>') is False
    assert _is_svg_safe(b'<svg><foreignObject/></svg>') is False
    assert _is_svg_safe(b'<svg><use xlink:href="x"/></svg>') is False

    assert _validate_asset_url("https://cdn.trucker-ye.online/logo.png").startswith("https://")
    assert _validate_asset_url("/api/v2/media/avatars/x.png") == "/api/v2/media/avatars/x.png"
    valid_b64 = "data:image/png;base64," + base64.b64encode(b"pngbytes").decode("ascii")
    assert _validate_asset_url(valid_b64) == valid_b64
    with pytest.raises(HTTPException) as exc:
        _validate_asset_url("javascript:alert(1)")
    assert exc.value.status_code == 400


def test_biz006_custom_field_redos_rejected() -> None:
    with pytest.raises(ValueError, match="ReDoS"):
        _validate_single_value("f1", "TEXT", "aaaa", None, {"pattern": r"(a+)+$"})
    with pytest.raises(ValueError, match="200"):
        _validate_single_value("f1", "TEXT", "a", None, {"pattern": "a" * 201})


def test_biz006_wps_csv_formula_neutralization() -> None:
    assert _safe_csv_cell("=CMD|' /C calc'!A0").startswith("'=")
    assert _safe_csv_cell("+123").startswith("'+")
    assert _safe_csv_cell("-123").startswith("'-")
    assert _safe_csv_cell("@SUM(A1)").startswith("'@")
    assert _safe_csv_cell("Ahmed Ali") == "Ahmed Ali"


def test_cq001_phase12_router_imports_cleanly() -> None:
    import apps.api_python.phase12_router as p12

    assert hasattr(p12, "_enforce_modality_and_equipment_scope")
