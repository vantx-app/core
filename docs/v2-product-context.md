# VantX v2 — Product Vision, Business Context & Finalized Architecture Decisions

> **Status:** Finalized Core Decisions (v1 Scope Locked via Design Interview)  
> **Last Updated:** 2026-12-01  
> **Purpose:** Single source of truth for the pivot from the v1 POC to the production-grade VantX v2 platform. Keep this updated as milestones are executed.

---

## 1. Executive Summary & Pivot

VantX originally started as a spike/POC combining two concepts:
1. A **subscription-based GPS/telematics SaaS** sold to fleet owners.
2. A **vehicle-owner ↔ vetted-driver rental marketplace** (connecting sedan owners with drivers who have verified driving records).

Due to fuel prices and Panamanian market realities, VantX is pivoting to a **production-grade, telematics-powered Freight Brokerage ("Uber for vetted freight")**:

- **Core Model:** VantX closes commercial freight deals with **shippers**, vets **carriers/drivers** across multiple layers (Panama compliance documents, records, and driving behavior/telematics score), and matches them to **loads**.
- **Monetization:** VantX earns a **brokerage spread/margin** (`Shipper Rate − Carrier Pay`). Drivers/carriers are **not** charged a monthly telematics SaaS subscription.
- **Telematics as Moat:** Every box truck runs a Teltonika device installed **before its first trip**, giving shippers verified visibility, security, and vetted-driver trust.
- **Secondary Business Branch (Fleet & Asset Tracking):** While the sedan rental *marketplace* remains parked, VantX operates a clean, separate **Fleet & Asset Tracking** branch (`fleet.vantx.app` → `apps/fleet`) for semi-trucks, heavy equipment (*Come Coco*), and rental vehicles (*Soluto* & sedans). It runs on the exact same telemetry ingestor and shared NestJS API (`api.vantx.app` → `apps/api`), acts as a warm supply funnel for truck owners into the brokerage, and uses Ops manual activation/suspension (no Stripe checkout walls, no Valhalla).

---

## 2. Market & Initial Niche (Panama)

- **Country & Currency:** Panama (USD natively — Balboa 1:1).
- **Initial Cargo & Vehicle Class:** **Box trucks** (*camiones cerrados* / dry vans) hauling **dry FMCG loads** — specifically **cigarettes, toilet paper, and similar packaged consumer goods**.
  - *High-value / high-shrinkage cargo (cigarettes):* Makes vetting, live GPS, tamper/unplug alerts, unexpected-stop alerts, and verifiable POD a core selling point.
  - *High-volume / multi-stop cargo (toilet paper / FMCG):* Requires multi-stop routes and box-truck capacity tracking.
- **Connectivity:** Urban LTE + rural Interamericana/port dead zones → Teltonika flash buffering & out-of-order delayed packet ingestion must be handled reliably.
- **Communication Culture:** Heavily WhatsApp-first for both shippers and drivers.

---

## 3. Finalized v1 Core Design Decisions

### 3.1 Supply Model (`Carrier → Driver + Vehicle`)
- Support **both independent owner-operators and small fleet companies** from day 1 using a clean `Carrier → Driver + Vehicle` hierarchy.
- An independent owner-operator is simply a 1-person `Carrier`.
- Separates **who gets paid** (`Carrier`), **who drives and accrues reputation** (`Driver`), and **what carries cargo & holds hardware** (`Vehicle`).

### 3.2 Load Structure & Pricing
- **Multi-stop by default:** `Load → ordered Stops[]` (1+ pickups, 1+ dropoffs; point-to-point is simply a 2-stop Load).
- **Brokerage spread pricing:** Fixed `Shipper Rate` and fixed `Carrier Pay` (hidden from each other). `Carrier Pay` is shown upfront when offering a load.

### 3.3 Financials & Cashflow (Panama AR/AP)
- **Pay-when-paid simple ledger in v1** (protects startup working capital — **no fuel advances** in v1).
- Track **Shipper Invoices (AR)** and **Carrier Settlements (AP)** separately using manual bank transfer references (ACH / Yappy / check) — no Stripe/online checkout overhead.
- Carrier Settlement is gated on completed POD + Shipper Invoice paid, **and supports line-item deductions** (specifically `DEVICE_INSTALLMENT` deductions for initial hardware cost recovery).

### 3.4 Teltonika Hardware Policy (Included / Device Payoff)
- **Mandatory before Trip #1:** Every participating box truck must have a Teltonika device installed prior to hauling its first load.
- **Cost recovery via initial trips:** Carriers/drivers are charged for the device incrementally via settlement deductions across their initial trips.
- **Post-payoff ownership/return terms (Open Business Decision):** Whether drivers keep the device under an ongoing usage agreement or return it after paying it off still needs legal/business finalization.
  - *Data model requirement:* Model `HardwareAsset` + `HardwareCustodyAgreement` flexibly with `totalCost`, `recoveredAmount`, and `ownershipStatus` (`VANTX_OWNED`, `PAYING_OFF`, `CARRIER_OWNED_LOCKED`, `RETURNED`) so software never hardcodes a single post-payoff rule.

### 3.5 Cargo Security, POD & Low-Friction Driver UX (Core Product Principle)
- **Non-negotiable UX guardrail:** Make shippers feel safe **without saturating drivers with UI steps/forms**, because drivers are dealing with street stress and physical deliveries.
- **Automate silently via Teltonika wherever possible:**
  - Automatic geofence arrival/departure detection (no manual "arrived/departed" button spam).
  - Live shipper tracking link per load.
  - Silent background security alerts for VantX Ops (device unplug/tamper, prolonged unauthorized stop outside a stop geofence).
- **Minimal manual driver POD effort:** Fast 1–2 tap photo capture of the signed paper *Guía de Carga* / delivery receipt (automatically timestamped & geotagged), plus optional seal/*marchamo* entry only when flagged for high-security loads.

### 3.6 Multi-Layer Vetting & v1 Reputation Score
- **Document Vetting:** Manual ops approval of uploaded Panama compliance documents with **expiration tracking & alerts** (drop AWS Textract OCR to eliminate AWS dependency/cost):
  - *Driver:* Cédula/passport, Panama license category matched to truck class, *Récord Policivo* (DIJ), ATTT driving record.
  - *Vehicle:* RUV / *Revisado*, active insurance (*daños a terceros* + cargo coverage).
- **Explainable v1 Reputation Score** (no Valhalla road-speed-limit engine):
  - **Execution Reliability:** On-time arrival/delivery, completed loads, clean PODs.
  - **Teltonika Driving Behavior:** Harsh braking/acceleration/cornering (eco-driving IOs), excessive idling, device unplug/tamper events.

---

## 4. Phased Roadmap

### Phase 1 — Production Brokerage Core (MVP)
- **Client Surface:** Single responsive **Next.js web application** while building brand & validating ops (Ops/Dispatch Console, Shipper Portal + per-load tracking links, ultra-simple mobile-first Driver Web View).
- **Load Creation:** Platform load creation by shippers + ops entry on behalf of shippers.
- **Dispatch:** Reputation-ranked driver selection / assisted dispatch.
- **Telemetry:** Rock-solid raw-first Teltonika ingestion + live tracking + geofence automation + v1 explainable score.

### Phase 2 — Scale, WhatsApp & Mobile
- **WhatsApp Channel:** Shippers can request/create loads via WhatsApp reaching VantX dispatch; driver notifications via WhatsApp.
- **Uber-Style Cascading Offer Stack:** Automatic load offers sent sequentially in order of driver reputation; declined/timed-out offers cascade down the stack.
- **Native Mobile App:** Downloadable driver app once brand & workflows stabilize.
- **ML Telematics Models:** Train advanced driving/anomaly analysis using the preserved raw telemetry dataset.

---

## 5. Tech Stack, Repo Strategy & Infrastructure Cutover

### 5.1 Repo & Stack Strategy
- **Archive v1:** Tag/branch current repository as `archive/v1-poc` (preserving reference code and the parked sedan-rental marketplace).
- **Lean TypeScript v2 Monorepo (Subdomain-Matched Apps):**
  - `apps/telemetry-ingestor` (`ingestor.vantx.app:9000`) — Rewritten thin, bulletproof raw TCP ingestor.
  - `apps/api` (`api.vantx.app`) — Single shared **NestJS modular monolith** (`auth`, `organizations`, `hardware`, `vehicles`, `tracking-links`, `trips`, and later `carriers`, `shippers`, `vetting`, `loads`, `dispatch`, `financials`) + **BullMQ/Redis** async workers.
  - `apps/fleet` (`fleet.vantx.app`) — Dedicated Next.js + Mapbox GL JS web app for **Fleet & Asset Tracking** (Live Fleet Map, Vehicle Detail, Shareable Tracking Links + legacy `vantx.app/dashboard/track/:id` compatibility, Trip History & Route Replay, Ops Admin).
  - `apps/dashboard` (`dashboard.vantx.app`, next) — Dedicated Next.js web app for **Freight Brokerage** (Ops, Shippers, Mobile-first Drivers).
  - `packages/telemetry-parser` — Audited & unit-tested Teltonika Codec 8/8E parser (the **only** substantial code asset carried forward from v1).
  - `packages/database` — Clean Prisma + **PostgreSQL (+ TimescaleDB)** schema.
- **Retired from v1:** `apps/marketplace`, `apps/marketplace-api`, `apps/landing` (consolidated), Valhalla OSM container, AWS Textract, Stripe SaaS subscription guards, and the 50 KB synchronous `processDataBatch.ts` fuel/snapping monolith.

### 5.2 Existing Hardware & Raw Telemetry Preservation (Completed in Milestone 1)
- **Live Field Devices:** 11 registered Teltonika units (sedans + **Come Coco** John Deere 310J `865124070921210`) now stream directly to **`ingestor.vantx.app:9000`** (`134.122.15.102`, IPv4 `A` record only).
- **Migrated Dataset (100% EC2 Parity, Compressed from 6.0 GB → ~725 MB):**
  - `hardware_devices`: **11** (`ACTIVE`)
  - `map_links`: **25,767** curated Panama road segments (**3,476 manually verified speed limits**)
  - `raw_telemetry_records`: **991,383** pure Teltonika AVL JSONB rows (TimescaleDB hypertable, 7-day compression, collision-proof `PK (imei, recorded_at, record_hash)`)
  - `legacy_v1_telemetry`: **3,309,404** pre-raw June–Oct 2026 rows (TimescaleDB hypertable, compressed)
- **Ingestion Architecture (Raw-First + Immediate ACK + Safe Auto-Registration):**
  1. **Thin TCP Ingestor (`apps/telemetry-ingestor`):** Bounded framing (`64 KB` max) + digits-only IMEI handshake (Luhn warn-only) + CRC-16/IBM (`VALIDATION_MODE=warn|enforce`) + `raw_packet_quarantine` raw hex capture + deferred `auto_register` (`PENDING_REVIEW` on first valid AVL packet) + `GET /commissioning/recent` readiness check → writes immutable raw telemetry + out-of-order-guarded `device_live_states` → **immediately ACKs Teltonika**.
  2. **Async Worker (BullMQ — Milestone 2):** Consumes `telemetry-raw-ingested` jobs out-of-band (Redis enabled under Docker Compose `worker` profile when Milestone 2 launches; BullMQ custom `jobId` uses underscores + epoch ms, never colons).

### 5.3 Execution Status — Telemetry-First DigitalOcean Cutover
- [x] **Archive v1:** Tagged `archive/v1-poc` (`a280f1c`) and cleaned retired v1 apps from `main`.
- [x] **Deploy Lean $6/mo DigitalOcean Stack (`134.122.15.102`, NYC3, 1 vCPU / 1 GB RAM + 2 GB swap):** Running `vantx_db` (TimescaleDB 17, 448 MB cap), `vantx_ingestor` (160 MB cap), Nginx + auto-renewing Let's Encrypt HTTPS (`https://ingestor.vantx.app`), and 0-MB-idle nightly host cron `pg_dump`.
- [x] **Migrate All Historical EC2 Data:** Streamed all 4.30M telemetry records + 11 devices + 25,767 Panama `map_links` with zero loss.
- [x] **DNS Cutover & Live Verification:** Flipped `ingestor.vantx.app` → `134.122.15.102` and verified live Panama traffic (`CS75`) passing CRC-16/IBM with `crcWarnings: 0`.
- [ ] **Post-Cutover Cleanup (24h window):** Flip `VALIDATION_MODE=enforce`, repoint/delete the 4 legacy web DNS records (`vantx.app`, `www`, `dashboard`, `fleet`), and terminate AWS EC2 (`18.211.98.188`).
- [ ] **Milestone 2:** Build VantX v2 Freight Brokerage MVP (`apps/api`, `apps/web`, BullMQ workers) cleanly on top of this foundation (resize to $12/mo 2 GB RAM when launching web + API; use Cloudflare R2 free tier for POD/docs before paid storage).
