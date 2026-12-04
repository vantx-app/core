import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  DeviceAssetCategory,
  segmentTrips,
  TripStatus,
} from "@vantx/database";
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { PrismaService } from "../prisma/prisma.service";

export const TELEMETRY_INGESTED_QUEUE = "telemetry-raw-ingested";

interface TelemetryBatchIngestedJob {
  imei: string;
  codecId: 8 | 142;
  count: number;
  minRecordedAt: string;
  maxRecordedAt: string;
  receivedAt: string;
}

interface RawPointRow {
  recorded_at: Date;
  latitude: number;
  longitude: number;
  gps_speed: number;
  satellites: number;
  ignition_raw: string | null;
}

function parseIgnition(val: string | null): boolean | null {
  if (val === "1" || val === "true") return true;
  if (val === "0" || val === "false") return false;
  return null;
}

/**
 * Out-of-band BullMQ worker that segments trips from raw_telemetry_records
 * without ever blocking Teltonika TCP ACK or running Valhalla.
 */
@Injectable()
export class TripWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TripWorkerService.name);
  private worker: Worker<TelemetryBatchIngestedJob> | null = null;
  private conn: IORedis | null = null;
  private readonly lastProcessedByImei = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) {
      this.logger.warn("REDIS_URL not set — BullMQ TripWorker disabled");
      return;
    }

    this.conn = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    this.conn.on("error", (err) => {
      this.logger.warn(`BullMQ Redis error: ${err.message}`);
    });

    this.worker = new Worker<TelemetryBatchIngestedJob>(
      TELEMETRY_INGESTED_QUEUE,
      async (job) => {
        await this.processBatch(job.data);
      },
      {
        connection: this.conn as any,
        concurrency: 2,
      },
    );

    this.worker.on("failed", (job, err) => {
      this.logger.warn(
        `Trip worker job ${job?.id} failed for IMEI ${job?.data?.imei}: ${err.message}`,
      );
    });

    this.logger.log(`BullMQ TripWorker listening on "${TELEMETRY_INGESTED_QUEUE}"`);
  }

  async processBatch(job: TelemetryBatchIngestedJob): Promise<void> {
    const imei = job.imei;
    if (!imei) return;

    // Throttle recomputation per IMEI to at most once every 20 seconds under bursts
    const nowMs = Date.now();
    const lastMs = this.lastProcessedByImei.get(imei) ?? 0;
    if (nowMs - lastMs < 20_000) return;
    this.lastProcessedByImei.set(imei, nowMs);

    const vehicle = await this.prisma.vehicle.findUnique({
      where: { deviceImei: imei },
      select: { id: true, category: true },
    });
    if (!vehicle) return;

    const minMs = Date.parse(job.minRecordedAt);
    const maxMs = Date.parse(job.maxRecordedAt);
    if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) return;

    // Skip future-skewed bursts (e.g., FMC650 2036 rollover)
    if (minMs > nowMs + 5 * 60 * 1000) return;

    // Re-evaluate a 6-hour rolling window around the incoming batch so delayed/out-of-order
    // Panama rural bursts merge cleanly into existing trips.
    const windowStart = new Date(minMs - 6 * 60 * 60 * 1000);
    const windowEnd = new Date(Math.min(maxMs + 60 * 1000, nowMs + 5 * 60 * 1000));

    const rows = await this.prisma.$queryRaw<RawPointRow[]>`
      SELECT
        recorded_at,
        latitude,
        longitude,
        gps_speed,
        satellites,
        io_data->>'239' AS ignition_raw
      FROM raw_telemetry_records
      WHERE imei = ${imei}
        AND recorded_at >= ${windowStart}
        AND recorded_at <= ${windowEnd}
      ORDER BY recorded_at ASC
      LIMIT 6000
    `;

    if (rows.length < 2) return;

    const detected = segmentTrips(
      rows.map((r) => ({
        recordedAt: r.recorded_at,
        latitude: r.latitude,
        longitude: r.longitude,
        gpsSpeed: r.gps_speed,
        satellites: r.satellites,
        ignition: parseIgnition(r.ignition_raw),
      })),
      {
        nowMs,
        allowStationarySessions:
          vehicle.category === DeviceAssetCategory.HEAVY_EQUIPMENT,
      },
    );

    for (const trip of detected) {
      await this.prisma.trip.upsert({
        where: {
          imei_startedAt: {
            imei,
            startedAt: trip.startedAt,
          },
        },
        update: {
          status: trip.isOngoing ? TripStatus.IN_PROGRESS : TripStatus.COMPLETED,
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
          vehicleId: vehicle.id,
          imei,
          status: trip.isOngoing ? TripStatus.IN_PROGRESS : TripStatus.COMPLETED,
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
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([
      this.worker?.close(),
      this.conn?.quit(),
    ]);
  }
}
