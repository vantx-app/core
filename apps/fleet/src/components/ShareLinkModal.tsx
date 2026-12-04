"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Trash2, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { TrackingLinkRecord } from "@/lib/types";

interface ShareLinkModalProps {
  vehicleId: string;
  vehicleAlias: string;
  onClose: () => void;
}

export default function ShareLinkModal({
  vehicleId,
  vehicleAlias,
  onClose,
}: ShareLinkModalProps) {
  const [links, setLinks] = useState<TrackingLinkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [recipientName, setRecipientName] = useState("");
  const [durationOption, setDurationOption] = useState("permanent");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLinks = async () => {
    try {
      setLoading(true);
      const data = await apiFetch<TrackingLinkRecord[]>(
        `/v1/vehicles/${vehicleId}/tracking-links`,
      );
      setLinks(data);
    } catch (err: any) {
      setError(err?.message || "No se pudieron cargar los enlaces");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLinks();
  }, [vehicleId]);

  const buildPublicUrl = (linkId: string) =>
    typeof window !== "undefined"
      ? `${window.location.origin}/track/${linkId}`
      : `https://fleet.vantx.app/track/${linkId}`;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setCreating(true);
      setError(null);
      const expiresInHours =
        durationOption === "permanent" ? null : parseInt(durationOption, 10);
      await apiFetch(`/v1/vehicles/${vehicleId}/tracking-links`, {
        method: "POST",
        body: JSON.stringify({
          recipientName: recipientName.trim() || undefined,
          expiresInHours,
        }),
      });
      setRecipientName("");
      await loadLinks();
    } catch (err: any) {
      setError(err?.message || "Error al crear enlace");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (linkId: string) => {
    try {
      await apiFetch(`/v1/tracking-links/${linkId}/revoke`, { method: "POST" });
      await loadLinks();
    } catch (err: any) {
      setError(err?.message || "Error al revocar enlace");
    }
  };

  const handleCopy = async (linkId: string) => {
    await navigator.clipboard.writeText(buildPublicUrl(linkId));
    setCopiedId(linkId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="fixed inset-0 bg-slate-900/35 z-0" onClick={onClose} />

      <div
        className="relative w-full sm:max-w-md bg-white border-t sm:border border-slate-200 rounded-t-xl sm:rounded-lg overflow-hidden text-slate-900 z-10 max-h-[88dvh] flex flex-col"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {/* Mobile drag affordance */}
        <div className="sm:hidden flex justify-center pt-2 pb-1">
          <span className="w-9 h-1 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Enlaces de rastreo
            </h3>
            <p className="text-xs text-slate-500">{vehicleAlias}</p>
          </div>
          <button
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="overflow-y-auto divide-y divide-slate-200">
          <form onSubmit={handleCreate} className="p-4 sm:p-5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Destinatario
                </label>
                <input
                  type="text"
                  placeholder="Ej. Propietario, Cliente"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  className="w-full h-10 sm:h-9 px-3 text-base sm:text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#1d4ed8]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Vigencia
                </label>
                <select
                  value={durationOption}
                  onChange={(e) => setDurationOption(e.target.value)}
                  className="w-full h-10 sm:h-9 px-2.5 text-base sm:text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#1d4ed8]"
                >
                  <option value="permanent">Permanente</option>
                  <option value="24">24 horas</option>
                  <option value="72">3 días</option>
                  <option value="168">7 días</option>
                  <option value="720">30 días</option>
                </select>
              </div>
            </div>

            {error && (
              <p className="text-xs text-red-600 font-medium">{error}</p>
            )}

            <button
              type="submit"
              disabled={creating}
              className="w-full h-10 sm:h-9 rounded-md bg-[#1d4ed8] text-white text-sm sm:text-xs font-semibold hover:bg-[#1e40af] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {creating && <Loader2 className="size-4 animate-spin" />}
              {creating ? "Generando..." : "Generar enlace"}
            </button>
          </form>

          <div className="p-4 sm:p-5 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Activos ({links.filter((l) => l.isActive).length})
            </p>

            {loading ? (
              <p className="text-xs text-slate-400 py-3">Cargando...</p>
            ) : links.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Sin enlaces creados.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border-t border-slate-200">
                {links.map((link) => {
                  const expired =
                    link.expiresAt != null &&
                    new Date() > new Date(link.expiresAt);
                  const valid = link.isActive && !expired;
                  const url = buildPublicUrl(link.id);
                  return (
                    <div
                      key={link.id}
                      className={`py-3 space-y-1.5 ${!valid ? "opacity-45" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm sm:text-xs font-semibold text-slate-900 truncate">
                            {link.recipientName || "Enlace público"}
                          </p>
                          <p className="text-xs sm:text-[11px] text-slate-500 tabular-nums">
                            {valid
                              ? link.expiresAt
                                ? `Expira ${new Date(link.expiresAt).toLocaleDateString("es-PA")}`
                                : "Permanente"
                              : "Revocado / Expirado"}
                          </p>
                        </div>
                        {valid && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => handleCopy(link.id)}
                              className="flex size-9 sm:size-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:text-[#1d4ed8]"
                              title="Copiar enlace"
                            >
                              {copiedId === link.id ? (
                                <Check className="size-4 text-[#1d4ed8]" />
                              ) : (
                                <Copy className="size-4" />
                              )}
                            </button>
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex size-9 sm:size-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:text-slate-900"
                              title="Abrir"
                            >
                              <ExternalLink className="size-4" />
                            </a>
                            <button
                              onClick={() => handleRevoke(link.id)}
                              className="flex size-9 sm:size-8 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-red-600"
                              title="Revocar"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="truncate font-mono text-[11px] text-slate-500 select-all">
                        {url}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
