import { validateImeiFormat } from "@vantx/telemetry-parser";

export type FrameDecoderEvent =
  | { kind: "handshake"; imei: string; luhnValid: boolean }
  | { kind: "packet"; frame: Buffer }
  | { kind: "protocol_error"; reason: string };

const MIN_IMEI_LENGTH = 10;
const MAX_IMEI_LENGTH = 20;

/**
 * Stateful per-socket Teltonika TCP stream framer.
 * Safely handles fragmented TCP reads, concatenated multi-frame chunks,
 * invalid handshake scanners, and oversized payload attacks.
 */
export class TeltonikaFrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);
  private handshakeDone = false;

  constructor(private readonly maxPacketBytes: number = 65536) {}

  get isHandshakeComplete(): boolean {
    return this.handshakeDone;
  }

  push(chunk: Buffer): FrameDecoderEvent[] {
    if (chunk.length === 0) return [];
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    const events: FrameDecoderEvent[] = [];

    // Phase 1: IMEI Handshake ([2B uint16 length][IMEI ASCII bytes])
    if (!this.handshakeDone) {
      if (this.buffer.length < 2) return events;

      const imeiLength = this.buffer.readUInt16BE(0);
      if (imeiLength < MIN_IMEI_LENGTH || imeiLength > MAX_IMEI_LENGTH) {
        this.buffer = Buffer.alloc(0);
        return [
          {
            kind: "protocol_error",
            reason: `Invalid handshake IMEI length (${imeiLength}). Likely non-Teltonika scanner.`,
          },
        ];
      }

      if (this.buffer.length < 2 + imeiLength) {
        return events; // Wait for remaining IMEI bytes
      }

      const rawImei = this.buffer.toString("ascii", 2, 2 + imeiLength);
      const check = validateImeiFormat(rawImei);
      if (!check.valid) {
        this.buffer = Buffer.alloc(0);
        return [
          {
            kind: "protocol_error",
            reason: `Invalid non-numeric IMEI in handshake.`,
          },
        ];
      }

      this.handshakeDone = true;
      this.buffer = this.buffer.subarray(2 + imeiLength);
      events.push({
        kind: "handshake",
        imei: rawImei,
        luhnValid: check.luhnValid,
      });
    }

    // Phase 2: Framed AVL / Codec 12 Packets
    // Layout: [4B zero preamble][4B dataFieldLength][dataFieldLength bytes][4B CRC-16]
    while (this.buffer.length >= 8) {
      const preamble = this.buffer.readUInt32BE(0);
      if (preamble !== 0) {
        this.buffer = Buffer.alloc(0);
        events.push({
          kind: "protocol_error",
          reason: `Non-zero frame preamble (0x${preamble.toString(16)}).`,
        });
        break;
      }

      const dataFieldLength = this.buffer.readUInt32BE(4);
      if (dataFieldLength < 3 || dataFieldLength > this.maxPacketBytes) {
        this.buffer = Buffer.alloc(0);
        events.push({
          kind: "protocol_error",
          reason: `Frame dataFieldLength=${dataFieldLength} out of bounds [3..${this.maxPacketBytes}].`,
        });
        break;
      }

      const totalLength = 8 + dataFieldLength + 4;
      if (this.buffer.length < totalLength) {
        break; // Wait for remaining TCP chunks
      }

      // Copy frame slice so retaining it doesn't pin a larger incoming Buffer
      const frame = Buffer.from(this.buffer.subarray(0, totalLength));
      this.buffer = this.buffer.subarray(totalLength);
      events.push({ kind: "packet", frame });
    }

    return events;
  }
}
