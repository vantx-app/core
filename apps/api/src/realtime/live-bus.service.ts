import { EventEmitter } from "events";
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import IORedis from "ioredis";

export const TELEMETRY_LIVE_CHANNEL = "telemetry:live";

export interface LiveTelemetryEvent {
  imei: string;
  recordedAt: string;
  latitude: number;
  longitude: number;
  altitude: number;
  angle: number;
  gpsSpeed: number;
  satellites: number;
  ignition: boolean | null;
  movement: boolean | null;
  unplugged: boolean | null;
  externalVoltageMv: number | null;
}

@Injectable()
export class LiveBusService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveBusService.name);
  private readonly emitter = new EventEmitter();
  private sub: IORedis | null = null;
  private redisConnected = false;

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  isRedisReady(): boolean {
    return this.redisConnected;
  }

  async onModuleInit(): Promise<void> {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) {
      this.logger.warn("REDIS_URL not set — live SSE will rely on heartbeat/client refresh");
      return;
    }

    this.sub = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    this.sub.on("ready", () => {
      this.redisConnected = true;
      this.logger.log("Connected to Redis live telemetry channel");
    });
    this.sub.on("error", (err) => {
      this.redisConnected = false;
      this.logger.warn(`Redis subscriber error: ${err.message}`);
    });
    this.sub.on("close", () => {
      this.redisConnected = false;
    });

    this.sub.on("message", (channel, message) => {
      if (channel !== TELEMETRY_LIVE_CHANNEL) return;
      try {
        const parsed = JSON.parse(message) as LiveTelemetryEvent;
        if (parsed?.imei) {
          this.emitter.emit("telemetry", parsed);
          this.emitter.emit(`imei:${parsed.imei}`, parsed);
        }
      } catch (err: any) {
        this.logger.warn(`Invalid telemetry:live JSON: ${err?.message}`);
      }
    });

    try {
      await this.sub.subscribe(TELEMETRY_LIVE_CHANNEL);
    } catch (err: any) {
      this.logger.warn(`Failed to subscribe to ${TELEMETRY_LIVE_CHANNEL}: ${err?.message}`);
    }
  }

  subscribeAll(listener: (event: LiveTelemetryEvent) => void): () => void {
    this.emitter.on("telemetry", listener);
    return () => this.emitter.off("telemetry", listener);
  }

  subscribeImei(
    imei: string,
    listener: (event: LiveTelemetryEvent) => void,
  ): () => void {
    const key = `imei:${imei}`;
    this.emitter.on(key, listener);
    return () => this.emitter.off(key, listener);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sub) {
      await this.sub.quit().catch(() => {});
      this.sub = null;
    }
  }
}
