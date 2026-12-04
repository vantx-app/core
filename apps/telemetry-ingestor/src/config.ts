import type { ValidationMode } from "@vantx/telemetry-parser";

export type ImeiAllowlistMode = "auto_register" | "strict";

export interface IngestorConfig {
  host: string;
  port: number;
  healthHost: string;
  healthPort: number;
  redisUrl: string | null;
  imeiAllowlistMode: ImeiAllowlistMode;
  validationMode: ValidationMode;
  maxPacketBytes: number;
  socketTimeoutMs: number;
  imeiCacheTtlMs: number;
  quarantineMaxPerMin: number;
  maxFutureTimestampSkewMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): IngestorConfig {
  const allowlistMode: ImeiAllowlistMode =
    env.IMEI_ALLOWLIST_MODE === "strict" ? "strict" : "auto_register";

  const validationMode: ValidationMode =
    env.VALIDATION_MODE === "enforce" ? "enforce" : "warn";

  return {
    host: env.INGESTOR_HOST || "0.0.0.0",
    port: parsePositiveInt(env.INGESTOR_PORT, 9000),
    healthHost: env.HEALTH_HOST || "127.0.0.1",
    healthPort: parsePositiveInt(env.HEALTH_PORT, 9001),
    redisUrl: env.REDIS_URL?.trim() || null,
    imeiAllowlistMode: allowlistMode,
    validationMode,
    maxPacketBytes: parsePositiveInt(env.MAX_PACKET_BYTES, 65536),
    socketTimeoutMs: parsePositiveInt(env.SOCKET_TIMEOUT_MS, 180000),
    imeiCacheTtlMs: parsePositiveInt(env.IMEI_CACHE_TTL_MS, 30000),
    quarantineMaxPerMin: parsePositiveInt(env.QUARANTINE_MAX_PER_MIN, 60),
    maxFutureTimestampSkewMs: parsePositiveInt(
      env.MAX_FUTURE_TIMESTAMP_SKEW_MS,
      300000,
    ),
  };
}
