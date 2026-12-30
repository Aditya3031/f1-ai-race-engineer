"use client";
/** One session on the screen: loading, the start, driving, pause and the result. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Audio } from "@/components/replay/engine/audio";
import { guessQuality, QUALITY, type QualityName } from "@/components/replay/engine/quality";
import { breathe } from "@/components/replay/engine/world";
import { circuitFacts } from "@/lib/game/circuits";
import { creditsOf } from "@/lib/replay/places";
import { loadTrack } from "@/lib/game/load";
import { assists, epochOf, setupOf, TURNS, type Options } from "@/lib/game/options";
import { loadGhost, pacer, Recorder, saveGhost, type GhostLap } from "@/lib/game/ghost";
import { saveLap } from "@/lib/game/records";
import { Book } from "@/lib/game/highlights";
import { Rewind } from "@/lib/game/rewind";
import { Session } from "@/lib/game/session";
import { classify, LEG_NAME, LEGS, runOut, type Leg, type Row } from "@/lib/game/weekend";
import { looks, type Look } from "./engine/again";
import { GameStage } from "./engine/stage";
import { VIEWS, type View } from "./engine/eye";
import { Hud } from "./hud/Hud";
import { Rerun } from "./hud/Rerun";
import { Input, loadMapping } from "./input";
import { Solo } from "./play";
import { Pause } from "./Pause";
import { Results } from "./Results";
import { Ready } from "./Ready";
import { Photo, photoOf } from "./menu/Event";
import { chosenCar, modelOf } from "./own/choice";

const QKEY = "race.quality";
export function chosenQuality(): QualityName {
  try { const q = localStorage.getItem(QKEY); if (q && q in QUALITY) return q as QualityName; } catch { /* blocked */ }
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) throw new Error("This browser cannot show 3D graphics (WebGL 2 is missing or turned off).");
  const info = gl.getExtension("WEBGL_debug_renderer_info"), q = guessQuality(info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "");
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return q;
}
export const keepQuality = (q: QualityName) => { try { localStorage.setItem(QKEY, q); } catch { /* blocked */ } };

type Screen = "ready" | "drive" | "pause" | "over";

/** `onLeg` is told the result of every part of a weekend, the last one too. */
export default function Game({ options, quality: asked, onExit, onLeg, exit }: { options: Options; quality?: QualityName | null; onExit: () => void; onLeg?: (leg: Leg, rows: Row[]) => void; exit?: string }) {
  const host = useRef<HTMLDivElement>(null), slot = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState<{ text: string; f: number } | null>({ text: "Loading the circuit", f: 0.08 });
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<{ stage: GameStage; solo: Solo; input: Input } | null>(null);
  const [screen, setScreen] = useState<Screen>("ready");
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const [again, setAgain] = useState(0);
  // something is being shown again: the race stands still meanwhile
  const [film, setFilm] = useState(false);
  const [quality, setQuality] = useState<QualityName | null>(asked ?? null);
  const [opt, setOpt] = useState(options);
  // a weekend: which part of it this is, and the order qualifying has given
  const legs = options.mode === "race" ? LEGS[options.format] : null, [part, setPart] = useState(0), leg = legs?.[part] ?? null, grid = useRef<number[] | null>(null);
  const audio = useRef<Audio | null>(null), now = useRef<Screen>("ready");
  now.current = screen;

  // --- build everything; again after a restart or a change of quality
  useEffect(() => {
    let stage: GameStage | null = null, input: Input | null = null, dead = false;
    const el = document.createElement("canvas"), box = host.current!;
    el.className = "block h-full w-full touch-none";
    slot.current!.append(el);
    const fit = () => { stage?.resize(box.clientWidth, box.clientHeight); setSize({ w: box.clientWidth, h: box.clientHeight }); }, seen = new ResizeObserver(fit);
    const say = (text: string, f: number) => !dead && setLoad({ text, f });
    setRun(null);
    setError(null);
    setScreen("ready");
    say("Loading the circuit", 0.08);
    (async () => {
      const q = quality ?? chosenQuality(), [track, own] = await Promise.all([loadTrack(opt.circuit), modelOf(chosenCar(), q).catch((e: Error) => { console.warn(e.message); return null; })]);
      if (dead) return;
      const { setup, me } = setupOf(opt, again * 7919 + Math.floor(Date.now() / 1000) % 100000, leg, grid.current), session = new Session(track, setup);
      input = new Input(loadMapping());
      const solo = new Solo(session, me, input), f = track.c.file, wet = setup.weather.wet > 0.05;
      // a lap to race against
      const chase = setup.mode === "trial" || setup.mode === "practice" ? opt.ghost : "off";
      let ghost: GhostLap | null = null;
      if (chase === "computer") { say("Driving the lap to beat", 0.2); ghost = await pacer(track, setup, opt.driver, breathe); } else if (chase === "best") ghost = loadGhost(track, wet);
      if (dead) return;
      const s = await GameStage.create(el, track, solo, QUALITY[q], epochOf(track.facts, opt.hour, f.lat, f.lon), say, own, chase === "off" ? [] : [ghost?.driver ?? opt.driver, opt.driver]);
      if (dead) { s.dispose(); return; }
      stage = s;
      if (s.ghost) {
        s.ghost.lap = ghost;
        s.ghost.who = chase === "computer" ? "computer" : "you";
        s.recorder = new Recorder(session, session.entries[me], (l, g) => {
          // only laps that count, and only better ones
          const now = session.weather.wet > 0.05, had = s.ghost!.who === "you" && now === wet ? s.ghost!.lap : loadGhost(track, now);
          if (!l.valid || l.n === solo.turnedOn || (had && had.time <= l.time)) return;
          saveGhost(track, now, g);
          if (s.ghost!.who === "you") s.ghost!.lap = g;
        });
      }
      s.guide.mode = opt.line;
      s.rewind = new Rewind(session, TURNS[opt.rewind], s.tape);
      if (s.recorder) s.rewind.also.add(s.recorder);
      s.book = solo.book = new Book(session, me, s.rewind);
      solo.ears.add((n) => s.book!.hear(n));
      if (setup.mode === "race") s.eye.crane = 0;
      fit();
      seen.observe(box);
      solo.ears.add((n) => { if (n.kind === "lap" && n.car === me && n.lap.valid && n.lap.n !== solo.turnedOn) saveLap(opt.circuit, { time: n.lap.time, sectors: n.lap.sectors, driver: opt.driver, tyre: n.lap.tyre, wet: session.weather.wet > 0.05, at: Date.now() }); });
      s.onFrame = listen(s, audio, now);
      s.start();
      Object.assign(window, { game: { stage: s, solo, session } });
      setRun({ stage: s, solo, input });
      setLoad(null);
    })().catch((e: Error) => { console.error(e); if (!dead) setError(e.message); });
    return () => { dead = true; seen.disconnect(); stage?.dispose(); input?.dispose(); el.remove(); delete (window as { game?: unknown }).game; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again, quality]);

  useEffect(() => () => { audio.current?.dispose(); audio.current = null; }, []);

  const go = useCallback((to: Screen) => {
    if (!run) return;
    if (to === "drive") { audio.current ??= new Audio(4); void audio.current.resume(); }
    run.stage.paused = to !== "drive";
    setScreen(to);
  }, [run]);
  const show = useCallback((list: Look[]) => {
    if (!run?.stage.replay(list, () => setFilm(false))) return;
    audio.current ??= new Audio(4);
    void audio.current.resume();
    setFilm(true);
  }, [run]);

  // --- buttons that are not driving, and the course of the session
  useEffect(() => {
    if (!run) return;
    const { stage, input, solo } = run, { session } = solo;
    input.onTap = (a) => {
      if (stage.again) { if (a === "pause") stage.again.stop(); else stage.again.skip(); }
      else if (a === "pause") go(now.current === "drive" ? "pause" : now.current === "pause" ? "drive" : now.current);
      else if (now.current !== "drive" || (stage.way && a !== "view")) return;
      else if (a === "view") { const i = VIEWS.findIndex(([v]) => v === stage.eye.view); stage.eye.view = VIEWS[(i + 1) % VIEWS.length][0]; }
      else if (a === "replay") show(looks([stage.book!.lastCrash() ?? stage.book!.lately(12)], true));
      else if (a === "rescue") { solo.act("rescue"); stage.rigs[solo.me].jump(stage.me.car); }
      else if (a === "pit" || a === "tyre") solo.act(a);
    };
    let home: View | null = null;
    const watch = () => {
      // the picture has the word now; buttons on a pad are only seen when they are asked for
      if (stage.again) { input.poll(0, 0); return; }
      stage.eye.back = input.back;
      if (stage.eye.crane >= 0) {
        // before the start the camera glides over the grid; it is on the car when the lights come on
        if (now.current === "ready") stage.eye.crane = 0.5 - 0.5 * Math.cos(performance.now() / 4200);
        else if (session.phase === "grid") stage.eye.crane = Math.min(1, stage.eye.crane + 0.006);
        if (session.phase !== "grid" || session.t > 2.2) stage.eye.crane = -1;
      }
      if (stage.me.finished && stage.eye.view !== "tv" && session.t - stage.me.finished > 1.2) { home = stage.eye.view; stage.eye.view = "tv"; }
      // the clock has been turned back to before the finish
      if (home && !stage.me.finished) { stage.eye.view = home; home = null; }
      // in qualifying the others are only seconds behind
      const wait = session.setup.mode === "race" ? 7 : 40, { me: mine } = stage, over = (mine.finished && session.t - mine.finished > wait) || (mine.dead && session.counts && session.t - mine.dead > 9) || (mine.out && !mine.dead);
      if (now.current === "drive" && !stage.way && (session.phase === "done" || over)) setScreen("over");
    };
    stage.painters.add(watch);
    const away = () => { if (document.hidden && now.current === "drive") go("pause"); };
    document.addEventListener("visibilitychange", away);
    return () => { input.onTap = null; stage.painters.delete(watch); document.removeEventListener("visibilitychange", away); };
  }, [run, go, show]);

  const change = (o: Partial<Options>) => {
    const n = { ...opt, ...o };
    setOpt(n);
    if (run) { run.stage.guide.mode = n.line; if (o.help || o.fine !== undefined) run.solo.act((run.stage.help = assists(n.help, n.fine))); }
  };
  const following = legs?.[part + 1];
  /** The last cars come home, the result goes into the books, and the next part of the weekend is built. */
  const settle = async () => {
    const { session } = run!.solo;
    run!.stage.paused = true;
    await runOut(session);
    const rows = classify(session, leg);
    if (leg) onLeg?.(leg, rows);
    if (leg === "qualifying") grid.current = rows.map((r) => r.racer);
  };

  return (
    <div ref={host} className="fixed inset-0 select-none overflow-hidden bg-black text-neutral-100">
      <div ref={slot} className="absolute inset-0" />
      {error ? (
        <Failed text={error} onExit={onExit} />
      ) : load ? <Loading options={opt} leg={legs && legs.length > 1 ? legs[part] : null} {...load} /> : null}
      {run && !load && (screen === "drive" || screen === "pause") && <div className={film ? "invisible" : ""}><Hud stage={run.stage} size={size} /></div>}
      {run && film && <Rerun stage={run.stage} back={screen === "over" ? "Back to the result" : screen === "pause" ? "Back to the menu" : "Back to the race"} />}
      {run && !load && screen === "ready" && <Ready options={opt} mode={run.solo.session.setup.mode} laps={run.solo.session.setup.laps} input={run.input} onGo={() => go("drive")} />}
      {run && screen === "pause" && !film && (
        <Pause onReplay={() => show(looks([run.stage.book!.lately(14)], true))} options={opt} quality={run.stage.q.name} view={run.stage.eye.view} onView={(v) => { run.stage.eye.view = v; }} onChange={change}
          onQuality={(q) => { keepQuality(q); setLoad({ text: "Changing the graphics", f: 0.1 }); setQuality(q); }}
          onResume={() => go("drive")} onRestart={() => { setLoad({ text: "Back to the start", f: 0.1 }); setAgain(again + 1); }} onExit={onExit} />
      )}
      {run && screen === "over" && !film && (
        <Results onReel={run.stage.book!.clips.length ? () => show(looks(run.stage.book!.reel(), false)) : undefined} session={run.solo.session} me={run.solo.me} leg={leg} tape={run.stage.tape} next={following ? `On to the ${LEG_NAME[following].toLowerCase()}` : undefined} exit={exit}
          onNext={async () => { await settle(); setLoad({ text: "To the grid", f: 0.1 }); setPart(part + 1); setAgain(again + 1); }}
          again={legs && legs.length > 1 ? "Again" : "Race again"} onAgain={onLeg ? undefined : () => { setLoad({ text: "Back to the start", f: 0.1 }); setAgain(again + 1); }}
          onExit={async () => { if (onLeg && leg && !following) await settle(); onExit(); }} />
      )}
    </div>
  );
}

/** The picture of the place while everything is being built. */
export function Loading({ options: o, leg, text, f }: { options: Options; leg: Leg | null; text: string; f: number }) {
  const c = circuitFacts(o.circuit);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end bg-[#0b0c0f] p-8 sm:p-14 [&>*]:relative">
      <div className="!absolute inset-0 opacity-60"><Photo src={photoOf(o)} /></div>
      <div className="!absolute inset-0 bg-gradient-to-t from-[#070809] via-[#070809]/40 to-transparent" />
      <p className="font-display text-5xl font-black sm:text-7xl">{c.name}</p>
      <p className="mt-1 text-lg text-neutral-300">{c.place}, {c.country}{leg ? `. ${LEG_NAME[leg]}` : ""}</p>
      <p className="mt-6 text-neutral-400" role="status">{text}</p>
      <div className="mt-3 h-1 w-full max-w-md bg-white/15"><div className="h-full origin-left bg-signal transition-transform duration-300" style={{ transform: `scaleX(${f})` }} /></div>
      <p className="mt-6 text-xs text-neutral-500">{creditsOf(o.circuit)}</p>
    </div>
  );
}
export const Failed = ({ text, onExit }: { text: string; onExit: () => void }) => (
  <div className="absolute inset-0 z-40 grid place-items-center bg-[#0b0c0f] p-6">
    <div className="max-w-md"><h1 className="font-display text-3xl font-bold">The session could not start</h1><p className="mt-2 text-neutral-300">{text}</p><button onClick={onExit} className="mt-5 bg-white px-4 py-2 font-semibold text-black">Back to the menu</button></div>
  </div>
);

/** Made outside the component, so a finished session is not kept in memory. */
export function listen(s: GameStage, audio: { current: Audio | null }, now: { current: string }) {
  return (dt: number, moved: boolean) => {
    const w = s.play.session.weather;
    audio.current?.update(Math.min(dt, 0.1), s, s.field, s.camera, s.eye.onboard >= 0 ? s.eye.onboard : -1, { on: moved && (now.current !== "pause" || !!s.again), rate: 1, rain: w.rain, wet: w.wet, stands: s.nearStands(), inside: s.inTunnel(s.cars[s.eye.onboard >= 0 ? s.eye.onboard : s.watching >= 0 ? s.watching : s.play.me]), guns: s.crews.guns() });
    for (const [v, far] of s.hits.splice(0)) audio.current?.knock(v, far);
  };
}
