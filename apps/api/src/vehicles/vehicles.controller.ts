import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { DeviceAssetCategory, VehicleStatus } from "@vantx/database";
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
} from "class-validator";
import { CurrentUser } from "../auth/auth.decorators";
import type { AuthUser } from "../auth/auth.types";
import { VehiclesService } from "./vehicles.service";

class CreateVehicleDto {
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @IsString()
  @MinLength(1)
  alias!: string;

  @IsOptional()
  @IsString()
  plateNumber?: string;

  @IsOptional()
  @IsString()
  vin?: string;

  @IsOptional()
  @IsString()
  make?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  year?: number;

  @IsOptional()
  @IsEnum(DeviceAssetCategory)
  category?: DeviceAssetCategory;

  @IsOptional()
  @IsString()
  deviceImei?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

class UpdateVehicleDto {
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  alias?: string;

  @IsOptional()
  @IsString()
  plateNumber?: string | null;

  @IsOptional()
  @IsString()
  vin?: string | null;

  @IsOptional()
  @IsString()
  make?: string | null;

  @IsOptional()
  @IsString()
  model?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  year?: number | null;

  @IsOptional()
  @IsEnum(DeviceAssetCategory)
  category?: DeviceAssetCategory;

  @IsOptional()
  @IsEnum(VehicleStatus)
  status?: VehicleStatus;

  @IsOptional()
  @IsString()
  deviceImei?: string | null;

  @IsOptional()
  @IsString()
  notes?: string | null;
}

@Controller("vehicles")
export class VehiclesController {
  constructor(private readonly service: VehiclesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query("orgId") orgId?: string) {
    return this.service.listVehicles(user, orgId);
  }

  @Get(":id")
  getOne(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.getVehicleById(user, id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateVehicleDto) {
    return this.service.createVehicle(user, dto);
  }

  @Patch(":id")
  update(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleDto,
  ) {
    return this.service.updateVehicle(user, id, dto);
  }
}
