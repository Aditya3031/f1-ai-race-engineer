/** Which car the player drives, and its model once it has been read. */
import type { QualityName } from "@/components/replay/engine/quality";
import { builtCar, builtFile } from "./built";
import { readCar, type OwnModel } from "./read";
import { dropCar, keepCar, keptFile, type Kept } from "./store";

/** the team's car, one made for the game (built.ts), or the id of a file kept by this browser */
export type Chosen = "team" | string;
const KEY = "race.car", LIMIT: Record<QualityName, { colour: number; other: number }> = { low: { colour: 1024, other: 512 }, medium: { colour: 2048, other: 1024 }, high: { colour: 4096, other: 2048 }, ultra: { colour: 4096, other: 4096 } };

export const chosenCar = (): Chosen => { try { return localStorage.getItem(KEY) || "team"; } catch { return "team"; } };
export const chooseCar = (c: Chosen) => { try { localStorage.setItem(KEY, c); } catch { /* private window */ } };

// the last one read stays ready, so the garage and the race do not read it twice
let last: { key: string; model: Promise<OwnModel> } | null = null;
const keyOf = (id: string, turn: number, q: QualityName) => `${id}/${turn}/${q}`;

export async function modelOf(c: Chosen, q: QualityName): Promise<OwnModel | null> {
  if (c === "team") return null;
  const made = builtCar(c);
  if (made) {
    const key = keyOf(c, 0, q);
    if (last?.key !== key) {
      const model = builtFile(made, q).then((f) => readCar(f, LIMIT[q]));
      last = { key, model };
      model.catch(() => { if (last?.key === key) last = null; });
    }
    return last.model;
  }
  const row = await keptFile(c);
  if (!row) return null;
  const key = keyOf(c, row.turn, q);
  if (last?.key !== key) {
    const model = readCar(row.file, LIMIT[q], row.turn);
    last = { key, model };
    model.catch(() => { if (last?.key === key) last = null; });
  }
  return last.model;
}

/** Take a file into the garage. Throws a sentence that can be shown when it is no use. */
export async function addCar(file: File, q: QualityName): Promise<Kept> {
  const model = await readCar(file, LIMIT[q]), id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const kept: Kept = { id, name: file.name.replace(/\.glb$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 40) || "My car", bytes: file.size, at: Date.now(), turn: 0, tris: Math.round(model.was), wheels: !!model.wheels, credit: model.credit };
  await keepCar({ ...kept, file });
  last = { key: keyOf(id, 0, q), model: Promise.resolve(model) };
  return kept;
}
export async function turnCar(id: string) { const row = await keptFile(id); if (row) await keepCar({ ...row, turn: (row.turn + 1) % 4 }); }
export async function removeCar(id: string) { await dropCar(id); if (last?.key.startsWith(`${id}/`)) last = null; }
