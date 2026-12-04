import type { Metadata, Viewport } from "next";
import "mapbox-gl/dist/mapbox-gl.css";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#1d4ed8",
};

export const metadata: Metadata = {
  title: "VantX | Gestión y Rastreo de Flotas",
  description:
    "Telemetría IoT en tiempo real, historial de viajes y enlaces de rastreo VantX.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" data-theme="light">
      <body className="bg-base-100 text-base-content antialiased">
        {children}
      </body>
    </html>
  );
}
