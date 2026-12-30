"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RaceClock, SPEEDS } from "@/lib/replay/clock";
import { ReplayData } from "@/lib/replay/data";
import type { CameraMode } from "@/lib/replay/director";
import { leaderLap, statusAt, towerAt, wetnessAt, type TowerRow } from "@/lib/replay/timing";
import type { TrackStatus } from "@/lib/replay/types";
import { Audio } from "./engine/audio";
import { guessQuality, QUALITY, type QualityName } from "./engine/quality";
import { Stage } from "./engine/stage";
import { About } from "./hud/About";
import { Telemetry } from "./hud/Telemetry";
import { LABEL, Timeline } from "./hud/Timeline";
import { Tower } from "./hud/Tower";
import { TrackMap } from "./hud/TrackMap";

const CAMERAS: [CameraMode, string][] = [
  ["auto", "TV director"], ["broadcast", "Broadcast"], ["trackside", "Trackside"], ["entry", "Corner entry"], ["exit", "Corner exit"], ["battle", "Battle"],
  ["chase", "Chase"], ["tcam", "Onboard"], ["cockpit", "Cockpit"], ["heli", "Helicopter"], ["cinematic", "Cinematic"], ["orbit", "Free look"],
];
const SHOT: Record<string, string> = { tower: "Trackside tower", trackside: "Trackside", entry: "Corner entry", exit: "Corner exit", heli: "Helicopter", chase: "Chase", tcam: "Onboard", cockpit: "Cockpit", rear: "Rear onboard", battle: "Battle", cinematic: "Cinematic", grid: "Grid", orbit: "Free look" };
const STRIP: Partial<Record<TrackStatus, string>> = { YELLOW: "bg-yellow-300 text-black", SC: "bg-amber-400 text-black", VSC: "bg-amber-400 text-black", RED: "bg-red-600 text-white", FINISHED: "bg-white text-black" };

interface Snap { t: number; rows: TowerRow[]; lap: number; status: TrackStatus; msg: string | null; shot: string; why: string; car: number; weather: string; waiting: boolean; fps: number; key: string; jumped: boolean }

export default function ReplayPlayer({ year, round, quality: asked, start }: { year: number; round: number; quality: QualityName | null; start: number | null }) {
  const slot = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState<{ text: string; f: number } | null>({ text: "Loading", f: 0.05 });
  const [error, setError] = useState<string | null>(null);
  const [eng, setEng] = useState<{ stage: Stage; clock: RaceClock; data: ReplayData } | null>(null);
  const [quality, setQuality] = useState<QualityName | null>(asked);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [mode, setMode] = useState<CameraMode>("auto");
  const [focus, setFocus] = useState<number | null>(null);
  const [play, setPlay] = useState({ playing: false, speed: 1 });
  const [sound, setSound] = useState(true);
  const [about, setAbout] = useState(false);
  const [graphics, setGraphics] = useState(true);
  const [idle, setIdle] = useState(false);
  const [spread, setSpread] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [barHeight, setBarHeight] = useState(80);
  const barRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const o = new ResizeObserver(() => setBarHeight(el.offsetHeight));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const audio = useRef<Audio | null>(null);
  const soundOn = useRef(true);
  soundOn.current = sound;
  const keep = useRef<{ t: number; mode: CameraMode; focus: number | null; playing: boolean; speed: number } | null>(null);

  // --- build the scene (again when quality changes, keeping the race time)
  useEffect(() => {
    let stage: Stage | null = null, dead = false;
    const el = document.createElement("canvas");
    el.className = "block h-full w-full touch-none";
    slot.current!.append(el); // each build gets a fresh canvas and GPU context
    const box = host.current!;
    const fit = () => { stage?.resize(box.clientWidth, box.clientHeight); setNarrow(box.clientWidth < 720 || box.clientHeight < 460); };
    const seen = new ResizeObserver(fit);
    setEng(null);
    setError(null);
    (async () => {
      let q = quality;
      if (!q) {
        const gl = document.createElement("canvas").getContext("webgl2");
        if (!gl) throw new Error("This browser cannot show 3D graphics (WebGL 2 is missing or turned off).");
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        q = guessQuality(info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        if (!dead) setQuality(q);
        return; // this effect runs again with the choice made
      }
      const data = await ReplayData.load(year, round, (text) => !dead && setLoad({ text, f: 0.15 }));
      if (dead) return;
      const clock = new RaceClock(data.manifest.t_min, data.manifest.t_max);
      const k = keep.current;
      const t0 = k?.t ?? start ?? Math.max(data.manifest.t_min, -9);
      await data.ensure(t0);
      clock.seek(t0);
      const s = await Stage.create(el, data, clock, QUALITY[q], (text, f) => !dead && setLoad({ text, f }));
      if (dead) return s.dispose();
      stage = s;
      fit();
      seen.observe(box);
      if (k) { s.director.mode = k.mode; s.director.focus = k.focus; }
      s.onFrame = eachFrame(s, data, clock, audio, soundOn);
      s.start();
      clock.set({ playing: k?.playing ?? true, speed: k?.speed ?? 1 });
      setPlay({ playing: clock.playing, speed: clock.speed });
      Object.assign(window, { replay: { stage: s, clock, data } });
      setEng({ stage: s, clock, data });
      setLoad(null);
    })().catch((e: Error) => { console.error(e); if (!dead) setError(e.message); });
    return () => { dead = true; seen.disconnect(); stage?.dispose(); el.remove(); delete (window as { replay?: unknown }).replay; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, round, quality]);

  // --- graphics refresh four times a second, and only when something changed
  useEffect(() => {
    if (!eng) return;
    const { stage, clock, data } = eng, m = data.manifest;
    const off = clock.subscribe(() => setPlay({ playing: clock.playing, speed: clock.speed }));
    let last = "", at = 0, lastT = -1e9;
    stage.onTick = (t) => {
      const now = performance.now();
      if (now - at < 230) return;
      at = now;
      const jumped = Math.abs(t - lastT) > 1 + clock.speed;
      lastT = t;
      const rows = towerAt(m, t).map((r) => ({ ...r, lost: !clock.waiting && !stage.motion.byNumber.get(r.d.number)?.ok })), shot = stage.cameras.shot;
      const msg = [...m.messages].reverse().find((x) => x.t <= t && t - x.t < 9 && x.text && x.category !== "SessionStatus");
      const w = m.weather.reduce((b, r) => (r[0] <= t ? r : b), m.weather[0]);
      const wet = wetnessAt(m, t);
      const key = rows.map((r) => `${r.d.number}${r.interval}${r.gap}${r.pit}${r.lost}${r.out}${r.compound}${r.finished}${r.lap}`).join() + shot?.t0 + msg?.t + statusAt(m, t) + clock.waiting + Math.round(stage.stats.fps / 5);
      if (key === last) return;
      last = key;
      setSnap({ t, rows, lap: leaderLap(m, t), status: statusAt(m, t), msg: msg?.text ?? null, shot: shot ? SHOT[shot.kind] : "", why: shot?.why ?? "", car: shot?.car ?? 0, weather: w ? `${wet.rain > 0.3 ? "Rain" : wet.wet > 0.25 ? "Wet track" : "Dry"} · air ${Math.round(w[1])}° · track ${Math.round(w[2])}°` : "", waiting: clock.waiting, fps: stage.stats.fps, key, jumped });
    };
    return () => { off(); stage.onTick = null; };
  }, [eng]);

  useEffect(() => {
    if (!eng) return;
    eng.stage.director.mode = mode;
    eng.stage.director.focus = focus;
    eng.stage.motion.illustrate = spread;
  }, [eng, mode, focus, spread]);

  // --- sound needs a click before browsers allow it
  const wake = useCallback(() => {
    if (!audio.current) audio.current = new Audio(4);
    void audio.current.resume();
  }, []);
  useEffect(() => () => { audio.current?.dispose(); audio.current = null; }, []);

  const changeQuality = (q: QualityName) => {
    if (eng) keep.current = { t: eng.clock.t, mode, focus, playing: eng.clock.playing, speed: eng.clock.speed };
    setLoad({ text: "Changing quality", f: 0.1 });
    setQuality(q);
  };
  const toggle = useCallback(() => eng?.clock.set({ playing: !eng.clock.playing }), [eng]);

  // --- keyboard
  useEffect(() => {
    if (!eng) return;
    const { clock } = eng;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = "1234567890-=".indexOf(e.key);
      if (e.code === "Space") { if ((e.target as HTMLElement).tagName === "BUTTON") (e.target as HTMLElement).blur(); e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") clock.seek(clock.t + (e.shiftKey ? 60 : 10));
      else if (e.key === "ArrowLeft") clock.seek(clock.t - (e.shiftKey ? 60 : 10));
      else if (n >= 0 && CAMERAS[n]) setMode(CAMERAS[n][0]);
      else if (e.key === "h") setGraphics((v) => !v);
      else if (e.key === "m") { wake(); setSound((v) => !v); }
      else if (e.key === "f") full(host.current);
      else if (e.key === "Escape") { setAbout(false); setFocus(null); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [eng, toggle, wake]);

  // --- controls fade while you watch
  useEffect(() => {
    let id = 0;
    const move = () => { setIdle(false); clearTimeout(id); id = window.setTimeout(() => setIdle(true), 3500); };
    move();
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", move);
    return () => { clearTimeout(id); window.removeEventListener("pointermove", move); window.removeEventListener("keydown", move); };
  }, []);

  // --- drag the picture to look around, wheel to move closer
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onDrag = {
    onPointerDown: (e: React.PointerEvent) => { wake(); if (eng) { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, moved: false }; } },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || !eng) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      if (!d.moved && mode !== "orbit") { eng.stage.cameras.startOrbit(); setMode("orbit"); if (focus === null) setFocus(eng.stage.cameras.shot?.car ?? null); }
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      const o = eng.stage.cameras.orbit;
      o.yaw -= dx * 0.006;
      o.pitch = Math.min(1.45, Math.max(0.02, o.pitch + dy * 0.005));
    },
    onPointerUp: () => { drag.current = null; },
    onWheel: (e: React.WheelEvent) => { if (eng && mode === "orbit") { const o = eng.stage.cameras.orbit; o.dist = Math.min(120, Math.max(3.2, o.dist * Math.exp(e.deltaY * 0.001))); } },
  };

  const m = eng?.data.manifest;
  const shown = snap && m ? snap.rows.findIndex((r) => r.d.number === snap.car) : -1;
  const pause = m && snap && m.pauses.find(([a, b]) => snap.t > a + 20 && snap.t < b - 25);
  const speeds = useMemo(() => SPEEDS, []);
  const bar = !idle || !play.playing || about;

  return (
    <div ref={host} className={`fixed inset-0 select-none overflow-hidden bg-black text-neutral-100 ${idle && play.playing ? "cursor-none" : ""}`}>
      <div ref={slot} className="absolute inset-0" {...onDrag} />

      {error ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-[#0b0c0f] p-6">
          <div className="max-w-md"><h1 className="font-display text-3xl font-bold">This replay could not start</h1><p className="mt-2 text-neutral-400">{error}</p><Link href="/replay" className="mt-5 inline-block bg-white px-4 py-2 font-semibold text-black">Choose another race</Link></div>
        </div>
      ) : load ? (
        <div className="absolute inset-0 z-40 flex flex-col justify-end bg-[#0b0c0f] p-8 sm:p-14">
          <p className="font-display text-4xl font-black sm:text-6xl">{year}</p>
          <p className="mt-1 text-neutral-400" role="status">{load.text}</p>
          <div className="mt-4 h-1 w-full max-w-md bg-white/15"><div className="h-full origin-left bg-signal transition-transform duration-300" style={{ transform: `scaleX(${load.f})` }} /></div>
        </div>
      ) : null}

      {eng && m && snap && graphics && (
        <>
          <div className="absolute left-3 top-3 w-[212px] sm:left-5 sm:top-5">
            <div className="bg-black/75 px-2.5 py-1.5">
              <div className="truncate text-[12px] text-neutral-300">{m.event_name} {m.year}</div>
              <div className="font-display text-2xl font-black leading-tight">LAP {snap.lap}<span className="text-neutral-400"> / {m.total_laps}</span></div>
            </div>
            {STRIP[snap.status] && <div className={`px-2.5 py-0.5 font-display text-[15px] font-bold ${STRIP[snap.status]}`}>{LABEL[snap.status]}</div>}
            <Tower rows={snap.rows} focus={focus} onPick={(n) => { setFocus(focus === n ? null : n); }} compact={narrow} instant={snap.jumped} />
          </div>

          <div className="absolute right-3 top-3 flex flex-col items-end gap-2 sm:right-5 sm:top-5">
            {!narrow && <TrackMap stage={eng.stage} car={snap.car} />}
            <div className="bg-black/60 px-2 py-0.5 text-[12px] text-neutral-200">{snap.weather}</div>
            {snap.msg && !narrow && <div className="w-[300px] bg-black/75 px-3 py-2 text-[13px] leading-snug"><span className="text-neutral-400">Race control</span><br />{snap.msg}</div>}
          </div>

          <div className="absolute left-3 transition-[bottom] duration-300 sm:left-auto sm:right-5" style={{ bottom: bar ? barHeight : 20 }}>
            <div className="mb-1 flex items-baseline gap-2 text-[13px]"><span className="bg-black/60 px-2 py-0.5 text-white">{snap.why}</span><span className="text-neutral-200 [text-shadow:0_1px_3px_#000]">{snap.shot}</span></div>
            {shown >= 0 && !narrow && <Telemetry stage={eng.stage} d={snap.rows[shown].d} pos={shown + 1} t={snap.t} />}
          </div>
        </>
      )}
      {snap?.waiting && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 bg-black/75 px-3 py-1.5 text-sm" role="status">{eng?.data.failed ? "Lost connection. Retrying…" : "Loading this part of the race…"}</div>}
      {pause && eng && <button onClick={() => eng.clock.seek(pause[1] - 20)} style={{ bottom: barHeight + 24 }} className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap bg-white px-4 py-2 font-semibold text-black">Skip the stoppage ({Math.round((pause[1] - snap.t) / 60)} min)</button>}

      {eng && m && (
        <div ref={barRef} className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 to-transparent px-3 pb-3 pt-6 transition-opacity duration-300 sm:px-5 ${bar ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          <Timeline m={m} clock={eng.clock} stage={eng.stage} />
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
            <Btn onClick={() => { wake(); toggle(); }} label={play.playing ? "Pause" : "Play"} strong>{play.playing ? "Pause" : "Play"}</Btn>
            <Btn onClick={() => eng.clock.seek(eng.clock.t - 10)} label="Back 10 seconds">−10 s</Btn>
            <Btn onClick={() => eng.clock.seek(eng.clock.t + 10)} label="Forward 10 seconds">+10 s</Btn>
            <Pick label="Speed" value={String(play.speed)} onChange={(v) => eng.clock.set({ speed: Number(v) })} options={speeds.map((s) => [String(s), `${s}×`])} />
            <Pick label="Camera" value={mode} onChange={(v) => setMode(v as CameraMode)} options={CAMERAS} />
            <Pick label="Follow" value={focus === null ? "" : String(focus)} onChange={(v) => setFocus(v ? Number(v) : null)} options={[["", "The action"], ...m.drivers.map((d) => [String(d.number), d.name] as [string, string])]} />
            <span className="ml-auto" />
            {!narrow && <span className="tabular-nums text-neutral-400" title="Frames drawn per second">{Math.round(Math.min(999, snap?.fps ?? 0))} fps</span>}
            <Pick label="Quality" value={quality ?? "high"} onChange={(v) => changeQuality(v as QualityName)} options={Object.values(QUALITY).map((q) => [q.name, q.label])} />
            <Btn onClick={() => { wake(); setSound(!sound); }} label={sound ? "Turn sound off" : "Turn sound on"}>{sound ? "Sound on" : "Sound off"}</Btn>
            <Btn onClick={() => setGraphics(!graphics)} label="Show or hide graphics">{graphics ? "Hide graphics" : "Show graphics"}</Btn>
            <Btn onClick={() => setAbout(true)} label="What is real in this replay">What is real?</Btn>
            <Btn onClick={() => full(host.current)} label="Full screen">Full screen</Btn>
            <Link href="/replay" className="px-2 py-1.5 text-neutral-300 hover:text-white">All races</Link>
          </div>
        </div>
      )}
      {about && eng && m && <About m={m} c={eng.data.circuit} illustrate={spread} onIllustrate={setSpread} onClose={() => setAbout(false)} />}
    </div>
  );
}

/** Made outside the component: a closure made inside would keep the previous scene in memory after a rebuild. */
function eachFrame(s: Stage, data: ReplayData, clock: RaceClock, audio: { current: Audio | null }, soundOn: { current: boolean }) {
  return (dt: number, dtRace: number) => {
    for (const p of s.painters) p();
    const a = audio.current;
    if (!a) return;
    const w = wetnessAt(data.manifest, clock.t);
    a.update(Math.min(dt, 0.1), s.motion, s.field, s.cameras.camera, s.cameras.onboard, { on: soundOn.current && clock.playing && !clock.waiting && dtRace > 0, rate: clock.speed, rain: w.rain, stands: s.nearStands(), inside: s.inTunnel(s.motion.cars[s.cameras.onboard]) });
  };
}

const full = (el: HTMLElement | null) => void (document.fullscreenElement ? document.exitFullscreen() : el?.requestFullscreen?.())?.catch?.(() => {});

const Btn = ({ onClick, label, strong, children }: { onClick: () => void; label: string; strong?: boolean; children: React.ReactNode }) => (
  <button onClick={onClick} aria-label={label} className={`whitespace-nowrap px-2.5 py-1.5 ${strong ? "min-w-[64px] bg-white font-semibold text-black hover:bg-neutral-200" : "text-neutral-200 hover:bg-white/15 hover:text-white"}`}>{children}</button>
);
const Pick = ({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) => (
  <label className="flex items-center gap-1 text-neutral-400"><span className="hidden lg:inline">{label}</span>
    <select aria-label={label} value={value} onChange={(e) => { onChange(e.target.value); e.target.blur(); }} className="max-w-[150px] bg-white/10 px-2 py-1.5 text-neutral-100 hover:bg-white/20 [&>option]:bg-neutral-900">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  </label>
);
