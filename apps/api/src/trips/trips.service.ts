import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DEFAULT_MIN_VALID_TIMESTAMP_MS, UserRole } from "@vantx/database";
import type { AuthUser } from "../auth/auth.types";
import { PrismaService } from "../prisma/prisma.service";

export interface PlaybackPointRow {
  recordedAt: Date;
  latitude: number;
  longitude: number;
  gpsSpeed: number;
  angle: number;
  satellites: number;
}

interface HeatmapCellRow {
  lat: number;
  lng: number;
  points: bigint | number;
  first_seen: Date;
  last_seen: Date;
}

const MIN_VALID_DATE = new Date(DEFAULT_MIN_VALID_TIMESTAMP_MS);
const LEGACY_CUTOFF_MAX_MS = Date.parse("2026-10-31T00:00:00Z");
const RAW_CUTOFF_MIN_MS = Date.parse("2026-10-29T00:00:00Z");

@Injectable()
export class TripsService {
  constructor(private readonly prisma: PrismaService) {}

  private async getAccessibleVehicle(user: AuthUser, vehicleId: string) {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
    });
    if (!vehicle) throw new NotFoundException("Vehículo no encontrado");
    if (user.role !== UserRole.SUPER_ADMIN && vehicle.orgId !== user.orgId) {
      throw new ForbiddenException("No tienes acceso a este vehículo");
    }
    return vehicle;
  }

  async listTrips(
    user: AuthUser,
    vehicleId: string,
    query: { from?: string; to?: string; limit?: number; offset?: number },
  ) {
    await this.getAccessibleVehicle(user, vehicleId);

    const where: any = { vehicleId };
    if (query.from || query.to) {
      where.startedAt = {};
      if (query.from) {
        const fromDate = new Date(query.from);
        if (!isNaN(fromDate.getTime())) where.startedAt.gte = fromDate;
      }
      if (query.to) {
        const toDate = new Date(query.to);
        if (!isNaN(toDate.getTime())) where.startedAt.lte = toDate;
      }
    }

    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);

    const [trips, agg] = await Promise.all([
      this.prisma.trip.findMany({
        where,
        orderBy: { startedAt: "desc" },
        skip: offset,
        take: limit,
      }),
      this.prisma.trip.aggregate({
        where,
        _count: { _all: true },
        _sum: {
          distanceKm: true,
          durationSeconds: true,
          idleSeconds: true,
        },
      }),
    ]);

    const totalTrips = agg._count._all;

    return {
      count: trips.length,
      totalTrips,
      hasMore: offset + trips.length < totalTrips,
      summary: {
        totalTrips,
        totalDistanceKm: Number((agg._sum.distanceKm ?? 0).toFixed(1)),
        totalDurationSeconds: agg._sum.durationSeconds ?? 0,
        totalIdleSeconds: agg._sum.idleSeconds ?? 0,
      },
      trips,
    };
  }

  async getTripDetail(user: AuthUser, vehicleId: string, tripId: string) {
    await this.getAccessibleVehicle(user, vehicleId);

    const trip = await this.prisma.trip.findFirst({
      where: { id: tripId, vehicleId },
    });
    if (!trip) throw new NotFoundException("Viaje no encontrado");

    const endBound = trip.endedAt ?? new Date();

    // 1. Query modern raw_telemetry_records first (plain typed SQL columns only)
    let points = await this.prisma.$queryRaw<PlaybackPointRow[]>`
      SELECT
        recorded_at AS "recordedAt",
        latitude,
        longitude,
        gps_speed::int AS "gpsSpeed",
        angle::int AS angle,
        satellites::int AS satellites
      FROM raw_telemetry_records
      WHERE imei = ${trip.imei}
        AND recorded_at >= ${trip.startedAt}
        AND recorded_at <= ${endBound}
        AND satellites >= 3
        AND (latitude <> 0 OR longitude <> 0)
      ORDER BY recorded_at ASC
      LIMIT 3000
    `;

    // 2. Seamlessly fall back to legacy_v1_telemetry for June-Oct 2026 historical trips
    if (points.length < 2) {
      points = await this.prisma.$queryRaw<PlaybackPointRow[]>`
        SELECT
          recorded_at AS "recordedAt",
          latitude,
          longitude,
          COALESCE(NULLIF(gps_speed, 0), speed, 0)::int AS "gpsSpeed",
          angle::int AS angle,
          COALESCE(satellites, 8)::int AS satellites
        FROM legacy_v1_telemetry
        WHERE imei = ${trip.imei}
          AND recorded_at >= ${trip.startedAt}
          AND recorded_at <= ${endBound}
          AND (latitude <> 0 OR longitude <> 0)
        ORDER BY recorded_at ASC
        LIMIT 3000
      `;
    }

    return {
      trip,
      points,
    };
  }

  /**
   * Server-side ~15m spatial grid aggregation for Activity Heatmaps (ideal for
   * HEAVY_EQUIPMENT like Come Coco working stationary on construction sites,
   * and also useful for road vehicles). Defaults to ignition-ON points only to
   * prevent overnight parked heartbeats from washing out real work zones.
   */
  async getActivityHeatmap(
    user: AuthUser,
    vehicleId: string,
    query: { from?: string; to?: string; activeOnly?: boolean },
  ) {
    const vehicle = await this.getAccessibleVehicle(user, vehicleId);
    if (!vehicle.deviceImei) {
      return {
        vehicleId: vehicle.id,
        activeOnly: query.activeOnly ?? true,
        cellCount: 0,
        totalPoints: 0,
        geojson: { type: "FeatureCollection", features: [] },
      };
    }

    const nowDate = new Date();
    const maxAllowed = new Date(nowDate.getTime() + 5 * 60 * 1000);
    const activeOnly = query.activeOnly ?? true;

    let fromDate = new Date(nowDate.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (query.from) {
      const parsed = new Date(query.from);
      if (!isNaN(parsed.getTime())) fromDate = parsed;
    }
    if (fromDate.getTime() < MIN_VALID_DATE.getTime()) {
      fromDate = MIN_VALID_DATE;
    }

    let toDate = maxAllowed;
    if (query.to) {
      const parsed = new Date(query.to);
      if (!isNaN(parsed.getTime())) {
        toDate = new Date(Math.min(parsed.getTime(), maxAllowed.getTime()));
      }
    }

    const imei = vehicle.deviceImei;
    const cellMap = new Map<
      string,
      { lat: number; lng: number; points: number; firstSeen: Date; lastSeen: Date }
    >();

    const mergeRows = (rows: HeatmapCellRow[]) => {
      for (const r of rows) {
        const lat = Number(r.lat);
        const lng = Number(r.lng);
        const pts = Number(r.points);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || pts <= 0) continue;
        const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
        const prev = cellMap.get(key);
        if (!prev) {
          cellMap.set(key, {
            lat,
            lng,
            points: pts,
            firstSeen: r.first_seen,
            lastSeen: r.last_seen,
          });
        } else {
          prev.points += pts;
          if (r.first_seen < prev.firstSeen) prev.firstSeen = r.first_seen;
          if (r.last_seen > prev.lastSeen) prev.lastSeen = r.last_seen;
        }
      }
    };

    if (fromDate.getTime() <= LEGACY_CUTOFF_MAX_MS) {
      const legacyCells = activeOnly
        ? await this.prisma.$queryRaw<HeatmapCellRow[]>`
            SELECT
              ROUND(latitude::numeric, 4)::float8 AS lat,
              ROUND(longitude::numeric, 4)::float8 AS lng,
              COUNT(*)::bigint AS points,
              MIN(recorded_at) AS first_seen,
              MAX(recorded_at) AS last_seen
            FROM legacy_v1_telemetry
            WHERE imei = ${imei}
              AND recorded_at >= ${fromDate}
              AND recorded_at <= ${toDate}
              AND ignition = true
              AND (latitude <> 0 OR longitude <> 0)
            GROUP BY 1, 2
            ORDER BY points DESC
            LIMIT 1200
          `
        : await this.prisma.$queryRaw<HeatmapCellRow[]>`
            SELECT
              ROUND(latitude::numeric, 4)::float8 AS lat,
              ROUND(longitude::numeric, 4)::float8 AS lng,
              COUNT(*)::bigint AS points,
              MIN(recorded_at) AS first_seen,
              MAX(recorded_at) AS last_seen
            FROM legacy_v1_telemetry
            WHERE imei = ${imei}
              AND recorded_at >= ${fromDate}
              AND recorded_at <= ${toDate}
              AND (latitude <> 0 OR longitude <> 0)
            GROUP BY 1, 2
            ORDER BY points DESC
            LIMIT 1200
          `;
      mergeRows(legacyCells);
    }

    if (toDate.getTime() >= RAW_CUTOFF_MIN_MS) {
      const rawCells = activeOnly
        ? await this.prisma.$queryRaw<HeatmapCellRow[]>`
            SELECT
              ROUND(latitude::numeric, 4)::float8 AS lat,
              ROUND(longitude::numeric, 4)::float8 AS lng,
              COUNT(*)::bigint AS points,
              MIN(recorded_at) AS first_seen,
              MAX(recorded_at) AS last_seen
            FROM raw_telemetry_records
            WHERE imei = ${imei}
              AND recorded_at >= ${fromDate}
              AND recorded_at <= ${toDate}
              AND satellites >= 3
              AND (latitude <> 0 OR longitude <> 0)
              AND (io_data->>'239' = '1' OR gps_speed > 3)
            GROUP BY 1, 2
            ORDER BY points DESC
            LIMIT 1200
          `
        : await this.prisma.$queryRaw<HeatmapCellRow[]>`
            SELECT
              ROUND(latitude::numeric, 4)::float8 AS lat,
              ROUND(longitude::numeric, 4)::float8 AS lng,
              COUNT(*)::bigint AS points,
              MIN(recorded_at) AS first_seen,
              MAX(recorded_at) AS last_seen
            FROM raw_telemetry_records
            WHERE imei = ${imei}
              AND recorded_at >= ${fromDate}
              AND recorded_at <= ${toDate}
              AND satellites >= 3
              AND (latitude <> 0 OR longitude <> 0)
            GROUP BY 1, 2
            ORDER BY points DESC
            LIMIT 1200
          `;
      mergeRows(rawCells);
    }

    const cells = Array.from(cellMap.values())
      .sort((a, b) => b.points - a.points)
      .slice(0, 1500);

    const maxLog = cells.reduce(
      (acc, c) => Math.max(acc, Math.log1p(c.points)),
      1,
    );
    const totalPoints = cells.reduce((sum, c) => sum + c.points, 0);

    const features = cells.map((c) => ({
      type: "Feature" as const,
      geometry: {
        type: "Point" as const,
        coordinates: [c.lng, c.lat] as [number, number],
      },
      properties: {
        points: c.points,
        // Log-normalized weight [0.15 .. 1.0] so a high-dwell primary zone never washes out secondary work sites
        weight: Number(
          Math.max(0.15, Math.min(1, Math.log1p(c.points) / maxLog)).toFixed(3),
        ),
        firstSeen: c.firstSeen.toISOString(),
        lastSeen: c.lastSeen.toISOString(),
      },
    }));

    return {
      vehicleId: vehicle.id,
      activeOnly,
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      cellCount: features.length,
      totalPoints,
      geojson: {
        type: "FeatureCollection" as const,
        features,
      },
    };
  }
}
