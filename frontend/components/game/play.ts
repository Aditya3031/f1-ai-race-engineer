/** Playing on this computer alone: the browser runs the whole session. */
import type { Note, Session } from "@/lib/game/session";
import type { Play } from "./engine/stage";
import type { Input } from "./input";

export class Solo implements Play {
  /** let the computer drive this car too: for demonstrations and tests */
  auto = false;
  readonly ears = new Set<(n: Note) => void>();
  constructor(readonly session: Session, readonly me: number, readonly input: Input) {}

  read(dt: number) {
    const e = this.session.entries[this.me], c = this.input.poll(dt, e.car.speed);
    // the flap shuts itself at the end of the zone, and the switch goes back with it
    if (!e.drsOk) c.drs = false;
    Object.assign(e.ctl, c);
  }
  step() {
    const e = this.session.entries[this.me];
    if (this.auto) { const c = e.ai.drive(e.car); Object.assign(e.ctl, c, { up: 0, down: 0, drs: e.drsOk && c.throttle > 0.9 }); }
    this.session.step();
    for (const n of this.session.notes.splice(0)) for (const f of this.ears) f(n);
  }
}
