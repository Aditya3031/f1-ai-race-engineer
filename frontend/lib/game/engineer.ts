/** The race engineer: turns what happens into the few words a driver needs, one thing at a time. */
import type { Entry, Note, Session, Why } from "./session";
import { NOSE, REAR, WING_L, type Fault } from "./damage";
import { isWet } from "./tyres";

export interface Say { text: string; /** 4 whatever else is being said, 3 now, 2 soon, 1 when there is time */ rank: number; until: number; good?: boolean }
const s1 = (t: number) => Math.abs(t).toFixed(1), s3 = (t: number) => Math.abs(t).toFixed(3);
export const clockText = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;

const REASON: Record<Why, string> = { plan: "", worn: "Those tyres won't last another lap. ", damage: "We need to change that front wing. ", flat: "You have a puncture. ", weather: "These are the wrong tyres for this road. ", rule: "You still have to use a second kind of tyre. ", cheap: "A stop costs less while everybody is slow. " };
const low = (t: string) => t.toLowerCase();
export const CORNER = ["front left", "front right", "rear left", "rear right"];
const GONE: Record<Fault, string> = { wheel: "A wheel is gone.", wing: "The rear wing is gone.", engine: "The engine has gone.", over: "The car can't go on.", fuel: "We're out of fuel.", bent: "The suspension is broken." };
export class Engineer {
  now: Say | null = null;
  private queue: Say[] = [];
  private told = new Map<string, number>();
  private wasBest: number | null = null;
  private planned = false;

  constructor(private session: Session, private me: Entry) {}

  /** Say something, but not the same kind of thing again within `gap` seconds. */
  say(key: string, text: string, rank = 2, gap = 20, good?: boolean) {
    const t = this.session.t;
    if (t - (this.told.get(key) ?? -1e9) < gap) return;
    this.told.set(key, t);
    this.queue.push({ text, rank, until: t + 14, good });
    this.queue.sort((a, b) => b.rank - a.rank);
  }

  hear(n: Note) {
    const { me, session: s } = this, race = s.setup.mode === "race";
    if (n.kind === "go") { this.say("go", "Lights out. Watch the cars around you into turn one.", 3); return; }
    if (n.kind === "flag") { this.say("flag", race ? "Chequered flag is out." : "Time is up. The lap you are on still counts.", race ? 1 : 3); return; }
    if (n.kind === "control") {
      if (me.finished || me.retired) return;
      const lead = s.control.first === me;
      if (n.ending) this.say("control", "The virtual safety car is about to end. Be ready to go.", 3, 1);
      else if (n.flag === "vsc") this.say("control", "Virtual safety car. Slow down and keep the number green. Nobody may pass.", 4, 1);
      else if (n.flag === "sc") this.say("control", lead ? "Safety car. Slow down, it will come out in front of you. Stay behind it." : "Safety car. Slow down, nobody may pass. Then close up to the car ahead.", 4, 1);
      else if (n.flag === "in") this.say("control", lead ? "The safety car comes in at the end of this lap. Then you set the pace." : "The safety car comes in at the end of this lap. Stay close to the car ahead.", 3, 1);
      else if (n.flag === "restart") this.say("control", lead ? "It's gone. You lead them to the line, go when you like." : "The safety car is in. No passing before the finish line.", 4, 1);
      else this.say("control", "Green flag, go go go. DRS works again in a lap.", 4, 1, true);
      return;
    }
    if (n.kind === "swap" && n.car === me.id) { this.say("swap", `You passed ${s.entries[n.other].racer.name} under yellow. Give the place back.`, 4, 3); return; }
    if (n.kind === "dead" && n.car !== me.id && race) { this.say("others", `${s.entries[n.car].racer.name} is out of the race.`, 1, 5); return; }
    if (!("car" in n) || n.car !== me.id) return;
    if (n.kind === "lap") {
      const l = n.lap, was = this.wasBest;
      if (!l.valid) this.say("lap", `${clockText(l.time)}, but that lap doesn't count: track limits.`, 2, 1);
      else if (n.overall && s.entries.length > 1) this.say("lap", `${clockText(l.time)}. Fastest lap of anyone.`, 2, 1, true);
      else if (n.best && was !== null) this.say("lap", `${clockText(l.time)}. Your best, by ${s3(was - l.time)}.`, 2, 1, true);
      else if (was !== null) this.say("lap", `${clockText(l.time)}. ${s3(l.time - was)} off your best.`, 1, 1);
      else this.say("lap", `${clockText(l.time)}. That's the time to beat.`, 2, 1);
      if (n.best) this.wasBest = l.time;
      if (race && s.setup.laps - me.laps === 1) this.say("last", "Last lap.", 3, 60);
    } else if (n.kind === "limits") {
      const k = n.v ?? 0;
      this.say("limits", k % 3 === 2 ? "Black and white flag for track limits. The next one costs five seconds." : k >= 3 ? `Track limits, number ${k}. Keep it inside the white line.` : "Track limits. All four wheels were over the line.", 2, 6);
    } else if (n.kind === "invalid" && !race) this.say("invalid", "All four wheels over the line. This lap won't count.", 2, 6);
    else if (n.kind === "finish" && !race) this.say("finish", me.best ? `That's the session. P${me.pos} with a ${clockText(me.best.time)}.` : "That's the session. No lap of yours counted.", 3, 60, me.pos <= 3);
    else if (n.kind === "finish") this.say("finish", me.pos === 1 ? "You've won it. Brilliant drive." : `P${me.pos} at the flag. Bring it home.`, 3, 60, me.pos <= 3);
    else if (n.kind === "pit") {
      const t = low(n.tyre);
      if (n.state === "called") this.say("pit", `${n.why ? REASON[n.why] : ""}Box this lap for ${t} tyres.${n.why ? " Press T to stay out." : ""}`, 3, 2);
      else if (n.state === "advice") this.say("pit", `${n.why ? REASON[n.why] : ""}I'd stop this lap for ${t} tyres. Press T and we'll be ready.`, 3, 2);
      else if (n.state === "auto") this.say("pit", "Coming in. The car drives itself through the pit lane.", 3, 2);
      else if (n.state === "served") this.say("pit", `${n.v && n.v < 3 ? "Good stop" : "Stop done"}, ${s1(n.v ?? 0)} seconds. New ${t} tyres.`, 2, 2, true);
      else if (n.state === "out") this.say("pit", "Out of the pits, the car is yours. The tyres are new, take care in the first corner.", 3, 2);
      else if (n.state === "cancelled") this.say("pit", "Understood, staying out.", 2, 2);
      else if (n.state === "missed") this.say("pit", "We missed the pit entry. The call stands for the next lap.", 3, 2);
      else if (n.state === "tyre") this.say(`tyre ${n.tyre}`, `${n.tyre[0]}${t.slice(1)} tyres for the next stop.`, 1, 1);
    } else if (n.kind === "burst") this.say("burst", `Puncture, ${CORNER[n.wheel]}. ${race ? "Bring it back slowly and we'll change it." : "Take it easy."}`, 3, 4);
    else if (n.kind === "lost") {
      if (me.dead || n.part >= 16) return;
      if (n.part === REAR) return;
      this.say("wing", n.part === NOSE ? "The nose has come off." : `You've lost the ${n.part === WING_L ? "left" : "right"} side of the front wing. ${race ? "It will push wide in every corner; come in for a new one." : "It will push wide in every corner."}`, 3, 5);
    } else if (n.kind === "dead") {
      // nothing that was still to be said matters any more
      this.queue = [];
      this.say("dead", `${GONE[n.why]} Are you okay? ${s.counts ? "That's it for today." : "We'll put you back on the road."}`, 4, 2);
    } else if (n.kind === "penalty") this.say("penalty", `${n.seconds}-second penalty: ${n.reason.toLowerCase()}.`, 3, 2);
    else if (n.kind === "contact" && (n.v ?? 0) > 3 && !me.dead) {
      const c = me.car, bent = Math.max(...c.bend.map(Math.abs));
      this.say("contact", bent > 0.25 ? "Contact. A wheel is bent, the car will pull to one side." : c.wing < 0.8 ? "Contact. The front wing is damaged." : c.body < 0.8 ? "Contact. The floor is damaged, you'll have less grip." : "Contact. The car looks fine from here.", 2, 8);
    }
  }

  /** Once or twice a second: what the driver cannot see from the car. */
  think() {
    const { me, session: s } = this, c = me.car, t = s.t, race = s.setup.mode === "race";
    if (this.now && t > this.now.until) this.now = null;
    if (!this.now || (this.queue[0]?.rank ?? 0) > this.now.rank) {
      const q = this.queue.shift();
      this.queue = this.queue.filter((x) => x.until > t);
      if (q) { this.now = q; q.until = t + 2.6 + q.text.length * 0.055; }
    }
    if (s.phase !== "run" || me.finished || me.retired) return;
    if (s.control.flag === "green" && race && !me.pilot && t > s.green + 12 && s.control.yellow(c.mid.s)) this.say("yellow", "Yellow flag. Something is in the way here. Slow down and don't pass anybody.", 3, 40);
    if (race && s.lapping(me)) this.say("blue", `Blue flags. ${s.lapping(me)!.racer.name.split(" ").pop()} is behind you, a lap ahead. Let them by on the next straight.`, 3, 30);
    if (c.power < 0.75) this.say("power", "We're losing power. The engine is damaged.", 2, 90);
    const wear = Math.max(...c.wear), hot = Math.max(...c.core), w = s.weather;
    if (wear > 0.72) this.say("worn", `Tyres are nearly gone, ${Math.round(wear * 100)} percent worn.`, 2, 90);
    else if (wear > 0.5) this.say("half", "Tyres past half their life. Look after the rears.", 1, 600);
    if (hot > 122 && !isWet(c.tyre)) this.say("hot", "Tyres are overheating. Ease off through the long corners.", 1, 60);
    if (w.rain > 0.12 && w.wet < 0.3 && !isWet(c.tyre)) this.say("rain", "It's raining. The road is getting slippery.", 3, 120);
    if (w.rain < 0.03 && w.wet > 0.02 && w.lineWater < 0.05 && isWet(c.tyre)) this.say("dry", "The racing line is nearly dry. These tyres will overheat.", 2, 90);
    if (race && !this.planned && t - s.green > 11 && me.plan.length && w.wet < 0.08) {
      this.planned = true;
      const p = me.plan, at = p.slice(0, -1).map((_, k) => p.slice(0, k + 1).reduce((a, b) => a + b.laps, 0));
      this.say("plan", p.length === 1 ? "No stop planned. These tyres will last to the flag." : p.length === 2 ? `Plan: one stop at the end of lap ${at[0]}, for ${low(p[1].tyre)} tyres.` : `Plan: ${p.length - 1} stops, on laps ${at.join(" and ")}. ${p[1].tyre[0]}${low(p[1].tyre).slice(1)} tyres first.`, 1);
    }
    if (race && t - s.green > 25 && !me.pilot && !me.auto) {
      const ahead = s.order[me.pos - 2], behind = s.order[me.pos];
      if (behind && !behind.retired && !behind.pilot && behind.interval < 1 && behind.interval > 0) this.say("behind", `${behind.racer.name.split(" ").pop()} is ${s1(behind.interval)} behind you.`, 1, 45);
      if (ahead && !ahead.finished && !ahead.retired && !ahead.pilot && me.interval < 1.6 && me.interval > 0) this.say("ahead", me.interval < 1 && me.laps >= 1 && w.wet < 0.12 ? `${s1(me.interval)} to ${ahead.racer.name.split(" ").pop()}. You'll have DRS.` : `${ahead.racer.name.split(" ").pop()} is ${s1(me.interval)} ahead.`, 1, 45);
    }
    const flat = [...c.spot].indexOf(Math.max(...c.spot)), rash = Math.max(...c.rash), scar = Math.max(...c.scar);
    if (c.spot[flat] > 0.12) this.say(`flat ${Math.floor(c.spot[flat] * 2.5)}`, c.spot[flat] > 0.6 ? `That ${CORNER[flat]} is badly flat-spotted. You'll feel it all the way; new tyres would cure it.` : `Lock-up. There's a flat spot on the ${CORNER[flat]}. ${flat < 2 && me.car.bias > 0.545 ? `Move the brakes to the rear a little.` : "Easier on the first touch of the brakes."}`, 2, 600);
    else if (scar > 0.2) this.say("blister", "The tyres are blistering. They've been too hot for too long.", 2, 240);
    else if (rash > 0.25) this.say("grain", "The tyres are graining. Drive gently until they are warm inside and it will clean up.", 1, 180);
    if (Math.max(...c.disc) > 1180) this.say("discs", "Brakes are very hot, they'll fade. Lift earlier before the big stops.", 2, 90);
    if (c.cooling > 124) this.say("boils", c.body < 0.8 ? "The engine is overheating, the side pods are damaged. Lift early on the straights to save it." : "Engine temperature is high. Pull out of the car ahead's slipstream and get some air.", 2, 75);
    const pads = Math.max(...c.pad);
    if (pads > 0.85) this.say("pads", "The brakes are nearly worn out. Brake earlier and lift before you brake.", 3, 90);
    else if (pads > 0.65) this.say("rubbed", "Brake wear is getting high. Lift a little earlier for the big stops.", 1, 400);
    if (c.cogs < 0.8) this.say("cogs", c.rear < 0.95 ? "The gearbox took a hit. The gears will go in slowly." : "You're changing down too early, that hurts the gearbox. The gears will go in slowly.", 2, 150);
    const gust = Math.hypot(w.windX, w.windY);
    if (gust > 3.4 && c.speed > 40) this.say("wind", "It's windy today. Watch the arrow under the map: with the wind behind you there is less grip and it takes longer to stop.", 1, 900);
    if (c.fuel < 1.2 && c.fuel > 0) this.say("fuel", "Fuel is critical.", 2, 120);
  }
}
