#!/usr/bin/env python3
"""CLI Loader for Global Air / Sea / Land Ports Catalogue (`global_ports_catalogue`).

Supports ingesting:
1. Curated starter pack (`--seed-starter`)
2. Official UN/LOCODE CodeList CSV (`--unlocode path/to/code-list.csv`)
3. OurAirports `airports.csv` dataset (`--airports path/to/airports.csv`)

Usage examples:
  python scripts/import_global_ports.py --seed-starter --dry-run
  python scripts/import_global_ports.py --unlocode unlocode.csv --airports airports.csv --database-url sqlite+aiosqlite:///./trucker_local.db
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import re
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

# Allow invoking from repo root or scripts/
REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from apps.api_python.global_ports_seed import GLOBAL_PORTS_STARTER_PACK  # noqa: E402

_UNLOCODE_COORD_RE = re.compile(r"^(\d{2})(\d{2})([NS])\s+(\d{3})(\d{2})([EW])$")


def _parse_unlocode_coordinates(raw: str | None) -> tuple[Decimal, Decimal]:
    """Parse UN/LOCODE DDMMN DDDMME coordinate string into decimal lat/lng."""
    val = (raw or "").strip().upper()
    m = _UNLOCODE_COORD_RE.match(val)
    if not m:
        return Decimal("0.000000"), Decimal("0.000000")
    lat_d, lat_m, lat_h, lng_d, lng_m, lng_h = m.groups()
    lat = Decimal(int(lat_d)) + (Decimal(int(lat_m)) / Decimal(60))
    lng = Decimal(int(lng_d)) + (Decimal(int(lng_m)) / Decimal(60))
    if lat_h == "S":
        lat = -lat
    if lng_h == "W":
        lng = -lng
    return lat.quantize(Decimal("0.000001")), lng.quantize(Decimal("0.000001"))


def _safe_decimal(raw: str | None, default: Decimal = Decimal("0.000000")) -> Decimal:
    try:
        return Decimal(str(raw or "").strip()).quantize(Decimal("0.000001"))
    except (InvalidOperation, ValueError):
        return default


def parse_unlocode_csv(csv_path: Path, limit: int | None = None) -> list[dict[str, Any]]:
    """Parse official UN/LOCODE CSV rows into normalized `global_ports_catalogue` dicts.

    Supports both header-based CSVs (Country, Location, Name, NameWoDiacritics, Function, Coordinates, IATA)
    and headerless official UNECE CodeList CSVs (Ch, Country, Location, Name, NameWoDiacritics, SubDiv, Function, Status, Date, IATA, Coordinates, Remarks).
    """
    records: list[dict[str, Any]] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        sample = fh.read(1024)
        fh.seek(0)
        first_line = sample.splitlines()[0] if sample else ""
        has_header = "country" in first_line.lower() and "location" in first_line.lower()

        if has_header:
            reader = csv.DictReader(fh)
            for row in reader:
                country = (row.get("Country") or row.get("country") or "").strip().upper()
                loc = (row.get("Location") or row.get("location") or "").strip().upper()
                name = (row.get("NameWoDiacritics") or row.get("Name") or row.get("name") or "").strip()
                func_code = (row.get("Function") or row.get("function") or "").strip()
                iata = (row.get("IATA") or row.get("iata") or "").strip().upper() or None
                coords = row.get("Coordinates") or row.get("coordinates") or ""
                if len(country) != 2 or len(loc) != 3 or not name:
                    continue
                mode = _classify_unlocode_function(func_code)
                if mode is None:
                    continue
                lat, lng = _parse_unlocode_coordinates(coords)
                unlocode = f"{country}{loc}"
                records.append(
                    {
                        "code": unlocode if mode == "SEA" else f"{mode[:3]}-{unlocode}",
                        "unlocode": unlocode,
                        "iata_code": iata if (iata and len(iata) == 3) else None,
                        "icao_code": None,
                        "name_en": name[:160],
                        "name_ar": name[:160],
                        "country_iso2": country,
                        "city": name[:120],
                        "mode": mode,
                        "lat": lat,
                        "lng": lng,
                        "is_active": True,
                    }
                )
                if limit and len(records) >= limit:
                    break
        else:
            reader_raw = csv.reader(fh)
            for cols in reader_raw:
                if len(cols) < 11:
                    continue
                country = cols[1].strip().upper()
                loc = cols[2].strip().upper()
                name = (cols[4].strip() or cols[3].strip())
                func_code = cols[6].strip()
                iata = cols[9].strip().upper() or None
                coords = cols[10].strip()
                if len(country) != 2 or len(loc) != 3 or not name:
                    continue
                mode = _classify_unlocode_function(func_code)
                if mode is None:
                    continue
                lat, lng = _parse_unlocode_coordinates(coords)
                unlocode = f"{country}{loc}"
                records.append(
                    {
                        "code": unlocode if mode == "SEA" else f"{mode[:3]}-{unlocode}",
                        "unlocode": unlocode,
                        "iata_code": iata if (iata and len(iata) == 3) else None,
                        "icao_code": None,
                        "name_en": name[:160],
                        "name_ar": name[:160],
                        "country_iso2": country,
                        "city": name[:120],
                        "mode": mode,
                        "lat": lat,
                        "lng": lng,
                        "is_active": True,
                    }
                )
                if limit and len(records) >= limit:
                    break
    return records


def _classify_unlocode_function(func_code: str) -> str | None:
    """Map UN/LOCODE 8-char function classifier (1=Port, 4=Airport, B=Border crossing, 6=ICD)."""
    if "1" in func_code:
        return "SEA"
    if "4" in func_code:
        return "AIR"
    if "B" in func_code.upper():
        return "LAND_BORDER"
    if "6" in func_code:
        return "INLAND_CHECKPOINT"
    return None


def parse_ourairports_csv(csv_path: Path, limit: int | None = None) -> list[dict[str, Any]]:
    """Parse OurAirports `airports.csv` into normalized `AIR` records (large/medium/cargo airports with IATA)."""
    records: list[dict[str, Any]] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            airport_type = (row.get("type") or "").strip().lower()
            iata = (row.get("iata_code") or "").strip().upper()
            icao = (row.get("ident") or row.get("gps_code") or "").strip().upper()
            country = (row.get("iso_country") or "").strip().upper()
            name = (row.get("name") or "").strip()
            city = (row.get("municipality") or name).strip()
            if not iata or len(iata) != 3 or len(country) != 2 or not name:
                continue
            if airport_type and airport_type not in ("large_airport", "medium_airport", "small_airport"):
                continue
            lat = _safe_decimal(row.get("latitude_deg"))
            lng = _safe_decimal(row.get("longitude_deg"))
            records.append(
                {
                    "code": f"AIR-{iata}",
                    "unlocode": f"{country}{iata}",
                    "iata_code": iata,
                    "icao_code": icao[:8] if icao else None,
                    "name_en": name[:160],
                    "name_ar": name[:160],
                    "country_iso2": country,
                    "city": city[:120],
                    "mode": "AIR",
                    "lat": lat,
                    "lng": lng,
                    "is_active": True,
                }
            )
            if limit and len(records) >= limit:
                break
    return records


async def upsert_ports_to_db(records: list[dict[str, Any]], database_url: str | None = None) -> dict[str, int]:
    """Idempotently upsert normalized port records into `global_ports_catalogue`."""
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from apps.api_python.models import Base, GlobalPortCatalogue, get_database_url

    dsn = database_url or get_database_url()
    eng = create_async_engine(dsn, echo=False)
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(bind=eng, class_=AsyncSession, expire_on_commit=False)
    inserted = 0
    updated = 0

    async with factory() as session:
        existing_map = {
            row.code: row
            for row in (await session.scalars(select(GlobalPortCatalogue))).all()
        }
        for rec in records:
            code = str(rec["code"]).strip().upper()[:32]
            existing = existing_map.get(code)
            if existing is None:
                obj = GlobalPortCatalogue(
                    code=code,
                    unlocode=rec.get("unlocode"),
                    iata_code=rec.get("iata_code"),
                    icao_code=rec.get("icao_code"),
                    name_en=rec["name_en"],
                    name_ar=rec.get("name_ar") or rec["name_en"],
                    country_iso2=rec["country_iso2"].upper()[:2],
                    city=rec["city"],
                    mode=rec["mode"],
                    lat=rec["lat"],
                    lng=rec["lng"],
                    is_active=bool(rec.get("is_active", True)),
                )
                session.add(obj)
                existing_map[code] = obj
                inserted += 1
            else:
                existing.unlocode = rec.get("unlocode") or existing.unlocode
                existing.iata_code = rec.get("iata_code") or existing.iata_code
                existing.icao_code = rec.get("icao_code") or existing.icao_code
                existing.name_en = rec["name_en"]
                if rec.get("name_ar") and rec["name_ar"] != rec["name_en"]:
                    existing.name_ar = rec["name_ar"]
                existing.city = rec["city"]
                existing.mode = rec["mode"]
                existing.lat = rec["lat"]
                existing.lng = rec["lng"]
                updated += 1
        await session.commit()

    await eng.dispose()
    return {"inserted": inserted, "updated": updated, "total_processed": len(records)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import UN/LOCODE & OurAirports datasets into global_ports_catalogue.")
    parser.add_argument("--seed-starter", action="store_true", help="Include curated Yemen/GCC & global starter pack.")
    parser.add_argument("--unlocode", type=Path, default=None, help="Path to UN/LOCODE CSV file.")
    parser.add_argument("--airports", type=Path, default=None, help="Path to OurAirports airports.csv file.")
    parser.add_argument("--limit", type=int, default=None, help="Optional per-source row limit.")
    parser.add_argument("--database-url", type=str, default=None, help="Target SQLAlchemy async DB URL.")
    parser.add_argument("--dry-run", action="store_true", help="Parse and summarize without writing to DB.")
    args = parser.parse_args(argv)

    records: list[dict[str, Any]] = []
    if args.unlocode:
        records.extend(parse_unlocode_csv(args.unlocode, limit=args.limit))
    if args.airports:
        records.extend(parse_ourairports_csv(args.airports, limit=args.limit))
    if args.seed_starter or (not args.unlocode and not args.airports):
        # Put curated starter pack last so bilingual Arabic names win on code collisions
        records.extend(GLOBAL_PORTS_STARTER_PACK)

    dedup: dict[str, dict[str, Any]] = {}
    for r in records:
        dedup[str(r["code"]).strip().upper()] = r
    final_records = list(dedup.values())

    if args.dry_run:
        by_mode: dict[str, int] = {}
        for r in final_records:
            by_mode[r["mode"]] = by_mode.get(r["mode"], 0) + 1
        print(f"[DRY-RUN] Parsed {len(final_records)} unique ports: {by_mode}")
        return 0

    stats = asyncio.run(upsert_ports_to_db(final_records, database_url=args.database_url))
    print(f"[OK] global_ports_catalogue sync complete: {stats}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
