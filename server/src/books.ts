/**
 * The books of the championships. Every season file carries a seal made with a key only the
 * server has. Players keep a copy, because a small host may lose its disk; whoever changes a
 * result in theirs breaks the seal.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sound, type Season } from "@/lib/game/season";
import { ALPHABET, type Signed } from "@/lib/game/talk";

/** The same text for the same content, whatever the order of the keys. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
export const word = (n: number) => { let s = ""; for (const b of randomBytes(n)) s += ALPHABET[b % ALPHABET.length]; return s; };
/** Who somebody is follows from a secret only their browser knows, so there are no accounts and nothing to steal here. */
export const idOf = (secret: string) => createHash("sha256").update(`race player ${secret}`).digest("base64url").slice(0, 16);

export class Books {
  constructor(private readonly key: string, private readonly dir: string | null) { if (dir) mkdirSync(dir, { recursive: true }); }

  private stamp(s: Season) { return createHmac("sha256", this.key).update(canon(s)).digest("base64url"); }
  sign(season: Season): Signed { return { season, seal: this.stamp(season) }; }

  /** The season in a file a player brings, or the server's own copy if that is newer. null: not ours, or changed. */
  open(file: unknown): Season | null {
    const f = file as Signed | null;
    if (!f || typeof f.seal !== "string" || !sound(f.season)) return null;
    const a = Buffer.from(f.seal), b = Buffer.from(this.stamp(f.season));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const own = this.read(f.season.id);
    return own && own.rev > f.season.rev ? own : f.season;
  }

  private file(id: string) { return this.dir && /^[A-Z0-9]{6,20}$/.test(id) ? path.join(this.dir, `${id}.json`) : null; }
  private read(id: string): Season | null {
    const f = this.file(id);
    if (!f) return null;
    try { const s = (JSON.parse(readFileSync(f, "utf8")) as Signed).season; return sound(s) ? s : null; } catch { return null; }
  }
  save(s: Season) {
    const f = this.file(s.id);
    if (!f) return;
    // written beside and moved into place, so a crash never leaves half a file
    try { writeFileSync(`${f}.new`, JSON.stringify(this.sign(s))); renameSync(`${f}.new`, f); } catch (e) { console.error("season not saved:", (e as Error).message); }
  }
}
