/** Car files the player has opened, kept by this browser on this computer. They are never sent anywhere. */

export interface Kept { id: string; name: string; bytes: number; at: number; turn: number; tris: number; wheels: boolean; credit: string }
type Row = Kept & { file: Blob };

const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("race-garage", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("cars", { keyPath: "id" }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(new Error("This browser does not let the game keep files. In a private window that is normal."));
});
async function act<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try { return await new Promise<T>((ok, no) => { const t = db.transaction("cars", mode), r = f(t.objectStore("cars")); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(new Error(t.error?.name === "QuotaExceededError" ? "There is no room left for this file in the browser's storage." : "The file could not be kept.")); }); }
  finally { db.close(); }
}
const bare = ({ id, name, bytes, at, turn, tris, wheels, credit }: Row): Kept => ({ id, name, bytes, at, turn, tris, wheels, credit });
export const keptCars = async () => (await act("readonly", (s) => s.getAll() as IDBRequest<Row[]>)).map(bare).sort((a, b) => a.at - b.at);
export const keptFile = async (id: string) => (await act("readonly", (s) => s.get(id) as IDBRequest<Row | undefined>)) ?? null;
export const keepCar = (r: Row) => act("readwrite", (s) => s.put(r));
export const dropCar = (id: string) => act("readwrite", (s) => s.delete(id));
