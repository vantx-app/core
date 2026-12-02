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
- **Deferred Business Branch:** The **sedan vehicle-owner ↔ vetted-driver rental marketplace** is a separate business branch and is **explicitly parked (out of scope for v1)** so the brokerage core stays focused.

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
- **Lean TypeScript v2 Monorepo:**
  - `apps/telemetry-ingestor` — Rewritten thin, bulletproof raw TCP ingestor.
  - `apps/api` — Single clean **NestJS modular monolith** (`identity`, `carriers`, `shippers`, `vetting`, `loads`, `dispatch`, `financials`, `hardware`, `telemetry`) + **BullMQ/Redis** async workers.
  - `apps/web` — Single responsive **Next.js** web app (Ops, Shippers, Mobile-first Drivers).
  - `packages/telemetry-parser` — Audited & unit-tested Teltonika Codec 8/8E parser (the **only** substantial code asset carried forward from v1).
  - `packages/database` — Clean Prisma + **PostgreSQL (+ TimescaleDB)** schema.
- **Retired from v1:** `apps/marketplace`, `apps/marketplace-api`, `apps/landing` (consolidated), Valhalla OSM container, AWS Textract, Stripe SaaS subscription guards, and the 50 KB synchronous `processDataBatch.ts` fuel/snapping monolith.

### 5.2 Existing Hardware & Raw Telemetry Preservation
- **Live Field Devices:** Multiple **sedan cars** + a **John Deere 310J** backhoe loader are currently transmitting live Teltonika data to EC2.
- **Data Policy:** Legacy CRM/app data does **not** need migration; **all historical and ongoing raw telemetry MUST be preserved** for future ML/analytics training.
- **Ingestion Architecture (Raw-First + Immediate ACK):**
  1. **Thin TCP Ingestor:** Validate packet framing + max-size bounds + CRC16 + IMEI allowlist → write **immutable raw telemetry** (GPS + full raw IO JSONB so sedan OBD-II and JD 310J signals are never lost) + enqueue job → **immediately ACK Teltonika**.
  2. **Async Worker (BullMQ):** Processes raw events out-of-band (handles out-of-order delayed bursts, updates live state, detects geofence arrivals/departures, raises security alerts, computes trips & v1 driving score).

### 5.3 Execution Order — Telemetry-First DigitalOcean Cutover
To stop unpredictable AWS EC2 billing immediately while guaranteeing zero telemetry data loss:
1. **Archive v1** (`archive/v1-poc`) and back up/export the existing EC2 Postgres telemetry (`pg_dump` via `vantx_backup`).
2. **Build & deploy the lean raw-first Telemetry Ingestor + Postgres/TimescaleDB** on a flat-rate **DigitalOcean** Droplet (+ DO Spaces for future POD/doc files).
3. **Repoint live Teltonika devices** (sedans + John Deere 310J) to a stable DNS hostname (e.g., `telemetry.vantx.app:9000`) pointing at DigitalOcean so future server moves never require hardware reconfiguration.
4. **Verify live ingestion + historical archive, then shut down EC2** to eliminate AWS billing creep.
5. **Build VantX v2 Brokerage MVP** (`apps/api`, `apps/web`, `packages/database`) cleanly on top of the DigitalOcean foundation.
