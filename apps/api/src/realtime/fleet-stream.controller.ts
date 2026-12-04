import { Controller, Get, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CurrentUser } from "../auth/auth.decorators";
import type { AuthUser } from "../auth/auth.types";
import { VehiclesService } from "../vehicles/vehicles.service";
import { computeVehicleLiveStatus } from "../vehicles/vehicles.status";
import { LiveBusService } from "./live-bus.service";

@Controller("fleet")
export class FleetStreamController {
  constructor(
    private readonly liveBus: LiveBusService,
    private readonly vehiclesService: VehiclesService,
  ) {}

  @Get("stream")
  async streamFleet(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    let imeiToVehicle = await this.vehiclesService.getVisibleImeiToVehicleMap(user);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent("ready", { trackedDevices: imeiToVehicle.size });

    // Periodically refresh accessible IMEI mapping so newly assigned vehicles appear automatically
    const refreshMap = setInterval(async () => {
      try {
        imeiToVehicle = await this.vehiclesService.getVisibleImeiToVehicleMap(user);
      } catch {
        // Keep existing map on transient DB error
      }
    }, 60000);

    const unsubscribe = this.liveBus.subscribeAll((evt) => {
      const vehicleId = imeiToVehicle.get(evt.imei);
      if (!vehicleId) return;

      const now = new Date();
      const liveStatus = computeVehicleLiveStatus(
        {
          lastRecordedAt: evt.recordedAt,
          lastReceivedAt: now,
          gpsSpeed: evt.gpsSpeed,
          ignition: evt.ignition,
          movement: evt.movement,
        },
        now,
      );

      writeEvent("vehicle_update", {
        vehicleId,
        imei: evt.imei,
        liveStatus,
        lastSeenAt: now.toISOString(),
        live: {
          latitude: evt.latitude,
          longitude: evt.longitude,
          altitude: evt.altitude,
          angle: evt.angle,
          gpsSpeed: evt.gpsSpeed,
          satellites: evt.satellites,
          ignition: evt.ignition,
          movement: evt.movement,
          unplugged: evt.unplugged,
          externalVoltageMv: evt.externalVoltageMv,
          lastRecordedAt: evt.recordedAt,
          lastReceivedAt: now.toISOString(),
        },
      });
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25000);

    req.on("close", () => {
      clearInterval(refreshMap);
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) res.end();
    });
  }
}
