-- Add SEMI_TRUCK to DeviceAssetCategory
ALTER TYPE "DeviceAssetCategory" ADD VALUE IF NOT EXISTS 'SEMI_TRUCK';

-- CreateEnums
CREATE TYPE "BusinessBranch" AS ENUM ('ASSET_TRACKING', 'FREIGHT_BROKERAGE');
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'ORG_ADMIN', 'ORG_VIEWER');
CREATE TYPE "VehicleStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');
CREATE TYPE "TrackingLinkBranch" AS ENUM ('ASSET_TRACKING', 'FREIGHT_LOAD');
CREATE TYPE "TripStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateTable: organizations
CREATE TABLE "organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "enabled_branches" "BusinessBranch"[] NOT NULL DEFAULT ARRAY['ASSET_TRACKING']::"BusinessBranch"[],
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");
CREATE INDEX "organizations_status_idx" ON "organizations"("status");

-- CreateTable: users
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(160) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'ORG_ADMIN',
    "org_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE INDEX "users_org_id_idx" ON "users"("org_id");

ALTER TABLE "users"
    ADD CONSTRAINT "users_org_id_fkey"
    FOREIGN KEY ("org_id") REFERENCES "organizations"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: vehicles
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "alias" VARCHAR(120) NOT NULL,
    "plate_number" VARCHAR(32),
    "vin" VARCHAR(64),
    "make" VARCHAR(64),
    "model" VARCHAR(64),
    "year" SMALLINT,
    "category" "DeviceAssetCategory" NOT NULL DEFAULT 'OTHER',
    "status" "VehicleStatus" NOT NULL DEFAULT 'ACTIVE',
    "device_imei" VARCHAR(20),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vehicles_device_imei_key" ON "vehicles"("device_imei");
CREATE INDEX "vehicles_org_id_status_idx" ON "vehicles"("org_id", "status");

ALTER TABLE "vehicles"
    ADD CONSTRAINT "vehicles_org_id_fkey"
    FOREIGN KEY ("org_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "vehicles"
    ADD CONSTRAINT "vehicles_device_imei_fkey"
    FOREIGN KEY ("device_imei") REFERENCES "hardware_devices"("imei")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: tracking_share_links
CREATE TABLE "tracking_share_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "recipient_name" VARCHAR(120),
    "notes" TEXT,
    "branch" "TrackingLinkBranch" NOT NULL DEFAULT 'ASSET_TRACKING',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "expires_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_share_links_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tracking_share_links_vehicle_id_is_active_idx" ON "tracking_share_links"("vehicle_id", "is_active");
CREATE INDEX "tracking_share_links_id_is_active_idx" ON "tracking_share_links"("id", "is_active");

ALTER TABLE "tracking_share_links"
    ADD CONSTRAINT "tracking_share_links_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tracking_share_links"
    ADD CONSTRAINT "tracking_share_links_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: trips
CREATE TABLE "trips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "imei" VARCHAR(20) NOT NULL,
    "status" "TripStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "started_at" TIMESTAMPTZ NOT NULL,
    "ended_at" TIMESTAMPTZ,
    "start_lat" DOUBLE PRECISION NOT NULL,
    "start_lng" DOUBLE PRECISION NOT NULL,
    "end_lat" DOUBLE PRECISION,
    "end_lng" DOUBLE PRECISION,
    "distance_km" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "max_speed_kmh" SMALLINT NOT NULL DEFAULT 0,
    "avg_speed_kmh" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "idle_seconds" INTEGER NOT NULL DEFAULT 0,
    "point_count" INTEGER NOT NULL DEFAULT 0,
    "encoded_polyline" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "trips_imei_started_at_key" ON "trips"("imei", "started_at");
CREATE INDEX "trips_vehicle_id_started_at_idx" ON "trips"("vehicle_id", "started_at" DESC);
CREATE INDEX "trips_imei_status_idx" ON "trips"("imei", "status");

ALTER TABLE "trips"
    ADD CONSTRAINT "trips_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
