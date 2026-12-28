"use client";
/** A race online on the screen. The clock never stops here: the server and the others go on whatever this page does. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Audio } from "@/components/replay/engine/audio";
import { QUALITY, type QualityName } from "@/components/replay/engine/quality";
import { loadTrack } from "@/lib/game/load";
import type { Load, Online } from "@/lib/game/online";
import { epochOf, type Options } from "@/lib/game/options";
import { Session } from "@/lib/game/session";
import { LEG_NAME } from "@/lib/game/weekend";
import { GameStage } from "../engine/stage";
import { VIEWS } from "../engine/eye";
import { chosenQuality, Failed, keepQuality, listen, Loading } from "../Game";
import { Hud } from "../hud/Hud";
import { Input, loadMapping } from "../input";
import { Pause } from "../Pause";
import { Results } from "../Results";
import { chosenCar, modelOf, othersOf } from "../own/choice";
import { useLine } from "./line";
import { Linked } from "./linked";

type Screen = "drive" | "menu" | "over";

export default function NetGame({ online, load: race, quality: asked, line, onLine }: { online: Online; load: Load; quality?: QualityName | null; line: Options["line"]; onLine: (l: Options["line"]) => void }) {
  const host = useRef<HTMLDivElement>(null), slot = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState<{ text: string; f: number } | null>({ text: "Loading the circuit", f: 0.08 }), [error, setError] = useState<string | null>(null), [run, setRun] = useState<{ stage: GameStage; play: Linked; input: Input } | null>(null);
  const [screen, setScreen] = useState<Screen>("drive"), [size, setSize] = useState({ w: 1280, h: 720 }), [quality, setQuality] = useState<QualityName | null>(asked ?? null);
  const audio = useRef<Audio | null>(null), now = useRef<Screen>("drive");
  now.current = screen;
  useLine(online);
  const outcome = online.outcome, room = online.room;

  useEffect(() => {
    let stage: GameStage | null = null, input: Input | null = null, play: Linked | null = null, dead = false;
    const el = document.createElement("canvas"), box = host.current!;
    el.className = "block h-full w-full touch-none";
    slot.current!.append(el);
    const fit = () => { stage?.resize(box.clientWidth, box.clientHeight); setSize({ w: box.clientWidth, h: box.clientHeight }); }, seen = new ResizeObserver(fit), say = (text: string, f: number) => !dead && setLoad({ text, f });
    setRun(null);
    say("Loading the circuit", 0.08);
    (async () => {
      const q = quality ?? chosenQuality(), [track, others, own] = await Promise.all([loadTrack(race.setup.circuit), othersOf(online.room?.people.filter((p) => p.id !== online.id) ?? [], q), modelOf(chosenCar(), q).catch((e: Error) => { console.warn(e.message); return null; })]);
      if (dead) return;
      const session = new Session(track, race.setup), f = track.c.file;
      input = new Input(loadMapping());
      play = new Linked(online, session, race.me, input);
      const s = await GameStage.create(el, track, play, QUALITY[q], epochOf(track.facts, race.options.hour, f.lat, f.lon), say, own, [], others);
      if (dead) { s.dispose(); return; }
      stage = s;
      s.guide.mode = line;
      if (race.setup.mode === "race") s.eye.crane = 0;
      fit();
      seen.observe(box);
      play.net.onShift = (x, y, a) => s.rigs[race.me].shift(x, y, a);
      s.onFrame = listen(s, audio, now);
      s.start();
      s.paused = false;
      audio.current ??= new Audio(4);
      void audio.current.resume();
      Object.assign(window, { game: { stage: s, play, session, online } });
      setRun({ stage: s, play, input });
      setLoad({ text: "Waiting for the others", f: 1 });
      online.race = play.net;
      online.ask({ k: "loaded" });
    })().catch((e: Error) => { console.error(e); if (!dead) setError(e.message); });
    return () => { dead = true; seen.disconnect(); play?.dispose(); stage?.dispose(); input?.dispose(); el.remove(); delete (window as { game?: unknown }).game; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality]);
  useEffect(() => () => { audio.current?.dispose(); audio.current = null; }, []);

  const go = useCallback((to: Screen) => {
    if (!run) return;
    run.play.away = to === "menu";
    if (to !== "over") online.ask({ k: "menu", on: to === "menu" });
    setScreen(to);
  }, [run, online]);

  useEffect(() => {
    if (!run) return;
    const { stage, input, play } = run, { session } = play;
    input.onTap = (a) => {
      if (a === "pause") { if (now.current !== "over") go(now.current === "drive" ? "menu" : "drive"); }
      else if (now.current !== "drive") return;
      else if (stage.watching >= 0 && (a === "tyre" || a === "pit")) stage.follow(true);
      else if (a === "view") { const i = VIEWS.findIndex(([v]) => v === stage.eye.view); stage.eye.view = VIEWS[(i + 1) % VIEWS.length][0]; }
      else if (a === "rescue") online.ask({ k: "rescue" });
      else if (a === "pit") online.ask({ k: "pit" });
      else if (a === "tyre") online.ask({ k: "tyre" });
    };
    let ready = false;
    const watch = () => {
      // the first word from the server: everybody is there
      if (!ready && play.net.ready) { ready = true; session.entries.forEach((e, i) => stage.rigs[i].jump(e.car)); setLoad(null); }
      stage.eye.back = input.back;
      if (stage.eye.crane >= 0) {
        if (!ready) stage.eye.crane = 0.5 - 0.5 * Math.cos(performance.now() / 4200);
        else if (session.phase === "grid") stage.eye.crane = Math.min(1, stage.eye.crane + 0.006);
        if (ready && (session.phase !== "grid" || session.t > 2.2)) stage.eye.crane = -1;
      }
      const { me: mine } = stage;
      if (mine.finished && stage.watching < 0 && stage.eye.view !== "tv" && session.t - mine.finished > 1.2) stage.eye.view = "tv";
      // whoever is out, or home early, watches the others
      if ((mine.retired && session.counts && (mine.out || session.t - mine.dead > 7)) || (mine.finished && session.t - mine.finished > 9)) stage.follow(false); else stage.watching = -1;
      if (online.outcome && now.current !== "over" && (!stage.me.finished || session.t - stage.me.finished > 4)) setScreen("over");
    };
    stage.painters.add(watch);
    return () => { input.onTap = null; stage.painters.delete(watch); };
  }, [run, go, online]);
  // a result can also come while nothing is drawn any more
  useEffect(() => { if (outcome) { const id = setTimeout(() => setScreen("over"), 6000); return () => clearTimeout(id); } }, [outcome]);

  const leave = () => { online.ask({ k: "leave" }); online.done(); }, more = room?.season ? !!room.season.rounds[room.season.at] : !!room && room.part > 0, wait = room?.people.filter((p) => !p.loaded && p.here).map((p) => p.name) ?? [];
  return (
    <div ref={host} className="fixed inset-0 select-none overflow-hidden bg-black text-neutral-100">
      <div ref={slot} className="absolute inset-0" />
      {error ? <Failed text={error} onExit={leave} /> : load ? <Loading options={race.options} leg={race.leg} text={load.f === 1 && wait.length ? `Waiting for ${wait.join(" and ")}` : load.text} f={load.f} /> : null}
      {run && !load && screen !== "over" && <Hud stage={run.stage} size={size} online={online} menu={screen === "menu"} />}
      {run && !load && screen === "menu" && (
        <Pause live options={{ ...race.options, line }} quality={run.stage.q.name} view={run.stage.eye.view} onView={(v) => { run.stage.eye.view = v; }}
          onChange={(o) => { if (o.line) { run.stage.guide.mode = o.line; onLine(o.line); } }} onQuality={(q) => { keepQuality(q); setScreen("drive"); setLoad({ text: "Changing the graphics", f: 0.1 }); setQuality(q); }}
          onResume={() => go("drive")} onExit={leave} />
      )}
      {run && screen === "over" && outcome && (
        <Results session={run.play.session} me={race.me} leg={outcome.leg} tape={run.stage.tape} given={outcome.rows} next={more && room?.part ? `On to the ${LEG_NAME[(room.options.format === "sprint" ? (["qualifying", "sprint", "race"] as const) : (["qualifying", "race"] as const))[room.part] ?? "race"].toLowerCase()}` : "Back to the lobby"} onNext={() => online.done()} onExit={leave} exit="Leave" />
      )}
    </div>
  );
}
