"use client";
/** The whole game: menus, sessions on this computer, and races online. */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { QualityName } from "@/components/replay/engine/quality";
import type { Online } from "@/lib/game/online";
import type { Options } from "@/lib/game/options";
import { loadOptions, saveOptions } from "@/lib/game/prefs";
import type { Page as MenuPage } from "./menu/Menu";
import { theLine, useLine } from "./online/line";

const dark = () => <div className="fixed inset-0 bg-[#070809]" />;
const Game = dynamic(() => import("./Game"), { ssr: false, loading: dark });
const Menu = dynamic(() => import("./menu/Menu"), { ssr: false, loading: dark });
const NetGame = dynamic(() => import("./online/NetGame"), { ssr: false, loading: dark });

/** `start`: a link that leads straight to a session; `join`: one that leads to somebody's lobby. */
export default function Root({ start, quality, join }: { start: Options | null; quality: QualityName | null; join: string | null }) {
  const [from, setFrom] = useState<MenuPage>(join ? "online" : "home"), [playing, setPlaying] = useState<Options | null>(start), [online, setOnline] = useState<Online | null>(null), [line, setLine] = useState(() => loadOptions().line);
  useLine(online);
  useEffect(() => { if (from === "online" && !online) setOnline(theLine()); }, [from, online]);
  const load = online?.load, onLine = (l: Options["line"]) => { setLine(l); saveOptions({ ...loadOptions(), line: l }); };
  if (online && load) return <NetGame key={`${load.setup.seed} ${load.leg}`} online={online} load={load} quality={quality} line={line} onLine={onLine} />;
  if (playing) return <Game options={playing} quality={quality} onExit={() => setPlaying(null)} />;
  return <Menu page={from} online={online} join={join} line={line} onLine={onLine} onPage={setFrom} onStart={(o, p) => { setFrom(p); setPlaying(o); }} />;
}
