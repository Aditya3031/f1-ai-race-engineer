/** Playing online: this browser drives its own car ahead of the server and shows the others where they will be. */
import { bend } from "@/lib/game/hands";
import { idle, type Controls } from "@/lib/game/car";
import { NetRace } from "@/lib/game/netrace";
import type { Online } from "@/lib/game/online";
import type { Note, Session } from "@/lib/game/session";
import type { Play } from "../engine/stage";
import type { Input } from "../input";

export class Linked implements Play {
  readonly ears = new Set<(n: Note) => void>();
  readonly net: NetRace;
  /** the menu is open: hands off */
  away = false;
  /** the computer holds the wheel: for tests */
  auto = false;
  private now: Controls = idle();
  private readonly none = idle();
  private readonly forward = (n: Note) => { for (const f of this.ears) f(n); };

  constructor(readonly online: Online, readonly session: Session, readonly me: number, readonly input: Input) {
    this.net = new NetRace(session, me, online.bytes, online.ping);
    online.ears.add(this.forward);
  }
  get rate() { return this.net.rate; }
  read(dt: number) {
    const e = this.session.entries[this.me], c = this.input.poll(dt, e.car.speed, !e.assists.tc && e.car.loose, bend(this.session.track, e.car));
    if (!e.drsOk) c.drs = false;
    this.now = this.away ? this.none : c;
    if (!this.away && !e.pilot) this.input.feel(e.car);
    if (this.away) { this.none.up = c.up; this.none.down = c.down; }
  }
  step() {
    const e = this.session.entries[this.me];
    if (this.auto) { if (this.net.driving) { const k = e.ai.drive(e.car); Object.assign(this.now, k, { up: 0, down: 0, drs: e.drsOk && k.throttle > 0.9 }); } else this.now.throttle = 1; }
    this.net.tick(this.now);
    // the lights and the start are the same everywhere, so every browser tells them itself
    for (const n of this.session.notes.splice(0)) this.forward(n);
  }
  sent() { this.net.flush(); }
  dispose() { this.online.ears.delete(this.forward); if (this.online.race === this.net) this.online.race = null; }
}
