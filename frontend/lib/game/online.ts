/** One player's connection to the race server: it keeps the line open, and keeps what the server has said for the screens to show. */
import type { Leg, Row } from "./weekend";
import { PROTOCOL } from "./net";
import type { NetRace } from "./netrace";
import type { Note } from "./session";
import type { Ask, Listed, Room, Signed, Tell } from "./talk";

export type Line = "off" | "connecting" | "on" | "lost";
export type Load = Extract<Tell, { k: "load" }>;
export interface Outcome { leg: Leg | null; rows: Row[]; season: Signed | null }
export interface Heard { from: string; name: string; n: number; at: number }

export class Online {
  line: Line = "off";
  id = "";
  room: Room | null = null;
  rooms: Listed[] | null = null;
  /** what went wrong last, to be shown and forgotten */
  trouble: string | null = null;
  /** the race to put on the screen; stays until the next one or until it is over */
  load: Load | null = null;
  outcome: Outcome | null = null;
  said: Heard | null = null;
  /** ms there and back */
  ping = 60;
  /** the race that is running, once its picture is built */
  race: NetRace | null = null;
  /** bytes since the start, in and out */
  got = 0; sent = 0;
  readonly ears = new Set<(n: Note) => void>();
  private ws: WebSocket | null = null;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private readonly watchers = new Set<() => void>();
  /** counts changes, for whoever compares */
  version = 0;

  constructor(readonly address: string, private readonly secret: string, public name: string) {}

  watch = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  private changed() { this.version++; for (const f of this.watchers) f(); }

  open() {
    if (this.line === "connecting" || this.line === "on") return;
    this.connect("connecting");
  }
  private connect(as: Line) {
    clearTimeout(this.timer);
    this.line = as;
    this.changed();
    let ws: WebSocket;
    try { ws = new WebSocket(this.address); } catch { this.retry(null); return; }
    this.ws = ws;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { if (this.ws === ws) this.ask({ k: "hello", v: PROTOCOL, secret: this.secret, name: this.name }); };
    ws.onmessage = (e) => { if (this.ws === ws) this.hear(e.data as string | ArrayBuffer); };
    ws.onclose = (e) => { if (this.ws === ws) this.retry(e); };
  }
  /** Given up: back to the menu, with a word why. */
  private end(why: string) { this.line = "off"; this.room = null; this.load = null; this.race = null; this.trouble = why || this.trouble; this.changed(); }
  private retry(e: CloseEvent | null) {
    clearInterval(this.beat);
    this.ws = null;
    // closed on purpose: do not knock again
    if (e && (e.code === 4001 || e.code === 1002 || e.code === 1008 || e.code === 1013)) { this.end(e.code === 1002 ? "" : e.reason); return; }
    if (this.line === "off") return;
    this.tries++;
    if (this.tries > (this.room ? 40 : 3)) { this.end("The race server cannot be reached."); return; }
    this.line = "lost";
    this.changed();
    this.timer = setTimeout(() => this.connect("lost"), Math.min(5000, 300 * 1.7 ** this.tries));
  }
  close() {
    this.line = "off";
    clearTimeout(this.timer);
    clearInterval(this.beat);
    const w = this.ws;
    this.ws = null;
    w?.close();
    this.room = null; this.load = null; this.race = null; this.outcome = null;
    this.changed();
  }

  ask(m: Ask) { if (this.ws?.readyState === 1) { const s = JSON.stringify(m); this.sent += s.length; this.ws.send(s); } }
  /** controls; nothing is kept back for a line that is gone */
  bytes = (b: Uint8Array) => { if (this.ws?.readyState === 1) { this.sent += b.length; this.ws.send(b as Uint8Array<ArrayBuffer>); } };

  private hear(d: string | ArrayBuffer) {
    if (typeof d !== "string") { this.got += d.byteLength; this.race?.hear(new Uint8Array(d)); return; }
    this.got += d.length;
    const m = JSON.parse(d) as Tell;
    switch (m.k) {
      case "table": this.race?.table(m); return;
      case "notes": for (const n of m.list) { this.race?.note(n); if (n.kind !== "lights" && n.kind !== "go") for (const f of this.ears) f(n); } return;
      case "pong": { const p = performance.now() - m.t; this.ping += (p - this.ping) * (this.ping === 60 ? 1 : 0.3); if (this.race) this.race.ping = this.ping; return; }
      case "welcome": {
        this.id = m.id; this.name = m.name; this.line = "on"; this.tries = 0;
        const probe = () => this.ask({ k: "ping", t: performance.now() });
        probe(); setTimeout(probe, 250);
        clearInterval(this.beat);
        this.beat = setInterval(probe, 3000);
        break;
      }
      case "room": this.room = m.room; if (m.why) this.trouble = m.why; if (!m.room) { this.load = null; this.race = null; } break;
      case "list": this.rooms = m.rooms; break;
      case "load":
        // back after a dropped line, with this very race still on the screen
        if (this.race && this.load && this.load.setup.seed === m.setup.seed && this.load.leg === m.leg) { this.ask({ k: "loaded" }); return; }
        this.load = m; this.race = null; this.outcome = null;
        break;
      case "result": this.outcome = { leg: m.leg, rows: m.rows, season: m.season }; break;
      case "said": this.said = { from: m.from, name: m.name, n: m.n, at: performance.now() }; break;
      case "error": this.trouble = m.text; break;
    }
    this.changed();
  }
  /** The message has been read. */
  forget() { this.trouble = null; this.changed(); }
  /** The result has been seen; the lobby goes on. */
  done() { this.outcome = null; this.load = null; this.race = null; this.changed(); }
}
