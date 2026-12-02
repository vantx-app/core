import { describe, expect, it } from "vitest";
import {
  computeCrc16Ibm,
  extractDetectedVin,
  parseEcoAxesValue,
  parseTeltonikaData,
  validateImeiFormat,
  verifyTeltonikaCrc,
} from "../index";

function wrapTeltonikaFrame(dataField: Buffer, corruptCrc = false): Buffer {
  const frame = Buffer.alloc(8 + dataField.length + 4);
  frame.writeUInt32BE(0, 0);
  frame.writeUInt32BE(dataField.length, 4);
  dataField.copy(frame, 8);
  const crc = computeCrc16Ibm(dataField);
  frame.writeUInt32BE(corruptCrc ? crc ^ 0x00ff : crc, 8 + dataField.length);
  return frame;
}

function buildCodec8Record(opts: {
  timestampMs: bigint;
  lat: number;
  lng: number;
  speed?: number;
  eventId?: number;
  n1?: Array<[number, number]>;
  n2?: Array<[number, number]>;
  n4?: Array<[number, number]>;
  n8?: Array<[number, bigint]>;
}): Buffer {
  const buf = Buffer.alloc(512);
  let offset = 0;
  buf.writeBigUInt64BE(opts.timestampMs, offset);
  offset += 8;
  buf.writeUInt8(1, offset++); // priority
  buf.writeInt32BE(Math.round(opts.lng * 10_000_000), offset);
  offset += 4;
  buf.writeInt32BE(Math.round(opts.lat * 10_000_000), offset);
  offset += 4;
  buf.writeInt16BE(25, offset);
  offset += 2;
  buf.writeInt16BE(180, offset);
  offset += 2;
  buf.writeUInt8(11, offset++);
  buf.writeUInt16BE(opts.speed ?? 62, offset);
  offset += 2;

  const n1 = opts.n1 ?? [];
  const n2 = opts.n2 ?? [];
  const n4 = opts.n4 ?? [];
  const n8 = opts.n8 ?? [];
  const totalIo = n1.length + n2.length + n4.length + n8.length;

  buf.writeUInt8(opts.eventId ?? 0, offset++);
  buf.writeUInt8(totalIo, offset++);

  buf.writeUInt8(n1.length, offset++);
  for (const [id, val] of n1) {
    buf.writeUInt8(id, offset++);
    buf.writeUInt8(val, offset++);
  }

  buf.writeUInt8(n2.length, offset++);
  for (const [id, val] of n2) {
    buf.writeUInt8(id, offset++);
    buf.writeUInt16BE(val, offset);
    offset += 2;
  }

  buf.writeUInt8(n4.length, offset++);
  for (const [id, val] of n4) {
    buf.writeUInt8(id, offset++);
    buf.writeUInt32BE(val, offset);
    offset += 4;
  }

  buf.writeUInt8(n8.length, offset++);
  for (const [id, val] of n8) {
    buf.writeUInt8(id, offset++);
    buf.writeBigUInt64BE(val, offset);
    offset += 8;
  }

  return buf.subarray(0, offset);
}

function buildCodec8ERecord(opts: {
  timestampMs: bigint;
  lat: number;
  lng: number;
  speed?: number;
  eventId?: number;
  n1?: Array<[number, number]>;
  n2?: Array<[number, number]>;
  n4?: Array<[number, number]>;
  n8?: Array<[number, bigint]>;
  nx?: Array<[number, Buffer]>;
}): Buffer {
  const buf = Buffer.alloc(1024);
  let offset = 0;
  buf.writeBigUInt64BE(opts.timestampMs, offset);
  offset += 8;
  buf.writeUInt8(0, offset++);
  buf.writeInt32BE(Math.round(opts.lng * 10_000_000), offset);
  offset += 4;
  buf.writeInt32BE(Math.round(opts.lat * 10_000_000), offset);
  offset += 4;
  buf.writeInt16BE(15, offset);
  offset += 2;
  buf.writeInt16BE(90, offset);
  offset += 2;
  buf.writeUInt8(12, offset++);
  buf.writeUInt16BE(opts.speed ?? 48, offset);
  offset += 2;

  const n1 = opts.n1 ?? [];
  const n2 = opts.n2 ?? [];
  const n4 = opts.n4 ?? [];
  const n8 = opts.n8 ?? [];
  const nx = opts.nx ?? [];
  const totalIo = n1.length + n2.length + n4.length + n8.length + nx.length;

  buf.writeUInt16BE(opts.eventId ?? 0, offset);
  offset += 2;
  buf.writeUInt16BE(totalIo, offset);
  offset += 2;

  buf.writeUInt16BE(n1.length, offset);
  offset += 2;
  for (const [id, val] of n1) {
    buf.writeUInt16BE(id, offset);
    buf.writeUInt8(val, offset + 2);
    offset += 3;
  }

  buf.writeUInt16BE(n2.length, offset);
  offset += 2;
  for (const [id, val] of n2) {
    buf.writeUInt16BE(id, offset);
    buf.writeUInt16BE(val, offset + 2);
    offset += 4;
  }

  buf.writeUInt16BE(n4.length, offset);
  offset += 2;
  for (const [id, val] of n4) {
    buf.writeUInt16BE(id, offset);
    buf.writeUInt32BE(val, offset + 2);
    offset += 6;
  }

  buf.writeUInt16BE(n8.length, offset);
  offset += 2;
  for (const [id, val] of n8) {
    buf.writeUInt16BE(id, offset);
    buf.writeBigUInt64BE(val, offset + 2);
    offset += 10;
  }

  buf.writeUInt16BE(nx.length, offset);
  offset += 2;
  for (const [id, valBuf] of nx) {
    buf.writeUInt16BE(id, offset);
    offset += 2;
    buf.writeUInt16BE(valBuf.length, offset);
    offset += 2;
    valBuf.copy(buf, offset);
    offset += valBuf.length;
  }

  return buf.subarray(0, offset);
}

function buildAvlFrame(
  codecId: 8 | 142,
  records: Buffer[],
  opts: { corruptCrc?: boolean; footerCountOverride?: number } = {},
): Buffer {
  const header = Buffer.from([codecId, records.length]);
  const footer = Buffer.from([opts.footerCountOverride ?? records.length]);
  const dataField = Buffer.concat([header, ...records, footer]);
  return wrapTeltonikaFrame(dataField, opts.corruptCrc ?? false);
}

describe("CRC-16/IBM & IMEI validation", () => {
  it("matches standard CRC-16/IBM (ARC) test vector for '123456789'", () => {
    expect(computeCrc16Ibm(Buffer.from("123456789", "ascii"))).toBe(0xbb3d);
  });

  it("validates IMEI format and advisory Luhn check", () => {
    // Valid 15-digit Luhn IMEI (352099001761481)
    expect(validateImeiFormat("352099001761481")).toEqual({
      valid: true,
      luhnValid: true,
    });
    // 15 digits with bad Luhn: still valid format (warn-only), luhnValid=false
    expect(validateImeiFormat("865124071453910")).toEqual({
      valid: true,
      luhnValid: false,
    });
    // Scanners / non-numeric garbage rejected
    expect(validateImeiFormat("GET / HTTP/1.1")).toEqual({
      valid: false,
      luhnValid: false,
    });
    expect(validateImeiFormat("12345")).toEqual({
      valid: false,
      luhnValid: false,
    });
  });
});

describe("parseTeltonikaData", () => {
  it("parses valid Codec 8 multi-record frames with real CRC-16", () => {
    const ts1 = 1733000000000n;
    const ts2 = 1733000010000n;
    const rec1 = buildCodec8Record({
      timestampMs: ts1,
      lat: 8.9824,
      lng: -79.5361,
      speed: 55,
      n1: [[239, 1], [240, 1]],
      n2: [[66, 14120]],
      n4: [[16, 125000]],
    });
    const rec2 = buildCodec8Record({
      timestampMs: ts2,
      lat: 8.9835,
      lng: -79.535,
      speed: 60,
      n1: [[239, 1]],
    });

    const frame = buildAvlFrame(8, [rec1, rec2]);
    expect(verifyTeltonikaCrc(frame).valid).toBe(true);

    const parsed = parseTeltonikaData(frame, { validationMode: "enforce" });
    expect(parsed.kind).toBe("avl");
    if (parsed.kind !== "avl") return;

    expect(parsed.codecId).toBe(8);
    expect(parsed.totalInBatch).toBe(2);
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].latitude).toBeCloseTo(8.9824, 4);
    expect(parsed.records[0].longitude).toBeCloseTo(-79.5361, 4);
    expect(parsed.records[0].ioData[239]).toBe(1);
    expect(parsed.records[0].ioData[66]).toBe(14120);
    expect(parsed.records[0].ioData[16]).toBe(125000);
    expect(parsed.records[0].recordHash).toHaveLength(16);
    expect(parsed.records[0].recordHash).not.toBe(parsed.records[1].recordHash);
  });

  it("parses Codec 8E with 64-bit precision preservation and FMC003/150/650 VIN decoding", () => {
    // 64-bit value exceeding Number.MAX_SAFE_INTEGER (e.g. packed 3-axis / CAN frame)
    const huge64 = 0x123456789abcdef1n;
    const rec = buildCodec8ERecord({
      timestampMs: 1733000100000n,
      lat: 9.0012,
      lng: -79.4899,
      n1: [[239, 1]],
      n2: [[36, 2100], [66, 13800]],
      n4: [[16, 307053]],
      n8: [[258, huge64], [100, 42n]],
      nx: [
        [256, Buffer.from("3N1CN8BB8PL123456\0", "ascii")], // FMC003 VIN
        [325, Buffer.from("1FM5K8D84FGA12345", "ascii")], // FMC150 CAN VIN
        [528, Buffer.from("1T0310JXKDE234567", "ascii")], // FMC650 John Deere 310J VIN
        [999, Buffer.from([0xde, 0xad, 0xbe, 0xef])], // Binary NX stays hex
      ],
    });

    const frame = buildAvlFrame(142, [rec]);
    const parsed = parseTeltonikaData(frame, { validationMode: "enforce" });
    expect(parsed.kind).toBe("avl");
    if (parsed.kind !== "avl") return;

    const io = parsed.records[0].ioData;
    expect(io[258]).toBe(huge64.toString(10));
    expect(io[100]).toBe(42);
    expect(io[256]).toBe("3N1CN8BB8PL123456");
    expect(io[325]).toBe("1FM5K8D84FGA12345");
    expect(io[528]).toBe("1T0310JXKDE234567");
    expect(io[999]).toBe("deadbeef");
    expect(extractDetectedVin({ 528: io[528] })).toBe("1T0310JXKDE234567");
  });

  it("generates different recordHash for two distinct events with identical timestamp and eventId", () => {
    const sameTs = 1733000200000n;
    const recA = buildCodec8ERecord({
      timestampMs: sameTs,
      lat: 8.98,
      lng: -79.53,
      speed: 40,
      eventId: 0,
      n1: [[253, 1]], // harsh accel
    });
    const recB = buildCodec8ERecord({
      timestampMs: sameTs,
      lat: 8.98,
      lng: -79.53,
      speed: 40,
      eventId: 0,
      n1: [[253, 2]], // harsh braking at same ms
    });

    const frame = buildAvlFrame(142, [recA, recB]);
    const parsed = parseTeltonikaData(frame, { validationMode: "enforce" });
    expect(parsed.kind).toBe("avl");
    if (parsed.kind !== "avl") return;

    expect(parsed.records[0].recordHash).not.toBe(parsed.records[1].recordHash);

    // Retried identical packet produces exact same recordHash
    const retryParsed = parseTeltonikaData(frame, { validationMode: "enforce" });
    expect(retryParsed.kind).toBe("avl");
    if (retryParsed.kind !== "avl") return;
    expect(retryParsed.records[0].recordHash).toBe(parsed.records[0].recordHash);
  });

  it("respects warn vs enforce mode on CRC mismatch and record count mismatch", () => {
    const rec = buildCodec8ERecord({
      timestampMs: 1733000300000n,
      lat: 8.99,
      lng: -79.52,
    });

    const badCrcFrame = buildAvlFrame(142, [rec], { corruptCrc: true });
    const enforced = parseTeltonikaData(badCrcFrame, { validationMode: "enforce" });
    expect(enforced.kind).toBe("error");
    if (enforced.kind === "error") {
      expect(enforced.reason).toBe("CRC_MISMATCH");
    }

    const warned = parseTeltonikaData(badCrcFrame, { validationMode: "warn" });
    expect(warned.kind).toBe("avl");
    if (warned.kind === "avl") {
      expect(warned.records).toHaveLength(1);
      expect(warned.warnings.map((w) => w.code)).toContain("CRC_MISMATCH");
    }

    const mismatchCountFrame = buildAvlFrame(142, [rec], { footerCountOverride: 2 });
    const enforcedCount = parseTeltonikaData(mismatchCountFrame, { validationMode: "enforce" });
    expect(enforcedCount.kind).toBe("error");
    if (enforcedCount.kind === "error") {
      expect(enforcedCount.reason).toBe("RECORD_COUNT_MISMATCH");
    }

    const warnedCount = parseTeltonikaData(mismatchCountFrame, { validationMode: "warn" });
    expect(warnedCount.kind).toBe("avl");
    if (warnedCount.kind === "avl") {
      expect(warnedCount.warnings.map((w) => w.code)).toContain("RECORD_COUNT_MISMATCH");
    }
  });

  it("handles Codec 12 and 0-record keepalives cleanly", () => {
    const cmdPayload = Buffer.from("getver", "ascii");
    const c12Data = Buffer.alloc(1 + 1 + 1 + 4 + cmdPayload.length + 1);
    c12Data.writeUInt8(12, 0);
    c12Data.writeUInt8(1, 1);
    c12Data.writeUInt8(5, 2);
    c12Data.writeUInt32BE(cmdPayload.length, 3);
    cmdPayload.copy(c12Data, 7);
    c12Data.writeUInt8(1, 7 + cmdPayload.length);

    const c12Result = parseTeltonikaData(wrapTeltonikaFrame(c12Data));
    expect(c12Result.kind).toBe("codec12");
    if (c12Result.kind === "codec12") {
      expect(c12Result.payloadAscii).toBe("getver");
      expect(c12Result.totalInBatch).toBe(1);
    }

    const emptyAvl = buildAvlFrame(142, []);
    const emptyResult = parseTeltonikaData(emptyAvl);
    expect(emptyResult.kind).toBe("avl");
    if (emptyResult.kind === "avl") {
      expect(emptyResult.totalInBatch).toBe(0);
      expect(emptyResult.records).toHaveLength(0);
    }
  });

  it("rejects malformed preamble, truncated packet, and unsupported codec", () => {
    expect(parseTeltonikaData(Buffer.alloc(5)).kind).toBe("error");

    const badPreamble = Buffer.alloc(20);
    badPreamble.writeUInt32BE(0xdeadbeef, 0);
    const badPreambleRes = parseTeltonikaData(badPreamble);
    expect(badPreambleRes.kind).toBe("error");
    if (badPreambleRes.kind === "error") {
      expect(badPreambleRes.reason).toBe("INVALID_PREAMBLE");
    }

    const unknownCodec = wrapTeltonikaFrame(Buffer.from([0x10, 0x00, 0x00]));
    const unknownRes = parseTeltonikaData(unknownCodec);
    expect(unknownRes.kind).toBe("error");
    if (unknownRes.kind === "error") {
      expect(unknownRes.reason).toBe("UNSUPPORTED_CODEC");
    }
  });

  it("parses 64-bit packed and legacy centi-G eco axes values accurately", () => {
    // Pack X = -350 mG (0xfea2), Y = 120 mG (0x0078), Z = 980 mG (0x03d4)
    const packed = (0xfea2n << 32n) | (0x0078n << 16n) | 0x03d4n;
    expect(parseEcoAxesValue(packed.toString(10))).toBe(980);
    expect(parseEcoAxesValue(45)).toBe(450);
  });
});
