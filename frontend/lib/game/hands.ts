/**
 * Hands on a keyboard. A key is either down or up, a steering wheel is not, so this
 * turns pressed keys into what a calm driver would do: a tap is a small correction, a
 * key held turns the wheel on, at once as far as the bend ahead needs and slower beyond, and a key
 * let go in the middle of a corner opens the wheel gently instead of dropping the corner.
 * `steer` is the share of the front tyres' cornering force asked for, -1 right .. 1 left.
 */
import { Limits, type Car } from "./car";
import type { Track } from "./track";

export interface Held { left: boolean; right: boolean; gas: boolean; brake: boolean }

const L = new Limits();
/** What the road just ahead asks of the front tyres at this speed: a share of their force, + for a left turn. */
export function bend(track: Track, car: Car) {
  const v2 = car.speed * car.speed, { k } = track.line, { step, n } = track, a = Math.floor((car.speed * 0.12) / step), b = Math.ceil((car.speed * 0.5) / step), i = Math.max(0, car.mid.i);
  let sum = 0;
  for (let j = a; j <= b; j++) sum += k[(i + j) % n];
  L.set(car, car.gripNow()).at(Math.cos(car.yaw), Math.sin(car.yaw));
  return Math.max(-1, Math.min(1, (v2 * sum) / (b - a + 1) / L.hold(v2, 0)));
}

/** how much slower the wheel opens while the corner still needs it: measured with scripts/game/keys.ts */
const GENTLE = 0.6;
/** how much quicker the wheel goes on up to what the corner ahead needs: somebody who sees the bend knows how far to turn */
const KNOWS = 3;

export class Hands {
  steer = 0;
  gas = 0;
  stop = 0;
  /** the player's own setting: 1 as measured, more turns the wheel quicker */
  quick = 1;

  /** `loose`: on sand or grass, without traction control; `need`: see bend() */
  step(dt: number, v: number, k: Held, loose = false, need = 0) {
    const want = (k.left ? 1 : 0) - (k.right ? 1 : 0), fast = Math.min(1, Math.max(0, (v - 12) / 68)), s = this.steer;
    const on = Math.min(1, Math.abs(s) / 0.55), build = this.quick * (4.2 - 1.9 * fast) * (1 - 0.4 * on) * (want * need > 0 && Math.abs(s) < 0.92 * Math.abs(need) ? 1 + KNOWS : 1), still = Math.min(1, Math.max(0, Math.sign(s) * need) * 3) * Math.min(1, Math.max(0, (v - 5) / 6)), back = (7 - 2.6 * fast) * (1 - GENTLE * still);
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
