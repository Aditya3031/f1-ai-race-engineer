/**
 * What is heard: the cars near the listener and everything their wheels, the wind and the crowd do.
 * The sound itself is made in the audio thread (public/sound/car.js) from engine speed, throttle, turbo, gears and
 * the state of every wheel. Nothing is a recording.
 */
import * as THREE from "three";
import type { CarState } from "@/lib/replay/motion";
import { soundNow } from "@/lib/game/loud";
import type { Field } from "./field";

interface Voice { car: number; node: AudioWorkletNode; pan: StereoPannerNode; boost: number }
export interface Heard {
  on: boolean; rate: number; rain: number; wet?: number;
  /** 0..1 how close the nearest full grandstand is, and how far inside a tunnel the listener is */
  stands: number; inside?: number;
  /** wheel guns at work: where, and how many */
  guns?: Iterable<[THREE.Vector3, number]>;
}

const KERB = 1, GRASS = 3, GRAVEL = 4;
const cap = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

export class Audio {
  private ctx: AudioContext;
  private master: GainNode;
  private engines: GainNode;
  private world: GainNode;
  private tunnel: GainNode;
  private open: GainNode;
  private voices: Voice[] = [];
  private road: AudioWorkletNode | null = null;
  private last = new THREE.Vector3();
  private gone = false;
  volume = 1.2;

  constructor(voices = 4) {
    const ctx = (this.ctx = new AudioContext({ latencyHint: "interactive" })), gain = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.16;
    this.master = gain(0);
    // a second one only catches knocks and other sudden peaks before they crackle
    const stop = ctx.createDynamicsCompressor();
    stop.threshold.value = -5; stop.knee.value = 0; stop.ratio.value = 20; stop.attack.value = 0.001; stop.release.value = 0.08;
    this.master.connect(comp).connect(stop).connect(ctx.destination);
    this.engines = gain(1); this.world = gain(1); this.tunnel = gain(0); this.open = gain(0.1);
    // walls throw the sound back: long and dense in a tunnel, one faint answer in the open
    const dry = gain(1), inside = ctx.createConvolver(), outside = ctx.createConvolver();
    inside.buffer = this.answer(1.5, (t, r) => (t < 0.012 ? 0 : r * Math.exp(-t * 4.2)));
    outside.buffer = this.answer(0.6, (t, r) => (t < 0.05 ? 0 : r * Math.exp(-t * 9) * (Math.sin(t * 61) > 0.72 ? 1.6 : 0.35)));
    for (const bus of [this.engines, this.world]) bus.connect(dry);
    dry.connect(this.master);
    dry.connect(this.tunnel).connect(inside).connect(this.master);
    this.engines.connect(this.open).connect(outside).connect(this.master);
    // the audio thread only runs on secure pages; without it the game stays silent
    void ctx.audioWorklet?.addModule("/sound/car.js?v=2").then(() => {
      if (this.gone) return;
      this.road = new AudioWorkletNode(ctx, "road", { numberOfInputs: 0, outputChannelCount: [2] });
      this.road.connect(this.world);
      for (let i = 0; i < voices; i++) {
        const node = new AudioWorkletNode(ctx, "car", { numberOfInputs: 0, outputChannelCount: [1] }), pan = ctx.createStereoPanner();
        node.connect(pan).connect(this.engines);
        this.voices.push({ car: -1, node, pan, boost: 0.3 });
      }
    }).catch(() => {});
  }

  private answer(seconds: number, at: (t: number, r: number) => number) {
    const { ctx } = this, n = Math.round(ctx.sampleRate * seconds), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { y += (at(i / ctx.sampleRate, Math.random() * 2 - 1) - y) * 0.35; d[i] = y; } }
    return b;
  }
  private set(n: AudioWorkletNode, o: Record<string, number>) { for (const k in o) { const p = n.parameters.get(k); if (p && Number.isFinite(o[k])) p.value = o[k]; } }

  get running() { return this.ctx.state === "running"; }
  resume() { return this.ctx.resume(); }

  update(dt: number, motion: { cars: CarState[] }, field: Field, cam: THREE.Camera, onboard: number, o: Heard) {
    const now = this.ctx.currentTime, like = soundNow();
    this.master.gain.setTargetAtTime(o.on ? this.volume * like.all * (o.rate > 2 ? 0.5 : 1) : 0, now, 0.05);
    this.engines.gain.setTargetAtTime(like.engine, now, 0.1);
    this.world.gain.setTargetAtTime(like.world, now, 0.1);
    this.tunnel.gain.setTargetAtTime(0.5 * (o.inside ?? 0), now, 0.12);
    const { road } = this;
    if (!road || !o.on || dt <= 0) return;
    const seen = this.last.distanceTo(cam.position) / dt / Math.max(1, o.rate);
    this.last.copy(cam.position);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), to = new THREE.Vector3();
    const near = motion.cars
      .map((c, i) => ({ c, i, d: c.shown && c.d ? field.poses[i].pos.distanceTo(cam.position) : Infinity }))
      .filter((x) => x.d < 520 && x.c.rpm > 500).sort((a, b) => a.d - b.d).slice(0, this.voices.length);
    // a voice keeps its car while that car stays in earshot, so sounds never swap mid-note
    const free = this.voices.filter((w) => !near.some((x) => x.i === w.car));
    for (const { c, i, d } of near) {
      let w = this.voices.find((y) => y.car === i);
      if (!w) {
        w = free.pop();
        if (!w) continue;
        w.car = i;
      }
      const own = i === onboard, pose = field.poses[i], load = cap(c.throttle / 100), v = Math.hypot(c.vx, c.vy);
      to.copy(pose.pos).sub(cam.position).divideScalar(Math.max(0.1, d));
      // a recorded race does not know its turbo; it follows the throttle late
      w.boost += (Math.max(load, 0.3) - w.boost) * Math.min(1, dt * 3);
      this.set(w.node, {
        rpm: c.rpm, load, boost: c.boost ?? w.boost, gear: c.gear, speed: v, own: own ? 1 : 0, far: own ? 0 : d,
        motor: c.brake ? 1 : load > 0.9 ? 0.5 : load < 0.05 ? 0.25 : 0, face: own ? 0 : pose.fwd.dot(to), hurt: c.harm ? 1 - (c.harm.power ?? 1) : 0,
        // sound needs its time to arrive, which bends the pitch of a passing car; not when the picture runs fast
        late: own || o.rate > 1.5 ? 0 : d / 343, gain: own ? 0.8 : 1.25 / (1 + (d / 13) ** 1.3),
      });
      w.pan.pan.setTargetAtTime(own ? 0 : cap(to.dot(right) * Math.min(1, d / 9), -0.85, 0.85), now, 0.05);
    }
    for (const w of free) { this.set(w.node, { gain: 0 }); w.car = -1; }

    const first = near[0], c = first && first.d < 60 ? first.c : null, own = first?.i === onboard, close = own ? 1 : c ? 1 / (1 + (first.d / 12) ** 1.6) : 0;
    let slide = 0, spin = 0, gravel = 0, grass = 0, kerbL = 0, kerbR = 0;
    const v = c ? Math.hypot(c.vx, c.vy) : 0;
    if (c?.slip && c.under && !c.quat) for (let i = 0; i < 4; i++) {
      const kind = c.under[i], over = cap((c.slip[i] - 0.92) / 1.3) * cap(v / 6), hard = kind < GRASS && !(c.bare && c.bare & (1 << i));
      if (hard) { if (i > 1 && c.throttle > 25 && (c.whirl?.[i] ?? 0) * 0.36 > v * 1.06) spin = Math.max(spin, over); else slide += over * 0.42; }
      if (kind === KERB) { if (i % 2) kerbR += 0.5; else kerbL += 0.5; }
      if (kind === GRAVEL) gravel += 0.25;
      if (kind === GRASS) grass += 0.25;
    } else if (c && !c.slip) slide = cap((Math.abs(c.latAccel) - 30) / 60) * 0.5; // recorded cars: a hint of rubber in fast bends
    let guns = 0;
    for (const [at, n] of o.guns ?? []) guns += n * 0.3 / (1 + (at.distanceTo(cam.position) / 6) ** 1.5);
    const moving = cap(v / 4), wet = o.wet ?? o.rain;
    this.set(road, {
      speed: own ? v : c ? v * 0.75 * close : Math.min(30, seen * 0.3), own: own ? 1 : 0, slide: cap(slide) * close, spin: spin * close, kerbL: kerbL * close * moving, kerbR: kerbR * close * moving,
      gravel: gravel * close * moving, grass: grass * close * moving, thump: cap(c?.thump ?? 0) * close * moving, whirl: c?.whirl ? Math.abs(c.whirl[0] + c.whirl[1]) / 2 : 0, scrape: (c?.scrape ?? 0) * close,
      wet: wet * close, rain: o.rain * (1 - 0.8 * (o.inside ?? 0)), crowd: o.stands * (own ? 0.35 : 1), guns: cap(guns), gain: 1,
    });
  }
  /** something hit a car: how hard, m/s, and how far from the listener */
  knock(hard: number, far: number) { if (hard > 0.6) this.road?.port.postMessage(hard / (1 + (far / 14) ** 1.3)); }

  dispose() { this.gone = true; for (const w of this.voices) w.node.port.postMessage("end"); this.road?.port.postMessage("end"); void this.ctx.close(); }
}
