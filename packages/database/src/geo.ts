export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371.0088;
export const DEFAULT_MIN_VALID_TIMESTAMP_MS = Date.parse(
  "2025-01-01T00:00:00Z",
);

export function isValidCoordinate(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function perpendicularDistanceDeg(
  p: GeoPoint,
  start: GeoPoint,
  end: GeoPoint,
): number {
  const dx = end.lng - start.lng;
  const dy = end.lat - start.lat;
  if (dx === 0 && dy === 0) {
    return Math.hypot(p.lng - start.lng, p.lat - start.lat);
  }
  const t =
    ((p.lng - start.lng) * dx + (p.lat - start.lat) * dy) /
    (dx * dx + dy * dy);
  const clamped = Math.max(0, Math.min(1, t));
  const projLng = start.lng + clamped * dx;
  const projLat = start.lat + clamped * dy;
  return Math.hypot(p.lng - projLng, p.lat - projLat);
}

/**
 * Douglas-Peucker polyline simplification (tolerance in degrees; ~0.0001 deg ≈ 11m).
 */
export function simplifyRoute(
  points: GeoPoint[],
  toleranceDeg = 0.00012,
  maxPoints = 600,
): GeoPoint[] {
  if (points.length <= 2) return points;

  const dp = (pts: GeoPoint[], tol: number): GeoPoint[] => {
    if (pts.length <= 2) return pts;
    let maxDist = 0;
    let index = 0;
    const first = pts[0];
    const last = pts[pts.length - 1];
    for (let i = 1; i < pts.length - 1; i++) {
      const dist = perpendicularDistanceDeg(pts[i], first, last);
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (maxDist > tol) {
      const left = dp(pts.slice(0, index + 1), tol);
      const right = dp(pts.slice(index), tol);
      return [...left.slice(0, -1), ...right];
    }
    return [first, last];
  };

  let tol = toleranceDeg;
  let simplified = dp(points, tol);
  while (simplified.length > maxPoints && tol < 0.01) {
    tol *= 1.8;
    simplified = dp(points, tol);
  }
  return simplified;
}

function encodeSignedNumber(num: number): string {
  let sgnNum = num << 1;
  if (num < 0) {
    sgnNum = ~sgnNum;
  }
  let encoded = "";
  while (sgnNum >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
    sgnNum >>= 5;
  }
  encoded += String.fromCharCode(sgnNum + 63);
  return encoded;
}

export function encodePolyline(points: GeoPoint[]): string {
  let prevLat = 0;
  let prevLng = 0;
  let out = "";
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lng = Math.round(p.lng * 1e5);
    out += encodeSignedNumber(lat - prevLat);
    out += encodeSignedNumber(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return out;
}

export function decodePolyline(encoded: string): GeoPoint[] {
  const points: GeoPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export interface TelemetryPointForTrip {
  recordedAt: Date;
  latitude: number;
  longitude: number;
  gpsSpeed: number;
  satellites: number;
  ignition: boolean | null;
}

export interface DetectedTrip {
  startedAt: Date;
  endedAt: Date;
  isOngoing: boolean;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  distanceKm: number;
  durationSeconds: number;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  idleSeconds: number;
  pointCount: number;
  encodedPolyline: string;
}

export interface TripSegmentationOptions {
  /** Minimum ignition-off gap (ms) to close a trip (default 3 min). */
  ignitionOffCloseMs?: number;
  /** Minimum stationary gap (ms) when ignition IO is absent (default 5 min). */
  stationaryCloseMs?: number;
  /** Reference time to determine if the last trip is still IN_PROGRESS. */
  nowMs?: number;
  /** Earliest valid timestamp (ms); filters cold-start 2022-01-01 anomalies. */
  minValidTimestampMs?: number;
  /** Minimum trip distance (km) or duration (s) to avoid micro-noise trips. */
  minDistanceKm?: number;
  minDurationSeconds?: number;
  /**
   * When true (HEAVY_EQUIPMENT such as John Deere 310J), preserves stationary
   * ignition-ON work sessions >= 120s even when distanceKm < 0.05 km.
   */
  allowStationarySessions?: boolean;
}

/**
 * Pure deterministic trip & heavy-equipment work-session segmentation from
 * time-ordered telemetry points. No Valhalla required — uses ignition IO when
 * present with clean GPS-speed fallback.
 */
export function segmentTrips(
  rawPoints: TelemetryPointForTrip[],
  options: TripSegmentationOptions = {},
): DetectedTrip[] {
  const ignitionOffCloseMs = options.ignitionOffCloseMs ?? 3 * 60 * 1000;
  const stationaryCloseMs = options.stationaryCloseMs ?? 5 * 60 * 1000;
  const nowMs = options.nowMs ?? Date.now();
  const minValidTimestampMs =
    options.minValidTimestampMs ?? DEFAULT_MIN_VALID_TIMESTAMP_MS;
  const minDistanceKm = options.minDistanceKm ?? 0.15;
  const minDurationSeconds = options.minDurationSeconds ?? 60;
  const allowStationarySessions = options.allowStationarySessions ?? false;
  const maxGapMs = allowStationarySessions ? 30 * 60 * 1000 : 15 * 60 * 1000;
  const maxAllowedFutureMs = nowMs + 5 * 60 * 1000;

  // Filter valid coordinates and reject both cold-start 2022 and NTP-rollover 2036 timestamps
  const valid = rawPoints
    .filter((p) => {
      const ts = p.recordedAt.getTime();
      return (
        isValidCoordinate(p.latitude, p.longitude) &&
        p.satellites >= 3 &&
        ts >= minValidTimestampMs &&
        ts <= maxAllowedFutureMs
      );
    })
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());

  if (valid.length < 2) return [];

  const trips: DetectedTrip[] = [];
  let activePoints: TelemetryPointForTrip[] = [];
  let stopCandidateSinceMs: number | null = null;
  let stopCandidateCloseMs = ignitionOffCloseMs;

  const finalizeTrip = (pts: TelemetryPointForTrip[], isOngoing: boolean) => {
    if (pts.length < 2) return;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const durationSeconds = Math.max(
      0,
      Math.round((last.recordedAt.getTime() - first.recordedAt.getTime()) / 1000),
    );

    let distanceKm = 0;
    let maxSpeedKmh = 0;
    let idleSeconds = 0;
    const routeCoords: GeoPoint[] = [{ lat: first.latitude, lng: first.longitude }];

    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      if (curr.gpsSpeed > maxSpeedKmh && curr.gpsSpeed <= 240) {
        maxSpeedKmh = curr.gpsSpeed;
      }
      if (i > 0) {
        const prev = pts[i - 1];
        const dtSec = Math.max(
          0,
          (curr.recordedAt.getTime() - prev.recordedAt.getTime()) / 1000,
        );
        const segKm = haversineKm(
          { lat: prev.latitude, lng: prev.longitude },
          { lat: curr.latitude, lng: curr.longitude },
        );
        // Reject impossible GPS teleport spikes (> 250 km/h implied speed)
        const impliedSpeedKmh = dtSec > 0 ? (segKm / dtSec) * 3600 : 0;
        if (segKm >= 0.015 && impliedSpeedKmh <= 250) {
          distanceKm += segKm;
          routeCoords.push({ lat: curr.latitude, lng: curr.longitude });
        } else if (curr.gpsSpeed <= 3 && (curr.ignition ?? true) && dtSec <= 300) {
          idleSeconds += Math.round(dtSec);
        }
      }
    }

    if (!isOngoing) {
      if (allowStationarySessions) {
        if (durationSeconds < 120) return;
      } else {
        if (distanceKm < 0.05) return;
        if (distanceKm < minDistanceKm && durationSeconds < minDurationSeconds) {
          return;
        }
      }
    }

    const avgSpeedKmh =
      durationSeconds > 0
        ? Number(((distanceKm / durationSeconds) * 3600).toFixed(1))
        : 0;
    const simplified = simplifyRoute(routeCoords);

    trips.push({
      startedAt: first.recordedAt,
      endedAt: last.recordedAt,
      isOngoing,
      startLat: first.latitude,
      startLng: first.longitude,
      endLat: last.latitude,
      endLng: last.longitude,
      distanceKm: Number(distanceKm.toFixed(2)),
      durationSeconds,
      maxSpeedKmh,
      avgSpeedKmh,
      idleSeconds,
      pointCount: pts.length,
      encodedPolyline: encodePolyline(simplified),
    });
  };

  for (const pt of valid) {
    const ts = pt.recordedAt.getTime();
    const isMoving = pt.gpsSpeed >= 5;
    const isActiveSignal =
      pt.ignition === true || (pt.ignition === null && isMoving);

    if (activePoints.length === 0) {
      if (isActiveSignal || isMoving) {
        activePoints = [pt];
        stopCandidateSinceMs = null;
      }
      continue;
    }

    const prev = activePoints[activePoints.length - 1];
    const gapMs = ts - prev.recordedAt.getTime();
    const closeThreshold =
      pt.ignition === false ? ignitionOffCloseMs : stationaryCloseMs;

    // Large telemetry silence closes the previous trip/session cleanly
    if (gapMs > maxGapMs) {
      finalizeTrip(activePoints, false);
      activePoints = isActiveSignal || isMoving ? [pt] : [];
      stopCandidateSinceMs = null;
      continue;
    }

    if (isActiveSignal || isMoving) {
      // Handle Teltonika sleep mode: single ignition=false packet followed by 4-14 min silence
      // before the next ignition=true packet -> split cleanly into two trips.
      if (
        stopCandidateSinceMs !== null &&
        ts - stopCandidateSinceMs >= stopCandidateCloseMs
      ) {
        finalizeTrip(activePoints, false);
        activePoints = [pt];
        stopCandidateSinceMs = null;
      } else {
        activePoints.push(pt);
        stopCandidateSinceMs = null;
      }
    } else {
      if (stopCandidateSinceMs === null) {
        stopCandidateSinceMs = ts;
        stopCandidateCloseMs = closeThreshold;
        activePoints.push(pt);
      } else if (ts - stopCandidateSinceMs >= closeThreshold) {
        finalizeTrip(activePoints, false);
        activePoints = [];
        stopCandidateSinceMs = null;
      } else {
        activePoints.push(pt);
      }
    }
  }

  if (activePoints.length >= 2) {
    const lastTs = activePoints[activePoints.length - 1].recordedAt.getTime();
    const isOngoing =
      nowMs - lastTs < stationaryCloseMs && stopCandidateSinceMs === null;
    finalizeTrip(activePoints, isOngoing);
  }

  return trips;
}
