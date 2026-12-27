"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import EngineBadge from "@/components/EngineBadge";
import { DashboardProvider, SessionBar } from "@/components/dashboard/DashboardContext";

const NAV = [
  { href: "/dashboard", label: "Race" },
  { href: "/dashboard/driver", label: "Driver" },
  { href: "/replay", label: "3D Replay" },
  { href: "/dashboard/circuit", label: "3D Lab" },
  { href: "/dashboard/telemetry", label: "Telemetry" },
  { href: "/dashboard/model", label: "Model" },
];

/** Pit-wall shell: header, route nav and the persistent session picker.
 * Session state lives in DashboardProvider so it survives navigation. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="grid-bg min-h-screen">
      <header className="border-b border-edge bg-panel/70 backdrop-blur sticky top-0 z-10">
        <div className="h-[2px] bg-gradient-to-r from-signal via-signal/40 to-transparent" />
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 flex items-center gap-3 sm:gap-6">
          <Link href="/" className="flex items-baseline gap-3 group shrink-0">
            <span className="font-display font-black italic text-xl leading-none text-neutral-100 tracking-tight">
              PIT WALL
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500 group-hover:text-neutral-300 transition-colors hidden md:inline">
              race engineer
            </span>
          </Link>
          <nav className="flex gap-0.5 sm:gap-1 font-display font-semibold uppercase tracking-[0.15em] text-xs sm:text-sm overflow-x-auto">
            {NAV.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`px-2 sm:px-3 py-1 border-b-2 whitespace-nowrap transition-colors ${
                    active
                      ? "border-signal text-neutral-100"
                      : "border-transparent text-neutral-500 hover:text-neutral-200"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto hidden sm:block">
            <EngineBadge />
          </div>
        </div>
      </header>
      <DashboardProvider>
        <main className="mx-auto max-w-7xl px-4 sm:px-6 py-5 space-y-5">
          <SessionBar />
          {children}
        </main>
      </DashboardProvider>
    </div>
  );
}
