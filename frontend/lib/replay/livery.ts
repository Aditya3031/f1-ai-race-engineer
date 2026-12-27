/** Approximate team colours by season, without sponsor marks. */
export interface Livery { primary: string; secondary: string; accent: string; gloss: number }

const T: Record<string, Livery> = {
  "Red Bull Racing": { primary: "#141c3a", secondary: "#c21a2c", accent: "#f2c02c", gloss: 0.35 },
  Mercedes: { primary: "#101214", secondary: "#b9bfc4", accent: "#00b7a5", gloss: 0.6 },
  Ferrari: { primary: "#c4101a", secondary: "#8d0a12", accent: "#f3e9e4", gloss: 0.7 },
  McLaren: { primary: "#f07a0a", secondary: "#16181b", accent: "#3aa9e0", gloss: 0.6 },
  "Aston Martin": { primary: "#02584c", secondary: "#013a33", accent: "#c8dc2a", gloss: 0.8 },
  Alpine: { primary: "#0c4fa8", secondary: "#e86aa6", accent: "#10131c", gloss: 0.6 },
  Williams: { primary: "#0d2f8c", secondary: "#0a1c4e", accent: "#5cb6ef", gloss: 0.6 },
  RB: { primary: "#1f3fae", secondary: "#e8ebf2", accent: "#d2202c", gloss: 0.6 },
  "Racing Bulls": { primary: "#eceff4", secondary: "#2146b8", accent: "#d2202c", gloss: 0.7 },
  AlphaTauri: { primary: "#16263d", secondary: "#e6e9ee", accent: "#8b1f2c", gloss: 0.5 },
  "Alfa Romeo": { primary: "#8f0d1e", secondary: "#14161a", accent: "#e9e6e2", gloss: 0.7 },
  "Kick Sauber": { primary: "#22d13c", secondary: "#0f1210", accent: "#0f1210", gloss: 0.6 },
  "Haas F1 Team": { primary: "#e8e9ea", secondary: "#141518", accent: "#d01823", gloss: 0.6 },
};

export function liveryFor(team: string, color: string, year: number): Livery {
  if (team === "Kick Sauber" || team === "Sauber") return T["Kick Sauber"];
  if (team === "Alfa Romeo" && year < 2023) return { ...T["Alfa Romeo"], secondary: "#e9e6e2" };
  if (team === "RB" && year >= 2025) return T["Racing Bulls"];
  return T[team] ?? { primary: color, secondary: "#15171a", accent: "#e8e8e8", gloss: 0.6 };
}

export const COMPOUND: Record<string, string> = { SOFT: "#e0232b", MEDIUM: "#f4c81f", HARD: "#eceef0", INTERMEDIATE: "#3aa845", WET: "#1f6fd0" };
