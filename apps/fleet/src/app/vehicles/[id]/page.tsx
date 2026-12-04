"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  Route,
  Share2,
} from "lucide-react";
import AppShell from "@/components/AppShell";
import ShareLinkModal from "@/components/ShareLinkModal";
import { apiFetch, loadRuntimeConfig } from "@/lib/api";
import {
  buildVehicleMarker,
  CATEGORY_LABELS,
  DEFAULT_MAP_CONFIG,
  formatRelativeTime,
  formatVoltage,
  PANAMA_CENTER,
  STATUS_META,
} from "@/lib/format";
import type { AuthUser, DeviceAssetCategory, VehicleDetail } from "@/lib/types";

function VehicleDetailContent({ user }: { user: AuthUser }) {
  const params = useParams();
  const id = params.id as string;
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);

  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const [alias, setAlias] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [make, setMake] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState("");
  const [category, setCategory] = useState<DeviceAssetCategory>("SEDAN");
  const [notes, setNotes] = useState("");

  const loadVehicle = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<VehicleDetail>(`/v1/vehicles/${id}`);
      setVehicle(data);
      setAlias(data.alias);
      setPlateNumber(data.plateNumber || "");
      setMake(data.make || "");
      setModel(data.model || "");
      setYear(data.year ? String(data.year) : "");
      setCategory(data.category);
      setNotes(data.notes || "");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) loadVehicle();
  }, [id]);

  useEffect(() => {
    if (!vehicle || !mapContainer.current) return;
    let cancelled = false;
    loadRuntimeConfig().then((cfg) => {
      if (cancelled || !cfg.mapboxToken || !mapContainer.current) return;
      mapboxgl.accessToken = cfg.mapboxToken;

      const hasFix =
        vehicle.live &&
        (vehicle.live.latitude !== 0 || vehicle.live.longitude !== 0);
      const center: [number, number] = hasFix
        ? [vehicle.live!.longitude, vehicle.live!.latitude]
        : PANAMA_CENTER;

      const mapInstance = new mapboxgl.Map({
        ...DEFAULT_MAP_CONFIG,
        container: mapContainer.current,
        center,
        zoom: hasFix ? 15 : 11,
        attributionControl: false,
      });

      if (hasFix) {
        const { masterEl } = buildVehicleMarker(
          vehicle.liveStatus,
          vehicle.live!.angle || 0,
          vehicle.alias,
        );
        new mapboxgl.Marker({ element: masterEl })
          .setLngLat(center)
          .addTo(mapInstance);
      }

      mapRef.current = mapInstance;
    });

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [vehicle?.id, vehicle?.live?.latitude, vehicle?.live?.longitude]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setMessage(null);
      await apiFetch(`/v1/vehicles/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          alias: alias.trim(),
          plateNumber: plateNumber.trim() || null,
          make: make.trim() || null,
          model: model.trim() || null,
          year: year ? parseInt(year, 10) : null,
          category,
          notes: notes.trim() || null,
        }),
      });
      setMessage("Guardado");
      await loadVehicle();
    } catch (err: any) {
      setMessage(err?.message || "Error al guardar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 text-center text-xs text-slate-400">
        Cargando vehículo...
      </div>
    );
  }
  if (!vehicle) {
    return (
      <div className="py-16 text-center text-xs text-red-600">
        Vehículo no encontrado.
      </div>
    );
  }

  const meta = STATUS_META[vehicle.liveStatus];
  const canEdit = user.role !== "ORG_VIEWER";

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <Link
            href="/vehicles"
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="size-3.5" />
            Vehículos
          </Link>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {vehicle.alias}
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 text-xs ${meta.textClass}`}
            >
              <span className={`size-1.5 rounded-full ${meta.dotClass}`} />
              {meta.label}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {[
              vehicle.organizationName,
              vehicle.plateNumber,
              CATEGORY_LABELS[vehicle.category],
              vehicle.deviceImei ? `IMEI ${vehicle.deviceImei}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setShareOpen(true)}
            className="h-10 sm:h-8 px-3 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold hover:bg-[#1e40af] inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Share2 className="size-3.5" />
            Compartir ({vehicle.trackingLinks.filter((l) => l.isActive).length})
          </button>
          <Link
            href={`/vehicles/${vehicle.id}/trips`}
            className="h-10 sm:h-8 px-3 rounded-md border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Route className="size-3.5" />
            Viajes
          </Link>
        </div>
      </div>

      {vehicle.live?.unplugged && (
        <div className="flex items-center gap-2 py-2 px-3 border-l-2 border-red-600 bg-red-50/60 text-xs font-medium text-red-700">
          <AlertTriangle className="size-4 shrink-0" />
          <span>Alerta: el dispositivo reportó desconexión de batería.</span>
        </div>
      )}

      {/* Clean 2x2 mobile / 4-col desktop hairline telemetry strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-slate-200">
        <div className="py-3 pr-3 border-b border-r sm:border-b-0 border-slate-200">
          <p className="text-[11px] text-slate-500">Velocidad</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {vehicle.live?.gpsSpeed ?? 0}{" "}
            <span className="text-xs font-normal text-slate-500">km/h</span>
          </p>
        </div>
        <div className="py-3 pl-3 sm:px-4 border-b sm:border-b-0 sm:border-r border-slate-200">
          <p className="text-[11px] text-slate-500">Ignición</p>
          <p className="text-lg font-bold text-slate-900 mt-0.5">
            {vehicle.live?.ignition === true
              ? "Encendido"
              : vehicle.live?.ignition === false
                ? "Apagado"
                : "—"}
          </p>
        </div>
        <div className="py-3 pr-3 sm:px-4 border-r border-slate-200">
          <p className="text-[11px] text-slate-500">Batería externa</p>
          <p className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-0.5">
            {formatVoltage(vehicle.live?.externalVoltageMv)}
          </p>
        </div>
        <div className="py-3 pl-3 sm:pl-4">
          <p className="text-[11px] text-slate-500">Último reporte</p>
          <p className="text-sm font-semibold text-slate-900 tabular-nums mt-1">
            {formatRelativeTime(vehicle.live?.lastReceivedAt ?? vehicle.lastSeenAt)}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {vehicle.live?.satellites ?? 0} satélites
          </p>
        </div>
      </div>

      {/* Map + Unit form */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Ubicación actual</span>
            {vehicle.live && (
              <a
                href={`https://www.google.com/maps?q=${vehicle.live.latitude},${vehicle.live.longitude}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[#1d4ed8] hover:underline"
              >
                Abrir en Google Maps <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div ref={mapContainer} className="h-64 sm:h-72 w-full" />
          </div>
        </div>

        <form onSubmit={handleSave} className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-700">
              Datos de la unidad
            </h2>
            {message && (
              <span className="text-xs font-medium text-[#1d4ed8]">
                {message}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">
                Alias
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                className="w-full h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Placa
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                className="w-full h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Categoría
              </label>
              <select
                disabled={!canEdit}
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as DeviceAssetCategory)
                }
                className="w-full h-10 sm:h-8 px-2 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              >
                {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Marca
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={make}
                onChange={(e) => setMake(e.target.value)}
                className="w-full h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Modelo
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Año
              </label>
              <input
                type="number"
                disabled={!canEdit}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">
                Notas
              </label>
              <textarea
                rows={2}
                disabled={!canEdit}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full p-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8] disabled:bg-slate-50"
              />
            </div>
          </div>

          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto h-10 sm:h-8 px-4 rounded-md bg-[#1d4ed8] text-white text-sm sm:text-xs font-semibold hover:bg-[#1e40af] disabled:opacity-50 transition-colors"
            >
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          )}
        </form>
      </div>

      {shareOpen && (
        <ShareLinkModal
          vehicleId={vehicle.id}
          vehicleAlias={vehicle.alias}
          onClose={() => {
            setShareOpen(false);
            loadVehicle();
          }}
        />
      )}
    </div>
  );
}

export default function VehicleDetailPage() {
  return <AppShell>{(user) => <VehicleDetailContent user={user} />}</AppShell>;
}
