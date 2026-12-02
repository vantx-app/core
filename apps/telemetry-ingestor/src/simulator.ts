import * as net from "net";
import { computeCrc16Ibm } from "@vantx/telemetry-parser";

type SimMode =
  | "normal"
  | "auto-register"
  | "burst-out-of-order"
  | "duplicate-retry"
  | "bad-crc";

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const INGESTOR_HOST = parseArg("host", "127.0.0.1");
const INGESTOR_PORT = Number.parseInt(parseArg("port", "9000"), 10);
const MODE = parseArg("mode", "normal") as SimMode;
const IMEI = parseArg(
  "imei",
  MODE === "auto-register" ? "352099001761481" : "865124071453916",
);
const VIN = parseArg("vin", "3N1CN8BB8PL123456");

function buildHandshake(imei: string): Buffer {
  const buf = Buffer.alloc(2 + imei.length);
  buf.writeUInt16BE(imei.length, 0);
  buf.write(imei, 2, "ascii");
  return buf;
}

function buildRecord(opts: {
  timestampMs: number;
  lat: number;
  lng: number;
  speed: number;
  odometer: number;
}): Buffer {
  const rec = Buffer.alloc(256);
  let offset = 0;

  rec.writeBigUInt64BE(BigInt(opts.timestampMs), offset);
  offset += 8;
  rec.writeUInt8(0, offset++); // priority
  rec.writeInt32BE(Math.round(opts.lng * 10_000_000), offset);
  offset += 4;
  rec.writeInt32BE(Math.round(opts.lat * 10_000_000), offset);
  offset += 4;
  rec.writeInt16BE(12, offset); // altitude
  offset += 2;
  rec.writeInt16BE(90, offset); // angle
  offset += 2;
  rec.writeUInt8(12, offset++); // satellites
  rec.writeUInt16BE(opts.speed, offset);
  offset += 2;

  rec.writeUInt16BE(0, offset); // eventId
  offset += 2;
  rec.writeUInt16BE(5, offset); // totalIo
  offset += 2;

  // N1: Ignition (239) = 1
  rec.writeUInt16BE(1, offset);
  offset += 2;
  rec.writeUInt16BE(239, offset);
  offset += 2;
  rec.writeUInt8(1, offset++);

  // N2: RPM (36) = 2200, Voltage (66) = 13900 mV
  rec.writeUInt16BE(2, offset);
  offset += 2;
  rec.writeUInt16BE(36, offset);
  offset += 2;
  rec.writeUInt16BE(2200, offset);
  offset += 2;
  rec.writeUInt16BE(66, offset);
  offset += 2;
  rec.writeUInt16BE(13900, offset);
  offset += 2;

  // N4: Odometer (16)
  rec.writeUInt16BE(1, offset);
  offset += 2;
  rec.writeUInt16BE(16, offset);
  offset += 2;
  rec.writeUInt32BE(opts.odometer, offset);
  offset += 4;

  // N8: 0
  rec.writeUInt16BE(0, offset);
  offset += 2;

  // NX: VIN (256)
  rec.writeUInt16BE(1, offset);
  offset += 2;
  rec.writeUInt16BE(256, offset);
  offset += 2;
  rec.writeUInt16BE(VIN.length, offset);
  offset += 2;
  rec.write(VIN, offset, VIN.length, "ascii");
  offset += VIN.length;

  return rec.subarray(0, offset);
}

function buildCodec8EPacket(records: Buffer[], corruptCrc = false): Buffer {
  const header = Buffer.from([142, records.length]);
  const footer = Buffer.from([records.length]);
  const dataField = Buffer.concat([header, ...records, footer]);

  const packet = Buffer.alloc(8 + dataField.length + 4);
  packet.writeUInt32BE(0, 0);
  packet.writeUInt32BE(dataField.length, 4);
  dataField.copy(packet, 8);

  const crc = computeCrc16Ibm(dataField);
  packet.writeUInt32BE(corruptCrc ? crc ^ 0x00ff : crc, 8 + dataField.length);
  return packet;
}

function run() {
  const client = new net.Socket();
  let authorized = false;
  let lat = 8.9824616;
  let lng = -79.5361716;
  let odometer = 307053;

  console.log(
    `[Simulator] Connecting to ${INGESTOR_HOST}:${INGESTOR_PORT} | mode=${MODE} | imei=${IMEI}`,
  );

  client.connect(INGESTOR_PORT, INGESTOR_HOST, () => {
    client.write(buildHandshake(IMEI));
  });

  client.on("data", (data) => {
    if (!authorized && data.length === 1) {
      const code = data.readUInt8(0);
      if (code !== 1) {
        console.log(`[Simulator] Handshake REJECTED (0x00) for IMEI ${IMEI}`);
        client.destroy();
        return;
      }
      authorized = true;
      console.log(`[Simulator] Handshake ACCEPTED (0x01). Executing mode=${MODE}...`);

      if (MODE === "burst-out-of-order") {
        // Send fresh packet first, then older Interamericana dead-zone burst
        const now = Date.now();
        const fresh = buildCodec8EPacket([
          buildRecord({ timestampMs: now, lat: 9.01, lng: -79.5, speed: 70, odometer }),
        ]);
        const oldBurst = buildCodec8EPacket([
          buildRecord({ timestampMs: now - 600_000, lat: 8.95, lng: -79.58, speed: 60, odometer: odometer - 5000 }),
          buildRecord({ timestampMs: now - 300_000, lat: 8.97, lng: -79.55, speed: 65, odometer: odometer - 2500 }),
        ]);
        client.write(fresh);
        setTimeout(() => {
          console.log("[Simulator] Sending delayed historical burst (should NOT overwrite live state)");
          client.write(oldBurst);
        }, 1000);
        setTimeout(() => client.end(), 3000);
        return;
      }

      if (MODE === "duplicate-retry") {
        const pkt = buildCodec8EPacket([
          buildRecord({ timestampMs: Date.now(), lat, lng, speed: 50, odometer }),
        ]);
        console.log("[Simulator] Sending packet twice to verify idempotent deduplication...");
        client.write(pkt);
        setTimeout(() => client.write(pkt), 800);
        setTimeout(() => client.end(), 2500);
        return;
      }

      if (MODE === "bad-crc") {
        const badPkt = buildCodec8EPacket(
          [buildRecord({ timestampMs: Date.now(), lat, lng, speed: 45, odometer })],
          true,
        );
        console.log("[Simulator] Sending packet with intentionally corrupted CRC-16...");
        client.write(badPkt);
        setTimeout(() => client.end(), 2000);
        return;
      }

      if (MODE === "auto-register") {
        const pkt = buildCodec8EPacket([
          buildRecord({ timestampMs: Date.now(), lat, lng, speed: 45, odometer }),
        ]);
        client.write(pkt);
        setTimeout(() => client.end(), 2000);
        return;
      }

      // Continuous normal mode
      setInterval(() => {
        lat += 0.0001;
        lng += 0.0001;
        odometer += 15;
        const pkt = buildCodec8EPacket([
          buildRecord({ timestampMs: Date.now(), lat, lng, speed: 52, odometer }),
        ]);
        client.write(pkt);
        console.log(`[Simulator] Sent GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
      }, 3000);
    } else if (authorized && data.length === 4) {
      console.log(`[Simulator] Server ACKed ${data.readInt32BE(0)} record(s).`);
    }
  });

  client.on("error", (err) => console.error("[Simulator] Error:", err.message));
  client.on("close", () => console.log("[Simulator] Disconnected."));
}

run();
