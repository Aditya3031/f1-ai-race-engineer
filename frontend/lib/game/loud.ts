/** How loud the player wants things. Kept apart from the other choices so the replays can use it too. */
export interface Sound { all: number; engine: number; world: number; radio: boolean }
export const SOUND_START: Sound = { all: 0.8, engine: 1, world: 1, radio: true };
const KEY = "race.sound";
let now: Sound | null = null;

export function loadSound(): Sound {
  try { return { ...SOUND_START, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Sound>) }; } catch { return SOUND_START; }
}
export function saveSound(s: Sound) { now = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private windows may refuse */ } }
/** what counts this moment, without reading the browser's memory for every picture */
export const soundNow = () => (now ??= loadSound());
