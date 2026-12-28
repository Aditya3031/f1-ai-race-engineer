/** Cars made for this game, next to the team cars: see scripts/car. A copy of the game without the files does not offer them. */
import type { QualityName } from "@/components/replay/engine/quality";

export interface Built { id: string; name: string; line: string; file: string; lite: string }
export const BUILT: Built[] = [{ id: "rb20", name: "Red Bull RB20", line: "The 2024 car, modelled in full detail.", file: "/replay/car/rb20.glb", lite: "/replay/car/rb20-lite.glb" }];

export const builtCar = (id: string) => BUILT.find((b) => b.id === id) ?? null;
export async function builtFile(b: Built, q: QualityName): Promise<Blob> {
  const r = await fetch(q === "low" || q === "medium" ? b.lite : b.file);
  if (!r.ok) throw new Error(`The ${b.name} could not be loaded.`);
  return r.blob();
}
/** Those whose files are there. */
export const builtHere = async () => (await Promise.all(BUILT.map(async (b) => ((await fetch(b.file, { method: "HEAD" }).catch(() => null))?.ok ? b : null)))).filter((b): b is Built => !!b);
