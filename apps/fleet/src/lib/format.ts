import type mapboxgl from "mapbox-gl";
import type { DeviceAssetCategory, VehicleLiveStatus } from "./types";

export const DEFAULT_MAP_CONFIG: Partial<mapboxgl.MapOptions> = {
  style: "mapbox://styles/mapbox/streets-v12",
  pitch: 0,
  maxPitch: 0,
  minPitch: 0,
  pitchWithRotate: false,
  touchPitch: false,
};

export const SATELLITE_MAP_STYLE = "mapbox://styles/mapbox/satellite-streets-v12";
export const STREETS_MAP_STYLE = "mapbox://styles/mapbox/streets-v12";

/**
 * Restrained palette: VantX primary blue (#1d4ed8) for active/moving,
 * neutral ink/muted slate for idle/stopped/offline.
 */
export const STATUS_META: Record<
  VehicleLiveStatus,
  {
    label: string;
    color: string;
    dotClass: string;
    textClass: string;
  }
> = {
  MOVING: {
    label: "En movimiento",
    color: "#1d4ed8",
    dotClass: "bg-[#1d4ed8]",
    textClass: "text-[#1d4ed8] font-semibold",
  },
  IDLING: {
    label: "Ralentí",
    color: "#b45309",
    dotClass: "bg-amber-600",
    textClass: "text-slate-900 font-medium",
  },
  STOPPED: {
    label: "Detenido",
    color: "#475569",
    dotClass: "bg-slate-400",
    textClass: "text-slate-600 font-medium",
  },
  OFFLINE: {
    label: "Sin señal",
    color: "#94a3b8",
    dotClass: "bg-slate-300",
    textClass: "text-slate-400 font-normal",
  },
};

export const CATEGORY_LABELS: Record<DeviceAssetCategory, string> = {
  SEMI_TRUCK: "Mula / Cabezal",
  BOX_TRUCK: "Camión Cerrado",
  SEDAN: "Sedán",
  HEAVY_EQUIPMENT: "Maquinaria",
  OTHER: "Otro",
};

export const PANAMA_CENTER: [number, number] = [-79.5199, 8.9824];

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Sin reporte";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Sin reporte";
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < -60) return "Reloj desfasado";
  if (diffSec < 15) return "Ahora";
  if (diffSec < 60) return `Hace ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Hace ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Hace ${hours}h`;
  const days = Math.floor(hours / 24);
  return `Hace ${days}d`;
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("es-PA", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatVoltage(mv: number | null | undefined): string {
  if (mv == null) return "—";
  return `${(mv / 1000).toFixed(1)} V`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0m";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatDistanceKm(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}

export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

export function animateMarkerPosition(
  marker: mapboxgl.Marker,
  from: [number, number],
  to: [number, number],
  duration = 900,
  onComplete?: () => void,
): number {
  const start = performance.now();
  let frameId: number;

  function frame(time: number) {
    const elapsed = time - start;
    const progress = Math.min(elapsed / duration, 1);
    const t = progress * (2 - progress);
    const lng = from[0] + (to[0] - from[0]) * t;
    const lat = from[1] + (to[1] - from[1]) * t;
    marker.setLngLat([lng, lat]);
    if (progress < 1) {
      frameId = requestAnimationFrame(frame);
    } else if (onComplete) {
      onComplete();
    }
  }

  frameId = requestAnimationFrame(frame);
  return frameId;
}

export function buildVehicleMarker(
  status: VehicleLiveStatus,
  angle: number,
  label?: string,
): {
  masterEl: HTMLDivElement;
  pinContainer: HTMLDivElement;
  labelEl?: HTMLDivElement;
} {
  const masterEl = document.createElement("div");
  masterEl.className = "vehicle-marker";
  masterEl.setAttribute("data-status", status);

  const pinContainer = document.createElement("div");
  pinContainer.className = "marker-pin-container";
  pinContainer.style.transform = `rotate(${angle}deg)`;

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("fill", "currentColor");

  const polygon = document.createElementNS(svgNS, "polygon");
  polygon.setAttribute("points", "12 2 19 21 12 17 5 21 12 2");
  svg.appendChild(polygon);
  pinContainer.appendChild(svg);
  masterEl.appendChild(pinContainer);

  let labelEl: HTMLDivElement | undefined;
  if (label) {
    labelEl = document.createElement("div");
    labelEl.textContent = label;
    labelEl.style.position = "absolute";
    labelEl.style.top = "32px";
    labelEl.style.left = "50%";
    labelEl.style.transform = "translateX(-50%)";
    labelEl.style.whiteSpace = "nowrap";
    labelEl.style.fontSize = "11px";
    labelEl.style.fontWeight = "600";
    labelEl.style.fontFamily =
      'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    labelEl.style.color = "#0f172a";
    labelEl.style.background = "#ffffff";
    labelEl.style.border = "1px solid #cbd5e1";
    labelEl.style.borderRadius = "4px";
    labelEl.style.padding = "1px 6px";
    labelEl.style.pointerEvents = "none";
    labelEl.style.lineHeight = "1.4";
    masterEl.appendChild(labelEl);
  }

  return { masterEl, pinContainer, labelEl };
}
