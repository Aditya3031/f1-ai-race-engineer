/**
 * What the game needs to know about each circuit beyond its shape. Grid position,
 * timing lines, DRS zones and pit lane limits were read out of the recorded race by
 * scripts/game/circuit_facts.ts; metres count from the finish line along the centre
 * line. Interlagos ran wet with DRS disabled, so its two zones are placed by hand on
 * the straights where the rules put them.
 */
export interface DrsZone { detect: number; from: number; to: number }
export interface CircuitFacts {
  key: number;
  name: string;
  place: string;
  event: string;
  country: string;
  /** laps of a full Grand Prix */
  laps: number;
  /** front of the pole slot, and the side of the road it is on (+1 left) */
  gridS: number;
  poleSide: 1 | -1;
  sectors: [number, number];
  drs: DrsZone[];
  /** speed limit lines, metres along the pit lane */
  pitLimit: [number, number];
  /** first box and spacing, metres along the pit lane */
  box: number;
  boxGap: number;
  /** wing the teams run here: 0 low (Spa) .. 1 high */
  wing: number;
  /** local start of the race, hours; and whether it is run under lights */
  start: number;
  lights: boolean;
  /** usual air and track temperature, and chance of rain on race day */
  air: number;
  track: number;
  rain: number;
  /** how hard the tarmac is on tyres, 1 = Interlagos */
  abrasion: number;
  /** how well it grips, set so that lap times agree with the real ones */
  grip: number;
}

export const CIRCUITS: CircuitFacts[] = [
  { key: 63, name: "Sakhir", place: "Bahrain International Circuit", event: "Bahrain Grand Prix", country: "Bahrain", laps: 57, gridS: 212.7, poleSide: -1, sectors: [1787, 3976], drs: [{ detect: 545, from: 977, to: 1346 }, { detect: 2330, from: 2796, to: 3271 }, { detect: 4790, from: 5263, to: 521 }], pitLimit: [211, 645], box: 345, boxGap: 30, wing: 0.6, start: 18, lights: true, air: 27, track: 32, rain: 0.02, abrasion: 1.25, grip: 0.935 },
  { key: 7, name: "Spa-Francorchamps", place: "Circuit de Spa-Francorchamps", event: "Belgian Grand Prix", country: "Belgium", laps: 44, gridS: 96.9, poleSide: -1, sectors: [2263, 5070], drs: [{ detect: 760, from: 1615, to: 2244 }, { detect: 6560, from: 6864, to: 228 }], pitLimit: [62, 637], box: 286, boxGap: 25.8, wing: 0.25, start: 15, lights: false, air: 21, track: 36, rain: 0.35, abrasion: 1.05, grip: 1 },
  { key: 14, name: "Interlagos", place: "Autódromo José Carlos Pace", event: "São Paulo Grand Prix", country: "Brazil", laps: 71, gridS: 25.5, poleSide: -1, sectors: [1235, 3163], drs: [{ detect: 380, from: 720, to: 1160 }, { detect: 3240, from: 3640, to: 90 }], pitLimit: [363, 928], box: 526, boxGap: 23.8, wing: 0.8, start: 14, lights: false, air: 24, track: 42, rain: 0.3, abrasion: 1, grip: 0.96 },
];

export const circuitFacts = (key: number) => {
  const f = CIRCUITS.find((c) => c.key === key);
  if (!f) throw new Error(`No game data for circuit ${key}`);
  return f;
};
