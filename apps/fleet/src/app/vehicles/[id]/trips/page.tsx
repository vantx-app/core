"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import {
  ArrowLeft,
  Flame,
  Layers,
  Pause,
  Play,
  Route,
  Wrench,
} from "lucide-react";
import AppShell from "@/components/AppShell";
import { apiFetch, loadRuntimeConfig } from "@/lib/api";
import { decodePolyline, formatDuration, PANAMA_CENTER } from "@/lib/format";
import type {
  ActivityHeatmapResponse,
  TripPoint,
  TripRecord,
  TripsListResponse,
  VehicleDetail,
} from "@/lib/types";

const STREETS_STYLE = "mapbox://styles/mapbox/navigation-night-v1";
const SATELLITE_STYLE = "mapbox://styles/mapbox/satellite-streets-v12";

type RangePreset = "7d" | "30d" | "90d" | "all" | "custom";
type ViewMode = "sessions" | "heatmap";

function computePresetBounds(preset: RangePreset, customFrom: string, customTo: string) {
  const now = new Date();
  if (preset === "all") {
    return { from: "2025-01-01T00:00:00.000Z", to: now.toISOString() };
  }
  if (preset === "custom") {
    return {
      from: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : undefined,
      to: customTo ? new Date(`${customTo}T23:59:59`).toISOString() : undefined,
    };
  }
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : 90;
  return {
    from: new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString(),
    to: now.toISOString(),
  };
}

function TripsReplayContent() {
  const params = useParams();
  const vehicleId = params.id as string;

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const playbackMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const startPinRef = useRef<mapboxgl.Marker | null>(null);
  const endPinRef = useRef<mapboxgl.Marker | null>(null);

  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("sessions");
  const [rangePreset, setRangePreset] = useState<RangePreset>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [satellite, setSatellite] = useState(false);
  const [styleVersion, setStyleVersion] = useState(0);

  // Trips / Work Sessions state
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [summary, setSummary] = useState<TripsListResponse["summary"]>({
    totalTrips: 0,
    totalDistanceKm: 0,
    totalDurationSeconds: 0,
    totalIdleSeconds: 0,
  });
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState<TripRecord | null>(null);
  const [points, setPoints] = useState<TripPoint[]>([]);
  const [playIndex, setPlayIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);

  // Heatmap state
  const [activeOnly, setActiveOnly] = useState(true);
  const [heatmapData, setHeatmapData] = useState<ActivityHeatmapResponse | null>(null);
  const [loadingHeatmap, setLoadingHeatmap] = useState(false);

  const isHeavyEquipment = vehicle?.category === "HEAVY_EQUIPMENT";

  const dateBounds = useMemo(
    () => computePresetBounds(rangePreset, customFrom, customTo),
    [rangePreset, customFrom, customTo],
  );

  // Load vehicle details once (auto-enable Satellite for HEAVY_EQUIPMENT like Come Coco)
  useEffect(() => {
    if (!vehicleId) return;
    apiFetch<VehicleDetail>(`/v1/vehicles/${vehicleId}`)
      .then((v) => {
        setVehicle(v);
        if (v.category === "HEAVY_EQUIPMENT") {
          setSatellite(true);
        }
      })
      .catch(() => {});
  }, [vehicleId]);

  const selectTrip = async (trip: TripRecord) => {
    setSelectedTrip(trip);
    setPlaying(false);
    setPlayIndex(0);
    try {
      const detail = await apiFetch<{ trip: TripRecord; points: TripPoint[] }>(
        `/v1/vehicles/${vehicleId}/trips/${trip.id}`,
      );
      setPoints(detail.points);
    } catch {
      setPoints([]);
    }
  };

  // Fetch Trips / Work Sessions when range changes
  useEffect(() => {
    if (!vehicleId) return;
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({ limit: "60", offset: "0" });
    if (dateBounds.from) qs.set("from", dateBounds.from);
    if (dateBounds.to) qs.set("to", dateBounds.to);

    apiFetch<TripsListResponse>(`/v1/vehicles/${vehicleId}/trips?${qs.toString()}`)
      .then((res) => {
        if (!active) return;
        setTrips(res.trips);
        setSummary(res.summary);
        setHasMore(res.hasMore);
        if (res.trips.length > 0) {
          selectTrip(res.trips[0]);
        } else {
          setSelectedTrip(null);
          setPoints([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [vehicleId, dateBounds.from, dateBounds.to]);

  // Fetch Activity Heatmap when in heatmap mode or filter changes
  useEffect(() => {
    if (!vehicleId || viewMode !== "heatmap") return;
    let active = true;
    setLoadingHeatmap(true);
    const qs = new URLSearchParams({ activeOnly: String(activeOnly) });
    if (dateBounds.from) qs.set("from", dateBounds.from);
    if (dateBounds.to) qs.set("to", dateBounds.to);

    apiFetch<ActivityHeatmapResponse>(
      `/v1/vehicles/${vehicleId}/trips/heatmap?${qs.toString()}`,
    )
      .then((res) => {
        if (active) setHeatmapData(res);
      })
      .finally(() => {
        if (active) setLoadingHeatmap(false);
      });

    return () => {
      active = false;
    };
  }, [vehicleId, viewMode, activeOnly, dateBounds.from, dateBounds.to]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({
        limit: "60",
        offset: String(trips.length),
      });
      if (dateBounds.from) qs.set("from", dateBounds.from);
      if (dateBounds.to) qs.set("to", dateBounds.to);
      const res = await apiFetch<TripsListResponse>(
        `/v1/vehicles/${vehicleId}/trips?${qs.toString()}`,
      );
      setTrips((prev) => [...prev, ...res.trips]);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  // Init Mapbox
  useEffect(() => {
    let cancelled = false;
    loadRuntimeConfig().then((cfg) => {
      if (cancelled || !cfg.mapboxToken || !mapContainerRef.current) return;
      mapboxgl.accessToken = cfg.mapboxToken;
      const map = new mapboxgl.Map({
        container: mapContainerRef.current,
        style: STREETS_STYLE,
        center: PANAMA_CENTER,
        zoom: 12,
        attributionControl: false,
      });
      map.on("style.load", () => {
        setStyleVersion((v) => v + 1);
      });
      mapRef.current = map;
    });
    return () => {
      cancelled = true;
      playbackMarkerRef.current?.remove();
      startPinRef.current?.remove();
      endPinRef.current?.remove();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch Streets / Satellite style cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(satellite ? SATELLITE_STYLE : STREETS_STYLE);
  }, [satellite]);

  // Clear route or heatmap layers cleanly whenever mode/selection/style changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const cleanupRouteLayers = () => {
      if (map.getLayer("trip-route-line")) map.removeLayer("trip-route-line");
      if (map.getSource("trip-route")) map.removeSource("trip-route");
      startPinRef.current?.remove();
      startPinRef.current = null;
      endPinRef.current?.remove();
      endPinRef.current = null;
      playbackMarkerRef.current?.remove();
      playbackMarkerRef.current = null;
    };

    const cleanupHeatmapLayers = () => {
      if (map.getLayer("activity-heat-points")) map.removeLayer("activity-heat-points");
      if (map.getLayer("activity-heat")) map.removeLayer("activity-heat");
      if (map.getSource("activity-heatmap")) map.removeSource("activity-heatmap");
    };

    if (viewMode === "heatmap") {
      cleanupRouteLayers();
      cleanupHeatmapLayers();

      const features = heatmapData?.geojson?.features ?? [];
      if (features.length === 0) return;

      map.addSource("activity-heatmap", {
        type: "geojson",
        data: heatmapData!.geojson as any,
      });

      map.addLayer({
        id: "activity-heat",
        type: "heatmap",
        source: "activity-heatmap",
        maxzoom: 18,
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 2.2],
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0,
            "rgba(14,165,233,0)",
            0.2,
            "rgba(56,189,248,0.6)",
            0.45,
            "rgba(34,197,94,0.75)",
            0.7,
            "rgba(250,204,21,0.85)",
            0.9,
            "rgba(249,115,22,0.92)",
            1,
            "rgba(239,68,68,0.98)",
          ],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 10, 16, 15, 28, 17, 36],
          "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0.85, 18, 0.35],
        },
      });

      map.addLayer({
        id: "activity-heat-points",
        type: "circle",
        source: "activity-heatmap",
        minzoom: 15,
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["get", "weight"],
            0.15,
            4,
            1,
            11,
          ],
          "circle-color": [
            "interpolate",
            ["linear"],
            ["get", "weight"],
            0.15,
            "#38bdf8",
            0.5,
            "#facc15",
            1,
            "#ef4444",
          ],
          "circle-stroke-color": "#090d16",
          "circle-stroke-width": 1.5,
          "circle-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0.2, 16.5, 0.9],
        },
      });

      const bounds = new mapboxgl.LngLatBounds();
      for (const f of features) bounds.extend(f.geometry.coordinates);
      map.fitBounds(bounds, { padding: 70, maxZoom: 16, duration: 700 });
      return;
    }

    // Sessions / Trips mode
    cleanupHeatmapLayers();
    cleanupRouteLayers();
    if (!selectedTrip) return;

    const coords: [number, number][] =
      points.length >= 2
        ? points.map((p) => [p.longitude, p.latitude])
        : selectedTrip.encodedPolyline
          ? decodePolyline(selectedTrip.encodedPolyline)
          : [[selectedTrip.startLng, selectedTrip.startLat]];

    if (coords.length >= 2) {
      map.addSource("trip-route", {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: coords },
        },
      });

      map.addLayer({
        id: "trip-route-line",
        type: "line",
        source: "trip-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#38bdf8",
          "line-width": 4,
          "line-opacity": 0.92,
        },
      });
    }

    // Start (A) and End (B) pins
    const startCoord = coords[0];
    const endCoord = coords[coords.length - 1];

    const makePin = (letter: string, bg: string) => {
      const el = document.createElement("div");
      el.style.cssText = `
        width:24px;height:24px;border-radius:9999px;
        background:${bg};color:#090d16;font-size:11px;font-weight:800;
        display:flex;align-items:center;justify-content:center;
        border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.45);
      `;
      el.textContent = letter;
      return el;
    };

    if (startCoord) {
      startPinRef.current = new mapboxgl.Marker({ element: makePin("A", "#22c55e") })
        .setLngLat(startCoord)
        .addTo(map);
    }
    if (endCoord && coords.length >= 2) {
      endPinRef.current = new mapboxgl.Marker({ element: makePin("B", "#f43f5e") })
        .setLngLat(endCoord)
        .addTo(map);
    }

    if (coords.length >= 2) {
      const bounds = new mapboxgl.LngLatBounds();
      for (const c of coords) bounds.extend(c);
      map.fitBounds(bounds, { padding: 70, maxZoom: 16, duration: 700 });
    } else if (startCoord) {
      map.flyTo({ center: startCoord, zoom: 16, duration: 700 });
    }
  }, [viewMode, selectedTrip?.id, points, heatmapData, styleVersion]);

  // Playback timer
  useEffect(() => {
    if (!playing || points.length === 0 || viewMode !== "sessions") return;
    const timer = setInterval(() => {
      setPlayIndex((prev) => {
        if (prev + 1 >= points.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 180);
    return () => clearInterval(timer);
  }, [playing, points.length, viewMode]);

  // Update playback marker position
  useEffect(() => {
    const map = mapRef.current;
    if (!map || viewMode !== "sessions" || points.length === 0) return;
    const pt = points[Math.min(playIndex, points.length - 1)];
    if (!pt) return;

    if (!playbackMarkerRef.current) {
      const el = document.createElement("div");
      el.style.cssText =
        "width:18px;height:18px;border-radius:9999px;background:#f59e0b;border:3px solid #fff;box-shadow:0 0 14px rgba(245,158,11,0.8);";
      playbackMarkerRef.current = new mapboxgl.Marker({ element: el })
        .setLngLat([pt.longitude, pt.latitude])
        .addTo(map);
    } else {
      playbackMarkerRef.current.setLngLat([pt.longitude, pt.latitude]);
    }
  }, [playIndex, points, viewMode]);

  const currentPoint = points[playIndex] ?? null;

  return (
    <div className="flex h-full flex-col lg:flex-row overflow-hidden">
      {/* Sidebar */}
      <aside className="flex h-80 w-full shrink-0 flex-col border-b border-slate-800 bg-[#0d1322] lg:h-full lg:w-96 lg:border-b-0 lg:border-r">
        <div className="border-b border-slate-800 p-4 space-y-3">
          <div className="space-y-1">
            <Link
              href={`/vehicles/${vehicleId}`}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
            >
              <ArrowLeft className="size-3.5" /> Volver a{" "}
              {vehicle?.alias || "Vehículo"}
            </Link>
            <h1 className="text-base font-extrabold text-white">
              {isHeavyEquipment
                ? "Actividad y Sesiones de Trabajo"
                : "Historial de Recorridos"}
            </h1>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1">
            <button
              onClick={() => setViewMode("sessions")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                viewMode === "sessions"
                  ? "bg-sky-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {isHeavyEquipment ? (
                <Wrench className="size-3.5" />
              ) : (
                <Route className="size-3.5" />
              )}
              {isHeavyEquipment ? "Sesiones" : "Recorridos"}
            </button>
            <button
              onClick={() => setViewMode("heatmap")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                viewMode === "heatmap"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Flame className="size-3.5" />
              Mapa de Calor
            </button>
          </div>

          {/* Date Range Presets */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["7d", "7 días"],
                ["30d", "30 días"],
                ["90d", "90 días"],
                ["all", "Todo"],
                ["custom", "Rango"],
              ] as [RangePreset, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setRangePreset(key)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  rangePreset === key
                    ? "border-sky-500/60 bg-sky-500/20 text-sky-300"
                    : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {rangePreset === "custom" && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
              />
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
              />
            </div>
          )}

          {/* Period Summary Strip */}
          <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-2 text-center">
            <div>
              <p className="text-[10px] text-slate-500">
                {isHeavyEquipment ? "Sesiones" : "Viajes"}
              </p>
              <p className="text-xs font-extrabold text-white">
                {summary.totalTrips}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500">
                {isHeavyEquipment ? "Horas Motor" : "Tiempo"}
              </p>
              <p className="text-xs font-extrabold text-sky-300">
                {formatDuration(summary.totalDurationSeconds)}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500">Distancia</p>
              <p className="text-xs font-extrabold text-white">
                {summary.totalDistanceKm.toFixed(1)} km
              </p>
            </div>
          </div>
        </div>

        {/* Sidebar Body */}
        {viewMode === "heatmap" ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">
                  Filtro de Actividad
                </span>
                <button
                  onClick={() => setActiveOnly((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    activeOnly
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-slate-700 bg-slate-800 text-slate-300"
                  }`}
                >
                  {activeOnly ? "Solo motor encendido" : "Todos los puntos"}
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {activeOnly
                  ? "Excluye horas estacionadas con motor apagado para mostrar únicamente las zonas reales de trabajo y circulación."
                  : "Incluye todos los reportes GPS del período, incluyendo zonas de parqueo."}
              </p>
              <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-[11px] text-slate-400">
                <span>Zonas detectadas (~15 m):</span>
                <span className="font-mono font-bold text-white">
                  {loadingHeatmap ? "..." : heatmapData?.cellCount ?? 0}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Reportes agregados:</span>
                <span className="font-mono font-bold text-white">
                  {loadingHeatmap
                    ? "..."
                    : (heatmapData?.totalPoints ?? 0).toLocaleString()}
                </span>
              </div>
            </div>

            {!loadingHeatmap && (heatmapData?.cellCount ?? 0) === 0 && (
              <p className="text-center text-xs text-slate-500 py-4">
                No hay puntos activos en el período seleccionado. Prueba ampliar
                el rango a &quot;Todo&quot;.
              </p>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
            {loading ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Cargando historial...
              </p>
            ) : trips.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Route className="mx-auto size-7 text-slate-600" />
                <p className="text-xs text-slate-400">
                  No hay {isHeavyEquipment ? "sesiones" : "viajes"} en este
                  período. Prueba seleccionar &quot;Todo&quot;.
                </p>
              </div>
            ) : (
              <>
                {trips.map((t) => {
                  const active = selectedTrip?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => selectTrip(t)}
                      className={`w-full px-4 py-3 text-left transition ${
                        active
                          ? "bg-sky-500/15 border-l-2 border-sky-400"
                          : "hover:bg-slate-800/50"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-white">
                          {new Date(t.startedAt).toLocaleDateString("es-PA", {
                            day: "2-digit",
                            month: "short",
                            year: "2-digit",
                          })}{" "}
                          ·{" "}
                          {new Date(t.startedAt).toLocaleTimeString("es-PA", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="font-mono font-bold text-sky-400">
                          {isHeavyEquipment
                            ? formatDuration(t.durationSeconds)
                            : `${t.distanceKm.toFixed(1)} km`}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {isHeavyEquipment
                            ? `${t.distanceKm.toFixed(2)} km en obra`
                            : formatDuration(t.durationSeconds)}
                        </span>
                        <span>Máx {t.maxSpeedKmh} km/h</span>
                        {t.status === "IN_PROGRESS" && (
                          <span className="font-bold text-emerald-400">
                            En curso
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {hasMore && (
                  <div className="p-3">
                    <button
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="w-full rounded-lg border border-slate-700 bg-slate-800/80 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                    >
                      {loadingMore ? "Cargando..." : "Cargar más historial"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </aside>

      {/* Map + Overlay Controls */}
      <div className="relative flex-1 bg-[#090d16]">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Satellite / Streets Toggle */}
        <div className="absolute top-3 right-3 z-10">
          <button
            onClick={() => setSatellite((s) => !s)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur transition ${
              satellite
                ? "border-sky-400 bg-sky-500 text-slate-950"
                : "border-slate-700 bg-[#0d1322]/90 text-slate-200 hover:bg-slate-800"
            }`}
          >
            <Layers className="size-3.5" />
            <span>{satellite ? "Satélite" : "Calles"}</span>
          </button>
        </div>

        {/* Playback Bar (Sessions mode only) */}
        {viewMode === "sessions" && selectedTrip && points.length > 0 && (
          <div className="absolute bottom-4 left-4 right-4 z-10 mx-auto max-w-xl rounded-2xl border border-slate-700/80 bg-[#0d1322]/95 p-4 shadow-2xl backdrop-blur-md space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => setPlaying((p) => !p)}
                  className="flex size-9 items-center justify-center rounded-full bg-sky-500 text-slate-950 hover:bg-sky-400"
                >
                  {playing ? (
                    <Pause className="size-4" />
                  ) : (
                    <Play className="size-4" />
                  )}
                </button>
                <div>
                  <p className="text-xs font-bold text-white">
                    {currentPoint
                      ? new Date(currentPoint.recordedAt).toLocaleString("es-PA", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })
                      : "—"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {currentPoint ? `${currentPoint.gpsSpeed} km/h` : ""} ·{" "}
                    {selectedTrip.distanceKm.toFixed(2)} km ·{" "}
                    {formatDuration(selectedTrip.durationSeconds)}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {playIndex + 1} / {points.length} pts
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, points.length - 1)}
              value={playIndex}
              onChange={(e) => {
                setPlaying(false);
                setPlayIndex(parseInt(e.target.value, 10));
              }}
              className="w-full accent-sky-400"
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function VehicleTripsPage() {
  return <AppShell fullBleed>{() => <TripsReplayContent />}</AppShell>;
}
