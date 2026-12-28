"use client";
/** The way online: a name, a championship for two, a lobby, a code. */
import { useEffect, useRef, useState } from "react";
import { circuitFacts } from "@/lib/game/circuits";
import type { Online } from "@/lib/game/online";
import type { Options } from "@/lib/game/options";
import { dropSeason, loadPlayer, loadSeasons, savePlayer } from "@/lib/game/prefs";
import { over, teams, type Length } from "@/lib/game/season";
import { cleanCode, cleanName } from "@/lib/game/talk";
import { TEAMS, racer, teamOf } from "@/lib/game/teams";
import { Big, Choice, Slide } from "../ui";
import { strength } from "../menu/Event";
import { rename } from "./line";

type Part = "duo" | "code" | "open";
const field = "bg-white/10 px-3 py-2.5 font-display text-[24px] font-bold leading-none text-white outline-none placeholder:text-neutral-500 focus:bg-white focus:text-black";

export function Entrance({ online: o, options, code: invited, onBack }: { online: Online | null; options: Options; code: string; onBack: () => void }) {
  const [part, setPart] = useState<Part>(invited ? "code" : "duo"), [name, setName] = useState(() => loadPlayer().name), [code, setCode] = useState(invited), [team, setTeam] = useState(racer(options.driver)!.team), [pace, setPace] = useState(options.strength), [length, setLength] = useState<Length>("short"), [seasons, setSeasons] = useState(loadSeasons), [asked, setAsked] = useState(false);
  const box = useRef<HTMLInputElement>(null), going = seasons.filter((s) => !over(s.season)), on = o?.line === "on";
  useEffect(() => { o?.open(); }, [o]);
  useEffect(() => { if (invited) { setPart("code"); setCode(invited); } }, [invited]);
  // the list of open lobbies stays fresh while it is on the screen
  useEffect(() => {
    if (part !== "open" || !on) return;
    const ask = () => o!.ask({ k: "list" }), id = setInterval(ask, 3000);
    ask();
    return () => clearInterval(id);
  }, [part, on, o]);
  const called = () => {
    const n = cleanName(name);
    if (!n) { setAsked(true); box.current?.focus(); return false; }
    setName(n);
    rename(n);
    return true;
  };
  const go = (f: () => void) => () => { if (on && called()) f(); };
  const o2 = { ...options, mode: options.mode === "trial" ? ("race" as const) : options.mode };
  return (
    <div className="flex h-full flex-col">
      <div className="page-in min-h-0 flex-1 overflow-y-auto px-6 pt-6 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin] sm:px-12 lg:w-[min(760px,56vw)] lg:pt-9">
        <h1 className="font-display text-[clamp(38px,4.4vw,76px)] font-black leading-none">Online</h1>
        {!o ? (
          <p className="mt-6 max-w-md text-[17px] text-neutral-200">Online racing needs the race server, and it is not running on the internet yet. Everything else in the game works without it.</p>
        ) : (
          <>
            <label className="mt-6 block w-fit">
              <span className="mb-1.5 block text-[14px] text-neutral-300">Your name, as the others see it</span>
              <input ref={box} value={name} data-first maxLength={16} placeholder="Name" autoComplete="nickname" spellCheck={false} onChange={(e) => { setName(e.target.value); setAsked(false); savePlayer({ ...loadPlayer(), name: cleanName(e.target.value) }); }} onBlur={() => { const n = cleanName(name); if (n) { setName(n); rename(n); } }} className={`${field} w-[300px]`} />
              {asked && <span role="alert" className="mt-1.5 block text-[15px] text-[#ff9a86]">Type a name first.</span>}
            </label>
            <div className="mt-6"><Choice label="" value={part} options={[["duo", "Championship for two"], ["code", "Race with friends"], ["open", "Open lobbies"]]} onChange={setPart} /></div>
            {part === "duo" && (
              <div className="mt-6 flex flex-col gap-6">
                {going.length > 0 && (
                  <div>
                    <p className="mb-2 text-[14px] text-neutral-300">Go on with</p>
                    <ul className="flex flex-col gap-[2px]">
                      {going.map((f) => { const s = f.season, t = teams(s), k = t.findIndex((x) => x.team === s.team); return (
                        <li key={s.id} className="flex gap-[2px]">
                          <button type="button" disabled={!on} onClick={go(() => o.ask({ k: "create", kind: "duo", open: false, options: o2, file: f }))} className="flex flex-1 items-center gap-3 bg-black/45 px-3 py-2 text-left transition-colors hover:bg-white/20 disabled:opacity-50">
                            <i className="h-9 w-1.5" style={{ background: teamOf(s.team).color }} />
                            <span className="flex-1"><b className="block font-display text-[21px] font-bold leading-none">{s.team}</b><span className="text-[14px] text-neutral-300">{s.people.map((p) => p.name).join(" and ")}. Next: {s.rounds[s.at].title}, {s.at + 1} of {s.rounds.length}</span></span>
                            <span className="font-display text-[22px] font-bold tabular-nums">P{k + 1}, {t[k].points} pts</span>
                          </button>
                          <button type="button" aria-label={`Delete the championship with ${s.team}`} onClick={() => { dropSeason(s.id); setSeasons(loadSeasons()); }} className="bg-black/45 px-3 text-[14px] text-neutral-300 hover:bg-signal hover:text-white">Delete</button>
                        </li>
                      ); })}
                    </ul>
                  </div>
                )}
                <div className="flex flex-col gap-4">
                  <p className="max-w-lg text-[16px] text-neutral-200">You and a friend drive the two cars of one team through six weekends. Practice your own lines, share the strategy, and collect points for the same constructor.</p>
                  <div role="group" aria-label="Team">
                    <p className="mb-1.5 text-[14px] text-neutral-300">Team</p>
                    <div className="grid grid-cols-2 gap-[2px] sm:grid-cols-5">{TEAMS.map((t) => <button key={t.name} type="button" aria-pressed={t.name === team} onClick={() => setTeam(t.name)} className={`flex items-center gap-2 px-2.5 py-2 text-left font-display text-[18px] font-bold leading-none transition-colors ${t.name === team ? "bg-white text-black" : "bg-black/45 hover:bg-white/20"}`}><i className="h-4 w-1" style={{ background: t.color }} />{t.short}</button>)}</div>
                  </div>
                  <div className="grid max-w-xl gap-5 sm:grid-cols-2">
                    <Choice label="Races" value={length} options={[["short", "About 9 min"], ["medium", "18 min"], ["long", "36 min"]]} onChange={setLength} />
                    <Slide label="Pace of the others" value={pace} min={0} max={100} step={5} show={(v) => `${strength(v)}, ${v}`} onChange={setPace} />
                  </div>
                </div>
              </div>
            )}
            {part === "code" && (
              <div className="mt-6 flex flex-col gap-6">
                <form onSubmit={(e) => { e.preventDefault(); go(() => o.ask({ k: "join", code: cleanCode(code) }))(); }}>
                  <label className="block"><span className="mb-1.5 block text-[14px] text-neutral-300">A friend has sent you a code</span>
                    <span className="flex gap-[2px]"><input value={code} maxLength={8} placeholder="Code" autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => setCode(cleanCode(e.target.value))} className={`${field} w-[190px] uppercase tracking-[0.12em]`} /><button type="submit" disabled={!on || code.length < 5} className="bg-white px-5 font-display text-[22px] font-bold text-black disabled:bg-white/25 disabled:text-neutral-400">Join</button></span></label>
                </form>
                <div><p className="mb-2 text-[14px] text-neutral-300">Or open a lobby and send them yours</p>
                  <div className="flex flex-wrap gap-[2px]"><Lobbies title="Two in one team" text="You take the two cars of a team." onClick={go(() => o.ask({ k: "create", kind: "duo", open: false, options: { ...o2, mode: "race" } }))} off={!on} /><Lobbies title="Everybody for themselves" text="Up to twenty people, each in any car." onClick={go(() => o.ask({ k: "create", kind: "open", open: false, options: { ...o2, mode: "race" } }))} off={!on} /></div>
                </div>
              </div>
            )}
            {part === "open" && (
              <div className="mt-6 flex flex-col gap-4">
                {!o.rooms ? <p className="text-neutral-300">Looking for lobbies</p> : !o.rooms.length ? <p className="text-[17px] text-neutral-200">Nobody is waiting at the moment. Open a lobby and others will see it here.</p> : (
                  <ul className="flex flex-col gap-[2px]">
                    {o.rooms.map((r) => <li key={r.code}><button type="button" disabled={!on} onClick={go(() => o.ask({ k: "join", code: r.code }))} className="flex w-full items-center gap-4 bg-black/45 px-3 py-2 text-left transition-colors hover:bg-white/20"><span className="flex-1"><b className="block font-display text-[21px] font-bold leading-none">{circuitFacts(r.circuit).name}</b><span className="text-[14px] text-neutral-300">{r.host}&apos;s lobby, {r.options.mode === "race" ? `${r.options.laps} laps` : r.options.mode}</span></span><span className="font-display text-[22px] font-bold tabular-nums">{r.people} / {r.size}</span></button></li>)}
                  </ul>
                )}
                <div className="flex flex-wrap gap-[2px]"><Lobbies title="Open a lobby for anybody" text="Up to twenty people, each in any car." onClick={go(() => o.ask({ k: "create", kind: "open", open: true, options: { ...o2, mode: "race" } }))} off={!on} /></div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-[2px] px-6 pb-6 pt-4 sm:px-12 lg:pb-9">
        {o && part === "duo" && <Big onClick={go(() => o.ask({ k: "create", kind: "duo", open: false, options: o2, season: { team, strength: pace, length } }))}>Start a championship</Big>}
        <Big quiet onClick={onBack}>Back</Big>
        {o && <p role="status" className="ml-5 text-[15px] text-neutral-300">{on ? "Connected" : o.line === "off" ? <>No connection. <button type="button" className="underline underline-offset-4 hover:text-white" onClick={() => { o.forget(); o.open(); }}>Try again</button></> : "Connecting"}</p>}
      </div>
    </div>
  );
}
const Lobbies = ({ title, text, onClick, off }: { title: string; text: string; onClick: () => void; off: boolean }) => <button type="button" disabled={off} onClick={onClick} className="min-w-[260px] bg-black/45 px-4 py-3 text-left transition-colors hover:bg-white/20 disabled:opacity-50"><b className="block font-display text-[22px] font-bold leading-none">{title}</b><span className="mt-1 block text-[14px] text-neutral-300">{text}</span></button>;
