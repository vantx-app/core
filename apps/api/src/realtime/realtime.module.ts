import { Global, Module } from "@nestjs/common";
import { LiveBusService } from "./live-bus.service";

@Global()
@Module({
  providers: [LiveBusService],
  exports: [LiveBusService],
})
export class RealtimeModule {}
