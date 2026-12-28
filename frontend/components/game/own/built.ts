/** Cars made for this game, next to the team cars: see scripts/car. A copy of the game without the files does not offer them. */

export interface Built { id: string; name: string; line: string; file: string; lite: string }
export const BUILT: Built[] = [
  { id: "rb20", name: "Red Bull RB20", line: "The 2024 car, modelled in full detail.", file: "/replay/car/rb20.glb", lite: "/replay/car/rb20-lite.glb" },
  { id: "sf25", name: "Ferrari SF-25", line: "The 2025 car, modelled in full detail.", file: "/replay/car/sf25.glb", lite: "/replay/car/sf25-lite.glb" },
  { id: "mcl39", name: "McLaren MCL39", line: "The 2025 car, modelled in full detail.", file: "/replay/car/mcl39.glb", lite: "/replay/car/mcl39-lite.glb" },
  { id: "w16", name: "Mercedes W16", line: "The 2025 car, modelled in full detail.", file: "/replay/car/w16.glb", lite: "/replay/car/w16-lite.glb" },
];

export const builtCar = (id: string) => BUILT.find((b) => b.id === id) ?? null;
export async function builtFile(b: Built, lite: boolean): Promise<Blob> {
  // several megabytes: a connection that drops on the way gets two more tries
  for (let left = 2; ; left--) {
    try {
      const r = await fetch(lite ? b.lite : b.file);
      if (r.ok) return await r.blob();
      if (r.status < 500) left = 0;
    } catch { /* the line dropped */ }
    if (left <= 0) throw new Error(`The ${b.name} could not be loaded.`);
    await new Promise((go) => setTimeout(go, 700));
  }
}
/** Those whose files are there. */
export const builtHere = async () => (await Promise.all(BUILT.map(async (b) => ((await fetch(b.file, { method: "HEAD" }).catch(() => null))?.ok ? b : null)))).filter((b): b is Built => !!b);
