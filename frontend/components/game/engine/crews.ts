/**
 * The pit crews of a race. What happens in the lane is decided by the simulation, alone or on the
 * server: when a car stops, for how long, which tyres it gets. Here its crew comes out of the garage,
 * works for exactly that time and goes back in.
 */
import * as THREE from "three";
import { CrewArt, type Strip } from "@/components/replay/engine/crew";
import type { Field } from "@/components/replay/engine/field";
import { COMPOUNDS } from "@/components/replay/engine/paint";
import { garageBay, garageDoor } from "@/components/replay/engine/pits";
import type { Quality } from "@/components/replay/engine/quality";
import { Crew } from "@/components/replay/engine/stop";
import type { World } from "@/components/replay/engine/world";
import { TICK } from "@/lib/game/car";
import { BOX, type PitLane } from "@/lib/game/pits";
import type { Entry, Session } from "@/lib/game/session";
import { touch, type Track } from "@/lib/game/track";
import type { CarState, Harm } from "@/lib/replay/motion";
import type { Carried } from "./wreck";

/** how far short of the painted middle of its box a car comes to rest, m */
const SHORT = 0.22;
/** the crew comes out when the car is so far from the lane, m */
const CALL = 700;

interface Team {
  /** the box: its place in the scene, and which way it points */
  at: THREE.Matrix4;
  mid: THREE.Vector3;
  door: number;
  strip: Strip;
  ring: THREE.Color;
  crew: Crew | null;
  /** the car being served, and how the stop lies in the scene: where the box is painted, then where the car stands */
  car: number;
  now: THREE.Matrix4;
  old: number;
  next: number;
  /** what of the car is seen broken while it is being mended */
  harm: Harm & { bend: Float64Array; flat: Float64Array };
  /** how far it has been rolled into the garage, m, and where that is in the space of the stop */
  gone: number;
  bay: { x: number; z: number };
}
/** a car that stands in its garage for the rest of the race */
interface Parked { px: number; py: number; pz: number; heading: number }

export class PitCrews {
  readonly art: CrewArt;
  /** noses being carried in this picture */
  readonly noses: Carried[] = [];
  private readonly parked = new Map<number, Parked>();
  private readonly teams: (Team | null)[] = [];
  private readonly side: 1 | -1;
  private readonly most: number;

  constructor(private readonly world: World, private readonly track: Track, private readonly lane: PitLane | null, private readonly field: Field, private readonly q: Quality) {
    this.most = q.name === "low" ? 2 : q.name === "medium" ? 3 : 5;
    this.side = track.garageSide > 0 ? -1 : 1;
    this.art = new CrewArt(world.W, world.crew, world.paint, world.model, field.rubber, this.most * 22);
  }

  /** the place of a team's box, worked out when it is first needed */
  private team(s: Session, e: Entry): Team | null {
    const k = s.garage(e), had = this.teams[k];
    if (had !== undefined) return had;
    const { lane, track, world } = this;
    if (!lane) return (this.teams[k] = null);
    const m = lane.boxes[k] - SHORT, i = Math.max(1, Math.min(lane.n - 2, Math.floor(m / 2))), w = m / 2 - i, off = track.garageSide * BOX - (lane.mid[i] + (lane.mid[i + 1] - lane.mid[i]) * w);
    const tx = lane.tx[i], ty = lane.ty[i], x = lane.x[i] + (lane.x[i + 1] - lane.x[i]) * w - ty * off, y = lane.y[i] + (lane.y[i + 1] - lane.y[i]) * w + tx * off, g = track.probe(x, y, touch());
    // along the lane, up from the road, and to the right
    const fwd = V.set(tx, g.gx * tx + g.gy * ty, -ty).normalize().clone(), up = U.set(-g.gx, 1, g.gy).normalize(), right = W.crossVectors(fwd, up).normalize(), at = new THREE.Matrix4().makeBasis(fwd, U.crossVectors(right, fwd), right).setPosition(x, g.z, -y);
    const p = world.paint.teams.findIndex((t) => t.team === e.racer.team), l = world.paint.teams[p]?.look, plain = new THREE.Color("#888"), suit = l ? new THREE.Color(l.primary) : plain;
    // two colours too alike would make one plain suit
    let second = l ? new THREE.Color(l.secondary) : plain;
    if (l && apart(suit, second) < 0.09) second = new THREE.Color(l.accent);
    return (this.teams[k] = { at, mid: new THREE.Vector3(x, g.z, -y), door: garageDoor(world.circuit, x, y, -ty * track.garageSide, tx * track.garageSide) ?? 5.4, strip: { suit, second, ink: new THREE.Color(l?.ink ?? "#fff"), layer: Math.max(0, p) }, ring: this.field.trim(e.id, 0).ring, crew: null, car: -1, now: at.clone(), old: 0, next: 0,
      harm: { lost: 0, wingL: 1, wingR: 1, nose: 1, tail: 1, body: 1, power: 1, bend: new Float64Array(4), flat: new Float64Array(4) }, gone: 0, bay: this.bay(at, x, y) });
  }

  /** the nearest garage door, in the space of a stop */
  private bay(at: THREE.Matrix4, x: number, y: number) {
    const b = garageBay(this.world.circuit, x, y), v = b ? V.set(b.x, 0, -b.y).setY(at.elements[13]).applyMatrix4(A.copy(at).invert()) : V.set(0, 0, this.side * 4.8);
    return { x: Math.max(-4, Math.min(4, v.x)), z: v.z };
  }

  /**
   * After the cars have been given their places and before they are drawn. `f`: how far this picture is between
   * the last two ticks; `dt`: seconds since the picture before, 0 while the race stands still.
   */
  update(s: Session, cars: CarState[], f: number, dt: number, cam: THREE.PerspectiveCamera) {
    for (const c of cars) if (c.served) { c.bare = 0; c.fresh = null; c.served = false; }
    this.noses.length = 0;
    if (!this.lane || s.setup.mode === "trial") return;
    for (const [i, p] of this.parked) if (s.entries[i]?.out) Object.assign(cars[i], p, REST); else this.parked.delete(i);
    const coming = new Map<number, { e: Entry; far: number }>();
    for (const e of s.entries) {
      if (e.out || e.retired) continue;
      const p = e.pilot;
      let far = Infinity;
      if (p) { if (p.phase === "box") far = -1; else if (p.phase === "in") far = p.box - p.m; }
      else if (e.pitRequested && !e.finished) { const d = this.track.gap(e.car.mid.s, this.lane.from); if (d > -this.lane.before - 40 && d < CALL) far = 1000 + d; }
      if (far === Infinity) continue;
      const k = s.garage(e), had = coming.get(k);
      if (!had || far < had.far) coming.set(k, { e, far });
    }
    for (const { e, far } of coming.values()) {
      const t = this.team(s, e);
      if (!t) continue;
      t.crew ??= new Crew(this.side, t.door, this.q.name !== "low");
      if (t.crew.mode === "home" || (t.crew.mode === "gone" && t.car !== e.id)) { t.crew.expect(e.car.wing < 0.97 && !(e.limping && !e.human)); t.crew.call(far < 110); t.car = e.id; }
      if (t.crew.mode === "ready") { t.next = COMPOUNDS.indexOf(e.nextTyre); if (t.car < 0 || s.entries[t.car]?.pilot?.phase !== "box") t.now.copy(t.at); }
      const p = e.pilot;
      if (p?.phase === "box" && t.crew.mode !== "work") {
        const gone = p.work - p.left, wing = e.car.wing < 0.97 ? 4.5 : 0, bent = e.car.body < 0.9 ? 2.5 : 0;
        t.car = e.id; t.old = COMPOUNDS.indexOf(e.car.tyre); t.next = COMPOUNDS.indexOf(e.nextTyre);
        const push = e.limping && !e.human;
        t.gone = 0;
        t.crew.begin({ work: p.work, wait: p.wait, fix: wing + bent, stuck: (e.id * 7 + e.pitStops * 3) % 4, nose: wing > 0 && !push, body: bent > 0 && !push, push }, gone);
      }
    }
    const seen: { t: Team; far: number }[] = [];
    this.teams.forEach((t, k) => {
      const c = t?.crew;
      if (!t || !c) return;
      const e = s.entries[t.car], p = e?.pilot, state = cars[t.car];
      if (c.mode === "ready" && !coming.has(k)) c.cancel();
      if (c.mode === "work") {
        if (p?.phase === "box") {
          // online the time left comes four times a second: in between it runs by itself
          const told = p.work - p.left + (f - 1) * TICK, t0 = c.t + dt;
          c.step(dt, Math.abs(told - t0) > 0.3 || dt === 0 ? told : p.left > 0 ? t0 + (told - t0) * Math.min(1, dt * 6) : Math.max(told, t0));
        } else if (e?.out && e.why === "bent") { c.push(); c.step(dt, null); } else { c.release(); c.step(dt, null); }
      } else c.step(dt, null);
      if (c.mode === "push" && state) this.roll(t, c, state, dt);
      if (c.mode === "work" && state?.shown) {
        // the car on its jacks, and its wheels
        const g = c.lift(LIFT), up = (g[0] + g[1]) / 2;
        let bare = 0, done = 0;
        for (let j = 0; j < 4; j++) { const w = c.wheel(j); if (w === 1) bare |= 1 << j; else if (w === 2) done |= 1 << j; if (state.lift) state.lift[j] += g[j < 2 ? 0 : 1]; }
        state.heave += up; state.pitch += Math.atan2(g[0] - g[1], 3.6);
        state.bare = bare; state.fresh = done ? [done, t.next] : null; state.served = true;
        // what has been changed is whole again before the simulation says so, and an old nose is off before it is on
        const h = state.harm, o = t.harm, nose = c.nose;
        if (h && (nose || done)) {
          Object.assign(o, { lost: nose ? (h.lost & ~7) | (nose === 1 ? 7 : 0) : h.lost, wingL: nose ? 1 : h.wingL, wingR: nose ? 1 : h.wingR, nose: nose ? 1 : h.nose, tail: h.tail, body: h.body, power: h.power, dead: h.dead });
          for (let j = 0; j < 4; j++) { o.bend[j] = h.bend[j]; o.flat[j] = done & (1 << j) ? 0 : h.flat[j]; }
          state.harm = o;
        }
        // the crew works where the car has really stopped
        E.set(state.bank ?? 0, state.heading, state.grade, "YZX");
        A.compose(V.set(state.px, state.pz, -state.py), Q.setFromEuler(E), ONE);
        const w = Math.min(1, Math.max(0, c.t / 0.3));
        blend(t.now, t.at, A, w * w * (3 - 2 * w));
      }
      if (c.mode === "home") { t.crew = null; t.car = -1; return; }
      seen.push({ t, far: t.mid.distanceTo(cam.position) * (cam.fov / 40) });
    });
    this.art.begin();
    seen.sort((a, b) => a.far - b.far);
    for (const { t, far } of seen.slice(0, this.most)) {
      if (far > 260) break;
      const state = cars[t.car], see = state?.shown ? V.set(state.px, state.pz + 0.8, -state.py).applyMatrix4(A.copy(t.now).invert()) : V.set(0, 0.8, 0);
      this.art.nose = (at, fresh) => this.noses.push({ at: at.clone(), car: t.car, fresh });
      if (state?.shown && t.crew!.mode === "push") B.makeRotationY(state.heading).setPosition(state.px, state.pz, -state.py);
      t.crew!.draw(this.art, t.now, t.strip, t.ring, t.old, t.next, see.clone(), far < (this.q.name === "ultra" ? 34 : this.q.name === "high" ? 20 : this.q.name === "medium" ? 7 : 0), t.crew!.mode === "push" ? B : t.now);
    }
    this.art.end();
  }

  /** A car that cannot go on is rolled backwards into the garage, and stays there. */
  private roll(t: Team, c: Crew, state: CarState, dt: number) {
    const deep = t.bay.z + this.side * 4.3, long = Math.hypot(t.bay.x + 1.5, deep) + 2.2;
    c.pace += (Math.min(1.25, Math.sqrt(Math.max(0, 2 * 0.7 * (long - t.gone))) + 0.04) - c.pace) * Math.min(1, dt * 2);
    t.gone = Math.min(long, t.gone + c.pace * dt);
    // back a little, then round and through the door
    const u = t.gone / long, v = 1 - u, x = 3 * v * v * u * -2.6 + 3 * v * u * u * t.bay.x + u * u * u * t.bay.x, z = 3 * v * u * u * this.side * 0.9 + u * u * u * deep, w = Math.min(1, Math.max(0, (u - 0.04) / 0.62)), turn = -this.side * (Math.PI / 2) * w * w * (3 - 2 * w);
    V.set(x, 0, z).applyMatrix4(t.now);
    const f = U.set(Math.cos(turn), 0, Math.sin(turn)).transformDirection(t.now);
    Object.assign(state, REST, { px: V.x, py: -V.z, pz: V.y, heading: Math.atan2(-f.z, f.x) });
    if (long - t.gone < 0.02) { this.parked.set(t.car, { px: state.px, py: state.py, pz: state.pz, heading: state.heading }); c.parked(x, z, turn); }
  }

  /** The clock has been turned back: whoever was at work may not have begun yet, and whoever waits has been waiting. */
  undo(s: Session) {
    for (const t of this.teams) {
      const c = t?.crew;
      if (!t || !c) continue;
      if (c.mode === "ready") for (let k = 0; k < 8; k++) c.step(0.1, null);
      else if (c.mode !== "work" || s.entries[t.car]?.pilot?.phase !== "box") { t.crew = null; t.car = -1; t.gone = 0; }
    }
  }

  /** wheel guns running at each box, for the sound: where, and how many */
  *guns(): Generator<[THREE.Vector3, number]> { for (const t of this.teams) if (t?.crew?.turning) yield [t.mid, t.crew.turning]; }
  dispose() { this.art.dispose(); }
}

/** how a car stands that nobody drives */
const REST = { shown: true, vx: 0, vy: 0, speed: 0, grade: 0, bank: 0, pitch: 0, roll: 0, heave: 0, steer: 0, rpm: 0, throttle: 0, brake: false, drs: false, quat: null, inPit: false, accel: 0, latAccel: 0, stopped: true };

/** Between two places that are nearly the same. */
function blend(o: THREE.Matrix4, a: THREE.Matrix4, b: THREE.Matrix4, w: number) {
  a.decompose(PA, QA, V); b.decompose(PB, QB, V);
  o.compose(PA.lerp(PB, w), QA.slerp(QB, w), ONE);
}
const apart = (a: THREE.Color, b: THREE.Color) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
const V = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3(), PA = new THREE.Vector3(), PB = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1), Q = new THREE.Quaternion(), QA = new THREE.Quaternion(), QB = new THREE.Quaternion(), A = new THREE.Matrix4(), B = new THREE.Matrix4(), E = new THREE.Euler(), LIFT: [number, number] = [0, 0];
