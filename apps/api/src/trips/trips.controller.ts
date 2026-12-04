import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from "@nestjs/common";
import { CurrentUser } from "../auth/auth.decorators";
import type { AuthUser } from "../auth/auth.types";
import { TripsService } from "./trips.service";

@Controller("vehicles/:vehicleId/trips")
export class TripsController {
  constructor(private readonly service: TripsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Param("vehicleId", ParseUUIDPipe) vehicleId: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limitStr?: string,
    @Query("offset") offsetStr?: string,
  ) {
    const limit = limitStr ? parseInt(limitStr, 10) : undefined;
    const offset = offsetStr ? parseInt(offsetStr, 10) : undefined;
    return this.service.listTrips(user, vehicleId, {
      from,
      to,
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number.isFinite(offset) ? offset : undefined,
    });
  }

  @Get("heatmap")
  heatmap(
    @CurrentUser() user: AuthUser,
    @Param("vehicleId", ParseUUIDPipe) vehicleId: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("activeOnly") activeOnlyStr?: string,
  ) {
    const activeOnly = activeOnlyStr === "false" ? false : true;
    return this.service.getActivityHeatmap(user, vehicleId, {
      from,
      to,
      activeOnly,
    });
  }

  @Get(":tripId")
  detail(
    @CurrentUser() user: AuthUser,
    @Param("vehicleId", ParseUUIDPipe) vehicleId: string,
    @Param("tripId", ParseUUIDPipe) tripId: string,
  ) {
    return this.service.getTripDetail(user, vehicleId, tripId);
  }
}
