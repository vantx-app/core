import { describe, expect, it, vi } from "vitest";
import { computeCrc16Ibm } from "@vantx/telemetry-parser";
import { loadConfig } from "../config";
import { ImeiRegistry } from "../imei-registry";
import { TelemetryIngestService, type IngestDb } from "../ingest-service";
import { IngestorMetrics } from "../metrics";
import type { TelemetryEventPublisher } from "../queue";

function buildCodec8ERecord(opts: {
  timestampMs?: number;
  vin?: string;
}): Buffer {
  const rec = Buffer.alloc(256);
  let offset = 0;
  rec.writeBigUInt64BE(BigInt(opts.timestampMs ?? 1733000000000), offset);
  offset += 8;
  rec.writeUInt8(0, offset++);
  rec.writeInt32BE(Math.round(-79.5361 * 10_000_000), offset);
  offset += 4;
  rec.writeInt32BE(Math.round(8.9824 * 10_000_000), offset);
  offset += 4;
  rec.writeInt16BE(10, offset);
  offset += 2;
  rec.writeInt16BE(90, offset);
  offset += 2;
  rec.writeUInt8(10, offset++);
  rec.writeUInt16BE(55, offset);
  offset += 2;

  rec.writeUInt16BE(0, offset); // eventId
  offset += 2;
  rec.writeUInt16BE(opts.vin ? 3 : 2, offset); // totalIo
  offset += 2;

  // N1: ignition(239) = 1
  rec.writeUInt16BE(1, offset);
  offset += 2;
  rec.writeUInt16BE(239, offset);
  offset += 2;
  rec.writeUInt8(1, offset++);

  // N2: externalVoltage(66) = 14100 mV
  rec.writeUInt16BE(1, offset);
  offset += 2;
  rec.writeUInt16BE(66, offset);
  offset += 2;
  rec.writeUInt16BE(14100, offset);
  offset += 2;

  // N4 = 0, N8 = 0
  rec.writeUInt16BE(0, offset);
  offset += 2;
  rec.writeUInt16BE(0, offset);
  offset += 2;

  // NX
  if (opts.vin) {
    rec.writeUInt16BE(1, offset);
    offset += 2;
    rec.writeUInt16BE(256, offset);
    offset += 2;
    rec.writeUInt16BE(opts.vin.length, offset);
    offset += 2;
    rec.write(opts.vin, offset, opts.vin.length, "ascii");
    offset += opts.vin.length;
  } else {
    rec.writeUInt16BE(0, offset);
    offset += 2;
  }

  return rec.subarray(0, offset);
}

function buildCodec8EFrame(opts: {
  timestampMs?: number;
  timestampsMs?: number[];
  vin?: string;
  corruptCrc?: boolean;
}): Buffer {
  const timestamps = opts.timestampsMs ?? [opts.timestampMs ?? 1733000000000];
  const recordBufs = timestamps.map((ts, idx) =>
    buildCodec8ERecord({ timestampMs: ts, vin: idx === 0 ? opts.vin : undefined }),
  );
  const count = recordBufs.length;
  const dataField = Buffer.concat([
    Buffer.from([142, count]),
    ...recordBufs,
    Buffer.from([count]),
  ]);
  const frame = Buffer.alloc(8 + dataField.length + 4);
  frame.writeUInt32BE(0, 0);
  frame.writeUInt32BE(dataField.length, 4);
  dataField.copy(frame, 8);
  const crc = computeCrc16Ibm(dataField);
  frame.writeUInt32BE(opts.corruptCrc ? crc ^ 0x00ff : crc, 8 + dataField.length);
  return frame;
}

function createMocks(overrides: {
  validationMode?: "warn" | "enforce";
  imeiAllowlistMode?: "auto_register" | "strict";
  existingStatus?: "ACTIVE" | "SUSPENDED" | null;
} = {}) {
  const config = loadConfig({
    VALIDATION_MODE: overrides.validationMode ?? "warn",
    IMEI_ALLOWLIST_MODE: overrides.imeiAllowlistMode ?? "auto_register",
  });
  const metrics = new IngestorMetrics();

  const db: IngestDb & {
    hardwareDevice: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  } = {
    rawTelemetryRecord: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    } as any,
    rawPacketQuarantine: {
      create: vi.fn().mockResolvedValue({ id: "q-1" }),
    } as any,
    hardwareDevice: {
      findUnique: vi.fn().mockResolvedValue(
        overrides.existingStatus ? { id: "d-1", status: overrides.existingStatus } : null,
      ),
      upsert: vi.fn().mockResolvedValue({ id: "d-new" }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    } as any,
    $executeRaw: vi.fn().mockResolvedValue(1) as any,
  };

  const registry = new ImeiRegistry(db as any, config.imeiAllowlistMode, 30000);

  const publisher: TelemetryEventPublisher = {
    enqueueBatch: vi.fn().mockResolvedValue(undefined),
    publishLiveState: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };

  const service = new TelemetryIngestService(
    db,
    registry,
    publisher,
    config,
    metrics,
  );

  return { config, metrics, db, registry, publisher, service };
}

describe("ImeiRegistry & TelemetryIngestService", () => {
  it("defers auto-registration until first valid AVL packet and captures detected VIN", async () => {
    const { db, registry, service, metrics, publisher } = createMocks({
      imeiAllowlistMode: "auto_register",
      existingStatus: null,
    });

    // Handshake returns PROVISIONAL without creating DB record yet
    const decision = await registry.checkHandshake("352099001761481");
    expect(decision).toBe("PROVISIONAL");
    expect(db.hardwareDevice.upsert).not.toHaveBeenCalled();

    // First valid packet triggers auto-registration + persistence + ACK
    const frame = buildCodec8EFrame({ vin: "3N1CN8BB8PL123456" });
    const outcome = await service.ingestFrame(frame, {
      imei: "352099001761481",
      remoteIp: "190.141.10.2",
      isProvisional: true,
    });

    expect(outcome).toEqual({
      shouldAck: true,
      ackCount: 1,
      promotedFromProvisional: true,
    });
    expect(db.hardwareDevice.upsert).toHaveBeenCalledTimes(1);
    expect(metrics.autoRegisteredDevices).toBe(1);
    expect(metrics.recordsPersisted).toBe(1);
    expect(db.rawTelemetryRecord.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(db.$executeRaw).toHaveBeenCalledTimes(1); // Live state upsert with out-of-order guard
    expect(publisher.enqueueBatch).toHaveBeenCalledTimes(1);
    expect(publisher.publishLiveState).toHaveBeenCalledTimes(1);
  });

  it("rejects suspended devices immediately and unknown devices in strict mode", async () => {
    const suspended = createMocks({ existingStatus: "SUSPENDED" });
    expect(await suspended.registry.checkHandshake("865124071453916")).toBe("REJECT");

    const strict = createMocks({
      imeiAllowlistMode: "strict",
      existingStatus: null,
    });
    expect(await strict.registry.checkHandshake("352099001761481")).toBe("REJECT");
  });

  it("quarantines bad-CRC packets in warn mode while still persisting & ACKing", async () => {
    const { db, service, metrics } = createMocks({
      validationMode: "warn",
      existingStatus: "ACTIVE",
    });

    const badFrame = buildCodec8EFrame({ corruptCrc: true });
    const outcome = await service.ingestFrame(badFrame, {
      imei: "865124071453916",
      remoteIp: "190.141.10.2",
      isProvisional: false,
    });

    expect(outcome.shouldAck).toBe(true);
    expect(outcome.ackCount).toBe(1);
    expect(metrics.crcWarnings).toBe(1);
    expect(metrics.quarantinedPackets).toBe(1);
    expect(db.rawPacketQuarantine.create).toHaveBeenCalledTimes(1);
    expect(db.rawTelemetryRecord.createMany).toHaveBeenCalledTimes(1);
  });

  it("quarantines and refuses ACK on bad-CRC packets in enforce mode", async () => {
    const { db, service, metrics } = createMocks({
      validationMode: "enforce",
      existingStatus: "ACTIVE",
    });

    const badFrame = buildCodec8EFrame({ corruptCrc: true });
    const outcome = await service.ingestFrame(badFrame, {
      imei: "865124071453916",
      remoteIp: "190.141.10.2",
      isProvisional: false,
    });

    expect(outcome).toEqual({ shouldAck: false, ackCount: 0 });
    expect(metrics.crcErrors).toBe(1);
    expect(metrics.quarantinedPackets).toBe(1);
    expect(db.rawPacketQuarantine.create).toHaveBeenCalledTimes(1);
    expect(db.rawTelemetryRecord.createMany).not.toHaveBeenCalled();
  });

  it("persists raw future-dated NTP-rollover records but skips poisoning device_live_states", async () => {
    const { db, service, metrics, publisher } = createMocks({
      existingStatus: "ACTIVE",
    });

    const ntpRollover2036Ms = Date.parse("2036-02-07T06:28:16.000Z");
    const frame = buildCodec8EFrame({ timestampMs: ntpRollover2036Ms });
    const outcome = await service.ingestFrame(frame, {
      imei: "865124070921210",
      remoteIp: "146.88.208.34",
      isProvisional: false,
    });

    expect(outcome).toEqual({
      shouldAck: true,
      ackCount: 1,
      promotedFromProvisional: false,
    });
    expect(db.rawTelemetryRecord.createMany).toHaveBeenCalledTimes(1);
    expect(db.hardwareDevice.updateMany).toHaveBeenCalledTimes(1);
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(publisher.publishLiveState).not.toHaveBeenCalled();
    expect(metrics.futureTimestampSkipped).toBe(1);
  });

  it("uses valid non-future record for device_live_states in a mixed batch with 2036 rollover", async () => {
    const { db, service, metrics, publisher } = createMocks({
      existingStatus: "ACTIVE",
    });

    const validTsMs = Date.now() - 10_000;
    const ntpRollover2036Ms = Date.parse("2036-02-07T07:28:16.000Z");
    const frame = buildCodec8EFrame({
      timestampsMs: [validTsMs, ntpRollover2036Ms],
    });
    const outcome = await service.ingestFrame(frame, {
      imei: "865124070921210",
      remoteIp: "146.88.208.34",
      isProvisional: false,
    });

    expect(outcome).toEqual({
      shouldAck: true,
      ackCount: 2,
      promotedFromProvisional: false,
    });
    expect(db.rawTelemetryRecord.createMany).toHaveBeenCalledTimes(1);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    expect(publisher.publishLiveState).toHaveBeenCalledWith(
      expect.objectContaining({
        imei: "865124070921210",
        recordedAt: new Date(validTsMs).toISOString(),
      }),
    );
    expect(metrics.futureTimestampSkipped).toBe(1);
  });
});
