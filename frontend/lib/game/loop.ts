/** Turns uneven picture frames into even steps of the simulation, so the car drives the same at 20 and at 240 frames a second. */
import { TICK } from "./car";

export class Ticker {
  /** ticks done so far */
  n = 0;
  private left = 0;
  constructor(private readonly step: () => void) {}
  /** Advance by a frame of `dt` seconds. Returns how far the picture is between the last two ticks, 0..1. */
  run(dt: number) {
    // after a long pause (another tab, a breakpoint) go on from here instead of catching up
    this.left += Math.min(dt, 0.25);
    while (this.left >= TICK - 1e-9) {
      this.left -= TICK;
      this.n++;
      this.step();
    }
    return Math.max(0, Math.min(1, this.left / TICK));
  }
}
