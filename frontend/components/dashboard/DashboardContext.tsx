"use client";

/**
 * Shared session state for the whole pit wall. Lives in the dashboard layout
 * so year/GP/driver selection and every fetched dataset survive navigation
 * between /dashboard, /dashboard/driver and /dashboard/telemetry.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  api,
  type DriverResult,
  type Lap,
  type PacePrediction,
  type RaceReplayResponse,
  type RaceStintsResponse,
  type ResultsForecast,
  type SessionInfo,
  type StrategyForecast,
  type StrategyRecommendation,
  type TelemetryComparison,
  type TyreAnalysis,
  type UndercutAnalysis,
} from "@/lib/api";

const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018];

interface DashboardState {
  year: number;
  setYear: (y: number) => void;
  schedule: SessionInfo[];
  round: number | null;
  setRound: (r: number | null) => void;
  results: DriverResult[];
  driver: string | null;
  setDriver: (d: string | null) => void;
  laps: Lap[];
  analysisLap: number;
  setAnalysisLap: (l: number) => void;
  analyze: () => void;
  loading: string | null;
  error: string | null;
  forecast: ResultsForecast | null;
  forecastStatus: string | null;
  splits: StrategyForecast | null;
  splitsStatus: string | null;
  stints: RaceStintsResponse | null;
  stintsStatus: string | null;
  replay: RaceReplayResponse | null;
  replayStatus: string | null;
  strategy: StrategyRecommendation | null;
  tyres: TyreAnalysis | null;
  pace: PacePrediction | null;
  undercut: UndercutAnalysis | null;
  telemetry: TelemetryComparison | null;
  telStatus: string | null;
}

const Ctx = createContext<DashboardState | null>(null);

export function useDashboard(): DashboardState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useDashboard must be used inside DashboardProvider");
  return ctx;
}

export function DashboardProvider({ children }: { children: React.ReactNode }) {
  const [year, setYear] = useState(2026);
  const [schedule, setSchedule] = useState<SessionInfo[]>([]);
  const [round, setRound] = useState<number | null>(null);
  const [results, setResults] = useState<DriverResult[]>([]);
  const [driver, setDriver] = useState<string | null>(null);
  const [laps, setLaps] = useState<Lap[]>([]);
  const [analysisLap, setAnalysisLap] = useState<number>(30);
  const [strategy, setStrategy] = useState<StrategyRecommendation | null>(null);
  const [tyres, setTyres] = useState<TyreAnalysis | null>(null);
  const [pace, setPace] = useState<PacePrediction | null>(null);
  const [undercut, setUndercut] = useState<UndercutAnalysis | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryComparison | null>(null);
  const [telStatus, setTelStatus] = useState<string | null>(null);
  const [forecast, setForecast] = useState<ResultsForecast | null>(null);
  const [forecastStatus, setForecastStatus] = useState<string | null>(null);
  const [splits, setSplits] = useState<StrategyForecast | null>(null);
  const [splitsStatus, setSplitsStatus] = useState<string | null>(null);
  const [stints, setStints] = useState<RaceStintsResponse | null>(null);
  const [stintsStatus, setStintsStatus] = useState<string | null>(null);
  const [replay, setReplay] = useState<RaceReplayResponse | null>(null);
  const [replayStatus, setReplayStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pathname = usePathname();
  const pendingDriver = useRef<string | null>(null);
  const hydrated = useRef(false);

  // Hydrate selection from the URL once (?year=2026&round=10&driver=VER),
  // so any dashboard view is shareable. The driver is applied only after
  // results load, because picking a round intentionally resets the driver.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const y = Number(params.get("year"));
    if (YEARS.includes(y)) setYear(y);
    const r = Number(params.get("round"));
    if (r > 0) setRound(r);
    const d = params.get("driver");
    if (d) pendingDriver.current = d.toUpperCase();
    hydrated.current = true;
  }, []);

  // Reflect selection back into the URL (also after route changes).
  useEffect(() => {
    if (!hydrated.current) return;
    const params = new URLSearchParams();
    params.set("year", String(year));
    if (round !== null) params.set("round", String(round));
    if (driver) params.set("driver", driver);
    window.history.replaceState(null, "", `${pathname}?${params.toString()}`);
  }, [year, round, driver, pathname]);

  // Load calendar when the season changes. On a first visit with no race in
  // the URL, open the most recent Grand Prix that has already been run, so
  // the dashboard starts on real data instead of an empty picker.
  const autoPicked = useRef(false);
  useEffect(() => {
    setError(null);
    api
      .schedule(year)
      .then((events) => {
        setSchedule(events);
        if (autoPicked.current) return;
        autoPicked.current = true;
        if (new URLSearchParams(window.location.search).get("round")) return;
        const today = new Date().toISOString().slice(0, 10);
        const past = events.filter((e) => e.date && e.date.slice(0, 10) < today);
        const latest = past[past.length - 1];
        if (latest) setRound((current) => current ?? latest.round);
      })
      .catch((e) => setError(e.message));
  }, [year]);

  // Load everything race-scoped when a GP is picked.
  useEffect(() => {
    if (round === null) return;
    setError(null);
    setLoading("Loading session… (first load downloads timing data, ~1 min)");
    setResults([]);
    setDriver(null);
    setStrategy(null);
    setTyres(null);
    setPace(null);
    setUndercut(null);
    setTelemetry(null);
    setTelStatus(null);
    api
      .results(year, round)
      .then((r) => {
        setResults(r);
        if (pendingDriver.current && r.some((x) => x.driver_code === pendingDriver.current)) {
          setDriver(pendingDriver.current);
        }
        pendingDriver.current = null;
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(null));

    setForecast(null);
    setForecastStatus("Simulating race outcomes…");
    api
      .resultsForecast(year, round)
      .then((f) => {
        setForecast(f);
        setForecastStatus(null);
      })
      .catch((e) => setForecastStatus(`Forecast unavailable: ${e.message}`));

    setSplits(null);
    setSplitsStatus("Pricing pit strategies against the weather forecast…");
    api
      .strategyForecast(year, round)
      .then((s) => {
        setSplits(s);
        setSplitsStatus(null);
      })
      .catch((e) => setSplitsStatus(`Strategy unavailable: ${e.message}`));

    setStints(null);
    setStintsStatus("Loading raced strategies…");
    api
      .raceStints(year, round)
      .then((s) => {
        setStints(s);
        setStintsStatus(null);
      })
      .catch(() => setStintsStatus("Available once the race has been run."));

    setReplay(null);
    setReplayStatus("Loading replay timing…");
    api
      .raceReplay(year, round)
      .then((r) => {
        setReplay(r);
        setReplayStatus(null);
      })
      .catch(() => setReplayStatus("Available once the race has been run."));
  }, [year, round]);

  // Load laps when a driver is picked.
  useEffect(() => {
    if (round === null || driver === null) return;
    setError(null);
    api
      .laps(year, round, driver)
      .then((l) => {
        setLaps(l);
        const mid = Math.floor(l.length / 2);
        setAnalysisLap(l[mid]?.lap_number ?? 30);
      })
      .catch((e) => setError(e.message));
  }, [year, round, driver]);

  const analyze = useCallback(() => {
    if (round === null || driver === null) return;
    setError(null);
    setLoading("Analyzing…");
    Promise.all([
      api.strategy(year, round, driver, analysisLap),
      api.tyres(year, round, driver, analysisLap),
      // Pace needs 3+ clean stint laps; a 422 here shouldn't sink the panel row.
      api.pace(year, round, driver, analysisLap).catch(() => null),
      // Undercut check needs trained tyre curves; degrade silently without them.
      api.undercut(year, round, driver, analysisLap).catch(() => null),
    ])
      .then(([s, t, p, u]) => {
        setStrategy(s);
        setTyres(t);
        setPace(p);
        setUndercut(u);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(null));

    // Telemetry fetched separately: the first request per session downloads
    // car+GPS streams (~1-2 min) and must not block the strategy panels.
    setTelemetry(null);
    setTelStatus("Loading telemetry… (first time per session downloads car+GPS data, ~1-2 min)");
    api
      .telemetry(year, round, driver, analysisLap)
      .then((tel) => {
        setTelemetry(tel);
        setTelStatus(null);
      })
      .catch((e) => setTelStatus(`Telemetry unavailable: ${e.message}`));
  }, [year, round, driver, analysisLap]);

  return (
    <Ctx.Provider
      value={{
        year, setYear, schedule, round, setRound, results, driver, setDriver,
        laps, analysisLap, setAnalysisLap, analyze, loading, error,
        forecast, forecastStatus, splits, splitsStatus, stints, stintsStatus,
        replay, replayStatus, strategy, tyres, pace, undercut, telemetry, telStatus,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

/** The persistent session picker rendered in the dashboard shell. */
export function SessionBar() {
  const d = useDashboard();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 font-mono text-sm">
        <select
          value={d.year}
          onChange={(e) => {
            d.setYear(Number(e.target.value));
            d.setRound(null);
          }}
          className="ctrl"
        >
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select
          value={d.round ?? ""}
          onChange={(e) => d.setRound(Number(e.target.value))}
          className="ctrl max-w-xs"
        >
          <option value="" disabled>
            Select Grand Prix…
          </option>
          {d.schedule.map((s) => (
            <option key={s.round} value={s.round}>
              R{s.round} · {s.event_name}
            </option>
          ))}
        </select>
        {d.driver && d.laps.length > 0 && (
          <>
            <label className="text-neutral-500 ml-2">
              Analyze lap
              <input
                type="number"
                min={1}
                max={d.laps.length}
                value={d.analysisLap}
                onChange={(e) => d.setAnalysisLap(Number(e.target.value))}
                className="ctrl w-20 ml-2"
              />
            </label>
            <button onClick={d.analyze} className="btn-signal !px-5 !py-1.5 !text-xs">
              Analyze
            </button>
          </>
        )}
        {d.driver && (
          <span className="font-mono text-xs text-neutral-500">
            driver <span className="text-neutral-200">{d.driver}</span>
          </span>
        )}
      </div>
      {d.loading && <p className="font-mono text-xs text-cyan animate-pulse">{d.loading}</p>}
      {d.error && <p className="font-mono text-xs text-signal">⚠ {d.error}</p>}
    </div>
  );
}
