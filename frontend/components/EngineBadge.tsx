"use client";

import { useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

/** Live backend status straight from /api/ready — green when models loaded. */
export default function EngineBadge() {
  const [engine, setEngine] = useState<string | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    fetch(`${API}/api/ready`)
      .then((r) => r.json())
      .then((h) => setEngine(h.engine))
      .catch(() => setDown(true));
  }, []);

  return (
    <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-500">
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          down ? "bg-signal" : engine ? "bg-lime animate-blink" : "bg-neutral-600"
        }`}
      />
      {down ? "offline · showing saved forecasts" : engine ?? "connecting"}
    </span>
  );
}
