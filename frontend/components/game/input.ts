/**
 * Keyboard, gamepad and steering wheel, turned into the one set of controls the simulation takes.
 *
 * Keys are either down or up, so for them steering, throttle and brake move towards the
 * pressed position at a hand's pace. Pads and wheels are passed on as they are. Whatever
 * was touched last is in charge. Every action can be mapped to something else.
 */
import { CLICKS, idle, SETS, type Controls } from "@/lib/game/car";
import type { Car } from "@/lib/game/car";
import { Hands } from "@/lib/game/hands";
import { GRASS, KERB } from "@/lib/game/track";

export const ACTIONS = [
  ["left", "Steer left"], ["right", "Steer right"], ["gas", "Accelerate"], ["brake", "Brake"], ["up", "Gear up"], ["down", "Gear down"],
  ["drs", "Open DRS"], ["ers", "Overtake power"], ["save", "Recharge battery"], ["reverse", "Reverse"], ["limiter", "Pit speed limiter"], ["ahead", "Brakes more to the front"], ["astern", "Brakes more to the rear"], ["locked", "Differential: rear wheels together"], ["free", "Differential: rear wheels freer"], ["drag", "More engine braking"], ["roll", "Less engine braking"], ["pit", "Request pit stop"], ["tyre", "Select next tyre"], ["view", "Next camera"],
  ["back", "Look back"], ["rewind", "Turn back time (hold)"], ["replay", "See the last crash again"], ["rescue", "Back on the road"], ["radio", "Team radio (online)"], ["pause", "Pause"],
] as const;
export type Action = (typeof ACTIONS)[number][0];

/** a button, or an axis moving from its rest position to its far end */
export type Bind = { b: number } | { a: number; from: number; to: number };
export interface Mapping { keys: Record<Action, string[]>; pads: Record<string, Partial<Record<Action, Bind>>>; /** 0.4 fine .. 2 quick, for pads and wheels */ curve: number; dead: number; /** how fast the arrow keys turn the wheel, 1 as usual */ quick: number; /** how strongly the controller shakes, 0 .. 1 */ shake: number }

const KEYS: Record<Action, string[]> = {
  left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"], gas: ["ArrowUp", "KeyW"], brake: ["ArrowDown", "KeyS"], up: ["KeyE"], down: ["KeyQ"],
  drs: ["Space"], ers: ["ShiftLeft", "ShiftRight"], save: ["KeyX"], reverse: ["KeyZ"], limiter: ["KeyL"], ahead: ["Period"], astern: ["Comma"], locked: ["BracketRight"], free: ["BracketLeft"], drag: ["Quote"], roll: ["Semicolon"], pit: ["KeyT"], tyre: ["KeyY"], view: ["KeyC"], back: ["KeyB"], rewind: ["KeyF"], replay: ["KeyG"], rescue: ["KeyR"], radio: ["KeyV"], pause: ["Escape", "KeyP"],
};
const stick = (a: number, to: number): Bind => ({ a, from: 0, to });
/** the layout browsers call "standard": Xbox, PlayStation and most others */
const PAD: Partial<Record<Action, Bind>> = {
  left: stick(0, -1), right: stick(0, 1), gas: { b: 7 }, brake: { b: 6 }, up: { b: 0 }, down: { b: 2 }, drs: { b: 3 }, ers: { b: 1 }, save: { b: 13 }, reverse: { b: 14 }, limiter: { b: 12 }, pit: { b: 10 }, tyre: { b: 11 }, view: { b: 5 }, back: { b: 4 }, rewind: { b: 15 }, rescue: { b: 8 }, pause: { b: 9 },
};
/** wheels all differ; this is the commonest order, and the settings page lets anyone change it */
const WHEEL: Partial<Record<Action, Bind>> = {
  left: stick(0, -1), right: stick(0, 1), gas: { a: 2, from: 1, to: -1 }, brake: { a: 5, from: 1, to: -1 }, up: { b: 4 }, down: { b: 5 }, drs: { b: 3 }, ers: { b: 1 }, pit: { b: 8 }, tyre: { b: 9 }, view: { b: 2 }, back: { b: 0 }, rewind: { b: 6 }, rescue: { b: 10 }, pause: { b: 11 },
};
const STORE = "race.controls";
export const defaults = (): Mapping => ({ keys: structuredClone(KEYS), pads: {}, curve: 1.35, dead: 0.04, quick: 1, shake: 0.7 });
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

const TAPS = new Set<Action>(["replay", "up", "down", "drs", "view", "rescue", "pause", "limiter", "ahead", "astern", "locked", "free", "drag", "roll", "pit", "tyre", "radio"]);

export class Input {
  readonly ctl: Controls = idle();
  /** told about everything pressed once: camera, pause, back on the road */
  onTap: ((a: Action) => void) | null = null;
  back = false;
  /** the key for turning back the clock is held */
  rewind = false;
  /** what was used last, for the hints on screen */
  device: "keys" | "pad" = "keys";
  private down = new Set<string>();
  private was = new Map<Action, boolean>();
  private readonly hands = new Hands();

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
    else if (a === "ahead") c.bal = Math.min(CLICKS, c.bal + 1);
    else if (a === "astern") c.bal = Math.max(-CLICKS, c.bal - 1);
    else if (a === "locked") c.diff = Math.min(SETS, c.diff + 1);
    else if (a === "free") c.diff = Math.max(-SETS, c.diff - 1);
    else if (a === "drag") c.coast = Math.min(SETS, c.coast + 1);
    else if (a === "roll") c.coast = Math.max(-SETS, c.coast - 1);
    this.onTap?.(a);
  }
  private shook = 0;
  /** Shakes the controller the way the car shakes: `rough` for heavy, slow blows, `buzz` for fine ones, 0 .. 1. Call it as often as you like. */
  shake(rough: number, buzz: number) {
    const now = performance.now(), k = this.map.shake;
    if (this.device !== "pad" || k <= 0 || now - this.shook < 60 || rough + buzz < 0.03) return;
    this.shook = now;
    const on = (v: number) => Math.min(1, Math.max(0, v * k));
    for (const p of pads()) void p.vibrationActuator?.playEffect?.("dual-rumble", { duration: 90, strongMagnitude: on(rough), weakMagnitude: on(buzz) })?.catch(() => { /* this one cannot */ });
  }
  private held(a: Action) { return this.map.keys[a].some((k) => this.down.has(k)); }

  /** What the hands would feel of this car: blows, kerbs, loose ground, a flat spot, sliding and locked wheels, a gear going in. */
  feel(c: Car) {
    const v = Math.min(1, c.speed / 60);
    let rough = Math.min(1, c.hit * 0.12) + 0.35 * c.scrape * v, buzz = c.shift > 0 ? 0.35 : 0;
    for (let i = 0; i < 4; i++) {
      const kind = c.on[i].kind;
      if (kind === KERB) rough += 0.16 * v; else if (kind >= GRASS) rough += 0.2 * v;
      if (c.speed > 4) buzz += 0.22 * Math.min(1, Math.max(0, c.slip[i] - 1.1));
      rough += 0.25 * c.spot[i] * v;
    }
    this.shake(rough, buzz);
  }

  /** Once per picture; `v` is the car's speed in m/s, `loose` and `need` as for the hands. */
  poll(dt: number, v: number, loose = false, need = 0): Controls {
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
      this.hands.steer = c.steer; this.hands.gas = c.throttle; this.hands.stop = c.brake;
    } else {
      const h = this.hands;
      h.quick = this.map.quick;
      h.step(dt, v, { left: this.held("left"), right: this.held("right"), gas: this.held("gas"), brake: this.held("brake") }, loose, need);
      c.steer = h.steer;
      c.throttle = h.gas;
      c.brake = h.stop;
    }
    const press = (a: Action) => this.held(a) || (on[a] ?? 0) > 0.5;
    c.ers = press("ers") ? 2 : press("save") ? 0 : 1;
    c.reverse = press("reverse");
    if (c.reverse) { c.throttle = Math.max(c.throttle, 0.8); }
    this.back = press("back");
    this.rewind = press("rewind");
    return c;
  }
}
