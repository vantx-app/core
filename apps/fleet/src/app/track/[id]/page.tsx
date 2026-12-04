"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import PublicTrackingMap from "@/components/PublicTrackingMap";
import { apiFetch } from "@/lib/api";
import type { PublicTrackingDetails } from "@/lib/types";

export default function PublicTrackPage() {
  const params = useParams();
  const id = params.id as string;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<PublicTrackingDetails | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);

    apiFetch<PublicTrackingDetails>(`/v1/public/track/${id}`)
      .then((data) => {
        if (active) setDetails(data);
      })
      .catch((err: any) => {
        if (active) {
          setError(
            err?.message || "El enlace de rastreo ha expirado o no es válido",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center bg-white gap-3">
        <span className="loading loading-spinner loading-md text-[#1d4ed8]" />
        <p className="text-xs font-medium text-slate-500">
          Cargando ubicación del vehículo...
        </p>
      </div>
    );
  }

  if (error || !details) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-white p-6">
        <div className="max-w-sm w-full border border-slate-200 rounded-lg p-6 space-y-3">
          <Logo size="sm" />
          <h2 className="text-base font-bold text-slate-900">
            Enlace no disponible
          </h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            {error || "El enlace de rastreo ha expirado o fue revocado."}
          </p>
        </div>
      </div>
    );
  }

  return <PublicTrackingMap linkId={id} initialDetails={details} />;
}
