/** Turns uneven picture frames into even steps of the simulation, so the car drives the same at 20 and at 240 frames a second. */
import { TICK } from "./car";

export class Ticker {
  /** ticks done so far */
  n = 0;
  private left = 0;
  /** `most`: seconds caught up at once. After a longer gap (another tab, a frozen picture) the race goes on from where it was, so nobody drives blind. */
  constructor(private readonly step: () => void, public most = 0.1) {}
  /** Go on from the last tick, not from where the picture was. */
  reset() { this.left = 0; }
  /** Advance by a frame of `dt` seconds. Returns how far the picture is between the last two ticks, 0..1. */
  run(dt: number) {
    this.left += Math.min(dt, this.most);
    while (this.left >= TICK - 1e-9) {
      this.left -= TICK;
      this.n++;
      this.step();
    }
    return Math.max(0, Math.min(1, this.left / TICK));
  }
}
