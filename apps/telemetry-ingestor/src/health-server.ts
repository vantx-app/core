import * as http from "http";
import type { PrismaClient } from "@vantx/database";
import type { IngestorConfig } from "./config";
import { IngestorMetrics, logJson } from "./metrics";

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createHealthServer(
  prisma: PrismaClient,
  config: IngestorConfig,
  metrics: IngestorMetrics,
): http.Server {
  return http.createServer(async (req, res) => {
    const url = req.url?.split("?")[0] || "/";

    if (req.method === "GET" && url === "/health") {
      try {
        await prisma.$queryRaw`SELECT 1`;
        sendJson(res, 200, {
          status: "ok",
          activeConnections: metrics.activeConnections,
          uptimeSeconds: metrics.snapshot().uptimeSeconds,
        });
      } catch (err: any) {
        sendJson(res, 503, {
          status: "degraded",
          error: err?.message || "Database unreachable",
        });
      }
      return;
    }

    if (req.method === "GET" && url === "/metrics") {
      sendJson(res, 200, {
        config: {
          imeiAllowlistMode: config.imeiAllowlistMode,
          validationMode: config.validationMode,
          maxPacketBytes: config.maxPacketBytes,
        },
        metrics: metrics.snapshot(),
      });
      return;
    }

    // Field-install readiness check: verify GPS fix, battery voltage, ignition, and OBD/CAN/VIN
    // seconds after installing a Teltonika device on a box truck without manual pre-registration.
    if (req.method === "GET" && url === "/commissioning/recent") {
      try {
        const devices = await prisma.hardwareDevice.findMany({
          orderBy: [{ lastSeenAt: "desc" }, { createdAt: "desc" }],
          take: 50,
          include: { liveState: true },
        });

        const nowMs = Date.now();
        const items = devices.map((d) => {
          const live = d.liveState;
          const hasGpsFix = Boolean(
            live &&
              live.satellites >= 4 &&
              (live.latitude !== 0 || live.longitude !== 0),
          );
          const powerOk = Boolean(
            live?.externalVoltageMv != null && live.externalVoltageMv >= 11500,
          );
          const lastSeenSecondsAgo = d.lastSeenAt
            ? Math.max(0, Math.floor((nowMs - d.lastSeenAt.getTime()) / 1000))
            : null;

          return {
            imei: d.imei,
            status: d.status,
            model: d.model,
            label: d.label,
            category: d.category,
            detectedVin: d.detectedVin,
            lastRemoteIp: d.lastRemoteIp,
            lastSeenAt: d.lastSeenAt,
            lastSeenSecondsAgo,
            readiness: {
              connected: lastSeenSecondsAgo !== null && lastSeenSecondsAgo < 300,
              hasGpsFix,
              powerOk,
              satellites: live?.satellites ?? 0,
              externalVoltageMv: live?.externalVoltageMv ?? null,
              ignition: live?.ignition ?? null,
              movement: live?.movement ?? null,
              unplugged: live?.unplugged ?? null,
              hasObdOrCanIo: live?.hasObdOrCanIo ?? false,
              latitude: live?.latitude ?? null,
              longitude: live?.longitude ?? null,
              gpsSpeed: live?.gpsSpeed ?? null,
              lastRecordedAt: live?.lastRecordedAt ?? null,
            },
          };
        });

        sendJson(res, 200, { count: items.length, devices: items });
      } catch (err: any) {
        logJson("error", "commissioning_endpoint_error", {
          error: err?.message || String(err),
        });
        sendJson(res, 500, { error: "Failed to load commissioning data" });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}
