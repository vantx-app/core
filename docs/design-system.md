# VantX v2 — UI & Mobile-First Design System

> **Applies to:** `apps/fleet` (`fleet.vantx.app`) and `apps/dashboard` (`dashboard.vantx.app`)  
> **Primary usage context:** Fleet owners, truck operators, and logistics dispatchers working **primarily from mobile phones while on the move**, with high-density desktop views for office operations.

---

## 1. Core Aesthetic Guardrails (Never Violate)

1. **No generic AI tropes:**
   - **No** purple/blue gradients (buttons, headers, or page backgrounds).
   - **No** heavy drop shadows (`shadow-lg`, `shadow-xl`, `shadow-2xl`).
   - **No** decorative glassmorphism / `backdrop-blur` overlays.
   - **No** boxes inside boxes (do not wrap every header, metric, or table in padded rounded cards on a grey canvas).
2. **Restrained operational palette:**
   - **Canvas & Surface:** Pure white `#ffffff` (subtle hover `#f8fafc`).
   - **Hairline Borders:** `1px solid #e2e8f0` (`border-slate-200`) and `#f1f5f9` (`divide-slate-100`) for row dividers.
   - **Primary Text:** Deep ink `#0f172a` (`text-slate-900`).
   - **Muted Secondary Text:** `#64748b` (`text-slate-500`) / `#94a3b8` (`text-slate-400`).
   - **Single Primary Accent (from VantX logo):** Royal Blue `#1d4ed8` (hover `#1e40af`, subtle active tint `#eff6ff`) — used exclusively for primary actions, active navigation, moving vehicle markers, and active route lines.
   - **Disciplined Semantic Exceptions:** Amber (`#b45309`) only for idling status dot; Red (`#dc2626`) only for real security/tamper alerts (unplug) or destructive actions (revoke/suspend).
3. **Typography & Hierarchy:**
   - Establish hierarchy through **font weight, size, alignment, and 1px rules** — not nested containers.
   - Always apply `tabular-nums` (`font-mono` where appropriate) on speeds, voltages, distances, durations, coordinates, IMEIs, and timestamps so values scan cleanly vertically.
   - Inline status indicators use a crisp `6px–8px` dot + concise text label (never heavy rounded pills or `animate-ping` noise).
4. **Compact, above-the-fold density:**
   - Keep headers flush with a `1px` bottom border so key actions and live data appear immediately above the fold.
   - Mapbox maps default to bright daytime 2D cenital `mapbox://styles/mapbox/streets-v12` (`pitch: 0`) with an optional flat Satellite toggle.

---

## 2. Mobile-First Ergonomics (Critical)

Fleet owners and drivers operate predominantly on mobile phones:

1. **Design for 375px–430px viewports first, then enhance for `lg:` desktop:**
   - Never hide core functionality (like the Fleet List or Selected Vehicle HUD on `/map`) behind `hidden lg:flex` without an equivalent mobile bottom sheet or view switcher.
   - Use **flat bottom sheets** (`border-t border-slate-200 bg-white`) anchored above the bottom navigation for map inspection and modals (`ShareLinkModal`) so every action is within thumb reach.
2. **Touch targets & iOS Safari ergonomics:**
   - Primary buttons, map controls, and form inputs on mobile must be at least **`40px–44px`** tall (`h-10` / `h-11`).
   - Bottom navigation bars must respect `env(safe-area-inset-bottom)` so home-bar iPhones never clip controls.
   - Avoid horizontal-scrolling `<table>` layouts on mobile: render crisp `1px`-divided stacked mobile lists (`md:hidden`) and dense tables on desktop (`hidden md:block`).
3. **Zero placeholder filler:**
   - Use realistic Panama fleet data (real vehicle categories, Panama plates, realistic speeds/voltages/routes) in dev seeds and previews.
