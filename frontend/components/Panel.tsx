/** Shared card wrapper: sharp corners, hairline border, bracket accents. */
export default function Panel({
  title,
  children,
  className = "",
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`brackets border border-edge bg-panel/80 p-4 ${className}`}>
      <h2 className="flex items-center gap-2.5 font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500 mb-3">
        <span className="w-3 h-[2px] bg-signal" aria-hidden />
        {title}
      </h2>
      {children}
    </section>
  );
}
