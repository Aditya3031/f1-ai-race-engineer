/** Turns the director's shot into a camera: position, aim, lens, focus and shake. */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import { smoothstep } from "@/lib/replay/circuit";
import type { Director, Shot } from "@/lib/replay/director";
import type { CarState, Motion } from "@/lib/replay/motion";
import type { CarPose, Field } from "./field";

/** Smooth pseudo-random wobble in -1..1, a pure function of time. */
const wob = (t: number, k: number) => (Math.sin(t * 1.31 + k * 7.1) + Math.sin(t * 2.17 + k * 3.3) * 0.6 + Math.sin(t * 3.73 + k * 5.7) * 0.35) / 1.95;

/**
 * A camera operator's hand on one axis. It matches the speed of what it follows,
 * so a steady pan has no lag, but it needs a moment to answer a change.
 */
class Hand {
  private v = 0;
  private rate = 0;
  private seen = 0;
  constructor(private turn = 0) {}
  private diff(a: number, b: number) { return this.turn ? Math.atan2(Math.sin(a - b), Math.cos(a - b)) : a - b; }
  snap(x: number) { this.v = this.seen = x; this.rate = 0; this.fresh = 2; }
  private fresh = 0;
  step(x: number, stiff: number, dt: number) {
    if (dt <= 0) return this.v;
    const want = clamp(this.diff(x, this.seen) / dt, -60, 60);
    this.seen = x;
    if (this.fresh > 0) { this.fresh--; this.rate = want; this.v = x; return x; } // a cut starts already panning
    const n = Math.ceil(dt / 0.012), h = Math.min(dt, 0.25) / n, w = stiff + Math.abs(want) * 5;
    for (let i = 0; i < n; i++) {
      this.rate += (w * w * this.diff(x, this.v) + 2 * w * (want - this.rate)) * h;
      this.v += this.rate * h;
    }
    return this.v;
  }
}

export class Cameras {
  readonly camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 14000);
  /** what the shot is about, for focus and the sharp shadow map */
  readonly focus = new THREE.Vector3();
  focusRadius = 40;
  dof = 0;
  /** metres to what is sharp: on some shots the operator finds the car only after the cut */
  focusAt = 10;
  shot: Shot | null = null;
  /** car the camera is mounted on, or -1 */
  onboard = -1;
  cutCount = 0;
  readonly orbit = { yaw: 2.6, pitch: 0.32, dist: 9 };
  private pos = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private fov = 40;
  private sPos = new THREE.Vector3();
  private sAim = new THREE.Vector3();
  private sFov = 40;
  private sUp = new THREE.Vector3(0, 1, 0);
  private pan = new Hand(1);
  private tilt = new Hand();
  private zoom = new Hand();
  private pull = new Hand();
  /** 0..1, how rough the ride is: kerbs and what lies beyond them, building and dying away */
  private rough = 0;
  /** real seconds since the cut */
  private age = 0;
  /** a close-up of one part of the car, so the car as a whole need not fit */
  private detail = false;
  private flank = 1;
  private lift = 0.7;
  private arm = 7;
  private lean = 0;
  private lagHeading = 0;
  private lastT = 0;
  private blend = 0;
  private from = { pos: new THREE.Vector3(), q: new THREE.Quaternion(), fov: 40 };

  constructor(private c: CircuitModel, private motion: Motion, private field: Field, private director: Director, private cover: (x: number, y: number) => number) {}

  update(t: number, dtReal: number, dtRace: number, rate: number) {
    const prev = this.shot;
    const { shot, cut } = this.director.update(t, rate);
    this.shot = shot;
    const i = this.motion.cars.findIndex((c) => c.number === shot.car);
    const car = this.motion.cars[i], pose = this.field.poses[i];
    if (!car?.shown) { this.wide(); return; }
    if (cut) {
      this.cutCount++;
      // glide between two views of the same car, unless the race itself has jumped
      const near = Math.abs(t - this.lastT) < 0.5 && this.camera.position.distanceTo(pose.pos) < 45;
      const same = prev && prev.car === shot.car && this.director.mode !== "auto" && near && prev.tower < 0 && shot.tower < 0;
      this.blend = same ? 1 : 0;
      if (same) { this.from.pos.copy(this.camera.position).sub(pose.pos); this.from.q.copy(this.camera.quaternion); this.from.fov = this.camera.fov; }
      this.lagHeading = car.heading;
    }
    this.lastT = t;
    this.onboard = -1;
    this.dof = 0;
    this.up.set(0, 1, 0);
    this.detail = false;
    this.age = cut ? 0 : this.age + dtReal;
    this.frame(shot, car, pose, t, dtRace, dtReal, cut);

    // Smoothing works in the car's frame for moving cameras, so speed never makes it lag behind.
    const fixed = shot.tower >= 0 || shot.kind === "grid";
    const k = cut || this.onboard >= 0 ? 1 : 1 - Math.exp(-dtReal * (fixed ? 9 : 7));
    if (fixed || this.onboard >= 0) {
      this.sPos.copy(this.pos);
      this.sAim.copy(this.aim);
      if (shot.tower >= 0) this.operate(t, dtReal, cut);
    } else {
      const off = this.pos.clone().sub(pose.pos), aim = this.aim.clone().sub(pose.pos);
      if (cut) { this.relPos.copy(off); this.relAim.copy(aim); }
      this.relPos.lerp(off, k);
      this.relAim.lerp(aim, k);
      this.sPos.copy(pose.pos).add(this.relPos);
      this.sAim.copy(pose.pos).add(this.relAim);
      const g = this.c.ground(this.sPos.x, -this.sPos.z) + 0.45;
      if (this.sPos.y < g) this.sPos.y = g;
    }
    this.sFov = cut || shot.tower >= 0 ? this.fov : this.sFov + (this.fov - this.sFov) * k;
    this.sUp.copy(this.up);
    if (this.onboard < 0 && !this.detail) this.keepInFrame(pose.pos);

    const cam = this.camera;
    cam.position.copy(this.sPos);
    cam.up.copy(this.sUp);
    cam.lookAt(this.sAim);
    // tall screens see less to the sides, so widen the lens to keep the action in frame
    cam.fov = cam.aspect < 1.3 ? deg(2 * Math.atan(Math.tan(rad(this.sFov / 2)) * (1.3 / cam.aspect) ** 0.65)) : this.sFov;
    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dtReal / 0.9);
      const u = smoothstep(0, 1, this.blend);
      cam.position.lerp(this.from.pos.clone().add(pose.pos), u);
      cam.quaternion.slerp(this.from.q, u);
      cam.fov += (this.from.fov - cam.fov) * u;
    }
    if (this.onboard >= 0 || shot.kind === "chase") this.shake(car, t, dtReal, cut);
    const near = this.onboard >= 0 ? 0.12 : shot.kind === "heli" ? 8 : shot.tower >= 0 ? (shot.kind === "trackside" ? 0.5 : 1.8) : 0.35;
    cam.near = near;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.focus.copy(pose.pos);
    const d = cam.position.distanceTo(pose.pos);
    if (cut) this.pull.snap(Math.log(d));
    const low = shot.kind === "trackside" || (shot.kind === "cinematic" && !this.detail), late = low ? (fract(shot.t0 * 0.37) < 0.5 ? 1.1 : -0.9) * Math.exp(-(Math.max(0, this.age - 0.25) ** 1.5) * 5) : 0;
    this.focusAt = Math.exp(this.pull.step(Math.log(d), 5, dtReal) + late);
    const seen = d * Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, cam.aspect);
    this.focusRadius = this.onboard >= 0 ? 34 : Math.min(150, Math.max(14, seen * 1.6 + 8));
    if (this.onboard >= 0) this.focus.addScaledVector(pose.fwd, 24);
  }

  /** What the ride does to a camera that travels with the car: a buzz that grows with speed, a rattle over kerbs. */
  private shake(car: CarState, t: number, dt: number, cut: boolean) {
    const v = Math.hypot(car.vx, car.vy), over = car.inPit ? -9 : Math.abs(car.lat) - (car.lat > 0 ? this.c.left[car.i] : this.c.right[car.i]);
    const want = (0.75 * smoothstep(-1.1, -0.5, over) + 0.25 * smoothstep(0.6, 1.6, over)) * smoothstep(8, 45, v);
    this.rough = cut ? want : this.rough + (want - this.rough) * (1 - Math.exp(-dt * (want > this.rough ? 16 : 5)));
    const fast = smoothstep(25, 90, v), on = this.onboard >= 0, k = (on ? 0.00055 : 0.0008) * fast * fast + (on ? 0.0032 : 0.0042) * this.rough;
    if (k < 1e-5) return;
    // the same moment of the race always shakes the same way
    TURN.set(wob(t * 21, 31) * k, wob(t * 17, 32) * k * 0.5, wob(t * 14, 33) * k * 0.8);
    this.camera.quaternion.multiply(SHAKE.setFromEuler(TURN));
    this.camera.position.y += wob(t * 19, 34) * (on ? 0.0015 : 0.012) * this.rough;
  }

  /** Begin free look from wherever the camera is now. */
  startOrbit() {
    const car = this.motion.cars.find((c) => c.number === this.shot?.car);
    if (!car) return;
    const d = this.camera.position.clone().sub(this.focus);
    if (d.length() > 60 || this.onboard >= 0) { Object.assign(this.orbit, { yaw: 2.6, pitch: 0.3, dist: 9 }); return; }
    this.orbit.dist = Math.max(4, d.length());
    this.orbit.yaw = Math.atan2(-d.z, d.x) - car.heading;
    this.orbit.pitch = Math.min(1.4, Math.max(0.03, Math.asin((d.y - 0.6) / this.orbit.dist) || 0.2));
  }

  /** Whatever else the shot is composed around, the car it is about stays inside the picture. */
  private keepInFrame(car: THREE.Vector3) {
    const f = V1.copy(this.sAim).sub(this.sPos).normalize(), c = V2.copy(car).sub(this.sPos);
    c.y += 0.5;
    const z = c.dot(f);
    if (z < 0.5) { this.sAim.copy(this.sPos).add(c); return; }
    const right = V3.crossVectors(f, this.up).normalize(), up = V4.crossVectors(right, f);
    const tall = Math.tan(rad(this.sFov / 2)), wide = tall * Math.max(1, this.camera.aspect);
    const x = c.dot(right) / z, y = c.dot(up) / z;
    const ex = x - clamp(x, -wide * 0.7, wide * 0.7), ey = y - clamp(y, -tall * 0.66, tall * 0.66);
    if (ex || ey) this.sAim.copy(this.sPos).add(f).addScaledVector(right, ex).addScaledVector(up, ey);
  }

  /** Fixed cameras: pan, tilt and zoom by hand, with the small tremor of a long lens. */
  private operate(t: number, dt: number, cut: boolean) {
    const d = V1.copy(this.aim).sub(this.sPos), len = d.length();
    const yaw = Math.atan2(d.z, d.x), pitch = Math.asin(clamp(d.y / len, -1, 1));
    if (cut) { this.pan.snap(yaw); this.tilt.snap(pitch); this.zoom.snap(Math.log(this.fov)); }
    this.fov = Math.exp(this.zoom.step(Math.log(this.fov), 2.6, dt));
    const tremor = rad(this.fov) * 0.012, near = smoothstep(26, 6, len) * 0.006;
    const a = this.pan.step(yaw, 6.5, dt) + wob(t, 1) * tremor + wob(t * 9.3, 4) * near;
    const b = this.tilt.step(pitch, 6.5, dt) + wob(t, 2) * tremor * 0.6 + wob(t * 11.1, 9) * near;
    this.sAim.set(Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)).multiplyScalar(len).add(this.sPos);
  }

  private relPos = new THREE.Vector3();
  private relAim = new THREE.Vector3();

  private wide() {
    const c = this.c.centre;
    this.camera.position.set(c.x[0] + 60, c.z[0] + 70, -c.y[0] + 60);
    this.camera.lookAt(c.x[0], c.z[0], -c.y[0]);
    this.focus.set(c.x[0], c.z[0], -c.y[0]);
    this.camera.updateMatrixWorld();
  }

  private frame(shot: Shot, car: CarState, pose: CarPose, t: number, dtRace: number, dtReal: number, cut: boolean) {
    const v = Math.hypot(car.vx, car.vy);
    const fast = smoothstep(15, 85, v);
    const flat = new THREE.Vector3(Math.cos(car.heading), 0, -Math.sin(car.heading));
    const side = new THREE.Vector3(-flat.z, 0, flat.x);
    const oi = shot.other === null ? -1 : this.motion.cars.findIndex((c) => c.number === shot.other);
    const other = oi >= 0 && this.motion.cars[oi].shown ? this.field.poses[oi] : null;
    const gap = other ? other.pos.distanceTo(pose.pos) : Infinity;
    const heading = (tau: number) => {
      const u = cut ? 1 : 1 - Math.exp(-Math.abs(dtRace) / tau);
      this.lagHeading += Math.atan2(Math.sin(car.heading - this.lagHeading), Math.cos(car.heading - this.lagHeading)) * u;
      return this.lagHeading;
    };

    if (shot.tower >= 0) {
      const w = this.director.towers[shot.tower];
      this.pos.set(w.x, w.z, -w.y);
      // corner cameras stand on a crane that drifts a little through the shot
      if (shot.kind === "entry" || shot.kind === "exit") this.pos.y += 1.1 * smoothstep(0, 7, this.age);
      const pair = other ? smoothstep(50, 28, gap) * smoothstep(15, 34, this.pos.distanceTo(pose.pos)) : 0, both = pair * Math.min(gap, 50);
      // framing: each shot picks wide, normal or tight, opens a touch loose and settles; two cars always fit
      const style = fract(shot.t0 * 0.618 + shot.tower * 0.37), low = shot.kind === "trackside";
      const size = low ? 4.6 + style * 1.6 : style < 0.28 ? 10.5 : style < 0.72 ? 6.6 : 5.1;
      const h = Math.max(size, (both + 9 * pair) * 0.54) * (1 + 0.55 * Math.exp(-this.age * 1.1));
      // room ahead of a car crossing the picture
      const sight = V1.copy(pose.pos).sub(this.pos).normalize(), cross = Math.abs(sight.x * flat.z - sight.z * flat.x);
      this.aim.copy(pose.pos).addScaledVector(flat, Math.min(1, v / 35) * (0.8 + cross * h * 0.2));
      if (pair) this.aim.lerp(V1.copy(pose.pos).add(other!.pos).multiplyScalar(0.5), pair);
      this.aim.y += 0.45 + h * 0.03;
      const d = this.pos.distanceTo(this.aim);
      this.fov = clamp(deg(2 * Math.atan(h / 2 / d)), 2.4, low ? 58 : 46);
      this.dof = low ? 0.7 : 0.4;
      return;
    }
    switch (shot.kind) {
      case "grid": {
        // low crane move up the grid
        const u = (t - shot.t0) / Math.max(2, shot.t1 - shot.t0);
        this.pos.copy(pose.pos).addScaledVector(flat, 13 - 3 * u).addScaledVector(side, 5.5 - u * 4).add(new THREE.Vector3(0, 1.1 + u * 4.2, 0));
        this.aim.copy(pose.pos).addScaledVector(flat, -14 - 8 * u).setY(pose.pos.y + 0.4);
        this.fov = 34;
        return;
      }
      case "heli": {
        const turn = shot.t0 * 0.7 + (t - shot.t0) * 0.045;
        // a real helicopter stays high and uses a long lens; at the start it drops lower to hold the whole pack
        const opening = shot.t0 < 9;
        const back0 = heading(3.2) + Math.PI, swing = Math.sin(turn) * 0.9;
        // as low as treetops and roofs along the line of sight allow, now and a second ahead; steep in the pits, to see past the garages
        const climb = (a: number) => {
          let rise = opening ? 0.58 : car.inPit ? 1.24 : 0.56;
          for (const ahead of [0, v]) for (const s of [8, 16, 24, 33, 43, 54, 66]) {
            const top = this.cover(car.px + flat.x * ahead + Math.cos(a) * s, car.py - flat.z * ahead + Math.sin(a) * s);
            if (top) rise = Math.max(rise, Math.min(1.2, Math.atan2(top + 1.5 - pose.pos.y, s) + 0.1));
          }
          return rise;
        };
        // it flies on whichever side of the road has less in the way
        if (cut) this.flank = climb(back0 + swing) <= climb(back0 - swing) + 0.04 ? 1 : -1;
        const a = back0 + swing * this.flank, ca = Math.cos(a), sa = Math.sin(a), rise = climb(a);
        this.lift += (rise - this.lift) * (cut ? 1 : 1 - Math.exp(-dtReal * 0.9));
        const reach = opening ? 70 : 98, h = Math.sin(this.lift) * reach, back = Math.cos(this.lift) * reach;
        this.pos.set(pose.pos.x + ca * back, pose.pos.y + h, pose.pos.z - sa * back);
        this.aim.copy(pose.pos).addScaledVector(flat, opening ? 8 : 5);
        if (other) this.aim.lerp(other.pos, 0.5 * smoothstep(75, 55, gap));
        this.aim.x += wob(t, 5) * 0.6;
        this.aim.z += wob(t, 3) * 0.6;
        this.fov = opening ? 36 : clamp(11.5 + 4 * Math.exp(-this.age * 0.7) + (other ? Math.min(gap, 62) * 0.21 * smoothstep(75, 55, gap) : 0), 11.5, 25);
        return;
      }
      case "battle": {
        // behind and beside whichever car is second, with the other in the same frame; it moves across as one passes
        const sgn = shot.t0 % 2 < 1 ? 1 : -1, u = (t - shot.t0) / 8, near = Math.min(60, other ? gap : 0);
        const by = other ? smoothstep(4, -5, V1.copy(other.pos).sub(pose.pos).dot(flat)) : 0, hold = other ? smoothstep(75, 55, gap) : 0;
        const rear = V2.copy(pose.pos).lerp(other?.pos ?? pose.pos, by * hold), lead = V3.copy(other?.pos ?? pose.pos).lerp(pose.pos, by);
        const r = 7.6 + near * 0.07;
        const a = heading(0.8) + Math.PI + sgn * (0.6 - u * 0.35) * smoothstep(60, 12, near);
        this.pos.set(rear.x + Math.cos(a) * r, rear.y + 2.1 + near * 0.045, rear.z - Math.sin(a) * r);
        this.aim.copy(rear).lerp(lead, hold * Math.min(0.5, 6 / Math.max(6, near) + 0.12));
        this.aim.y += 0.6;
        this.fov = 42 + 8 * fast;
        return;
      }
      case "cinematic": {
        const u = (t - shot.t0) / 7, sgn = shot.t0 % 2 < 1 ? 1 : -1;
        const pick = Math.floor(shot.t0 / 7) % 5;
        if (pick === 3) {
          // close on a front wheel: steering, suspension and brakes at work
          const w = heading(0.25), px = Math.cos(w), pz = -Math.sin(w);
          this.pos.set(pose.pos.x + px * (3.6 - u * 1.1) - pz * sgn * 3.1, pose.pos.y + 0.62 + wob(t * 6, 3) * 0.012 * fast, pose.pos.z + pz * (3.6 - u * 1.1) + px * sgn * 3.1);
          this.aim.set(pose.pos.x + px * 1.5 - pz * sgn * 0.7, pose.pos.y + 0.42, pose.pos.z + pz * 1.5 + px * sgn * 0.7);
          this.fov = 36;
          this.dof = 0.8;
          this.detail = true;
          return;
        }
        if (pick === 4) {
          // straight down from a drone
          const w = heading(1.1);
          this.pos.set(pose.pos.x - Math.cos(w) * 3, pose.pos.y + 21 - 4 * u, pose.pos.z + Math.sin(w) * 3);
          this.aim.copy(pose.pos).addScaledVector(flat, 1.2);
          this.up.set(Math.cos(w), 0, -Math.sin(w));
          this.fov = 32;
          return;
        }
        const a = heading(0.6) + (pick === 0 ? 0.35 + u * 0.6 : pick === 1 ? Math.PI - 0.55 + u * 0.35 : 1.35 + u * 0.3) * sgn;
        const r = pick === 0 ? 7.4 : pick === 1 ? 5.6 : 6.4;
        this.pos.set(pose.pos.x + Math.cos(a) * r, pose.pos.y + (pick === 1 ? 0.62 : 0.85), pose.pos.z - Math.sin(a) * r);
        this.aim.copy(pose.pos).setY(pose.pos.y + 0.5);
        this.fov = pick === 2 ? 38 : 34;
        this.dof = 1;
        return;
      }
      case "orbit": {
        const o = this.orbit, a = heading(0.35) + o.yaw;
        const h = Math.sin(o.pitch) * o.dist, r = Math.cos(o.pitch) * o.dist;
        this.pos.set(pose.pos.x + Math.cos(a) * r, pose.pos.y + 0.6 + h, pose.pos.z - Math.sin(a) * r);
        this.aim.copy(pose.pos).setY(pose.pos.y + 0.55);
        this.fov = 42;
        return;
      }
      case "tcam":
      case "rear":
      case "cockpit": {
        const back = shot.kind === "rear";
        const buzz = fast * (0.0016 + 0.0012 * smoothstep(9000, 12000, car.rpm));
        const off = shot.kind === "cockpit" ? [0.03, 0.735, 0] : back ? [-0.62, 1.13, 0] : [-0.42, 1.1, 0.0];
        this.pos.set(off[0], off[1] + wob(t * 23, 6) * buzz, off[2] + wob(t * 19, 7) * buzz).applyMatrix4(pose.m);
        const look = back ? [-12, -0.2, 0] : [16, shot.kind === "cockpit" ? -1.9 : -0.55, 0];
        // the driver's eyes lead into the corner
        const yaw = shot.kind === "cockpit" ? clamp(car.steer * 1.4, -0.35, 0.35) : 0;
        const dir = new THREE.Vector3(look[0] * Math.cos(yaw), look[1] - off[1] + 0.4, -Math.sin(yaw) * Math.abs(look[0]));
        this.aim.copy(this.pos).add(dir.applyQuaternion(pose.q));
        this.up.copy(pose.up).lerp(new THREE.Vector3(0, 1, 0), 0.4).normalize();
        this.fov = (shot.kind === "cockpit" ? 61 + 9 * fast : 55 + 11 * fast) + clamp(car.accel, -50, 14) * 0.035;
        this.onboard = this.motion.cars.indexOf(car);
        return;
      }
      default: {
        // chase: closes up under braking, drops back under power, swings wide and leans into corners
        const a = heading(0.24) + Math.PI, u = cut ? 1 : 1 - Math.exp(-dtReal * 3.2);
        this.arm += (6.2 + 1.3 * fast + clamp(car.accel, -45, 12) * 0.024 - this.arm) * u;
        this.lean += (clamp(car.latAccel, -45, 45) * 0.0011 - this.lean) * u;
        this.pos.set(pose.pos.x + Math.cos(a) * this.arm, pose.pos.y + 1.55 + 0.25 * fast + wob(t * 8, 11) * 0.016 * fast, pose.pos.z - Math.sin(a) * this.arm);
        this.aim.copy(pose.pos).addScaledVector(flat, 5).setY(pose.pos.y + 0.72 + Math.tan(car.grade) * 5);
        this.aim.y += wob(t * 7, 8) * 0.014 * fast;
        this.up.addScaledVector(side, -this.lean);
        // the lens opens up with speed and closes in under braking
        this.fov = 44 + 17 * fast + clamp(car.accel, -50, 14) * 0.06;
      }
    }
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const fract = (v: number) => v - Math.floor(v);
const V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3(), V4 = new THREE.Vector3();
const TURN = new THREE.Euler(), SHAKE = new THREE.Quaternion();
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
