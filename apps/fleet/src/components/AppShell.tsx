"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Car, LogOut, Map as MapIcon, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/Logo";
import { apiFetch } from "@/lib/api";
import type { AuthUser } from "@/lib/types";

interface AppShellProps {
  children: (user: AuthUser) => React.ReactNode;
  fullBleed?: boolean;
}

export default function AppShell({ children, fullBleed = false }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    apiFetch<{ user: AuthUser }>("/v1/auth/me")
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (active) router.replace("/login");
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = async () => {
    await apiFetch("/v1/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  };

  if (checking || !user) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-white">
        <span className="loading loading-spinner loading-md text-[#1d4ed8]" />
      </div>
    );
  }

  const navItems = [
    { href: "/map", label: "Mapa", icon: MapIcon },
    { href: "/vehicles", label: "Vehículos", icon: Car },
    ...(user.role === "SUPER_ADMIN"
      ? [{ href: "/admin", label: "Admin", icon: ShieldCheck }]
      : []),
  ];

  return (
    <div className="flex h-dvh overflow-hidden bg-white text-slate-900 flex-col lg:flex-row">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-52 flex-col bg-white shrink-0 border-r border-slate-200 z-20">
        <div className="h-13 px-4 flex items-center border-b border-slate-200">
          <Link href="/map" className="flex items-center gap-2">
            <Logo size="sm" />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 border-l border-slate-200 pl-2">
              Fleet
            </span>
          </Link>
        </div>

        <nav className="flex-1 p-2.5 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/map"
                ? pathname === "/map"
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-[13px] transition-colors ${
                  isActive
                    ? "bg-[#eff6ff] text-[#1d4ed8] font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
                }`}
              >
                <Icon
                  className={`size-4 shrink-0 ${
                    isActive ? "text-[#1d4ed8]" : "text-slate-400"
                  }`}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <div className="px-1.5">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {user.fullName}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {user.role === "SUPER_ADMIN"
                ? "Super Admin"
                : user.orgName || user.email}
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2 w-full px-2 py-1.5 rounded-md text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          >
            <LogOut className="size-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Compact Mobile Top Bar */}
      <header className="lg:hidden h-12 shrink-0 flex items-center justify-between px-4 bg-white border-b border-slate-200 z-20">
        <Link href="/map" className="flex items-center gap-2">
          <Logo size="sm" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 border-l border-slate-200 pl-2">
            Fleet
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500 truncate max-w-[120px]">
            {user.orgName || user.fullName}
          </span>
          <button
            onClick={handleLogout}
            className="flex size-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            title="Cerrar sesión"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={
          fullBleed
            ? "relative flex-1 min-h-0 overflow-hidden"
            : "flex-1 min-h-0 overflow-y-auto bg-white"
        }
      >
        {children(user)}
      </main>

      {/* Mobile Bottom Navigation — in-flow flex item so full-bleed maps/sheets never overlap it */}
      <nav
        className="lg:hidden shrink-0 bg-white border-t border-slate-200 z-40 flex items-stretch justify-around"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === "/map"
              ? pathname === "/map"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`relative flex flex-col items-center justify-center flex-1 h-14 gap-0.5 text-[11px] transition-colors ${
                isActive
                  ? "text-[#1d4ed8] font-semibold"
                  : "text-slate-500 font-medium"
              }`}
            >
              {isActive && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-[#1d4ed8]" />
              )}
              <Icon className="size-5" strokeWidth={isActive ? 2.25 : 1.75} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
