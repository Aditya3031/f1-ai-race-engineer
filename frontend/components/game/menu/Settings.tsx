"use client";
/** Graphics, sound and controls. The same panels serve the main menu and the pause menu. */
import { useEffect, useRef, useState } from "react";
import { QUALITY, type QualityName } from "@/components/replay/engine/quality";
import { loadSound, saveSound, type Sound } from "@/lib/game/loud";
import { ACTIONS, defaults, loadMapping, padMap, pads, saveMapping, type Action, type Bind, type Mapping } from "../input";
import { keyName } from "../Ready";
import { Choice, Slide } from "../ui";

export function SoundPanel({ onChange }: { onChange?: (s: Sound) => void }) {
  const [s, set] = useState<Sound>(loadSound), put = (o: Partial<Sound>) => { const n = { ...s, ...o }; set(n); saveSound(n); onChange?.(n); }, pc = (v: number) => (v ? `${Math.round(v * 100)}%` : "Off");
  return (
    <div className="grid max-w-md gap-5">
      <Slide label="Everything" value={s.all} min={0} max={1} step={0.05} show={pc} onChange={(all) => put({ all })} />
      <Slide label="Engines" value={s.engine} min={0} max={1} step={0.05} show={pc} onChange={(engine) => put({ engine })} />
      <Slide label="Tyres, wind, rain, knocks and crowd" value={s.world} min={0} max={1} step={0.05} show={pc} onChange={(world) => put({ world })} />
    </div>
  );
}

const NOTE: Record<QualityName, string> = {
  low: "For laptops without a graphics card.",
  medium: "Soft shadows and reflections, for older or smaller graphics cards.",
  high: "Clouds, light shafts and mirrors on wet roads. Needs a gaming laptop or better.",
  ultra: "The sharpest shadows and reflections. Needs a strong graphics card.",
};
export function GraphicsPanel({ value, onChange }: { value: QualityName; onChange: (q: QualityName) => void }) {
  return (
    <div className="max-w-md">
      <Choice label="Quality" value={value} options={Object.values(QUALITY).map((q) => [q.name, q.label] as const)} onChange={onChange} />
      <p className="mt-3 text-[15px] text-neutral-300">{NOTE[value]} While you drive, the game lowers its sharpness for a moment whenever the picture would otherwise stutter.</p>
    </div>
  );
}

const bindName = (b: Bind | undefined) => (!b ? "—" : "b" in b ? `Button ${b.b}` : `Axis ${b.a}${b.to < b.from ? " −" : " +"}`);
type Wait = { a: Action; from: "keys" | "pad" };

export function ControlsPanel({ onChange }: { onChange?: (m: Mapping) => void }) {
  const [m, set] = useState<Mapping>(loadMapping), [wait, setWait] = useState<Wait | null>(null), [pad, setPad] = useState<{ id: string; standard: boolean } | null>(null), box = useRef<HTMLDivElement>(null);
  const put = (n: Mapping) => { set(n); saveMapping(n); onChange?.(n); };
  useEffect(() => { const t = setInterval(() => { const p = pads()[0]; setPad((o) => (p?.id === o?.id ? o : p ? { id: p.id, standard: p.mapping === "standard" } : null)); }, 400); return () => clearInterval(t); }, []);

  // whatever is pressed next belongs to the action that waits for it
  useEffect(() => {
    if (!wait) return;
    const { a, from } = wait;
    if (from === "keys") {
      const key = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.code !== "Escape" || a === "pause") {
          const keys = structuredClone(m.keys);
          for (const k of Object.keys(keys) as Action[]) keys[k] = keys[k].filter((c) => c !== e.code);
          keys[a] = [e.code, ...keys[a]].slice(0, 2);
          put({ ...m, keys });
        }
        setWait(null);
      };
      window.addEventListener("keydown", key, true);
      return () => window.removeEventListener("keydown", key, true);
    }
    const p0 = pads()[0], rest = p0 ? [...p0.axes] : [], held = new Set(p0?.buttons.flatMap((b, i) => (b.pressed ? [i] : [])));
    let raf = 0;
    const look = () => {
      const p = pads()[0];
      if (!p) { setWait(null); return; }
      let b: Bind | null = null;
      p.buttons.forEach((q, i) => { if (!q.pressed) held.delete(i); else if (!held.has(i)) b ??= { b: i }; });
      // a pedal rests at one end of its axis, a stick or a rim in the middle
      if (!b) p.axes.forEach((v, i) => { const r = rest[i] ?? 0; if (!b && Math.abs(v - r) > 0.55) b = Math.abs(r) > 0.6 ? { a: i, from: r, to: -Math.sign(r) } : { a: i, from: 0, to: Math.sign(v - r) }; });
      if (b) { put({ ...m, pads: { ...m.pads, [p.id]: { ...m.pads[p.id], [a]: b } } }); setTimeout(() => setWait(null), 180); return; }
      raf = requestAnimationFrame(look);
    };
    raf = requestAnimationFrame(look);
    const stop = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopImmediatePropagation(); setWait(null); } };
    window.addEventListener("keydown", stop, true);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("keydown", stop, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wait]);

  const p = pad ? padMap(m, { id: pad.id, mapping: pad.standard ? "standard" : "" } as Gamepad) : null;
  const cell = "w-full px-3 py-1.5 text-left tabular-nums transition-colors hover:bg-white/20 focus-visible:bg-white focus-visible:text-black focus-visible:outline-none";
  return (
    <div ref={box} data-wait={wait ? "" : undefined} className="max-w-3xl">
      <p className="mb-3 text-[15px] text-neutral-300">{pad ? <>{pad.id.replace(/\s*\(.*\)$/, "")} is connected.{!pad.standard && " Browsers do not know the layout of this device, so check steering and pedals first."}</> : "Connect a controller or a steering wheel and press any button on it to set it up here."}</p>
      <table className="w-full border-collapse text-[15px]">
        <thead className="text-left text-[13px] text-neutral-400"><tr><th className="py-1 font-normal">Action</th><th className="w-[34%] pl-3 font-normal">Keys</th>{pad && <th className="w-[28%] pl-3 font-normal">Controller or wheel</th>}</tr></thead>
        <tbody>
          {ACTIONS.map(([a, name]) => (
            <tr key={a} className="border-t border-white/10">
              <td className="py-0.5">{name}</td>
              <td><button type="button" className={cell} onClick={() => setWait({ a, from: "keys" })}>{wait?.a === a && wait.from === "keys" ? <b className="text-signal">Press a key</b> : m.keys[a].map(keyName).join(" or ") || "—"}</button></td>
              {pad && <td><button type="button" className={cell} onClick={() => setWait({ a, from: "pad" })}>{wait?.a === a && wait.from === "pad" ? <b className="text-signal">Press or move it</b> : bindName(p?.[a])}</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-6 grid max-w-md gap-5">
        <Slide label="Steering with the keys" value={m.quick} min={0.7} max={1.4} step={0.05} show={(v) => (v < 0.98 ? "Calmer" : v > 1.02 ? "Quicker" : "Usual")} onChange={(quick) => put({ ...m, quick })} />
        <Slide label="Controller vibration" value={m.shake} min={0} max={1} step={0.05} show={(v) => (v ? `${Math.round(v * 100)}%` : "Off")} onChange={(shake) => put({ ...m, shake })} />
        <Slide label="Stick and wheel response" value={m.curve} min={0.6} max={2.4} step={0.05} show={(v) => (v < 0.95 ? "Quick around the middle" : v > 1.05 ? `Fine around the middle` : "Even")} onChange={(curve) => put({ ...m, curve })} />
        <Slide label="Dead zone" value={m.dead} min={0} max={0.3} step={0.01} show={(v) => `${Math.round(v * 100)}%`} onChange={(dead) => put({ ...m, dead })} />
        <button type="button" onClick={() => put(defaults())} className="justify-self-start bg-white/10 px-4 py-2 text-[15px] hover:bg-white/20">Restore the usual controls</button>
      </div>
    </div>
  );
}
