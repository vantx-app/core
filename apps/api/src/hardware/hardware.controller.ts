import { Body, Controller, Get, Param, Patch } from "@nestjs/common";
import {
  DeviceAssetCategory,
  HardwareDeviceStatus,
  UserRole,
} from "@vantx/database";
import { IsEnum, IsOptional, IsString } from "class-validator";
import { Roles } from "../auth/auth.decorators";
import { HardwareService } from "./hardware.service";

class UpdateHardwareDeviceDto {
  @IsOptional()
  @IsEnum(HardwareDeviceStatus)
  status?: HardwareDeviceStatus;

  @IsOptional()
  @IsString()
  label?: string | null;

  @IsOptional()
  @IsEnum(DeviceAssetCategory)
  category?: DeviceAssetCategory;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

@Roles(UserRole.SUPER_ADMIN)
@Controller("hardware")
export class HardwareController {
  constructor(private readonly service: HardwareService) {}

  @Get("devices")
  listDevices() {
    return this.service.listDevices();
  }

  @Patch("devices/:imei")
  updateDevice(
    @Param("imei") imei: string,
    @Body() dto: UpdateHardwareDeviceDto,
  ) {
    return this.service.updateDevice(imei, dto);
  }
}
