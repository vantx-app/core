import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  DeviceAssetCategory,
  UserRole,
  VehicleStatus,
} from "@vantx/database";
import type { AuthUser } from "../auth/auth.types";
import { PrismaService } from "../prisma/prisma.service";
import { computeVehicleLiveStatus } from "./vehicles.status";

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  private assertOrgAccess(user: AuthUser, orgId: string): void {
    if (user.role === UserRole.SUPER_ADMIN) return;
    if (!user.orgId || user.orgId !== orgId) {
      throw new ForbiddenException("No tienes acceso a este vehículo");
    }
  }

  async listVehicles(user: AuthUser, filterOrgId?: string) {
    const where: any = {};
    if (user.role === UserRole.SUPER_ADMIN) {
      if (filterOrgId) where.orgId = filterOrgId;
    } else {
      if (!user.orgId) return [];
      where.orgId = user.orgId;
      where.status = { not: VehicleStatus.ARCHIVED };
    }

    const vehicles = await this.prisma.vehicle.findMany({
      where,
      orderBy: [{ organization: { name: "asc" } }, { alias: "asc" }],
      include: {
        organization: { select: { id: true, name: true, slug: true, status: true } },
        device: {
          include: { liveState: true },
        },
        _count: {
          select: {
            trackingLinks: { where: { isActive: true } },
          },
        },
      },
    });

    const nowMs = Date.now();
    return vehicles.map((v) => {
      const live = v.device?.liveState ?? null;
      const liveStatus = computeVehicleLiveStatus(
        live,
        v.device?.lastSeenAt,
        nowMs,
      );
      return {
        id: v.id,
        orgId: v.orgId,
        organizationName: v.organization.name,
        alias: v.alias,
        plateNumber: v.plateNumber,
        vin: v.vin ?? v.device?.detectedVin ?? null,
        make: v.make,
        model: v.model,
        year: v.year,
        category: v.category,
        status: v.status,
        deviceImei: v.deviceImei,
        deviceModel: v.device?.model ?? null,
        lastSeenAt: v.device?.lastSeenAt ?? null,
        activeTrackingLinks: v._count.trackingLinks,
        liveStatus,
        live: live
          ? {
              latitude: live.latitude,
              longitude: live.longitude,
              altitude: live.altitude,
              angle: live.angle,
              gpsSpeed: live.gpsSpeed,
              satellites: live.satellites,
              ignition: live.ignition,
              movement: live.movement,
              unplugged: live.unplugged,
              externalVoltageMv: live.externalVoltageMv,
              lastRecordedAt: live.lastRecordedAt,
              lastReceivedAt: live.lastReceivedAt,
            }
          : null,
      };
    });
  }

  async getVehicleById(user: AuthUser, id: string) {
    const v = await this.prisma.vehicle.findUnique({
      where: { id },
      include: {
        organization: { select: { id: true, name: true, slug: true, status: true } },
        device: { include: { liveState: true } },
        trackingLinks: {
          orderBy: { createdAt: "desc" },
          take: 25,
        },
      },
    });

    if (!v) throw new NotFoundException("Vehículo no encontrado");
    this.assertOrgAccess(user, v.orgId);

    const live = v.device?.liveState ?? null;
    const liveStatus = computeVehicleLiveStatus(live, v.device?.lastSeenAt);

    return {
      id: v.id,
      orgId: v.orgId,
      organizationName: v.organization.name,
      alias: v.alias,
      plateNumber: v.plateNumber,
      vin: v.vin ?? v.device?.detectedVin ?? null,
      make: v.make,
      model: v.model,
      year: v.year,
      category: v.category,
      status: v.status,
      notes: v.notes,
      deviceImei: v.deviceImei,
      device: v.device
        ? {
            imei: v.device.imei,
            model: v.device.model,
            status: v.device.status,
            firmware: v.device.firmware,
            detectedVin: v.device.detectedVin,
            lastSeenAt: v.device.lastSeenAt,
          }
        : null,
      liveStatus,
      live: live
        ? {
            latitude: live.latitude,
            longitude: live.longitude,
            altitude: live.altitude,
            angle: live.angle,
            gpsSpeed: live.gpsSpeed,
            satellites: live.satellites,
            ignition: live.ignition,
            movement: live.movement,
            unplugged: live.unplugged,
            externalVoltageMv: live.externalVoltageMv,
            lastRecordedAt: live.lastRecordedAt,
            lastReceivedAt: live.lastReceivedAt,
          }
        : null,
      trackingLinks: v.trackingLinks,
    };
  }

  async createVehicle(
    user: AuthUser,
    input: {
      orgId?: string;
      alias: string;
      plateNumber?: string;
      vin?: string;
      make?: string;
      model?: string;
      year?: number;
      category?: DeviceAssetCategory;
      deviceImei?: string;
      notes?: string;
    },
  ) {
    if (user.role === UserRole.ORG_VIEWER) {
      throw new ForbiddenException("Solo administradores pueden crear vehículos");
    }
    const targetOrgId =
      user.role === UserRole.SUPER_ADMIN ? input.orgId : user.orgId;
    if (!targetOrgId) {
      throw new BadRequestException("orgId es requerido");
    }

    let deviceImei: string | null = null;
    if (input.deviceImei) {
      if (user.role !== UserRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          "Solo VantX Ops puede asignar dispositivos IMEI",
        );
      }
      const hw = await this.prisma.hardwareDevice.findUnique({
        where: { imei: input.deviceImei },
        include: { vehicle: true },
      });
      if (!hw) {
        throw new BadRequestException("El IMEI especificado no existe");
      }
      if (hw.vehicle) {
        throw new ConflictException(
          `El IMEI ya está asignado al vehículo "${hw.vehicle.alias}"`,
        );
      }
      deviceImei = hw.imei;
    }

    return this.prisma.vehicle.create({
      data: {
        orgId: targetOrgId,
        alias: input.alias.trim(),
        plateNumber: input.plateNumber?.trim() || null,
        vin: input.vin?.trim() || null,
        make: input.make?.trim() || null,
        model: input.model?.trim() || null,
        year: input.year ?? null,
        category: input.category ?? DeviceAssetCategory.OTHER,
        status: VehicleStatus.ACTIVE,
        deviceImei,
        notes: input.notes?.trim() || null,
      },
    });
  }

  async updateVehicle(
    user: AuthUser,
    id: string,
    input: {
      orgId?: string;
      alias?: string;
      plateNumber?: string | null;
      vin?: string | null;
      make?: string | null;
      model?: string | null;
      year?: number | null;
      category?: DeviceAssetCategory;
      status?: VehicleStatus;
      deviceImei?: string | null;
      notes?: string | null;
    },
  ) {
    if (user.role === UserRole.ORG_VIEWER) {
      throw new ForbiddenException("Solo administradores pueden editar vehículos");
    }
    const existing = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Vehículo no encontrado");
    this.assertOrgAccess(user, existing.orgId);

    const data: any = {
      alias: input.alias?.trim(),
      plateNumber:
        input.plateNumber !== undefined ? input.plateNumber : undefined,
      vin: input.vin !== undefined ? input.vin : undefined,
      make: input.make !== undefined ? input.make : undefined,
      model: input.model !== undefined ? input.model : undefined,
      year: input.year !== undefined ? input.year : undefined,
      category: input.category,
      notes: input.notes !== undefined ? input.notes : undefined,
    };

    if (user.role === UserRole.SUPER_ADMIN) {
      if (input.orgId) data.orgId = input.orgId;
      if (input.status) data.status = input.status;
      if (input.deviceImei !== undefined) {
        if (input.deviceImei === null || input.deviceImei === "") {
          data.deviceImei = null;
        } else {
          const hw = await this.prisma.hardwareDevice.findUnique({
            where: { imei: input.deviceImei },
            include: { vehicle: true },
          });
          if (!hw) throw new BadRequestException("IMEI no encontrado");
          if (hw.vehicle && hw.vehicle.id !== id) {
            throw new ConflictException(
              `El IMEI ya está asignado a "${hw.vehicle.alias}"`,
            );
          }
          data.deviceImei = hw.imei;
        }
      }
    }

    return this.prisma.vehicle.update({ where: { id }, data });
  }

  async getVisibleImeiToVehicleMap(user: AuthUser): Promise<Map<string, string>> {
    const where: any = { deviceImei: { not: null } };
    if (user.role !== UserRole.SUPER_ADMIN) {
      if (!user.orgId) return new Map();
      where.orgId = user.orgId;
    }
    const rows = await this.prisma.vehicle.findMany({
      where,
      select: { id: true, deviceImei: true },
    });
    const map = new Map<string, string>();
    for (const r of rows) {
      if (r.deviceImei) map.set(r.deviceImei, r.id);
    }
    return map;
  }
}
