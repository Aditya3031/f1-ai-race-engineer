/**
 * Shared playback clock for the circuit lab. The 3D scene advances it every
 * frame; charts and readouts subscribe and move their cursors through refs,
 * so the lap can play at 60 fps without re-rendering React trees.
 */
export class Playback {
  t = 0;
  playing = true;
  speed = 1;
  duration = 90;
  private listeners = new Set<(t: number) => void>();

  subscribe(fn: (t: number) => void): () => void {
    this.listeners.add(fn);
    fn(this.t);
    return () => this.listeners.delete(fn);
  }

  set(t: number) {
    this.t = Math.min(Math.max(0, t), this.duration);
    this.listeners.forEach((fn) => fn(this.t));
  }

  advance(dt: number) {
    if (!this.playing) return;
    let t = this.t + dt * this.speed;
    if (t > this.duration + 1.5) t = 0; // loop with a short hold at the line
    this.t = t;
    this.listeners.forEach((fn) => fn(Math.min(t, this.duration)));
  }
}
