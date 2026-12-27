/** Turns the director's shot into a camera: position, aim, lens, focus and shake. */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import { smoothstep } from "@/lib/replay/circuit";
import type { Director, Shot } from "@/lib/replay/director";
import type { CarState, Motion } from "@/lib/replay/motion";
import type { CarPose, Field } from "./field";

/** Smooth pseudo-random wobble in -1..1, a pure function of time. */
const wob = (t: number, k: number) => (Math.sin(t * 1.31 + k * 7.1) + Math.sin(t * 2.17 + k * 3.3) * 0.6 + Math.sin(t * 3.73 + k * 5.7) * 0.35) / 1.95;

export class Cameras {
  readonly camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 14000);
  /** what the shot is about, for focus and the sharp shadow map */
  readonly focus = new THREE.Vector3();
  focusRadius = 40;
  dof = 0;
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
  private lagHeading = 0;
  private blend = 0;
  private from = { pos: new THREE.Vector3(), q: new THREE.Quaternion(), fov: 40 };

  constructor(private c: CircuitModel, private motion: Motion, private field: Field, private director: Director) {}

  update(t: number, dtReal: number, dtRace: number, rate: number) {
    const prev = this.shot;
    const { shot, cut } = this.director.update(t, rate);
    this.shot = shot;
    const i = this.motion.cars.findIndex((c) => c.number === shot.car);
    const car = this.motion.cars[i], pose = this.field.poses[i];
    if (!car?.shown) { this.wide(); return; }
    if (cut) {
      this.cutCount++;
      const near = this.camera.position.distanceTo(pose.pos) < 45;
      const same = prev && prev.car === shot.car && this.director.mode !== "auto" && near && prev.tower < 0 && shot.tower < 0;
      this.blend = same ? 1 : 0;
      if (same) { this.from.pos.copy(this.camera.position).sub(pose.pos); this.from.q.copy(this.camera.quaternion); this.from.fov = this.camera.fov; }
      this.lagHeading = car.heading;
    }
    this.onboard = -1;
    this.dof = 0;
    this.up.set(0, 1, 0);
    this.frame(shot, car, pose, t, dtRace, cut);

    // Smoothing works in the car's frame for moving cameras, so speed never makes it lag behind.
    const fixed = shot.tower >= 0 || shot.kind === "grid";
    const k = cut || this.onboard >= 0 ? 1 : 1 - Math.exp(-dtReal * (fixed ? 9 : 7));
    if (fixed || this.onboard >= 0) {
      this.sPos.copy(this.pos);
      this.sAim.copy(this.aim);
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
    this.sFov = cut ? this.fov : this.sFov + (this.fov - this.sFov) * k;
    this.sUp.copy(this.up);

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
    const near = this.onboard >= 0 ? 0.12 : shot.kind === "heli" ? 3 : shot.tower >= 0 ? 0.6 : 0.35;
    cam.near = near;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.focus.copy(pose.pos);
    const d = cam.position.distanceTo(pose.pos);
    const seen = d * Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, cam.aspect);
    this.focusRadius = this.onboard >= 0 ? 34 : Math.min(150, Math.max(14, seen * 1.6 + 8));
    if (this.onboard >= 0) this.focus.addScaledVector(pose.fwd, 24);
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

  private relPos = new THREE.Vector3();
  private relAim = new THREE.Vector3();

  private wide() {
    const c = this.c.centre;
    this.camera.position.set(c.x[0] + 60, c.z[0] + 70, -c.y[0] + 60);
    this.camera.lookAt(c.x[0], c.z[0], -c.y[0]);
    this.focus.set(c.x[0], c.z[0], -c.y[0]);
    this.camera.updateMatrixWorld();
  }

  private frame(shot: Shot, car: CarState, pose: CarPose, t: number, dtRace: number, cut: boolean) {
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
      const both = other && gap < 45 ? gap : 0;
      const lead = Math.min(4, v * 0.045);
      this.aim.copy(pose.pos).addScaledVector(flat, lead + (both ? 0 : 0));
      if (both) this.aim.lerp(other!.pos, 0.5);
      this.aim.y += 0.55;
      const d = this.pos.distanceTo(this.aim);
      // framing: tight on one car, wide enough for two; operators never go fully telephoto
      const tall = shot.kind === "trackside" ? 5.2 : 6.2;
      const h = Math.max(tall, (both + 9) * 0.52);
      this.fov = clamp(deg(2 * Math.atan(h / 2 / d)), 2.6, shot.kind === "trackside" ? 62 : 48);
      const err = this.fov * 0.011;
      this.aim.x += wob(t, 1) * d * Math.tan(rad(err));
      this.aim.y += wob(t, 2) * d * Math.tan(rad(err)) * 0.6;
      if (d < 25 && v > 30) this.aim.y += wob(t * 9, 4) * 0.05 * smoothstep(25, 6, d);
      this.dof = shot.kind === "trackside" ? 0.6 : 0;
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
        const opening = shot.t0 < 9;
        const h = opening ? 30 : 34, back = opening ? 46 : car.inPit ? 16 : 38; // steeper in the pits, to see past the garages
        const a = heading(3.2) + Math.PI + Math.sin(turn) * 0.75;
        this.pos.set(pose.pos.x + Math.cos(a) * back, pose.pos.y + h, pose.pos.z - Math.sin(a) * back);
        this.aim.copy(pose.pos).addScaledVector(flat, opening ? 8 : 5);
        if (other && gap < 60) this.aim.lerp(other.pos, 0.45);
        this.aim.x += wob(t, 5) * 0.5;
        this.fov = opening ? 44 : clamp(24 + (other ? gap * 0.3 : 0), 24, 40);
        return;
      }
      case "battle": {
        // behind and beside the chasing car, with the car ahead in the same frame
        const sgn = shot.t0 % 2 < 1 ? 1 : -1, u = (t - shot.t0) / 8, near = Math.min(60, other ? gap : 0);
        const r = 7.2 + near * 0.07;
        const a = heading(0.8) + Math.PI + sgn * (0.62 - u * 0.4) * smoothstep(60, 12, near);
        this.pos.set(pose.pos.x + Math.cos(a) * r, pose.pos.y + 2.1 + near * 0.045, pose.pos.z - Math.sin(a) * r);
        this.aim.copy(pose.pos);
        if (other) this.aim.lerp(other.pos, Math.min(0.6, 7 / Math.max(7, near) + 0.12));
        this.aim.y += 0.6;
        this.fov = 38 + 8 * fast;
        return;
      }
      case "cinematic": {
        const u = (t - shot.t0) / 7, sgn = shot.t0 % 2 < 1 ? 1 : -1;
        const pick = Math.floor(shot.t0 / 7) % 3;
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
        this.fov = shot.kind === "cockpit" ? 62 + 6 * fast : 56 + 7 * fast;
        this.onboard = this.motion.cars.indexOf(car);
        return;
      }
      default: {
        // chase: sits low behind, swings a touch wide in corners, opens up with speed
        const a = heading(0.22) + Math.PI;
        const dist = 6.6 + 1.5 * fast;
        this.pos.set(pose.pos.x + Math.cos(a) * dist, pose.pos.y + 1.75 + 0.3 * fast, pose.pos.z - Math.sin(a) * dist);
        this.aim.copy(pose.pos).addScaledVector(flat, 5).setY(pose.pos.y + 0.75 + Math.tan(car.grade) * 5);
        this.aim.y += wob(t * 7, 8) * 0.012 * fast;
        this.fov = 44 + 11 * fast;
      }
    }
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
