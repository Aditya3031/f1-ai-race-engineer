/**
 * The ghost: a lap that has been driven before, by the player or by the computer, drawn as a car one can
 * see through. It is the usual car model in a pass of its own: first only its depth, so that nothing
 * inside it shows, then its colour, laid thinly over the road behind it. It touches nothing.
 */
import * as THREE from "three";
import { share, Field } from "@/components/replay/engine/field";
import type { World } from "@/components/replay/engine/world";
import { castOf } from "@/lib/game/cast";
import { ghostAt, ghostTime, type GhostLap } from "@/lib/game/ghost";
import { blank } from "@/lib/game/pose";
import type { Entry } from "@/lib/game/session";
import { racer, RACERS } from "@/lib/game/teams";
import type { Track } from "@/lib/game/track";
import { smoothstep } from "@/lib/replay/circuit";
import type { CarState } from "@/lib/replay/motion";

const WHEEL = 0.36;

/** Cool light along its edges, so that it is found at a glance and never taken for a real car. */
function pale(m: THREE.Material) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey.call(m);
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    const last = "gl_FragColor = vec4(airHaze(gl_FragColor.rgb, vW), 2.0);";
    if (!s.fragmentShader.includes(last)) throw new Error("the car's shader ends differently");
    s.fragmentShader = s.fragmentShader.replace(last, `float edge = 1.0 - abs(dot(normal, normalize(vViewPosition))); edge *= edge;
      gl_FragColor = vec4(airHaze(mix(gl_FragColor.rgb, vec3(0.55, 0.86, 1.1), 0.24 + 0.7 * edge), vW), opacity * (0.62 + 0.38 * edge));`);
  };
  m.customProgramCacheKey = () => `${key}-ghost`;
}

export class GhostCar {
  readonly group: THREE.Group;
  lap: GhostLap | null = null;
  /** whose lap it is */
  who: "you" | "computer" = "you";
  private readonly field: Field;
  private readonly cars: CarState[];
  private readonly pairs: [THREE.InstancedMesh, THREE.InstancedMesh][] = [];
  private readonly mats: THREE.Material[];
  private readonly at = new Float64Array(7);
  private readonly was = new THREE.Matrix4();
  private seen = false;
  private roll = 0;

  /** `drivers`: race numbers of those whose laps may be shown */
  constructor(world: World, private readonly track: Track, drivers: number[], epoch: number) {
    const who = [...new Set(drivers)].map((n) => racer(n) ?? RACERS[0]), cast = castOf(track.facts, who, epoch), { q } = world;
    this.cars = cast.drivers.map((d) => ({ ...blank(d.number, d), turn: new Float32Array(4), lift: new Float32Array(4) }));
    this.field = new Field(cast, { heat: () => 0, tyre: () => this.lap?.tyre ?? "SOFT" }, this.cars, { ...q, shine: [0, 0], carLod: [Math.min(7, q.carLod[0]), Math.min(70, q.carLod[1])] }, world.W, world.model.map((l) => ({ body: share(l.body), flap: share(l.flap), wheelF: share(l.wheelF), wheelR: share(l.wheelR) })), world.paint);
    this.group = this.field.group;
    this.mats = [this.field.paintwork, this.field.rubber];
    const depth = new Map(this.mats.map((m) => {
      const only = m.clone();
      only.onBeforeCompile = m.onBeforeCompile;
      only.customProgramCacheKey = m.customProgramCacheKey;
      only.transparent = m.transparent = true;
      only.colorWrite = false;
      only.depthWrite = true;
      Object.assign(m, { depthWrite: false, depthFunc: THREE.LessEqualDepth, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
      pale(m);
      return [m, only] as const;
    }));
    for (const m of [...this.group.children] as THREE.InstancedMesh[]) {
      const pre = new THREE.InstancedMesh(m.geometry, depth.get(m.material as THREE.Material)!, m.count);
      pre.instanceMatrix = m.instanceMatrix;
      pre.frustumCulled = m.castShadow = pre.castShadow = m.receiveShadow = pre.receiveShadow = false;
      pre.renderOrder = 3;
      m.renderOrder = 4;
      m.visible = pre.visible = false;
      this.group.add(pre);
      this.pairs.push([m, pre]);
    }
    this.mats.push(...depth.values());
  }

  /** `t`: seconds into the lap the player is on, or null; `me`: where the player's car is. */
  update(t: number | null, dt: number, cam: THREE.PerspectiveCamera, me: THREE.Vector3, onboard: boolean, wet: number) {
    const { lap: l, at, cars, field } = this, k = l ? Math.max(0, cars.findIndex((c) => c.number === l.driver)) : 0, c = cars[k];
    for (const o of cars) o.shown = false;
    let there = 0;
    if (l && t !== null && ghostAt(l, t, at)) {
      const before = this.seen && c.px !== 0 ? Math.hypot(at[0] - c.px, at[1] - c.py) : 0, v = dt > 0 && before < 8 ? before / dt : c.speed / 3.6;
      Object.assign(c, { x: at[0], y: at[1], px: at[0], py: at[1], pz: at[2], heave: 0, heading: at[3], grade: at[4], bank: at[5], pitch: 0, roll: 0, steer: at[6], shown: true });
      c.vx = Math.cos(at[3]) * v; c.vy = Math.sin(at[3]) * v; c.speed = v * 3.6;
      this.roll = (this.roll + (v * Math.max(0, dt)) / WHEEL) % (Math.PI * 2);
      (c.turn as Float32Array).fill(this.roll);
      // close to the player's own car it gives way, and it comes and goes softly
      const near = Math.hypot(at[0] - me.x, at[1] + me.z);
      there = (onboard ? 0.55 : 0.7) * smoothstep(3.2, 10, near) * smoothstep(0, 0.6, t) * smoothstep(0, 0.6, l.time - t);
    }
    c.shown = there > 0.02;
    if (c.shown) { this.was.copy(this.seen ? field.poses[k].m : this.was); field.place(); if (!this.seen) this.was.copy(field.poses[k].m); }
    this.seen = c.shown;
    this.field.paintwork.opacity = this.field.rubber.opacity = there;
    if (c.shown) field.update(t ?? 0, Math.max(0, dt), cam, field.poses[k].pos, wet, -1);
    for (const [m, pre] of this.pairs) { m.visible &&= c.shown; pre.visible = m.visible; pre.count = m.count; }
  }
  /** how it has moved since the last picture, for keeping the picture steady */
  get mover() { return this.seen ? { now: this.field.poses[this.cars.findIndex((c) => c.shown)].m, was: this.was } : null; }

  /** Seconds the player is behind the ghost at this point of the lap; negative when ahead. */
  delta(e: Entry, t: number): number | null {
    if (!this.lap || !e.timing) return null;
    const then = ghostTime(this.lap, e.prog - (e.mark - 1) * this.track.length);
    return then === null ? null : t - e.lapT - then;
  }

  dispose() { for (const [m, pre] of this.pairs) { m.geometry.dispose(); m.dispose(); pre.dispose(); } for (const m of this.mats) m.dispose(); }
}
