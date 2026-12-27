import Link from "next/link";
import CircuitHero from "@/components/landing/CircuitHero";
import CountUp from "@/components/landing/CountUp";
import Reveal from "@/components/landing/Reveal";
import Scramble from "@/components/landing/Scramble";

const MODULES = [
  {
    index: "01",
    tag: "RULES",
    title: "Pit Strategy",
    body: "Undercut, overcut, stay out — every call ships with its reasoning, confidence and the data it used. The baseline the models must beat.",
  },
  {
    index: "02",
    tag: "REGRESSION",
    title: "Pace Prediction",
    body: "A gradient-boosted model forecasts the next lap from stint evolution — trained on real races, honest about its ±0.4s error.",
  },
  {
    index: "03",
    tag: "LIVE DATA",
    title: "Telemetry Replay",
    body: "GPS lap replays against the session best, speed traces, throttle and brake — every lap of every session since 2018.",
  },
  {
    index: "04",
    tag: "LEARNING TO RANK",
    title: "Race & Title Forecast",
    body: "A learning-to-rank model orders the grid, then 5,000 simulated races per GP turn it into calibrated win, podium and title odds — called 17 of 23 winners in 2026, graded walk-forward.",
  },
  {
    index: "05",
    tag: "TELEMETRY · COACHING",
    title: "Fastest-Lap Duel",
    body: "Pick up to four drivers and replay their best laps together — corner-by-corner deltas and what the quicker driver measurably does: brake point, apex speed, throttle.",
  },
  {
    index: "06",
    tag: "WEATHER-AWARE",
    title: "Tyre Splits",
    body: "Learned degradation curves priced at the live race-day forecast. Hundreds of pit plans, Monte Carlo'd over deg risk and safety cars, ranked with box windows.",
  },
];

// Season result of the race model, graded walk-forward (see ml/README.md).
const API = process.env.NEXT_PUBLIC_API_URL ?? "";

const TICKER =
  "2026 SEASON · WALK-FORWARD — RACE WINNER CALLED 17 / 23 ▲ PODIUM OVERLAP 68% — STARTING GRID ALONE: 15 / 23 — LIGHTGBM LAMBDARANK · 5000 SIMS PER GP";

export default function Landing() {
  return (
    <div className="grid-bg min-h-screen overflow-x-hidden">
      {/* system bar */}
      <div className="border-b border-edge/60">
        <div className="mx-auto max-w-7xl px-6 py-2 flex items-center gap-4 font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-500">
          <span>sys // race-engineer</span>
          <span className="hidden sm:inline text-neutral-700">fastf1 · jolpica · lightgbm · scikit-learn</span>
          <span className="ml-auto flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-lime animate-blink" />
            telemetry live
          </span>
        </div>
      </div>

      {/* hero */}
      <section className="relative mx-auto max-w-7xl px-6 pt-16 pb-10 lg:pt-24">
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="relative z-10">
            <p className="font-mono text-xs uppercase tracking-[0.4em] text-signal mb-5 animate-fade-up">
              every decision explains itself
            </p>
            <h1 className="font-display font-black italic uppercase leading-[0.85] tracking-tight text-neutral-100 text-[clamp(3.5rem,10vw,7.5rem)]">
              <span className="block animate-fade-up" style={{ animationDelay: "120ms" }}>
                Race
              </span>
              <span
                className="block text-transparent animate-fade-up [-webkit-text-stroke:2px_#e8e8e8]"
                style={{ animationDelay: "240ms" }}
              >
                Engineer
              </span>
            </h1>
            <p className="mt-6 font-mono text-sm text-neutral-400 max-w-md leading-relaxed">
              <Scramble
                delay={700}
                text="RULE-BASED STRATEGY · LEARNED PACE · GPS TELEMETRY · 5,000 SIMULATED RACES PER GRAND PRIX"
              />
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-4 animate-fade-up" style={{ animationDelay: "500ms" }}>
              <Link href="/dashboard" className="btn-signal">
                Enter pit wall →
              </Link>
              <Link
                href="/replay"
                className="font-mono text-xs uppercase tracking-[0.25em] text-neutral-100 border border-edge hover:border-neutral-400 px-4 py-2.5 transition-colors"
              >
                3D race replays
              </Link>
              <Link
                href="/dashboard/circuit?year=2026&round=23"
                className="font-mono text-xs uppercase tracking-[0.25em] text-neutral-100 border border-edge hover:border-neutral-400 px-4 py-2.5 transition-colors"
              >
                3D circuit lab
              </Link>
              <a
                href={`${API}/api/docs`}
                className="font-mono text-xs uppercase tracking-[0.25em] text-neutral-400 hover:text-neutral-100 border-b border-edge hover:border-neutral-400 pb-1 transition-colors"
              >
                API reference
              </a>
            </div>
          </div>

          <div className="relative">
            <CircuitHero className="w-full max-w-[640px] mx-auto" />
            <div className="absolute bottom-2 right-2 font-mono text-[10px] uppercase tracking-[0.3em] text-neutral-600">
              lap replay · sector Δ
            </div>
          </div>
        </div>
      </section>

      {/* forecast ticker */}
      <div className="border-y border-edge bg-carbon2 overflow-hidden py-2.5" aria-hidden>
        <div className="flex whitespace-nowrap animate-marquee font-mono text-xs tracking-[0.2em] text-neutral-400 w-max">
          {[0, 1].map((i) => (
            <span key={i} className="pr-16">
              {TICKER} <span className="text-signal px-4">///</span> {TICKER}{" "}
              <span className="text-signal px-4">///</span>
            </span>
          ))}
        </div>
      </div>

      {/* numbers that are true */}
      <section className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-edge">
          {[
            { v: 0.4, d: 1, suffix: "s", label: "pace model MAE / lap, unseen races" },
            { v: 5000, d: 0, suffix: "", label: "monte carlo sims per forecast" },
            { v: 9, d: 0, suffix: "", label: "seasons of training data" },
            { v: 76, d: 0, suffix: "", label: "backend tests, all green" },
          ].map((s, i) => (
            <Reveal key={s.label} delay={i * 90} className="bg-carbon p-6">
              <div className="font-display font-black text-4xl text-neutral-100 tabular-nums">
                <CountUp to={s.v} decimals={s.d} />
                <span className="text-signal">{s.suffix}</span>
              </div>
              <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-500">
                {s.label}
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* modules */}
      <section className="mx-auto max-w-7xl px-6 pb-20">
        <Reveal>
          <h2 className="font-mono text-xs uppercase tracking-[0.4em] text-neutral-500 mb-6">
            <span className="text-signal mr-3">///</span>system modules
          </h2>
        </Reveal>
        <div className="grid sm:grid-cols-2 gap-4">
          {MODULES.map((m, i) => (
            <Reveal key={m.index} delay={i * 100}>
              <Link
                href="/dashboard"
                className="brackets group block bg-panel/70 border border-edge p-6 h-full transition-colors hover:border-neutral-500"
              >
                <div className="flex items-baseline justify-between mb-4">
                  <span className="font-display font-black italic text-3xl text-edge group-hover:text-signal transition-colors">
                    {m.index}
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-neutral-500">
                    {m.tag}
                  </span>
                </div>
                <h3 className="font-display font-bold uppercase tracking-wide text-xl text-neutral-100">
                  {m.title}
                </h3>
                <p className="mt-2 text-sm text-neutral-400 leading-relaxed">{m.body}</p>
                <div className="mt-4 h-px bg-edge relative overflow-hidden">
                  <div className="absolute inset-y-0 left-0 w-0 bg-signal transition-all duration-500 group-hover:w-full" />
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
      </section>

      {/* footer */}
      <footer className="border-t border-edge">
        <div className="mx-auto max-w-7xl px-6 py-6 flex flex-wrap items-center gap-4 font-mono text-[10px] uppercase tracking-[0.25em] text-neutral-600">
          <span>f1 ai race engineer</span>
          <span className="text-neutral-700">v1 rules → v2 pace → v5 outcomes</span>
          <a
            href="https://github.com/Aditya3031/f1-ai-race-engineer"
            className="ml-auto hover:text-neutral-300 transition-colors"
          >
            github ↗
          </a>
        </div>
      </footer>
    </div>
  );
}
