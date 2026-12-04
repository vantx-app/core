import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  OrganizationStatus,
  TrackingLinkBranch,
  UserRole,
  VehicleStatus,
} from "@vantx/database";
import type { AuthUser } from "../auth/auth.types";
import { PrismaService } from "../prisma/prisma.service";
import { computeVehicleLiveStatus } from "../vehicles/vehicles.status";

@Injectable()
export class TrackingLinksService {
  constructor(private readonly prisma: PrismaService) {}

  private async getAccessibleVehicle(user: AuthUser, vehicleId: string) {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
    });
    if (!vehicle) throw new NotFoundException("Vehículo no encontrado");
    if (user.role !== UserRole.SUPER_ADMIN && vehicle.orgId !== user.orgId) {
      throw new ForbiddenException("No tienes acceso a este vehículo");
    }
    return vehicle;
  }

  async listForVehicle(user: AuthUser, vehicleId: string) {
    await this.getAccessibleVehicle(user, vehicleId);
    return this.prisma.trackingShareLink.findMany({
      where: { vehicleId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  async createForVehicle(
    user: AuthUser,
    vehicleId: string,
    input: {
      recipientName?: string;
      notes?: string;
      expiresInHours?: number | null;
      branch?: TrackingLinkBranch;
    },
  ) {
    if (user.role === UserRole.ORG_VIEWER) {
      throw new ForbiddenException("No tienes permisos para crear enlaces");
    }
    await this.getAccessibleVehicle(user, vehicleId);

    const expiresAt =
      input.expiresInHours && input.expiresInHours > 0
        ? new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000)
        : null;

    return this.prisma.trackingShareLink.create({
      data: {
        vehicleId,
        recipientName: input.recipientName?.trim() || null,
        notes: input.notes?.trim() || null,
        branch: input.branch ?? TrackingLinkBranch.ASSET_TRACKING,
        isActive: true,
        expiresAt,
        createdByUserId: user.id,
      },
    });
  }

  async revoke(user: AuthUser, linkId: string) {
    if (user.role === UserRole.ORG_VIEWER) {
      throw new ForbiddenException("No tienes permisos para revocar enlaces");
    }
    const link = await this.prisma.trackingShareLink.findUnique({
      where: { id: linkId },
      include: { vehicle: true },
    });
    if (!link) throw new NotFoundException("Enlace no encontrado");
    if (user.role !== UserRole.SUPER_ADMIN && link.vehicle.orgId !== user.orgId) {
      throw new ForbiddenException("No tienes acceso a este enlace");
    }
    return this.prisma.trackingShareLink.update({
      where: { id: linkId },
      data: { isActive: false, revokedAt: new Date() },
    });
  }

  async resolveValidPublicLink(linkId: string) {
    const link = await this.prisma.trackingShareLink.findUnique({
      where: { id: linkId },
      include: {
        vehicle: {
          include: {
            organization: { select: { id: true, name: true, status: true } },
            device: { include: { liveState: true } },
          },
        },
      },
    });

    if (
      !link ||
      !link.isActive ||
      (link.expiresAt && new Date() > link.expiresAt) ||
      link.vehicle.status !== VehicleStatus.ACTIVE ||
      link.vehicle.organization.status !== OrganizationStatus.ACTIVE
    ) {
      throw new NotFoundException(
        "El enlace de rastreo ha expirado o no es válido",
      );
    }

    return link;
  }

  async getPublicTrackingDetails(linkId: string) {
    const link = await this.resolveValidPublicLink(linkId);
    const live = link.vehicle.device?.liveState ?? null;
    const liveStatus = computeVehicleLiveStatus(
      live,
      link.vehicle.device?.lastSeenAt,
    );

    return {
      linkId: link.id,
      recipientName: link.recipientName,
      alias: link.vehicle.alias,
      plateNumber: link.vehicle.plateNumber,
      category: link.vehicle.category,
      expiresAt: link.expiresAt,
      currentStatus: liveStatus,
      lastLat: live?.latitude ?? null,
      lastLng: live?.longitude ?? null,
      lastAngle: live?.angle ?? 0,
      gpsSpeed: live?.gpsSpeed ?? 0,
      ignition: live?.ignition ?? null,
      unplugged: live?.unplugged ?? null,
      satellites: live?.satellites ?? 0,
      externalVoltageMv: live?.externalVoltageMv ?? null,
      lastRecordedAt: live?.lastRecordedAt ?? null,
      lastReceivedAt: live?.lastReceivedAt ?? null,
      lastSeenAt: link.vehicle.device?.lastSeenAt ?? null,
    };
  }
}
