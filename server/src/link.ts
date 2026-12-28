/** One connection: what may come through it, how fast, and what goes back. */
import type { WebSocket } from "ws";
import type { Tell } from "@/lib/game/talk";
import type { Room } from "./room";

/** Lets `rate` things through a second, and `most` at once. */
class Budget {
  private left: number;
  private at = performance.now();
  constructor(private readonly rate: number, private readonly most: number) { this.left = most; }
  take(n = 1) {
    const t = performance.now();
    this.left = Math.min(this.most, this.left + ((t - this.at) / 1000) * this.rate);
    this.at = t;
    if (this.left < n) return false;
    this.left -= n;
    return true;
  }
}

export class Link {
  /** empty until the player has said hello */
  id = "";
  name = "";
  room: Room | null = null;
  ping = 60;
  /** the last sign of life, ms */
  heard = performance.now();
  sent = 0;
  got = 0;
  /** snapshots left out because the connection could not take them */
  skipped = 0;
  private readonly words = new Budget(8, 40);
  private readonly inputs = new Budget(140, 400);
  readonly joins = new Budget(0.5, 8);

  constructor(readonly ws: WebSocket, readonly ip: string) {}

  /** false: too much too fast */
  allow(binary: boolean) { return (binary ? this.inputs : this.words).take(); }
  tell(m: Tell) { this.text(JSON.stringify(m)); }
  text(s: string) { if (this.ws.readyState !== 1) return; this.sent += s.length; this.ws.send(s); }
  bytes(b: Uint8Array) {
    if (this.ws.readyState !== 1) return;
    // a slow line gets fewer snapshots instead of old ones
    if (this.ws.bufferedAmount > 48_000) { this.skipped++; return; }
    this.sent += b.length;
    this.ws.send(b);
  }
  error(text: string) { this.tell({ k: "error", text }); }
  close(code: number, why: string) { try { this.ws.close(code, why); } catch { this.ws.terminate(); } }
}
