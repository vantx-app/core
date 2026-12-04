export type VehicleLiveStatus = "MOVING" | "IDLING" | "STOPPED" | "OFFLINE";

export type UserRole = "SUPER_ADMIN" | "ORG_ADMIN" | "ORG_VIEWER";

export type DeviceAssetCategory =
  | "BOX_TRUCK"
  | "SEMI_TRUCK"
  | "SEDAN"
  | "HEAVY_EQUIPMENT"
  | "OTHER";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  orgId: string | null;
  orgName: string | null;
}

export interface LiveTelemetry {
  latitude: number;
  longitude: number;
  altitude: number;
  angle: number;
  gpsSpeed: number;
  satellites: number;
  ignition: boolean | null;
  movement: boolean | null;
  unplugged: boolean | null;
  externalVoltageMv: number | null;
  lastRecordedAt: string;
  lastReceivedAt: string;
}

export interface FleetVehicle {
  id: string;
  orgId: string;
  organizationName: string;
  alias: string;
  plateNumber: string | null;
  vin: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  category: DeviceAssetCategory;
  status: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
  deviceImei: string | null;
  deviceModel: string | null;
  lastSeenAt: string | null;
  activeTrackingLinks: number;
  liveStatus: VehicleLiveStatus;
  live: LiveTelemetry | null;
}

export interface TrackingLinkRecord {
  id: string;
  vehicleId: string;
  recipientName: string | null;
  notes: string | null;
  branch: "ASSET_TRACKING" | "FREIGHT_LOAD";
  isActive: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface VehicleDetail extends Omit<FleetVehicle, "activeTrackingLinks" | "deviceModel"> {
  notes: string | null;
  device: {
    imei: string;
    model: string;
    status: string;
    firmware: string | null;
    detectedVin: string | null;
    lastSeenAt: string | null;
  } | null;
  trackingLinks: TrackingLinkRecord[];
}

export interface PublicTrackingDetails {
  linkId: string;
  recipientName: string | null;
  alias: string;
  plateNumber: string | null;
  category: DeviceAssetCategory;
  expiresAt: string | null;
  currentStatus: VehicleLiveStatus;
  lastLat: number | null;
  lastLng: number | null;
  lastAngle: number;
  gpsSpeed: number;
  ignition: boolean | null;
  unplugged: boolean | null;
  satellites: number;
  externalVoltageMv: number | null;
  lastRecordedAt: string | null;
  lastReceivedAt: string | null;
  lastSeenAt: string | null;
}

export interface TripRecord {
  id: string;
  vehicleId: string;
  imei: string;
  status: "IN_PROGRESS" | "COMPLETED";
  startedAt: string;
  endedAt: string | null;
  startLat: number;
  startLng: number;
  endLat: number | null;
  endLng: number | null;
  distanceKm: number;
  durationSeconds: number;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  idleSeconds: number;
  pointCount: number;
  encodedPolyline: string | null;
}

export interface TripPoint {
  recordedAt: string;
  latitude: number;
  longitude: number;
  gpsSpeed: number;
  angle: number;
  satellites: number;
}

export interface TripsListResponse {
  count: number;
  totalTrips: number;
  hasMore: boolean;
  summary: {
    totalTrips: number;
    totalDistanceKm: number;
    totalDurationSeconds: number;
    totalIdleSeconds: number;
  };
  trips: TripRecord[];
}

export interface ActivityHeatmapResponse {
  vehicleId: string;
  activeOnly: boolean;
  from: string;
  to: string;
  cellCount: number;
  totalPoints: number;
  geojson: {
    type: "FeatureCollection";
    features: Array<{
      type: "Feature";
      geometry: {
        type: "Point";
        coordinates: [number, number];
      };
      properties: {
        points: number;
        weight: number;
        firstSeen: string;
        lastSeen: string;
      };
    }>;
  };
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "SUSPENDED";
  enabledBranches: ("ASSET_TRACKING" | "FREIGHT_BROKERAGE")[];
  notes: string | null;
  createdAt: string;
  _count?: { vehicles: number; users: number };
}

export interface AdminUserRecord {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  orgId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  organization?: { id: string; name: string; slug: string } | null;
}

export interface HardwareDeviceRecord {
  id: string;
  imei: string;
  model: string;
  label: string | null;
  category: DeviceAssetCategory;
  status: "ACTIVE" | "PENDING_REVIEW" | "SUSPENDED" | "DECOMMISSIONED";
  detectedVin: string | null;
  simIccid: string | null;
  lastSeenAt: string | null;
  lastSeenSecondsAgo: number | null;
  assignedVehicle: {
    id: string;
    alias: string;
    plateNumber: string | null;
    orgId: string;
    organization: { id: string; name: string };
  } | null;
  readiness: {
    connected: boolean;
    hasGpsFix: boolean;
    powerOk: boolean;
    satellites: number;
    externalVoltageMv: number | null;
    ignition: boolean | null;
    movement: boolean | null;
    unplugged: boolean | null;
    gpsSpeed: number | null;
    latitude: number | null;
    longitude: number | null;
    lastRecordedAt: string | null;
  };
}
