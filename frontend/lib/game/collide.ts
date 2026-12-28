/** Contact: cars against walls, cars against each other, and cars against what lies on the road. */
import { CG, H, ORIGIN, TICK, type Car } from "./car";
import { crush, holds, jolt, outline, WHEEL, Zone, type Corner } from "./damage";
import type { Rigid } from "./rigid";
import type { Track } from "./track";

const IYAW = 1050, BOUNCE = 0.14, RUB = 0.32;
/** share of a push that lifts, once a turning wheel climbs up what it has hit */
const CLIMB = 0.42;

/** Push one car off something immovable at one of its corners, during one step. Returns how fast it went in, m/s. */
function strike(a: Car, k: Corner, px: number, py: number, nx: number, ny: number) {
  const m = a.mass, rx = px - a.x, ry = py - a.y, vx = a.vx - a.yr * ry, vy = a.vy + a.yr * rx, vn = vx * nx + vy * ny;
  if (vn >= 0) return 0;
  const rn = rx * ny - ry * nx, soft = 1 / (1 / m + (rn * rn) / IYAW), most = holds(a, k.zone) * H, need = -(1 + BOUNCE) * vn * soft, j = Math.min(need, most);
  const tx = -ny, ty = nx, vt = vx * tx + vy * ty, rt = rx * ty - ry * tx, f = Math.max(-RUB * j, Math.min(RUB * j, -vt / (1 / m + (rt * rt) / IYAW)));
  // a front wheel that rolls into a wall climbs it
  const lift = isWheel(k.zone) && -vn > 5 && a.speed > 9 ? CLIMB * j * Math.min(1, (-vn - 5) / 8) : 0;
  a.push(px, py, k.up, nx * j + tx * f, ny * j + ty * f, lift);
  if (need > most) {
    const cs = Math.cos(a.yaw), sn = Math.sin(a.yaw), left = -vn - j / soft;
    crush(a, k.zone, left * H, -vn, k.x, nx * cs + ny * sn, -nx * sn + ny * cs);
  } else if (k.zone === Zone.Hard) jolt(a, -vn);
  return -vn;
}

/** Note how hard and where a car was hit, for what shakes, sounds and sparks. */
export function felt(a: Car, v: number, x: number, y: number) { if (v > a.hit) { a.hit = v; a.hitX = x; a.hitY = y; } }

/** what a stack of tyres or a block holds against each corner of a car that is pushed into it: at once, N; for every metre it has given way, N/m; and for being set in motion, kg/m */
const SOFT = 18e3, STIFF = 62e3, HEAVY = 78;
/** share of its depth that it can be pushed in, before the rail behind it takes over */
export const GIVES = 0.8;
/** The push of a soft wall at one place that moves at `v` m/s and is `deep` metres in. */
export const yields = (v: number, deep: number) => SOFT + STIFF * deep + HEAVY * v * v;

/** One step against tyre stacks and blocks. What has been pushed in stays that way, for whoever comes next as well. */
export function cushions(a: Car, track: Track) {
  const px = a.px, py = a.py, { dents } = a, near = dents && track.padsNear(px, py);
  if (!near) return;
  const cs = Math.cos(a.yaw), sn = Math.sin(a.yaw), { pads, cushion } = track, { deep } = cushion, rub = cushion.kind === "tyres" ? 0.55 : 0.35;
  for (const k of outline(a)) {
    const x = px + k.x * cs - k.y * sn, y = py + k.x * sn + k.y * cs;
    for (const i of near) {
      const p = pads[i], dx = x - p.x, dy = y - p.y, d = dx * p.nx + dy * p.ny;
      if (d >= deep || d < -0.6 || Math.abs(dy * p.nx - dx * p.ny) > p.w / 2) continue;
      const was = dents!.get(i) ?? 0, now = Math.min(deep * GIVES, deep - d);
      if (now <= was + 1e-4) break;
      const rx = x - a.x, ry = y - a.y, vx = a.vx - a.yr * ry, vy = a.vy + a.yr * rx, vn = -(vx * p.nx + vy * p.ny);
      if (vn <= 0) break;
      dents!.set(i, now);
      const rn = rx * p.ny - ry * p.nx, soft = 1 / (1 / a.mass + (rn * rn) / IYAW), want = yields(vn, now) * H, most = holds(a, k.zone) * H, j = Math.min(want, most, vn * soft);
      const tx = -p.ny, ty = p.nx, vt = vx * tx + vy * ty, rt = rx * ty - ry * tx, f = Math.max(-rub * j, Math.min(rub * j, -vt / (1 / a.mass + (rt * rt) / IYAW)));
      a.push(x, y, k.up, p.nx * j + tx * f, p.ny * j + ty * f, 0);
      if (want > most) crush(a, k.zone, vn * H * (1 - most / want), vn, k.x, p.nx * cs + p.ny * sn, -p.nx * sn + p.ny * cs);
      if (vn > 1) felt(a, vn * 0.6, k.x, k.y);
      break;
    }
  }
}

/** One step against the walls. */
export function walls(a: Car, track: Track) {
  const px = a.px, py = a.py, list = track.wallsNear(px, py);
  if (!list) return;
  const cs = Math.cos(a.yaw), sn = Math.sin(a.yaw), W = track.walls;
  for (const o of list) {
    const ax = W[o], ay = W[o + 1], bx = W[o + 2], by = W[o + 3], L = Math.hypot(bx - ax, by - ay), ex = (bx - ax) / L, ey = (by - ay) / L;
    let nx = -ey, ny = ex, c = (px - ax) * nx + (py - ay) * ny;
    if (c < 0) { nx = -nx; ny = -ny; c = -c; }
    if (c > 3.2) continue;
    let deep = 0, dx = 0, dy = 0;
    const hull = outline(a);
    for (const k of hull) {
      const x = px + k.x * cs - k.y * sn, y = py + k.x * sn + k.y * cs, d = (x - ax) * nx + (y - ay) * ny, t = (x - ax) * ex + (y - ay) * ey;
      if (d >= 0 || t < -0.05 || t > L + 0.05) continue;
      const was = a.shape_, v = strike(a, k, x, y, nx, ny);
      if (v > 0.4) felt(a, v, k.x, k.y);
      // what has been crushed is no longer in the wall
      const give = a.shape_ !== was ? 0.02 : 0;
      if (-d - give > deep) { deep = -d - give; dx = nx; dy = ny; }
    }
    if (deep) { a.x += dx * Math.min(deep, 0.6); a.y += dy * Math.min(deep, 0.6); }
    // the end of a wall can also stick into the car
    for (let k = 0; k < 2; k++) {
      const qx = (k ? bx : ax) - px, qy = (k ? by : ay) - py, x = qx * cs + qy * sn, y = -qx * sn + qy * cs;
      let front = -9, back = 9, wide = 0;
      for (const p of outline(a)) { front = Math.max(front, p.x); back = Math.min(back, p.x); if (p.y * y > 0) wide = Math.max(wide, Math.abs(p.y)); }
      if (x > front || x < back || Math.abs(y) > wide) continue;
      const lx = x > 0 ? front - x : back - x, ly = Math.sign(y || 1) * wide - y, along = Math.abs(lx) < Math.abs(ly);
      const mx = along ? -Math.sign(lx) * cs : Math.sign(ly) * sn, my = along ? -Math.sign(lx) * sn : -Math.sign(ly) * cs;
      const v = strike(a, { x, y, up: 0.35, zone: zoneAt(a, x, y) }, px + qx, py + qy, mx, my), p = Math.min(0.5, along ? Math.abs(lx) : Math.abs(ly));
      if (v > 0.4) felt(a, v, x, y);
      a.x += mx * p;
      a.y += my * p;
    }
  }
}

/** What is hit at a place on the outline. */
export function zoneAt(a: Car, x: number, y: number): Zone {
  const wheel = (i: number) => (a.lost & (WHEEL << i) ? Zone.Side : ((Zone.Wheel0 + i) as Zone)), r = y > 0 ? 0 : 1, w = Math.abs(y);
  if (x > 2.2) return w < 0.2 ? (a.lost & 4 ? Zone.Hard : Zone.Nose) : a.lost & (1 << r) ? (x > 2.3 ? Zone.Nose : wheel(r)) : ((r as unknown) as Zone);
  if (x > 1.35) return w > 0.45 ? wheel(r) : Zone.Side;
  if (x > -1.35) return Zone.Side;
  if (x > -2.25 && w > 0.45) return wheel(2 + r);
  return a.lost & 8 ? Zone.Hard : Zone.Tail;
}

/** what the last two cars that touched did so with */
export const touched = { a: Zone.Side, b: Zone.Side };

/** a piece of a car seen from above: middle and half size in the car's frame */
interface Block { x: number; y: number; l: number; w: number; zone: Zone; up: number }
const blocks = new WeakMap<Car, { of: Corner[]; list: Block[] }>();
/** Body, wheels and wing one by one, so that a wheel can get between two others. */
function pieces(c: Car): Block[] {
  const of = outline(c), was = blocks.get(c);
  if (was?.of === of) return was.list;
  const l = c.lost, nose = Math.max(...of.map((k) => k.x > 2 && Math.abs(k.y) < 0.2 ? k.x : 0)), tail = -Math.min(...of.map((k) => k.x)), list: Block[] = [];
  const add = (x0: number, x1: number, y: number, w: number, zone: Zone, up: number) => list.push({ x: (x0 + x1) / 2, y, l: (x1 - x0) / 2, w, zone, up });
  add(1.2, nose, 0, 0.2, l & 4 ? Zone.Hard : Zone.Nose, 0.25);
  add(-1.35, 1.1, 0, 0.8, Zone.Side, 0.35);
  add(-tail, -1.2, 0, 0.48, l & 8 ? Zone.Hard : Zone.Tail, 0.42);
  for (let i = 0; i < 4; i++) if (!(l & (WHEEL << i))) { const x = i < 2 ? 1.8 : -1.8, s = i % 2 ? -1 : 1, w = i < 2 ? 0.165 : 0.2; add(x - 0.36, x + 0.36, s * (i < 2 ? 0.835 : 0.79), w, (Zone.Wheel0 + i) as Zone, 0.36); }
  for (const s of [1, -1]) { const k = of.find((q) => q.zone === (s > 0 ? Zone.WingL : Zone.WingR)); if (k) add(2.3, Math.max(2.4, k.x), s * 0.57, 0.385, k.zone, 0.15); }
  blocks.set(c, { of, list });
  return list;
}
const isWheel = (z: Zone) => z >= Zone.Wheel0 && z <= Zone.Wheel3;

/** Two cars, one tick. Returns how hard they touched, m/s, or 0. */
export function pair(a: Car, b: Car) {
  const dx = b.px - a.px, dy = b.py - a.py;
  if (!(dx * dx + dy * dy < 6.4 * 6.4) || Math.abs(a.z - b.z) > (a.thrown || b.thrown ? 0.85 : 2.5)) return 0;
  let hard = 0, away = 0, ox = 0, oy = 0;
  const P = pieces(a), R = pieces(b);
  for (const p of P) for (const q of R) {
    // the parts of one may have broken in the meantime
    const v = meet(a, p, b, q);
    if (!v) continue;
    if (v > hard) { hard = v; touched.a = p.zone; touched.b = q.zone; }
    if (OUT[2] > away) { away = OUT[2]; ox = OUT[0]; oy = OUT[1]; }
  }
  if (away > 0) { a.shove(-ox * away * 0.5, -oy * away * 0.5); b.shove(ox * away * 0.5, oy * away * 0.5); }
  return hard > 1e-3 ? hard : 0;
}
/** which way and how far the last two pieces have to be moved apart */
const OUT = [0, 0, 0];
const COS = [0, 0, 0, 0], SIN = [0, 0, 0, 0];
function meet(a: Car, p: Block, b: Car, q: Block) {
  const ac = Math.cos(a.yaw), as = Math.sin(a.yaw), bc = Math.cos(b.yaw), bs = Math.sin(b.yaw);
  const ax = a.px + p.x * ac - p.y * as, ay = a.py + p.x * as + p.y * ac, bx = b.px + q.x * bc - q.y * bs, by = b.py + q.x * bs + q.y * bc, dx = bx - ax, dy = by - ay, r = p.l + p.w + q.l + q.w;
  if (dx * dx + dy * dy > r * r) return 0;
  const wx = b.vx - b.yr * (by - b.y) - a.vx + a.yr * (ay - a.y), wy = b.vy + b.yr * (bx - b.x) - a.vy - a.yr * (ax - a.x);
  COS[0] = ac; SIN[0] = as; COS[1] = -as; SIN[1] = ac; COS[2] = bc; SIN[2] = bs; COS[3] = -bs; SIN[3] = bc;
  // of the four sides, the one they have passed through last is the one they met at
  let nx = 0, ny = 0, deep = 0, least = Infinity;
  for (let k = 0; k < 4; k++) {
    const x = COS[k], y = SIN[k], d = dx * x + dy * y;
    const over = p.l * Math.abs(ac * x + as * y) + p.w * Math.abs(-as * x + ac * y) + q.l * Math.abs(bc * x + bs * y) + q.w * Math.abs(-bs * x + bc * y) - Math.abs(d);
    if (over <= 0) return 0;
    const s = d < 0 ? -1 : 1, shut = -(wx * x + wy * y) * s, when = over / Math.max(0.25, shut);
    if (when < least) { least = when; deep = over; nx = x * s; ny = y * s; }
  }
  OUT[0] = nx; OUT[1] = ny; OUT[2] = deep;
  // the middle of what overlaps, roughly: between the two faces
  const ra = p.l * Math.abs(ac * nx + as * ny) + p.w * Math.abs(-as * nx + ac * ny), tx = -ny, ty = nx;
  const ta = p.l * Math.abs(ac * tx + as * ty) + p.w * Math.abs(-as * tx + ac * ty), tb = q.l * Math.abs(bc * tx + bs * ty) + q.w * Math.abs(-bs * tx + bc * ty), off = dx * tx + dy * ty, t = (Math.max(-ta, off - tb) + Math.min(ta, off + tb)) / 2, along = ra - deep / 2;
  const qx = ax + nx * along + tx * t, qy = ay + ny * along + ty * t;

  const ma = a.mass, mb = b.mass, rx = qx - a.x, ry = qy - a.y, sx = qx - b.x, sy = qy - b.y, vx = b.vx - b.yr * sy - a.vx + a.yr * ry, vy = b.vy + b.yr * sx - a.vy - a.yr * rx, vn = vx * nx + vy * ny;
  if (vn >= 0) return 1e-6;
  const za = p.zone, zb = q.zone, an = rx * ny - ry * nx, bn = sx * ny - sy * nx, soft = 1 / (1 / ma + 1 / mb + (an * an + bn * bn) / IYAW), need = -1.08 * vn * soft;
  const ha = holds(a, za) * TICK, hb = holds(b, zb) * TICK, j = Math.min(need, ha, hb), vt = vx * tx + vy * ty, rub = isWheel(za) && isWheel(zb) ? 0.45 : 0.2, f = Math.max(-rub * j, Math.min(rub * j, -vt * soft));
  const jx = nx * j + tx * f, jy = ny * j + ty * f, face = nx * ac + ny * as;
  // a front wheel that runs into the back of somebody's rear wheel is thrown up by it, and the other pressed down
  const up = isWheel(za) && isWheel(zb) && -vn > 2.5 && Math.abs(face) > 0.6 ? Math.sign(face) * 0.8 * j * Math.min(1, (-vn - 2.5) / 5) : 0;
  a.push(qx, qy, p.up, -jx, -jy, up > 0 ? up : up * 0.2);
  b.push(qx, qy, q.up, jx, jy, up < 0 ? -up : -up * 0.2);
  // the weaker of the two gives way
  const left = ((need - j) / soft / 1.08) * TICK;
  if (left > 0) {
    const sa = ha <= hb * 1.3, sb = hb <= ha * 1.3, both = sa && sb ? 0.5 : 1;
    if (sa) crush(a, za, left * both, -vn, p.x + (za >= Zone.Wheel0 ? Math.sign(face) * 0.3 : 0), -(nx * ac + ny * as), -(-nx * as + ny * ac));
    if (sb) crush(b, zb, left * both, -vn, q.x - Math.sign(nx * bc + ny * bs) * 0.3, nx * bc + ny * bs, -nx * bs + ny * bc);
    OUT[2] = Math.max(0, deep - left);
  }
  if (-vn > 0.3) { felt(a, -vn * 0.7, p.x, p.y); felt(b, -vn * 0.7, q.x, q.y); }
  if (za === Zone.Hard) jolt(a, -vn * 0.6);
  if (zb === Zone.Hard) jolt(b, -vn * 0.6);
  return -vn;
}

/** A car and something lying or flying about. Returns the speed at which they met, or 0. */
export function sweep(c: Car, p: Rigid, reach: number) {
  const dx = p.x - c.px, dy = p.y - c.py;
  if (dx * dx + dy * dy > 11 || p.z - c.z > 1.15) return 0;
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw), x = dx * cs + dy * sn, y = -dx * sn + dy * cs;
  if (x > 2.8 + reach || x < -2.6 - reach || Math.abs(y) > 0.95 + reach) return 0;
  // straight up over the car, or away from the side it came in by
  const front = 2.8 + reach - x, back = x + 2.6 + reach, side = 0.95 + reach - Math.abs(y), least = Math.min(front, back, side);
  const lx = least === front ? 1 : least === back ? -1 : 0, ly = lx ? 0 : Math.sign(y || 1), nx = lx * cs - ly * sn, ny = lx * sn + ly * cs;
  const vn = (p.vx - c.vx) * nx + (p.vy - c.vy) * ny;
  if (vn > -0.5) { if (p.rest && c.speed < 2) return 0; p.x += nx * Math.min(least, 0.2); p.y += ny * Math.min(least, 0.2); return 0; }
  const m = p.shape.m, j = (-1.35 * vn) / (1 / m + 1 / c.mass);
  p.push(0, 0, -0.08, nx * j, ny * j, Math.min(6, -vn * 0.22) * m);
  p.o[0] += ny * vn * 0.35; p.o[1] -= nx * vn * 0.35; p.o[2] += (y * 0.5 + 0.2) * vn * 0.12;
  c.push(c.px + (x * cs - y * sn), c.py + (x * sn + y * cs), 0.3, -nx * j, -ny * j, 0);
  felt(c, Math.min(9, (-vn * m) / 90), x, y);
  return -vn;
}
export { CG, ORIGIN };
