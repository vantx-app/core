/**
 * Idempotent seed script for VantX v2 Fleet & Asset Tracking organizations,
 * initial 8 active vehicles, legacy Soluto public tracking link, and SUPER_ADMIN user.
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." ADMIN_EMAIL="admin@vantx.app" ADMIN_PASSWORD="..." \
 *     npm --workspace=@vantx/database run seed:fleet
 */
import {
  BusinessBranch,
  DeviceAssetCategory,
  OrganizationStatus,
  PrismaClient,
  TrackingLinkBranch,
  UserRole,
  VehicleStatus,
} from "@prisma/client";
import { hashPassword } from "../src/password";

const prisma = new PrismaClient();

export const SOLUTO_LEGACY_TRACKING_LINK_ID =
  "5ffae2c4-2c9f-4144-b3e1-5138e35b6226";

interface SeedOrgConfig {
  slug: string;
  name: string;
  branches: BusinessBranch[];
  vehicles: Array<{
    imei: string;
    alias: string;
    category: DeviceAssetCategory;
  }>;
}

const INITIAL_ORGS: SeedOrgConfig[] = [
  {
    slug: "familia",
    name: "Familia",
    branches: [BusinessBranch.ASSET_TRACKING],
    vehicles: [
      { imei: "860693088550497", alias: "Soluto", category: DeviceAssetCategory.SEDAN },
      { imei: "865124072504261", alias: "CS75", category: DeviceAssetCategory.SEDAN },
      { imei: "865124071453916", alias: "CS55", category: DeviceAssetCategory.SEDAN },
      { imei: "865124072554068", alias: "CS75 Plus", category: DeviceAssetCategory.SEDAN },
    ],
  },
  {
    slug: "el-pebe",
    name: "El Pebe",
    branches: [BusinessBranch.ASSET_TRACKING],
    vehicles: [
      { imei: "865124072503008", alias: "El pebe", category: DeviceAssetCategory.SEDAN },
    ],
  },
  {
    slug: "come-coco",
    name: "Come Coco",
    branches: [BusinessBranch.ASSET_TRACKING],
    vehicles: [
      {
        imei: "865124070921210",
        alias: "Come Coco",
        category: DeviceAssetCategory.HEAVY_EQUIPMENT,
      },
    ],
  },
  {
    slug: "versita",
    name: "Versita",
    branches: [BusinessBranch.ASSET_TRACKING],
    vehicles: [
      { imei: "868018072994695", alias: "Versita", category: DeviceAssetCategory.SEDAN },
    ],
  },
  {
    slug: "troka",
    name: "Troka",
    branches: [BusinessBranch.ASSET_TRACKING],
    vehicles: [
      { imei: "865124072470091", alias: "Troka", category: DeviceAssetCategory.SEDAN },
    ],
  },
];

async function main() {
  console.log("[seed-fleet] Starting idempotent Fleet & Asset Tracking seed...");

  // 1. Seed SUPER_ADMIN user if credentials are provided
  const adminEmail = (process.env.ADMIN_EMAIL || "admin@vantx.app")
    .trim()
    .toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD?.trim();
  const adminName = process.env.ADMIN_NAME?.trim() || "VantX Admin";

  let adminUserId: string | null = null;
  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  if (existingAdmin) {
    adminUserId = existingAdmin.id;
    if (adminPassword && process.env.RESET_ADMIN_PASSWORD === "true") {
      await prisma.user.update({
        where: { id: existingAdmin.id },
        data: { passwordHash: hashPassword(adminPassword), isActive: true },
      });
      console.log(`[seed-fleet] Updated password for SUPER_ADMIN ${adminEmail}`);
    } else {
      console.log(`[seed-fleet] SUPER_ADMIN already exists: ${adminEmail}`);
    }
  } else if (adminPassword) {
    const created = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: hashPassword(adminPassword),
        fullName: adminName,
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      },
    });
    adminUserId = created.id;
    console.log(`[seed-fleet] Created SUPER_ADMIN user: ${adminEmail}`);
  } else {
    console.warn(
      "[seed-fleet] ADMIN_PASSWORD not set — skipped creating initial SUPER_ADMIN user.",
    );
  }

  // 2. Upsert the 5 organizations and bind their vehicles to existing hardware_devices
  let solutoVehicleId: string | null = null;

  for (const orgCfg of INITIAL_ORGS) {
    const org = await prisma.organization.upsert({
      where: { slug: orgCfg.slug },
      update: {
        name: orgCfg.name,
      },
      create: {
        name: orgCfg.name,
        slug: orgCfg.slug,
        status: OrganizationStatus.ACTIVE,
        enabledBranches: orgCfg.branches,
      },
    });

    for (const vCfg of orgCfg.vehicles) {
      const hw = await prisma.hardwareDevice.findUnique({
        where: { imei: vCfg.imei },
      });
      if (!hw) {
        console.warn(
          `[seed-fleet] HardwareDevice ${vCfg.imei} (${vCfg.alias}) not found — skipping vehicle bind.`,
        );
        continue;
      }

      const vehicle = await prisma.vehicle.upsert({
        where: { deviceImei: vCfg.imei },
        update: {
          orgId: org.id,
          alias: vCfg.alias,
          category: vCfg.category,
          vin: hw.detectedVin ?? undefined,
        },
        create: {
          orgId: org.id,
          alias: vCfg.alias,
          category: vCfg.category,
          status: VehicleStatus.ACTIVE,
          deviceImei: vCfg.imei,
          vin: hw.detectedVin ?? undefined,
        },
      });

      if (vCfg.imei === "860693088550497") {
        solutoVehicleId = vehicle.id;
      }

      console.log(
        `[seed-fleet] Org "${org.name}" -> Vehicle "${vehicle.alias}" (IMEI ${vCfg.imei})`,
      );
    }
  }

  // 3. Preserve exact legacy public tracking link for Soluto
  if (solutoVehicleId) {
    await prisma.trackingShareLink.upsert({
      where: { id: SOLUTO_LEGACY_TRACKING_LINK_ID },
      update: {
        vehicleId: solutoVehicleId,
        isActive: true,
        revokedAt: null,
      },
      create: {
        id: SOLUTO_LEGACY_TRACKING_LINK_ID,
        vehicleId: solutoVehicleId,
        recipientName: "Propietarios Soluto",
        notes: "Enlace heredado de VantX v1 restaurado en v2",
        branch: TrackingLinkBranch.ASSET_TRACKING,
        isActive: true,
        expiresAt: null,
        createdByUserId: adminUserId,
      },
    });
    console.log(
      `[seed-fleet] Restored legacy tracking link ${SOLUTO_LEGACY_TRACKING_LINK_ID} -> Soluto`,
    );
  }

  console.log("[seed-fleet] Done.");
}

main()
  .catch((err) => {
    console.error("[seed-fleet] Error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
