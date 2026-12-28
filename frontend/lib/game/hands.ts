/**
 * Hands on a keyboard. A key is either down or up, a steering wheel is not, so this
 * turns pressed keys into what a calm driver would do: a tap is a small correction, a key
 * held down leans in further and further, and the faster the car goes the slower it builds.
 * `steer` is the share of the front tyres' cornering force asked for, -1 right .. 1 left.
 */
export interface Held { left: boolean; right: boolean; gas: boolean; brake: boolean }

export class Hands {
  steer = 0;
  gas = 0;
  stop = 0;

  /** `loose`: on sand or grass, without traction control */
  step(dt: number, v: number, k: Held, loose = false) {
    const want = (k.left ? 1 : 0) - (k.right ? 1 : 0), fast = Math.min(1, Math.max(0, (v - 12) / 68)), s = this.steer;
    // quick to begin with, slower the further the wheel is turned
    const on = Math.min(1, Math.abs(s) / 0.55), build = (4.4 - 2.4 * fast) * (1 - 0.45 * on), back = 7 - 2.6 * fast;
    if (want && want * s >= 0) this.steer = to(s, want, build * dt);
    else if (want) this.steer = to(s, 0, (back + build) * dt); // the other way: through the middle first
    else this.steer = to(s, 0, back * dt);
    // from sand or grass one pulls away with very little throttle
    const most = !k.gas ? 0 : loose && v < 14 ? 0.22 + 0.055 * v : 1;
    this.gas = to(this.gas, most, dt * (this.gas < most ? 5 : 12));
    this.stop = to(this.stop, k.brake ? 1 : 0, dt * (k.brake ? 7 : 12));
  }
}
const to = (x: number, want: number, by: number) => (x < want ? Math.min(want, x + by) : Math.max(want, x - by));
