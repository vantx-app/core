import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { TrackingLinkBranch } from "@vantx/database";
import { IsEnum, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";
import type { Request, Response } from "express";
import { CurrentUser, Public } from "../auth/auth.decorators";
import type { AuthUser } from "../auth/auth.types";
import { LiveBusService } from "../realtime/live-bus.service";
import { computeVehicleLiveStatus } from "../vehicles/vehicles.status";
import { TrackingLinksService } from "./tracking-links.service";

class CreateTrackingLinkDto {
  @IsOptional()
  @IsString()
  recipientName?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(87600)
  expiresInHours?: number | null;

  @IsOptional()
  @IsEnum(TrackingLinkBranch)
  branch?: TrackingLinkBranch;
}

@Controller()
export class TrackingLinksController {
  constructor(
    private readonly service: TrackingLinksService,
    private readonly liveBus: LiveBusService,
  ) {}

  @Get("vehicles/:vehicleId/tracking-links")
  listForVehicle(
    @CurrentUser() user: AuthUser,
    @Param("vehicleId", ParseUUIDPipe) vehicleId: string,
  ) {
    return this.service.listForVehicle(user, vehicleId);
  }

  @Post("vehicles/:vehicleId/tracking-links")
  createForVehicle(
    @CurrentUser() user: AuthUser,
    @Param("vehicleId", ParseUUIDPipe) vehicleId: string,
    @Body() dto: CreateTrackingLinkDto,
  ) {
    return this.service.createForVehicle(user, vehicleId, dto);
  }

  @Post("tracking-links/:linkId/revoke")
  revoke(
    @CurrentUser() user: AuthUser,
    @Param("linkId", ParseUUIDPipe) linkId: string,
  ) {
    return this.service.revoke(user, linkId);
  }

  @Public()
  @Get("public/track/:linkId")
  getPublicDetails(@Param("linkId", ParseUUIDPipe) linkId: string) {
    return this.service.getPublicTrackingDetails(linkId);
  }

  @Public()
  @Get("public/track/:linkId/stream")
  async streamPublicTracking(
    @Param("linkId", ParseUUIDPipe) linkId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const link = await this.service.resolveValidPublicLink(linkId);
    const imei = link.vehicle.deviceImei;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent("ready", { linkId, imei });

    const unsubscribe = imei
      ? this.liveBus.subscribeImei(imei, (evt) => {
          const status = computeVehicleLiveStatus(
            {
              lastRecordedAt: evt.recordedAt,
              lastReceivedAt: new Date(),
              gpsSpeed: evt.gpsSpeed,
              ignition: evt.ignition,
              movement: evt.movement,
            },
            new Date(),
          );
          writeEvent("location", {
            lastLat: evt.latitude,
            lastLng: evt.longitude,
            lastAngle: evt.angle,
            gpsSpeed: evt.gpsSpeed,
            ignition: evt.ignition,
            unplugged: evt.unplugged,
            satellites: evt.satellites,
            externalVoltageMv: evt.externalVoltageMv,
            lastRecordedAt: evt.recordedAt,
            lastReceivedAt: new Date().toISOString(),
            currentStatus: status,
          });
        })
      : () => {};

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) res.end();
    });
  }
}
