"use client";
/** The game's front: one studio with the car in it, and every page laid over that. */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { QualityName } from "@/components/replay/engine/quality";
import type { Options } from "@/lib/game/options";
import { loadOptions, loadPlayer, saveOptions } from "@/lib/game/prefs";
import { racer, teamOf } from "@/lib/game/teams";
import type { Online } from "@/lib/game/online";
import { chosenQuality, keepQuality } from "../Game";
import { Big, Choice } from "../ui";
import { Event, Photo, photoOf } from "./Event";
import { Garage, type Shelf } from "./Garage";
import { useNav } from "./nav";
import { ControlsPanel, GraphicsPanel, SoundPanel } from "./Settings";
import { Showroom, type SpotName } from "./showroom";
import { Entrance } from "../online/Entrance";
import { Lobby } from "../online/Lobby";
import { useLine } from "../online/line";
import { Cars } from "../own/Cars";
import { builtHere, type Built } from "../own/built";
import { addCar, chooseCar, chosenCar, modelOf, removeCar, turnCar, type Chosen } from "../own/choice";
import { keptCars, type Kept } from "../own/store";

export type Page = "home" | "event" | "garage" | "settings" | "online";
type Tab = "controls" | "graphics" | "sound";

interface Props { page?: Page; online: Online | null; join: string | null; line: Options["line"]; onLine: (l: Options["line"]) => void; onPage: (p: Page) => void; onStart: (o: Options, from: Page) => void }
export default function Menu({ page: from = "home", online, join, line, onLine, onPage, onStart }: Props) {
  const [page, setPage] = useState<Page>(from), [o, setO] = useState<Options>(loadOptions), [tab, setTab] = useState<Tab>("controls");
  const [quality, setQuality] = useState<QualityName>("medium"), [spot, setSpot] = useState<SpotName>("team"), [flap, setFlap] = useState(false), [trouble, setTrouble] = useState<string | null>(null);
  const [shelf, setShelf] = useState<Shelf>("driver"), [car, setCar] = useState<Chosen>(chosenCar), [kept, setKept] = useState<Kept[]>([]), [built, setBuilt] = useState<Built[]>([]), [busy, setBusy] = useState(false);
  const slot = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null), room = useRef<Showroom | null>(null), grip = useRef<{ x: number; y: number } | null>(null);
  const me = racer(o.driver)!, team = teamOf(me.team);

  const change = useCallback((n: Partial<Options>) => setO((v) => { const w = { ...v, ...n }; saveOptions(w); return w; }), []);
  const back = useCallback(() => setPage("home"), []);
  useLine(online);
  const lobby = page === "online" ? online?.room ?? null : null;
  useEffect(() => { onPage(page); }, [page, onPage]);
  // a link with a code in it: into that lobby as soon as the line is open, once
  const invited = useRef(join);
  useEffect(() => { if (online && online.line === "on" && invited.current && !online.room) { const code = invited.current; invited.current = null; if (loadPlayer().name) online.ask({ k: "join", code }); else setCode(code); } });
  const [code, setCode] = useState<string | null>(null);
  // out of a lobby only with the button there, not by a stray press
  useNav(root, page === "home" || lobby ? null : back);

  useEffect(() => {
    let s: Showroom | null = null;
    // a canvas cannot be used again once its picture has been closed, so every opening gets its own
    const el = document.createElement("canvas");
    el.className = "block h-full w-full";
    slot.current!.append(el);
    try {
      const q = chosenQuality();
      setQuality(q);
      s = room.current = new Showroom(el, q);
    } catch (e) { setTrouble((e as Error).message); el.remove(); return; }
    const fit = () => s!.resize(el.clientWidth, el.clientHeight), seen = new ResizeObserver(fit);
    fit();
    seen.observe(el);
    const q = chosenQuality();
    void builtHere().then(setBuilt);
    void keptCars().then(setKept).catch(() => {});
    s.open(racer(o.driver)!, modelOf(car, q).catch((e: Error) => { setTrouble(e.message); return null; })).catch((e: Error) => setTrouble(e.message));
    return () => { seen.disconnect(); s!.dispose(); el.remove(); room.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the car stands beside the text, or above it on a tall screen
  useEffect(() => {
    const s = room.current;
    if (!s) return;
    const tall = innerWidth < innerHeight || innerWidth < 1024;
    s.go(page === "garage" ? spot : "home", tall ? 0 : page === "garage" || page === "online" ? 0.19 : 0.17, tall ? 0.2 : -0.02);
  }, [page, spot]);
  useEffect(() => { if (room.current) room.current.flap = flap; }, [flap]);
  const first = useRef(true);
  const roll = useCallback(async (driver: number, c: Chosen) => {
    setBusy(true);
    try { const m = await modelOf(c, chosenQuality()); await room.current?.show(racer(driver)!, m); setTrouble(null); }
    catch (e) { setTrouble((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { if (first.current) { first.current = false; return; } void roll(o.driver, car); }, [o.driver, car, roll]);
  const choose = (c: Chosen) => { chooseCar(c); setCar(c); };
  const cars = {
    onOpen: async (f: File) => { setBusy(true); setTrouble(null); try { const k = await addCar(f, chosenQuality()); setKept(await keptCars()); choose(k.id); } catch (e) { setTrouble((e as Error).message); setBusy(false); } },
    onTurn: async (id: string) => { await turnCar(id); await roll(o.driver, id); },
    onRemove: async (id: string) => { choose("team"); await removeCar(id); setKept(await keptCars()); },
  };
  // a page that has just opened can be steered with keys at once
  useEffect(() => { const e = root.current?.querySelector<HTMLElement>(page === "home" ? `[data-page="${last.current}"]` : "[data-first]"); e?.focus({ preventScroll: true }); last.current = page === "home" ? last.current : page; }, [page]);
  const last = useRef<string>("race");

  const drag = {
    onPointerDown: (e: PointerEvent) => { grip.current = { x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture(e.pointerId); },
    onPointerMove: (e: PointerEvent) => { if (!grip.current) return; room.current?.drag(e.clientX - grip.current.x, e.clientY - grip.current.y); grip.current = { x: e.clientX, y: e.clientY }; },
    onPointerUp: () => { grip.current = null; }, onPointerCancel: () => { grip.current = null; },
  };
  const open = (mode: Options["mode"], id: string) => () => { last.current = id; change({ mode }); setPage("event"); };
  const items = useMemo<{ id: string; name: string; line: string; go?: () => void; href?: string }[]>(() => [
    { id: "race", name: "Grand Prix", line: "Race the field, from three laps to the full distance.", go: open("race", "race") },
    { id: "trial", name: "Practice", line: "Time trial, free practice and qualifying.", go: open(o.mode === "race" ? "trial" : o.mode, "trial") },
    { id: "online", name: "Online", line: "Share a team with a friend, or race other people.", go: () => { last.current = "online"; setPage("online"); } },
    { id: "garage", name: "Garage", line: "Choose the team and the driver, and look at the car.", go: () => { last.current = "garage"; setPage("garage"); } },
    { id: "replay", name: "Race replays", line: "Real Grands Prix, rebuilt in 3D from the cars' recorded positions.", href: "/replay" },
    { id: "settings", name: "Settings", line: "Controls, graphics and sound.", go: () => { last.current = "settings"; setPage("settings"); } },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [o.mode]);

  return (
    <main className="fixed inset-0 select-none overflow-hidden bg-[#070809] text-neutral-100" style={{ "--team": team.color } as React.CSSProperties}>
      <div ref={slot} aria-hidden {...(page === "garage" || page === "home" ? drag : {})} className={`absolute inset-0 h-full w-full touch-none ${page === "garage" ? "cursor-grab active:cursor-grabbing" : ""}`} />
      {(page === "event" || lobby) && <Photo src={photoOf(lobby?.options ?? o)} />}
      <div className={`pointer-events-none absolute inset-0 ${lobby?.season ? "bg-[linear-gradient(90deg,rgba(7,8,9,.94)_0%,rgba(7,8,9,.86)_34%,rgba(7,8,9,.74)_100%)]" : page === "event" || lobby ? "bg-[linear-gradient(90deg,rgba(7,8,9,.94)_0%,rgba(7,8,9,.86)_30%,rgba(7,8,9,.28)_62%,rgba(7,8,9,.35)_100%),linear-gradient(0deg,rgba(7,8,9,.75)_0%,transparent_26%)]" : page === "settings" ? "bg-[#070809]/85" : "bg-gradient-to-t from-[#070809] via-[#070809]/40 to-transparent lg:bg-[linear-gradient(90deg,rgba(7,8,9,.92)_0%,rgba(7,8,9,.62)_34%,transparent_62%)]"}`} />
      <div ref={root} className={`pointer-events-none relative h-full [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto ${page === "event" || page === "settings" || page === "online" ? "!pointer-events-auto" : ""}`}>
        {page === "home" && <Home items={items} last={last.current} me={me} team={team.name} onSeat={() => { last.current = "garage"; setPage("garage"); }} />}
        {page === "event" && <Event value={o} onChange={change} onStart={() => onStart(o, "event")} onBack={back} />}
        {page === "online" && (lobby && online ? <Lobby online={online} room={lobby} line={line} onLine={onLine} onLeave={() => online.ask({ k: "leave" })} /> : <Entrance online={online} options={o} code={code ?? ""} onBack={back} />)}
        {page === "garage" && <Garage driver={o.driver} spot={spot} flap={flap} shelf={shelf} own={car !== "team"} onShelf={setShelf} onDriver={(driver) => change({ driver })} onSpot={setSpot} onFlap={setFlap} onBack={back}><Cars chosen={car} built={built} kept={kept} busy={busy} onChoose={choose} {...cars} /></Garage>}
        {page === "settings" && (
          <div className="flex h-full flex-col">
            <div className="page-in min-h-0 flex-1 overflow-y-auto px-6 pt-6 sm:px-12 lg:pt-9">
              <h1 className="font-display text-[clamp(38px,4.4vw,76px)] font-black leading-none">Settings</h1>
              <div className="mb-7 mt-5"><Choice label="" value={tab} options={[["controls", "Controls"], ["graphics", "Graphics"], ["sound", "Sound"]]} onChange={setTab} /></div>
              {tab === "controls" ? <ControlsPanel /> : tab === "graphics" ? <GraphicsPanel value={quality} onChange={(q) => { setQuality(q); keepQuality(q); }} /> : <SoundPanel />}
            </div>
            <div className="px-6 pb-6 pt-4 sm:px-12 lg:pb-9"><Big onClick={back}>Back</Big></div>
          </div>
        )}
      </div>
      {trouble && <p role="alert" className="absolute bottom-4 right-4 max-w-sm bg-signal px-4 py-3 text-[15px]">{trouble}</p>}
      {page === "online" && online?.trouble && <button type="button" role="alert" onClick={() => online.forget()} className="absolute bottom-6 right-6 max-w-sm bg-signal px-4 py-3 text-left text-[16px]">{online.trouble}<span className="ml-3 underline underline-offset-4">Close</span></button>}
    </main>
  );
}

function Home({ items, last, me, team, onSeat }: { items: { id: string; name: string; line: string; go?: () => void; href?: string }[]; last: string; me: { number: number; name: string }; team: string; onSeat: () => void }) {
  const [at, setAt] = useState(last), line = items.find((i) => i.id === at)?.line;
  const look = (on: boolean) => `block w-full px-[0.28em] py-[0.05em] text-left font-display text-[clamp(38px,8.6vh,92px)] font-black leading-[0.98] outline-none transition-[background-color,color,padding] duration-150 ${on ? "bg-white pl-[0.5em] text-black" : "text-white"}`;
  const hear = (id: string) => ({ "data-page": id, onFocus: () => setAt(id), onMouseEnter: (e: { currentTarget: HTMLElement }) => e.currentTarget.focus({ preventScroll: true }) });
  return (
    <div className="flex h-full flex-col justify-end lg:justify-between">
      <Link href="/" className="hidden px-12 pt-9 font-display text-[22px] font-bold leading-none text-white hover:text-signal lg:block" tabIndex={-1}>Pit Wall</Link>
      <nav aria-label="Main menu" className="page-in w-full px-3 sm:px-9 lg:w-[min(600px,44vw)]">
        {items.map((i): ReactNode => i.href ? <Link key={i.id} href={i.href} {...hear(i.id)} className={look(at === i.id)}>{i.name}</Link> : <button key={i.id} type="button" onClick={i.go} {...hear(i.id)} className={look(at === i.id)}>{i.name}</button>)}
        <p className="mt-4 min-h-[3em] max-w-[420px] px-3 text-[clamp(16px,1.9vh,20px)] text-neutral-200" aria-live="polite">{line}</p>
      </nav>
      <button type="button" onClick={onSeat} className="group mx-3 mb-6 flex w-fit items-center gap-4 px-3 py-1 text-left outline-none focus-visible:bg-white focus-visible:text-black sm:mx-9 lg:mb-9">
        <span className="font-display text-[clamp(44px,7vh,72px)] font-black italic leading-none" style={{ color: "var(--team)" }}>{me.number}</span>
        <span><b className="block font-display text-[26px] font-bold leading-none">{me.name}</b><span className="mt-1 block text-[15px] opacity-80">{team}</span></span>
      </button>
    </div>
  );
}
