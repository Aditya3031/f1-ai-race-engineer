/**
 * Engine and ambience, synthesised live. Pitch comes from recorded engine speed,
 * loudness and bite from recorded throttle, the gap at each shift from recorded
 * gear changes. The sound itself is illustrative: there is no recording.
 */
import * as THREE from "three";
import type { CarState } from "@/lib/replay/motion";
import type { Field } from "./field";

interface Voice { car: number; a: OscillatorNode; b: OscillatorNode; whine: OscillatorNode; tone: BiquadFilterNode; gain: GainNode; whineGain: GainNode; pan: StereoPannerNode; gear: number; cut: number }

export class Audio {
  private ctx: AudioContext;
  private master: GainNode;
  private voices: Voice[] = [];
  private wind: { gain: GainNode; tone: BiquadFilterNode };
  private tyre: { gain: GainNode; tone: BiquadFilterNode };
  private crowd: { gain: GainNode; tone: BiquadFilterNode };
  private rain: { gain: GainNode; tone: BiquadFilterNode };
  private last = new THREE.Vector3();
  private camVel = new THREE.Vector3();
  volume = 0.7;

  constructor(voices = 4) {
    const ctx = (this.ctx = new AudioContext({ latencyHint: "interactive" }));
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(comp).connect(ctx.destination);

    // V6: three firings per crank turn, with weaker uneven orders that give it a rasp
    const n = 40, re = new Float32Array(n), im = new Float32Array(n);
    for (let k = 1; k < n; k++) im[k] = (k % 6 === 0 ? 1 : k % 3 === 0 ? 0.55 : k % 2 ? 0.12 : 0.2) / Math.pow(k, 0.62) * (k < 3 ? 0.5 : 1);
    const wave = ctx.createPeriodicWave(re, im);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let s = 7;
    for (let i = 0; i < len; i++) { s = (s * 16807) % 2147483647; d[i] = (s / 2147483647) * 2 - 1; }
    const noise = (type: BiquadFilterType, f: number, q: number) => {
      const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), gain = ctx.createGain();
      src.buffer = buf;
      src.loop = true;
      tone.type = type;
      tone.frequency.value = f;
      tone.Q.value = q;
      gain.gain.value = 0;
      src.connect(tone).connect(gain).connect(this.master);
      src.start();
      return { gain, tone };
    };
    this.wind = noise("bandpass", 500, 0.4);
    this.tyre = noise("bandpass", 950, 2.5);
    this.crowd = noise("bandpass", 620, 0.8);
    this.rain = noise("highpass", 3200, 0.3);
    for (let i = 0; i < voices; i++) {
      const a = ctx.createOscillator(), b = ctx.createOscillator(), whine = ctx.createOscillator();
      a.setPeriodicWave(wave);
      b.setPeriodicWave(wave);
      b.detune.value = 9;
      whine.type = "sine";
      const tone = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createStereoPanner(), mix = ctx.createGain(), wg = ctx.createGain();
      tone.type = "lowpass";
      mix.gain.value = 0.5;
      gain.gain.value = 0;
      wg.gain.value = 0;
      a.connect(mix);
      b.connect(mix);
      mix.connect(tone).connect(gain);
      whine.connect(wg).connect(gain);
      gain.connect(pan).connect(this.master);
      for (const o of [a, b, whine]) o.start();
      this.voices.push({ car: -1, a, b, whine, tone, gain, whineGain: wg, pan, gear: 0, cut: 0 });
    }
  }

  get running() { return this.ctx.state === "running"; }
  resume() { return this.ctx.resume(); }

  update(dt: number, motion: { cars: CarState[] }, field: Field, cam: THREE.Camera, onboard: number, o: { on: boolean; rate: number; rain: number; stands: number }) {
    const now = this.ctx.currentTime, T = 0.045;
    this.master.gain.setTargetAtTime(o.on ? this.volume * (o.rate > 2 ? 0.45 : 1) : 0, now, 0.06);
    if (!o.on || dt <= 0) return;
    const v = new THREE.Vector3().copy(cam.position).sub(this.last).divideScalar(dt);
    this.last.copy(cam.position);
    if (v.length() > 150 * Math.max(1, o.rate)) this.camVel.set(0, 0, 0); // a cut, not motion
    else this.camVel.lerp(v.divideScalar(Math.max(1, o.rate)), 0.3);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const near = motion.cars
      .map((c, i) => ({ c, i, d: c.shown && c.d ? field.poses[i].pos.distanceTo(cam.position) : Infinity }))
      .filter((x) => x.d < 500 && x.c.rpm > 500).sort((a, b) => a.d - b.d).slice(0, this.voices.length);
    // a voice keeps its car while that car stays in earshot, so sounds never swap mid-note
    const free = this.voices.filter((w) => !near.some((x) => x.i === w.car));
    for (const x of near) {
      let w = this.voices.find((y) => y.car === x.i);
      if (!w) {
        w = free.pop();
        if (!w) continue;
        w.car = x.i;
        w.gear = x.c.gear;
        w.gain.gain.cancelScheduledValues(now);
        w.gain.gain.setValueAtTime(0, now);
      }
      const { c, i, d } = x, pose = field.poses[i];
      const to = pose.pos.clone().sub(cam.position).normalize();
      const closing = this.camVel.dot(to) - (c.vx * to.x - c.vy * to.z);
      const dop = i === onboard ? 1 : Math.min(1.5, Math.max(0.65, 1 + closing / 343));
      const f = (Math.max(3800, c.rpm) / 120) * dop;
      w.a.frequency.setTargetAtTime(f, now, 0.02);
      w.b.frequency.setTargetAtTime(f * 1.003, now, 0.02);
      w.whine.frequency.setTargetAtTime(f * 26, now, 0.03);
      const th = c.throttle / 100;
      if (c.gear !== w.gear) { w.gear = c.gear; w.cut = 0.05; }
      w.cut = Math.max(0, w.cut - dt);
      const own = i === onboard, level = own ? 0.34 : 0.55 / (1 + (d / 14) ** 1.35);
      w.tone.frequency.setTargetAtTime((900 + 5200 * th + c.rpm * 0.12) * (own ? 0.8 : 1 / (1 + d / 220)), now, T);
      w.gain.gain.setTargetAtTime(level * (0.4 + 0.6 * th) * (w.cut > 0 ? 0.3 : 1), now, w.cut > 0 ? 0.008 : T);
      w.whineGain.gain.setTargetAtTime(0.02 + 0.03 * th, now, T);
      w.pan.pan.setTargetAtTime(own ? 0 : Math.max(-0.85, Math.min(0.85, to.dot(right) * Math.min(1, d / 8))), now, T);
    }
    for (const w of free) { w.gain.gain.setTargetAtTime(0, now, 0.08); w.car = -1; }
    const own = onboard >= 0 ? motion.cars[onboard] : null;
    const speed = own ? Math.hypot(own.vx, own.vy) : Math.min(60, this.camVel.length() * 0.4);
    this.wind.gain.gain.setTargetAtTime((speed / 90) ** 2 * 0.2, now, 0.1);
    this.wind.tone.frequency.setTargetAtTime(300 + speed * 9, now, 0.1);
    const slip = near[0] && near[0].d < 40 ? Math.max(0, Math.abs(near[0].c.latAccel) - 14) / 40 + (near[0].c.brake ? 0.12 : 0) : 0;
    this.tyre.gain.gain.setTargetAtTime(Math.min(0.09, slip * 0.1) * (1 - o.rain), now, 0.08);
    this.crowd.gain.gain.setTargetAtTime(own ? 0 : 0.035 * o.stands, now, 0.4);
    this.rain.gain.gain.setTargetAtTime(0.03 * o.rain, now, 0.4);
  }

  dispose() { void this.ctx.close(); }
}
