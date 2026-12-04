import { Injectable, NotFoundException } from "@nestjs/common";
import { DeviceAssetCategory, HardwareDeviceStatus } from "@vantx/database";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class HardwareService {
  constructor(private readonly prisma: PrismaService) {}

  async listDevices() {
    const devices = await this.prisma.hardwareDevice.findMany({
      orderBy: [{ lastSeenAt: "desc" }, { createdAt: "desc" }],
      include: {
        liveState: true,
        vehicle: {
          select: {
            id: true,
            alias: true,
            plateNumber: true,
            orgId: true,
            organization: { select: { id: true, name: true } },
          },
        },
      },
    });

    const nowMs = Date.now();
    return devices.map((d) => {
      const live = d.liveState;
      const lastSeenSecondsAgo = d.lastSeenAt
        ? Math.max(0, Math.floor((nowMs - d.lastSeenAt.getTime()) / 1000))
        : null;
      const hasGpsFix = Boolean(
        live &&
          live.satellites >= 4 &&
          (live.latitude !== 0 || live.longitude !== 0),
      );
      const powerOk = Boolean(
        live?.externalVoltageMv != null && live.externalVoltageMv >= 11500,
      );

      return {
        id: d.id,
        imei: d.imei,
        model: d.model,
        label: d.label,
        category: d.category,
        status: d.status,
        detectedVin: d.detectedVin,
        simIccid: d.simIccid,
        lastSeenAt: d.lastSeenAt,
        lastSeenSecondsAgo,
        assignedVehicle: d.vehicle,
        readiness: {
          connected: lastSeenSecondsAgo !== null && lastSeenSecondsAgo < 300,
          hasGpsFix,
          powerOk,
          satellites: live?.satellites ?? 0,
          externalVoltageMv: live?.externalVoltageMv ?? null,
          ignition: live?.ignition ?? null,
          movement: live?.movement ?? null,
          unplugged: live?.unplugged ?? null,
          gpsSpeed: live?.gpsSpeed ?? null,
          latitude: live?.latitude ?? null,
          longitude: live?.longitude ?? null,
          lastRecordedAt: live?.lastRecordedAt ?? null,
        },
      };
    });
  }

  async updateDevice(
    imei: string,
    input: {
      status?: HardwareDeviceStatus;
      label?: string | null;
      category?: DeviceAssetCategory;
      notes?: string | null;
    },
  ) {
    const exists = await this.prisma.hardwareDevice.findUnique({ where: { imei } });
    if (!exists) throw new NotFoundException("Dispositivo no encontrado");

    return this.prisma.hardwareDevice.update({
      where: { imei },
      data: {
        status: input.status,
        label: input.label !== undefined ? input.label : undefined,
        category: input.category,
        notes: input.notes !== undefined ? input.notes : undefined,
      },
    });
  }
}
