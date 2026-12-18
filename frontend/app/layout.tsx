import type { Metadata } from "next";
import { Barlow, Barlow_Condensed, JetBrains_Mono } from "next/font/google";
import "./globals.css";

// Barlow: a grotesque drawn from highway signage — motorsport DNA without
// the default-webfont feel. Condensed cut for display, regular for UI.
const sans = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
});

const display = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700", "900"],
  style: ["normal", "italic"],
  variable: "--font-display",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://f1-ai-race-engineer.vercel.app"),
  title: "PIT WALL — F1 AI Race Engineer",
  description:
    "Telemetry analysis, learned pace prediction, race outcome forecasting and explainable pit strategy — every decision explains itself.",
  openGraph: {
    title: "PIT WALL — F1 AI Race Engineer",
    description:
      "Race forecasts, championship odds, tyre strategy priced at the live weather, corner-by-corner driver duels. Calibrated, scorecarded, explainable.",
    siteName: "PIT WALL",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "PIT WALL — F1 AI Race Engineer",
    description: "Race forecasts, title odds and tyre strategy — calibrated and explainable.",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
