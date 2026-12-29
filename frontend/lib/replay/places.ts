/**
 * How each circuit is dressed: names on its boards, kerb and board colours, the flag that
 * flies there and what stands in front of its walls. Shapes come from the circuit files;
 * this is only paint. A circuit without an entry gets the plain one.
 */
import type { Biome } from "./circuit";

export interface Place {
  /** painted on boards, the name of the circuit first */
  names: string[];
  flag: keyof typeof FLAGS;
  kerbs: [string, string];
  boards: [paint: string, letters: string, stripe?: string][];
  tyres?: boolean;
  biome?: Biome;
  /** height of the pit building, m */
  pit?: number;
}

const RED = "#c8281e", WHITE = "#e8e8e4", INK = "#14161a", PAPER = "#f4f5f6";
const v = (r: number, g: number, b: number) => `vec3(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)})`;
const red = v(0.62, 0.01, 0.03), white = v(0.86, 0.86, 0.86), blue = v(0.01, 0.05, 0.32), green = v(0, 0.2, 0.05), black = v(0.012, 0.012, 0.012), gold = v(0.93, 0.6, 0.02);
/** Stripes of equal or given widths, from the pole or from the top. */
const bars = (axis: "x" | "y", cols: string[], w = cols.map(() => 1)) => {
  const all = w.reduce((a, b) => a + b), q = axis === "x" ? "vU.x" : "(1.0 - vU.y)";
  let at = 0, out = `c = ${cols[cols.length - 1]};`;
  const cuts = w.slice(0, -1).map((x) => (at += x) / all);
  for (let i = cuts.length - 1; i >= 0; i--) out += ` if (${q} < ${cuts[i].toFixed(4)}) c = ${cols[i]};`;
  return out;
};
const disc = (x: number, y: number, r: number, col: string) => `if (length((vU - vec2(${x.toFixed(3)}, ${y.toFixed(3)})) * vec2(1.5, 1.0)) < ${r.toFixed(3)}) c = ${col};`;
const canton = (x: number, y: number, col: string) => `if (vU.x < ${x.toFixed(3)} && vU.y > ${y.toFixed(3)}) c = ${col};`;
const star = (x: number, y: number, r: number, col: string) => `{ vec2 q = (vU - vec2(${x.toFixed(3)}, ${y.toFixed(3)})) * vec2(1.5, 1.0); float a = atan(q.x, q.y), s = cos(floor(0.5 + a / 1.25664) * 1.25664 - a) * length(q); if (s < ${(r * 0.55).toFixed(4)} && length(q) < ${r.toFixed(4)} * (0.62 + 0.42 * cos(a * 5.0))) c = ${col}; }`;
const moon = (x: number, r: number, col: string, back: string) => disc(x, 0.5, r, col) + disc(x + r * 0.2, 0.5, r * 0.8, back);
const cross = (col: string, w: number) => `if (abs(vU.x - 0.36) < ${(w / 1.5).toFixed(3)} || abs(vU.y - 0.5) < ${w.toFixed(3)}) c = ${col};`;

/** Drawn on the cloth: vU runs from the pole and from the bottom edge, `c` is the colour. */
export const FLAGS = {
  chequered: `c = mod(floor(vU.x * 8.0) + floor(vU.y * 5.0), 2.0) < 0.5 ? ${black} : ${white};`,
  argentina: bars("y", [v(0.18, 0.45, 0.78), white, v(0.18, 0.45, 0.78)]) + disc(0.5, 0.5, 0.11, gold),
  australia: `c = ${v(0, 0.01, 0.18)};` + `if (vU.x < 0.5 && vU.y > 0.5) { vec2 q = abs(vec2(vU.x * 2.0, vU.y * 2.0 - 1.0) - 0.5); if (abs(q.x - q.y) < 0.09) c = ${white}; if (abs(q.x - q.y) < 0.035) c = ${red}; if (min(q.x, q.y) < 0.13) c = ${white}; if (min(q.x, q.y) < 0.075) c = ${red}; }` + star(0.25, 0.24, 0.12, white) + star(0.75, 0.82, 0.07, white) + star(0.75, 0.18, 0.07, white) + star(0.63, 0.56, 0.07, white) + star(0.87, 0.62, 0.07, white),
  austria: bars("y", [red, white, red]),
  azerbaijan: bars("y", [v(0, 0.25, 0.6), red, v(0.02, 0.28, 0.08)]) + moon(0.47, 0.13, white, red) + star(0.55, 0.5, 0.06, white),
  bahrain: `{ float z = abs(fract(vU.y * 5.0) - 0.5) * 2.0; c = vU.x < 0.26 + 0.10 * (1.0 - z) ? ${white} : ${red}; }`,
  belgium: bars("x", [black, gold, red]),
  brazil: `{ vec2 q = abs(vU - 0.5) * vec2(1.0, 0.86); c = ${v(0, 0.26, 0.08)}; if (q.x + q.y < 0.40) c = vec3(0.95, 0.72, 0.02); if (length((vU - 0.5) * vec2(1.5, 1.0)) < 0.2) c = vec3(0.01, 0.03, 0.24); }`,
  britain: `{ c = ${blue}; vec2 q = abs(vU - 0.5) * vec2(1.5, 1.0); float d = abs(q.x * 0.555 - q.y * 0.832); if (d < 0.095) c = ${white}; if (d < 0.034) c = ${red}; if (min(q.x, q.y) < 0.155) c = ${white}; if (min(q.x, q.y) < 0.092) c = ${red}; }`,
  canada: bars("x", [red, white, red], [1, 2, 1]) + `{ vec2 q = (vU - vec2(0.5, 0.52)) * vec2(1.5, 1.0); float a = atan(q.x, q.y); if (length(q) < 0.17 + 0.07 * cos(a * 7.0) * step(-0.2, q.y) || (abs(q.x) < 0.014 && q.y < 0.0 && q.y > -0.3)) c = ${red}; }`,
  china: `c = ${red};` + star(0.18, 0.72, 0.17, gold) + star(0.35, 0.9, 0.055, gold) + star(0.42, 0.78, 0.055, gold) + star(0.42, 0.62, 0.055, gold) + star(0.35, 0.5, 0.055, gold),
  france: bars("x", [blue, white, red]),
  germany: bars("y", [black, red, gold]),
  hungary: bars("y", [red, white, green]),
  india: bars("y", [v(0.95, 0.32, 0.03), white, green]) + disc(0.5, 0.5, 0.14, blue) + disc(0.5, 0.5, 0.11, white) + disc(0.5, 0.5, 0.03, blue),
  italy: bars("x", [v(0, 0.28, 0.08), white, red]),
  japan: `c = ${white};` + disc(0.5, 0.5, 0.3, v(0.55, 0, 0.04)),
  korea: `c = ${white}; { vec2 q = (vU - 0.5) * vec2(1.5, 1.0); q = vec2(q.x * 0.832 + q.y * 0.555, q.y * 0.832 - q.x * 0.555); if (length(q) < 0.25) { bool up = q.y > 0.0; if (length(q - vec2(-0.125, 0.0)) < 0.125) up = true; if (length(q - vec2(0.125, 0.0)) < 0.125) up = false; c = up ? ${red} : ${blue}; } }`,
  malaysia: `c = mod(floor(vU.y * 14.0), 2.0) > 0.5 ? ${red} : ${white};` + canton(0.5, 0.428, blue) + `if (vU.x < 0.5 && vU.y > 0.43) { vec2 q = (vU - vec2(0.2, 0.715)) * vec2(1.5, 1.0); if (length(q) < 0.2 && length(q - vec2(0.06, 0.0)) > 0.17) c = ${gold}; q = (vU - vec2(0.34, 0.715)) * vec2(1.5, 1.0); if (length(q) < 0.1 + 0.04 * cos(atan(q.y, q.x) * 14.0)) c = ${gold}; }`,
  mexico: bars("x", [v(0, 0.2, 0.1), white, red]) + disc(0.5, 0.5, 0.12, v(0.2, 0.13, 0.04)),
  monaco: bars("y", [red, white]),
  morocco: `c = ${v(0.5, 0.01, 0.04)};` + star(0.5, 0.5, 0.25, v(0, 0.16, 0.07)),
  netherlands: bars("y", [v(0.42, 0.01, 0.03), white, v(0.02, 0.07, 0.3)]),
  portugal: bars("x", [green, red], [2, 3]) + disc(0.4, 0.5, 0.2, gold) + disc(0.4, 0.5, 0.11, red) + disc(0.4, 0.5, 0.06, white),
  qatar: `{ float z = abs(fract(vU.y * 9.0) - 0.5) * 2.0; c = vU.x < 0.28 + 0.09 * (1.0 - z) ? ${white} : ${v(0.25, 0.01, 0.05)}; }`,
  russia: bars("y", [white, v(0, 0.05, 0.4), red]),
  saudi: `c = ${v(0, 0.15, 0.06)}; if (vU.x > 0.2 && vU.x < 0.8 && abs(vU.y - 0.28) < 0.022) c = ${white}; if (vU.x > 0.22 && vU.x < 0.78 && abs(vU.y - 0.58) < 0.13 && sin(vU.x * 90.0) * sin(vU.x * 37.0 + vU.y * 30.0) > 0.1) c = ${white};`,
  singapore: bars("y", [red, white]) + `{ vec2 q = (vU - vec2(0.2, 0.75)) * vec2(1.5, 1.0); if (length(q) < 0.17 && length(q - vec2(0.07, 0.0)) > 0.15) c = ${white}; }` + star(0.31, 0.84, 0.045, white) + star(0.26, 0.74, 0.045, white) + star(0.36, 0.74, 0.045, white) + star(0.28, 0.65, 0.045, white) + star(0.34, 0.65, 0.045, white),
  southafrica: `{ float y = abs(vU.y - 0.5), t = vU.x * 1.5; c = vU.y > 0.5 ? ${red} : ${blue}; float d = min(y, t < 0.75 ? abs(y - (0.5 - t * 0.667)) : y); if (d < 0.165) c = ${white}; if (d < 0.1) c = ${v(0, 0.2, 0.08)}; if (t < 0.5 && y < 0.37 - t * 0.74) c = ${gold}; if (t < 0.42 && y < 0.3 - t * 0.74) c = ${black}; }`,
  spain: bars("y", [red, gold, red], [1, 2, 1]) + disc(0.32, 0.5, 0.1, red),
  sweden: `c = ${v(0, 0.14, 0.4)};` + cross(gold, 0.1),
  switzerland: `c = ${red}; { vec2 q = abs(vU - 0.5) * vec2(1.5, 1.0); if ((q.x < 0.1 && q.y < 0.32) || (q.y < 0.1 && q.x < 0.32)) c = ${white}; }`,
  turkey: `c = ${v(0.75, 0.01, 0.02)};` + `{ vec2 q = (vU - vec2(0.36, 0.5)) * vec2(1.5, 1.0); if (length(q) < 0.25 && length(q - vec2(0.065, 0.0)) > 0.2) c = ${white}; }` + star(0.57, 0.5, 0.12, white),
  uae: bars("y", [v(0, 0.22, 0.06), white, black]) + `if (vU.x < 0.25) c = ${red};`,
  usa: `c = mod(floor(vU.y * 13.0), 2.0) < 0.5 ? ${red} : ${white};` + canton(0.4, 0.4615, v(0.02, 0.03, 0.16)) + `if (vU.x < 0.39 && vU.y > 0.475) { vec2 q = fract(vec2(vU.x / 0.4 * 6.0, (vU.y - 0.4615) / 0.5385 * 5.0)) - 0.5; if (length(q) < 0.24) c = ${white}; }`,
};

const plainBoards: Place["boards"] = [["#b3141d", "#ffffff"], [PAPER, "#b3141d", "#b3141d"], [INK, "#ffffff"], ["#e9e2d0", "#57231c"], ["#17315f", "#ffffff"]];
const two = (a: string, b: string, on = "#ffffff", onB = "#ffffff"): Place["boards"] => [[a, on], [PAPER, a, a], [b, onB], [INK, "#ffffff", a], [PAPER, b]];
const RW: [string, string] = [RED, WHITE];
/** red, white and green in turn does not fit two colours: the pair that shows most */
const italy = two("#0f7a3d", "#c21a22"), usa = two("#1d3f86", "#b9202c"), germany = two("#14161a", "#c21a22"), france = two("#1c3f94", "#c8202a"), spain = two("#c21a22", "#f0b81a", "#ffffff", INK), britain = two("#17315f", "#c21a22");

/** By OpenF1's circuit key; circuits from before that feed have numbers from 1000. */
export const PLACES: Record<number, Place> = {
  2: { names: ["SILVERSTONE", "GREAT BRITAIN", "HOME OF BRITISH MOTOR RACING"], flag: "britain", kerbs: RW, boards: britain, tyres: true, pit: 12 },
  4: { names: ["HUNGARORING", "BUDAPEST", "MAGYARORSZÁG"], flag: "hungary", kerbs: RW, boards: two("#1c6b3c", "#c21a22"), tyres: true, biome: "temperate", pit: 11 },
  6: { names: ["IMOLA", "EMILIA-ROMAGNA", "ENZO E DINO FERRARI"], flag: "italy", kerbs: RW, boards: italy, tyres: true, biome: "temperate", pit: 11 },
  7: { names: ["SPA-FRANCORCHAMPS", "STAVELOT", "BELGIUM"], flag: "belgium", kerbs: ["#b82a20", "#d2b02f"], tyres: true, boards: [["#c8201f", "#ffffff"], ["#f0c419", INK, INK], [INK, "#f0c419", "#c8201f"], [PAPER, "#c8201f"], ["#17315f", "#ffffff"]] },
  9: { names: ["AUSTIN", "TEXAS", "CIRCUIT OF THE AMERICAS"], flag: "usa", kerbs: ["#b9202c", WHITE], boards: usa, pit: 13 },
  10: { names: ["ALBERT PARK", "MELBOURNE", "AUSTRALIA"], flag: "australia", kerbs: RW, boards: two("#12663a", "#e8b81f", "#ffffff", INK), tyres: true, biome: "temperate" },
  12: { names: ["SEPANG", "KUALA LUMPUR", "MALAYSIA"], flag: "malaysia", kerbs: RW, boards: two("#1a3f8f", "#c21a22"), tyres: true, biome: "tropical", pit: 12 },
  14: { names: ["INTERLAGOS", "SÃO PAULO", "BRASIL"], flag: "brazil", kerbs: ["#1c4fa3", "#e8c832"], boards: [["#12663a", "#ffd935"], ["#ffd935", "#12663a", "#12663a"], [PAPER, "#17315f"], ["#17315f", "#ffffff", "#ffd935"], [INK, "#ffffff"]] },
  15: { names: ["BARCELONA", "CATALUNYA", "MONTMELÓ"], flag: "spain", kerbs: RW, boards: spain, tyres: true, pit: 11 },
  19: { names: ["SPIELBERG", "AUSTRIA", "STEIERMARK"], flag: "austria", kerbs: RW, boards: two("#c21a22", "#17315f"), tyres: true, pit: 12 },
  22: { names: ["MONACO", "MONTE-CARLO", "PRINCIPAUTÉ DE MONACO"], flag: "monaco", kerbs: RW, boards: two("#c21a22", "#14161a"), tyres: true, pit: 9 },
  23: { names: ["MONTRÉAL", "GILLES VILLENEUVE", "CANADA"], flag: "canada", kerbs: RW, boards: two("#c21a22", "#17315f"), tyres: true, pit: 12 },
  39: { names: ["MONZA", "AUTODROMO NAZIONALE", "ITALIA"], flag: "italy", kerbs: RW, boards: italy, tyres: true, biome: "temperate", pit: 11 },
  46: { names: ["SUZUKA", "MIE", "JAPAN"], flag: "japan", kerbs: RW, boards: two("#c21a22", "#17315f"), tyres: true, biome: "temperate", pit: 12 },
  49: { names: ["SHANGHAI", "CHINA", "JIADING"], flag: "china", kerbs: RW, boards: two("#c21a22", "#e8b81f", "#ffd935", "#7c0f18"), tyres: true, biome: "temperate", pit: 13 },
  55: { names: ["ZANDVOORT", "NEDERLAND", "NOORD-HOLLAND"], flag: "netherlands", kerbs: RW, boards: two("#e2661b", "#17315f"), tyres: true, pit: 9 },
  61: { names: ["SINGAPORE", "MARINA BAY", "MARINA BAY STREET CIRCUIT"], flag: "singapore", kerbs: RW, boards: two("#c21a22", "#14161a"), pit: 13 },
  63: { names: ["SAKHIR", "BAHRAIN", "BAHRAIN INTERNATIONAL CIRCUIT"], flag: "bahrain", kerbs: RW, boards: [["#b3141d", "#ffffff"], [PAPER, "#b3141d", "#b3141d"], [INK, "#ffffff"], ["#e9e2d0", "#57231c"], ["#7c0f18", "#f3e9d8", "#f3e9d8"]], pit: 11.2 },
  65: { names: ["MÉXICO", "HERMANOS RODRÍGUEZ", "CIUDAD DE MÉXICO"], flag: "mexico", kerbs: ["#c21a22", "#1c7a45"], boards: two("#0f6b45", "#c21a22"), biome: "temperate", pit: 12 },
  70: { names: ["YAS MARINA", "ABU DHABI", "UNITED ARAB EMIRATES"], flag: "uae", kerbs: ["#1c5fae", WHITE], boards: two("#1c5fae", "#14161a"), pit: 13 },
  144: { names: ["BAKU", "AZERBAIJAN", "BAKU CITY CIRCUIT"], flag: "azerbaijan", kerbs: RW, boards: two("#1c7fae", "#c21a22"), pit: 9 },
  149: { names: ["JEDDAH", "SAUDI ARABIA", "JEDDAH CORNICHE CIRCUIT"], flag: "saudi", kerbs: ["#1c7a45", WHITE], boards: two("#0f6b3c", "#14161a"), pit: 13 },
  150: { names: ["LUSAIL", "QATAR", "DOHA"], flag: "qatar", kerbs: ["#7a1230", WHITE], boards: two("#7a1230", "#14161a"), pit: 13 },
  151: { names: ["MIAMI", "FLORIDA", "MIAMI GARDENS"], flag: "usa", kerbs: ["#1f9fae", "#e8638c"], boards: two("#1f9fae", "#e8638c"), biome: "tropical", pit: 12 },
  152: { names: ["LAS VEGAS", "NEVADA", "LAS VEGAS STRIP CIRCUIT"], flag: "usa", kerbs: RW, boards: two("#c21a52", "#14161a"), biome: "desert", pit: 14 },
  153: { names: ["MADRID", "MADRING", "ESPAÑA"], flag: "spain", kerbs: RW, boards: spain, pit: 13 },
};
const PLAIN: Place = { names: [], flag: "chequered", kerbs: RW, boards: plainBoards, tyres: true };
export const placeOf = (key: number): Place => PLACES[key] ?? PLAIN;
export const paints = { germany, france, usa, italy, spain, britain };
