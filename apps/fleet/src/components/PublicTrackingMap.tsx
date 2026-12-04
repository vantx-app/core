"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import {
  AlertTriangle,
  Compass,
  ExternalLink,
  Layers,
  MapPin,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { apiFetch, loadRuntimeConfig } from "@/lib/api";
import {
  animateMarkerPosition,
  buildVehicleMarker,
  DEFAULT_MAP_CONFIG,
  formatDistanceKm,
  formatRelativeTime,
  haversineKm,
  PANAMA_CENTER,
  SATELLITE_MAP_STYLE,
  STATUS_META,
  STREETS_MAP_STYLE,
} from "@/lib/format";
import type { PublicTrackingDetails } from "@/lib/types";

interface PublicTrackingMapProps {
  linkId: string;
  initialDetails: PublicTrackingDetails;
}

export default function PublicTrackingMap({
  linkId,
  initialDetails,
}: PublicTrackingMapProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const markerElsRef = useRef<{
    masterEl: HTMLDivElement;
    pinContainer: HTMLDivElement;
  } | null>(null);
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<[number, number] | null>(null);
  const isFollowingRef = useRef(true);

  const [details, setDetails] = useState<PublicTrackingDetails>(initialDetails);
  const [isFollowing, setIsFollowingState] = useState(true);
  const [satellite, setSatellite] = useState(false);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const setIsFollowing = (val: boolean) => {
    setIsFollowingState(val);
    isFollowingRef.current = val;
  };

  const statusMeta = useMemo(
    () => STATUS_META[details.currentStatus] || STATUS_META.STOPPED,
    [details.currentStatus],
  );

  const distance = useMemo(() => {
    if (!userLocation || details.lastLat == null || details.lastLng == null)
      return null;
    return haversineKm(
      userLocation.lat,
      userLocation.lng,
      details.lastLat,
      details.lastLng,
    );
  }, [userLocation, details.lastLat, details.lastLng]);

  const updateMarker = (
    latitude: number,
    longitude: number,
    angle: number,
    status: PublicTrackingDetails["currentStatus"],
  ) => {
    if (!markerRef.current) return;
    const from = lastCoordsRef.current;
    const to: [number, number] = [longitude, latitude];

    if (from && (from[0] !== to[0] || from[1] !== to[1])) {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      animationRef.current = animateMarkerPosition(
        markerRef.current,
        from,
        to,
        900,
        () => {
          animationRef.current = null;
        },
      );
    } else {
      markerRef.current.setLngLat(to);
    }

    lastCoordsRef.current = to;
    if (markerElsRef.current) {
      markerElsRef.current.pinContainer.style.transform = `rotate(${angle}deg)`;
      markerElsRef.current.masterEl.setAttribute("data-status", status);
    }
  };

  useEffect(() => {
    let cancelled = false;
    loadRuntimeConfig().then((cfg) => {
      if (cancelled || !mapContainer.current || map.current) return;
      if (!cfg.mapboxToken) {
        setTokenMissing(true);
        return;
      }

      mapboxgl.accessToken = cfg.mapboxToken;
      const initialLat = initialDetails.lastLat ?? PANAMA_CENTER[1];
      const initialLng = initialDetails.lastLng ?? PANAMA_CENTER[0];
      const initialAngle = initialDetails.lastAngle ?? 0;

      const mapInstance = new mapboxgl.Map({
        ...DEFAULT_MAP_CONFIG,
        container: mapContainer.current,
        center: [initialLng, initialLat],
        zoom: initialDetails.lastLat != null ? 15 : 11,
        attributionControl: false,
      });

      mapInstance.addControl(
        new mapboxgl.AttributionControl({ compact: true }),
        "bottom-left",
      );

      mapInstance.on("movestart", (e) => {
        if (e.originalEvent) setIsFollowing(false);
      });

      const { masterEl, pinContainer } = buildVehicleMarker(
        initialDetails.currentStatus,
        initialAngle,
      );

      const newMarker = new mapboxgl.Marker({
        element: masterEl,
        rotationAlignment: "map",
        pitchAlignment: "map",
      })
        .setLngLat([initialLng, initialLat])
        .addTo(mapInstance);

      map.current = mapInstance;
      markerRef.current = newMarker;
      markerElsRef.current = { masterEl, pinContainer };
      lastCoordsRef.current = [initialLng, initialLat];
    });

    return () => {
      cancelled = true;
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      markerRef.current?.remove();
      userMarkerRef.current?.remove();
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    map.current.setStyle(satellite ? SATELLITE_MAP_STYLE : STREETS_MAP_STYLE);
  }, [satellite]);

  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;

    const applyUpdate = (patch: Partial<PublicTrackingDetails>) => {
      setDetails((prev) => {
        const next = { ...prev, ...patch };
        if (next.lastLat != null && next.lastLng != null) {
          updateMarker(
            next.lastLat,
            next.lastLng,
            next.lastAngle ?? 0,
            next.currentStatus,
          );
          if (map.current && isFollowingRef.current) {
            map.current.flyTo({
              center: [next.lastLng, next.lastLat],
              zoom: Math.max(map.current.getZoom(), 15),
              duration: 900,
            });
          }
        }
        return next;
      });
    };

    loadRuntimeConfig().then((cfg) => {
      if (cancelled) return;
      const base = cfg.apiUrl.replace(/\/+$/, "");
      es = new EventSource(`${base}/v1/public/track/${linkId}/stream`);
      es.addEventListener("location", (ev: MessageEvent) => {
        try {
          applyUpdate(JSON.parse(ev.data));
        } catch {
          // ignore
        }
      });
    });

    const poll = setInterval(() => {
      apiFetch<PublicTrackingDetails>(`/v1/public/track/${linkId}`)
        .then(applyUpdate)
        .catch(() => {});
    }, 10_000);

    return () => {
      cancelled = true;
      clearInterval(poll);
      es?.close();
    };
  }, [linkId]);

  const handleCenterMap = () => {
    setIsFollowing(true);
    if (map.current && details.lastLat != null && details.lastLng != null) {
      map.current.flyTo({
        center: [details.lastLng, details.lastLat],
        zoom: 15,
        duration: 800,
      });
    }
  };

  const handleShowUserLocation = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setLocationError("Tu navegador no soporta geolocalización");
      return;
    }
    setIsLocating(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setUserLocation({ lat: latitude, lng: longitude });
        setIsLocating(false);

        if (!map.current) return;
        setIsFollowing(false);

        if (!userMarkerRef.current) {
          const el = document.createElement("div");
          el.className = "user-location-marker";
          const pulse = document.createElement("div");
          pulse.className = "user-location-pulse";
          const dot = document.createElement("div");
          dot.className = "user-location-dot";
          el.appendChild(pulse);
          el.appendChild(dot);

          userMarkerRef.current = new mapboxgl.Marker({ element: el })
            .setLngLat([longitude, latitude])
            .addTo(map.current);
        } else {
          userMarkerRef.current.setLngLat([longitude, latitude]);
        }

        if (details.lastLat != null && details.lastLng != null) {
          const bounds = new mapboxgl.LngLatBounds()
            .extend([details.lastLng, details.lastLat])
            .extend([longitude, latitude]);
          map.current.fitBounds(bounds, {
            padding: 80,
            maxZoom: 15,
            duration: 900,
          });
        }
      },
      (err) => {
        setIsLocating(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? "Permiso de ubicación denegado"
            : "No se pudo obtener tu ubicación",
        );
        setTimeout(() => setLocationError(null), 3000);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  const googleMapsUrl =
    details.lastLat != null && details.lastLng != null
      ? `https://www.google.com/maps?q=${details.lastLat},${details.lastLng}`
      : null;

  return (
    <div className="flex flex-col h-dvh w-screen bg-white text-slate-900 overflow-hidden">
      {/* Mobile-first top header — clean 2-row rhythm on phone, single bar on desktop */}
      <header className="shrink-0 bg-white border-b border-slate-200 px-4 py-2.5 z-20">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Logo size={22} showText={false} />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <h1 className="text-sm font-bold text-slate-900 truncate">
                  {details.alias}
                </h1>
                {details.plateNumber && (
                  <span className="font-mono text-xs text-slate-500 shrink-0">
                    {details.plateNumber}
                  </span>
                )}
              </div>
              {details.recipientName && (
                <p className="text-[11px] text-slate-500 truncate">
                  {details.recipientName}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs shrink-0">
            <span className={`size-2 rounded-full ${statusMeta.dotClass}`} />
            <span className={statusMeta.textClass}>{statusMeta.label}</span>
          </div>
        </div>

        {details.unplugged && (
          <div className="mt-2 pt-2 border-t border-red-100 flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>Alerta: dispositivo desconectado de la batería.</span>
          </div>
        )}
        {locationError && (
          <p className="mt-1 text-xs font-medium text-red-600">
            {locationError}
          </p>
        )}
      </header>

      {/* Full-bleed Map */}
      <div className="relative flex-1 min-h-0">
        {tokenMissing ? (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center gap-2">
            <AlertTriangle className="size-7 text-slate-400" />
            <p className="text-sm font-semibold text-slate-900">
              Token de Mapbox no configurado
            </p>
          </div>
        ) : (
          <div ref={mapContainer} className="w-full h-full" />
        )}

        {/* Thumb-friendly 44px flat map controls */}
        <div className="absolute bottom-4 right-3 z-10 flex flex-col bg-white border border-slate-200 rounded-md overflow-hidden divide-y divide-slate-200">
          <button
            onClick={() => setSatellite((s) => !s)}
            className={`flex size-11 sm:size-9 items-center justify-center transition-colors ${
              satellite
                ? "bg-[#1d4ed8] text-white"
                : "text-slate-600 hover:bg-slate-50"
            }`}
            title={satellite ? "Vista calles" : "Vista satélite"}
          >
            <Layers className="size-4" />
          </button>

          <button
            onClick={handleCenterMap}
            className={`flex size-11 sm:size-9 items-center justify-center transition-colors ${
              isFollowing
                ? "bg-[#1d4ed8] text-white"
                : "text-slate-600 hover:bg-slate-50"
            }`}
            title={isFollowing ? "Siguiendo vehículo" : "Centrar en vehículo"}
          >
            <Compass className="size-4" />
          </button>

          <button
            onClick={handleShowUserLocation}
            disabled={isLocating}
            className={`flex size-11 sm:size-9 items-center justify-center transition-colors ${
              userLocation
                ? "bg-[#1d4ed8] text-white"
                : "text-slate-600 hover:bg-slate-50"
            }`}
            title="Mi ubicación"
          >
            <MapPin className={`size-4 ${isLocating ? "opacity-50" : ""}`} />
          </button>
        </div>
      </div>

      {/* Thumb-Zone Bottom Telemetry Strip — ideal for phones on the move */}
      <footer
        className="shrink-0 bg-white border-t border-slate-200 px-4 py-2.5 z-20"
        style={{ paddingBottom: "calc(0.625rem + env(safe-area-inset-bottom))" }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center divide-x divide-slate-200 text-xs tabular-nums">
            <div className="pr-3">
              <p className="text-[10px] text-slate-400 uppercase font-medium">
                Velocidad
              </p>
              <p className="font-bold text-slate-900 text-sm">
                {details.gpsSpeed} <span className="text-[11px] font-normal text-slate-500">km/h</span>
              </p>
            </div>
            <div className="px-3">
              <p className="text-[10px] text-slate-400 uppercase font-medium">
                Reporte
              </p>
              <p className="font-semibold text-slate-900">
                {formatRelativeTime(details.lastReceivedAt ?? details.lastSeenAt)}
              </p>
            </div>
            {distance !== null && (
              <div className="pl-3">
                <p className="text-[10px] text-slate-400 uppercase font-medium">
                  Distancia
                </p>
                <p className="font-semibold text-slate-900">
                  {formatDistanceKm(distance)}
                </p>
              </div>
            )}
          </div>

          {googleMapsUrl && (
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="h-10 px-3.5 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold hover:bg-[#1e40af] inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <span>Abrir mapa</span>
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </footer>
    </div>
  );
}
