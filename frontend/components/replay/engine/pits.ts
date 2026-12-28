/**
 * The pit complex: open garages with the pit crews' kit in them, the wall stands,
 * box markings and the start gantry.
 *
 * The building's outline and the lane are mapped. Which team has which garage is
 * worked out from where its cars stopped in the recorded race (`boxes` in the race
 * file); what stands inside is modelled.
 */
import * as THREE from "three";
import { liveryFor } from "@/lib/replay/livery";
import type { Manifest } from "@/lib/replay/types";
import { rng, type CircuitModel, type LinePoint } from "@/lib/replay/circuit";
import type { Figures } from "./people";
import { ring, type Pt } from "./scenery";
import { FRAME, LIGHT } from "./stop";
import type { Signs } from "./signs";
import { FIN, frame, type Yard } from "./works";

interface Front { a: Pt; e: Pt; n: Pt; L: number; z: number }

/** Edges of the pit building that look onto the lane. Keys are `building:edge`. */
export function garageFronts(c: CircuitModel): Map<string, Front> {
  const out = new Map<string, Front>();
  if (!c.pit) return out;
  c.file.buildings.forEach((item, bi) => {
    if (item.k !== "pit") return;
    const r = ring(item.p);
    if (r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) < 0) r.reverse();
    r.forEach((a, i) => {
      const d = r[(i + 1) % r.length], L = Math.hypot(d[0] - a[0], d[1] - a[1]);
      if (L < 9) return;
      const e: Pt = [(d[0] - a[0]) / L, (d[1] - a[1]) / L], n: Pt = [e[1], -e[0]];
      const x = (a[0] + d[0]) / 2 + n[0] * 8, y = (a[1] + d[1]) / 2 + n[1] * 8, q = c.pit!.nearest(x, y, 24);
      if (q < 0 || (c.pit!.x[q] - x + n[0] * 8) * n[0] + (c.pit!.y[q] - y + n[1] * 8) * n[1] <= 0) return;
      if (Math.abs(c.pit!.tx[q] * e[0] + c.pit!.ty[q] * e[1]) < 0.9) return;
      out.set(`${bi}:${i}`, { a, e, n, L, z: c.pit!.z[q] });
    });
  });
  return out;
}

/** Where the mapped outline reaches over the lane, the garage doors stand so far back under the upper floor, m. */
function setback(c: CircuitModel, f: Front) {
  const pit = c.pit!;
  let near = 99;
  for (let u = 0; u <= f.L; u += 4) {
    const q = pit.nearest(f.a[0] + f.e[0] * u, f.a[1] + f.e[1] * u, 48);
    if (q >= 0) near = Math.min(near, (pit.x[q] - f.a[0] - f.e[0] * u) * f.n[0] + (pit.y[q] - f.a[1] - f.e[1] * u) * f.n[1]);
  }
  return Math.min(9, Math.max(0, 7.4 - near));
}
/** Metres from (x, y) to the garage doors, straight along (dx, dy). */
export function garageDoor(c: CircuitModel, x: number, y: number, dx: number, dy: number): number | null {
  let best: number | null = null;
  for (const f of garageFronts(c).values()) {
    const back = setback(c, f), px = f.a[0] - f.n[0] * back - x, py = f.a[1] - f.n[1] * back - y, to = -(dx * f.n[0] + dy * f.n[1]);
    if (to < 0.8) continue;
    const d = -(px * f.n[0] + py * f.n[1]) / to, u = (x + dx * d - f.a[0]) * f.e[0] + (y + dy * d - f.a[1]) * f.e[1];
    if (d > 2 && d < 14 && u > -1 && u < f.L + 1 && (best === null || d < best)) best = d;
  }
  return best;
}

/** The way into the garage nearest to (x, y): the middle of its door, and the direction out of it. */
export function garageBay(c: CircuitModel, x: number, y: number): { x: number; y: number; nx: number; ny: number } | null {
  let best: { x: number; y: number; nx: number; ny: number } | null = null, least = 16;
  for (const f of garageFronts(c).values()) {
    const back = setback(c, f), n = Math.max(1, Math.round(f.L / 6)), bw = f.L / n, i = Math.max(0, Math.min(n - 1, Math.floor(((x - f.a[0]) * f.e[0] + (y - f.a[1]) * f.e[1]) / bw))), u = (i + 0.5) * bw;
    const px = f.a[0] + f.e[0] * u - f.n[0] * back, py = f.a[1] + f.e[1] * u - f.n[1] * back, d = Math.hypot(px - x, py - y);
    if (d < least) { least = d; best = { x: px, y: py, nx: f.n[0], ny: f.n[1] }; }
  }
  return best;
}

/** Cars stop so far beside the painted middle of the lane, towards the garages, m. */
const ASIDE = 3.2;

export function buildPits(c: CircuitModel, m: Manifest, fronts: Map<string, Front>, yard: Yard, signs: Signs, figs: Figures, night: boolean, height: number) {
  const pit = c.pit;
  if (!pit) return;
  const rand = rng(c.file.key + 71);
  const boxes = (m.boxes ?? []).map(([team, s]) => {
    const d = m.drivers.find((k) => k.team === team);
    const l = liveryFor(team, d?.color ?? "#888888", m.year);
    return { team, s, l, name: team.replace(/ (F1 Team|Racing)$/, "").toUpperCase() };
  });
  const gap = boxes.length > 1 ? (boxes[boxes.length - 1].s - boxes[0].s) / (boxes.length - 1) : 26;
  const owner = (s: number) => boxes.find((b) => Math.abs(b.s - s) <= gap / 2) ?? null;
  const P: LinePoint = { i: 0, s: 0, lat: 0, dist: 0 };

  for (const f of fronts.values()) {
    const n = Math.max(1, Math.round(f.L / 6)), bw = f.L / n;
    const back = setback(c, f);
    // the lane slopes, so every bay stands at the lane's own height beside it
    const level = (u: number) => { const q = pit.nearest(f.a[0] + f.e[0] * u, f.a[1] + f.e[1] * u, 48); return q < 0 ? f.z : pit.z[q]; };
    const at = (u: number) => frame(f.a[0] - f.n[0] * back, f.a[1] - f.n[1] * back, level(u), f.e, f.n);
    const H = 3.35, T = 4.35, D = 9;
    const bays = Array.from({ length: n }, (_, i) => {
      const u = (i + 0.5) * bw, q = pit.nearest(f.a[0] + f.e[0] * u, f.a[1] + f.e[1] * u, 48);
      return { u, own: q < 0 ? null : owner(q * pit.step) };
    });
    bays.forEach(({ u, own }, i) => {
      const w = yard.at(f.a[0] + f.e[0] * u, f.a[1] + f.e[1] * u), u0 = u - bw / 2, u1 = u + bw / 2;
      const F = at(u);
      const main = own ? own.l.primary : "#c9cdd0", second = own ? own.l.secondary : "#5b6167";
      // paved from the garage to the lane
      const q = pit.nearest(f.a[0] + f.e[0] * u, f.a[1] + f.e[1] * u, 48), reach = q < 0 ? 0 : (pit.x[q] - f.a[0] - f.e[0] * u) * f.n[0] + (pit.y[q] - f.a[1] - f.e[1] * u) * f.n[1] + back - 5;
      if (reach > 0.3) w.use([0.36, 0.36, 0.35], FIN.apron, 0.85).face(F(u0, 0.0, reach), F(u1, 0.0, reach), F(u1, 0.0, 0), F(u0, 0.0, 0), [u0, 0, u1, reach]);
      // pier and header
      w.use("#e4e5e4", FIN.paint, 0.55).box(F, u0, T / 2, 0, 0.5, T, 0.55);
      if (i === n - 1) w.box(F, u1, T / 2, 0, 0.5, T, 0.55);
      w.use(main, FIN.paint, 0.38).box(F, u, (H + T) / 2, 0.02, bw - 0.5, T - H, 0.4);
      w.use("#2b2e32", FIN.sheet, 0.5, 0.6).box(F, u, H - 0.12, -0.1, bw - 0.5, 0.3, 0.3);
      // room: painted floor, team-coloured back wall, light strips
      const glow = night ? 0.62 : 0.5, open = (k: number) => !!own && bays[k]?.own === own;
      w.use([0.42, 0.44, 0.46], FIN.room, 0.22, 0, glow * 0.5).face(F(u0, 0.02, 0.2), F(u1, 0.02, 0.2), F(u1, 0.02, -D), F(u0, 0.02, -D));
      w.use([0.3, 0.31, 0.32], FIN.room, 0.8, 0, glow * 0.35).face(F(u0, H, -D), F(u1, H, -D), F(u1, H, 0), F(u0, H, 0));
      w.use(main, FIN.room, 0.5, 0, glow).face(F(u0, 0, -D), F(u1, 0, -D), F(u1, 2.3, -D), F(u0, 2.3, -D));
      w.use([0.75, 0.77, 0.78], FIN.room, 0.5, 0, glow).face(F(u0, 2.3, -D), F(u1, 2.3, -D), F(u1, H, -D), F(u0, H, -D));
      for (const [k, x, s] of [[i - 1, u0, 1], [i + 1, u1, -1]] as const) if (!open(k)) {
        const a = s > 0 ? -D : 0, b = s > 0 ? 0 : -D;
        w.use(second, FIN.room, 0.5, 0, glow * 0.8).face(F(x + s * 0.26, 0, a), F(x + s * 0.26, 0, b), F(x + s * 0.26, 1.2, b), F(x + s * 0.26, 1.2, a));
        w.use([0.7, 0.72, 0.73], FIN.room, 0.5, 0, glow * 0.8).face(F(x + s * 0.26, 1.2, a), F(x + s * 0.26, 1.2, b), F(x + s * 0.26, H, b), F(x + s * 0.26, H, a));
      }
      w.use([1, 0.98, 0.95], FIN.lamp, 0.5, 0, night ? 6 : 4);
      for (const d of [-1.7, -4.4, -7]) w.box(F, u, H - 0.06, d, bw * 0.62, 0.06, 0.16);
      if (own) {
        // cabinets with screens above, tyre stacks, an air line on its gantry
        w.use("#1a1c1f", FIN.room, 0.4, 0, 0.35).box(F, u, 0.5, -D + 0.4, bw * 0.8, 1, 0.7);
        w.use(second, FIN.room, 0.4, 0, 0.5).box(F, u, 1.03, -D + 0.4, bw * 0.8, 0.07, 0.74);
        for (let k = 0; k < 3; k++) {
          const x = u + (k - 1) * 1.15;
          w.use("#0c0d0f", FIN.paint, 0.35).box(F, x, 1.55, -D + 0.3, 1.0, 0.6, 0.06);
          w.use("#ffffff", FIN.screen, 0.2, 0, 0.92).face(F(x - 0.46, 1.29, -D + 0.34), F(x + 0.46, 1.29, -D + 0.34), F(x + 0.46, 1.81, -D + 0.34), F(x - 0.46, 1.81, -D + 0.34));
        }
        w.use("#c4c8cc", FIN.paint, 0.35, 0.8).box(F, u, H - 0.45, -2.6, bw, 0.12, 0.12);
        if (i % 2) for (let k = 0; k < 3; k++) {
          const x = u + bw * 0.28 + (k % 2) * 0.05, d = -5.6 + k * 0.78;
          w.use("#1d1e20", FIN.tyres, 0.8).tube(F(x, 0.02, d), F(x, 1.0, d), 0.35, 12);
          w.use("#26282b", FIN.paint, 0.8).box(F, x, 1.0, d, 0.44, 0.02, 0.44);
        }
        const crew = new THREE.Color(own.l.primary);
        for (let k = 0; k < 3; k++) if (rand() < 0.75) {
          const [x, z, y] = F(u + (rand() - 0.5) * (bw - 1.2), 0.02, -0.9 - rand() * 6.4);
          figs.add(x, -y, z, rand(), crew);
        }
      } else if (rand() < 0.5) w.use("#aeb4b9", FIN.sheet, 0.5, 0.4).face(F(u0 + 0.25, 0, -0.12), F(u1 - 0.25, 0, -0.12), F(u1 - 0.25, H, -0.12), F(u0 + 0.25, H, -0.12));
      // glazed rooms behind a balcony, then a roof that oversails
      const top = height + f.z - level(u);
      w.use("#d9dcde", FIN.glass, 0.5).face(F(u0, T, -0.2), F(u1, T, -0.2), F(u1, top, -0.2), F(u0, top, -0.2), [u0, 0, u1, top - T]);
      w.use("#e4e5e4", FIN.paint, 0.55).box(F, u, T + 0.08, 0.95, bw, 0.24, 2.3);
      w.use("#cfd4d8", FIN.paint, 0.3, 0.7).box(F, u, T + 1.22, 2.02, bw, 0.05, 0.05);
      for (let k = 0; k < 3; k++) w.box(F, u0 + ((k + 0.5) * bw) / 3, T + 0.7, 2.02, 0.04, 1.04, 0.04);
      for (const h of [0.45, 0.72, 0.98]) w.box(F, u, T + h, 2.02, bw, 0.018, 0.018);
      w.use("#f0f1f1", FIN.paint, 0.45).box(F, u, top + 0.14, 1.1, bw, 0.3, 3.4);
      if (night) w.use([1, 0.92, 0.8], FIN.lamp, 0.5, 0, 2.4).box(F, u, top - 0.04, 1.6, 1.1, 0.05, 0.2);
      for (let k = 0; k < 3; k++) if (rand() < 0.4) { const [x, z, y] = F(u + (rand() - 0.5) * bw, T + 0.2, 0.5 + rand() * 1.2); figs.add(x, -y, z, rand()); }
    });
    // one name per team, centred on its garages
    for (const b of boxes) {
      const mine = bays.filter((k) => k.own === b);
      if (!mine.length) continue;
      const mid = (mine[0].u + mine[mine.length - 1].u) / 2, dark = lum(b.l.primary) < 0.4;
      const s = signs.make(b.name, b.l.primary, dark ? "#ffffff" : "#101214", 7);
      const wide = Math.min(6.4, mine.length * bw * 0.8);
      signs.hang(at(mid), s, mid - wide / 2, H + 0.06, 0.23, wide, Math.min(0.9, wide / 7));
    }
  }

  for (const b of boxes) {
    const i = Math.min(pit.n - 2, Math.floor(b.s / pit.step)), part = b.s / pit.step - i, cx = pit.x[i] + (pit.x[i + 1] - pit.x[i]) * part, cy = pit.y[i] + (pit.y[i + 1] - pit.y[i]) * part, cz = pit.z[i] + (pit.z[i + 1] - pit.z[i]) * part;
    c.centre.project(pit.x[i], pit.y[i], P);
    const side = Math.sign((c.centre.x[P.i] - pit.x[i]) * -pit.ty[i] + (c.centre.y[P.i] - pit.y[i]) * pit.tx[i]) || 1;
    const room = Math.abs(P.lat) - (P.lat > 0 ? c.left[P.i] : c.right[P.i]) - 5.2;
    // out = away from the track, towards the garages; so the frame's front faces the lane
    const nrm: Pt = [pit.ty[i] * side, -pit.tx[i] * side], along: Pt = [-nrm[1], nrm[0]];
    const F = frame(cx, cy, cz, along, nrm), w = yard.at(cx, cy);
    // painted box where the cars stop: along it the way they come in, across it a line for each axle; `side` is the way they face
    const line = (u: number, d: number, su: number, sd: number) => w.face(F(u - su / 2, 0.03, ASIDE + d + sd / 2), F(u + su / 2, 0.03, ASIDE + d + sd / 2), F(u + su / 2, 0.03, ASIDE + d - sd / 2), F(u - su / 2, 0.03, ASIDE + d - sd / 2));
    w.use(lum(b.l.primary) < 0.16 ? b.l.secondary : b.l.primary, FIN.paint, 0.6);
    for (const d of [-1.22, 1.22]) line(-side * 0.25, d, 6.3, 0.12);
    line(-side * 3.35, 0, 0.12, 2.32);
    w.use("#e8e8e6", FIN.paint, 0.6);
    line(side * 2.2, 0, 0.12, 2.9);
    for (const d of [-0.81, 0.81]) { line(side * 1.8, d, 0.05, 0.5); line(-side * 1.8, d, 0.05, 0.5); }
    line(side * 2.75, 0, 1.0, 0.1);
    // arms from the garage wall carry the air lines and, ahead of the driver, the light that lets the car go
    const wall = garageDoor(c, cx + nrm[0] * ASIDE, cy + nrm[1] * ASIDE, nrm[0], nrm[1]), far = ASIDE + (wall ?? 2.55), near = ASIDE - FRAME[2] - 0.15, top = FRAME[0], [lx, ly, lz] = LIGHT;
    w.use("#2a2d31", FIN.paint, 0.4, 0.6);
    for (const u of [-FRAME[1], FRAME[1]]) {
      w.box(F, u, top, (far + near) / 2, 0.1, 0.13, far - near + 0.1);
      if (wall === null) w.box(F, u, top / 2, far, 0.1, top, 0.1);
      else { w.box(F, u, top + 0.16, far - 0.03, 0.2, 0.75, 0.08); w.bar(F(u, top + 0.5, far - 0.05), F(u, top + 0.05, far - 1.5), 0.05); }
      for (const d of [-FRAME[2], FRAME[2]]) w.box(F, u, top - 0.1, ASIDE + d, 0.09, 0.14, 0.09);
    }
    for (const d of [far - 1.5, ASIDE + 0.2]) w.box(F, 0, top, d, FRAME[1] * 2, 0.1, 0.08);
    w.box(F, side * (lx + FRAME[1]) / 2, top, ASIDE - lz, lx - FRAME[1], 0.09, 0.08);
    w.box(F, side * lx, (top + ly) / 2, ASIDE - lz, 0.07, top - ly, 0.07);
    w.use(b.l.primary, FIN.paint, 0.35).box(F, 0, top + 0.16, ASIDE + 1.02, 2.76, 0.22, 0.05);
    w.use("#0c0d0f", FIN.paint, 0.45).box(F, side * (lx + 0.01), ly - 0.01, ASIDE - lz, 0.12, 0.46, 0.7);
    if (room < 1.4) continue;
    // team stand on the wall
    const at = -(5.2 + Math.min(room * 0.5, 1.2)) + 0.95;
    w.use(b.l.primary, FIN.paint, 0.35).box(F, 0, 2.62, at, 6.2, 0.16, 1.9);
    w.use(b.l.secondary, FIN.paint, 0.4).box(F, 0, 2.62, at + 0.97, 6.24, 0.3, 0.05);
    w.use("#2a2d31", FIN.paint, 0.4, 0.5);
    for (const u of [-2.9, 0, 2.9]) w.box(F, u, 1.3, at - 0.6, 0.09, 2.6, 0.09);
    w.use("#17191c", FIN.paint, 0.45).box(F, 0, 0.95, at - 0.55, 5.7, 0.14, 0.7);
    w.box(F, 0, 0.45, at - 0.75, 5.7, 0.9, 0.12);
    for (let k = 0; k < 6; k++) {
      const u = -2.4 + k * 0.96;
      w.use("#0e0f11", FIN.paint, 0.4).box(F, u, 1.5, at - 0.82, 0.84, 0.5, 0.05);
      w.use("#ffffff", FIN.screen, 0.2, 0, 0.76).face(F(u - 0.38, 1.29, at - 0.79), F(u + 0.38, 1.29, at - 0.79), F(u + 0.38, 1.71, at - 0.79), F(u - 0.38, 1.71, at - 0.79));
    }
    const crew = new THREE.Color(b.l.primary);
    for (let k = 0; k < 5; k++) if (rand() < 0.85) { const [x, z, y] = F(-2.4 + k * 1.2, 0.1, at + 0.15); figs.add(x, -y, z, rand(), crew, 0.92); }
    signs.hang(F, signs.make(b.name, b.l.secondary, lum(b.l.secondary) < 0.4 ? "#ffffff" : "#101214", 7), -1.6, 2.48, at + 1.0, 1.95, 0.28);
  }
}

/** Overhead gantry at the line with the five pairs of start lights. Returns the lamps so race time can switch them. */
export function buildGantry(c: CircuitModel, yard: Yard, signs: Signs, title: string, blurb: string): THREE.Mesh {
  const p = c.centre, i = p.index(Math.round((p.length + 5) / p.step)), w = yard.at(p.x[i], p.y[i]);
  // seen by the grid: outward is against the direction of travel
  const F = frame(p.x[i], p.y[i], p.z[i], [p.ty[i], -p.tx[i]], [-p.tx[i], -p.ty[i]]);
  const l = -(c.left[i] + Math.min(3.4, Math.max(1.6, c.roomL[i] * 0.5))), r = c.right[i] + Math.min(3.4, Math.max(1.6, c.roomR[i] * 0.5));
  const lo = 6.3, hi = 7.9, d = 0.7;
  w.use("#c9ced2", FIN.paint, 0.35, 0.85);
  for (const h of [lo, hi]) for (const o of [-d, d]) w.tube(F(l - 0.6, h, o), F(r + 0.6, h, o), 0.07, 6);
  const n = Math.round((r - l) / 1.6);
  for (let k = 0; k <= n; k++) {
    const u = l + ((r - l) * k) / n, v = l + ((r - l) * (k + 1)) / n;
    for (const o of [-d, d]) { w.tube(F(u, lo, o), F(u, hi, o), 0.035, 4); if (k < n) w.tube(F(u, k % 2 ? hi : lo, o), F(v, k % 2 ? lo : hi, o), 0.035, 4); }
    w.tube(F(u, lo, -d), F(u, lo, d), 0.035, 4);
  }
  for (const u of [l, r]) {
    for (const a of [-0.4, 0.4]) for (const o of [-d, d]) w.tube(F(u + a, -0.4, o), F(u + a, hi, o), 0.07, 6);
    for (let h = 0; h < hi - 0.9; h += 0.9) for (const o of [-d, d]) w.tube(F(u - 0.4, h, o), F(u + 0.4, h + 0.9, o), 0.03, 4);
    w.use("#3a3e43", FIN.concrete, 0.9).box(F, u, 0.15, 0, 1.6, 0.9, 2.2);
    w.use("#c9ced2", FIN.paint, 0.35, 0.85);
  }
  const span = r - l + 1.2, B = frame(p.x[i], p.y[i], p.z[i], [-p.ty[i], p.tx[i]], [p.tx[i], p.ty[i]]);
  const s = signs.make(title, "#0f141d", "#ffffff", 13), t = signs.make(blurb, "#c8201f", "#ffffff", 13);
  const wide = Math.min(span, (hi - lo + 0.5) * 13), tall = wide / 13;
  w.use("#0f141d", FIN.paint, 0.4).box(F, (l + r) / 2, (lo + hi) / 2 + 0.05, d + 0.12, span, tall + 0.3, 0.1);
  w.use("#c8201f", FIN.paint, 0.4).box(F, (l + r) / 2, (lo + hi) / 2 + 0.05, -d - 0.12, span, tall + 0.3, 0.1);
  signs.hang(F, s, (l + r) / 2 - wide / 2, (lo + hi) / 2 + 0.05 - tall / 2, d + 0.19, wide);
  signs.hang(B, t, -(l + r) / 2 - wide / 2, (lo + hi) / 2 + 0.05 - tall / 2, d + 0.19, wide);
  // light pods hang below the truss, facing the grid
  const at: THREE.Vector3[] = [], mid = (c.right[i] - c.left[i]) / 2;
  for (let k = 0; k < 5; k++) {
    const u = mid + (k - 2) * 1.05;
    w.use("#0b0c0e", FIN.paint, 0.5).box(F, u, lo - 0.62, d - 0.1, 0.62, 1.15, 0.3);
    w.use("#3a3e43", FIN.paint, 0.4, 0.6).box(F, u, lo - 0.02, d - 0.1, 0.08, 0.16, 0.08);
    for (const h of [lo - 0.36, lo - 0.86]) at.push(new THREE.Vector3(...F(u, h, d + 0.065)));
  }
  const g = new THREE.InstancedMesh(new THREE.CircleGeometry(0.2, 20), new THREE.MeshBasicMaterial({ toneMapped: false }), at.length);
  const face = new THREE.Matrix4().lookAt(new THREE.Vector3(...F(0, 0, 1)), new THREE.Vector3(...F(0, 0, 0)), new THREE.Vector3(0, 1, 0));
  at.forEach((v, k) => { g.setMatrixAt(k, face.clone().setPosition(v)); g.setColorAt(k, OFF); });
  g.name = "startlights";
  g.userData.noShadow = true;
  g.computeBoundingSphere();
  return g;
}

const OFF = new THREE.Color(0.02, 0.004, 0.004), RED = new THREE.Color(14, 0.5, 0.25);
/** Lights out is recorded (race time 0). The five steps before it follow the standard one-second sequence. */
export function setStartLights(m: THREE.InstancedMesh, t: number) {
  const on = t < 0 && t > -5.2 ? Math.min(5, Math.floor(t + 5.2) + 1) : 0;
  if (m.userData.on === on) return;
  m.userData.on = on;
  for (let k = 0; k < 10; k++) m.setColorAt(k, k >> 1 < on ? RED : OFF);
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
}

const lum = (hex: string) => { const c = new THREE.Color(hex); return Math.sqrt(c.r * 0.3 + c.g * 0.59 + c.b * 0.11); };
