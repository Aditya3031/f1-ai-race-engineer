/** A player without a screen: the browser's own connection and prediction, with the computer's driver holding the wheel. */
import { idle, TICK } from "@/lib/game/car";
import { NetRace } from "@/lib/game/netrace";
import { Online } from "@/lib/game/online";
import { Session } from "@/lib/game/session";
import type { Track } from "@/lib/game/track";

export class Robot {
  readonly on: Online;
  race: NetRace | null = null;
  readonly misses: number[] = [];
  private last = performance.now();
  private left = 0;
  private built = "";
  private heard = 0;
  private timer: ReturnType<typeof setInterval>;
  /** hands off the wheel */
  idle = false;
  constructor(address: string, name: string, private readonly track: (key: number) => Track, secret = `test-secret-${name}-${Math.random().toString(36).slice(2)}-0123456789`) {
    this.on = new Online(address, secret, name);
    this.on.watch(() => this.look());
    this.on.open();
    this.timer = setInterval(() => this.frame(), 8);
  }
  private look() {
    const l = this.on.load, key = l ? `${l.setup.seed} ${l.leg}` : "";
    if (!l) { this.race = null; this.built = ""; return; }
    if (key === this.built) return;
    this.built = key;
    const s = new Session(this.track(l.setup.circuit), l.setup);
    this.race = this.on.race = new NetRace(s, l.me, this.on.bytes, this.on.ping);
    this.on.ask({ k: "loaded" });
  }
  private frame() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000), r = this.race;
    this.last = now;
    if (!r) return;
    this.left += dt * r.rate;
    while (this.left >= TICK) {
      this.left -= TICK;
      const e = r.mine, c = idle();
      if (!this.idle && r.driving) { const k = e.ai.drive(e.car); Object.assign(c, k, { up: 0, down: 0, drs: e.drsOk && k.throttle > 0.9 }); }
      else if (!this.idle) c.throttle = 1;
      r.tick(c);
      r.session.notes.length = 0;
    }
    r.flush();
    if (r.heard > this.heard) { this.heard = r.heard; if (r.driving && r.session.phase === "run") this.misses.push(r.miss); }
  }
  close() { clearInterval(this.timer); this.on.close(); }
}
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(what: string, f: () => unknown, ms = 8000) { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error(`waited too long: ${what}`); await wait(10); } }
