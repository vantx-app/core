import { Module } from "@nestjs/common";
import { TripWorkerService } from "./trip-worker.service";
import { TripsController } from "./trips.controller";
import { TripsService } from "./trips.service";

@Module({
  controllers: [TripsController],
  providers: [TripsService, TripWorkerService],
  exports: [TripsService],
})
export class TripsModule {}
