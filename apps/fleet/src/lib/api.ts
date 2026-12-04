"use client";

export interface RuntimeConfig {
  mapboxToken: string;
  apiUrl: string;
}

let cachedConfig: RuntimeConfig | null = null;
let configPromise: Promise<RuntimeConfig> | null = null;

export function getApiBaseUrl(): string {
  if (cachedConfig?.apiUrl) return cachedConfig.apiUrl.replace(/\/+$/, "");
  return (
    process.env.NEXT_PUBLIC_API_URL?.trim() || "https://api.vantx.app"
  ).replace(/\/+$/, "");
}

export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (cachedConfig) return cachedConfig;
  if (!configPromise) {
    configPromise = fetch("/api/runtime-config", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        cachedConfig = {
          mapboxToken:
            data?.mapboxToken ||
            process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim() ||
            "",
          apiUrl:
            data?.apiUrl ||
            process.env.NEXT_PUBLIC_API_URL?.trim() ||
            "https://api.vantx.app",
        };
        return cachedConfig;
      })
      .catch(() => {
        cachedConfig = {
          mapboxToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim() || "",
          apiUrl:
            process.env.NEXT_PUBLIC_API_URL?.trim() || "https://api.vantx.app",
        };
        return cachedConfig;
      });
  }
  return configPromise;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const cfg = await loadRuntimeConfig();
  const base = cfg.apiUrl.replace(/\/+$/, "");
  const url = `${base}${path.startsWith("/") ? path : `/${path}`}`;

  const res = await fetch(url, {
    ...init,
    credentials: "include",
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `Error HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.message === "string") msg = body.message;
      else if (Array.isArray(body?.message)) msg = body.message.join(", ");
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, msg);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
