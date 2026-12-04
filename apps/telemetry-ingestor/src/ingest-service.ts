import type { PrismaClient } from "@vantx/database";
import {
  extractDetectedVin,
  parseTeltonikaData,
  type IoElementValue,
  type ParsedAvlRecord,
} from "@vantx/telemetry-parser";
import type { IngestorConfig } from "./config";
import type { ImeiRegistry } from "./imei-registry";
import { IngestorMetrics, logJson } from "./metrics";
import type { LiveStateBroadcast, TelemetryEventPublisher } from "./queue";

// Universal Teltonika AVL IO IDs (identical across FMC003, FMC150, FMC650, FMC650_FMS)
const IO_EXTERNAL_VOLTAGE_MV = 66;
const IO_IGNITION = 239;
const IO_MOVEMENT = 240;
const IO_UNPLUGGED = 252;

// Known non-GPS/power OBD/CAN IOs indicating vehicle bus connectivity
const OBD_OR_CAN_IO_IDS = new Set<number>([
  14, 16, 23, 25, 30, 31, 32, 35, 36, 37, 48, 80, 81, 84, 85, 86, 87, 88, 89,
  102, 104, 115, 192, 256, 325, 389, 528,
]);

export interface IngestContext {
  imei: string;
  remoteIp: string | null;
  isProvisional: boolean;
}

export interface IngestOutcome {
  shouldAck: boolean;
  ackCount: number;
  promotedFromProvisional?: boolean;
}

export interface IngestDb {
  rawTelemetryRecord: {
    createMany: PrismaClient["rawTelemetryRecord"]["createMany"];
  };
  rawPacketQuarantine: {
    create: PrismaClient["rawPacketQuarantine"]["create"];
  };
  hardwareDevice: {
    updateMany: PrismaClient["hardwareDevice"]["updateMany"];
  };
  $executeRaw: PrismaClient["$executeRaw"];
}

function readBoolIo(io: Record<number, IoElementValue>, id: number): boolean | null {
  const val = io[id];
  if (val === undefined || val === null) return null;
  const num = Number(val);
  if (Number.isNaN(num)) return null;
  return num !== 0;
}

function readIntIo(io: Record<number, IoElementValue>, id: number): number | null {
  const val = io[id];
  if (val === undefined || val === null) return null;
  const num = Number(val);
  return Number.isFinite(num) ? Math.round(num) : null;
}

function hasObdOrCanSignals(io: Record<number, IoElementValue>): boolean {
  for (const key of Object.keys(io)) {
    if (OBD_OR_CAN_IO_IDS.has(Number(key))) return true;
  }
  return false;
}

function pickNewestRecord(records: ParsedAvlRecord[]): ParsedAvlRecord {
  let newest = records[0];
  for (let i = 1; i < records.length; i++) {
    if (records[i].timestamp.getTime() >= newest.timestamp.getTime()) {
      newest = records[i];
    }
  }
  return newest;
}

export class TelemetryIngestService {
  private quarantineWindowStartMs = Date.now();
  private quarantineWindowCount = 0;

  constructor(
    private readonly db: IngestDb,
    private readonly imeiRegistry: ImeiRegistry,
    private readonly publisher: TelemetryEventPublisher,
    private readonly config: IngestorConfig,
    private readonly metrics: IngestorMetrics,
  ) {}

  private async saveToQuarantine(
    imei: string | null,
    remoteIp: string | null,
    reason: string,
    detail: string,
    frame: Buffer,
  ): Promise<void> {
    const now = Date.now();
    if (now - this.quarantineWindowStartMs >= 60_000) {
      this.quarantineWindowStartMs = now;
      this.quarantineWindowCount = 0;
    }
    if (this.quarantineWindowCount >= this.config.quarantineMaxPerMin) {
      return;
    }
    this.quarantineWindowCount++;
    this.metrics.quarantinedPackets++;

    try {
      await this.db.rawPacketQuarantine.create({
        data: {
          imei,
          remoteIp,
          reason,
          detail,
          payloadHex: frame.toString("hex"),
        },
      });
    } catch (err: any) {
      logJson("error", "quarantine_write_failed", {
        imei,
        reason,
        error: err?.message || String(err),
      });
    }
  }

  async ingestFrame(
    frame: Buffer,
    ctx: IngestContext,
  ): Promise<IngestOutcome> {
    this.metrics.packetsReceived++;
    const receivedAt = new Date();

    const parsed = parseTeltonikaData(frame, {
      validationMode: this.config.validationMode,
    });

    if (parsed.kind === "error") {
      if (parsed.reason === "CRC_MISMATCH") {
        this.metrics.crcErrors++;
      }
      logJson("warn", "packet_parse_rejected", {
        imei: ctx.imei,
        remoteIp: ctx.remoteIp,
        reason: parsed.reason,
        detail: parsed.message,
      });
      await this.saveToQuarantine(
        ctx.imei,
        ctx.remoteIp,
        parsed.reason,
        parsed.message,
        frame,
      );
      return { shouldAck: false, ackCount: 0 };
    }

    // In warn mode, persist anomalies to quarantine for inspection while still keeping live data flowing
    if (parsed.warnings.length > 0) {
      for (const warning of parsed.warnings) {
        if (warning.code === "CRC_MISMATCH") {
          this.metrics.crcWarnings++;
        }
        logJson("warn", "packet_validation_warning", {
          imei: ctx.imei,
          code: warning.code,
          detail: warning.message,
          validationMode: this.config.validationMode,
        });
      }
      await this.saveToQuarantine(
        ctx.imei,
        ctx.remoteIp,
        parsed.warnings.map((w) => w.code).join(","),
        parsed.warnings.map((w) => w.message).join(" | "),
        frame,
      );
    }

    if (parsed.kind === "codec12") {
      this.metrics.codec12Packets++;
      logJson("info", "codec12_received", {
        imei: ctx.imei,
        commandType: parsed.commandType,
        commandSize: parsed.commandSize,
        payloadAscii: parsed.payloadAscii,
      });
      return { shouldAck: true, ackCount: parsed.totalInBatch };
    }

    // Empty keepalive AVL batch
    if (parsed.records.length === 0) {
      return { shouldAck: true, ackCount: 0 };
    }

    // Extract detected VIN from any record in the batch (FMC003/150/650)
    let detectedVin: string | null = null;
    for (const rec of parsed.records) {
      const vin = extractDetectedVin(rec.ioData);
      if (vin) {
        detectedVin = vin;
        break;
      }
    }

    // Deferred Auto-Registration: only create HardwareDevice AFTER first valid AVL packet!
    let promoted = false;
    if (ctx.isProvisional) {
      const created = await this.imeiRegistry.registerProvisionalDevice(
        ctx.imei,
        {
          remoteIp: ctx.remoteIp,
          detectedVin,
        },
      );
      promoted = true;
      if (created) {
        this.metrics.autoRegisteredDevices++;
        logJson("info", "device_auto_registered", {
          imei: ctx.imei,
          remoteIp: ctx.remoteIp,
          detectedVin,
          recordCount: parsed.records.length,
        });
      }
    }

    // 1. Persist immutable raw telemetry records (idempotent via recordHash composite PK)
    const rows = parsed.records.map((rec) => ({
      imei: ctx.imei,
      recordedAt: rec.timestamp,
      recordHash: rec.recordHash,
      receivedAt,
      codecId: parsed.codecId,
      priority: rec.priority,
      latitude: rec.latitude,
      longitude: rec.longitude,
      altitude: rec.altitude,
      angle: rec.angle,
      satellites: rec.satellites,
      gpsSpeed: rec.gpsSpeed,
      eventId: rec.eventId,
      ioData: rec.ioData as any,
      source: "TCP_LIVE",
    }));

    const inserted = await this.db.rawTelemetryRecord.createMany({
      data: rows,
      skipDuplicates: true,
    });
    this.metrics.recordsPersisted += inserted.count;

    // 2. Update HardwareDevice heartbeat + VIN if newly discovered
    await this.db.hardwareDevice.updateMany({
      where: { imei: ctx.imei },
      data: {
        lastSeenAt: receivedAt,
        ...(ctx.remoteIp ? { lastRemoteIp: ctx.remoteIp } : {}),
        ...(detectedVin ? { detectedVin } : {}),
      },
    });

    // 3. Upsert DeviceLiveState ONLY for non-future records and ONLY if newest >= existing last_recorded_at
    //    (Protects against both Panama Interamericana delayed bursts AND NTP-rollover future timestamps
    //    like 2036-02-07 freezing device_live_states!)
    const maxAllowedFutureMs =
      receivedAt.getTime() + this.config.maxFutureTimestampSkewMs;
    const maxAllowedFutureAt = new Date(maxAllowedFutureMs);
    const liveEligibleRecords: ParsedAvlRecord[] = [];
    let futureSkippedCount = 0;
    let maxFutureTsMs = 0;

    for (const rec of parsed.records) {
      const tsMs = rec.timestamp.getTime();
      if (tsMs > maxAllowedFutureMs) {
        futureSkippedCount++;
        if (tsMs > maxFutureTsMs) maxFutureTsMs = tsMs;
      } else {
        liveEligibleRecords.push(rec);
      }
    }

    if (futureSkippedCount > 0) {
      this.metrics.futureTimestampSkipped += futureSkippedCount;
      logJson("warn", "future_timestamp_skipped", {
        imei: ctx.imei,
        skippedCount: futureSkippedCount,
        maxFutureRecordedAt: new Date(maxFutureTsMs).toISOString(),
        receivedAt: receivedAt.toISOString(),
      });
    }

    let liveBroadcast: LiveStateBroadcast | null = null;
    if (liveEligibleRecords.length > 0) {
      const newest = pickNewestRecord(liveEligibleRecords);
      const ignition = readBoolIo(newest.ioData, IO_IGNITION);
      const movement = readBoolIo(newest.ioData, IO_MOVEMENT);
      const unplugged = readBoolIo(newest.ioData, IO_UNPLUGGED);
      const externalVoltageMv = readIntIo(newest.ioData, IO_EXTERNAL_VOLTAGE_MV);
      const hasObdOrCanIo = liveEligibleRecords.some((r) =>
        hasObdOrCanSignals(r.ioData),
      );

      await this.db.$executeRaw`
        INSERT INTO public.device_live_states (
          imei, last_recorded_at, last_received_at, latitude, longitude,
          altitude, angle, gps_speed, satellites, ignition, movement,
          unplugged, external_voltage_mv, has_obd_or_can_io, updated_at
        )
        VALUES (
          ${ctx.imei}, ${newest.timestamp}, ${receivedAt}, ${newest.latitude}, ${newest.longitude},
          ${newest.altitude}, ${newest.angle}, ${newest.gpsSpeed}, ${newest.satellites},
          ${ignition}, ${movement}, ${unplugged}, ${externalVoltageMv}, ${hasObdOrCanIo}, NOW()
        )
        ON CONFLICT (imei) DO UPDATE SET
          last_recorded_at = EXCLUDED.last_recorded_at,
          last_received_at = EXCLUDED.last_received_at,
          latitude = EXCLUDED.latitude,
          longitude = EXCLUDED.longitude,
          altitude = EXCLUDED.altitude,
          angle = EXCLUDED.angle,
          gps_speed = EXCLUDED.gps_speed,
          satellites = EXCLUDED.satellites,
          ignition = COALESCE(EXCLUDED.ignition, device_live_states.ignition),
          movement = COALESCE(EXCLUDED.movement, device_live_states.movement),
          unplugged = COALESCE(EXCLUDED.unplugged, device_live_states.unplugged),
          external_voltage_mv = COALESCE(EXCLUDED.external_voltage_mv, device_live_states.external_voltage_mv),
          has_obd_or_can_io = device_live_states.has_obd_or_can_io OR EXCLUDED.has_obd_or_can_io,
          updated_at = NOW()
        WHERE EXCLUDED.last_recorded_at >= device_live_states.last_recorded_at
           OR device_live_states.last_recorded_at > ${maxAllowedFutureAt}
      `;

      liveBroadcast = {
        imei: ctx.imei,
        recordedAt: newest.timestamp.toISOString(),
        latitude: newest.latitude,
        longitude: newest.longitude,
        altitude: newest.altitude,
        angle: newest.angle,
        gpsSpeed: newest.gpsSpeed,
        satellites: newest.satellites,
        ignition,
        movement,
        unplugged,
        externalVoltageMv,
      };
    }

    // 4. Non-blocking async job enqueue & live pub/sub broadcast (never delays or breaks Teltonika ACK)
    let minTs = parsed.records[0].timestamp.getTime();
    let maxTs = minTs;
    for (const r of parsed.records) {
      const t = r.timestamp.getTime();
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }

    void this.publisher.enqueueBatch({
      imei: ctx.imei,
      codecId: parsed.codecId,
      count: parsed.records.length,
      minRecordedAt: new Date(minTs).toISOString(),
      maxRecordedAt: new Date(maxTs).toISOString(),
      receivedAt: receivedAt.toISOString(),
    });
    if (liveBroadcast) {
      void this.publisher.publishLiveState(liveBroadcast);
    }

    return {
      shouldAck: true,
      ackCount: parsed.totalInBatch,
      promotedFromProvisional: promoted,
    };
  }
}
