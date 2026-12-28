/** The race engineer: turns what happens into the few words a driver needs, one thing at a time. */
import type { Entry, Note, Session, Why } from "./session";
import { isWet } from "./tyres";

export interface Say { text: string; /** 3 now, 2 soon, 1 when there is time */ rank: number; until: number; good?: boolean }
const s1 = (t: number) => Math.abs(t).toFixed(1), s3 = (t: number) => Math.abs(t).toFixed(3);
export const clockText = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;

const REASON: Record<Why, string> = { plan: "", worn: "Those tyres won't last another lap. ", damage: "We need to change that front wing. ", weather: "These are the wrong tyres for this road. ", rule: "You still have to use a second kind of tyre. " };
const low = (t: string) => t.toLowerCase();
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
      this.say("limits", k >= 3 ? `Track limits, number ${k}. Keep it inside the white line.` : "Track limits. All four wheels were over the line.", 2, 6);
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
    } else if (n.kind === "penalty") this.say("penalty", `${n.seconds}-second penalty: ${n.reason.toLowerCase()}.`, 3, 2);
    else if (n.kind === "contact" && (n.v ?? 0) > 4) this.say("contact", me.car.wing < 0.75 ? "Contact. The front wing is damaged." : "Contact. The car looks fine from here.", 2, 8);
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
    if (s.phase !== "run" || me.finished || me.out) return;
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
      if (behind && !behind.out && !behind.pilot && behind.interval < 1 && behind.interval > 0) this.say("behind", `${behind.racer.name.split(" ").pop()} is ${s1(behind.interval)} behind you.`, 1, 45);
      if (ahead && !ahead.finished && !ahead.pilot && me.interval < 1.6 && me.interval > 0) this.say("ahead", me.interval < 1 && me.laps >= 1 && w.wet < 0.12 ? `${s1(me.interval)} to ${ahead.racer.name.split(" ").pop()}. You'll have DRS.` : `${ahead.racer.name.split(" ").pop()} is ${s1(me.interval)} ahead.`, 1, 45);
    }
    if (c.fuel < 1.2 && c.fuel > 0) this.say("fuel", "Fuel is critical.", 2, 120);
  }
}
