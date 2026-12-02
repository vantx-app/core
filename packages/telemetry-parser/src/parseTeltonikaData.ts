import { createHash } from "crypto";
import { verifyTeltonikaCrc } from "./crc16";

export type ValidationMode = "warn" | "enforce";

export type ParseWarningCode = "CRC_MISMATCH" | "RECORD_COUNT_MISMATCH";

export interface ParseWarning {
  code: ParseWarningCode;
  message: string;
}

export type ParseErrorReason =
  | "INVALID_PREAMBLE"
  | "TRUNCATED_PACKET"
  | "CRC_MISMATCH"
  | "RECORD_COUNT_MISMATCH"
  | "UNSUPPORTED_CODEC"
  | "MALFORMED_IO";

export type IoElementValue = number | string;

export interface ParsedAvlRecord {
  timestamp: Date;
  recordHash: string;
  latitude: number;
  longitude: number;
  altitude: number;
  angle: number;
  satellites: number;
  gpsSpeed: number;
  priority: number;
  eventId: number;
  ioData: Record<number, IoElementValue>;
}

export interface ParsedAvlBatch {
  kind: "avl";
  codecId: 8 | 142;
  totalInBatch: number;
  records: ParsedAvlRecord[];
  warnings: ParseWarning[];
}

export interface ParsedCodec12Batch {
  kind: "codec12";
  codecId: 12;
  totalInBatch: number;
  commandQuantity1: number;
  commandQuantity2: number;
  commandType: number;
  commandSize: number;
  payloadHex: string;
  payloadAscii: string;
  warnings: ParseWarning[];
}

export interface ParseFailure {
  kind: "error";
  reason: ParseErrorReason;
  message: string;
}

export type ParseTeltonikaResult =
  | ParsedAvlBatch
  | ParsedCodec12Batch
  | ParseFailure;

export interface ParseTeltonikaOptions {
  validationMode?: ValidationMode;
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

// Known variable-length (NX) ASCII text AVL IO IDs across FMC003, FMC150, FMC650
const ASCII_NX_IO_IDS = new Set<number>([
  82, // Legacy / custom ASCII string IO if transmitted as NX
  256, // OBD VIN (FMC003 / standard)
  281, // OBD Fault Codes (FMC003 / FMC150)
  325, // CAN VIN (FMC150)
  525, // LVCAN Fault Codes (FMC650)
  528, // CAN/FMS VIN (FMC650 / FMC650_FMS)
]);

const VIN_IO_IDS = [256, 325, 528] as const;

function isPrintableAscii(buf: Buffer): boolean {
  let hasVisibleChar = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0) continue; // Null padding is common in Teltonika VIN fields
    if (b < 0x20 || b > 0x7e) return false;
    if (b !== 0x20) hasVisibleChar = true;
  }
  return hasVisibleChar;
}

function decodeBigUint64Safe(val: bigint): number | string {
  return val <= MAX_SAFE_BIGINT ? Number(val) : val.toString(10);
}

/**
 * Extracts a cleaned VIN string from raw IO data across FMC003 (256), FMC150 (325), and FMC650 (528).
 */
export function extractDetectedVin(
  ioData: Record<number, IoElementValue>,
): string | null {
  for (const id of VIN_IO_IDS) {
    const raw = ioData[id];
    if (typeof raw === "string") {
      const cleaned = raw.trim();
      if (cleaned.length >= 11 && cleaned.length <= 32 && /^[A-Z0-9-]+$/i.test(cleaned)) {
        return cleaned.toUpperCase();
      }
    }
  }
  return null;
}

/**
 * Parses a complete Teltonika TCP frame (Codec 8, Codec 8 Extended [0x8E], or Codec 12).
 *
 * Frame layout:
 * [4B preamble=0x00000000][4B dataFieldLength][dataFieldLength bytes][4B CRC-16/IBM]
 */
export function parseTeltonikaData(
  buffer: Buffer,
  options: ParseTeltonikaOptions = {},
): ParseTeltonikaResult {
  const validationMode: ValidationMode = options.validationMode ?? "enforce";
  const warnings: ParseWarning[] = [];

  if (buffer.length < 15) {
    return {
      kind: "error",
      reason: "TRUNCATED_PACKET",
      message: `Packet too short (${buffer.length} bytes, minimum 15).`,
    };
  }

  if (buffer.readUInt32BE(0) !== 0) {
    return {
      kind: "error",
      reason: "INVALID_PREAMBLE",
      message: `Expected 4-byte zero preamble, got 0x${buffer.readUInt32BE(0).toString(16)}.`,
    };
  }

  const dataFieldLength = buffer.readUInt32BE(4);
  const expectedTotalLength = 8 + dataFieldLength + 4;
  if (dataFieldLength < 3 || buffer.length < expectedTotalLength) {
    return {
      kind: "error",
      reason: "TRUNCATED_PACKET",
      message: `Expected ${expectedTotalLength} bytes for dataFieldLength=${dataFieldLength}, got ${buffer.length}.`,
    };
  }

  const dataEnd = 8 + dataFieldLength;

  // CRC-16/IBM check over bytes [8, 8 + dataFieldLength)
  const crcCheck = verifyTeltonikaCrc(buffer);
  if (!crcCheck.valid) {
    const msg = `CRC-16 mismatch: expected 0x${crcCheck.expected.toString(16).padStart(4, "0")}, got 0x${crcCheck.actual.toString(16).padStart(4, "0")}.`;
    if (validationMode === "enforce") {
      return { kind: "error", reason: "CRC_MISMATCH", message: msg };
    }
    warnings.push({ code: "CRC_MISMATCH", message: msg });
  }

  const codecId = buffer.readUInt8(8);

  // Codec 12 (GPRS commands / responses)
  if (codecId === 12) {
    if (dataEnd < 16) {
      return {
        kind: "error",
        reason: "TRUNCATED_PACKET",
        message: "Codec 12 data section too short.",
      };
    }
    const commandQuantity1 = buffer.readUInt8(9);
    const commandType = buffer.readUInt8(10);
    const commandSize = buffer.readUInt32BE(11);
    const payloadStart = 15;
    const payloadEnd = payloadStart + commandSize;

    if (payloadEnd + 1 > dataEnd) {
      return {
        kind: "error",
        reason: "TRUNCATED_PACKET",
        message: `Codec 12 commandSize=${commandSize} exceeds data field bounds.`,
      };
    }

    const payload = buffer.subarray(payloadStart, payloadEnd);
    const commandQuantity2 = buffer.readUInt8(payloadEnd);

    if (commandQuantity1 !== commandQuantity2) {
      const msg = `Codec 12 commandQuantity mismatch: ${commandQuantity1} !== ${commandQuantity2}.`;
      if (validationMode === "enforce") {
        return { kind: "error", reason: "RECORD_COUNT_MISMATCH", message: msg };
      }
      warnings.push({ code: "RECORD_COUNT_MISMATCH", message: msg });
    }

    return {
      kind: "codec12",
      codecId: 12,
      totalInBatch: commandQuantity1,
      commandQuantity1,
      commandQuantity2,
      commandType,
      commandSize,
      payloadHex: payload.toString("hex"),
      payloadAscii: payload.toString("ascii").replace(/\0/g, "").trim(),
      warnings,
    };
  }

  if (codecId !== 8 && codecId !== 142) {
    return {
      kind: "error",
      reason: "UNSUPPORTED_CODEC",
      message: `Unsupported Teltonika codec ID: 0x${codecId.toString(16)} (${codecId}).`,
    };
  }

  const numberOfRecords1 = buffer.readUInt8(9);
  const numberOfRecords2 = buffer.readUInt8(dataEnd - 1);

  if (numberOfRecords1 !== numberOfRecords2) {
    const msg = `AVL record count mismatch: header=${numberOfRecords1}, footer=${numberOfRecords2}.`;
    if (validationMode === "enforce") {
      return { kind: "error", reason: "RECORD_COUNT_MISMATCH", message: msg };
    }
    warnings.push({ code: "RECORD_COUNT_MISMATCH", message: msg });
  }

  // Handle 0-record keepalive gracefully
  if (numberOfRecords1 === 0) {
    return {
      kind: "avl",
      codecId,
      totalInBatch: 0,
      records: [],
      warnings,
    };
  }

  const recordsEnd = dataEnd - 1; // Exclude trailing numberOfRecords2 byte
  let offset = 10;
  const records: ParsedAvlRecord[] = [];

  for (let i = 0; i < numberOfRecords1; i++) {
    const recordStart = offset;
    if (offset + 24 > recordsEnd) {
      return {
        kind: "error",
        reason: "MALFORMED_IO",
        message: `Truncated GPS header at record ${i} (offset=${offset}, end=${recordsEnd}).`,
      };
    }

    const timestampMs = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
    const priority = buffer.readUInt8(offset);
    offset += 1;

    const longitude = buffer.readInt32BE(offset) / 10_000_000;
    offset += 4;
    const latitude = buffer.readInt32BE(offset) / 10_000_000;
    offset += 4;
    const altitude = buffer.readInt16BE(offset);
    offset += 2;
    const angle = buffer.readInt16BE(offset);
    offset += 2;
    const satellites = buffer.readUInt8(offset);
    offset += 1;
    const gpsSpeed = buffer.readUInt16BE(offset);
    offset += 2;

    const ioData: Record<number, IoElementValue> = {};
    let eventId = 0;

    if (codecId === 8) {
      if (offset + 2 > recordsEnd) {
        return {
          kind: "error",
          reason: "MALFORMED_IO",
          message: `Truncated Codec 8 IO header at record ${i}.`,
        };
      }
      eventId = buffer.readUInt8(offset);
      offset += 2; // eventId + totalIo

      // N1: 1-byte IOs
      if (offset + 1 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8 N1 count at record ${i}.` };
      }
      const n1 = buffer.readUInt8(offset++);
      if (offset + n1 * 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8 N1 (${n1}) overflows record ${i}.` };
      }
      for (let j = 0; j < n1; j++) {
        const id = buffer.readUInt8(offset++);
        ioData[id] = buffer.readUInt8(offset++);
      }

      // N2: 2-byte IOs
      if (offset + 1 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8 N2 count at record ${i}.` };
      }
      const n2 = buffer.readUInt8(offset++);
      if (offset + n2 * 3 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8 N2 (${n2}) overflows record ${i}.` };
      }
      for (let j = 0; j < n2; j++) {
        const id = buffer.readUInt8(offset++);
        ioData[id] = buffer.readUInt16BE(offset);
        offset += 2;
      }

      // N4: 4-byte IOs
      if (offset + 1 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8 N4 count at record ${i}.` };
      }
      const n4 = buffer.readUInt8(offset++);
      if (offset + n4 * 5 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8 N4 (${n4}) overflows record ${i}.` };
      }
      for (let j = 0; j < n4; j++) {
        const id = buffer.readUInt8(offset++);
        ioData[id] = buffer.readUInt32BE(offset);
        offset += 4;
      }

      // N8: 8-byte IOs
      if (offset + 1 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8 N8 count at record ${i}.` };
      }
      const n8 = buffer.readUInt8(offset++);
      if (offset + n8 * 9 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8 N8 (${n8}) overflows record ${i}.` };
      }
      for (let j = 0; j < n8; j++) {
        const id = buffer.readUInt8(offset++);
        ioData[id] = decodeBigUint64Safe(buffer.readBigUInt64BE(offset));
        offset += 8;
      }
    } else {
      // Codec 8 Extended (0x8E / 142)
      if (offset + 4 > recordsEnd) {
        return {
          kind: "error",
          reason: "MALFORMED_IO",
          message: `Truncated Codec 8E IO header at record ${i}.`,
        };
      }
      eventId = buffer.readUInt16BE(offset);
      offset += 4; // eventId (2B) + totalIo (2B)

      // N1: 1-byte IOs
      if (offset + 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E N1 count at record ${i}.` };
      }
      const n1 = buffer.readUInt16BE(offset);
      offset += 2;
      if (offset + n1 * 3 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8E N1 (${n1}) overflows record ${i}.` };
      }
      for (let j = 0; j < n1; j++) {
        const id = buffer.readUInt16BE(offset);
        ioData[id] = buffer.readUInt8(offset + 2);
        offset += 3;
      }

      // N2: 2-byte IOs
      if (offset + 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E N2 count at record ${i}.` };
      }
      const n2 = buffer.readUInt16BE(offset);
      offset += 2;
      if (offset + n2 * 4 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8E N2 (${n2}) overflows record ${i}.` };
      }
      for (let j = 0; j < n2; j++) {
        const id = buffer.readUInt16BE(offset);
        ioData[id] = buffer.readUInt16BE(offset + 2);
        offset += 4;
      }

      // N4: 4-byte IOs
      if (offset + 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E N4 count at record ${i}.` };
      }
      const n4 = buffer.readUInt16BE(offset);
      offset += 2;
      if (offset + n4 * 6 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8E N4 (${n4}) overflows record ${i}.` };
      }
      for (let j = 0; j < n4; j++) {
        const id = buffer.readUInt16BE(offset);
        ioData[id] = buffer.readUInt32BE(offset + 2);
        offset += 6;
      }

      // N8: 8-byte IOs
      if (offset + 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E N8 count at record ${i}.` };
      }
      const n8 = buffer.readUInt16BE(offset);
      offset += 2;
      if (offset + n8 * 10 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8E N8 (${n8}) overflows record ${i}.` };
      }
      for (let j = 0; j < n8; j++) {
        const id = buffer.readUInt16BE(offset);
        ioData[id] = decodeBigUint64Safe(buffer.readBigUInt64BE(offset + 2));
        offset += 10;
      }

      // NX: variable-length IOs
      if (offset + 2 > recordsEnd) {
        return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E NX count at record ${i}.` };
      }
      const nx = buffer.readUInt16BE(offset);
      offset += 2;
      for (let j = 0; j < nx; j++) {
        if (offset + 4 > recordsEnd) {
          return { kind: "error", reason: "MALFORMED_IO", message: `Truncated Codec 8E NX item header at record ${i}.` };
        }
        const id = buffer.readUInt16BE(offset);
        offset += 2;
        const len = buffer.readUInt16BE(offset);
        offset += 2;
        if (offset + len > recordsEnd) {
          return { kind: "error", reason: "MALFORMED_IO", message: `Codec 8E NX item len=${len} overflows record ${i}.` };
        }

        const valueBuf = buffer.subarray(offset, offset + len);
        if (ASCII_NX_IO_IDS.has(id) && isPrintableAscii(valueBuf)) {
          ioData[id] = valueBuf.toString("ascii").replace(/\0/g, "").trim();
        } else {
          ioData[id] = valueBuf.toString("hex");
        }
        offset += len;
      }
    }

    const recordSlice = buffer.subarray(recordStart, offset);
    const recordHash = createHash("sha256")
      .update(recordSlice)
      .digest("hex")
      .slice(0, 16);

    records.push({
      timestamp: new Date(timestampMs),
      recordHash,
      latitude,
      longitude,
      altitude,
      angle,
      satellites,
      gpsSpeed,
      priority,
      eventId,
      ioData,
    });
  }

  return {
    kind: "avl",
    codecId,
    totalInBatch: numberOfRecords1,
    records,
    warnings,
  };
}
