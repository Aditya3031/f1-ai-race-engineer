/**
 * Earlier moments on the screen once more. The race is put back to a note from before the moment and driven
 * on with the controls the player used then, so everything happens exactly as it did, seen from cameras beside
 * the road, close by and slowly, or from the car. At the end the race is put back to where it really is.
 */
import { Vector3 } from "three";
import { Film, type Clip, type Pass } from "@/lib/game/highlights";
import { Ticker } from "@/lib/game/loop";
import { restore, type Shot } from "@/lib/game/rewind";
import { touch } from "@/lib/game/track";
import type { View } from "./eye";
import type { GameStage } from "./stage";

export interface Look { clip: Clip; pass: Pass }
/** Every look at these moments, or only the first at each, for a film of the whole race. */
export function looks(clips: (Clip | null)[], all: boolean): Look[] {
  return clips.flatMap((clip) => (clip ? clip.passes.filter((p, i) => p.to - p.from > 0.6 && (all || i === 0 || (clip.kind !== "last" && i === 1))).map((pass) => ({ clip, pass })) : []));
}

export class Again {
  k = -1;
  pace = 1;
  /** seconds of what is being shown, for the line at the bottom */
  gone = 0;
  private readonly home: Shot;
  private readonly view: View;
  private readonly watched: number;
  private readonly film: Film;
  private readonly ticker = new Ticker(() => { if (this.film.step()) this.stage.follow_(); });

  constructor(private readonly stage: GameStage, readonly list: Look[], private readonly then?: () => void) {
    this.home = stage.rewind!.now();
    this.view = stage.eye.view;
    this.watched = stage.watching;
    this.film = new Film(stage.play.session, stage.play.me);
    this.open(0);
  }
  get now(): Look { return this.list[Math.min(this.k, this.list.length - 1)]; }
  /** how much of all this has been shown, 0 .. 1 */
  get share() { const { pass } = this.now; return (this.k + Math.min(1, Math.max(0, (this.stage.play.session.t - pass.from) / (pass.to - pass.from)))) / this.list.length; }

  private open(k: number) {
    const { stage } = this, { clip, pass } = this.list[(this.k = k)];
    this.film.open(clip, pass);
    this.ticker.reset();
    this.pace = pass.pace;
    stage.watching = clip.car;
    stage.eye.back = false;
    const { cam } = pass, own = cam === "close" || cam === "grid", { eye } = stage;
    eye.spot = cam === "close" ? this.spot(clip) : cam === "grid" ? this.front(clip) : null;
    eye.wide = cam === "grid" ? 2 : 1;
    eye.view = !own ? cam : eye.spot ? "tv" : "chase";
    stage.land();
  }

  /** Show `dt` seconds more; returns how long that was for the race, and how far the picture is between two ticks. */
  run(dt: number): [number, number] {
    const { session: s } = this.stage.play, { pass } = this.now, { slow } = pass, want = slow && s.t > slow[0] && s.t < slow[1] ? slow[2] : pass.pace;
    this.pace += (want - this.pace) * Math.min(1, dt * 10);
    const f = this.ticker.run(dt * this.pace), moved = dt * this.pace;
    this.gone += dt;
    if (s.t >= pass.to || this.film.dry) { this.skip(); return [0, 1]; }
    return [moved, f];
  }
  /** On to the next look, or back to the race. */
  skip() { if (this.k + 1 < this.list.length) this.open(this.k + 1); else this.stop(); }
  stop() {
    const { stage } = this;
    restore(this.home.what);
    stage.eye.spot = null;
    stage.eye.wide = 1;
    stage.eye.view = this.view;
    stage.watching = this.watched;
    stage.again = null;
    stage.land();
    this.then?.();
  }

  /** Above the edge of the road in front of a car on the grid, on the side with more room. */
  private front({ car }: Clip): Vector3 {
    const { track, play } = this.stage, { c } = track, p = c.centre, i = p.index(Math.round((play.session.entries[car].car.mid.s + 26) / p.step)), side = c.roomL[i] > c.roomR[i] ? 1 : -1;
    const lat = side * ((side > 0 ? c.left[i] : c.right[i]) + Math.max(0, Math.min(2.5, (side > 0 ? c.roomL[i] : c.roomR[i]) - 0.6))), x = p.x[i] - p.ty[i] * lat, y = p.y[i] + p.tx[i] * lat;
    return new Vector3(x, track.probe(x, y, touch()).z + 3.4, -y);
  }

  /** A place to stand near the accident: a free view of it, the car comes towards it, and nobody is run over. */
  private spot({ path, since, at }: Clip): Vector3 | null {
    const { track } = this.stage, P = (t: number) => { const k = Math.max(0, Math.min(path.length / 2 - 1, Math.round((t - since) * 10))) * 2; return [path[k], path[k + 1]]; };
    if (path.length < 8) return null;
    const [x, y] = P(at + 0.1), [bx, by] = P(at - 0.7), [ax, ay] = P(at + 1.6), go = Math.hypot(ax - bx, ay - by) || 1, gx = (ax - bx) / go, gy = (ay - by) / go, on = touch();
    let best: Vector3 | null = null, top = 0.5;
    for (const r of [9, 12, 7, 16]) for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2, cx = x + Math.cos(a) * r, cy = y + Math.sin(a) * r, ahead = Math.cos(a) * gx + Math.sin(a) * gy;
      let free = 0, all = 0, close = 1e9;
      for (let t = at - 0.8; t < at + 2.2; t += 0.2) { const [px, py] = P(t), d = Math.hypot(px - cx, py - cy); close = Math.min(close, d); all++; if (track.sight(cx, cy, px, py) > 0.995) free++; }
      if (track.sight(cx, cy, x, y) < 0.995 || close < 3.4) continue;
      const score = (free / all) * 2 - Math.abs(ahead - 0.45) - Math.abs(r - 10) * 0.03;
      if (score > top) { top = score; best = new Vector3(cx, track.probe(cx, cy, on).z + 0.85, -cy); }
    }
    return best;
  }
}
