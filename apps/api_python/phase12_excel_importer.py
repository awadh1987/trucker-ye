"""Phase 12 — Pure-Python `.xlsx` Freight Manifest (`FM-Sheet`) & Rate Card (`Price List`) Importer.

Zero external dependencies (uses stdlib `zipfile` + `xml.etree.ElementTree`, so it works
inside any Python 3.11+ environment even without `openpyxl`).

Supports:
1. Freight Manifest workbooks matching `FM COTO OA26009 Nutrition _ Revised _ Sana'a _New(2).xlsx`
   (sheets: `FM-Sheet`, `Sheet1`, `STOCK`, `UNICEF`, `Sheet2`) -> validated `header` + `cargo_lines` JSON.
2. Multi-Line Rate Card workbooks matching `Price List_COTO OS26009.xlsx`
   (sheets: `Sheet1`, `Custom Clearance`, `Transportation`) -> validated `pricing_lines` JSON
   with integer USD cents (`rate_usd_cents`, `total_usd_cents`).
"""

from __future__ import annotations

import io
import re
import zipfile
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any
from xml.etree import ElementTree as ET

_NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"

_CELL_COL_RE = re.compile(r"^([A-Z]+)(\d+)$")


def _col_letters_to_index(col: str) -> int:
    idx = 0
    for ch in col.upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _excel_serial_to_iso(raw: Any) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if re.match(r"^\d{4}-\d{2}-\d{2}", s):
        return s[:10]
    if re.match(r"^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$", s):
        return s
    try:
        serial = float(s)
        if 20_000 <= serial <= 70_000:
            dt = datetime(1899, 12, 30) + timedelta(days=int(serial))
            return dt.strftime("%Y-%m-%d")
    except ValueError:
        pass
    return s


def _to_float(raw: Any, default: float = 0.0) -> float:
    if raw is None:
        return default
    s = str(raw).strip().replace(",", "").replace("$", "").replace("€", "").replace("USD", "").strip()
    if not s:
        return default
    try:
        return float(s)
    except ValueError:
        return default


def _to_usd_cents(raw: Any) -> int:
    if raw is None:
        return 0
    s = str(raw).strip().replace(",", "").replace("$", "").replace("USD", "").strip()
    if not s:
        return 0
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1].strip()
    try:
        val = (Decimal(s) * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        cents = int(val)
        return -abs(cents) if neg else cents
    except (InvalidOperation, ValueError):
        return 0


_MAX_XLSX_ENTRIES = 200
_MAX_XLSX_TOTAL_UNCOMPRESSED = 50 * 1024 * 1024
_MAX_XLSX_ENTRY_UNCOMPRESSED = 20 * 1024 * 1024
_MAX_XLSX_COMPRESSION_RATIO = 100
_MAX_XLSX_ROWS = 50_000
_MAX_XLSX_COLS = 200


def _safe_parse_xml(raw_bytes: bytes, label: str) -> ET.Element:
    head = raw_bytes[:4096].upper()
    if b"<!DOCTYPE" in head or b"<!ENTITY" in head:
        raise ValueError(f"Unsafe XML entity declaration rejected in {label}.")
    return ET.fromstring(raw_bytes)


def _read_zip_safe(zf: zipfile.ZipFile, name: str) -> bytes:
    info = zf.getinfo(name)
    if info.file_size > _MAX_XLSX_ENTRY_UNCOMPRESSED:
        raise ValueError(f"Workbook entry '{name}' exceeds max uncompressed size limit.")
    data = zf.read(name)
    if len(data) > _MAX_XLSX_ENTRY_UNCOMPRESSED:
        raise ValueError(f"Workbook entry '{name}' exceeded decompressed size limit.")
    return data


def read_xlsx_sheets(content: bytes) -> dict[str, list[list[str]]]:
    """Read an `.xlsx` byte payload into `{sheet_name: [[cell_str, ...], ...]}` using stdlib."""
    if not content:
        raise ValueError("Empty .xlsx file payload.")
    if len(content) > 15 * 1024 * 1024:
        raise ValueError("Workbook payload exceeds 15 MB limit.")
    try:
        zf = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as exc:
        raise ValueError("Invalid .xlsx archive: file is not a valid OpenXML zip workbook.") from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > _MAX_XLSX_ENTRIES:
            raise ValueError("Workbook archive exceeds maximum entry count.")
        total_uncompressed = 0
        for info in infos:
            if info.file_size > _MAX_XLSX_ENTRY_UNCOMPRESSED:
                raise ValueError("Workbook entry exceeds maximum uncompressed size (20 MB).")
            total_uncompressed += info.file_size
            if total_uncompressed > _MAX_XLSX_TOTAL_UNCOMPRESSED:
                raise ValueError("Workbook exceeds total uncompressed size limit (50 MB).")
            if info.compress_size > 1024 and (info.file_size / info.compress_size) > _MAX_XLSX_COMPRESSION_RATIO:
                raise ValueError("Workbook entry compression ratio exceeds safety threshold.")

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = _safe_parse_xml(_read_zip_safe(zf, "xl/sharedStrings.xml"), "xl/sharedStrings.xml")
            for si in ss_root.findall(f"{{{_NS_MAIN}}}si"):
                parts = [t.text or "" for t in si.iter(f"{{{_NS_MAIN}}}t")]
                shared_strings.append("".join(parts))

        wb_xml = _safe_parse_xml(_read_zip_safe(zf, "xl/workbook.xml"), "xl/workbook.xml")
        rels_xml = _safe_parse_xml(_read_zip_safe(zf, "xl/_rels/workbook.xml.rels"), "xl/_rels/workbook.xml.rels")
        rel_map: dict[str, str] = {}
        for rel in rels_xml.findall(f"{{{_NS_PKG_REL}}}Relationship"):
            rid = rel.attrib.get("Id", "")
            target = rel.attrib.get("Target", "").lstrip("/")
            if not target.startswith("xl/"):
                target = f"xl/{target}"
            rel_map[rid] = target

        sheets: dict[str, list[list[str]]] = {}
        for sheet_el in wb_xml.findall(f".//{{{_NS_MAIN}}}sheet"):
            name = sheet_el.attrib.get("name", "Sheet1")
            rid = sheet_el.attrib.get(f"{{{_NS_REL}}}id", "")
            sheet_path = rel_map.get(rid)
            if not sheet_path or sheet_path not in zf.namelist():
                continue
            ws_root = _safe_parse_xml(_read_zip_safe(zf, sheet_path), sheet_path)
            rows: list[list[str]] = []
            for row_el in ws_root.findall(f".//{{{_NS_MAIN}}}sheetData/{{{_NS_MAIN}}}row"):
                if len(rows) >= _MAX_XLSX_ROWS:
                    raise ValueError(f"Workbook sheet '{name}' exceeds {_MAX_XLSX_ROWS} row limit.")
                row_cells: dict[int, str] = {}
                max_col = -1
                seq_col = 0
                for c_el in row_el.findall(f"{{{_NS_MAIN}}}c"):
                    ref = c_el.attrib.get("r", "")
                    m = _CELL_COL_RE.match(ref)
                    col_idx = _col_letters_to_index(m.group(1)) if m else seq_col
                    if col_idx >= _MAX_XLSX_COLS:
                        raise ValueError(f"Workbook sheet '{name}' exceeds {_MAX_XLSX_COLS} column limit.")
                    seq_col = col_idx + 1
                    cell_type = c_el.attrib.get("t", "")
                    val_str = ""
                    if cell_type == "inlineStr":
                        val_str = "".join(t.text or "" for t in c_el.iter(f"{{{_NS_MAIN}}}t"))
                    else:
                        v_el = c_el.find(f"{{{_NS_MAIN}}}v")
                        raw_v = (v_el.text or "") if v_el is not None else ""
                        if cell_type == "s" and raw_v.isdigit():
                            s_idx = int(raw_v)
                            val_str = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                        elif cell_type == "b":
                            val_str = "TRUE" if raw_v == "1" else "FALSE"
                        else:
                            val_str = raw_v
                    row_cells[col_idx] = val_str.strip()
                    if col_idx > max_col:
                        max_col = col_idx
                if max_col >= 0:
                    row_list = [row_cells.get(i, "") for i in range(max_col + 1)]
                    if any(cell != "" for cell in row_list):
                        rows.append(row_list)
            sheets[name] = rows
        return sheets


def _norm_header(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", label.strip().lower()).strip("_")


# Column header aliases matching `FM COTO OA26009 Nutrition _ Revised _ Sana'a _New(2).xlsx`
_FM_COL_MAP: dict[str, tuple[str, ...]] = {
    "bl_or_awb": ("bl_awb", "bl_or_awb", "b_l", "bl", "awb", "bl_no", "awb_no", "bill_of_lading"),
    "shipment_no": ("shipment_no", "shipment", "shipment_id", "shpt_no"),
    "batch_no": ("batch_no", "batch", "lot_no", "lot"),
    "vendor_batch": ("vendor_batch", "v_batch", "supplier_batch"),
    "gen_batch": ("gen_batch", "generic_batch"),
    "sales_doc": ("sales_doc", "sales_order", "so_no"),
    "po_number": ("po_number", "po", "po_no", "purchase_order"),
    "delivery_no": ("delivery_no", "delivery", "dn_no"),
    "material_sku": ("material_sku", "material", "sku", "item_code", "material_code"),
    "material_description": ("material_description", "description", "material_desc", "item_description", "commodity"),
    "uom": ("uom", "unit", "bun", "base_unit"),
    "qty": ("qty", "quantity", "total_qty"),
    "pallets": ("pallets", "pallet", "plt", "no_of_pallets"),
    "cartons": ("cartons", "ctn", "ctns", "boxes", "box"),
    "cbm": ("cbm", "volume_cbm", "vol_cbm", "volume"),
    "gross_weight_kg": ("gross_weight_kg", "gross_weight", "weight_kg", "weight", "gwt_kg"),
    "value_usd": ("value_usd", "usd_value", "total_value_usd", "amount_usd", "value"),
    "value_eur": ("value_eur", "eur_value", "total_value_eur"),
    "mfg_date": ("mfg_date", "mfg", "manufacture_date", "prod_date"),
    "sled_expiry_date": ("sled_expiry_date", "sled", "sled_bbd", "bbd", "expiry_date", "exp_date"),
    "gr_date": ("gr_date", "goods_receipt_date"),
    "warehouse": ("warehouse", "wh", "wh_code"),
    "zone": ("zone", "wh_zone", "storage_zone"),
    "bin": ("bin", "storage_bin", "wh_bin"),
    "temp_excursion": ("temp_excursion", "temperature_excursion", "cold_chain_breach", "excursion"),
    "quarantine": ("quarantine", "quarantine_flag", "hold", "qc_hold"),
}


def _evaluate_sled_quarantine(
    sled_iso: str | None,
    *,
    temp_excursion: bool = False,
    explicit_hold: bool = False,
    reference_date: datetime | None = None,
) -> tuple[bool, str | None]:
    """Compute SLED/BBD expiry & cold-chain excursion quarantine flag."""
    if temp_excursion:
        return True, "TEMP_EXCURSION"
    if explicit_hold:
        return True, "MANUAL_HOLD"
    if not sled_iso:
        return False, None
    now_dt = (reference_date or datetime.now()).date()
    parsed_date = None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y"):
        try:
            parsed_date = datetime.strptime(sled_iso.strip()[:10], fmt).date()
            break
        except ValueError:
            continue
    if parsed_date is None:
        return False, None
    if parsed_date <= now_dt:
        return True, "EXPIRED_SLED"
    if (parsed_date - now_dt).days <= 90:
        return True, "NEAR_EXPIRY_SLED"
    return False, None


def _is_truthy_cell(raw: str) -> bool:
    return raw.strip().lower() in ("1", "true", "yes", "y", "hold", "quarantine", "breach")


def _match_column_field(header_cell: str, col_map: dict[str, tuple[str, ...]]) -> str | None:
    h = _norm_header(header_cell)
    if not h:
        return None
    for field, aliases in col_map.items():
        if h in aliases:
            return field
    for field, aliases in col_map.items():
        if any(alias in h for alias in aliases if len(alias) >= 4):
            return field
    return None


def parse_freight_manifest_xlsx(content: bytes) -> dict[str, Any]:
    """Parse Freight Manifest `.xlsx` (`FM-Sheet` / `Sheet1` / `STOCK` / `UNICEF`) into validated JSON."""
    sheets = read_xlsx_sheets(content)
    if not sheets:
        raise ValueError("Workbook contains no readable worksheets.")

    preferred_order = ["FM-Sheet", "FM_Sheet", "UNICEF", "STOCK", "Sheet1"]
    sheet_names = sorted(
        sheets.keys(),
        key=lambda n: (preferred_order.index(n) if n in preferred_order else 99, n),
    )

    header_meta: dict[str, Any] = {
        "ref_no": "",
        "sll_ref": "",
        "modality": "ROAD",
        "origin_warehouse": "",
        "destination_warehouse": "",
        "shipper": "",
        "consignee": "",
        "clearing_agent": "",
        "final_dest_contacts": "",
    }
    cargo_lines: list[dict[str, Any]] = []
    warnings: list[str] = []
    source_sheet = sheet_names[0]

    for sname in sheet_names:
        rows = sheets[sname]
        if not rows:
            warnings.append(f"Skipped blank worksheet '{sname}' (non-blocking).")
            continue

        # Extract key-value header fields from top rows before the table header
        header_row_idx: int | None = None
        col_indices: dict[str, int] = {}

        for r_idx, row in enumerate(rows):
            mapped: dict[str, int] = {}
            unrecognized_headers: list[str] = []
            for c_idx, cell in enumerate(row):
                f = _match_column_field(cell, _FM_COL_MAP)
                if f and f not in mapped:
                    mapped[f] = c_idx
                elif cell.strip():
                    unrecognized_headers.append(cell.strip())
            if len(mapped) >= 3 and ("material_sku" in mapped or "material_description" in mapped):
                header_row_idx = r_idx
                col_indices = mapped
                source_sheet = sname
                if r_idx > 0:
                    warnings.append(
                        f"Tolerated {r_idx} pre-header/merged banner row(s) on sheet '{sname}'."
                    )
                if unrecognized_headers:
                    warnings.append(
                        f"Tolerated {len(unrecognized_headers)} extra header column(s) on sheet '{sname}'."
                    )
                break

            # Scan header metadata key/value pairs in top banner rows
            for c_idx in range(len(row) - 1):
                k = _norm_header(row[c_idx])
                v = row[c_idx + 1].strip()
                if not v:
                    continue
                if k in ("ref_no", "reference", "fm_ref", "ref"):
                    header_meta["ref_no"] = header_meta["ref_no"] or v
                elif k in ("sll_ref", "salalah_ref", "corridor_ref"):
                    header_meta["sll_ref"] = header_meta["sll_ref"] or v
                elif k in ("modality", "mode", "transport_mode"):
                    header_meta["modality"] = v.upper()
                elif k in ("origin_warehouse", "origin_wh", "origin"):
                    header_meta["origin_warehouse"] = header_meta["origin_warehouse"] or v
                elif k in ("destination_warehouse", "dest_wh", "destination"):
                    header_meta["destination_warehouse"] = header_meta["destination_warehouse"] or v
                elif k in ("shipper", "consignor", "donor"):
                    header_meta["shipper"] = header_meta["shipper"] or v
                elif k in ("consignee", "receiver"):
                    header_meta["consignee"] = header_meta["consignee"] or v
                elif k in ("clearing_agent", "customs_broker", "broker"):
                    header_meta["clearing_agent"] = header_meta["clearing_agent"] or v
                elif k in ("final_dest_contacts", "contacts", "consignee_contact"):
                    header_meta["final_dest_contacts"] = header_meta["final_dest_contacts"] or v

        if header_row_idx is None:
            continue

        line_no = 0
        for row in rows[header_row_idx + 1 :]:
            def _val(field: str) -> str:
                idx = col_indices.get(field)
                if idx is None or idx >= len(row):
                    return ""
                return row[idx].strip()

            sku = _val("material_sku")
            desc = _val("material_description")
            if not sku and not desc:
                continue
            if sku.lower() in ("total", "grand total", "subtotal") or desc.lower() in ("total", "grand total"):
                continue

            line_no += 1
            sled_val = _excel_serial_to_iso(_val("sled_expiry_date"))
            temp_exc = _is_truthy_cell(_val("temp_excursion"))
            explicit_hold = _is_truthy_cell(_val("quarantine"))
            q_flag, q_reason = _evaluate_sled_quarantine(
                sled_val,
                temp_excursion=temp_exc,
                explicit_hold=explicit_hold,
            )
            cargo_lines.append(
                {
                    "line_no": line_no,
                    "bl_or_awb": _val("bl_or_awb") or None,
                    "shipment_no": _val("shipment_no") or None,
                    "batch_no": _val("batch_no") or None,
                    "vendor_batch": _val("vendor_batch") or None,
                    "gen_batch": _val("gen_batch") or None,
                    "sales_doc": _val("sales_doc") or None,
                    "po_number": _val("po_number") or None,
                    "delivery_no": _val("delivery_no") or None,
                    "material_sku": sku or f"SKU-{line_no:03d}",
                    "material_description": desc or sku,
                    "uom": (_val("uom") or "CARTON").upper(),
                    "qty": _to_float(_val("qty"), 1.0),
                    "pallets": _to_float(_val("pallets"), 0.0),
                    "cartons": _to_float(_val("cartons"), 0.0),
                    "cbm": round(_to_float(_val("cbm"), 0.0), 3),
                    "gross_weight_kg": round(_to_float(_val("gross_weight_kg"), 0.0), 2),
                    "value_usd_cents": _to_usd_cents(_val("value_usd")),
                    "value_eur_cents": _to_usd_cents(_val("value_eur")),
                    "mfg_date": _excel_serial_to_iso(_val("mfg_date")),
                    "sled_expiry_date": sled_val,
                    "gr_date": _excel_serial_to_iso(_val("gr_date")),
                    "warehouse": _val("warehouse") or header_meta["origin_warehouse"] or None,
                    "zone": _val("zone") or None,
                    "bin": _val("bin") or None,
                    "quarantine_flag": q_flag,
                    "quarantine_reason": q_reason,
                    "temp_excursion_flag": temp_exc,
                }
            )
        if cargo_lines:
            break

    if not cargo_lines:
        raise ValueError("Freight manifest workbook contains zero valid cargo lines / required lots.")

    total_cbm = round(sum(l["cbm"] for l in cargo_lines), 3)
    quarantined_count = sum(1 for l in cargo_lines if l["quarantine_flag"])
    expired_count = sum(1 for l in cargo_lines if l["quarantine_reason"] == "EXPIRED_SLED")
    temp_exc_count = sum(1 for l in cargo_lines if l["temp_excursion_flag"])

    summary = {
        "source_sheet": source_sheet,
        "line_count": len(cargo_lines),
        "total_qty": round(sum(l["qty"] for l in cargo_lines), 3),
        "total_pallets": round(sum(l["pallets"] for l in cargo_lines), 2),
        "total_cartons": round(sum(l["cartons"] for l in cargo_lines), 2),
        "total_cbm": total_cbm,
        "indicative_feus_at_49_2": round(total_cbm / 49.2, 2) if total_cbm > 0 else 0.0,
        "total_weight_kg": round(sum(l["gross_weight_kg"] for l in cargo_lines), 2),
        "total_value_usd_cents": sum(l["value_usd_cents"] for l in cargo_lines),
        "total_value_eur_cents": sum(l["value_eur_cents"] for l in cargo_lines),
        "quarantined_count": quarantined_count,
        "expired_count": expired_count,
        "temp_excursion_count": temp_exc_count,
    }

    return {
        "header": header_meta,
        "cargo_lines": cargo_lines,
        "warnings": warnings,
        "summary": summary,
    }


def _classify_pricing_category(description: str, explicit_category: str = "", sheet_name: str = "") -> str:
    cat = explicit_category.strip().upper()
    valid = {
        "FREIGHT",
        "ORIGIN_CLEARANCE",
        "EXEMPTION_FEE",
        "RELEASE_ORDER",
        "BORDER_CLEARANCE",
        "INLAND_CLEARANCE",
        "AUTHORITY_FEE",
        "DISCOUNT",
    }
    if cat in valid:
        return cat
    hay = f"{description} {sheet_name}".lower()
    if "discount" in hay or "rebate" in hay or "خصم" in hay:
        return "DISCOUNT"
    if "scamcha" in hay or "authority" in hay or "regulatory" in hay or "هيئة" in hay:
        return "AUTHORITY_FEE"
    if "exemption" in hay or "إعفاء" in hay:
        return "EXEMPTION_FEE"
    if "release order" in hay or "provisional" in hay or "إفراج" in hay:
        return "RELEASE_ORDER"
    if "afar" in hay or "dhamar" in hay or "inland" in hay or "عفار" in hay or "ذمار" in hay:
        return "INLAND_CLEARANCE"
    if "shahen" in hay or "shahn" in hay or "wadeeah" in hay or "border" in hay or "شحن" in hay or "الوديعة" in hay:
        return "BORDER_CLEARANCE"
    if "origin" in hay and "clearance" in hay:
        return "ORIGIN_CLEARANCE"
    if "clearance" in hay or "custom" in hay or "تخليص" in hay:
        return "BORDER_CLEARANCE"
    return "FREIGHT"


def _infer_location(description: str, explicit_location: str = "") -> str | None:
    if explicit_location.strip():
        return explicit_location.strip()
    low = description.lower()
    for token, label in (
        ("afar", "Afar/Dhamar"),
        ("dhamar", "Afar/Dhamar"),
        ("shahen", "Shahen"),
        ("shahn", "Shahen"),
        ("wadeeah", "Al Wadeeah"),
        ("salalah", "Salalah"),
        ("aden", "Aden"),
        ("sana", "Sana'a"),
        ("hodeidah", "Hodeidah"),
    ):
        if token in low:
            return label
    return None


_RATE_COL_MAP: dict[str, tuple[str, ...]] = {
    "description": ("description", "service", "item", "charge", "particulars", "line_item", "scope"),
    "category": ("category", "charge_type", "type", "cost_type"),
    "location": ("location", "corridor", "checkpoint", "port", "route", "hub"),
    "equipment_type": ("equipment_type", "equipment", "truck_type", "container", "unit_type"),
    "rate_usd": ("rate_usd", "unit_rate", "rate", "price_usd", "unit_price", "price"),
    "quantity": ("quantity", "qty", "units", "count"),
    "total_usd": ("total_usd", "total", "amount_usd", "amount", "subtotal"),
}


def parse_rate_card_xlsx(content: bytes) -> dict[str, Any]:
    """Parse Multi-Line Rate Card `.xlsx` (`Price List_COTO OS26009` layout) into validated JSON."""
    sheets = read_xlsx_sheets(content)
    if not sheets:
        raise ValueError("Workbook contains no readable worksheets.")

    pricing_lines: list[dict[str, Any]] = []
    sheets_parsed: list[str] = []
    warnings: list[str] = []
    line_no = 0

    for sname, rows in sheets.items():
        if not rows:
            warnings.append(f"Skipped blank worksheet '{sname}' (non-blocking).")
            continue
        header_row_idx: int | None = None
        col_indices: dict[str, int] = {}

        for r_idx, row in enumerate(rows):
            mapped: dict[str, int] = {}
            for c_idx, cell in enumerate(row):
                f = _match_column_field(cell, _RATE_COL_MAP)
                if f and f not in mapped:
                    mapped[f] = c_idx
            if "description" in mapped and ("rate_usd" in mapped or "total_usd" in mapped):
                header_row_idx = r_idx
                col_indices = mapped
                if r_idx > 0:
                    warnings.append(f"Tolerated {r_idx} pre-header/merged banner row(s) on sheet '{sname}'.")
                break

        if header_row_idx is None:
            warnings.append(f"Worksheet '{sname}' lacked rate-card headers and was skipped (non-blocking).")
            continue

        sheets_parsed.append(sname)
        for row in rows[header_row_idx + 1 :]:
            def _val(field: str) -> str:
                idx = col_indices.get(field)
                if idx is None or idx >= len(row):
                    return ""
                return row[idx].strip()

            desc = _val("description")
            if not desc:
                continue
            if desc.lower() in ("total", "grand total", "net total", "subtotal"):
                continue

            rate_cents = _to_usd_cents(_val("rate_usd"))
            qty = _to_float(_val("quantity"), 1.0)
            if qty <= 0:
                qty = 1.0
            total_cents = _to_usd_cents(_val("total_usd"))
            if total_cents == 0 and rate_cents != 0:
                total_cents = int(
                    (Decimal(rate_cents) * Decimal(str(qty))).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
                )
            if rate_cents == 0 and total_cents != 0:
                rate_cents = int(
                    (Decimal(total_cents) / Decimal(str(qty))).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
                )
            if rate_cents == 0 and total_cents == 0:
                continue

            category = _classify_pricing_category(desc, _val("category"), sname)
            if category == "DISCOUNT" and total_cents > 0:
                total_cents = -abs(total_cents)
                rate_cents = -abs(rate_cents)

            line_no += 1
            pricing_lines.append(
                {
                    "line_no": line_no,
                    "sheet": sname,
                    "description": desc,
                    "category": category,
                    "location": _infer_location(desc, _val("location")),
                    "equipment_type": _val("equipment_type") or None,
                    "rate_usd_cents": rate_cents,
                    "quantity": round(qty, 3),
                    "total_usd_cents": total_cents,
                }
            )

    if not pricing_lines:
        raise ValueError("Rate card workbook contains zero valid pricing lines.")

    gross_cents = sum(l["total_usd_cents"] for l in pricing_lines if l["category"] != "DISCOUNT" and l["total_usd_cents"] > 0)
    discount_cents = sum(abs(l["total_usd_cents"]) for l in pricing_lines if l["category"] == "DISCOUNT" or l["total_usd_cents"] < 0)
    if discount_cents > gross_cents:
        raise ValueError("Invalid rate card totals: discount exceeds gross charges.")
    net_cents = gross_cents - discount_cents

    return {
        "sheets_parsed": sheets_parsed,
        "pricing_lines": pricing_lines,
        "warnings": warnings,
        "summary": {
            "line_count": len(pricing_lines),
            "gross_usd_cents": gross_cents,
            "discount_usd_cents": discount_cents,
            "net_total_usd_cents": net_cents,
            "escrow_1010_segregated": True,
        },
    }
