/**
 * Typed API client. All backend communication goes through here so components
 * never build URLs, and the response types mirror backend/app/schemas exactly.
 */
// Same origin by default: the API is served at /api on the dashboard's own domain.
// Set NEXT_PUBLIC_API_URL only to point the dashboard at an API hosted elsewhere.
const API = process.env.NEXT_PUBLIC_API_URL ?? "";

export interface SessionInfo {
  year: number;
  round: number;
  event_name: string;
  country: string;
  date: string | null;
}

export interface DriverResult {
  position: number | null;
  driver_code: string;
  full_name: string;
  team: string;
  team_color: string | null;
  grid_position: number | null;
  status: string | null;
  points: number | null;
}

export interface Lap {
  lap_number: number;
  lap_time_s: number | null;
  compound: string | null;
  tyre_life: number | null;
  stint: number | null;
  position: number | null;
  is_pit_out: boolean;
  is_pit_in: boolean;
}

/** Every AI output carries its own explanation — enforced by the backend schema. */
export interface Explainable {
  confidence: number;
  reasoning: string[];
  data_used: string[];
  assumptions: string[];
}

export interface StrategyRecommendation extends Explainable {
  driver_code: string;
  lap: number;
  recommendation: "PIT_NOW" | "STAY_OUT" | "UNDERCUT" | "OVERCUT";
  expected_gain_s: number | null;
}

export interface UndercutAnalysis extends Explainable {
  driver_code: string;
  lap: number;
  verdict: "UNDERCUT_WORKS" | "MARGINAL" | "UNDERCUT_FAILS" | "NO_TARGET";
  rival_ahead: string | null;
  gap_ahead_s: number | null;
  ev_s: number | null;
  best_compound: string | null;
  stay_out_drift_s: number | null;
}

export interface RaceStint {
  compound: string | null;
  from_lap: number;
  to_lap: number;
  laps: number;
}

export interface DriverRaceStints {
  driver_code: string;
  position: number | null;
  team: string;
  team_color: string | null;
  status: string | null;
  stints: RaceStint[];
  pit_laps: number[];
  laps_completed: number;
}

export interface RaceStintsResponse {
  event_name: string;
  total_laps: number;
  drivers: DriverRaceStints[];
}

export interface ReplayDriver {
  driver_code: string;
  team_color: string | null;
  position: number | null;
  clocks: number[];
}

export interface RaceReplayResponse {
  event_name: string;
  total_laps: number;
  drivers: ReplayDriver[];
}

export interface TelemetrySample {
  t: number; // seconds since lap start
  x: number; // track coords (decimetres); TrackMap normalizes
  y: number;
  speed_kmh: number;
  throttle_pct: number;
  brake: boolean;
  gear: number;
  distance_m: number;
}

export interface LapTelemetry {
  lap_number: number;
  lap_time_s: number | null;
  compound: string | null;
  samples: TelemetrySample[];
}

export interface TelemetryComparison {
  driver_code: string;
  team: string | null;
  team_color: string | null;
  event_name: string;
  selected: LapTelemetry;
  best: LapTelemetry | null; // null when the selected lap IS the best lap
}

export interface DuelCorner {
  number: number;
  letter: string;
  x: number;
  y: number;
  distance_m: number;
  best_driver: string | null;
  times: Record<string, number>;
}

export interface DuelWeakness {
  corner: string;
  delta_s: number;
  vs_driver: string;
  suggestion: string;
}

export interface DuelDriver {
  driver_code: string;
  team: string | null;
  team_color: string | null;
  lap_number: number;
  lap_time_s: number | null;
  compound: string | null;
  samples: TelemetrySample[];
  strengths: string[];
  weaknesses: DuelWeakness[];
}

export interface DuelResponse {
  event_name: string;
  corners: DuelCorner[];
  drivers: DuelDriver[];
}

export interface StrategyStint {
  compound: string;
  laps: number;
}

export interface StrategyPlan {
  stints: StrategyStint[];
  pit_laps: number[];
  stops: number;
  expected_delta_s: number;
  p_best: number;
}

export interface StrategyForecast extends Explainable {
  year: number;
  round: number;
  event_name: string;
  engine: string;
  total_laps: number;
  track_temp_c: number | null;
  air_temp_c: number | null;
  rain_probability: number | null;
  weather_source: string;
  plans: StrategyPlan[];
}

export interface DriverTitle {
  driver_code: string;
  team: string;
  current_points: number;
  expected_points: number;
  p_title: number;
}

export interface TeamTitle {
  team: string;
  current_points: number;
  expected_points: number;
  p_title: number;
}

export interface ChampionshipForecast extends Explainable {
  year: number;
  engine: string;
  rounds_completed: number;
  rounds_remaining: number;
  drivers: DriverTitle[];
  teams: TeamTitle[];
}

export interface DriverForecast {
  driver_code: string;
  team: string;
  grid: number | null;
  expected_finish: number;
  p_win: number;
  p_podium: number;
  p_points: number;
  p_dnf: number | null;
  key_factors: string[];
}

export interface ResultsForecast extends Explainable {
  year: number;
  round: number;
  event_name: string;
  engine: string;
  grid_known: boolean;
  drivers: DriverForecast[]; // sorted by expected finish
}

export interface PacePrediction extends Explainable {
  driver_code: string;
  lap: number;
  engine: string;
  predicted_next_lap_s: number;
  predicted_delta_s: number;
  baseline_s: number;
  last_lap_s: number;
  rule_next_lap_s: number | null;
  model_mae_s: number | null;
}

export interface TyreAnalysis extends Explainable {
  driver_code: string;
  compound: string | null;
  tyre_age_laps: number;
  estimated_life_laps: number;
  life_used_pct: number;
  degradation_s_per_lap: number;
  laps_remaining_estimate: number;
}

/**
 * Static snapshot written by `scripts/export_snapshot.py` into
 * `public/snapshot/` — mirrors API paths 1:1. Used when the live API is
 * asleep or unreachable, so forecasts always render.
 */
async function getSnapshot<T>(path: string): Promise<T | null> {
  const file = `/snapshot${path.split("?")[0]}.json`;
  try {
    const res = await fetch(file);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function get<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    const snap = await getSnapshot<T>(path);
    if (snap !== null) return snap;
    throw err instanceof Error ? err : new Error("API unreachable");
  }
  if (!res.ok) {
    if (res.status >= 500) {
      const snap = await getSnapshot<T>(path);
      if (snap !== null) return snap;
    }
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `API error ${res.status}`);
  }
  return res.json();
}

export const api = {
  schedule: (year: number) => get<SessionInfo[]>(`/api/sessions/${year}/schedule`),
  results: (year: number, round: number) =>
    get<DriverResult[]>(`/api/sessions/${year}/${round}/results`),
  laps: (year: number, round: number, driver: string) =>
    get<Lap[]>(`/api/sessions/${year}/${round}/laps/${driver}`),
  tyres: (year: number, round: number, driver: string, lap: number) =>
    get<TyreAnalysis>(`/api/strategy/${year}/${round}/tyres/${driver}?lap=${lap}`),
  strategy: (year: number, round: number, driver: string, lap: number) =>
    get<StrategyRecommendation>(`/api/strategy/${year}/${round}/recommendation/${driver}?lap=${lap}`),
  pace: (year: number, round: number, driver: string, lap: number) =>
    get<PacePrediction>(`/api/predict/${year}/${round}/pace/${driver}?lap=${lap}`),
  telemetry: (year: number, round: number, driver: string, lap: number) =>
    get<TelemetryComparison>(`/api/telemetry/${year}/${round}/comparison/${driver}?lap=${lap}`),
  resultsForecast: (year: number, round: number) =>
    get<ResultsForecast>(`/api/predict/${year}/${round}/results`),
  duel: (year: number, round: number, drivers: string[], session: "R" | "Q" = "R") =>
    get<DuelResponse>(
      `/api/telemetry/${year}/${round}/duel?drivers=${drivers.join(",")}&session=${session}`
    ),
  qualifying: (year: number, round: number) =>
    get<{ position: number; driver_code: string; gap_to_pole_s: number | null }[]>(
      `/api/sessions/${year}/${round}/qualifying`
    ),
  strategyForecast: (year: number, round: number) =>
    get<StrategyForecast>(`/api/predict/${year}/${round}/strategy`),
  undercut: (year: number, round: number, driver: string, lap: number) =>
    get<UndercutAnalysis>(`/api/predict/${year}/${round}/undercut/${driver}?lap=${lap}`),
  raceStints: (year: number, round: number) =>
    get<RaceStintsResponse>(`/api/sessions/${year}/${round}/stints`),
  raceReplay: (year: number, round: number) =>
    get<RaceReplayResponse>(`/api/sessions/${year}/${round}/replay`),
  championship: (year: number) =>
    get<ChampionshipForecast>(`/api/predict/${year}/championship`),
  scorecard: <T,>(year: number) => get<T>(`/api/predict/${year}/scorecard`),
};
