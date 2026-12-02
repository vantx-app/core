import "dotenv/config";
import * as net from "net";
import { PrismaClient } from "@vantx/database";
import { loadConfig } from "./config";
import { TeltonikaFrameDecoder } from "./frame-decoder";
import { createHealthServer } from "./health-server";
import { ImeiRegistry } from "./imei-registry";
import { TelemetryIngestService } from "./ingest-service";
import { IngestorMetrics, logJson } from "./metrics";
import {
  NoopTelemetryPublisher,
  RedisTelemetryPublisher,
  type TelemetryEventPublisher,
} from "./queue";

const config = loadConfig();
const prisma = new PrismaClient();
const metrics = new IngestorMetrics();
const imeiRegistry = new ImeiRegistry(
  prisma,
  config.imeiAllowlistMode,
  config.imeiCacheTtlMs,
);
const publisher: TelemetryEventPublisher = config.redisUrl
  ? new RedisTelemetryPublisher(config.redisUrl, metrics)
  : new NoopTelemetryPublisher();

const ingestService = new TelemetryIngestService(
  prisma,
  imeiRegistry,
  publisher,
  config,
  metrics,
);

const activeSockets = new Map<string, net.Socket>();

const ACCEPT_BYTE = Buffer.from([0x01]);
const REJECT_BYTE = Buffer.from([0x00]);

const tcpServer = net.createServer((socket) => {
  metrics.activeConnections++;
  const remoteIp = socket.remoteAddress || null;
  const decoder = new TeltonikaFrameDecoder(config.maxPacketBytes);

  let deviceImei = "";
  let isProvisional = false;
  let isProcessing = false;
  let closed = false;
  const eventQueue: Buffer[] = [];
  let handshakePending: Promise<boolean> | null = null;

  socket.setTimeout(config.socketTimeoutMs);
  socket.on("timeout", () => {
    logJson("info", "socket_timeout", { imei: deviceImei || "unknown", remoteIp });
    socket.destroy();
  });

  const drainPackets = async () => {
    if (isProcessing || closed) return;
    isProcessing = true;
    try {
      if (handshakePending) {
        const ok = await handshakePending;
        handshakePending = null;
        if (!ok || closed) return;
      }

      while (eventQueue.length > 0 && !closed) {
        const frame = eventQueue.shift()!;
        try {
          const outcome = await ingestService.ingestFrame(frame, {
            imei: deviceImei,
            remoteIp,
            isProvisional,
          });
          if (outcome.promotedFromProvisional) {
            isProvisional = false;
          }
          if (outcome.shouldAck && !socket.destroyed) {
            const ack = Buffer.alloc(4);
            ack.writeInt32BE(outcome.ackCount, 0);
            socket.write(ack);
          }
        } catch (err: any) {
          logJson("error", "packet_ingest_exception", {
            imei: deviceImei,
            remoteIp,
            error: err?.message || String(err),
          });
        }
      }
    } finally {
      isProcessing = false;
      if (eventQueue.length > 0 && !closed) {
        void drainPackets();
      }
    }
  };

  socket.on("data", (chunk: Buffer) => {
    const events = decoder.push(chunk);

    for (const ev of events) {
      if (ev.kind === "protocol_error") {
        metrics.protocolErrors++;
        logJson("warn", "socket_protocol_error", {
          imei: deviceImei || "unknown",
          remoteIp,
          reason: ev.reason,
        });
        socket.destroy();
        return;
      }

      if (ev.kind === "handshake") {
        deviceImei = ev.imei;
        if (!ev.luhnValid) {
          logJson("warn", "imei_luhn_warning", { imei: deviceImei, remoteIp });
        }

        handshakePending = (async () => {
          try {
            const decision = await imeiRegistry.checkHandshake(deviceImei);
            if (decision === "REJECT") {
              metrics.rejectedImeis++;
              logJson("warn", "handshake_rejected", {
                imei: deviceImei,
                remoteIp,
                mode: config.imeiAllowlistMode,
              });
              if (!socket.destroyed) {
                socket.end(REJECT_BYTE);
              }
              return false;
            }

            isProvisional = decision === "PROVISIONAL";
            if (isProvisional) {
              metrics.handshakesProvisional++;
            } else {
              metrics.handshakesAccepted++;
            }

            const prevSocket = activeSockets.get(deviceImei);
            if (prevSocket && prevSocket !== socket) {
              logJson("info", "stale_socket_replaced", { imei: deviceImei });
              prevSocket.destroy();
            }
            activeSockets.set(deviceImei, socket);

            if (!socket.destroyed) {
              socket.write(ACCEPT_BYTE);
            }
            logJson("info", "handshake_accepted", {
              imei: deviceImei,
              remoteIp,
              provisional: isProvisional,
            });
            return true;
          } catch (err: any) {
            logJson("error", "handshake_check_failed", {
              imei: deviceImei,
              remoteIp,
              error: err?.message || String(err),
            });
            socket.destroy();
            return false;
          }
        })();

        void drainPackets();
      } else if (ev.kind === "packet") {
        eventQueue.push(ev.frame);
        void drainPackets();
      }
    }
  });

  const cleanup = () => {
    if (closed) return;
    closed = true;
    metrics.activeConnections = Math.max(0, metrics.activeConnections - 1);
    if (deviceImei && activeSockets.get(deviceImei) === socket) {
      activeSockets.delete(deviceImei);
    }
  };

  socket.on("error", (err) => {
    logJson("warn", "socket_error", {
      imei: deviceImei || "unknown",
      remoteIp,
      error: err.message,
    });
    cleanup();
  });

  socket.on("close", (hadError) => {
    logJson("info", "socket_closed", {
      imei: deviceImei || "unknown",
      remoteIp,
      hadError,
    });
    cleanup();
  });
});

const healthServer = createHealthServer(prisma, config, metrics);

tcpServer.listen({ host: config.host, port: config.port }, () => {
  logJson("info", "tcp_ingestor_started", {
    host: config.host,
    port: config.port,
    imeiAllowlistMode: config.imeiAllowlistMode,
    validationMode: config.validationMode,
    redisEnabled: Boolean(config.redisUrl),
  });
});

healthServer.listen({ host: config.healthHost, port: config.healthPort }, () => {
  logJson("info", "health_server_started", {
    host: config.healthHost,
    port: config.healthPort,
  });
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logJson("info", "shutdown_initiated", { signal });

  for (const sock of activeSockets.values()) {
    sock.destroy();
  }
  activeSockets.clear();

  await Promise.allSettled([
    new Promise<void>((resolve) => tcpServer.close(() => resolve())),
    new Promise<void>((resolve) => healthServer.close(() => resolve())),
    publisher.close(),
    prisma.$disconnect(),
  ]);

  logJson("info", "shutdown_complete", { signal });
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
