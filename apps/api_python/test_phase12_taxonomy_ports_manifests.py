"""Phase 12 Tests: 10-Type Tenant Taxonomy, Global Air/Sea/Land Ports Catalogue + CLI Importer,
Multi-Unit Freight Manifest (`FM-Sheet`) & Rate Card (`Price List`) `.xlsx` Importer,
and Tender Document Publishing with SHA-256 & Bidder Download Audit.
"""

from __future__ import annotations

import base64
import io
import uuid
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from apps.api_python.accounting_auth import create_accounting_jwt
from apps.api_python.main import app
from apps.api_python.models import (
    Base,
    CurrencyCode,
    LocaleCode,
    TenderDbRecord,
    Tenant,
    TenantType,
    User,
    UserRole,
)
from apps.api_python.phase12_excel_importer import (
    parse_freight_manifest_xlsx,
    parse_rate_card_xlsx,
)
from apps.api_python.phase12_router import (
    TENANT_CAPABILITY_PROFILES,
    normalize_canonical_tenant_type,
)
from apps.api_python.tenant_db import get_tenant_async_session
from scripts.import_global_ports import parse_ourairports_csv, parse_unlocode_csv


def _build_minimal_xlsx(sheets: dict[str, list[list[object]]]) -> bytes:
    """Build a genuine OpenXML `.xlsx` workbook in memory using stdlib zipfile."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        sheet_entries = []
        rel_entries = []
        content_overrides = []
        for idx, (sheet_name, rows) in enumerate(sheets.items(), start=1):
            rid = f"rId{idx}"
            sheet_entries.append(
                f'<sheet name="{escape(sheet_name)}" sheetId="{idx}" r:id="{rid}"/>'
            )
            rel_entries.append(
                f'<Relationship Id="{rid}" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                f'Target="worksheets/sheet{idx}.xml"/>'
            )
            content_overrides.append(
                f'<Override PartName="/xl/worksheets/sheet{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )

            row_xml_parts = []
            for r_num, row in enumerate(rows, start=1):
                cells_xml = []
                for c_idx, val in enumerate(row):
                    col_letter = ""
                    n = c_idx + 1
                    while n > 0:
                        n, rem = divmod(n - 1, 26)
                        col_letter = chr(65 + rem) + col_letter
                    ref = f"{col_letter}{r_num}"
                    if isinstance(val, (int, float)):
                        cells_xml.append(f'<c r="{ref}"><v>{val}</v></c>')
                    else:
                        cells_xml.append(
                            f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(val))}</t></is></c>'
                        )
                row_xml_parts.append(f'<row r="{r_num}">{"".join(cells_xml)}</row>')

            ws_xml = (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f'<sheetData>{"".join(row_xml_parts)}</sheetData>'
                "</worksheet>"
            )
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", ws_xml)

        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            f'{"".join(content_overrides)}'
            "</Types>",
        )
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f'<sheets>{"".join(sheet_entries)}</sheets>'
            "</workbook>",
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'{"".join(rel_entries)}'
            "</Relationships>",
        )
    return buf.getvalue()


@pytest_asyncio.fixture
async def db_session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


def test_phase12_ten_canonical_tenant_types_and_un_ngo_no_fleet() -> None:
    expected = {
        "SHIPPER_COMMERCIAL",
        "UN_NGO_HUMANITARIAN",
        "CARRIER_FLEET",
        "OWNER_OPERATOR",
        "SEA_CARRIER_LINE",
        "AIR_CARRIER_CARGO",
        "CUSTOMS_BROKER",
        "FREIGHT_FORWARDER_3PL",
        "WAREHOUSE_OPERATOR",
        "PLATFORM_SUPER_ADMIN",
    }
    assert set(TENANT_CAPABILITY_PROFILES.keys()) == expected

    un_ngo = TENANT_CAPABILITY_PROFILES["UN_NGO_HUMANITARIAN"]
    assert un_ngo["shows_fleet_widgets"] is False
    assert un_ngo["platform_fee_pct"] == 0.0
    assert "FLEET" in un_ngo["hidden_tabs"]
    assert "FLEET" not in un_ngo["enabled_tabs"]
    assert normalize_canonical_tenant_type("NGO_HUMANITARIAN") == "UN_NGO_HUMANITARIAN"
    assert normalize_canonical_tenant_type("HYBRID") == "FREIGHT_FORWARDER_3PL"


def test_phase12_excel_fm_sheet_and_rate_card_parsers() -> None:
    # 1. Freight Manifest matching `FM COTO OA26009 Nutrition _ Revised _ Sana'a _New(2).xlsx`
    fm_bytes = _build_minimal_xlsx(
        {
            "FM-Sheet": [
                ["Ref No", "OA26009", "SLL Ref", "SLL-2026-009", "Modality", "ROAD"],
                ["Origin Warehouse", "Salalah Free Zone WH", "Destination Warehouse", "Sana'a Nutrition WH", "Shipper", "UNICEF"],
                [
                    "BL/AWB",
                    "Shipment No",
                    "Batch No",
                    "PO Number",
                    "Material",
                    "Material Description",
                    "UOM",
                    "Qty",
                    "Pallets",
                    "Cartons",
                    "CBM",
                    "Gross Weight kg",
                    "Value USD",
                    "SLED/BBD",
                    "Warehouse",
                    "Zone",
                    "Bin",
                ],
                [
                    "MSCU26009",
                    "SHP-9001",
                    "BCH-2601",
                    "45001234",
                    "S0000240",
                    "RUTF Therapeutic Food Paste",
                    "CAR-150",
                    1200,
                    20,
                    1200,
                    34.5,
                    18200,
                    54000.00,
                    "2028-04-30",
                    "SLL-WH1",
                    "Z-COLD",
                    "B-12",
                ],
                [
                    "MSCU26009",
                    "SHP-9001",
                    "BCH-2602",
                    "45001235",
                    "A0200209",
                    "Micronutrient Powder Sachets",
                    "BOX",
                    500,
                    8,
                    500,
                    12.2,
                    6100,
                    18500.50,
                    "2027-11-15",
                    "SLL-WH1",
                    "Z-DRY",
                    "B-04",
                ],
            ]
        }
    )
    fm_parsed = parse_freight_manifest_xlsx(fm_bytes)
    assert fm_parsed["header"]["ref_no"] == "OA26009"
    assert fm_parsed["header"]["sll_ref"] == "SLL-2026-009"
    assert len(fm_parsed["cargo_lines"]) == 2
    assert fm_parsed["cargo_lines"][0]["material_sku"] == "S0000240"
    assert fm_parsed["cargo_lines"][0]["value_usd_cents"] == 5400000
    assert fm_parsed["summary"]["total_pallets"] == 28.0
    assert fm_parsed["summary"]["total_weight_kg"] == 24300.0
    assert fm_parsed["summary"]["total_value_usd_cents"] == 7250050

    # 2. Multi-Line Rate Card matching `Price List_COTO OS26009.xlsx`
    rc_bytes = _build_minimal_xlsx(
        {
            "Transportation": [
                ["Description", "Location", "Equipment Type", "Rate USD", "Quantity", "Total USD"],
                ["Freight Salalah to Sana'a", "Salalah-Sana'a", "40ft Reefer", 4850, 2, 9700],
            ],
            "Custom Clearance": [
                ["Description", "Location", "Rate USD", "Quantity", "Total USD"],
                ["Aden & Sana'a Exemption Filing", "Aden", 350, 1, 350],
                ["Direct Release Order Clearance", "Aden", 420, 1, 420],
                ["Shahen Border Checkpoint Clearance", "Shahen", 280, 2, 560],
                ["Afar/Dhamar Inland Checkpoint Clearance", "Afar/Dhamar", 195, 2, 390],
                ["SCAMCHA Regulatory Authority Fee", "Sana'a", 250, 1, 250],
                ["Humanitarian Volume Discount", "Corridor", -170, 1, -170],
            ],
        }
    )
    rc_parsed = parse_rate_card_xlsx(rc_bytes)
    cats = {l["category"] for l in rc_parsed["pricing_lines"]}
    assert {
        "FREIGHT",
        "EXEMPTION_FEE",
        "RELEASE_ORDER",
        "BORDER_CLEARANCE",
        "INLAND_CLEARANCE",
        "AUTHORITY_FEE",
        "DISCOUNT",
    }.issubset(cats)
    assert rc_parsed["summary"]["gross_usd_cents"] == 1167000
    assert rc_parsed["summary"]["discount_usd_cents"] == 17000
    assert rc_parsed["summary"]["net_total_usd_cents"] == 1150000
    assert rc_parsed["summary"]["escrow_1010_segregated"] is True

    # 3. Tolerance warnings (blank sheet + pre-header rows) & SLED/temp-excursion quarantine flags
    fm_quarantine = _build_minimal_xlsx(
        {
            "BlankSheet": [],
            "FM-Sheet": [
                ["UNICEF CHARTER MANIFEST — SALALAH TO HODEIDAH"],
                ["Material", "Description", "Batch No", "Vendor Batch", "Gen Batch", "UOM", "Qty", "CBM", "Gross Weight kg", "SLED/BBD", "Temp Excursion"],
                ["S0009991", "Oral Polio Vaccine", "B-EXP", "VB-1", "GB-1", "BOX", 100, 15943.71, 22000, "2020-01-01", "NO"],
                ["S0009992", "Insulin Cold-Chain", "B-TMP", "VB-2", "GB-2", "BOX", 50, 12.0, 800, "2029-06-01", "YES"],
            ],
        }
    )
    q_parsed = parse_freight_manifest_xlsx(fm_quarantine)
    assert len(q_parsed["warnings"]) >= 1
    assert q_parsed["cargo_lines"][0]["quarantine_flag"] is True
    assert q_parsed["cargo_lines"][0]["quarantine_reason"] == "EXPIRED_SLED"
    assert q_parsed["cargo_lines"][1]["quarantine_flag"] is True
    assert q_parsed["cargo_lines"][1]["quarantine_reason"] == "TEMP_EXCURSION"
    assert q_parsed["summary"]["quarantined_count"] == 2
    assert 324.0 <= q_parsed["summary"]["indicative_feus_at_49_2"] <= 324.5


def test_phase12_cli_unlocode_and_ourairports_csv_parsers(tmp_path: Path) -> None:
    unlocode_csv = tmp_path / "unlocode.csv"
    unlocode_csv.write_text(
        "Country,Location,Name,NameWoDiacritics,Function,Coordinates,IATA\n"
        "YE,ADE,Aden,Aden,1--4----,1247N 04501E,ADE\n"
        "OM,SLL,Salalah,Salalah,1--4----,1701N 05405E,SLL\n"
        "YE,SHN,Shahen,Shahen,-------B,1746N 05229E,\n",
        encoding="utf-8",
    )
    parsed_un = parse_unlocode_csv(unlocode_csv)
    assert len(parsed_un) == 3
    assert any(r["unlocode"] == "YEADE" and r["mode"] == "SEA" for r in parsed_un)
    assert any(r["unlocode"] == "YESHN" and r["mode"] == "LAND_BORDER" for r in parsed_un)

    airports_csv = tmp_path / "airports.csv"
    airports_csv.write_text(
        "id,ident,type,name,latitude_deg,longitude_deg,iso_country,municipality,iata_code\n"
        "1,OMDB,large_airport,Dubai International Airport,25.2528,55.3644,AE,Dubai,DXB\n"
        "2,OYSN,large_airport,Sana'a International Airport,15.4763,44.2197,YE,Sana'a,SAH\n",
        encoding="utf-8",
    )
    parsed_air = parse_ourairports_csv(airports_csv)
    assert len(parsed_air) == 2
    assert parsed_air[0]["code"] == "AIR-DXB" and parsed_air[0]["icao_code"] == "OMDB"


@pytest.mark.asyncio
async def test_phase12_api_ports_xlsx_import_and_tender_docs_audit(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-phase12-jwt-secret-key-0123456789")

    tid_unicef = uuid.uuid4()
    tid_other = uuid.uuid4()
    uid_unicef = uuid.uuid4()
    uid_bidder = uuid.uuid4()

    db_session.add(
        Tenant(
            id=tid_unicef,
            slug="unicef",
            name_en="UNICEF Yemen",
            name_ar="يونيسف اليمن",
            tenant_type=TenantType.NGO_HUMANITARIAN,
            canonical_tenant_type="UN_NGO_HUMANITARIAN",
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.EN,
        )
    )
    db_session.add(
        Tenant(
            id=tid_other,
            slug="other-carrier",
            name_en="Other Carrier",
            name_ar="ناقل آخر",
            tenant_type=TenantType.CARRIER_FLEET,
            canonical_tenant_type="CARRIER_FLEET",
            default_currency=CurrencyCode.USD,
            default_locale=LocaleCode.AR,
        )
    )
    await db_session.flush()

    db_session.add(
        User(
            id=uid_unicef,
            tenant_id=tid_unicef,
            email="ops@unicef.org",
            phone_e164="+967771000001",
            password_hash="scrypt$test$hash",
            full_name_en="UNICEF Logistics Officer",
            full_name_ar="مسؤول لوجستيات يونيسف",
            role=UserRole.ACCOUNTANT,
        )
    )
    db_session.add(
        User(
            id=uid_bidder,
            tenant_id=tid_other,
            email="bids@carrier.ye",
            phone_e164="+967771000002",
            password_hash="scrypt$test$hash",
            full_name_en="Carrier Bid Manager",
            full_name_ar="مدير عطاءات الناقل",
            role=UserRole.ACCOUNTANT,
        )
    )
    db_session.add(
        TenderDbRecord(
            id="tnd-phase12-coto",
            tender_number="UNGM-2026-COTO9",
            tenant_id=str(tid_unicef),
            tenant_slug="unicef",
            issuer_type="UN_NGO",
            title="COTO Nutrition Salalah to Sana'a",
            origin="Port of Salalah",
            destination="Sana'a Central Logistics & Customs Hub",
            status="BIDDING_OPEN",
        )
    )
    await db_session.commit()

    async def _override_session():
        yield db_session

    app.dependency_overrides[get_tenant_async_session] = _override_session
    try:
        tok_unicef = create_accounting_jwt(
            user_id=uid_unicef,
            tenant_id=tid_unicef,
            tenant_slug="unicef",
            email="ops@unicef.org",
            role="ACCOUNTANT",
        )
        tok_bidder = create_accounting_jwt(
            user_id=uid_bidder,
            tenant_id=tid_other,
            tenant_slug="other-carrier",
            email="bids@carrier.ye",
            role="ACCOUNTANT",
        )
        hdr_unicef = {"Authorization": f"Bearer {tok_unicef}"}
        hdr_bidder = {"Authorization": f"Bearer {tok_bidder}"}

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Unauthenticated calls rejected (401); authenticated taxonomy returns 10 canonical types
            assert (await client.get("/api/v2/phase12/taxonomy")).status_code == 401
            assert (await client.get("/api/v2/phase12/ports?q=Shahen")).status_code == 401
            assert (await client.get("/api/v2/phase12/tenders/tnd-phase12-coto/documents")).status_code == 401

            res_tax = await client.get("/api/v2/phase12/taxonomy", headers=hdr_unicef)
            assert res_tax.status_code == 200
            assert res_tax.json()["count"] == 10

            # 2. Global Ports Catalogue auto-seeds & searches by code, Arabic name, checkpoint, mode
            res_ports = await client.get("/api/v2/phase12/ports?q=Shahen", headers=hdr_unicef)
            assert res_ports.status_code == 200
            ports_shahen = res_ports.json()["ports"]
            assert any(p["code"] == "YE-SHN" and p["mode"] == "LAND_BORDER" for p in ports_shahen)

            res_afar = await client.get(
                "/api/v2/phase12/ports?q=Afar&mode=INLAND_CHECKPOINT", headers=hdr_unicef
            )
            assert res_afar.status_code == 200
            assert any(p["code"] == "YE-AFAR" for p in res_afar.json()["ports"])

            res_ar = await client.get("/api/v2/phase12/ports?q=صلالة", headers=hdr_unicef)
            assert res_ar.status_code == 200
            assert any(p["unlocode"] == "OMSLL" for p in res_ar.json()["ports"])

            # 3. Base64 .xlsx Freight Manifest import & persist to Tender
            fm_xlsx = _build_minimal_xlsx(
                {
                    "FM-Sheet": [
                        ["Material", "Description", "UOM", "Qty", "Pallets", "Cartons", "CBM", "Gross Weight kg", "Value USD"],
                        ["S0000240", "RUTF Nutrition", "CAR-150", 600, 10, 600, 18.0, 9200, 27000],
                    ]
                }
            )
            res_imp = await client.post(
                "/api/v2/phase12/import/freight-manifest-b64",
                headers=hdr_unicef,
                json={
                    "file_name": "FM_COTO_OA26009.xlsx",
                    "content_base64": base64.b64encode(fm_xlsx).decode("ascii"),
                },
            )
            assert res_imp.status_code == 200
            imp_body = res_imp.json()
            assert len(imp_body["cargo_lines"]) == 1
            assert len(imp_body["sha256_digest"]) == 64

            # Cross-tenant save to UNICEF tender by other tenant MUST be blocked (403)
            res_cross = await client.put(
                "/api/v2/phase12/tenders/tnd-phase12-coto/manifest-and-rates",
                headers=hdr_bidder,
                json={
                    "origin_port_code": "OMSLL",
                    "destination_port_code": "YE-SAH-HUB",
                    "cargo_lines": imp_body["cargo_lines"],
                    "pricing_lines": [],
                },
            )
            assert res_cross.status_code == 403

            # Owner tenant saves manifest + rate card (0% UN/NGO fee, locked 49.2 CBM/FEU ratio, Incoterms handover)
            res_save = await client.put(
                "/api/v2/phase12/tenders/tnd-phase12-coto/manifest-and-rates",
                headers=hdr_unicef,
                json={
                    "origin_port_code": "OMSLL",
                    "destination_port_code": "YE-SAH-HUB",
                    "pricing_basis": "PER_FEU_INDICATIVE",
                    "cbm_per_feu_ratio": 49.2,
                    "conversion_ratio_locked": True,
                    "handover_point": "QUAYSIDE_TALLY_SIGNED",
                    "war_risk_insurance_included": True,
                    "stevedoring_shunting_included": True,
                    "split_award_allowed": True,
                    "dual_envelope_enabled": True,
                    "charter_profile": {
                        "charter_mode": "SEA_CHARTER_BREAKBULK",
                        "vessel_imo_solas_isps": True,
                        "corridor": "Salalah -> Hodeidah",
                    },
                    "equipment_units": [{"equipment_code": "REEFER_40FT", "group": "TRUCK", "quantity": 2}],
                    "cargo_lines": imp_body["cargo_lines"],
                    "pricing_lines": [
                        {
                            "line_no": 1,
                            "description": "Freight Salalah to Sana'a",
                            "category": "FREIGHT",
                            "location": "Salalah-Sana'a",
                            "rate_usd_cents": 485000,
                            "quantity": 2,
                        },
                        {
                            "line_no": 2,
                            "description": "Shahen Border Clearance",
                            "category": "BORDER_CLEARANCE",
                            "location": "Shahen",
                            "rate_usd_cents": 28000,
                            "quantity": 2,
                        },
                    ],
                },
            )
            assert res_save.status_code == 200
            save_json = res_save.json()
            assert save_json["pricing_basis"] == "PER_FEU_INDICATIVE"
            assert save_json["conversion_ratio_locked"] is True
            assert save_json["handover_point"] == "QUAYSIDE_TALLY_SIGNED"
            assert save_json["war_risk_insurance_included"] is True
            assert save_json["stevedoring_shunting_included"] is True
            assert save_json["split_award_allowed"] is True
            assert save_json["rate_summary"]["platform_fee_bps"] == 0
            assert save_json["rate_summary"]["net_landed_cost_usd_cents"] == 1026000
            assert save_json["rate_summary"]["escrow_1010_segregated"] is True

            # Attempting to substitute an unapproved conversion ratio on a locked tender MUST fail (422)
            res_sub = await client.put(
                "/api/v2/phase12/tenders/tnd-phase12-coto/manifest-and-rates",
                headers=hdr_unicef,
                json={
                    "pricing_basis": "PER_FEU_INDICATIVE",
                    "cbm_per_feu_ratio": 55.0,
                    "conversion_ratio_locked": True,
                    "cargo_lines": imp_body["cargo_lines"],
                    "pricing_lines": [],
                },
            )
            assert res_sub.status_code == 422

            # 4. Publish Tender Documents (RFP_ITB_PACK + Pharma COA_COC_BATCH grouped by COTO/PO) + Download Audit
            res_doc = await client.post(
                "/api/v2/phase12/tenders/tnd-phase12-coto/documents",
                headers=hdr_unicef,
                json={
                    "doc_type": "RFP_ITB_PACK",
                    "title": "ITB COTO OS26009 Pack.pdf",
                    "file_url": "/docs/itb-coto.pdf",
                    "file_size_bytes": 512000,
                    "coto_ref": "COTO-OA26009",
                    "po_ref": "PO-45001234",
                    "so_ref": "SO-90012",
                    "envelope_type": "TECHNICAL",
                    "is_public_to_bidders": True,
                },
            )
            assert res_doc.status_code == 201
            doc = res_doc.json()["document"]
            assert doc["version_no"] == 1
            assert doc["file_size_bytes"] == 512000
            assert doc["coto_ref"] == "COTO-OA26009"
            assert doc["envelope_type"] == "TECHNICAL"
            assert len(doc["sha256_digest"]) == 64

            res_pharma = await client.post(
                "/api/v2/phase12/tenders/tnd-phase12-coto/documents",
                headers=hdr_unicef,
                json={
                    "doc_type": "COA_COC_BATCH",
                    "title": "Batch COA RUTF S0000240.pdf",
                    "file_url": "/docs/coa-rutf.pdf",
                    "file_size_bytes": 184320,
                    "coto_ref": "COTO-OA26009",
                    "po_ref": "PO-45001234",
                    "envelope_type": "TECHNICAL",
                },
            )
            assert res_pharma.status_code == 201

            # Bidder downloads public tender document -> download_count increments & audit log persisted
            res_dl = await client.post(
                f"/api/v2/phase12/tenders/tnd-phase12-coto/documents/{doc['id']}/download",
                headers=hdr_bidder,
                json={"bidder_name": "Red Sea Logistics", "bidder_tenant_slug": "other-carrier"},
            )
            assert res_dl.status_code == 200
            assert res_dl.json()["download_count"] == 1

            res_list = await client.get(
                "/api/v2/phase12/tenders/tnd-phase12-coto/documents?coto_ref=COTO-OA26009",
                headers=hdr_unicef,
            )
            assert res_list.status_code == 200
            listed = res_list.json()["documents"]
            assert len(listed) == 2
            assert listed[0]["download_count"] == 1
            assert listed[0]["recent_downloads"][0]["bidder_name"] == "Red Sea Logistics"

            # 5. Cross-tenant-type strict 403 enforcement (UN_NGO_HUMANITARIAN <-> SHIPPER_COMMERCIAL)
            tid_comm = uuid.uuid4()
            uid_comm = uuid.uuid4()
            db_session.add(
                Tenant(
                    id=tid_comm,
                    slug="acme-commercial",
                    name_en="Acme Commercial Trading",
                    name_ar="أكمي للتجارة",
                    tenant_type=TenantType.SHIPPER_COMMERCIAL,
                    canonical_tenant_type="SHIPPER_COMMERCIAL",
                    default_currency=CurrencyCode.USD,
                    default_locale=LocaleCode.EN,
                )
            )
            db_session.add(
                TenderDbRecord(
                    id="tnd-phase12-commercial",
                    tender_number="TND-2026-COMM-01",
                    tenant_id=str(tid_comm),
                    tenant_slug="acme-commercial",
                    issuer_type="SHIPPER_COMPANY",
                    title="Commercial Bulk Flour Aden to Taiz",
                    origin="Aden Port",
                    destination="Taiz",
                    status="BIDDING_OPEN",
                )
            )
            await db_session.commit()

            hdr_comm_reader = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_comm, role='SHIPPER_ADMIN', email='ops@acme.ye', tenant_id=tid_comm, tenant_slug='acme-commercial')}"
            }
            hdr_comm_poster = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_comm, role='ACCOUNTANT', email='fin@acme.ye', tenant_id=tid_comm, tenant_slug='acme-commercial')}"
            }

            # Commercial shipper reading UN_NGO tender documents -> 403
            res_comm_read_ngo = await client.get(
                "/api/v2/phase12/tenders/tnd-phase12-coto/documents",
                headers=hdr_comm_reader,
            )
            assert res_comm_read_ngo.status_code == 403

            # UN_NGO reading Commercial tender documents -> 403
            res_ngo_read_comm = await client.get(
                "/api/v2/phase12/tenders/tnd-phase12-commercial/documents",
                headers=hdr_unicef,
            )
            assert res_ngo_read_comm.status_code == 403

            # Commercial shipper trying to apply 0% UN/NGO zero-fee pricing on its own commercial tender -> 403
            res_comm_zero_fee = await client.put(
                "/api/v2/phase12/tenders/tnd-phase12-commercial/manifest-and-rates",
                headers=hdr_comm_poster,
                json={
                    "is_un_ngo_zero_fee": True,
                    "pricing_basis": "PER_CBM",
                    "cargo_lines": [],
                    "pricing_lines": [],
                },
            )
            assert res_comm_zero_fee.status_code == 403

            # 6. Exhaustive Pairwise (VS) Mode, Equipment, Exemption & Publisher Guards (Phase 9 & Phase 12)
            tid_sea = uuid.uuid4()
            tid_air = uuid.uuid4()
            tid_wh = uuid.uuid4()
            tid_broker = uuid.uuid4()
            uid_sea = uuid.uuid4()
            uid_air = uuid.uuid4()
            uid_wh = uuid.uuid4()
            uid_broker = uuid.uuid4()
            db_session.add_all(
                [
                    Tenant(
                        id=tid_sea,
                        slug="redsea-line",
                        name_en="Red Sea Shipping Line",
                        name_ar="الخط البحري",
                        tenant_type=TenantType.SEA_CARRIER_LINE,
                        canonical_tenant_type="SEA_CARRIER_LINE",
                        default_currency=CurrencyCode.USD,
                        default_locale=LocaleCode.EN,
                    ),
                    Tenant(
                        id=tid_air,
                        slug="yemenia-cargo",
                        name_en="Yemenia Air Cargo",
                        name_ar="الشحن الجوي",
                        tenant_type=TenantType.AIR_CARRIER_CARGO,
                        canonical_tenant_type="AIR_CARRIER_CARGO",
                        default_currency=CurrencyCode.USD,
                        default_locale=LocaleCode.EN,
                    ),
                    Tenant(
                        id=tid_wh,
                        slug="aden-bonded-wh",
                        name_en="Aden Bonded Warehouse",
                        name_ar="مستودع عدن الجمركي",
                        tenant_type=TenantType.WAREHOUSE_OPERATOR,
                        canonical_tenant_type="WAREHOUSE_OPERATOR",
                        default_currency=CurrencyCode.USD,
                        default_locale=LocaleCode.EN,
                    ),
                    Tenant(
                        id=tid_broker,
                        slug="shahen-customs",
                        name_en="Shahen Customs Broker",
                        name_ar="مخلص شحن الجمركي",
                        tenant_type=TenantType.CUSTOMS_BROKER,
                        canonical_tenant_type="CUSTOMS_BROKER",
                        default_currency=CurrencyCode.USD,
                        default_locale=LocaleCode.EN,
                    ),
                ]
            )
            await db_session.commit()

            hdr_sea = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_sea, role='ACCOUNTANT', email='ops@redsea.ye', tenant_id=tid_sea, tenant_slug='redsea-line')}"
            }
            hdr_air = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_air, role='ACCOUNTANT', email='ops@air.ye', tenant_id=tid_air, tenant_slug='yemenia-cargo')}"
            }
            hdr_wh = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_wh, role='ACCOUNTANT', email='ops@wh.ye', tenant_id=tid_wh, tenant_slug='aden-bonded-wh')}"
            }
            hdr_broker = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid_broker, role='ACCOUNTANT', email='ops@broker.ye', tenant_id=tid_broker, tenant_slug='shahen-customs')}"
            }

            # SEA_CARRIER_LINE vs AIR_CARRIER_CARGO vs CARRIER_FLEET mode isolation on landed-cost quote
            res_sea_air_quote = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_sea,
                json={"transport_mode": "AIR", "cargo_declared_value_cents": 100000, "base_freight_cents": 25000},
            )
            assert res_sea_air_quote.status_code == 403

            res_air_sea_quote = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_air,
                json={"transport_mode": "SEA", "cargo_declared_value_cents": 100000, "base_freight_cents": 25000},
            )
            assert res_air_sea_quote.status_code == 403

            res_fleet_sea_quote = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_bidder,
                json={"transport_mode": "SEA", "cargo_declared_value_cents": 100000, "base_freight_cents": 25000},
            )
            assert res_fleet_sea_quote.status_code == 403

            # SEA_CARRIER_LINE quoting SEA succeeds (200)
            res_sea_ok = await client.post(
                "/api/v2/phase9/multimodal/landed-cost/quote",
                headers=hdr_sea,
                json={"transport_mode": "SEA", "cargo_declared_value_cents": 100000, "base_freight_cents": 25000},
            )
            assert res_sea_ok.status_code == 200

            # Exemption issuance: SHIPPER_COMMERCIAL / WAREHOUSE_OPERATOR / CARRIER_FLEET -> 403; CUSTOMS_BROKER -> 201
            ex_payload = {
                "certificate_number": "EXM-VS-2026-01",
                "issuing_authority": "Yemen Customs Authority",
                "transport_mode": "SEA",
                "expires_at": "2028-01-01T00:00:00Z",
            }
            for blocked_hdr in (hdr_comm_poster, hdr_wh, hdr_bidder, hdr_sea, hdr_air):
                res_ex_blk = await client.post(
                    "/api/v2/phase9/customs-exemptions",
                    headers=blocked_hdr,
                    json=ex_payload,
                )
                assert res_ex_blk.status_code == 403

            res_broker_ex = await client.post(
                "/api/v2/phase9/customs-exemptions",
                headers=hdr_broker,
                json=ex_payload,
            )
            assert res_broker_ex.status_code == 201

            # Pure carriers / brokers / warehouses cannot publish tender documents -> 403
            res_broker_doc = await client.post(
                "/api/v2/phase12/tenders/tnd-phase12-coto/documents",
                headers=hdr_broker,
                json={
                    "doc_type": "RFP_ITB_PACK",
                    "title": "Unauthorized Broker Pack",
                    "file_url": "/docs/unauth.pdf",
                },
            )
            assert res_broker_doc.status_code == 403

            # Commercial shipper cannot submit EXEMPTION_FEE rate lines -> 403
            res_comm_ex_rate = await client.put(
                "/api/v2/phase12/tenders/tnd-phase12-commercial/manifest-and-rates",
                headers=hdr_comm_poster,
                json={
                    "is_un_ngo_zero_fee": False,
                    "pricing_basis": "PER_CBM",
                    "cargo_lines": [],
                    "pricing_lines": [
                        {
                            "line_no": 1,
                            "description": "Illegal Exemption Fee",
                            "category": "EXEMPTION_FEE",
                            "rate_usd_cents": 25000,
                            "quantity": 1,
                        }
                    ],
                },
            )
            assert res_comm_ex_rate.status_code == 403

            # Phase 8 Q&A cross-type guard: Commercial shipper posting Q&A on UN_NGO tender -> 403
            res_p8_cross_qa = await client.post(
                "/api/v2/phase8/tenders/tnd-phase12-coto/qa",
                headers=hdr_comm_reader,
                json={"question_text": "Unauthorized commercial question on UN_NGO tender"},
            )
            assert res_p8_cross_qa.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_phase12_pg_platform_router_blocks_non_fleet_truck_registration() -> None:
    """Verify pg_platform_router blocks non-fleet tenants (e.g. UN_NGO_HUMANITARIAN) with 403 instead of 402 Fleet Pro."""
    router_src = (Path(__file__).resolve().parent / "pg_platform_router.py").read_text(encoding="utf-8")
    assert "TENANT_TYPE_FLEET_FORBIDDEN" in router_src
    idx_forbidden = router_src.index("TENANT_TYPE_FLEET_FORBIDDEN")
    idx_quota = router_src.index("FREE_PLAN_TRUCK_LIMIT_REACHED")
    assert idx_forbidden < idx_quota, "Non-fleet 403 check must execute BEFORE 402 Fleet Pro quota check"


@pytest.mark.asyncio
async def test_phase12_direct_shipment_publish_scope_and_role_guards(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify POST /v2/shipments/publish enforces authentication, role guards (VIEWER/CARRIER -> 403), and enforce_tenant_scope."""
    from datetime import datetime, timedelta, timezone

    from apps.api_python.models import TruckType, get_async_session

    monkeypatch.setenv("JWT_SECRET_KEY", "test_phase12_direct_publish_secret_key_64chars_ok")
    app.dependency_overrides[get_async_session] = lambda: db_session
    now = datetime.now(timezone.utc)
    tid_shipper = uuid.uuid4()
    tid_other = uuid.uuid4()
    uid = uuid.uuid4()

    payload = {
        "shipper_tenant_id": str(tid_shipper),
        "origin_hub_code": "YE-ADE",
        "destination_hub_code": "YE-SAH",
        "origin_address_en": "Aden Port",
        "origin_address_ar": "ميناء عدن",
        "destination_address_en": "Sanaa Hub",
        "destination_address_ar": "صنعاء",
        "title_en": "Commercial Steel Coils",
        "title_ar": "لفائف حديد تجارية",
        "commodity_category": "INDUSTRIAL_CARGO",
        "required_truck_type": TruckType.FLATBED_12M.value,
        "cargo_weight_kg": 22000,
        "cargo_volume_cbm": "44.00",
        "pickup_window_start": now.isoformat(),
        "pickup_window_end": (now + timedelta(hours=12)).isoformat(),
        "delivery_deadline_at": (now + timedelta(days=2)).isoformat(),
        "target_rate_cents": 185000,
        "shipper_contact_phone": "+967777112233",
        "consignee_contact_phone": "+967777445566",
    }

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Unauthenticated -> 401
            r_unauth = await client.post("/v2/shipments/publish", json=payload)
            assert r_unauth.status_code == 401

            # 2. Read-only VIEWER -> 403
            hdr_viewer = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid, role='VIEWER', email='viewer@ycg.ye', tenant_id=tid_shipper, tenant_slug='ycg')}"
            }
            r_viewer = await client.post("/v2/shipments/publish", headers=hdr_viewer, json=payload)
            assert r_viewer.status_code == 403

            # 3. Pure carrier role (CARRIER_ADMIN) -> 403
            hdr_carrier = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid, role='CARRIER_ADMIN', email='ops@wac.ye', tenant_id=tid_shipper, tenant_slug='wac')}"
            }
            r_carrier = await client.post("/v2/shipments/publish", headers=hdr_carrier, json=payload)
            assert r_carrier.status_code == 403

            # 4. Cross-tenant SHIPPER_ADMIN attempting to publish under another tenant_id -> 403
            hdr_cross = {
                "Authorization": f"Bearer {create_accounting_jwt(user_id=uid, role='SHIPPER_ADMIN', email='ops@other.ye', tenant_id=tid_other, tenant_slug='other-shipper')}"
            }
            r_cross = await client.post("/v2/shipments/publish", headers=hdr_cross, json=payload)
            assert r_cross.status_code == 403
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_phase12_auth_session_tenant_binding_and_host_isolation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify auth_profile_router binds sessions to tenant_id/slug/type/role and returns 403 on cross-tenant Host mismatch."""
    from apps.api_python import auth_profile_router as apr

    db_file = tmp_path / "auth_isolation_test.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file}")
    monkeypatch.setenv("JWT_SECRET_KEY", "test_phase12_auth_isolation_secret_key_64chars_ok")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Register UN_NGO tenant (unicef-test)
        reg = await client.post(
            "/api/v2/auth/register",
            json={
                "track": "NGO_HUMANITARIAN",
                "full_name_ar": "منسق اليونيسف",
                "full_name_en": "UNICEF Ops",
                "company_name_ar": "يونيسف",
                "company_name_en": "UNICEF Test Org",
                "tenant_slug": "unicef-test",
                "email": "ops@unicef-test.org",
                "phone": "+967771000111",
                "password": "StrongPassword!123",
                "confirm_password": "StrongPassword!123",
            },
        )
        assert reg.status_code == 201
        reg_data = reg.json()
        token = reg_data["access_token"]
        rec = apr._resolve_session_record(f"Bearer {token}")
        assert rec is not None
        assert rec["tenant_slug"] == "unicef-test"
        assert rec["tenant_type"] == "UN_NGO_HUMANITARIAN"
        assert rec["role"] == "NGO_ADMIN"
        assert len(rec["tenant_id"]) > 10

        # 2. Cross-tenant login attempt on mismatched Host (ycg.trucker-ye.online) -> 403
        r_login_cross = await client.post(
            "/api/v2/auth/login",
            headers={"X-Forwarded-Host": "ycg.trucker-ye.online"},
            json={
                "identifier": "ops@unicef-test.org",
                "password": "StrongPassword!123",
            },
        )
        assert r_login_cross.status_code == 403

        # 3. Same-tenant login on matching Host (unicef-test.trucker-ye.online) -> 200 with session_scope
        r_login_ok = await client.post(
            "/api/v2/auth/login",
            headers={"X-Forwarded-Host": "unicef-test.trucker-ye.online"},
            json={
                "identifier": "ops@unicef-test.org",
                "password": "StrongPassword!123",
                "tenant_slug": "unicef-test",
            },
        )
        assert r_login_ok.status_code == 200
        tok2 = r_login_ok.json()["access_token"]
        assert r_login_ok.json()["session_scope"]["tenant_slug"] == "unicef-test"

        # 4. Cross-tenant /auth/me token replay on ycg.trucker-ye.online -> 403
        r_me_cross = await client.get(
            "/api/v2/auth/me",
            headers={
                "Authorization": f"Bearer {tok2}",
                "X-Forwarded-Host": "ycg.trucker-ye.online",
            },
        )
        assert r_me_cross.status_code == 403

        # 5. Same-tenant /auth/me on unicef-test.trucker-ye.online -> 200
        r_me_ok = await client.get(
            "/api/v2/auth/me",
            headers={
                "Authorization": f"Bearer {tok2}",
                "X-Forwarded-Host": "unicef-test.trucker-ye.online",
            },
        )
        assert r_me_ok.status_code == 200

        # 6. Cross-tenant /auth/refresh token replay on ycg.trucker-ye.online -> 403
        r_ref_cross = await client.post(
            "/api/v2/auth/refresh",
            headers={
                "Authorization": f"Bearer {tok2}",
                "X-Forwarded-Host": "ycg.trucker-ye.online",
            },
        )
        assert r_ref_cross.status_code == 403

        # 7. Same-tenant /auth/refresh on unicef-test.trucker-ye.online -> 200 + rotated token
        r_ref_ok = await client.post(
            "/api/v2/auth/refresh",
            headers={
                "Authorization": f"Bearer {tok2}",
                "X-Forwarded-Host": "unicef-test.trucker-ye.online",
            },
        )
        assert r_ref_ok.status_code == 200
        assert r_ref_ok.json()["refreshed"] is True
        assert r_ref_ok.json()["access_token"] != tok2
        assert r_ref_ok.json()["session_scope"]["tenant_slug"] == "unicef-test"
