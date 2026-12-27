/** Contact: cars against walls, and cars against each other. Seen from above; both are solved with impulses. */
import type { Car } from "./car";
import type { Track } from "./track";

/** outline of a car around its drawn origin, metres */
export const NOSE = 2.85, TAIL = 2.65, SIDE = 0.97;
const IYAW = 1050, BOUNCE = 0.14, RUB = 0.32;
const CX = [NOSE, NOSE, -TAIL, -TAIL], CY = [SIDE, -SIDE, SIDE, -SIDE];

/** Push one car off something immovable (or a much heavier other) at a point, and note how hard it was. */
function strike(a: Car, px: number, py: number, nx: number, ny: number, rub: number) {
  const m = a.mass, rx = px - a.x, ry = py - a.y;
  const vx = a.vx - a.yr * ry, vy = a.vy + a.yr * rx, vn = vx * nx + vy * ny;
  if (vn >= 0) return 0;
  const rn = rx * ny - ry * nx, j = (-(1 + BOUNCE) * vn) / (1 / m + (rn * rn) / IYAW);
  const tx = -ny, ty = nx, vt = vx * tx + vy * ty, rt = rx * ty - ry * tx, f = Math.max(-rub * j, Math.min(rub * j, -vt / (1 / m + (rt * rt) / IYAW)));
  a.vx += (nx * j + tx * f) / m;
  a.vy += (ny * j + ty * f) / m;
  a.yr += (rn * j + rt * f) / IYAW;
  a.yr = Math.max(-7, Math.min(7, a.yr));
  return -vn;
}

/** A knock at speed `v` metres a second, at (x, y) in the car's own frame. */
export function bruise(a: Car, v: number, x: number, y: number) {
  if (v > a.hit) { a.hit = v; a.hitX = x; a.hitY = y; }
  if (!a.damage) return;
  if (x > 1.2 && v > 3) a.wing = Math.max(0, a.wing - (v - 2.4) * 0.075 * a.damage);
  if (v > 7) a.body = Math.max(0, a.body - (v - 6) * 0.05 * a.damage);
}

export function walls(a: Car, track: Track) {
  const px = a.px, py = a.py, list = track.wallsNear(px, py);
  if (!list) return;
  const cs = Math.cos(a.yaw), sn = Math.sin(a.yaw), W = track.walls;
  for (const o of list) {
    const ax = W[o], ay = W[o + 1], bx = W[o + 2], by = W[o + 3], L = Math.hypot(bx - ax, by - ay), ex = (bx - ax) / L, ey = (by - ay) / L;
    let nx = -ey, ny = ex, c = (px - ax) * nx + (py - ay) * ny;
    if (c < 0) { nx = -nx; ny = -ny; c = -c; }
    if (c > 3.1) continue;
    let deep = 0, dx = 0, dy = 0;
    for (let k = 0; k < 4; k++) {
      const x = px + CX[k] * cs - CY[k] * sn, y = py + CX[k] * sn + CY[k] * cs, d = (x - ax) * nx + (y - ay) * ny, t = (x - ax) * ex + (y - ay) * ey;
      if (d >= 0 || t < -0.05 || t > L + 0.05) continue;
      const v = strike(a, x, y, nx, ny, RUB);
      if (v > 0.4) bruise(a, v, CX[k], CY[k]);
      if (-d > deep) { deep = -d; dx = nx; dy = ny; }
    }
    if (deep) { a.x += dx * Math.min(deep, 0.6); a.y += dy * Math.min(deep, 0.6); }
    // the end of a wall can also stick into the car
    for (let k = 0; k < 2; k++) {
      const qx = (k ? bx : ax) - px, qy = (k ? by : ay) - py, x = qx * cs + qy * sn, y = -qx * sn + qy * cs;
      if (x > NOSE || x < -TAIL || Math.abs(y) > SIDE) continue;
      const lx = x > 0 ? NOSE - x : -TAIL - x, ly = Math.sign(y || 1) * SIDE - y, along = Math.abs(lx) < Math.abs(ly);
      const mx = along ? -Math.sign(lx) * cs : Math.sign(ly) * sn, my = along ? -Math.sign(lx) * sn : -Math.sign(ly) * cs;
      const v = strike(a, px + qx, py + qy, mx, my, RUB), p = Math.min(0.5, along ? Math.abs(lx) : Math.abs(ly));
      if (v > 0.4) bruise(a, v, x, y);
      a.x += mx * p;
      a.y += my * p;
    }
  }
}

/** Two cars. Returns how hard they touched, m/s, or 0. */
export function pair(a: Car, b: Car) {
  const dx = b.px - a.px, dy = b.py - a.py;
  if (!(dx * dx + dy * dy < 6.2 * 6.2) || Math.abs(a.z - b.z) > 2.5) return 0;
  // smallest overlap over the four directions the two boxes face
  let deep = Infinity, nx = 0, ny = 0;
  const mid = (c: Car) => (NOSE - TAIL) / 2;
  const half = (NOSE + TAIL) / 2, acx = a.px + Math.cos(a.yaw) * mid(a), acy = a.py + Math.sin(a.yaw) * mid(a), bcx = b.px + Math.cos(b.yaw) * mid(b), bcy = b.py + Math.sin(b.yaw) * mid(b), rx = bcx - acx, ry = bcy - acy;
  for (const [yaw, w] of [[a.yaw, 0], [a.yaw, 1], [b.yaw, 0], [b.yaw, 1]]) {
    const x = w ? -Math.sin(yaw) : Math.cos(yaw), y = w ? Math.cos(yaw) : Math.sin(yaw);
    const reach = (c: Car) => half * Math.abs(Math.cos(c.yaw) * x + Math.sin(c.yaw) * y) + SIDE * Math.abs(-Math.sin(c.yaw) * x + Math.cos(c.yaw) * y);
    const d = rx * x + ry * y, over = reach(a) + reach(b) - Math.abs(d);
    if (over <= 0) return 0;
    if (over < deep) { deep = over; const s = d < 0 ? -1 : 1; nx = x * s; ny = y * s; }
  }
  // touching point: the corners of each that lie inside the other
  let qx = 0, qy = 0, n = 0;
  for (const [p, o] of [[a, b], [b, a]]) {
    const cs = Math.cos(p.yaw), sn = Math.sin(p.yaw), oc = Math.cos(o.yaw), os = Math.sin(o.yaw);
    for (let k = 0; k < 4; k++) {
      const x = p.px + CX[k] * cs - CY[k] * sn, y = p.py + CX[k] * sn + CY[k] * cs, lx = (x - o.px) * oc + (y - o.py) * os, ly = -(x - o.px) * os + (y - o.py) * oc;
      if (lx < NOSE + 0.1 && lx > -TAIL - 0.1 && Math.abs(ly) < SIDE + 0.1) { qx += x; qy += y; n++; }
    }
  }
  if (n) { qx /= n; qy /= n; } else { qx = (acx + bcx) / 2; qy = (acy + bcy) / 2; }
  const ma = a.mass, mb = b.mass, ax = qx - a.x, ay = qy - a.y, bx = qx - b.x, by = qy - b.y;
  const vx = b.vx - b.yr * by - a.vx + a.yr * ay, vy = b.vy + b.yr * bx - a.vy - a.yr * ax, vn = vx * nx + vy * ny;
  const push = deep * 0.5;
  a.x -= nx * push; a.y -= ny * push;
  b.x += nx * push; b.y += ny * push;
  if (vn >= 0) return 0;
  const an = ax * ny - ay * nx, bn = bx * ny - by * nx, j = (-1.05 * vn) / (1 / ma + 1 / mb + (an * an + bn * bn) / IYAW);
  const tx = -ny, ty = nx, vt = vx * tx + vy * ty, f = Math.max(-0.18 * j, Math.min(0.18 * j, -vt / (1 / ma + 1 / mb)));
  const jx = nx * j + tx * f, jy = ny * j + ty * f;
  a.vx -= jx / ma; a.vy -= jy / ma; a.yr -= ((ax * jy - ay * jx) / IYAW) * 0.6;
  b.vx += jx / mb; b.vy += jy / mb; b.yr += ((bx * jy - by * jx) / IYAW) * 0.6;
  for (const c of [a, b]) {
    c.yr = Math.max(-5, Math.min(5, c.yr));
    const rx2 = qx - c.px, ry2 = qy - c.py, cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    if (-vn > 0.3) bruise(c, -vn * 0.7, rx2 * cs + ry2 * sn, -rx2 * sn + ry2 * cs);
  }
  return -vn;
}
