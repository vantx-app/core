# VantX v2 — Workspace Rules & Project Context

> **Active Pivot:** This repository is transitioning from a legacy v1 POC (Telematics SaaS + Sedan Rental Marketplace) to **VantX v2**, a production-grade **telematics-powered freight brokerage in Panama**.
> Full strategic context & roadmap: `docs/v2-product-context.md`

## 1. Product & Domain Guardrails (Never Violate)

- **Business Model:** Telematics-powered freight brokerage earning a spread (`Shipper Rate − Carrier Pay`). Do **not** build SaaS telematics subscription billing, Stripe checkout walls, or vehicle-rental marketplace features (the sedan rental branch is parked and out of scope for v1).
- **Initial Niche (Panama, USD):** Box trucks (*camiones cerrados*) hauling dry FMCG cargo (e.g., cigarettes, toilet paper, packaged consumer goods).
- **Supply Hierarchy:** Always model `Carrier → Driver + Vehicle`. An independent owner-operator is a 1-person `Carrier`. Keep settlement recipient (`Carrier`), driving reputation (`Driver`), and physical asset (`Vehicle`) distinct.
- **Load & Pricing Model:**
  - Loads are **multi-stop by default**: `Load → ordered Stops[]` (1+ pickups, 1+ dropoffs).
  - Pricing is fixed `Shipper Rate` vs. fixed `Carrier Pay` (rates hidden from the opposite side; `Carrier Pay` shown upfront on offers).
- **Financials (v1):** Pay-when-paid ledger with separate **Shipper Invoices (AR)** and **Carrier Settlements (AP)** tracked via manual payment references (ACH / Yappy / check). No fuel advances in v1, **but AP settlements must support line-item deductions** (e.g., `DEVICE_INSTALLMENT`).
- **Hardware Policy:** Teltonika device is installed before Trip #1 and recovered via deductions across initial trips. Keep post-payoff ownership/return status flexible in the schema (`HardwareAsset` + `HardwareCustodyAgreement` with balance & status) since legal/business terms are still being finalized.
- **Driver UX Invariant (Critical):** Shippers must feel safe **without saturating drivers with UI friction on the street**. Automate status/security silently via Teltonika (geofence arrival/departure, live tracking, unplug/tamper & unauthorized-stop alerts) and keep manual driver POD to 1–2 fast taps (geotagged photo of signed *Guía de Carga*).
- **Vetting & Scoring (v1):** Manual ops approval of Panama compliance documents (Cédula, license class, *Récord Policivo*, ATTT record, RUV/*Revisado*, insurance) with expiration alerts — **do not use AWS Textract**. Use an explainable v1 reputation score (execution reliability + Teltonika harsh driving/idling/unplug events) — **do not run Valhalla**.
- **Phase 2 Scope (Do Not Prematurely Overbuild in v1):** WhatsApp load intake/dispatch, Uber-style automated cascading offer stack, native mobile app, and ML telemetry models. Design clean seams for them, but build v1 as a responsive web app first.

## 2. Telemetry & Live Data Preservation Rules

- **Live Field Devices:** Active Teltonika units in sedans and a **John Deere 310J** are transmitting real-world data. **Never discard or break capture of raw telemetry data** — historical and ongoing raw packets must be preserved for future ML/analytics training.
- **Raw-First Ingestion Invariant:** The TCP ingestor (`apps/telemetry-ingestor`) must stay thin and deterministic:
  1. Enforce packet framing, max-size bounds, CRC16 validation, and IMEI allowlist.
  2. Persist immutable raw telemetry records (GPS + complete raw IO JSONB) and enqueue an async job.
  3. Send the Teltonika ACK immediately — **never run trip detection, scoring, or external API calls synchronously before ACK**.
- **Out-of-Order Tolerance:** Account for Panama rural/Interamericana cellular dead zones where Teltonika flushes buffered historical packets out of order.

## 3. Target Architecture & Migration Sequence

- **Repo Transition:** Archive legacy v1 on branch/tag `archive/v1-poc`. Only carry forward an audited, unit-tested `packages/telemetry-parser` (Teltonika Codec 8/8E).
- **Target v2 Monorepo (TypeScript):**
  - `apps/telemetry-ingestor` (thin Node raw TCP listener)
  - `apps/api` (single NestJS modular monolith + BullMQ/Redis workers)
  - `apps/web` (single responsive Next.js web app: Ops Console, Shipper Portal/Tracking, Mobile-first Driver View)
  - `packages/telemetry-parser` + `packages/database` (Prisma + PostgreSQL/TimescaleDB)
- **Infrastructure & Cutover Order:** Move off AWS EC2 to predictable flat-rate **DigitalOcean** (+ DO Spaces for POD/docs). Execute **telemetry-first cutover**: archive EC2 `pg_dump` data → deploy clean raw ingestor + DB on DigitalOcean behind a DNS hostname (e.g., `telemetry.vantx.app:9000`) → repoint live devices → shut down EC2 → build v2 brokerage MVP on top.
