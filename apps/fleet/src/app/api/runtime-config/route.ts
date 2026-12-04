import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    mapboxToken:
      process.env.MAPBOX_TOKEN?.trim() ||
      process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.trim() ||
      "",
    apiUrl:
      process.env.NEXT_PUBLIC_API_URL?.trim() ||
      process.env.API_PUBLIC_URL?.trim() ||
      "https://api.vantx.app",
  });
}
