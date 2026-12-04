import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { HardwareModule } from "./hardware/hardware.module";
import { HealthController } from "./health.controller";
import { OrganizationsModule } from "./organizations/organizations.module";
import { PrismaModule } from "./prisma/prisma.module";
import { FleetStreamController } from "./realtime/fleet-stream.controller";
import { RealtimeModule } from "./realtime/realtime.module";
import { TrackingLinksModule } from "./tracking-links/tracking-links.module";
import { TripsModule } from "./trips/trips.module";
import { VehiclesModule } from "./vehicles/vehicles.module";

@Module({
  imports: [
    PrismaModule,
    RealtimeModule,
    AuthModule,
    OrganizationsModule,
    HardwareModule,
    VehiclesModule,
    TrackingLinksModule,
    TripsModule,
  ],
  controllers: [HealthController, FleetStreamController],
})
export class AppModule {}
