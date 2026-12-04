"use client";

import AppShell from "@/components/AppShell";
import FleetLiveMap from "@/components/FleetLiveMap";

export default function MapPage() {
  return (
    <AppShell fullBleed>
      {(user) => <FleetLiveMap user={user} />}
    </AppShell>
  );
}
