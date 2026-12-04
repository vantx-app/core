export type VehicleLiveStatus = "MOVING" | "IDLING" | "STOPPED" | "OFFLINE";

export interface LiveStateLike {
  lastRecordedAt: Date | string | null;
  lastReceivedAt?: Date | string | null;
  gpsSpeed: number;
  ignition: boolean | null;
  movement: boolean | null;
}

const OFFLINE_THRESHOLD_MS = 15 * 60 * 1000;

export function computeVehicleLiveStatus(
  live: LiveStateLike | null | undefined,
  lastSeenAt?: Date | string | null,
  nowMs = Date.now(),
): VehicleLiveStatus {
  if (!live) return "OFFLINE";

  // Prefer lastReceivedAt or lastSeenAt for connectivity freshness so NTP-rollover timestamps
  // (like FMC650 2036-02-07) still reflect accurate online/offline state.
  const refRaw = live.lastReceivedAt ?? lastSeenAt ?? live.lastRecordedAt;
  if (!refRaw) return "OFFLINE";
  const refMs =
    typeof refRaw === "string" ? Date.parse(refRaw) : refRaw.getTime();
  if (!Number.isFinite(refMs) || nowMs - refMs > OFFLINE_THRESHOLD_MS) {
    return "OFFLINE";
  }

  if (live.gpsSpeed > 3) return "MOVING";
  if (live.ignition === true) return "IDLING";
  if (live.movement === true && live.gpsSpeed > 1) return "MOVING";
  return "STOPPED";
}
