import { describe, expect, it } from "vitest";
import {
  decodePolyline,
  encodePolyline,
  hashPassword,
  segmentTrips,
  verifyPassword,
} from "@vantx/database";
import { computeVehicleLiveStatus } from "../vehicles/vehicles.status";

describe("VantX API domain utilities", () => {
  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("VantX-Panama-2026!");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("VantX-Panama-2026!", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("computes live vehicle status accurately including NTP rollover resilience", () => {
    const now = Date.parse("2026-12-04T01:30:00Z");

    expect(
      computeVehicleLiveStatus(
        {
          lastRecordedAt: new Date("2026-12-04T01:29:50Z"),
          lastReceivedAt: new Date("2026-12-04T01:29:52Z"),
          gpsSpeed: 42,
          ignition: true,
          movement: true,
        },
        null,
        now,
      ),
    ).toBe("MOVING");

    expect(
      computeVehicleLiveStatus(
        {
          lastRecordedAt: new Date("2026-12-04T01:29:50Z"),
          lastReceivedAt: new Date("2026-12-04T01:29:52Z"),
          gpsSpeed: 0,
          ignition: true,
          movement: false,
        },
        null,
        now,
      ),
    ).toBe("IDLING");

    // FMC650 future-skewed recordedAt, fresh lastReceivedAt -> STOPPED (not OFFLINE)
    expect(
      computeVehicleLiveStatus(
        {
          lastRecordedAt: new Date("2036-02-07T07:28:16Z"),
          lastReceivedAt: new Date("2026-12-04T01:28:00Z"),
          gpsSpeed: 0,
          ignition: false,
          movement: false,
        },
        null,
        now,
      ),
    ).toBe("STOPPED");

    // Stale > 15 min -> OFFLINE
    expect(
      computeVehicleLiveStatus(
        {
          lastRecordedAt: new Date("2026-12-04T01:00:00Z"),
          lastReceivedAt: new Date("2026-12-04T01:00:00Z"),
          gpsSpeed: 50,
          ignition: true,
          movement: true,
        },
        null,
        now,
      ),
    ).toBe("OFFLINE");
  });

  it("round-trips encoded polylines accurately", () => {
    const coords = [
      { lat: 9.0218, lng: -79.5032 },
      { lat: 9.0315, lng: -79.4911 },
      { lat: 9.045, lng: -79.475 },
    ];
    const encoded = encodePolyline(coords);
    const decoded = decodePolyline(encoded);
    expect(decoded.length).toBe(coords.length);
    for (let i = 0; i < coords.length; i++) {
      expect(decoded[i].lat).toBeCloseTo(coords[i].lat, 4);
      expect(decoded[i].lng).toBeCloseTo(coords[i].lng, 4);
    }
  });

  it("segments trips cleanly and filters future-skewed NTP rollover points", () => {
    const base = Date.parse("2026-12-04T00:00:00Z");
    const points = [
      // Trip 1: 4 points moving north-east in Panama City
      { recordedAt: new Date(base), latitude: 9.0, longitude: -79.5, gpsSpeed: 30, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 60_000), latitude: 9.005, longitude: -79.495, gpsSpeed: 40, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 120_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 45, satellites: 10, ignition: true },
      // Ignition off for 4 minutes -> closes Trip 1
      { recordedAt: new Date(base + 180_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 0, satellites: 10, ignition: false },
      { recordedAt: new Date(base + 420_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 0, satellites: 10, ignition: false },
      // Corrupt 2036 timestamp -> must be ignored
      { recordedAt: new Date("2036-02-07T07:28:16Z"), latitude: 9.58, longitude: -79.47, gpsSpeed: 20, satellites: 10, ignition: true },
    ];

    const trips = segmentTrips(points, { nowMs: base + 600_000 });
    expect(trips.length).toBe(1);
    expect(trips[0].isOngoing).toBe(false);
    expect(trips[0].maxSpeedKmh).toBe(45);
    expect(trips[0].distanceKm).toBeGreaterThan(1.0);
    expect(trips[0].encodedPolyline.length).toBeGreaterThan(4);
  });

  it("splits trips cleanly across Teltonika sleep gaps and ignores 2022 cold-start timestamps", () => {
    const base = Date.parse("2026-12-04T00:00:00Z");
    const points = [
      // Corrupt 2022 cold-start timestamp -> must be ignored
      { recordedAt: new Date("2022-01-01T00:00:05Z"), latitude: 9.58, longitude: -79.47, gpsSpeed: 0, satellites: 8, ignition: true },
      // Trip 1
      { recordedAt: new Date(base), latitude: 9.0, longitude: -79.5, gpsSpeed: 35, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 120_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 40, satellites: 10, ignition: true },
      // Single ignition=false packet followed by 8 minutes of silence (sleep mode, < 15 min)
      { recordedAt: new Date(base + 180_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 0, satellites: 10, ignition: false },
      // Trip 2 starts 8 minutes later
      { recordedAt: new Date(base + 660_000), latitude: 9.01, longitude: -79.49, gpsSpeed: 30, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 780_000), latitude: 9.02, longitude: -79.48, gpsSpeed: 42, satellites: 10, ignition: true },
    ];

    const trips = segmentTrips(points, { nowMs: base + 2_000_000 });
    expect(trips.length).toBe(2);
    expect(trips[0].startedAt.getTime()).toBe(base);
    expect(trips[1].startedAt.getTime()).toBe(base + 660_000);
  });

  it("preserves stationary HEAVY_EQUIPMENT work sessions (e.g. Come Coco digging)", () => {
    const base = Date.parse("2026-12-03T13:00:00Z");
    const points = [
      { recordedAt: new Date(base), latitude: 9.5821, longitude: -79.4742, gpsSpeed: 0, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 600_000), latitude: 9.58215, longitude: -79.47422, gpsSpeed: 1, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 1_800_000), latitude: 9.58212, longitude: -79.47419, gpsSpeed: 0, satellites: 10, ignition: true },
      { recordedAt: new Date(base + 2_700_000), latitude: 9.5821, longitude: -79.4742, gpsSpeed: 0, satellites: 10, ignition: false },
    ];

    // Road mode discards stationary 0 km session
    expect(
      segmentTrips(points, { nowMs: base + 4_000_000, allowStationarySessions: false }).length,
    ).toBe(0);

    // Heavy equipment mode keeps the 45-min ignition-ON work session
    const sessions = segmentTrips(points, {
      nowMs: base + 4_000_000,
      allowStationarySessions: true,
    });
    expect(sessions.length).toBe(1);
    expect(sessions[0].durationSeconds).toBe(2700);
    expect(sessions[0].distanceKm).toBeLessThan(0.05);
  });
});
