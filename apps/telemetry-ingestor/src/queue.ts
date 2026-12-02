import { Queue } from "bullmq";
import IORedis from "ioredis";
import { IngestorMetrics, logJson } from "./metrics";

export const TELEMETRY_INGESTED_QUEUE = "telemetry-raw-ingested";
export const TELEMETRY_LIVE_CHANNEL = "telemetry:live";

export interface TelemetryBatchIngestedJob {
  imei: string;
  codecId: 8 | 142;
  count: number;
  minRecordedAt: string;
  maxRecordedAt: string;
  receivedAt: string;
}

export interface LiveStateBroadcast {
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

export interface TelemetryEventPublisher {
  enqueueBatch(job: TelemetryBatchIngestedJob): Promise<void>;
  publishLiveState(state: LiveStateBroadcast): Promise<void>;
  close(): Promise<void>;
}

export class NoopTelemetryPublisher implements TelemetryEventPublisher {
  async enqueueBatch(): Promise<void> {}
  async publishLiveState(): Promise<void> {}
  async close(): Promise<void> {}
}

/**
 * Resilient BullMQ + Redis Pub/Sub publisher.
 * Never throws or blocks TCP ACK when Redis is unreachable — raw data is already safe in Postgres.
 */
export class RedisTelemetryPublisher implements TelemetryEventPublisher {
  private readonly queueConn: IORedis;
  private readonly pubConn: IORedis;
  private readonly queue: Queue<TelemetryBatchIngestedJob>;

  constructor(
    redisUrl: string,
    private readonly metrics: IngestorMetrics,
  ) {
    this.queueConn = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
    });
    this.pubConn = new IORedis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      lazyConnect: true,
    });

    this.queueConn.on("error", (err) => {
      logJson("warn", "redis_queue_connection_error", { error: err.message });
    });
    this.pubConn.on("error", (err) => {
      logJson("warn", "redis_pubsub_connection_error", { error: err.message });
    });

    this.queue = new Queue<TelemetryBatchIngestedJob>(
      TELEMETRY_INGESTED_QUEUE,
      {
        connection: this.queueConn as any,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: { count: 1000, age: 3600 },
          removeOnFail: { count: 5000, age: 86400 * 7 },
        },
      },
    );
  }

  async enqueueBatch(job: TelemetryBatchIngestedJob): Promise<void> {
    try {
      const maxTsMs = Date.parse(job.maxRecordedAt);
      const safeTs = Number.isFinite(maxTsMs) ? maxTsMs : Date.now();
      await this.queue.add("batch", job, {
        jobId: `${job.imei}_${safeTs}_${job.count}`,
      });
    } catch (err: any) {
      this.metrics.queueEnqueueFailures++;
      logJson("warn", "bullmq_enqueue_failed", {
        imei: job.imei,
        error: err?.message || String(err),
      });
    }
  }

  async publishLiveState(state: LiveStateBroadcast): Promise<void> {
    try {
      await this.pubConn.publish(TELEMETRY_LIVE_CHANNEL, JSON.stringify(state));
    } catch (err: any) {
      logJson("warn", "redis_publish_failed", {
        imei: state.imei,
        error: err?.message || String(err),
      });
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.queue.close(),
      this.queueConn.quit(),
      this.pubConn.quit(),
    ]);
  }
}
