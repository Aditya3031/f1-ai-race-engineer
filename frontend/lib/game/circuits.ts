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
  // --- written by scripts/circuit_table.py
  { key: 10, name: "Albert Park", place: "Albert Park Circuit", event: "Australian Grand Prix", country: "Australia", laps: 58, gridS: -33.3, poleSide: 1, sectors: [1750, 3173], drs: [{ detect: 262, from: 550, to: 918 }, { detect: 1783, from: 2525, to: 3186 }, { detect: 3253, from: 3532, to: 3969 }, { detect: 4542, from: 4862, to: 211 }], pitLimit: [271, 540], box: 316, boxGap: 18.6, wing: 0.65, start: 15, lights: false, air: 21, track: 39, rain: 0.2, abrasion: 0.95, grip: 0.824 },
  { key: 49, name: "Shanghai", place: "Shanghai International Circuit", event: "Chinese Grand Prix", country: "China", laps: 56, gridS: 156.7, poleSide: 1, sectors: [1427, 2988], drs: [{ detect: 3031, from: 3942, to: 4585 }, { detect: 5046, from: 5254, to: 423 }], pitLimit: [340, 671], box: 406, boxGap: 25.0, wing: 0.6, start: 15, lights: false, air: 27, track: 35, rain: 0.2, abrasion: 1.1, grip: 1.056 },
  { key: 46, name: "Suzuka", place: "Suzuka International Racing Course", event: "Japanese Grand Prix", country: "Japan", laps: 53, gridS: 269.6, poleSide: -1, sectors: [2188, 4715], drs: [{ detect: 5279, from: 5670, to: 564 }], pitLimit: [284, 627], box: 332, boxGap: 26.0, wing: 0.7, start: 14, lights: false, air: 14, track: 20, rain: 0.25, abrasion: 1.3, grip: 0.97 },
  { key: 149, name: "Jeddah", place: "Jeddah Corniche Circuit", event: "Saudi Arabian Grand Prix", country: "Saudi Arabia", laps: 50, gridS: 213.3, poleSide: 1, sectors: [2086, 4133], drs: [{ detect: 2977, from: 3631, to: 4102 }, { detect: 4184, from: 4669, to: 5293 }, { detect: 5442, from: 5828, to: 312 }], pitLimit: [287, 577], box: 334, boxGap: 20.8, wing: 0.3, start: 20, lights: true, air: 29, track: 38, rain: 0.0, abrasion: 0.85, grip: 0.925 },
  { key: 151, name: "Miami", place: "Miami International Autodrome", event: "Miami Grand Prix", country: "Miami", laps: 57, gridS: 108.6, poleSide: -1, sectors: [1806, 3676], drs: [{ detect: 1538, from: 2307, to: 2930 }, { detect: 3446, from: 4082, to: 4657 }, { detect: 4773, from: 5239, to: 233 }], pitLimit: [227, 548], box: 310, boxGap: 22.0, wing: 0.4, start: 16, lights: false, air: 28, track: 45, rain: 0.2, abrasion: 0.9, grip: 0.885 },
  { key: 6, name: "Imola", place: "Autodromo Enzo e Dino Ferrari", event: "Emilia-Romagna Grand Prix", country: "Imola", laps: 63, gridS: 188.9, poleSide: -1, sectors: [1776, 3371], drs: [{ detect: 4238, from: 4819, to: 726 }], pitLimit: [152, 716], box: 316, boxGap: 24.0, wing: 0.65, start: 15, lights: false, air: 24, track: 43, rain: 0.2, abrasion: 0.95, grip: 0.843 },
  { key: 22, name: "Monaco", place: "Circuit de Monaco", event: "Monaco Grand Prix", country: "Monaco", laps: 78, gridS: -31.5, poleSide: -1, sectors: [1043, 2439], drs: [{ detect: 2779, from: 3020, to: 22 }], pitLimit: [5, 349], box: 74, boxGap: 20.0, wing: 1.0, start: 15, lights: false, air: 22, track: 43, rain: 0.2, abrasion: 0.7, grip: 0.772 },
  { key: 15, name: "Barcelona", place: "Circuit de Barcelona-Catalunya", event: "Spanish Grand Prix", country: "Spain", laps: 66, gridS: 95.5, poleSide: 1, sectors: [1615, 3390], drs: [{ detect: 2460, from: 3001, to: 3319 }, { detect: 4261, from: 4566, to: 635 }], pitLimit: [344, 721], box: 461, boxGap: 25.0, wing: 0.75, start: 15, lights: false, air: 29, track: 49, rain: 0.1, abrasion: 1.25, grip: 0.893 },
  { key: 23, name: "Montreal", place: "Circuit Gilles Villeneuve", event: "Canadian Grand Prix", country: "Canada", laps: 70, gridS: -47.5, poleSide: 1, sectors: [1102, 2503], drs: [{ detect: 1167, from: 1450, to: 1858 }, { detect: 2584, from: 3012, to: 3680 }, { detect: 3812, from: 3995, to: 70 }], pitLimit: [152, 470], box: 212, boxGap: 22.0, wing: 0.3, start: 14, lights: false, air: 24, track: 50, rain: 0.3, abrasion: 0.8, grip: 0.905 },
  { key: 19, name: "Spielberg", place: "Red Bull Ring", event: "Austrian Grand Prix", country: "Austria", laps: 70, gridS: 83.6, poleSide: 1, sectors: [1218, 2910], drs: [{ detect: 349, from: 539, to: 1185 }, { detect: 1297, from: 1490, to: 1994 }, { detect: 3893, from: 4090, to: 264 }], pitLimit: [444, 708], box: 489, boxGap: 18.1, wing: 0.5, start: 15, lights: false, air: 30, track: 49, rain: 0.25, abrasion: 0.95, grip: 0.987 },
  { key: 2, name: "Silverstone", place: "Silverstone Circuit", event: "British Grand Prix", country: "Great Britain", laps: 52, gridS: 113.3, poleSide: 1, sectors: [1829, 4294], drs: [{ detect: 959, from: 1301, to: 1825 }, { detect: 3954, from: 4185, to: 4899 }], pitLimit: [365, 785], box: 476, boxGap: 28.1, wing: 0.6, start: 15, lights: false, air: 22, track: 30, rain: 0.3, abrasion: 1.2, grip: 0.918 },
  { key: 4, name: "Hungaroring", place: "Hungaroring", event: "Hungarian Grand Prix", country: "Hungary", laps: 70, gridS: 12.4, poleSide: -1, sectors: [1745, 3279], drs: [{ detect: 549, from: 719, to: 981 }, { detect: 3992, from: 4217, to: 454 }], pitLimit: [368, 734], box: 474, boxGap: 25.0, wing: 0.95, start: 15, lights: false, air: 22, track: 32, rain: 0.2, abrasion: 1.0, grip: 0.953 },
  { key: 55, name: "Zandvoort", place: "Circuit Zandvoort", event: "Dutch Grand Prix", country: "Netherlands", laps: 72, gridS: 18.3, poleSide: -1, sectors: [1482, 2922], drs: [{ detect: 2396, from: 2587, to: 2930 }, { detect: 3368, from: 3559, to: 145 }], pitLimit: [242, 612], box: 287, boxGap: 21.0, wing: 0.9, start: 15, lights: false, air: 20, track: 28, rain: 0.3, abrasion: 1.1, grip: 1.017 },
  { key: 39, name: "Monza", place: "Autodromo Nazionale Monza", event: "Italian Grand Prix", country: "Italy", laps: 53, gridS: 278.6, poleSide: 1, sectors: [1912, 3735], drs: [{ detect: 2758, from: 3052, to: 3769 }, { detect: 5596, from: 5772, to: 688 }], pitLimit: [141, 577], box: 280, boxGap: 21.0, wing: 0.0, start: 15, lights: false, air: 27, track: 44, rain: 0.12, abrasion: 0.9, grip: 0.965 },
  { key: 144, name: "Baku", place: "Baku City Circuit", event: "Azerbaijan Grand Prix", country: "Azerbaijan", laps: 51, gridS: 71.8, poleSide: 1, sectors: [2007, 4026], drs: [{ detect: 523, from: 702, to: 1295 }, { detect: 4423, from: 5394, to: 60 }], pitLimit: [105, 482], box: 197, boxGap: 20.1, wing: 0.15, start: 15, lights: false, air: 27, track: 44, rain: 0.05, abrasion: 0.75, grip: 0.815 },
  { key: 61, name: "Singapore", place: "Marina Bay Street Circuit", event: "Singapore Grand Prix", country: "Singapore", laps: 62, gridS: 109.8, poleSide: -1, sectors: [1636, 3434], drs: [{ detect: 869, from: 1046, to: 1613 }, { detect: 2938, from: 3125, to: 3422 }, { detect: 3463, from: 3695, to: 4143 }, { detect: 4574, from: 4838, to: 248 }], pitLimit: [100, 497], box: 245, boxGap: 24.1, wing: 0.95, start: 20, lights: true, air: 29, track: 34, rain: 0.3, abrasion: 0.9, grip: 0.796 },
  { key: 12, name: "Sepang", place: "Sepang International Circuit", event: "Malaysian Grand Prix", country: "Malaysia", laps: 55, gridS: 250.8, poleSide: -1, sectors: [1433, 3256], drs: [{ detect: 4112, from: 4402, to: 4941 }, { detect: 5081, from: 5370, to: 100 }], pitLimit: [302, 1081], box: 547, boxGap: 24.0, wing: 0.6, start: 15, lights: false, air: 26, track: 34, rain: 0.45, abrasion: 1.2, grip: 0.898 },
  { key: 9, name: "Austin", place: "Circuit of the Americas", event: "United States Grand Prix", country: "Austin", laps: 56, gridS: 270.4, poleSide: -1, sectors: [1650, 3901], drs: [{ detect: 2474, from: 2934, to: 3553 }, { detect: 5218, from: 5420, to: 467 }], pitLimit: [153, 699], box: 384, boxGap: 25.0, wing: 0.65, start: 14, lights: false, air: 29, track: 46, rain: 0.15, abrasion: 1.1, grip: 0.997 },
  { key: 65, name: "Mexico City", place: "Autódromo Hermanos Rodríguez", event: "Mexico City Grand Prix", country: "Mexico", laps: 71, gridS: 197.7, poleSide: 1, sectors: [1911, 3402], drs: [{ detect: 3909, from: 136, to: 968 }, { detect: 1117, from: 1445, to: 1834 }, { detect: 2882, from: 3142, to: 3459 }], pitLimit: [122, 518], box: 248, boxGap: 25.0, wing: 0.9, start: 14, lights: false, air: 27, track: 51, rain: 0.1, abrasion: 0.8, grip: 0.886 },
  { key: 152, name: "Las Vegas", place: "Las Vegas Strip Circuit", event: "Las Vegas Grand Prix", country: "Las Vegas", laps: 50, gridS: 56.1, poleSide: -1, sectors: [1681, 3377], drs: [{ detect: 211, from: 730, to: 1362 }, { detect: 3296, from: 4278, to: 4963 }], pitLimit: [18, 471], box: 196, boxGap: 22.0, wing: 0.05, start: 20, lights: true, air: 17, track: 18, rain: 0.02, abrasion: 0.7, grip: 0.867 },
  { key: 150, name: "Lusail", place: "Lusail International Circuit", event: "Qatar Grand Prix", country: "Qatar", laps: 57, gridS: 240.0, poleSide: 1, sectors: [2092, 3681], drs: [{ detect: 4884, from: 5337, to: 586 }], pitLimit: [160, 682], box: 341, boxGap: 26.0, wing: 0.7, start: 19, lights: true, air: 23, track: 28, rain: 0.0, abrasion: 1.25, grip: 1.004 },
  { key: 70, name: "Yas Marina", place: "Yas Marina Circuit", event: "Abu Dhabi Grand Prix", country: "Abu Dhabi", laps: 58, gridS: 89.4, poleSide: -1, sectors: [1208, 3542], drs: [{ detect: 1376, from: 1733, to: 2426 }, { detect: 2601, from: 2864, to: 3479 }], pitLimit: [210, 613], box: 260, boxGap: 22.1, wing: 0.6, start: 17, lights: true, air: 27, track: 31, rain: 0.0, abrasion: 0.9, grip: 0.953 },
  { key: 153, name: "Madring", place: "Madring", event: "Spanish Grand Prix", country: "Madrid", laps: 57, gridS: 180.0, poleSide: -1, sectors: [1824, 3866], drs: [{ detect: 414, from: 685, to: 1159 }, { detect: 2248, from: 2631, to: 3134 }], pitLimit: [74, 790], box: 356, boxGap: 30.3, wing: 0.6, start: 15, lights: false, air: 31, track: 54, rain: 0.08, abrasion: 0.9, grip: 0.8 },
];

export const circuitFacts = (key: number) => {
  const f = CIRCUITS.find((c) => c.key === key);
  if (!f) throw new Error(`No game data for circuit ${key}`);
  return f;
};
