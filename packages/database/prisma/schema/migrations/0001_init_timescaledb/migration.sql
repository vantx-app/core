-- Enable TimescaleDB extension (no-op if already installed)
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- CreateEnums
CREATE TYPE "DeviceModel" AS ENUM ('FMC003', 'FMC150', 'FMC650', 'FMC650_FMS');
CREATE TYPE "DeviceAssetCategory" AS ENUM ('BOX_TRUCK', 'SEDAN', 'HEAVY_EQUIPMENT', 'OTHER');
CREATE TYPE "HardwareOwnershipStatus" AS ENUM ('VANTX_OWNED', 'PAYING_OFF', 'CARRIER_OWNED_LOCKED', 'RETURNED');
CREATE TYPE "HardwareDeviceStatus" AS ENUM ('ACTIVE', 'PENDING_REVIEW', 'SUSPENDED', 'DECOMMISSIONED');

-- CreateTable: hardware_devices
CREATE TABLE "hardware_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "imei" VARCHAR(20) NOT NULL,
    "model" "DeviceModel" NOT NULL DEFAULT 'FMC003',
    "label" VARCHAR(120),
    "category" "DeviceAssetCategory" NOT NULL DEFAULT 'OTHER',
    "status" "HardwareDeviceStatus" NOT NULL DEFAULT 'ACTIVE',
    "ownership_status" "HardwareOwnershipStatus" NOT NULL DEFAULT 'VANTX_OWNED',
    "detected_vin" VARCHAR(64),
    "sim_iccid" VARCHAR(32),
    "sim_phone" VARCHAR(32),
    "firmware" VARCHAR(64),
    "last_seen_at" TIMESTAMPTZ,
    "last_remote_ip" VARCHAR(64),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hardware_devices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hardware_devices_imei_key" ON "hardware_devices"("imei");
CREATE INDEX "hardware_devices_status_idx" ON "hardware_devices"("status");

-- CreateTable: device_live_states
CREATE TABLE "device_live_states" (
    "imei" VARCHAR(20) NOT NULL,
    "last_recorded_at" TIMESTAMPTZ NOT NULL,
    "last_received_at" TIMESTAMPTZ NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "altitude" SMALLINT NOT NULL,
    "angle" SMALLINT NOT NULL,
    "gps_speed" SMALLINT NOT NULL,
    "satellites" SMALLINT NOT NULL DEFAULT 0,
    "ignition" BOOLEAN,
    "movement" BOOLEAN,
    "unplugged" BOOLEAN,
    "external_voltage_mv" INTEGER,
    "has_obd_or_can_io" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_live_states_pkey" PRIMARY KEY ("imei"),
    CONSTRAINT "device_live_states_imei_fkey" FOREIGN KEY ("imei") REFERENCES "hardware_devices"("imei") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable: raw_telemetry_records (TimescaleDB Hypertable)
CREATE TABLE "raw_telemetry_records" (
    "imei" VARCHAR(20) NOT NULL,
    "recorded_at" TIMESTAMPTZ NOT NULL,
    "record_hash" VARCHAR(16) NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "codec_id" SMALLINT NOT NULL,
    "priority" SMALLINT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "altitude" SMALLINT NOT NULL,
    "angle" SMALLINT NOT NULL,
    "satellites" SMALLINT NOT NULL,
    "gps_speed" SMALLINT NOT NULL,
    "event_id" INTEGER NOT NULL DEFAULT 0,
    "io_data" JSONB NOT NULL,
    "source" VARCHAR(24) NOT NULL DEFAULT 'TCP_LIVE',

    CONSTRAINT "raw_telemetry_records_pkey" PRIMARY KEY ("imei", "recorded_at", "record_hash")
);

CREATE INDEX "raw_telemetry_records_recorded_at_idx" ON "raw_telemetry_records"("recorded_at" DESC);

-- Convert raw_telemetry_records into a TimescaleDB hypertable (7-day chunks)
SELECT create_hypertable(
    'raw_telemetry_records',
    'recorded_at',
    chunk_time_interval => INTERVAL '7 days',
    if_not_exists => TRUE
);

-- Enable columnar compression on chunks older than 7 days (~80-90% disk savings)
ALTER TABLE "raw_telemetry_records" SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'imei',
    timescaledb.compress_orderby = 'recorded_at DESC'
);
SELECT add_compression_policy('raw_telemetry_records', INTERVAL '7 days', if_not_exists => TRUE);

-- CreateTable: raw_packet_quarantine
CREATE TABLE "raw_packet_quarantine" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "imei" VARCHAR(32),
    "remote_ip" VARCHAR(64),
    "reason" VARCHAR(64) NOT NULL,
    "detail" TEXT,
    "payload_hex" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_packet_quarantine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "raw_packet_quarantine_received_at_idx" ON "raw_packet_quarantine"("received_at" DESC);
CREATE INDEX "raw_packet_quarantine_imei_idx" ON "raw_packet_quarantine"("imei");

-- CreateTable: legacy_v1_telemetry (Archive for pre-rawIoData EC2 records)
CREATE TABLE "legacy_v1_telemetry" (
    "id" UUID NOT NULL,
    "imei" VARCHAR(20) NOT NULL,
    "recorded_at" TIMESTAMPTZ NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "altitude" SMALLINT,
    "angle" SMALLINT NOT NULL DEFAULT 0,
    "satellites" SMALLINT,
    "speed" SMALLINT NOT NULL DEFAULT 0,
    "gps_speed" SMALLINT NOT NULL DEFAULT 0,
    "rpm" SMALLINT,
    "engine_load" SMALLINT,
    "coolant_temp" SMALLINT,
    "power_supply" DOUBLE PRECISION,
    "ignition" BOOLEAN NOT NULL DEFAULT false,
    "movement" BOOLEAN NOT NULL DEFAULT false,
    "unplugged" BOOLEAN NOT NULL DEFAULT false,
    "odometer" DOUBLE PRECISION,
    "engine_hours" DOUBLE PRECISION,
    "fuel_level" DOUBLE PRECISION,
    "fuel_rate" DOUBLE PRECISION,
    "accel_x" DOUBLE PRECISION,
    "accel_y" DOUBLE PRECISION,
    "accel_z" DOUBLE PRECISION,
    "event_id" INTEGER,
    "extra_metrics" JSONB,

    CONSTRAINT "legacy_v1_telemetry_pkey" PRIMARY KEY ("id", "recorded_at")
);

CREATE INDEX "legacy_v1_telemetry_imei_recorded_at_idx" ON "legacy_v1_telemetry"("imei", "recorded_at" DESC);

SELECT create_hypertable(
    'legacy_v1_telemetry',
    'recorded_at',
    chunk_time_interval => INTERVAL '30 days',
    if_not_exists => TRUE
);

-- CreateTable: map_links (Preserved curated Panama road segments & speed limits)
CREATE TABLE "map_links" (
    "link_id" TEXT NOT NULL,
    "functional_class" INTEGER NOT NULL,
    "speed_limit" INTEGER NOT NULL,
    "geometry" TEXT NOT NULL,
    "min_lat" DOUBLE PRECISION NOT NULL,
    "max_lat" DOUBLE PRECISION NOT NULL,
    "min_lng" DOUBLE PRECISION NOT NULL,
    "max_lng" DOUBLE PRECISION NOT NULL,
    "is_bidirectional" BOOLEAN NOT NULL DEFAULT true,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "map_links_pkey" PRIMARY KEY ("link_id")
);
