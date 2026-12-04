"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import AppShell from "@/components/AppShell";
import { apiFetch } from "@/lib/api";
import { formatRelativeTime, formatVoltage } from "@/lib/format";
import type {
  AdminUserRecord,
  AuthUser,
  DeviceAssetCategory,
  HardwareDeviceRecord,
  OrganizationRecord,
} from "@/lib/types";

function AdminConsole({ user }: { user: AuthUser }) {
  const [tab, setTab] = useState<"orgs" | "users" | "hardware">("orgs");
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [devices, setDevices] = useState<HardwareDeviceRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [orgName, setOrgName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uName, setUName] = useState("");
  const [uPassword, setUPassword] = useState("");
  const [uRole, setURole] = useState<"ORG_ADMIN" | "ORG_VIEWER" | "SUPER_ADMIN">(
    "ORG_ADMIN",
  );
  const [uOrgId, setUOrgId] = useState("");
  const [assignImei, setAssignImei] = useState<string | null>(null);
  const [assignOrgId, setAssignOrgId] = useState("");
  const [assignAlias, setAssignAlias] = useState("");
  const [assignCategory, setAssignCategory] =
    useState<DeviceAssetCategory>("SEMI_TRUCK");

  const loadAll = async () => {
    try {
      const [o, u, d] = await Promise.all([
        apiFetch<OrganizationRecord[]>("/v1/organizations"),
        apiFetch<AdminUserRecord[]>("/v1/organizations/users"),
        apiFetch<HardwareDeviceRecord[]>("/v1/hardware/devices"),
      ]);
      setOrgs(o);
      setUsers(u);
      setDevices(d);
    } catch (err: any) {
      setError(err?.message || "Error cargando datos de Ops");
    }
  };

  useEffect(() => {
    if (user.role === "SUPER_ADMIN") loadAll();
  }, [user.role]);

  if (user.role !== "SUPER_ADMIN") {
    return (
      <div className="max-w-md mx-auto py-16 text-center px-4">
        <p className="text-sm font-semibold text-slate-900">Acceso restringido</p>
        <p className="text-xs text-slate-500 mt-1">
          Exclusivo para VantX Super Admin.
        </p>
      </div>
    );
  }

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      await apiFetch("/v1/organizations", {
        method: "POST",
        body: JSON.stringify({ name: orgName }),
      });
      setOrgName("");
      setNotice("Organización creada.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message);
    }
  };

  const handleToggleOrg = async (org: OrganizationRecord) => {
    const nextStatus = org.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    await apiFetch(`/v1/organizations/${org.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadAll();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      await apiFetch("/v1/organizations/users", {
        method: "POST",
        body: JSON.stringify({
          email: uEmail,
          fullName: uName,
          password: uPassword,
          role: uRole,
          orgId: uRole === "SUPER_ADMIN" ? null : uOrgId || null,
        }),
      });
      setUEmail("");
      setUName("");
      setUPassword("");
      setNotice("Usuario creado.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message);
    }
  };

  const handleToggleUser = async (u: AdminUserRecord) => {
    await apiFetch(`/v1/organizations/users/${u.id}`, {
      method: "PATCH",
      body: JSON.stringify({ isActive: !u.isActive }),
    });
    await loadAll();
  };

  const handleAssignDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignImei || !assignOrgId || !assignAlias.trim()) return;
    try {
      setError(null);
      await apiFetch("/v1/vehicles", {
        method: "POST",
        body: JSON.stringify({
          orgId: assignOrgId,
          alias: assignAlias.trim(),
          category: assignCategory,
          deviceImei: assignImei,
        }),
      });
      await apiFetch(`/v1/hardware/devices/${assignImei}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "ACTIVE",
          label: assignAlias.trim(),
          category: assignCategory,
        }),
      });
      setAssignImei(null);
      setAssignAlias("");
      setNotice("Dispositivo asignado.");
      await loadAll();
    } catch (err: any) {
      setError(err?.message);
    }
  };

  const tabClass = (active: boolean) =>
    `pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
      active
        ? "border-[#1d4ed8] text-[#1d4ed8]"
        : "border-transparent text-slate-500 hover:text-slate-900"
    }`;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
      <div className="space-y-3 border-b border-slate-200">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Administración
          </h1>
          <p className="text-xs text-slate-500">
            Organizaciones, cuentas y dispositivos Teltonika
          </p>
        </div>

        <div className="flex items-center gap-6 overflow-x-auto">
          <button
            onClick={() => setTab("orgs")}
            className={tabClass(tab === "orgs")}
          >
            Organizaciones ({orgs.length})
          </button>
          <button
            onClick={() => setTab("users")}
            className={tabClass(tab === "users")}
          >
            Usuarios ({users.length})
          </button>
          <button
            onClick={() => setTab("hardware")}
            className={tabClass(tab === "hardware")}
          >
            Dispositivos ({devices.length})
          </button>
        </div>
      </div>

      {error && <p className="text-xs font-medium text-red-600">{error}</p>}
      {notice && <p className="text-xs font-medium text-[#1d4ed8]">{notice}</p>}

      {tab === "orgs" && (
        <div className="space-y-4">
          <form onSubmit={handleCreateOrg} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              placeholder="Nueva organización (ej. Transportes Istmo)"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="h-10 sm:h-8 flex-1 px-3 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            />
            <button
              type="submit"
              className="h-10 sm:h-8 px-4 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold hover:bg-[#1e40af] inline-flex items-center justify-center gap-1"
            >
              <Plus className="size-3.5" /> Crear
            </button>
          </form>

          {/* Desktop table */}
          <table className="hidden md:table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-4">Organización</th>
                <th className="py-2 px-3">Slug</th>
                <th className="py-2 px-3 text-right">Vehículos</th>
                <th className="py-2 px-3 text-right">Usuarios</th>
                <th className="py-2 pl-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {orgs.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">
                    {o.name}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                    {o.slug}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs text-slate-700">
                    {o._count?.vehicles ?? 0}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs text-slate-700">
                    {o._count?.users ?? 0}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      onClick={() => handleToggleOrg(o)}
                      className={`text-xs font-semibold hover:underline ${
                        o.status === "ACTIVE" ? "text-[#1d4ed8]" : "text-red-600"
                      }`}
                    >
                      {o.status === "ACTIVE" ? "Activa" : "Suspendida"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Mobile list */}
          <div className="md:hidden divide-y divide-slate-200">
            {orgs.map((o) => (
              <div
                key={o.id}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {o.name}
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {o._count?.vehicles ?? 0} vehículos · {o._count?.users ?? 0}{" "}
                    usuarios
                  </p>
                </div>
                <button
                  onClick={() => handleToggleOrg(o)}
                  className={`h-8 px-3 rounded-md border text-xs font-semibold shrink-0 ${
                    o.status === "ACTIVE"
                      ? "border-slate-200 text-[#1d4ed8]"
                      : "border-red-200 text-red-600"
                  }`}
                >
                  {o.status === "ACTIVE" ? "Activa" : "Suspendida"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "users" && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <input
              type="text"
              required
              placeholder="Nombre completo"
              value={uName}
              onChange={(e) => setUName(e.target.value)}
              className="h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            />
            <input
              type="email"
              required
              placeholder="Correo"
              value={uEmail}
              onChange={(e) => setUEmail(e.target.value)}
              className="h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Contraseña (min 8)"
              value={uPassword}
              onChange={(e) => setUPassword(e.target.value)}
              className="h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            />
            <select
              value={uOrgId}
              onChange={(e) => setUOrgId(e.target.value)}
              className="h-10 sm:h-8 px-2 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
            >
              <option value="">Organización...</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <select
                value={uRole}
                onChange={(e) => setURole(e.target.value as any)}
                className="h-10 sm:h-8 flex-1 px-2 text-base sm:text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#1d4ed8]"
              >
                <option value="ORG_ADMIN">Org Admin</option>
                <option value="ORG_VIEWER">Lectura</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
              <button
                type="submit"
                className="h-10 sm:h-8 px-4 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold hover:bg-[#1e40af]"
              >
                Crear
              </button>
            </div>
          </form>

          <table className="hidden md:table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-4">Usuario</th>
                <th className="py-2 px-3">Rol</th>
                <th className="py-2 px-3">Organización</th>
                <th className="py-2 pl-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 pr-4">
                    <span className="font-semibold text-slate-900">
                      {u.fullName}
                    </span>
                    <span className="text-xs text-slate-500 ml-2">
                      {u.email}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">{u.role}</td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">
                    {u.organization?.name || "Global"}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      onClick={() => handleToggleUser(u)}
                      className={`text-xs font-semibold hover:underline ${
                        u.isActive ? "text-[#1d4ed8]" : "text-red-600"
                      }`}
                    >
                      {u.isActive ? "Activo" : "Inactivo"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="md:hidden divide-y divide-slate-200">
            {users.map((u) => (
              <div
                key={u.id}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {u.fullName}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {u.email} · {u.organization?.name || "Global"}
                  </p>
                </div>
                <button
                  onClick={() => handleToggleUser(u)}
                  className={`h-8 px-3 rounded-md border text-xs font-semibold shrink-0 ${
                    u.isActive
                      ? "border-slate-200 text-[#1d4ed8]"
                      : "border-red-200 text-red-600"
                  }`}
                >
                  {u.isActive ? "Activo" : "Inactivo"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "hardware" && (
        <div className="space-y-4">
          {assignImei && (
            <form
              onSubmit={handleAssignDevice}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-3 border border-[#1d4ed8]/30 bg-[#eff6ff]/40 rounded-md"
            >
              <input
                type="text"
                required
                placeholder={`Alias para ${assignImei}`}
                value={assignAlias}
                onChange={(e) => setAssignAlias(e.target.value)}
                className="h-10 sm:h-8 px-3 sm:px-2.5 text-base sm:text-xs bg-white border border-slate-200 rounded-md"
              />
              <select
                required
                value={assignOrgId}
                onChange={(e) => setAssignOrgId(e.target.value)}
                className="h-10 sm:h-8 px-2 text-base sm:text-xs bg-white border border-slate-200 rounded-md"
              >
                <option value="">Organización...</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <select
                value={assignCategory}
                onChange={(e) =>
                  setAssignCategory(e.target.value as DeviceAssetCategory)
                }
                className="h-10 sm:h-8 px-2 text-base sm:text-xs bg-white border border-slate-200 rounded-md"
              >
                <option value="SEMI_TRUCK">Mula / Cabezal</option>
                <option value="BOX_TRUCK">Camión Cerrado</option>
                <option value="SEDAN">Sedán</option>
                <option value="HEAVY_EQUIPMENT">Maquinaria</option>
                <option value="OTHER">Otro</option>
              </select>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="h-10 sm:h-8 flex-1 rounded-md bg-[#1d4ed8] text-white text-xs font-semibold"
                >
                  Asignar
                </button>
                <button
                  type="button"
                  onClick={() => setAssignImei(null)}
                  className="h-10 sm:h-8 px-3 rounded-md border border-slate-200 bg-white text-xs text-slate-600"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          <table className="hidden md:table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-4">IMEI / Modelo</th>
                <th className="py-2 px-3">Asignación</th>
                <th className="py-2 px-3">GPS</th>
                <th className="py-2 px-3 text-right">Batería</th>
                <th className="py-2 px-3">Último reporte</th>
                <th className="py-2 pl-3 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {devices.map((d) => (
                <tr key={d.imei} className="hover:bg-slate-50/80">
                  <td className="py-2.5 pr-4">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {d.imei}
                    </span>
                    <span className="text-[11px] text-slate-500 ml-2">
                      {d.model}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-xs text-slate-700">
                    {d.assignedVehicle ? (
                      <span>
                        {d.assignedVehicle.alias}{" "}
                        <span className="text-slate-400">
                          · {d.assignedVehicle.organization.name}
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-400">Sin asignar</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-xs tabular-nums text-slate-600">
                    {d.readiness.hasGpsFix ? "OK" : "Sin fix"} (
                    {d.readiness.satellites} sats)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-700">
                    {formatVoltage(d.readiness.externalVoltageMv)}
                  </td>
                  <td className="py-2.5 px-3 text-xs tabular-nums text-slate-500">
                    {formatRelativeTime(d.lastSeenAt)}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    {!d.assignedVehicle ? (
                      <button
                        onClick={() => {
                          setAssignImei(d.imei);
                          setAssignAlias(d.label || "");
                        }}
                        className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                      >
                        Asignar
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">Activo</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="md:hidden divide-y divide-slate-200">
            {devices.map((d) => (
              <div key={d.imei} className="py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-900">
                    {d.imei}
                  </span>
                  <span className="text-xs text-slate-500">{d.model}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                  <span>
                    {d.assignedVehicle
                      ? `${d.assignedVehicle.alias} · ${d.assignedVehicle.organization.name}`
                      : "Sin asignar"}
                  </span>
                  <span>
                    {formatVoltage(d.readiness.externalVoltageMv)} ·{" "}
                    {formatRelativeTime(d.lastSeenAt)}
                  </span>
                </div>
                {!d.assignedVehicle && (
                  <button
                    onClick={() => {
                      setAssignImei(d.imei);
                      setAssignAlias(d.label || "");
                    }}
                    className="mt-1 h-9 w-full rounded-md bg-[#1d4ed8] text-white text-xs font-semibold"
                  >
                    Asignar a vehículo
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminPage() {
  return <AppShell>{(user) => <AdminConsole user={user} />}</AppShell>;
}
