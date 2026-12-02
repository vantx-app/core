import type { HardwareDeviceStatus, PrismaClient } from "@vantx/database";
import type { ImeiAllowlistMode } from "./config";

export type HandshakeDecision = "ALLOW" | "PROVISIONAL" | "REJECT";

interface CacheEntry {
  status: HardwareDeviceStatus | "UNKNOWN";
  expiresAt: number;
}

export interface ImeiRegistryDb {
  hardwareDevice: {
    findUnique: PrismaClient["hardwareDevice"]["findUnique"];
    upsert: PrismaClient["hardwareDevice"]["upsert"];
  };
}

/**
 * TTL-cached IMEI allowlist backed by `hardware_devices`.
 *
 * - ACTIVE / PENDING_REVIEW -> ALLOW immediately
 * - SUSPENDED / DECOMMISSIONED -> REJECT immediately (Teltonika 0x00)
 * - Unknown IMEI:
 *     - strict mode -> REJECT immediately
 *     - auto_register mode -> PROVISIONAL (deferred DB creation until first valid AVL packet)
 */
export class ImeiRegistry {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly db: ImeiRegistryDb,
    private readonly mode: ImeiAllowlistMode,
    private readonly ttlMs: number = 30000,
  ) {}

  async checkHandshake(imei: string): Promise<HandshakeDecision> {
    const now = Date.now();
    const cached = this.cache.get(imei);

    let status: HardwareDeviceStatus | "UNKNOWN";
    if (cached && cached.expiresAt > now) {
      status = cached.status;
    } else {
      const device = await this.db.hardwareDevice.findUnique({
        where: { imei },
        select: { status: true },
      });
      status = device ? device.status : "UNKNOWN";
      this.cache.set(imei, { status, expiresAt: now + this.ttlMs });
    }

    if (status === "ACTIVE" || status === "PENDING_REVIEW") {
      return "ALLOW";
    }
    if (status === "SUSPENDED" || status === "DECOMMISSIONED") {
      return "REJECT";
    }
    return this.mode === "auto_register" ? "PROVISIONAL" : "REJECT";
  }

  /**
   * Called only AFTER a provisional device proves itself with a valid Codec 8/8E packet.
   */
  async registerProvisionalDevice(
    imei: string,
    meta: { remoteIp: string | null; detectedVin: string | null },
  ): Promise<boolean> {
    const existing = await this.db.hardwareDevice.findUnique({
      where: { imei },
      select: { id: true, status: true },
    });

    if (existing) {
      this.cache.set(imei, {
        status: existing.status,
        expiresAt: Date.now() + this.ttlMs,
      });
      return false;
    }

    await this.db.hardwareDevice.upsert({
      where: { imei },
      create: {
        imei,
        status: "PENDING_REVIEW",
        ownershipStatus: "VANTX_OWNED",
        detectedVin: meta.detectedVin,
        lastRemoteIp: meta.remoteIp,
        lastSeenAt: new Date(),
      },
      update: {
        lastRemoteIp: meta.remoteIp,
        lastSeenAt: new Date(),
        ...(meta.detectedVin ? { detectedVin: meta.detectedVin } : {}),
      },
    });

    this.cache.set(imei, {
      status: "PENDING_REVIEW",
      expiresAt: Date.now() + this.ttlMs,
    });
    return true;
  }

  invalidate(imei?: string): void {
    if (imei) {
      this.cache.delete(imei);
    } else {
      this.cache.clear();
    }
  }
}
