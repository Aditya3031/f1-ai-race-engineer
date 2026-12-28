"use client";
/** The one connection to the race server this page has, and who the player is on it. */
import { useSyncExternalStore } from "react";
import { Online } from "@/lib/game/online";
import { loadPlayer, savePlayer, saveSeason } from "@/lib/game/prefs";

/** Where the race server is. Without one set for the website, only a copy of the game on this computer or this network can look for one beside itself. */
export function serverAddress(): string | null {
  const set = process.env.NEXT_PUBLIC_GAME_SERVER;
  if (set) return `${set.replace(/^http/, "ws").replace(/\/+$/, "").replace(/\/play$/, "")}/play`;
  // a game shared from this computer through a tunnel (server/share.mjs): page and race server come through the same address
  if (location.protocol === "https:" && location.hostname.endsWith(".trycloudflare.com")) return `wss://${location.host}/play`;
  return location.protocol === "http:" ? `ws://${location.hostname}:3020/play` : null;
}

let one: Online | null = null;
/** null: there is no server to connect to. */
export function theLine(): Online | null {
  if (one) return one;
  const to = serverAddress();
  if (!to) return null;
  const p = loadPlayer();
  one = new Online(to, p.secret, p.name || "Driver");
  let kept = "";
  one.watch(() => {
    // every result comes with the championship sealed anew: keep it
    const s = one!.outcome?.season;
    if (s && s.seal !== kept) { kept = s.seal; saveSeason(s); }
  });
  return one;
}
export function rename(name: string) {
  const p = loadPlayer();
  savePlayer({ ...p, name });
  if (one) { one.name = name; one.ask({ k: "name", name }); }
}
const none = () => () => {};
export function useLine(o: Online | null) { return useSyncExternalStore(o ? o.watch : none, () => (o ? o.version : 0), () => 0); }
