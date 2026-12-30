# Trucker OS (`trucker-ye`) — Audit Sync & Canonical Truth Notes

**Synced:** `2026-12-30` (Audit `AUDIT-2026-12-30-0145`, Wave 3 `REL-002`, `XSYS-001`, `XSYS-002`)

This file records canonical runtime truth where older markdown files under `docs/` have drifted:

| Topic | Older Docs Claim | Canonical Live Truth |
|---|---|---|
| Primary Database | SQLite / TimescaleDB | **PostgreSQL 16.16 + PostGIS 3.4.2 + pgcrypto 1.3** (`trucker_prod` + 6 `trucker_tenant_*` DBs). **TimescaleDB is NOT installed** (`XSYS-001`). |
| Python Packaging | `requirements.txt` | **`pyproject.toml`** (Python `3.12.3` in production venv `/srv/trucker-ye/venv`). |
| Admin Router | `admin_router.py` | **`apps/api_python/admin_rbac_router.py`**. |
| Runtime Process | Docker Compose (`--reload`) | Bare-metal **systemd** (`trucker-ye-api.service` on `127.0.0.1:18040`, `trucker-ye-web.service` behind Nginx). |
| APK Release Metadata | `release-metadata.json` `Dec 29` | Served binaries (`trucker-driver-wms.apk` & `trucker-ye-online.apk`) are identical Dec 15 builds (92 MB each, same SHA-256) (`XSYS-002`). |
| Alembic Chain | Revisions `0001`–`0014` | Live DBs at `20261231_0014`. Wave 1 staged `20261231_0015` (immutability triggers + `wps_payroll_runs`); Wave 2 staged `20261231_0016` (6 missing UNIQUE constraints + `zatca_invoice_chain`). |
| Production Env Flags | `.env` `DISABLE_LOGIN_2FA=true` | `DISABLE_LOGIN_2FA` is dead/unread in code. `TRUCKER_ENABLE_DEMO_MOCK_DATA` is overridden to `false` by `NODE_ENV=production` in `mockStore.ts`. |
