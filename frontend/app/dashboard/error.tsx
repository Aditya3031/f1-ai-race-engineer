"use client";

/** Route-level failure surface — keeps the shell alive when a page throws. */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div className="brackets border border-signal/60 bg-panel/60 p-10 text-center space-y-4">
      <p className="font-display font-bold uppercase tracking-[0.2em] text-signal">
        Instrument failure
      </p>
      <p className="font-mono text-xs text-neutral-400 max-w-md mx-auto">
        {error.message || "Something in this view crashed."} The backend may be
        down — check the engine badge in the header.
      </p>
      <button onClick={reset} className="btn-signal !px-5 !py-1.5 !text-xs">
        Retry
      </button>
    </div>
  );
}
