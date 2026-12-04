"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Eye, Route, Search, Share2 } from "lucide-react";
import AppShell from "@/components/AppShell";
import ShareLinkModal from "@/components/ShareLinkModal";
import { apiFetch } from "@/lib/api";
import {
  CATEGORY_LABELS,
  formatRelativeTime,
  formatVoltage,
  STATUS_META,
} from "@/lib/format";
import type { AuthUser, FleetVehicle, OrganizationRecord } from "@/lib/types";

function VehiclesContent({ user }: { user: AuthUser }) {
  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [orgFilter, setOrgFilter] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [shareVehicle, setShareVehicle] = useState<FleetVehicle | null>(null);

  useEffect(() => {
    setLoading(true);
    const q = orgFilter ? `?orgId=${encodeURIComponent(orgFilter)}` : "";
    apiFetch<FleetVehicle[]>(`/v1/vehicles${q}`)
      .then(setVehicles)
      .finally(() => setLoading(false));

    if (user.role === "SUPER_ADMIN") {
      apiFetch<OrganizationRecord[]>("/v1/organizations")
        .then(setOrgs)
        .catch(() => {});
    }
  }, [user.role, orgFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vehicles;
    return vehicles.filter(
      (v) =>
        v.alias.toLowerCase().includes(q) ||
        (v.plateNumber || "").toLowerCase().includes(q) ||
        (v.make || "").toLowerCase().includes(q) ||
        (v.model || "").toLowerCase().includes(q) ||
        v.organizationName.toLowerCase().includes(q) ||
        (v.deviceImei || "").includes(q),
    );
  }, [vehicles, search]);

  const counts = useMemo(() => {
    let moving = 0;
    let online = 0;
    for (const v of filtered) {
      if (v.liveStatus === "MOVING") moving++;
      if (v.liveStatus !== "OFFLINE") online++;
    }
    return { total: filtered.length, moving, online };
  }, [filtered]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5">
      {/* Mobile-first compact header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Vehículos
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {counts.total} unidades · {counts.online} en línea ·{" "}
            <span className="text-[#1d4ed8] font-medium">
              {counts.moving} en movimiento
            </span>
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="pointer-events-none absolute left-3 top-3 sm:top-2 size-4 sm:size-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar unidad, placa, IMEI..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 sm:h-8 w-full sm:w-56 pl-9 sm:pl-8 pr-3 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            />
          </div>

          {user.role === "SUPER_ADMIN" && orgs.length > 0 && (
            <select
              value={orgFilter}
              onChange={(e) => setOrgFilter(e.target.value)}
              className="h-10 sm:h-8 w-full sm:w-auto px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-[#1d4ed8]"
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
      </div>

      {loading ? (
        <div className="py-16 text-center text-xs text-slate-400">
          Cargando unidades...
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-xs text-slate-500">
          No se encontraron vehículos.
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-4">Unidad</th>
                  <th className="py-2.5 px-3">Placa</th>
                  <th className="py-2.5 px-3">Organización</th>
                  <th className="py-2.5 px-3">Estado</th>
                  <th className="py-2.5 px-3 text-right">Velocidad</th>
                  <th className="py-2.5 px-3 text-right">Batería</th>
                  <th className="py-2.5 px-3">Reporte</th>
                  <th className="py-2.5 pl-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-[13px]">
                {filtered.map((v) => {
                  const meta = STATUS_META[v.liveStatus];
                  return (
                    <tr
                      key={v.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-2.5 pr-4">
                        <Link
                          href={`/vehicles/${v.id}`}
                          className="font-semibold text-slate-900 hover:text-[#1d4ed8]"
                        >
                          {v.alias}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {[v.make, v.model, v.year].filter(Boolean).join(" ") ||
                            CATEGORY_LABELS[v.category]}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-700">
                        {v.plateNumber || "—"}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600">
                        {v.organizationName}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs ${meta.textClass}`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${meta.dotClass}`}
                          />
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs font-medium text-slate-900 tabular-nums">
                        {v.live ? `${v.live.gpsSpeed} km/h` : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {formatVoltage(v.live?.externalVoltageMv)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 tabular-nums">
                        {formatRelativeTime(v.live?.lastReceivedAt ?? v.lastSeenAt)}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Link
                            href={`/vehicles/${v.id}`}
                            className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                            title="Ver detalle"
                          >
                            <Eye className="size-3.5" />
                          </Link>
                          <Link
                            href={`/vehicles/${v.id}/trips`}
                            className="p-1.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                            title="Historial de viajes"
                          >
                            <Route className="size-3.5" />
                          </Link>
                          <button
                            onClick={() => setShareVehicle(v)}
                            className="p-1.5 rounded text-slate-500 hover:text-[#1d4ed8] hover:bg-[#eff6ff]"
                            title="Compartir enlace"
                          >
                            <Share2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile-First Touch-Friendly List */}
          <div className="md:hidden divide-y divide-slate-200">
            {filtered.map((v) => {
              const meta = STATUS_META[v.liveStatus];
              return (
                <div key={v.id} className="py-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/vehicles/${v.id}`}
                        className="text-sm font-bold text-slate-900 block truncate"
                      >
                        {v.alias}
                      </Link>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {[
                          v.plateNumber,
                          [v.make, v.model].filter(Boolean).join(" "),
                          v.organizationName,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs shrink-0 ${meta.textClass}`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${meta.dotClass}`}
                      />
                      {meta.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                    <span className="font-mono font-semibold text-slate-900">
                      {v.live ? `${v.live.gpsSpeed} km/h` : "—"}
                    </span>
                    <span className="font-mono">
                      {formatVoltage(v.live?.externalVoltageMv)}
                    </span>
                    <span className="text-slate-500">
                      {formatRelativeTime(v.live?.lastReceivedAt ?? v.lastSeenAt)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <Link
                      href={`/vehicles/${v.id}`}
                      className="h-9 rounded-md border border-slate-200 text-xs font-medium text-slate-700 inline-flex items-center justify-center gap-1.5"
                    >
                      <Eye className="size-3.5" />
                      Detalle
                    </Link>
                    <Link
                      href={`/vehicles/${v.id}/trips`}
                      className="h-9 rounded-md border border-slate-200 text-xs font-medium text-slate-700 inline-flex items-center justify-center gap-1.5"
                    >
                      <Route className="size-3.5" />
                      Viajes
                    </Link>
                    <button
                      onClick={() => setShareVehicle(v)}
                      className="h-9 rounded-md bg-[#1d4ed8] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
                    >
                      <Share2 className="size-3.5" />
                      Compartir
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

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

export default function VehiclesPage() {
  return <AppShell>{(user) => <VehiclesContent user={user} />}</AppShell>;
}
