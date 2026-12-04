import { Controller, Get } from "@nestjs/common";
import { Public } from "./auth/auth.decorators";
import { PrismaService } from "./prisma/prisma.service";
import { LiveBusService } from "./realtime/live-bus.service";

@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly liveBus: LiveBusService,
  ) {}

  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return {
      status: "ok",
      redisLiveStream: this.liveBus.isRedisReady(),
      timestamp: new Date().toISOString(),
    };
  }
}
