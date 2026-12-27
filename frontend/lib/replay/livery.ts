/** Approximate team colours by season, without sponsor marks. */
export interface Livery {
  primary: string; secondary: string; accent: string;
  /** 0 matt .. 1 glossy, and how metallic the paint is */
  gloss: number; metal: number;
  /** painted sheet in public/replay/car (scripts/car/paint_liveries.py); without one the colours above are used */
  sheet?: string;
  word: string;
  /** lettering on the sidepod, and the race number */
  ink: string; number: string;
}

const mk = (primary: string, secondary: string, accent: string, word: string, ink: string, number: string, sheet: string, gloss = 1, metal = 0): Livery => ({ primary, secondary, accent, word, ink, number, sheet, gloss, metal });

const T: Record<string, Livery> = {
  "Red Bull Racing": mk("#141c3a", "#c21a2c", "#f2c02c", "RED BULL", "#f4f5f7", "#f8c412", "redbull", 0.35),
  Mercedes: mk("#101214", "#b9bfc4", "#00b7a5", "MERCEDES", "#e9ecef", "#00c7b1", "mercedes", 1, 0.55),
  Ferrari: mk("#c4101a", "#8d0a12", "#f3e9e4", "FERRARI", "#f7f4ee", "#f7f4ee", "ferrari"),
  McLaren: mk("#f07a0a", "#16181b", "#3aa9e0", "McLAREN", "#16181b", "#f4f5f7", "mclaren"),
  "Aston Martin": mk("#02584c", "#013a33", "#c8dc2a", "ASTON MARTIN", "#f4f5f7", "#c9e01c", "aston", 1, 0.5),
  Alpine: mk("#0c4fa8", "#e86aa6", "#10131c", "ALPINE", "#f4f5f7", "#f4f5f7", "alpine25", 1, 0.35),
  Williams: mk("#0d2f8c", "#0a1c4e", "#5cb6ef", "WILLIAMS", "#f4f5f7", "#f4f5f7", "williams", 1, 0.45),
  RB: mk("#1f3fae", "#e8ebf2", "#d2202c", "RB", "#f4f5f7", "#f4f5f7", "rb24", 1, 0.4),
  "Racing Bulls": mk("#eceff4", "#2146b8", "#d2202c", "RACING BULLS", "#1c49d0", "#f4f5f7", "rb25"),
  AlphaTauri: mk("#16263d", "#e6e9ee", "#8b1f2c", "ALPHATAURI", "#f4f5f7", "#f4f5f7", "alphatauri", 0.5),
  "Alfa Romeo": mk("#8f0d1e", "#14161a", "#e9e6e2", "ALFA ROMEO", "#f4f5f7", "#f4f5f7", "alfa", 1, 0.5),
  "Kick Sauber": mk("#22d13c", "#0f1210", "#0f1210", "SAUBER", "#26e03c", "#26e03c", "sauber", 0.8),
  "Haas F1 Team": mk("#e8e9ea", "#141518", "#d01823", "HAAS", "#f4f5f7", "#f4f5f7", "haas24"),
};

export function liveryFor(team: string, color: string, year: number): Livery {
  if (team === "Kick Sauber" || team === "Sauber") return T["Kick Sauber"];
  if (team === "RB" && year >= 2025) return T["Racing Bulls"];
  if (team === "Alpine" && year < 2025) return { ...T.Alpine, sheet: "alpine24" };
  if (team === "Haas F1 Team" && year >= 2025) return { ...T["Haas F1 Team"], sheet: "haas25" };
  return T[team] ?? { primary: color, secondary: "#15171a", accent: "#e8e8e8", gloss: 1, metal: 0, word: team.toUpperCase(), ink: "#f4f5f7", number: "#f4f5f7" };
}

export const COMPOUND: Record<string, string> = { SOFT: "#e0232b", MEDIUM: "#f4c81f", HARD: "#eceef0", INTERMEDIATE: "#3aa845", WET: "#1f6fd0" };
