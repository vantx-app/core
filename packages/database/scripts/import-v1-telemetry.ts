/**
 * Idempotent historical data importer: EC2 v1 (restored into schema `legacy_v1`) -> VantX v2.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." npx ts-node scripts/import-v1-telemetry.ts
 *
 * Optional env:
 *   LEGACY_SCHEMA=legacy_v1 (default)
 *   BATCH_SIZE=5000 (default)
 *
 * What it preserves:
 *   1. legacy_v1."Device" (+ Vehicle alias/category) -> public.hardware_devices
 *   2. legacy_v1."TelemetryLog" (WHERE rawIoData IS NOT NULL) -> public.raw_telemetry_records
 *   3. legacy_v1."TelemetryLog" (WHERE rawIoData IS NULL) -> public.legacy_v1_telemetry
 *   4. legacy_v1."MapLink" -> public.map_links
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const LEGACY_SCHEMA = process.env.LEGACY_SCHEMA || "legacy_v1";

function assertSafeSchemaName(name: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid LEGACY_SCHEMA name: ${name}`);
  }
}

async function main() {
  assertSafeSchemaName(LEGACY_SCHEMA);
  console.log(`[import-v1] Starting idempotent import from schema "${LEGACY_SCHEMA}"...`);

  // 1. Import Hardware Devices (mapped from v1 Device + Vehicle + SimCard)
  const importedDevices = await prisma.$executeRawUnsafe(`
    INSERT INTO public.hardware_devices (
      id, imei, model, label, category, status, ownership_status,
      detected_vin, sim_iccid, sim_phone, firmware, last_seen_at, created_at, updated_at
    )
    SELECT
      d.id,
      d.imei,
      (d.model::text)::"DeviceModel",
      COALESCE(v.alias, v."plateNumber"),
      CASE v.category::text
        WHEN 'MACHINERY' THEN 'HEAVY_EQUIPMENT'::"DeviceAssetCategory"
        WHEN 'PASSENGER' THEN 'SEDAN'::"DeviceAssetCategory"
        WHEN 'HEAVY_DUTY' THEN 'BOX_TRUCK'::"DeviceAssetCategory"
        WHEN 'LIGHT_COMMERCIAL' THEN 'BOX_TRUCK'::"DeviceAssetCategory"
        ELSE 'OTHER'::"DeviceAssetCategory"
      END,
      'ACTIVE'::"HardwareDeviceStatus",
      'VANTX_OWNED'::"HardwareOwnershipStatus",
      v.vin,
      s.iccid,
      s."phoneNumber",
      d.firmware,
      d."lastSeen",
      COALESCE(d."createdAt", NOW()),
      NOW()
    FROM "${LEGACY_SCHEMA}"."Device" d
    LEFT JOIN "${LEGACY_SCHEMA}"."Vehicle" v ON v.id = d."vehicleId"
    LEFT JOIN "${LEGACY_SCHEMA}"."SimCard" s ON s.id = d."simCardId"
    ON CONFLICT (imei) DO NOTHING;
  `);
  console.log(`[import-v1] hardware_devices inserted: ${importedDevices}`);

  // 2. Import recent TelemetryLog rows that HAVE rawIoData into pure raw_telemetry_records
  const importedRaw = await prisma.$executeRawUnsafe(`
    INSERT INTO public.raw_telemetry_records (
      imei, recorded_at, record_hash, received_at, codec_id, priority,
      latitude, longitude, altitude, angle, satellites, gps_speed,
      event_id, io_data, source
    )
    SELECT
      d.imei,
      t."timestamp",
      SUBSTRING(md5(t.id::text || ':' || t."timestamp"::text || ':' || t."rawIoData"::text), 1, 16),
      t."timestamp",
      142,
      0,
      COALESCE(t."rawLatitude", t.latitude),
      COALESCE(t."rawLongitude", t.longitude),
      COALESCE(t.altitude, 0),
      COALESCE(t.angle, 0),
      COALESCE(t.satellites, 0),
      COALESCE(t."gpsSpeed", t.speed, 0),
      COALESCE(t."eventId", 0),
      t."rawIoData",
      'V1_IMPORT'
    FROM "${LEGACY_SCHEMA}"."TelemetryLog" t
    INNER JOIN "${LEGACY_SCHEMA}"."Device" d ON d."vehicleId" = t."vehicleId"
    WHERE t."rawIoData" IS NOT NULL
    ON CONFLICT (imei, recorded_at, record_hash) DO NOTHING;
  `);
  console.log(`[import-v1] raw_telemetry_records (with rawIoData) inserted: ${importedRaw}`);

  // 3. Import older TelemetryLog rows (WITHOUT rawIoData) into separate legacy_v1_telemetry archive
  const importedLegacy = await prisma.$executeRawUnsafe(`
    INSERT INTO public.legacy_v1_telemetry (
      id, imei, recorded_at, latitude, longitude, altitude, angle, satellites,
      speed, gps_speed, rpm, engine_load, coolant_temp, power_supply,
      ignition, movement, unplugged, odometer, engine_hours, fuel_level,
      fuel_rate, accel_x, accel_y, accel_z, event_id, extra_metrics
    )
    SELECT
      t.id,
      d.imei,
      t."timestamp",
      COALESCE(t."rawLatitude", t.latitude),
      COALESCE(t."rawLongitude", t.longitude),
      t.altitude,
      COALESCE(t.angle, 0),
      t.satellites,
      COALESCE(t.speed, 0),
      COALESCE(t."gpsSpeed", 0),
      t.rpm,
      t."engineLoad",
      t."coolantTemp",
      t."powerSupply",
      COALESCE(t.ignition, false),
      COALESCE(t.movement, false),
      COALESCE(t.unplugged, false),
      t.odometer,
      t."engineHours",
      t."fuelLevel",
      t."fuelRate",
      t."accelX",
      t."accelY",
      t."accelZ",
      t."eventId",
      jsonb_strip_nulls(jsonb_build_object(
        'maf', t.maf,
        'throttlePosition', t."throttlePosition",
        'intakeAirTemp', t."intakeAirTemp",
        'intakeMap', t."intakeMap",
        'ambientAirTemp', t."ambientAirTemp",
        'barometricPressure', t."barometricPressure",
        'oilTemp', t."oilTemp",
        'fuelPressure', t."fuelPressure",
        'shortFuelTrim', t."shortFuelTrim",
        'vehicleWeight', t."vehicleWeight",
        'fuelLevelLiters', t."fuelLevelLiters",
        'fuelConsumption', t."fuelConsumption",
        'dtcCount', t."dtcCount",
        'faultCodes', t."faultCodes",
        'vin', t.vin,
        'harshAcceleration', t."harshAcceleration",
        'harshBraking', t."harshBraking",
        'harshCornering', t."harshCornering",
        'extra', t.extra
      ))
    FROM "${LEGACY_SCHEMA}"."TelemetryLog" t
    INNER JOIN "${LEGACY_SCHEMA}"."Device" d ON d."vehicleId" = t."vehicleId"
    WHERE t."rawIoData" IS NULL
    ON CONFLICT (id, recorded_at) DO NOTHING;
  `);
  console.log(`[import-v1] legacy_v1_telemetry (pre-rawIoData) inserted: ${importedLegacy}`);

  // 4. Import curated Panama MapLink rows
  const importedMapLinks = await prisma.$executeRawUnsafe(`
    INSERT INTO public.map_links (
      link_id, functional_class, speed_limit, geometry,
      min_lat, max_lat, min_lng, max_lng,
      is_bidirectional, is_verified, created_at, updated_at
    )
    SELECT
      "linkId", "functionalClass", "speedLimit", geometry,
      "minLat", "maxLat", "minLng", "maxLng",
      "isBidirectional", "isVerified", "createdAt", "updatedAt"
    FROM "${LEGACY_SCHEMA}"."MapLink"
    ON CONFLICT (link_id) DO NOTHING;
  `);
  console.log(`[import-v1] map_links inserted: ${importedMapLinks}`);

  // Verification counts
  const [counts] = await prisma.$queryRawUnsafe<
    Array<{
      devices: bigint;
      raw_records: bigint;
      legacy_records: bigint;
      map_links: bigint;
    }>
  >(`
    SELECT
      (SELECT COUNT(*) FROM public.hardware_devices) AS devices,
      (SELECT COUNT(*) FROM public.raw_telemetry_records) AS raw_records,
      (SELECT COUNT(*) FROM public.legacy_v1_telemetry) AS legacy_records,
      (SELECT COUNT(*) FROM public.map_links) AS map_links;
  `);

  console.log("[import-v1] Complete! Current v2 table totals:", {
    devices: Number(counts.devices),
    rawRecords: Number(counts.raw_records),
    legacyRecords: Number(counts.legacy_records),
    mapLinks: Number(counts.map_links),
  });
}

main()
  .catch((err) => {
    console.error("[import-v1] Import failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
