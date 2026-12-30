/** The driver's cameras: behind the car, on it, in it, and the television cameras round the lap. */
import * as THREE from "three";
import { smoothstep, type CircuitModel } from "@/lib/replay/circuit";
import type { Tower } from "@/lib/replay/director";
import type { CarState } from "@/lib/replay/motion";
import type { Track } from "@/lib/game/track";
import type { CarPose } from "@/components/replay/engine/field";

export const VIEWS = [["chase", "Chase"], ["far", "Chase, further back"], ["tcam", "T-cam"], ["cockpit", "Cockpit"], ["nose", "Nose"], ["tv", "Television"]] as const;
export type View = (typeof VIEWS)[number][0];

const VIS = 10; // metres between the visibility samples of a tower
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const deg = (r: number) => (r * 180) / Math.PI;
const turn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const wob = (t: number, k: number) => (Math.sin(t * 1.31 + k * 7.1) + Math.sin(t * 2.17 + k * 3.3) * 0.6 + Math.sin(t * 3.73 + k * 5.7) * 0.35) / 1.95;

/** Where no tower sees the road, beside the pits most of all: more cameras, on the wall, each looking back at the cars that come. */
export function onTheWall(track: Track, towers: Tower[]): Tower[] {
  const { c } = track, p = c.centre, n = Math.ceil(p.length / VIS), out: Tower[] = [], dark = (k: number) => ![...towers, ...out].some((w) => w.seen[k % n]);
  for (let k = 0; k < n; k++) {
    if (!dark(k)) continue;
    let best: Tower | null = null, most = 0;
    for (const ahead of [95, 60, 130, 30]) for (const side of [1, -1]) {
      const i = p.index(Math.round((k * VIS + ahead) / p.step)), room = side > 0 ? c.roomL[i] : c.roomR[i], lat = side * ((side > 0 ? c.left[i] : c.right[i]) + Math.max(0.4, Math.min(9, room - 0.7)));
      const x = p.x[i] - p.ty[i] * lat, y = p.y[i] + p.tx[i] * lat, seen = new Uint8Array(n);
      let all = 0;
      for (let q = -15; q <= 15; q++) {
        const m = (((k + Math.round(ahead / VIS) + q) % n) + n) % n, j = p.index(Math.round((m * VIS) / p.step));
        if (Math.hypot(p.x[j] - x, p.y[j] - y) < 150 && track.sight(x, y, p.x[j], p.y[j]) > 0.98) { seen[m] = 1; all += dark(m) ? 1 : 0.2; }
      }
      if (seen[k] && all > most) { most = all; best = { x, y, z: c.ground(x, y) + 2.5, s: i * p.step, kind: "low", seen }; }
    }
    if (best) out.push(best);
  }
  return out;
}

export class Eye {
  readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.3, 14000);
  /** what is looked at, for the sharp shadow map and the lens */
  readonly focus = new THREE.Vector3();
  focusRadius = 34;
  focusAt = 10;
  dof = 0;
  view: View = "chase";
  /** look over the shoulder */
  back = false;
  /** the car the camera sits on, or -1 */
  onboard = -1;
  cut = true;
  /** for a car from a file: how far its seat is from the usual one, and where its cameras stand */
  fit: { seat: THREE.Vector3; cams: { tcam: [number, number]; rear: [number, number]; nose: [number, number] } } | null = null;
  /** a slow crane along the grid before the start, 0 .. 1; negative: off */
  crane = -1;
  private shown = "";
  private at = new THREE.Vector3(1e9, 0, 0);
  private yaw = 0;
  private arm = 7;
  private lean = 0;
  private lift = 0;
  private rough = 0;
  /** the push along the car without the gaps of gear changes, m/s2 */
  private surge = 0;
  /** how the head of a driver lies: it follows the road, not every bump the springs swallow */
  private head = new THREE.Quaternion();
  /** what the chasing camera looks at, from the car, eased while a crash changes it */
  private gaze = new THREE.Vector3();
  /** share of the way from the car to the chasing camera that no wall blocks, and who knows about walls */
  private room = 1;
  sight: ((ax: number, ay: number, bx: number, by: number) => number) | null = null;
  /** turned to the free side of a car that stands or lies beside a wall: now, wanted, and the way round a car that is out */
  private swing = 0;
  private swung = 0;
  private round = 1;
  private off = 0;
  /** to which side the chasing camera steps while the crew works on the car, +1 right, and how far it has got */
  lane = 0;
  private halt = 0;
  private tower = -1;
  private pan = 0;
  private tilt = 0;
  private lens = 40;
  /** puts the television camera on the pit wall while the car is in the lane; false when it is not */
  booth: ((at: THREE.Vector3) => boolean) | null = null;
  private stood = new THREE.Vector3();
  /** a camera that stands right here, for looking at something again */
  spot: THREE.Vector3 | null = null;
  /** how much of the scene it takes in: 1 the car, more: its surroundings too */
  wide = 1;

  constructor(private c: CircuitModel, private towers: Tower[]) {}
  /** The next picture has nothing to do with the last one. */
  snap() { this.shown = ""; this.tower = -1; }

  update(t: number, dt: number, car: CarState, pose: CarPose, index: number) {
    // about the middle of the car, so that it does not swing round one that rolls over
    MID.copy(pose.pos).addScaledVector(pose.up, 0.35).y -= 0.35;
    const cam = this.camera, v = Math.hypot(car.vx, car.vy), fast = smoothstep(15, 85, v);
    const far = this.at.distanceToSquared(pose.pos) > 45 * 45;
    let kind: View | "crane" | "rear" = this.crane >= 0 ? "crane" : this.back && this.view !== "tv" ? "rear" : this.view, pits = false, other = false;
    if (kind === "tv") {
      pits = !!this.spot || !!this.booth?.(B);
      if (this.spot) B.copy(this.spot); else if (!pits) { other = this.watch(car, v, far || this.shown !== `tv${index}`); if (this.tower < 0) kind = "far"; }
    }
    const stamp = `${kind}${index}`;
    this.cut = far || other || stamp !== this.shown;
    this.shown = stamp;
    this.at.copy(pose.pos);
    const cut = this.cut, soft = (tau: number) => (cut ? 1 : 1 - Math.exp(-dt / tau));
    const flat = F.set(Math.cos(car.heading), 0, -Math.sin(car.heading)), up = U.set(0, 1, 0);
    this.onboard = -1;
    this.dof = 0;
    this.surge += (clamp(car.accel, -50, 14) - this.surge) * soft(0.28);
    let fov = 50, near = 0.3;

    if (kind === "chase" || kind === "far") {
      // looks a little towards where the car is going, so a slide is seen from outside of it
      const slip = v > 8 ? turn(Math.atan2(car.vy, car.vx) - car.heading) : 0, over = !!car.quat, done = !!car.harm?.dead && v < 4;
      // a car that has been thrown is followed the way it flies; one that has stopped for good is walked round
      const want = done ? this.yaw : over ? (v > 4 ? Math.atan2(car.vy, car.vx) : this.yaw) : car.heading + clamp(slip, -0.6, 0.6) * 0.45;
      this.yaw = cut ? (done ? car.heading : want) : this.yaw + turn(want - this.yaw) * soft(over || done ? 0.6 : 0.15);
      const further = kind === "far" ? 2.6 : 0, halt = (this.halt = cut ? (car.served ? 1 : 0) : this.halt + ((car.served ? 1 : 0) - this.halt) * soft(0.4));
      this.aside(done, over || done || v < 9, dt, cut);
      const a = this.yaw + Math.PI + this.swing + this.lane * halt * 0.85;
      this.arm += (6.1 + 0.7 * halt + (over ? 2.6 : done ? 1.2 : 0) + further + 1.1 * fast + clamp(this.surge, -45, 12) * 0.02 - this.arm) * soft(0.3);
      this.lean += (clamp(car.latAccel, -45, 45) * 0.0009 - this.lean) * soft(0.25);
      // the road's own bumps stay out of the picture; its hills do not
      // from below, a car that flies is seen to fly
      const high = over ? Math.min(MID.y, this.c.ground(MID.x, -MID.z) + 1.1) : MID.y;
      this.lift = cut || Math.abs(this.lift - high) > 6 ? high : this.lift + (high - this.lift) * soft(over || this.off > 0 ? 0.2 : 0.07);
      // never through a wall into a grandstand
      const open = this.open(a), clear = open < 1 ? Math.max(0.2, open * (1 + 0.5 / this.arm) - 0.5 / this.arm) : 1;
      this.room = cut || clear < this.room ? clear : this.room + (clear - this.room) * soft(0.45);
      const arm = this.arm * this.room;
      cam.position.set(MID.x + Math.cos(a) * arm, this.lift + 1.62 + (over ? 0.5 : 0) + 1.25 * halt + further * 0.24 + 0.2 * fast + (1 - this.room) * 1.8 - Math.tan(car.grade) * arm * 0.75, MID.z - Math.sin(a) * arm);
      const g = this.c.ground(cam.position.x, -cam.position.z) + 0.5;
      if (cam.position.y < g) cam.position.y = g;
      if (over || done) A.set(0, 0.45, 0); else A.copy(pose.pos).addScaledVector(flat, 6).setY(this.lift + 0.78 + Math.tan(car.grade) * 6).sub(MID);
      this.gaze.lerp(A, cut ? 1 : soft(over || done || this.off > 0 ? 0.16 : 1e-3));
      this.off = over || done ? 0.6 : Math.max(0, this.off - dt);
      A.copy(this.gaze).multiplyScalar(1 - 0.9 * halt).add(MID);
      up.addScaledVector(S.set(-flat.z, 0, flat.x), -this.lean);
      fov = 47 + 15 * fast + this.surge * 0.03;
    } else if (kind === "tv") {
      const w = pits ? BOOTH : this.towers[this.tower];
      if (w) {
        if (pits) cam.position.copy(B); else cam.position.set(w.x, w.z, -w.y);
        if (cam.position.distanceToSquared(this.stood) > 1) this.cut = true;
        this.stood.copy(cam.position);
        const to = A.copy(pose.pos).addScaledVector(flat, Math.min(1, v / 35) * 1.6);
        to.y += 0.6;
        const d = V.copy(to).sub(cam.position), len = d.length(), yaw = Math.atan2(d.z, d.x), pitch = Math.asin(clamp(d.y / len, -1, 1)), size = (pits ? 5.4 : w.kind === "low" ? 6 : 8.5) * (this.spot ? this.wide : 1);
        const hold = this.cut ? 1 : 1 - Math.exp(-dt / 0.05);
        this.pan += turn(yaw - this.pan) * hold;
        this.tilt += (pitch - this.tilt) * hold;
        this.lens += (clamp(deg(2 * Math.atan(size / 2 / len)), 3.2, pits ? 62 : 50) - this.lens) * (this.cut ? 1 : 1 - Math.exp(-dt / 0.25));
        if (pits) this.lens = Math.min(this.lens, 58);
        A.set(Math.cos(this.pan) * Math.cos(this.tilt), Math.sin(this.tilt), Math.sin(this.pan) * Math.cos(this.tilt)).multiplyScalar(len).add(cam.position);
        fov = this.lens;
        near = 1;
        this.dof = 0.4;
      }
    } else if (kind === "crane") {
      const u = smoothstep(0, 1, this.crane), side = S.set(-flat.z, 0, flat.x);
      cam.position.copy(pose.pos).addScaledVector(flat, 15 - 6 * u).addScaledVector(side, 6.5 - 5 * u).setY(pose.pos.y + 0.9 + 2.6 * u);
      A.copy(pose.pos).addScaledVector(flat, -6 - 6 * u).setY(pose.pos.y + 0.5);
      fov = 38;
      this.dof = 0.6;
    } else {
      const rear = kind === "rear", cockpit = kind === "cockpit", buzz = fast * 0.0006;
      const o = rear ? REAR : cockpit ? SEAT : kind === "nose" ? NOSE : TCAM;
      const own = this.fit, at = !own ? o : cockpit ? [o[0] + own.seat.x, o[1] + own.seat.y] : rear ? own.cams.rear : kind === "nose" ? own.cams.nose : [own.cams.tcam[0] - 0.06, own.cams.tcam[1] + 0.1];
      cam.position.set(at[0], at[1] + wob(t * 23, 6) * buzz, wob(t * 19, 7) * buzz).applyMatrix4(pose.m);
      // eyes lead into the corner
      const yaw = cockpit ? clamp(car.steer * 1.1, -0.3, 0.3) : 0;
      V.set((rear ? -12 : 16) * Math.cos(yaw), o[2], -Math.sin(yaw) * 16).applyQuaternion(this.steady(pose, car, cut, dt));
      A.copy(cam.position).add(V);
      up.copy(UP).applyQuaternion(this.head).lerp(UP, 0.45).normalize();
      fov = (cockpit ? 62 : 56) + 10 * fast + this.surge * 0.02;
      near = 0.12;
      this.onboard = index;
    }
    cam.up.copy(up);
    cam.lookAt(A);
    cam.fov = cam.aspect < 1.3 ? deg(2 * Math.atan(Math.tan((fov * Math.PI) / 360) * (1.3 / cam.aspect) ** 0.65)) : fov;
    cam.near = near;
    if (kind !== "tv" && kind !== "crane") this.shake(car, t, dt, v);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.focus.copy(pose.pos);
    const d = cam.position.distanceTo(pose.pos);
    this.focusAt = d;
    this.focusRadius = this.onboard >= 0 ? 34 : clamp(d * Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, cam.aspect) * 1.6 + 8, 18, 150);
    if (this.onboard >= 0) this.focus.addScaledVector(pose.fwd, kind === "rear" ? -24 : 24);
  }

  /** Direction as the car's at once, nose and roll with a little delay: the horizon stays calm over kerbs and bumps. */
  private steady(pose: CarPose, car: CarState, cut: boolean, dt: number) {
    if (cut || car.quat) return this.head.copy(pose.q);
    HEAD.setFromQuaternion(this.head, "YZX");
    LIES.setFromQuaternion(pose.q, "YZX");
    const f = 1 - Math.exp(-dt / 0.13);
    HEAD.set(HEAD.x + turn(LIES.x - HEAD.x) * f, LIES.y, HEAD.z + turn(LIES.z - HEAD.z) * f);
    return this.head.setFromEuler(HEAD);
  }

  /** Share of the way to a camera at this angle that no wall blocks. */
  private open(a: number) { return this.sight?.(MID.x, -MID.z, MID.x + Math.cos(a) * (this.arm + 0.5), -MID.z + Math.sin(a) * (this.arm + 0.5)) ?? 1; }

  /** Where there is a wall behind a slow car, look at it from the nearest side that is free; walk round one that is out. */
  private aside(done: boolean, slow: boolean, dt: number, cut: boolean) {
    const a = this.yaw + Math.PI;
    if (!slow || cut) this.swung = 0;
    else if (this.open(a + this.swung) < 0.85) {
      let most = this.open(a + this.swung) + 0.05, best = this.swung;
      for (let k = 1; k < 13 && most < 0.95; k++) for (const s of [1, -1]) { const q = this.open(a + this.swung + s * k * 0.25); if (q > most) { most = q; best = this.swung + s * k * 0.25; } }
      this.swung = best;
    } else if (done) {
      if (this.open(a + this.swung + this.round * 0.3) < 0.95) this.round = -this.round;
      this.swung += this.round * dt * 0.14;
    } else if (this.open(a) > 0.98) this.swung = 0;
    this.swing = cut ? this.swung : this.swing + (this.swung - this.swing) * (1 - Math.exp(-dt / 0.35));
  }

  /** A buzz that grows with speed, a rattle over kerbs and rough ground, a jolt when something is hit. */
  private shake(car: CarState, t: number, dt: number, v: number) {
    let want = 0;
    for (let i = 0; i < 4; i++) want += [0, 0.22, 0.05, 0.2, 0.3][car.under?.[i] ?? 0];
    want = (want + 0.75 * (car.thump ?? 0)) * smoothstep(6, 40, v);
    if (car.knock) this.rough = Math.min(2.5, this.rough + car.knock * 0.16);
    this.rough += (want - this.rough) * (1 - Math.exp(-dt * (want > this.rough ? 18 : 6)));
    const fast = smoothstep(25, 90, v), on = this.onboard >= 0, k = (on ? 0.0002 : 0.00025) * fast * fast + (on ? 0.0018 : 0.0022) * this.rough;
    if (k < 1e-5) return;
    TURN.set(wob(t * 21, 31) * k, wob(t * 17, 32) * k * 0.5, wob(t * 14, 33) * k * 0.8);
    this.camera.quaternion.multiply(SHAKE.setFromEuler(TURN));
    this.camera.position.y += wob(t * 19, 34) * (on ? 0.001 : 0.005) * this.rough;
  }

  /** Stay with a television camera while it sees the car, then cut to the one that will see it longest. True: it is another one now. */
  private watch(car: CarState, v: number, cut: boolean) {
    const L = this.c.centre.length, sees = (w: Tower, s: number) => w.seen[Math.min(w.seen.length - 1, Math.floor((((s % L) + L) % L) / VIS))] === 1;
    const now = this.towers[this.tower];
    if (now && !cut && sees(now, car.s) && Math.hypot(now.x - car.px, now.y - car.py) < 330) return false;
    let best = -1, top = -1e9;
    this.towers.forEach((w, i) => {
      if (!sees(w, car.s)) return;
      let stay = 0, close = 1e9;
      for (let k = 0; k <= 12; k++) { const s = car.s + (Math.max(15, v) * k) / 2; if (!sees(w, s)) break; stay = k / 2; const j = this.c.centre.index(Math.round(s / this.c.centre.step)); close = Math.min(close, Math.hypot(this.c.centre.x[j] - w.x, this.c.centre.y[j] - w.y)); }
      const far = Math.hypot(w.x - car.px, w.y - car.py), score = Math.min(5, stay) * 2 - Math.abs(close - 18) * 0.12 - Math.max(0, far - 200) * 0.04 - (i === this.tower ? 9 : 0);
      if (score > top) { top = score; best = i; }
    });
    const other = best !== this.tower;
    this.tower = best;
    return other;
  }
}
const MID = new THREE.Vector3();
const B = new THREE.Vector3(), BOOTH = { x: 0, y: 0, z: 0, kind: "low" } as Tower;
/** on the car: forward, up, and how far down it looks over 16 m */
const TCAM = [-0.36, 1.24, -3.3], SEAT = [0.03, 0.765, -2.6], NOSE = [2.02, 0.62, -1.7], REAR = [-0.62, 1.13, -0.95];
const F = new THREE.Vector3(), S = new THREE.Vector3(), A = new THREE.Vector3(), U = new THREE.Vector3(), V = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const TURN = new THREE.Euler(), SHAKE = new THREE.Quaternion(), HEAD = new THREE.Euler(0, 0, 0, "YZX"), LIES = new THREE.Euler(0, 0, 0, "YZX");
