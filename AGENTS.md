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

## 2. Telemetry, Data Preservation & Field Commissioning Rules

- **Live Field Devices:** 11 registered Teltonika units (sedans + **Come Coco** John Deere 310J `865124070921210`) plus future box trucks stream to **`ingestor.vantx.app:9000`** (IPv4 `A` record only — **never** add an `AAAA` record for Teltonika TCP). **Never discard or break capture of raw telemetry data.**
- **Raw-First Ingestion & Zero-Packet-Loss Invariants (`apps/telemetry-ingestor`):**
  1. Enforce bounded TCP framing (`MAX_PACKET_BYTES=65536`), zero preamble, digits-only IMEI handshake (10–20 digits; Luhn is **warn-only**, never reject real devices on Luhn), and CRC-16/IBM validation (`VALIDATION_MODE=warn|enforce`).
  2. Persist **100% pure raw Teltonika AVL records** (GPS + complete lossless `io_data` JSONB) into `raw_telemetry_records` using collision-proof deduplication `PK (imei, recorded_at, record_hash)` (`skipDuplicates: true`). Never mix non-raw legacy formats into `raw_telemetry_records` (pre-raw v1 data is isolated in `legacy_v1_telemetry`).
  3. Capture any CRC, record-count, codec, or parse anomaly raw hex bytes into `raw_packet_quarantine` (rate-limited) — never silently drop bytes.
  4. Send the 4-byte Teltonika ACK immediately — **never run trip detection, road snapping, scoring, or external API calls synchronously before ACK**.
  5. Guard `device_live_states` updates with `WHERE EXCLUDED.last_recorded_at >= device_live_states.last_recorded_at OR device_live_states.last_recorded_at > $maxAllowedFutureAt`, and skip future-skewed timestamps (`recordedAt > receivedAt + MAX_FUTURE_TIMESTAMP_SKEW_MS`, default 5 min) when updating `device_live_states` so neither Panama rural/Interamericana delayed bursts nor FMC650 `2036-02-07` NTP-rollover timestamps poison live GPS.
- **Remote Device Config via Truphone/1GLOBAL SMS API:** Verified workflow, endpoints (`iot.truphone.com/api/v2.0/sims/send_sms` & `/status/`), Come Coco ICCID (`8944474400007701493`), and FMC650 parameter IDs live in `docs/runbooks/truphone-teltonika-sms-config.md`. Keep `TRUPHONE_API_TOKEN`, `TELTONIKA_SMS_LOGIN`, and `TELTONIKA_SMS_PASSWORD` only in gitignored `.env.local` (never commit secrets).
- **Frictionless Field Commissioning:** Keep `IMEI_ALLOWLIST_MODE=auto_register` as default so field installs require zero manual IMEI pre-entry: defer `HardwareDevice` creation (`status = PENDING_REVIEW`) until the first valid Codec 8/8E packet arrives (auto-extracting VIN across IO `256`/`325`/`528`), and surface live readiness via `GET /commissioning/recent`.
- **Query Performance Invariant:** Dashboards, maps, and brokerage APIs must read **plain typed SQL columns** (`device_live_states` and Milestone 2 derived tables) — **never scan `raw_telemetry_records.io_data` JSONB** for live UI queries.
- **Preserved Panama Road Dataset:** Keep `map_links` (25,767 Panama road links, 3,476 manually verified speed limits) intact for future overspeed scoring without Valhalla/HERE.
- **BullMQ v5 Gotcha:** Never include colons (`:`) in custom BullMQ `jobId` values (use underscores + epoch ms).

## 3. Current Architecture, Budget & Deployment Discipline

- **Milestone 1 Status (Complete):**
  - Legacy v1 POC is archived on git tag `archive/v1-poc` and retired v1 apps are removed from `main`.
  - Audited `@vantx/telemetry-parser` (9 tests), TimescaleDB v2 `packages/database`, and rewritten `apps/telemetry-ingestor` (8 tests) are live on DigitalOcean with all **4.30M historical EC2 rows** migrated & compressed (~725 MB on disk).
- **Next Target (Milestone 2 Monorepo Additions):**
  - `apps/api` (single NestJS modular monolith + BullMQ/Redis workers)
  - `apps/web` (single responsive Next.js web app: Ops Console, Shipper Portal/Tracking, Mobile-first Driver View)
- **Solo-Founder Cost Discipline (Strict):**
  - Production runs on a **$6/mo DigitalOcean Basic Droplet** (`134.122.15.102`, NYC3, 1 vCPU, 1 GB RAM + 2 GB swap, 25 GB SSD) with `vantx_db` (TimescaleDB 17, 448 MB cap, 7-day compression), `vantx_ingestor` (160 MB cap), Nginx + Let's Encrypt HTTPS, and 0-MB host `cron` backups (`/opt/vantx-core/infra/digitalocean/backup.sh`).
  - Keep `vantx_redis` gated under Docker Compose profile `worker` until Milestone 2 workers exist; avoid paid managed add-ons until revenue justifies them (prefer 1-click resize to $12/mo 2 GB RAM for Milestone 2 and Cloudflare R2 free tier for POD/docs before paying for Spaces).
- **CI-First Deployment Workflow:** Always commit & push to `main` so GitHub Actions (`.github/workflows/deploy-ingestor.yml`) runs build + tests and publishes `ghcr.io/vantx-app/*:latest` images, then pull on the Droplet (`docker compose pull && docker compose up -d --no-build`) — do **not** build production Docker images locally as the primary deploy path when GitHub Actions is configured.
