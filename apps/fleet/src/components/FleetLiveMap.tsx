"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  Layers,
  Locate,
  Maximize2,
  Route,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import ShareLinkModal from "@/components/ShareLinkModal";
import { apiFetch, loadRuntimeConfig } from "@/lib/api";
import {
  animateMarkerPosition,
  buildVehicleMarker,
  DEFAULT_MAP_CONFIG,
  formatRelativeTime,
  formatShortTime,
  formatVoltage,
  PANAMA_CENTER,
  SATELLITE_MAP_STYLE,
  STATUS_META,
  STREETS_MAP_STYLE,
} from "@/lib/format";
import type {
  AuthUser,
  FleetVehicle,
  OrganizationRecord,
  TrackingLinkRecord,
} from "@/lib/types";

export default function FleetLiveMap({ user }: { user: AuthUser }) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Record<string, mapboxgl.Marker>>({});
  const markerElsRef = useRef<
    Record<
      string,
      {
        masterEl: HTMLDivElement;
        pinContainer: HTMLDivElement;
        labelEl?: HTMLDivElement;
      }
    >
  >({});
  const lastCoordsRef = useRef<Record<string, [number, number]>>({});
  const animationsRef = useRef<Record<string, number>>({});
  const initialFitDone = useRef(false);

  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followedId, setFollowedId] = useState<string | null>(null);
  const [satellite, setSatellite] = useState(false);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [shareVehicle, setShareVehicle] = useState<FleetVehicle | null>(null);
  const [links, setLinks] = useState<TrackingLinkRecord[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const loadVehicles = async (orgId?: string) => {
    const q = orgId ? `?orgId=${encodeURIComponent(orgId)}` : "";
    const data = await apiFetch<FleetVehicle[]>(`/v1/vehicles${q}`);
    setVehicles(data);
  };

  useEffect(() => {
    loadVehicles(selectedOrgId || undefined).catch(() => {});
    if (user.role === "SUPER_ADMIN") {
      apiFetch<OrganizationRecord[]>("/v1/organizations")
        .then(setOrgs)
        .catch(() => {});
    }
  }, [user.role, selectedOrgId]);

  useEffect(() => {
    if (!selectedId) {
      setLinks([]);
      return;
    }
    apiFetch<TrackingLinkRecord[]>(`/v1/vehicles/${selectedId}/tracking-links`)
      .then((res) => setLinks(res.filter((l) => l.isActive)))
      .catch(() => setLinks([]));
  }, [selectedId, shareVehicle]);

  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;

    loadRuntimeConfig().then((cfg) => {
      if (cancelled) return;
      const base = cfg.apiUrl.replace(/\/+$/, "");
      es = new EventSource(`${base}/v1/fleet/stream`, { withCredentials: true });
      es.addEventListener("vehicle_update", (ev: MessageEvent) => {
        try {
          const update = JSON.parse(ev.data);
          setVehicles((prev) =>
            prev.map((v) =>
              v.id === update.vehicleId
                ? {
                    ...v,
                    liveStatus: update.liveStatus,
                    lastSeenAt: update.lastSeenAt,
                    live: update.live,
                  }
                : v,
            ),
          );
        } catch {
          // ignore
        }
      });
    });

    const poll = setInterval(() => {
      loadVehicles(selectedOrgId || undefined).catch(() => {});
    }, 15_000);

    return () => {
      cancelled = true;
      clearInterval(poll);
      es?.close();
    };
  }, [selectedOrgId]);

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vehicles;
    return vehicles.filter(
      (v) =>
        v.alias.toLowerCase().includes(q) ||
        (v.plateNumber || "").toLowerCase().includes(q) ||
        v.organizationName.toLowerCase().includes(q) ||
        (v.deviceImei || "").includes(q),
    );
  }, [vehicles, search]);

  const movingCount = useMemo(
    () => filteredVehicles.filter((v) => v.liveStatus === "MOVING").length,
    [filteredVehicles],
  );

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedId) ?? null,
    [vehicles, selectedId],
  );
  const followedVehicle = useMemo(
    () => vehicles.find((v) => v.id === followedId) ?? null,
    [vehicles, followedId],
  );

  useEffect(() => {
    let cancelled = false;
    loadRuntimeConfig().then((cfg) => {
      if (cancelled || !mapContainer.current || map.current) return;
      if (!cfg.mapboxToken) {
        setTokenMissing(true);
        return;
      }
      mapboxgl.accessToken = cfg.mapboxToken;
      const mapInstance = new mapboxgl.Map({
        ...DEFAULT_MAP_CONFIG,
        container: mapContainer.current,
        center: PANAMA_CENTER,
        zoom: 11,
        attributionControl: false,
      });

      mapInstance.addControl(new mapboxgl.NavigationControl(), "bottom-right");
      mapInstance.addControl(
        new mapboxgl.AttributionControl({ compact: true }),
        "bottom-left",
      );

      mapInstance.on("movestart", (e) => {
        if (e.originalEvent) setFollowedId(null);
      });

      map.current = mapInstance;
    });

    return () => {
      cancelled = true;
      Object.values(animationsRef.current).forEach(cancelAnimationFrame);
      Object.values(markersRef.current).forEach((m) => m.remove());
      markersRef.current = {};
      markerElsRef.current = {};
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    map.current.setStyle(satellite ? SATELLITE_MAP_STYLE : STREETS_MAP_STYLE);
  }, [satellite]);

  useEffect(() => {
    const mapInstance = map.current;
    if (!mapInstance) return;

    const visibleIds = new Set<string>();
    const bounds = new mapboxgl.LngLatBounds();
    let count = 0;

    for (const v of filteredVehicles) {
      if (!v.live || (v.live.latitude === 0 && v.live.longitude === 0)) continue;
      visibleIds.add(v.id);
      count++;
      const to: [number, number] = [v.live.longitude, v.live.latitude];
      bounds.extend(to);

      const existing = markersRef.current[v.id];
      if (existing) {
        const from = lastCoordsRef.current[v.id];
        if (from && (from[0] !== to[0] || from[1] !== to[1])) {
          if (animationsRef.current[v.id]) {
            cancelAnimationFrame(animationsRef.current[v.id]);
          }
          animationsRef.current[v.id] = animateMarkerPosition(
            existing,
            from,
            to,
            900,
          );
        } else {
          existing.setLngLat(to);
        }
        lastCoordsRef.current[v.id] = to;

        const els = markerElsRef.current[v.id];
        if (els) {
          els.pinContainer.style.transform = `rotate(${v.live.angle || 0}deg)`;
          els.masterEl.setAttribute("data-status", v.liveStatus);
        }
      } else {
        const { masterEl, pinContainer, labelEl } = buildVehicleMarker(
          v.liveStatus,
          v.live.angle || 0,
          v.alias,
        );
        masterEl.addEventListener("click", (e) => {
          e.stopPropagation();
          setSelectedId(v.id);
          setMobileSheetOpen(false);
          mapInstance.flyTo({ center: to, zoom: 15, duration: 900 });
        });

        const marker = new mapboxgl.Marker({
          element: masterEl,
          rotationAlignment: "map",
          pitchAlignment: "map",
        })
          .setLngLat(to)
          .addTo(mapInstance);

        markersRef.current[v.id] = marker;
        markerElsRef.current[v.id] = { masterEl, pinContainer, labelEl };
        lastCoordsRef.current[v.id] = to;
      }
    }

    for (const id of Object.keys(markersRef.current)) {
      if (!visibleIds.has(id)) {
        markersRef.current[id].remove();
        delete markersRef.current[id];
        delete markerElsRef.current[id];
        delete lastCoordsRef.current[id];
      }
    }

    if (!initialFitDone.current && count > 0) {
      initialFitDone.current = true;
      if (count === 1) {
        const only = filteredVehicles.find((v) => v.live);
        if (only?.live) {
          mapInstance.flyTo({
            center: [only.live.longitude, only.live.latitude],
            zoom: 14,
            duration: 800,
          });
        }
      } else {
        mapInstance.fitBounds(bounds, {
          padding: 55,
          maxZoom: 14,
          duration: 900,
        });
      }
    }
  }, [filteredVehicles]);

  useEffect(() => {
    if (!followedVehicle?.live || !map.current) return;
    map.current.easeTo({
      center: [followedVehicle.live.longitude, followedVehicle.live.latitude],
      duration: 800,
    });
  }, [followedVehicle?.live?.latitude, followedVehicle?.live?.longitude]);

  const handleFitAll = () => {
    if (!map.current) return;
    const bounds = new mapboxgl.LngLatBounds();
    let count = 0;
    for (const v of filteredVehicles) {
      if (v.live && (v.live.latitude !== 0 || v.live.longitude !== 0)) {
        bounds.extend([v.live.longitude, v.live.latitude]);
        count++;
      }
    }
    if (count > 0) {
      setFollowedId(null);
      map.current.fitBounds(bounds, {
        padding: 55,
        maxZoom: 14,
        duration: 800,
      });
    }
  };

  const selectAndFocus = (v: FleetVehicle) => {
    setSelectedId(v.id);
    setMobileSheetOpen(false);
    if (
      map.current &&
      v.live &&
      (v.live.latitude !== 0 || v.live.longitude !== 0)
    ) {
      map.current.flyTo({
        center: [v.live.longitude, v.live.latitude],
        zoom: 15,
        duration: 900,
      });
    }
  };

  const handleRevokeLink = async (linkId: string) => {
    await apiFetch(`/v1/tracking-links/${linkId}/revoke`, { method: "POST" });
    setLinks((prev) => prev.filter((l) => l.id !== linkId));
  };

  const handleCopyLink = async (linkId: string) => {
    await navigator.clipboard.writeText(`${window.location.origin}/track/${linkId}`);
    setCopiedId(linkId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="flex flex-col lg:flex-row h-full w-full overflow-hidden bg-white">
      {/* Main Map Area */}
      <div className="relative flex-1 min-h-0 min-w-0">
        {tokenMissing ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center gap-2">
            <AlertTriangle className="size-7 text-slate-400" />
            <p className="text-sm font-semibold text-slate-900">
              MAPBOX_TOKEN no configurado
            </p>
          </div>
        ) : (
          <div ref={mapContainer} className="w-full h-full" />
        )}

        {/* Crisp flat map controls (40px touch targets on mobile) */}
        <div className="absolute top-3 left-3 z-20 flex items-center bg-white border border-slate-200 rounded-md overflow-hidden divide-x divide-slate-200">
          <button
            onClick={() => setSatellite((s) => !s)}
            className={`inline-flex items-center gap-1.5 h-10 lg:h-8 px-3 text-xs font-medium transition-colors ${
              satellite
                ? "bg-[#1d4ed8] text-white"
                : "text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Layers className="size-3.5" />
            <span>{satellite ? "Satélite" : "Calles"}</span>
          </button>
          <button
            onClick={handleFitAll}
            className="inline-flex items-center justify-center h-10 w-10 lg:h-8 lg:w-8 text-slate-600 hover:bg-slate-50"
            title="Encuadrar flota"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>

        {/* Flat follow banner */}
        {followedVehicle && (
          <div className="absolute top-3 right-3 lg:left-1/2 lg:right-auto lg:-translate-x-1/2 z-20 flex items-center gap-2 h-10 lg:h-8 px-3 rounded-md bg-white border border-slate-200 text-xs font-medium text-slate-900">
            <span
              className={`size-2 rounded-full ${STATUS_META[followedVehicle.liveStatus].dotClass}`}
            />
            <span className="truncate max-w-[140px]">
              Siguiendo · {followedVehicle.alias}
            </span>
            <button
              onClick={() => setFollowedId(null)}
              className="text-slate-400 hover:text-slate-800 ml-0.5"
              title="Dejar de seguir"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* MOBILE-FIRST BOTTOM SHEET (visible below lg, sits cleanly above bottom nav) */}
      <section className="lg:hidden shrink-0 bg-white border-t border-slate-200 z-20 flex flex-col">
        {selectedVehicle ? (
          /* Mobile Selected Vehicle Compact Sheet */
          <div className="divide-y divide-slate-200">
            <div className="px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    {selectedVehicle.alias}
                  </h3>
                  {selectedVehicle.plateNumber && (
                    <span className="font-mono text-xs text-slate-500">
                      {selectedVehicle.plateNumber}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-0.5 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 ${STATUS_META[selectedVehicle.liveStatus].textClass}`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${STATUS_META[selectedVehicle.liveStatus].dotClass}`}
                    />
                    {STATUS_META[selectedVehicle.liveStatus].label}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-slate-500 truncate">
                    {selectedVehicle.organizationName}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSelectedId(null)}
                className="flex size-9 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-800 shrink-0"
                title="Cerrar detalle"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Mobile 3-col telemetry strip */}
            <div className="grid grid-cols-3 divide-x divide-slate-200 text-xs tabular-nums">
              <div className="px-4 py-2">
                <p className="text-[10px] text-slate-400 uppercase">Velocidad</p>
                <p className="font-bold text-slate-900">
                  {selectedVehicle.live?.gpsSpeed ?? 0} km/h
                </p>
              </div>
              <div className="px-3 py-2">
                <p className="text-[10px] text-slate-400 uppercase">Batería</p>
                <p className="font-mono font-semibold text-slate-900">
                  {formatVoltage(selectedVehicle.live?.externalVoltageMv)}
                </p>
              </div>
              <div className="px-3 py-2">
                <p className="text-[10px] text-slate-400 uppercase">Reporte</p>
                <p className="font-semibold text-slate-900">
                  {formatRelativeTime(
                    selectedVehicle.live?.lastReceivedAt ??
                      selectedVehicle.lastSeenAt,
                  )}
                </p>
              </div>
            </div>

            {/* Thumb-friendly 40px action bar */}
            <div className="px-4 py-2.5 grid grid-cols-4 gap-2">
              <button
                onClick={() => setShareVehicle(selectedVehicle)}
                className="col-span-2 h-10 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Share2 className="size-4" />
                Compartir
              </button>
              <Link
                href={`/vehicles/${selectedVehicle.id}/trips`}
                className="h-10 rounded-md border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1"
              >
                <Route className="size-4" />
                Viajes
              </Link>
              <Link
                href={`/vehicles/${selectedVehicle.id}`}
                className="h-10 rounded-md border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1"
              >
                <Eye className="size-4" />
                Ver
              </Link>
            </div>
          </div>
        ) : (
          /* Mobile Collapsible Fleet List Sheet */
          <div>
            <button
              type="button"
              onClick={() => setMobileSheetOpen((o) => !o)}
              className="w-full h-12 px-4 flex items-center justify-between text-left"
            >
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-bold text-slate-900">
                  Flota ({filteredVehicles.length})
                </span>
                <span className="text-xs font-medium text-[#1d4ed8] tabular-nums">
                  {movingCount} en movimiento
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                {mobileSheetOpen ? "Ocultar" : "Unidades"}
                {mobileSheetOpen ? (
                  <ChevronDown className="size-4" />
                ) : (
                  <ChevronUp className="size-4" />
                )}
              </span>
            </button>

            {mobileSheetOpen && (
              <div className="border-t border-slate-200 flex flex-col max-h-[48dvh]">
                <div className="p-3 border-b border-slate-200 flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-3 size-4 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Buscar unidad o placa..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="w-full h-10 pl-9 pr-3 text-base bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
                    />
                  </div>
                  {user.role === "SUPER_ADMIN" && orgs.length > 0 && (
                    <select
                      value={selectedOrgId}
                      onChange={(e) => {
                        initialFitDone.current = false;
                        setSelectedOrgId(e.target.value);
                      }}
                      className="h-10 max-w-[130px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                    >
                      <option value="">Todas</option>
                      {orgs.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="overflow-y-auto divide-y divide-slate-100">
                  {filteredVehicles.map((v) => {
                    const meta = STATUS_META[v.liveStatus];
                    return (
                      <button
                        key={v.id}
                        onClick={() => selectAndFocus(v)}
                        className="w-full text-left px-4 py-3 active:bg-slate-50 flex items-center gap-3"
                      >
                        <span
                          className={`size-2 rounded-full shrink-0 ${meta.dotClass}`}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {v.alias}
                            </span>
                            <span className="text-xs font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                              {v.live?.gpsSpeed ?? 0} km/h
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-2 text-xs text-slate-500 mt-0.5">
                            <span className="truncate">
                              {v.plateNumber
                                ? `${v.plateNumber} · ${v.organizationName}`
                                : v.organizationName}
                            </span>
                            <span className="tabular-nums shrink-0">
                              {formatRelativeTime(
                                v.live?.lastReceivedAt ?? v.lastSeenAt,
                              )}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* DESKTOP RIGHT PANEL */}
      <aside className="hidden lg:flex w-76 shrink-0 flex-col bg-white border-l border-slate-200 h-full">
        {selectedVehicle ? (
          <div className="flex flex-col h-full">
            <div className="h-12 px-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                onClick={() => setSelectedId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="size-3.5" />
                <span>Flota</span>
              </button>
              <span
                className={`inline-flex items-center gap-1.5 text-xs ${STATUS_META[selectedVehicle.liveStatus].textClass}`}
              >
                <span
                  className={`size-1.5 rounded-full ${STATUS_META[selectedVehicle.liveStatus].dotClass}`}
                />
                {STATUS_META[selectedVehicle.liveStatus].label}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              <div className="p-4 space-y-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 leading-tight">
                    {selectedVehicle.alias}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {[
                      selectedVehicle.organizationName,
                      selectedVehicle.plateNumber,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {(selectedVehicle.make || selectedVehicle.model) && (
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {[
                        selectedVehicle.make,
                        selectedVehicle.model,
                        selectedVehicle.year,
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setShareVehicle(selectedVehicle)}
                    className="h-8 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold hover:bg-[#1e40af] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Share2 className="size-3.5" />
                    Compartir
                  </button>
                  <button
                    onClick={() =>
                      setFollowedId((prev) =>
                        prev === selectedVehicle.id ? null : selectedVehicle.id,
                      )
                    }
                    className={`h-8 rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                      followedId === selectedVehicle.id
                        ? "bg-[#eff6ff] border-[#1d4ed8] text-[#1d4ed8] font-semibold"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Locate className="size-3.5" />
                    {followedId === selectedVehicle.id ? "Siguiendo" : "Seguir"}
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs pt-0.5">
                  <Link
                    href={`/vehicles/${selectedVehicle.id}`}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1d4ed8] font-medium"
                  >
                    <Eye className="size-3.5" />
                    Detalle
                  </Link>
                  <span className="text-slate-300">·</span>
                  <Link
                    href={`/vehicles/${selectedVehicle.id}/trips`}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1d4ed8] font-medium"
                  >
                    <Route className="size-3.5" />
                    Viajes
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-slate-200">
                <div className="p-3.5">
                  <p className="text-[11px] text-slate-500">Velocidad</p>
                  <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {selectedVehicle.live?.gpsSpeed ?? 0}{" "}
                    <span className="text-xs font-normal text-slate-500">km/h</span>
                  </p>
                </div>
                <div className="p-3.5">
                  <p className="text-[11px] text-slate-500">Reporte</p>
                  <p className="text-sm font-semibold text-slate-900 tabular-nums mt-1">
                    {formatShortTime(
                      selectedVehicle.live?.lastReceivedAt ??
                        selectedVehicle.lastSeenAt,
                    )}
                  </p>
                </div>
              </div>

              <div className="p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Ignición</span>
                  <span className="font-medium text-slate-900">
                    {selectedVehicle.live?.ignition === true
                      ? "Encendido"
                      : selectedVehicle.live?.ignition === false
                        ? "Apagado"
                        : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Batería</span>
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatVoltage(selectedVehicle.live?.externalVoltageMv)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Satélites</span>
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {selectedVehicle.live?.satellites ?? 0}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">IMEI</span>
                  <span className="font-mono text-[11px] text-slate-700">
                    {selectedVehicle.deviceImei || "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Coordenadas</span>
                  <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                    {selectedVehicle.live
                      ? `${selectedVehicle.live.latitude.toFixed(4)}, ${selectedVehicle.live.longitude.toFixed(4)}`
                      : "—"}
                  </span>
                </div>
              </div>

              <div className="p-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Enlaces activos ({links.length})
                </p>
                {links.length === 0 ? (
                  <p className="text-xs text-slate-400">Sin enlaces activos.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {links.map((link) => (
                      <div
                        key={link.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">
                            {link.recipientName || "Enlace público"}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {link.expiresAt
                              ? `Expira ${new Date(link.expiresAt).toLocaleDateString("es-PA")}`
                              : "Permanente"}
                          </p>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() => handleCopyLink(link.id)}
                            className="p-1 text-slate-400 hover:text-[#1d4ed8]"
                            title="Copiar enlace"
                          >
                            {copiedId === link.id ? (
                              <Check className="size-3.5 text-[#1d4ed8]" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                          </button>
                          <button
                            onClick={() => handleRevokeLink(link.id)}
                            className="p-1 text-slate-400 hover:text-red-600"
                            title="Revocar"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col h-full">
            <div className="p-3 border-b border-slate-200 space-y-2 shrink-0">
              <div className="flex items-baseline justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Flota ({filteredVehicles.length})
                </h2>
                <span className="text-[11px] font-medium text-[#1d4ed8] tabular-nums">
                  {movingCount} en movimiento
                </span>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar unidad, placa..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full h-8 pl-8 pr-2.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
                />
              </div>

              {user.role === "SUPER_ADMIN" && orgs.length > 0 && (
                <select
                  value={selectedOrgId}
                  onChange={(e) => {
                    initialFitDone.current = false;
                    setSelectedOrgId(e.target.value);
                  }}
                  className="w-full h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-[#1d4ed8]"
                >
                  <option value="">Todas las organizaciones</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
              {filteredVehicles.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-400">
                  Sin vehículos coincidentes.
                </p>
              ) : (
                filteredVehicles.map((v) => {
                  const meta = STATUS_META[v.liveStatus];
                  return (
                    <button
                      key={v.id}
                      onClick={() => selectAndFocus(v)}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors flex items-center gap-2.5"
                    >
                      <span
                        className={`size-2 rounded-full shrink-0 ${meta.dotClass}`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[13px] font-semibold text-slate-900 truncate">
                            {v.alias}
                          </span>
                          <span className="text-xs font-mono font-medium text-slate-700 tabular-nums shrink-0">
                            {v.live?.gpsSpeed ?? 0} km/h
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 text-[11px] text-slate-500 mt-0.5">
                          <span className="truncate">
                            {v.plateNumber
                              ? `${v.plateNumber} · ${v.organizationName}`
                              : v.organizationName}
                          </span>
                          <span className="tabular-nums shrink-0">
                            {formatRelativeTime(
                              v.live?.lastReceivedAt ?? v.lastSeenAt,
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </aside>

      {shareVehicle && (
        <ShareLinkModal
          vehicleId={shareVehicle.id}
          vehicleAlias={shareVehicle.alias}
          onClose={() => setShareVehicle(null)}
        />
      )}
    </div>
  );
}
