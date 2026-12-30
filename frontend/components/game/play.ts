/** Playing on this computer alone: the browser runs the whole session. */
import { bend } from "@/lib/game/hands";
import { perform, type Act, type Book } from "@/lib/game/highlights";
import type { Note, Session } from "@/lib/game/session";
import type { Play } from "./engine/stage";
import type { Input } from "./input";

export class Solo implements Play {
  /** let the computer drive this car too: for demonstrations and tests */
  auto = false;
  readonly ears = new Set<(n: Note) => void>();
  /** the lap, counted by lines crossed, on which the clock was last turned back: no record */
  turnedOn = -1;
  constructor(readonly session: Session, readonly me: number, readonly input: Input) {}

  /** what is written down for looking at it again */
  book: Book | null = null;
  /** Everything the player does besides driving. */
  act(a: Act) { if (this.book) this.book.act(a); else perform(this.session, this.session.entries[this.me], a); }

  get turning() { return this.input.rewind; }
  /** What was pressed while the race stood still is not pressed. */
  let() {
    const e = this.session.entries[this.me], c = this.input.ctl;
    c.up = e.car.ups; c.down = e.car.downs;
    c.drs = e.ctl.drs; c.limiter = e.ctl.limiter;
  }
  /** The clock runs forward again, from an earlier moment. */
  resume() {
    const e = this.session.entries[this.me];
    this.let();
    this.turnedOn = e.mark;
    if (this.session.setup.mode === "trial") e.valid = false;
  }

  read(dt: number) {
    const e = this.session.entries[this.me], c = this.input.poll(dt, e.car.speed, !e.assists.tc && e.car.loose, bend(this.session.track, e.car));
    // the flap shuts itself at the end of the zone, and the switch goes back with it
    if (!e.drsOk) c.drs = false;
    Object.assign(e.ctl, c);
    if (!e.pilot) this.input.feel(e.car);
  }
  step() {
    const e = this.session.entries[this.me];
    if (this.auto) { const c = e.ai.drive(e.car); Object.assign(e.ctl, c, { up: 0, down: 0, drs: e.drsOk && c.throttle > 0.9 }); }
    this.book?.hand(this.auto);
    this.session.step();
    for (const n of this.session.notes.splice(0)) for (const f of this.ears) f(n);
  }
}
