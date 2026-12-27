/**
 * Keyboard, gamepad and steering wheel, turned into the one set of controls the simulation takes.
 *
 * Keys are either down or up, so for them steering, throttle and brake move towards the
 * pressed position at a hand's pace. Pads and wheels are passed on as they are. Whatever
 * was touched last is in charge. Every action can be mapped to something else.
 */
import { idle, type Controls } from "@/lib/game/car";

export const ACTIONS = [
  ["left", "Steer left"], ["right", "Steer right"], ["gas", "Accelerate"], ["brake", "Brake"], ["up", "Gear up"], ["down", "Gear down"],
  ["drs", "Open DRS"], ["ers", "Overtake power"], ["save", "Recharge battery"], ["reverse", "Reverse"], ["limiter", "Pit speed limiter"], ["view", "Next camera"],
  ["back", "Look back"], ["rescue", "Back on the road"], ["pause", "Pause"],
] as const;
export type Action = (typeof ACTIONS)[number][0];

/** a button, or an axis moving from its rest position to its far end */
export type Bind = { b: number } | { a: number; from: number; to: number };
export interface Mapping { keys: Record<Action, string[]>; pads: Record<string, Partial<Record<Action, Bind>>>; /** 0.4 fine .. 2 quick, for pads and wheels */ curve: number; dead: number }

const KEYS: Record<Action, string[]> = {
  left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"], gas: ["ArrowUp", "KeyW"], brake: ["ArrowDown", "KeyS"], up: ["KeyE"], down: ["KeyQ"],
  drs: ["Space"], ers: ["ShiftLeft", "ShiftRight"], save: ["KeyX"], reverse: ["KeyZ"], limiter: ["KeyL"], view: ["KeyC"], back: ["KeyB"], rescue: ["KeyR"], pause: ["Escape", "KeyP"],
};
const stick = (a: number, to: number): Bind => ({ a, from: 0, to });
/** the layout browsers call "standard": Xbox, PlayStation and most others */
const PAD: Partial<Record<Action, Bind>> = {
  left: stick(0, -1), right: stick(0, 1), gas: { b: 7 }, brake: { b: 6 }, up: { b: 0 }, down: { b: 2 }, drs: { b: 3 }, ers: { b: 1 }, save: { b: 13 }, reverse: { b: 14 }, limiter: { b: 12 }, view: { b: 5 }, back: { b: 4 }, rescue: { b: 8 }, pause: { b: 9 },
};
/** wheels all differ; this is the commonest order, and the settings page lets anyone change it */
const WHEEL: Partial<Record<Action, Bind>> = {
  left: stick(0, -1), right: stick(0, 1), gas: { a: 2, from: 1, to: -1 }, brake: { a: 5, from: 1, to: -1 }, up: { b: 4 }, down: { b: 5 }, drs: { b: 3 }, ers: { b: 1 }, view: { b: 2 }, back: { b: 0 }, rescue: { b: 8 }, pause: { b: 9 },
};
const STORE = "race.controls";
export const defaults = (): Mapping => ({ keys: structuredClone(KEYS), pads: {}, curve: 1.35, dead: 0.04 });
export function loadMapping(): Mapping {
  try {
    const m = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Mapping> | null;
    if (m) return { ...defaults(), ...m, keys: { ...defaults().keys, ...m.keys } };
  } catch { /* unreadable or blocked: start afresh */ }
  return defaults();
}
export function saveMapping(m: Mapping) { try { localStorage.setItem(STORE, JSON.stringify(m)); } catch { /* private window */ } }
export const padMap = (m: Mapping, p: Gamepad) => ({ ...(p.mapping === "standard" ? PAD : WHEEL), ...m.pads[p.id] });

export const value = (p: Gamepad, b: Bind | undefined) => {
  if (!b) return 0;
  if ("b" in b) return p.buttons[b.b]?.value ?? 0;
  const v = p.axes[b.a];
  // many wheels report 0 for a pedal nobody has touched yet
  if (v === undefined || (v === 0 && Math.abs(b.from) > 0.5)) return 0;
  return Math.max(0, Math.min(1, (v - b.from) / (b.to - b.from)));
};
export const pads = () => (typeof navigator === "undefined" || !navigator.getGamepads ? [] : [...navigator.getGamepads()].filter((p): p is Gamepad => !!p?.connected));

const TAPS = new Set<Action>(["up", "down", "drs", "view", "rescue", "pause", "limiter"]);

export class Input {
  readonly ctl: Controls = idle();
  /** told about everything pressed once: camera, pause, back on the road */
  onTap: ((a: Action) => void) | null = null;
  back = false;
  /** what was used last, for the hints on screen */
  device: "keys" | "pad" = "keys";
  private down = new Set<string>();
  private was = new Map<Action, boolean>();
  private steer = 0;
  private gas = 0;
  private stop = 0;

  constructor(public map: Mapping) {
    window.addEventListener("keydown", this.key);
    window.addEventListener("keyup", this.key);
    window.addEventListener("blur", this.release);
  }
  dispose() {
    window.removeEventListener("keydown", this.key);
    window.removeEventListener("keyup", this.key);
    window.removeEventListener("blur", this.release);
  }

  private release = () => this.down.clear();
  private key = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
    const a = (Object.keys(this.map.keys) as Action[]).find((k) => this.map.keys[k].includes(e.code));
    if (!a || e.ctrlKey || e.metaKey || (e.altKey && e.type === "keydown")) return;
    // arrows and space must not scroll the page or press a focused button
    if (a !== "pause") e.preventDefault();
    if (e.type === "keyup") { this.down.delete(e.code); return; }
    if (e.repeat) return;
    this.down.add(e.code);
    this.device = "keys";
    if (TAPS.has(a)) this.tap(a);
  };

  private tap(a: Action) {
    const c = this.ctl;
    if (a === "up") c.up = (c.up + 1) & 255;
    else if (a === "down") c.down = (c.down + 1) & 255;
    else if (a === "drs") c.drs = !c.drs;
    else if (a === "limiter") c.limiter = !c.limiter;
    this.onTap?.(a);
  }
  private held(a: Action) { return this.map.keys[a].some((k) => this.down.has(k)); }

  /** Once per picture; `v` is the car's speed in m/s. */
  poll(dt: number, v: number): Controls {
    const c = this.ctl, on: Partial<Record<Action, number>> = {};
    for (const p of pads()) {
      const m = padMap(this.map, p);
      for (const [a] of ACTIONS) on[a] = Math.max(on[a] ?? 0, value(p, m[a]));
    }
    for (const a of TAPS) {
      const now = (on[a] ?? 0) > 0.5;
      if (now && !this.was.get(a)) { this.device = "pad"; this.tap(a); }
      this.was.set(a, now);
    }
    if (Math.abs((on.right ?? 0) - (on.left ?? 0)) > 0.15 || (on.gas ?? 0) > 0.1 || (on.brake ?? 0) > 0.1) this.device = "pad";
    if (this.down.size) this.device = "keys";

    if (this.device === "pad") {
      const x = (on.right ?? 0) - (on.left ?? 0), d = this.map.dead, m = Math.max(0, Math.abs(x) - d) / (1 - d);
      c.steer = -Math.sign(x) * m ** this.map.curve;
      c.throttle = on.gas ?? 0;
      c.brake = on.brake ?? 0;
      this.steer = c.steer; this.gas = c.throttle; this.stop = c.brake;
    } else {
      // the faster the car, the calmer the hands: a tap at 300 km/h is a small correction
      const want = (this.held("left") ? 1 : 0) - (this.held("right") ? 1 : 0), calm = Math.min(1, v / 80);
      const out = 4.6 - 2.1 * calm, back = 8.5 - 2 * calm, turning = want !== 0 && want * this.steer >= 0;
      this.steer = to(this.steer, want, (turning ? out : back) * dt);
      this.gas = to(this.gas, this.held("gas") ? 1 : 0, dt * (this.held("gas") ? 5 : 12));
      this.stop = to(this.stop, this.held("brake") ? 1 : 0, dt * (this.held("brake") ? 7 : 12));
      c.steer = this.steer;
      c.throttle = this.gas;
      c.brake = this.stop;
    }
    const press = (a: Action) => this.held(a) || (on[a] ?? 0) > 0.5;
    c.ers = press("ers") ? 2 : press("save") ? 0 : 1;
    c.reverse = press("reverse");
    if (c.reverse) { c.throttle = Math.max(c.throttle, 0.8); }
    this.back = press("back");
    return c;
  }
}
const to = (x: number, want: number, by: number) => (x < want ? Math.min(want, x + by) : Math.max(want, x - by));
