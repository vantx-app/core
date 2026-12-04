export interface IngestorMetricsSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  activeConnections: number;
  handshakesAccepted: number;
  handshakesProvisional: number;
  rejectedImeis: number;
  protocolErrors: number;
  packetsReceived: number;
  recordsPersisted: number;
  codec12Packets: number;
  crcWarnings: number;
  crcErrors: number;
  quarantinedPackets: number;
  autoRegisteredDevices: number;
  queueEnqueueFailures: number;
  futureTimestampSkipped: number;
}

export class IngestorMetrics {
  private readonly startedAtMs = Date.now();
  public activeConnections = 0;
  public handshakesAccepted = 0;
  public handshakesProvisional = 0;
  public rejectedImeis = 0;
  public protocolErrors = 0;
  public packetsReceived = 0;
  public recordsPersisted = 0;
  public codec12Packets = 0;
  public crcWarnings = 0;
  public crcErrors = 0;
  public quarantinedPackets = 0;
  public autoRegisteredDevices = 0;
  public queueEnqueueFailures = 0;
  public futureTimestampSkipped = 0;

  snapshot(): IngestorMetricsSnapshot {
    return {
      startedAt: new Date(this.startedAtMs).toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      activeConnections: this.activeConnections,
      handshakesAccepted: this.handshakesAccepted,
      handshakesProvisional: this.handshakesProvisional,
      rejectedImeis: this.rejectedImeis,
      protocolErrors: this.protocolErrors,
      packetsReceived: this.packetsReceived,
      recordsPersisted: this.recordsPersisted,
      codec12Packets: this.codec12Packets,
      crcWarnings: this.crcWarnings,
      crcErrors: this.crcErrors,
      quarantinedPackets: this.quarantinedPackets,
      autoRegisteredDevices: this.autoRegisteredDevices,
      queueEnqueueFailures: this.queueEnqueueFailures,
      futureTimestampSkipped: this.futureTimestampSkipped,
    };
  }
}

export function logJson(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: "telemetry-ingestor",
    event,
    ...fields,
  });
  if (level === "error") {
    console.error(payload);
  } else if (level === "warn") {
    console.warn(payload);
  } else {
    console.log(payload);
  }
}
