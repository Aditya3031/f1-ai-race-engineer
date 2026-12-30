/** Rain, standing water and drying, the same for every car. Water is 0 on a dry road and 1 where it stands. */
import type { Climate } from "./car";
import type { CircuitFacts } from "./circuits";

export type SkyKind = "clear" | "cloudy" | "overcast";
/** rain strength 0..1 from a moment on, seconds into the session */
export interface Shower { t: number; rain: number }
export interface WeatherPlan {
  sky: SkyKind;
  showers: Shower[];
  /** water on the road at the start */
  wet: number;
  /** wind at the height of the cars: where it blows to, rad, and how hard on average, m/s; none if left out */
  wind?: { to: number; v: number };
}

const CELLS = 48;
/** share of the grip missing off the line on a dry road, what a fully rubbered-in line adds, the crumbs beside it cost, and rubber under water costs: set by hand */
const DUST = 0.03, LAID = 0.014, CRUMBS = 0.022, GREASY = 0.03;
/** Density of the air so many metres above the sea, against that at sea level (standard atmosphere). */
export const thinAt = (height = 0) => (1 - 2.25577e-5 * Math.max(0, height)) ** 5.2559;

export class Weather implements Climate {
  air: number;
  track: number;
  readonly grip: number;
  readonly abrasion: number;
  rain = 0;
  /** water off the racing line, and how much of it the cars have cleared from the line */
  wet: number;
  dryLine = 0;
  /** rubber the cars have left on the line in this session, 0..1 */
  rubber = 0;
  windX = 0; windY = 0;
  /** density of the air at this height, 1 at sea level */
  readonly thin: number;
  t = 0;
  private readonly warm: number;
  private readonly lane = new Float32Array(CELLS);

  constructor(readonly plan: WeatherPlan, facts: CircuitFacts, private readonly line: Float32Array, height = 0) {
    this.thin = thinAt(height);
    this.wet = plan.wet;
    this.rain = this.want();
    const cool = plan.sky === "clear" ? 0 : plan.sky === "cloudy" ? 5 : 11;
    this.air = facts.air - cool * 0.35;
    this.warm = facts.track - cool;
    this.track = this.warm - 9 * Math.min(1, this.wet * 2);
    this.grip = facts.grip;
    this.abrasion = facts.abrasion;
    this.blow();
    this.fill();
  }

  /** gusts come and go within a quarter of a minute or so, and the direction swings a little with them */
  private blow() {
    const w = this.plan.wind;
    if (!w) return;
    const t = this.t, v = w.v * (1 + 0.22 * Math.sin(t * 0.41 + w.to * 7) + 0.13 * Math.sin(t * 0.97 + w.v * 5)), a = w.to + 0.16 * Math.sin(t * 0.13 + w.v * 3);
    this.windX = Math.cos(a) * v; this.windY = Math.sin(a) * v;
  }

  private want() { let r = 0; for (const s of this.plan.showers) if (s.t <= this.t) r = s.rain; return r; }

  /** `traffic` is how many cars pass one place per minute. */
  step(dt: number, traffic: number) {
    this.t += dt;
    const want = this.want();
    this.rain += Math.max(-dt / 40, Math.min(dt / 25, want - this.rain));
    // heavy rain floods the road in about four minutes; sun and wind dry it in about twelve
    const goal = Math.min(1, this.rain * 1.05), up = this.rain * dt * 0.0052, dry = dt * (0.0011 + (0.00055 * Math.max(0, this.warm - 20)) / 15) * (this.rain > 0.02 ? 0.25 : 1);
    if (this.wet < goal) this.wet = Math.min(goal, this.wet + up); else this.wet = Math.max(goal > 0 ? goal * 0.6 : 0, this.wet - dry);
    // tyres throw water off the line; rain fills it again
    this.dryLine += dt * (traffic * 0.00016 * (1 - this.dryLine) - this.rain * 0.012 * this.dryLine);
    this.dryLine = Math.max(0, Math.min(this.rain > 0.02 ? 0.35 : 0.95, this.dryLine));
    // on a dry road every car leaves some rubber; rain washes it off
    this.rubber = Math.max(0, this.rubber + dt * ((this.wet < 0.05 ? traffic * 0.0004 * (1 - this.rubber) : 0) - this.rain * 0.006 * this.rubber));
    this.blow();
    this.track += (this.warm - 9 * Math.min(1, this.wet * 2 + this.rain) - this.track) * Math.min(1, dt / 90);
    this.fill();
  }

  /** depth by distance from the line, so a wheel only has to look it up */
  private fill() {
    for (let k = 0; k < CELLS; k++) {
      const d = k * 0.25, on = d < 1.6 ? 1 : d < 4.5 ? 1 - (d - 1.6) / 2.9 : 0;
      this.lane[k] = Math.max(0, this.wet * (1 - this.dryLine * on) - 0.02 * this.dryLine * on);
    }
  }
  water(i: number, lat: number) { return this.wet <= 0 ? 0 : this.lane[Math.min(CELLS - 1, Math.floor(Math.abs(lat - this.line[i]) * 4))]; }
  /** where the cars drive the road is clean and rubbered in, more with every lap; a car's width beside it lie dust and crumbs of rubber. In the wet that rubber is slippery */
  dust(i: number, lat: number, d: number) {
    const off = Math.min(1, Math.max(0, Math.abs(lat - this.line[i]) - 2.2) / 1.8);
    return d > 0.02 ? 1 - GREASY * this.rubber * (1 - off) : 1 + LAID * this.rubber * (1 - off) - (DUST + CRUMBS * this.rubber) * off;
  }
  /** on the racing line, for drivers choosing tyres */
  get lineWater() { return this.lane[0]; }
}
export const DRY: WeatherPlan = { sky: "clear", showers: [], wet: 0 };
