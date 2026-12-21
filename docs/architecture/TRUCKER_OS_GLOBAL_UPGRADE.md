# Trucker OS Global Upgrade Architecture (Sea/Air/Land, Sovereign Tenants, UNGM Tendering, AI)

- Baseline: Alembic `20261227_0008`, commit `fca1d89`, isolated `trucker_tenant_*` DBs, `1010` escrow segregation.
- Invariants:
  1. AI never posts journals, releases escrow, or awards tenders without explicit Maker-Checker approval.
  2. External DB hosts require TLS, tenant-scoped KMS/envelope keys, and automated failover/read-only drill checks.
  3. Sealed tender bids remain encrypted/hidden until bid-opening timestamp; Q&A broadcasts are auditable.
  4. All Gemini Live/Voice sessions use short-lived ephemeral tokens and log tool-call provenance.
