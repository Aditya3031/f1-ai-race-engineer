/**
 * The race clock. One number, in seconds from lights out, that everything on
 * screen is a pure function of: cars, wheels, cameras, tower, weather. Seeking
 * is just setting it. The render loop advances it; React never does.
 */
export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];

export class RaceClock {
  t = 0;
  playing = false;
  speed = 1;
  /** bumped on every jump so cameras can cut instead of gliding */
  seeks = 0;
  /** true while the motion data for t is still downloading */
  waiting = false;
  private listeners = new Set<() => void>();

  constructor(public min: number, public max: number) {
    this.t = min;
  }

  advance(dt: number) {
    if (!this.playing || this.waiting) return;
    // A tab that was asleep returns with a huge dt: resume, don't leap.
    this.t = Math.min(this.max, this.t + Math.min(dt, 0.25) * this.speed);
    if (this.t >= this.max) this.set({ playing: false });
  }

  seek(t: number) {
    this.t = Math.min(this.max, Math.max(this.min, t));
    this.seeks++;
    this.emit();
  }

  set(patch: Partial<Pick<RaceClock, "playing" | "speed">>) {
    Object.assign(this, patch);
    this.emit();
  }

  /** Called on play / pause / speed / seek, not on every frame. */
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((fn) => fn());
  }
}
