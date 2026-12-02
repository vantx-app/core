import { describe, expect, it } from "vitest";
import { computeCrc16Ibm } from "@vantx/telemetry-parser";
import { TeltonikaFrameDecoder } from "../frame-decoder";

function buildHandshake(imei: string): Buffer {
  const buf = Buffer.alloc(2 + imei.length);
  buf.writeUInt16BE(imei.length, 0);
  buf.write(imei, 2, "ascii");
  return buf;
}

function buildValidFrame(payloadBytes: Buffer): Buffer {
  const frame = Buffer.alloc(8 + payloadBytes.length + 4);
  frame.writeUInt32BE(0, 0);
  frame.writeUInt32BE(payloadBytes.length, 4);
  payloadBytes.copy(frame, 8);
  frame.writeUInt32BE(computeCrc16Ibm(payloadBytes), 8 + payloadBytes.length);
  return frame;
}

describe("TeltonikaFrameDecoder", () => {
  it("handles byte-by-byte fragmented handshake and sticky multi-packet TCP chunks", () => {
    const decoder = new TeltonikaFrameDecoder(4096);
    const hs = buildHandshake("352099001761481");

    // Feed handshake byte by byte
    const hsEvents = [];
    for (let i = 0; i < hs.length; i++) {
      hsEvents.push(...decoder.push(hs.subarray(i, i + 1)));
    }
    expect(hsEvents).toEqual([
      { kind: "handshake", imei: "352099001761481", luhnValid: true },
    ]);

    // Concatenate two frames into one TCP buffer
    const f1 = buildValidFrame(Buffer.from([0x8e, 0x00, 0x00]));
    const f2 = buildValidFrame(Buffer.from([0x08, 0x00, 0x00]));
    const combined = Buffer.concat([f1, f2]);

    // Split right in the middle of frame 1
    const part1 = decoder.push(combined.subarray(0, 6));
    expect(part1).toHaveLength(0);

    const part2 = decoder.push(combined.subarray(6));
    expect(part2).toHaveLength(2);
    expect(part2[0]).toEqual({ kind: "packet", frame: f1 });
    expect(part2[1]).toEqual({ kind: "packet", frame: f2 });
  });

  it("rejects HTTP scanners and garbage handshakes immediately", () => {
    const decoder = new TeltonikaFrameDecoder(4096);
    const events = decoder.push(Buffer.from("GET / HTTP/1.1\r\nHost: x\r\n\r\n"));
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("protocol_error");
  });

  it("rejects oversized dataFieldLength frames to prevent memory exhaustion", () => {
    const decoder = new TeltonikaFrameDecoder(1024);
    decoder.push(buildHandshake("352099001761481"));

    const hugeHeader = Buffer.alloc(12);
    hugeHeader.writeUInt32BE(0, 0);
    hugeHeader.writeUInt32BE(999_999, 4); // Exceeds 1024-byte cap

    const events = decoder.push(hugeHeader);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("protocol_error");
  });

  it("rejects non-zero frame preambles", () => {
    const decoder = new TeltonikaFrameDecoder(4096);
    decoder.push(buildHandshake("352099001761481"));

    const bad = Buffer.alloc(16);
    bad.writeUInt32BE(0x11223344, 0);
    const events = decoder.push(bad);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("protocol_error");
  });
});
