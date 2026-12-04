/**
 * Memory-safe, idempotent full-history trip & heavy-equipment work-session backfill
 * across BOTH `legacy_v1_telemetry` (Jun-Oct 2026) and `raw_telemetry_records` (Oct 2026-present).
 *
 * Processes each vehicle in 7-day sliding windows (with 30-min overlap) aligned to
 * TimescaleDB's 7-day compression chunks so peak RAM stays tiny even across 4.36M+ rows.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." npm --workspace=@vantx/database run backfill:trips
 *   BACKFILL_MODE=recent BACKFILL_DAYS=30 npm --workspace=@vantx/database run backfill:trips
 */
import { DeviceAssetCategory, PrismaClient, TripStatus } from "@prisma/client";
import {
  DEFAULT_MIN_VALID_TIMESTAMP_MS,
  segmentTrips,
  type TelemetryPointForTrip,
} from "../src/geo";

const prisma = new PrismaClient();
const BACKFILL_MODE = (process.env.BACKFILL_MODE || "all").trim().toLowerCase();
const BACKFILL_DAYS = Math.max(
  1,
  parseInt(process.env.BACKFILL_DAYS || "30", 10),
);
const WINDOW_DAYS = 7;
const WINDOW_MS = WINDOW_DAYS * 24 * 60 * 60 * 1000;
const OVERLAP_MS = 30 * 60 * 1000;
const MIN_VALID_DATE = new Date(DEFAULT_MIN_VALID_TIMESTAMP_MS);

// Disjoint boundary between legacy_v1_telemetry and raw_telemetry_records (with generous margin)
const LEGACY_CUTOFF_MAX_MS = Date.parse("2026-10-31T00:00:00Z");
const RAW_CUTOFF_MIN_MS = Date.parse("2026-10-29T00:00:00Z");

interface RawTripPointRow {
  recorded_at: Date;
  latitude: number;
  longitude: number;
  gps_speed: number;
  satellites: number;
  ignition_raw: string | null;
}

interface LegacyTripPointRow {
  recorded_at: Date;
  latitude: number;
  longitude: number;
  speed: number;
  satellites: number;
  ignition: boolean;
}

interface BoundsRow {
  min_ts: Date | null;
  max_ts: Date | null;
}

function parseIgnition(val: string | null): boolean | null {
  if (val === "1" || val === "true") return true;
  if (val === "0" || val === "false") return false;
  return null;
}

async function getVehicleHistoryBounds(
  imei: string,
  nowDate: Date,
): Promise<{ minDate: Date; maxDate: Date } | null> {
  const maxAllowed = new Date(nowDate.getTime() + 5 * 60 * 1000);

  const [rawBounds] = await prisma.$queryRaw<BoundsRow[]>`
    SELECT MIN(recorded_at) AS min_ts, MAX(recorded_at) AS max_ts
    FROM raw_telemetry_records
    WHERE imei = ${imei}
      AND recorded_at >= ${MIN_VALID_DATE}
      AND recorded_at <= ${maxAllowed}
  `;

  const [legacyBounds] = await prisma.$queryRaw<BoundsRow[]>`
    SELECT MIN(recorded_at) AS min_ts, MAX(recorded_at) AS max_ts
    FROM legacy_v1_telemetry
    WHERE imei = ${imei}
      AND recorded_at >= ${MIN_VALID_DATE}
      AND recorded_at <= ${maxAllowed}
  `;

  const mins = [rawBounds?.min_ts, legacyBounds?.min_ts].filter(
    (d): d is Date => d instanceof Date,
  );
  const maxs = [rawBounds?.max_ts, legacyBounds?.max_ts].filter(
    (d): d is Date => d instanceof Date,
  );

  if (mins.length === 0 || maxs.length === 0) return null;

  const minDate = new Date(Math.min(...mins.map((d) => d.getTime())));
  const maxDate = new Date(Math.max(...maxs.map((d) => d.getTime())));
  return { minDate, maxDate };
}

async function fetchWindowPoints(
  imei: string,
  from: Date,
  to: Date,
): Promise<TelemetryPointForTrip[]> {
  const byTs = new Map<number, TelemetryPointForTrip>();

  if (from.getTime() <= LEGACY_CUTOFF_MAX_MS) {
    const legacyRows = await prisma.$queryRaw<LegacyTripPointRow[]>`
      SELECT
        recorded_at,
        latitude,
        longitude,
        COALESCE(NULLIF(gps_speed, 0), speed, 0)::int AS speed,
        COALESCE(satellites, 8)::int AS satellites,
        ignition
      FROM legacy_v1_telemetry
      WHERE imei = ${imei}
        AND recorded_at >= ${from}
        AND recorded_at <= ${to}
      ORDER BY recorded_at ASC
    `;

    for (const r of legacyRows) {
      byTs.set(r.recorded_at.getTime(), {
        recordedAt: r.recorded_at,
        latitude: r.latitude,
        longitude: r.longitude,
        gpsSpeed: r.speed,
        satellites: r.satellites,
        ignition: r.ignition,
      });
    }
  }

  if (to.getTime() >= RAW_CUTOFF_MIN_MS) {
    const rawRows = await prisma.$queryRaw<RawTripPointRow[]>`
      SELECT
        recorded_at,
        latitude,
        longitude,
        gps_speed::int AS gps_speed,
        satellites::int AS satellites,
        io_data->>'239' AS ignition_raw
      FROM raw_telemetry_records
      WHERE imei = ${imei}
        AND recorded_at >= ${from}
        AND recorded_at <= ${to}
      ORDER BY recorded_at ASC
    `;

    for (const r of rawRows) {
      byTs.set(r.recorded_at.getTime(), {
        recordedAt: r.recorded_at,
        latitude: r.latitude,
        longitude: r.longitude,
        gpsSpeed: r.gps_speed,
        satellites: r.satellites,
        ignition: parseIgnition(r.ignition_raw),
      });
    }
  }

  return Array.from(byTs.values()).sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
  );
}

async function main() {
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  console.log(
    `[backfill-trips] Starting mode="${BACKFILL_MODE}" (window=${WINDOW_DAYS}d, overlap=30m)...`,
  );

  const vehicles = await prisma.vehicle.findMany({
    where: { deviceImei: { not: null } },
    orderBy: { alias: "asc" },
    select: {
      id: true,
      alias: true,
      category: true,
      deviceImei: true,
    },
  });

  let grandTotalUpserted = 0;

  for (const v of vehicles) {
    if (!v.deviceImei) continue;

    const bounds = await getVehicleHistoryBounds(v.deviceImei, nowDate);
    if (!bounds) {
      console.log(`[backfill-trips] ${v.alias} (${v.deviceImei}): no valid history`);
      continue;
    }

    const startMs =
      BACKFILL_MODE === "recent"
        ? Math.max(
            bounds.minDate.getTime(),
            nowMs - BACKFILL_DAYS * 24 * 60 * 60 * 1000,
          )
        : bounds.minDate.getTime();
    const endMs = bounds.maxDate.getTime();

    const allowStationary = v.category === DeviceAssetCategory.HEAVY_EQUIPMENT;
    let vehicleTrips = 0;
    let vehicleKm = 0;
    let totalPts = 0;

    for (let cursor = startMs; cursor <= endMs; cursor += WINDOW_MS) {
      const winStart = new Date(Math.max(startMs, cursor - OVERLAP_MS));
      const winEnd = new Date(Math.min(endMs, cursor + WINDOW_MS + OVERLAP_MS));

      const pts = await fetchWindowPoints(v.deviceImei, winStart, winEnd);
      totalPts += pts.length;
      if (pts.length < 2) continue;

      const detected = segmentTrips(pts, {
        nowMs,
        allowStationarySessions: allowStationary,
      });

      for (const trip of detected) {
        // Avoid duplicating boundary trips across overlap windows by skipping trips
        // whose start falls strictly before the non-overlapped cursor (except first window)
        if (cursor > startMs && trip.startedAt.getTime() < cursor - 60_000) {
          continue;
        }

        await prisma.trip.upsert({
          where: {
            imei_startedAt: {
              imei: v.deviceImei,
              startedAt: trip.startedAt,
            },
          },
          update: {
            status: trip.isOngoing
              ? TripStatus.IN_PROGRESS
              : TripStatus.COMPLETED,
            endedAt: trip.endedAt,
            endLat: trip.endLat,
            endLng: trip.endLng,
            distanceKm: trip.distanceKm,
            durationSeconds: trip.durationSeconds,
            maxSpeedKmh: trip.maxSpeedKmh,
            avgSpeedKmh: trip.avgSpeedKmh,
            idleSeconds: trip.idleSeconds,
            pointCount: trip.pointCount,
            encodedPolyline: trip.encodedPolyline,
          },
          create: {
            vehicleId: v.id,
            imei: v.deviceImei,
            status: trip.isOngoing
              ? TripStatus.IN_PROGRESS
              : TripStatus.COMPLETED,
            startedAt: trip.startedAt,
            endedAt: trip.endedAt,
            startLat: trip.startLat,
            startLng: trip.startLng,
            endLat: trip.endLat,
            endLng: trip.endLng,
            distanceKm: trip.distanceKm,
            durationSeconds: trip.durationSeconds,
            maxSpeedKmh: trip.maxSpeedKmh,
            avgSpeedKmh: trip.avgSpeedKmh,
            idleSeconds: trip.idleSeconds,
            pointCount: trip.pointCount,
            encodedPolyline: trip.encodedPolyline,
          },
        });
        vehicleTrips++;
        vehicleKm += trip.distanceKm;
        grandTotalUpserted++;
      }
    }

    console.log(
      `[backfill-trips] ${v.alias.padEnd(10)} (${v.category}) | ${new Date(startMs).toISOString().slice(0, 10)} -> ${bounds.maxDate.toISOString().slice(0, 10)} | ${vehicleTrips} trips | ${vehicleKm.toFixed(1)} km | ${totalPts.toLocaleString()} pts`,
    );
  }

  console.log(
    `[backfill-trips] Complete! Total trips/work-sessions upserted: ${grandTotalUpserted}`,
  );
}

main()
  .catch((err) => {
    console.error("[backfill-trips] Error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
