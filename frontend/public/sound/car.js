/**
 * The sound of a hybrid Formula One car, worked out live in the browser's audio thread. There is no recording in it.
 *
 * Motor: a 90 degree V6 with three crank pins fires unevenly, 90 and 150 degrees apart. Every single firing sends a
 * pulse of gas through its bank's pipes, the turbine and the tail pipe, which ring by their length. On top: the rush of
 * the gas, the turbo shaft, the electric motor, the straight-cut gears, cuts at gear changes, crackle off the throttle.
 * The tone was compared with free recordings of V6 turbo cars (see scripts/sound).
 *
 * Road: tyres, kerbs, gravel, grass, wind, rain, crowd, knocks, wheel guns; each from what the wheels are really doing.
 *
 * Plain JavaScript, because the audio thread loads it as it is. The classes also run in Node for measuring.
 */
const TAU = Math.PI * 2;
/** crank angle at which each cylinder fires, as part of the 720 degrees of a full cycle; every second one is on the other bank */
const FIRES = [0, 90, 240, 330, 480, 570].map((a) => a / 720);
/** no two cylinders are quite alike */
const UNEVEN = [1, 0.93, 1.05, 0.97, 0.91, 1.04];
/** teeth of the driven gear pair, chosen: teams do not publish theirs */
const TEETH = [12, 13, 15, 17, 19, 21, 23, 25, 27];
const VOICE = ["rpm", "load", "boost", "motor", "speed", "gear", "far", "face", "own", "gain", "hurt", "late"];
const WORLD = ["speed", "slide", "spin", "kerbL", "kerbR", "gravel", "grass", "thump", "whirl", "scrape", "wet", "rain", "crowd", "guns", "own", "gain", "open"];

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

/** a pipe: what goes in comes back upside down from its open end, a little duller each time */
class Pipe {
  constructor(sr, seconds, back, dull) { this.n = Math.max(2, Math.round(sr * seconds)); this.b = new Float32Array(this.n); this.i = 0; this.back = back; this.dull = dull; this.y = 0; }
  run(x) { const o = this.b[this.i]; this.y += (o - this.y) * this.dull; const v = x - this.y * this.back; this.b[this.i] = v; if (++this.i >= this.n) this.i = 0; return v; }
}
/** a filter that lets one band through: low, band and high come out together */
class Band {
  constructor(sr, f, q) { this.sr = sr; this.lo = this.bp = 0; this.set(f, q); }
  set(f, q) { this.g = Math.tan(Math.PI * Math.min(0.45, f / this.sr)); this.k = 1 / q; this.a = 1 / (1 + this.g * (this.g + this.k)); }
  run(x) { const h = (x - this.lo - (this.g + this.k) * this.bp) * this.a, b = this.g * h + this.bp, l = this.g * b + this.lo; this.bp = this.g * h + b; this.lo = this.g * b + l; this.low = l; this.high = h; return b * this.k; }
}

class Motor {
  constructor(sr) {
    this.sr = sr;
    this.at = Math.abs(rand()); // where in its cycle the engine is
    this.rpm = 4500; this.load = 0; this.boost = 0.3; this.motor = 0; this.speed = 0; this.gear = 1; this.far = 0; this.face = 0; this.own = 0; this.gain = 0; this.hurt = 0;
    this.each = new Float64Array(6).fill(1);
    this.last = new Int32Array(6);
    // pipes of the two banks, then the tail pipe; hot gas carries sound at about 600 m/s
    this.pipe = [new Pipe(sr, 0.00172, 0.52, 0.55), new Pipe(sr, 0.00189, 0.52, 0.55)];
    this.tail = new Pipe(sr, 0.0037, 0.3, 0.42);
    this.muffle = this.muffle2 = 0; this.before = 0;
    this.hot = new Band(sr, 1500, 0.7); this.air = new Band(sr, 900, 1.2); this.box = new Band(sr, 330, 1.4); this.lid = new Band(sr, 9000, 0.7); this.low = new Band(sr, 95, 0.7);
    this.shaft = this.elec = this.mesh = this.final = 0; this.spool = 0.3; this.sway = 0;
    this.beat = 0; this.soft = 0; this.dull = 1 - Math.exp((-TAU * 3600) / sr); this.cut = 0; this.bang = 0; this.off = 9; this.pop = 0; this.crack = 0;
    // the way to the ear: later the further away, which also bends the pitch as it changes
    this.line = new Float32Array(Math.ceil(sr * 1.7)); this.w = 0; this.late = -1; this.dim = 0;
  }
  /** p: the newest values for everything in VOICE; adds to out */
  run(out, p) {
    const n = out.length, sr = this.sr, L = this.line.length, pull = 1 - Math.exp(-1 / (sr * 0.012)), slow = 1 - Math.exp(-n / (sr * 0.05));
    const gear = Math.round(p.gear);
    if (gear !== this.gear) {
      if (gear > this.gear && p.load > 0.3) { this.cut = 0.016; this.bang = 1; } // the spark is cut while the dogs swap, then it all lights again
      else if (gear < this.gear) this.bang = 0.55;
      this.gear = gear;
    }
    this.load += (p.load - this.load) * (1 - Math.exp(-n / (sr * 0.018)));
    this.boost += (p.boost - this.boost) * slow; this.motor += (p.motor - this.motor) * slow; this.speed += (p.speed - this.speed) * slow;
    this.face += (p.face - this.face) * slow; this.own = p.own; this.hurt = p.hurt;
    const want = Math.max(0, p.late);
    if (this.late < 0 || Math.abs(want - this.late) > 0.06) { this.late = want; this.dim = 0; } // another view: start afresh instead of howling
    this.off = this.load > 0.08 ? 0 : this.off + n / sr;
    const own = this.own, load = this.load, push = 0.24 + 0.76 * load * (0.55 + 0.45 * this.boost);
    // gas leaves at the speed of sound while the valve opens: the harder it works the steeper the pulse
    const rise = (15 - 6 * load) / 720, fall = 1 / ((30 + 16 * load) / 720), rough = 0.05 + 0.32 * (1 - load), bypass = 0.12 + 0.4 * this.boost * load;
    const rush = 0.1 + 0.62 * load, crackle = this.off > 0.02 && this.off < 1.6 && this.rpm > 6500 ? (28 * Math.exp(-this.off * 1.6)) / sr : 0;
    this.lid.set(own ? 7800 : Math.max(900, 13500 / (1 + p.far / 70)), 0.7);
    this.hot.set(1500 + 1400 * load, 0.6);
    this.spool += (0.22 + 0.5 * this.boost + (0.28 * this.rpm) / 12500 - this.spool) * slow; // more gas turns it faster
    // on board one hears more gears, intake and turbo; behind the car more exhaust, in front of it less
    const behind = own ? 0.62 : 0.72 + 0.28 * this.face, ahead = own ? 1 : 0.55 - 0.45 * this.face;
    const loud = p.gain, tw = (0.006 + 0.026 * this.boost * this.boost) * ahead, ew = Math.abs(this.motor) * 0.03 * (own ? 1 : 0.35), gw = (0.007 + 0.024 * load) * (own ? 1 : 0.12), fw = own ? 0.006 : 0;
    for (let i = 0; i < n; i++) {
      this.rpm += (p.rpm - this.rpm) * pull;
      const rpm = this.rpm, turn = (rpm / 60 / sr) * (1 + 0.45 * this.beat); // no engine turns perfectly evenly
      this.beat += (rand() - this.beat) * 0.0007;
      this.at += turn / 2; if (this.at >= 1) this.at -= 1;
      if (this.cut > 0) this.cut -= 1 / sr;
      const dead = this.cut > 0, limit = rpm > 12480;
      if (crackle && Math.random() < crackle) this.pop = 0.5 + Math.random();
      let a = 0, b = 0;
      for (let k = 0; k < 6; k++) {
        let f = this.at - FIRES[k]; if (f < 0) f += 1;
        const on = f < 0.36 ? 1 : 0;
        if (on && !this.last[k]) { // this one fires now: how strongly
          let e = UNEVEN[k] * (1 + rough * rand());
          if (dead || (limit && k % 2)) e *= 0.12;
          else if (this.bang > 0 && this.cut <= 0) { e *= 1 + 0.9 * this.bang; this.bang = 0; this.crack = 1; }
          if (this.pop > 0) { e += 1.9 * this.pop; this.crack = Math.max(this.crack, this.pop * 0.8); this.pop = 0; }
          if (this.hurt > 0.05 && Math.random() < this.hurt * 0.35) e *= 0.1; // a sick engine misses beats
          this.each[k] = e;
        }
        this.last[k] = on;
        if (!on) continue;
        const v = (f < rise ? 0.5 - 0.5 * Math.cos((Math.PI * f) / rise) : Math.exp(-(f - rise) * fall)) - (f > 0.2 && f < 0.32 ? 0.05 * Math.sin((Math.PI * (f - 0.2)) / 0.12) : 0);
        if (k & 1) b += v * this.each[k]; else a += v * this.each[k];
      }
      a *= push; b *= push;
      const noise = rand();
      // gas tears at the edges of the pipes: noise that comes and goes with the pulses
      const gas = this.hot.run(noise) * (a + b) * rush;
      const pa = this.pipe[0].run(a), pb = this.pipe[1].run(b), sum = pa + pb;
      this.muffle += (sum - this.muffle) * 0.3; this.muffle2 += (this.muffle - this.muffle2) * 0.42;
      const past = this.muffle2 * (1 - 0.3 * this.boost) + sum * bypass + gas * 0.55;
      const t = this.tail.run(past), jet = t - this.before; this.before = t; // an open end radiates the change of the flow
      let crack = 0;
      if (this.crack > 0.01) { crack = this.hot.high * this.crack * 0.35; this.crack *= 0.9975; }
      let y = (jet * 2.6 + t * 0.12 + gas * 0.3 + crack) * behind;
      // air drawn in through the box over the driver's head
      y += (this.air.run(gas * 0.6 + jet) * 0.5 + this.box.run(a - b) * 0.3) * ahead * (0.25 + 0.75 * load);
      this.sway += (rand() - this.sway) * 0.0004;
      this.shaft += ((36e3 + 80e3 * this.spool) / 60 / sr) * (1 + 0.6 * this.sway); if (this.shaft >= 1) this.shaft -= 1;
      this.elec += turn * 10; this.elec -= this.elec | 0;
      this.mesh += turn * TEETH[Math.max(0, Math.min(8, this.gear))]; this.mesh -= this.mesh | 0;
      this.final += (this.speed * 5.1) / sr; this.final -= this.final | 0;
      const s = Math.sin(TAU * this.shaft), m = Math.sin(TAU * this.mesh), e = Math.sin(TAU * this.elec);
      y += tw * (s + 0.3 * s * s) + ew * (e + 0.45 * Math.sin(2 * TAU * this.elec)) + gw * (m + 0.5 * m * m) * (0.75 + 0.25 * Math.sin(TAU * this.at * 2)) + fw * Math.sin(TAU * this.final) * Math.min(1, this.speed / 40);
      this.low.run(y); y = this.low.high; // nothing useful below 95 Hz comes out of small speakers but mud
      y = Math.tanh(y * (own ? 1.5 : 1.15)) / (own ? 1.35 : 1.1);
      this.lid.run(y); this.soft += (this.lid.low - this.soft) * this.dull; y = this.soft;
      this.line[this.w] = y;
      this.late += (want - this.late) * 0.00035;
      this.dim += (1 - this.dim) * 0.0006;
      let r = this.w - this.late * sr; if (r < 0) r += L;
      const r0 = r | 0, fr = r - r0; if (++this.w >= L) this.w = 0;
      this.gain += (loud - this.gain) * 0.0012;
      out[i] += (this.line[r0] * (1 - fr) + this.line[r0 + 1 >= L ? 0 : r0 + 1] * fr) * this.gain * this.dim;
    }
  }
}

/** what the wheels, the wind and the people make; left and right apart */
class Road {
  constructor(sr) {
    this.sr = sr; this.p = {}; for (const k of WORLD) this.p[k] = 0;
    const b = (f, q) => new Band(sr, f, q);
    this.roll = b(180, 0.6); this.hiss = b(1500, 0.5); this.w1 = b(420, 0.45); this.w2 = b(1500, 0.4); this.scrub = b(820, 3.2); this.scrub2 = b(1650, 4); this.burn = b(560, 1.6); this.stone = b(2300, 1.4); this.stone2 = b(700, 1.5);
    this.turf = b(380, 0.7); this.plank = b(3100, 1.1); this.rainy = b(4200, 0.5); this.spray = b(2600, 0.5); this.boom = b(70, 1.1); this.shell = b(1250, 1.3); this.bits = b(3600, 1.5); this.gun = b(1900, 2); this.kerb = [b(150, 1.1), b(150, 1.1)];
    this.voices = [b(480, 1.5), b(980, 1.8), b(2500, 1.6)]; this.mood = [0.5, 0.5, 0.5]; this.aim = [0.5, 0.5, 0.5];
    this.hum = this.tooth = this.round = this.g1 = this.squeal = 0; this.hit = this.tinkle = 0; this.tick = [0, 0]; this.gust = 0; this.wob = 0;
  }
  strike(hard) { this.hit = Math.min(1.6, Math.max(this.hit, 0.12 + hard / 14)); this.tinkle = Math.max(this.tinkle, Math.min(1, hard / 12)); }
  run(L, R, q) {
    const n = L.length, sr = this.sr, p = this.p, ease = 1 - Math.exp(-n / (sr * 0.03));
    for (const k of WORLD) p[k] += (q[k] - p[k]) * ease;
    const v = p.speed, f = v / 90, on = p.own, dry = 1 - 0.75 * p.wet;
    this.roll.set(120 + v * 2.2, 0.6); this.w1.set(240 + v * 5, 0.45); this.w2.set(700 + v * 22, 0.4);
    this.wob += (rand() - this.wob) * 0.03; this.gust += (rand() - this.gust) * 0.02;
    // rubber that lets go sings by how fast it is dragged, never quite steadily
    this.scrub.set(620 + v * 3.5 + 240 * this.wob, 3.2); this.scrub2.set(1300 + v * 7 + 420 * this.wob, 4);
    for (let k = 0; k < 3; k++) { if (Math.random() < 0.012) this.aim[k] = 0.3 + 0.7 * Math.random(); this.mood[k] += (this.aim[k] - this.mood[k]) * 0.012; }
    const teeth = v / 0.748 / sr, turnA = p.whirl / TAU / sr, slide = p.slide * dry, spin = p.spin * dry;
    for (let i = 0; i < n; i++) {
      const a = rand(), b = rand(), c = rand();
      let m = this.roll.run(a) * 0.17 * Math.min(1, f * 1.5) + this.hiss.run(b) * 0.02 * f;
      const wind = this.w1.run(b) * 0.34 * f * f * (1 + 0.6 * this.gust) + this.w2.run(c) * 0.1 * f * f * f;
      let l = wind, r = wind * 0.8 + this.w2.low * 0.02 * f * f;
      if (slide > 0.004) { this.squeal += (560 + v * 3 + 190 * this.wob) / sr; this.squeal -= this.squeal | 0; const s = this.scrub.run(a) * 0.3 + this.scrub2.run(b) * 0.12; m += slide * (s + 0.05 * Math.sin(TAU * this.squeal + 2.5 * s)); }
      if (spin > 0.004) m += spin * (this.burn.run(c) * 0.32 + this.scrub.run(a) * 0.12);
      // the teeth of a kerb, one after another, the faster the higher
      if (p.kerbL + p.kerbR > 0.01) {
        this.tooth += teeth; if (this.tooth >= 1) { this.tooth -= 1; this.tick[0] = 0.8 + 0.3 * rand(); this.tick[1] = 0.8 + 0.3 * rand(); }
        for (let k = 0; k < 2; k++) this.tick[k] *= 1 - 260 / sr;
        const kl = Math.tanh(this.kerb[0].run(this.tick[0] * (1 + 0.5 * a)) * 1.6) * p.kerbL, kr = Math.tanh(this.kerb[1].run(this.tick[1] * (1 + 0.5 * b)) * 1.6) * p.kerbR;
        l += 0.38 * kl + 0.17 * kr; r += 0.38 * kr + 0.17 * kl;
      }
      if (p.gravel > 0.01) { const s = Math.random() < (p.gravel * (30 + 16 * v)) / sr ? Math.random() * 3.2 : 0; m += this.stone.run(s) * 0.7 * p.gravel + this.stone2.run(s * 1.4 + a * 0.35) * 0.55 * p.gravel; }
      if (p.grass > 0.01) m += this.turf.run(a) * 0.5 * p.grass * Math.min(1, v / 25);
      if (p.thump > 0.01) { this.round += turnA; if (this.round >= 1) { this.round -= 1; this.g1 = 1; } this.g1 *= 1 - 90 / sr; }
      if (p.scrape > 0.01) m += this.plank.run(a) * 0.3 * p.scrape * (0.6 + 0.4 * b);
      const boom = this.boom.run(this.g1 * p.thump * 0.6 + this.hit * (0.7 + 0.5 * a)); m += boom * 0.9;
      this.g1 = p.thump > 0.01 ? this.g1 : 0;
      if (this.hit > 0.002) { m += this.shell.run(a) * this.hit * 0.85; this.hit *= 1 - 11 / sr; }
      if (this.tinkle > 0.004) { m += this.bits.run(Math.random() < 0.006 ? 4 * a : 0) * this.tinkle; this.tinkle *= 1 - 2.2 / sr; }
      if (p.wet > 0.02) m += this.spray.run(c) * 0.17 * p.wet * f;
      if (p.rain > 0.02) { m += this.rainy.run(b) * 0.05 * p.rain; if (on && Math.random() < (p.rain * 90) / sr) this.tinkle = Math.max(this.tinkle, 0.05); }
      if (p.guns > 0.01) { this.hum += (180 + 40 * this.wob) / sr; this.hum -= this.hum | 0; m += p.guns * (this.gun.run(a) * 0.22 + 0.1 * Math.tanh(4 * Math.sin(TAU * this.hum)) + 0.05 * Math.sin(TAU * this.hum * 13)); }
      if (p.crowd > 0.01) { const s = this.voices[0].run(a) * this.mood[0] + this.voices[1].run(b) * this.mood[1] * 0.8 + this.voices[2].run(c) * this.mood[2] * 0.35; l += s * 0.13 * p.crowd; r += (s * 0.7 + this.voices[1].low * 0.12) * 0.13 * p.crowd; }
      L[i] += (l + m) * p.gain; R[i] += (r + m) * p.gain;
    }
  }
}

if (typeof registerProcessor === "function") {
  const k = (name) => ({ name, defaultValue: 0, automationRate: "k-rate" });
  registerProcessor("car", class extends AudioWorkletProcessor {
    static get parameterDescriptors() { return VOICE.map(k); }
    constructor() { super(); this.m = new Motor(sampleRate); this.v = {}; this.live = true; this.port.onmessage = () => { this.live = false; }; }
    process(_, out, p) {
      for (const n of VOICE) this.v[n] = p[n][0];
      const m = this.m; if (m.gain > 1e-5 || this.v.gain > 0) { m.run(out[0][0], this.v); if (this.v.gain === 0 && m.gain < 1e-4) m.gain = 0; }
      return this.live;
    }
  });
  registerProcessor("road", class extends AudioWorkletProcessor {
    static get parameterDescriptors() { return WORLD.map(k); }
    constructor() { super(); this.r = new Road(sampleRate); this.v = {}; this.live = true; this.port.onmessage = (e) => { if (typeof e.data === "number") this.r.strike(e.data); else this.live = false; }; }
    process(_, out, p) { for (const n of WORLD) this.v[n] = p[n][0]; this.r.run(out[0][0], out[0][1], this.v); return this.live; }
  });
} else globalThis.carSound = { Motor, Road, VOICE, WORLD };
