import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid-bg min-h-screen flex items-center justify-center px-6">
      <div className="brackets border border-edge bg-panel/60 p-12 text-center space-y-4 max-w-md">
        <p className="font-display font-black italic text-6xl text-neutral-100">404</p>
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-neutral-500">
          off track · gravel trap
        </p>
        <p className="text-sm text-neutral-400">This page doesn&apos;t exist. Box, box.</p>
        <Link href="/dashboard" className="btn-signal inline-block !px-5 !py-2 !text-xs">
          Return to pit wall
        </Link>
      </div>
    </div>
  );
}
