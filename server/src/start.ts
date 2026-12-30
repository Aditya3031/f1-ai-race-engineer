/** The server: connections, lobbies, and the clock that drives every race. */
import { createServer, type IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { PROTOCOL } from "@/lib/game/net";
import { cleanCode, cleanName, type Ask } from "@/lib/game/talk";
import { RACERS, TEAMS } from "@/lib/game/teams";
import { makeSeason, over, type Season } from "@/lib/game/season";
import { Books, idOf, word } from "./books";
import { Link } from "./link";
import { Room } from "./room";
import { warm } from "./tracks";

export interface Config {
  port: number;
  host?: string;
  /** folder of the circuit files */
  circuits: string;
  /** folder for championships, null to keep none */
  data: string | null;
  /** seals the season files */
  key: string;
  /** pages that may connect; null for any */
  origins: string[] | null;
  /** most rooms, and most connections in all and from one address */
  rooms?: number;
  links?: number;
  each?: number;
  /** for tests: how much faster than life races go */
  speed?: number;
}

export async function start(cfg: Config) {
  const books = new Books(cfg.key, cfg.data), rooms = new Map<string, Room>(), links = new Set<Link>(), byIp = new Map<string, number>();
  const most = { rooms: cfg.rooms ?? 40, links: cfg.links ?? 200, each: cfg.each ?? 12 }, began = Date.now();
  let load = 0;
  const cool = warm(cfg.circuits, () => links.size === 0);

  const http = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/health") {
      const racing = [...rooms.values()].filter((r) => r.state === "race").length;
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
      res.end(JSON.stringify({ ok: true, version: PROTOCOL, rooms: rooms.size, racing, people: links.size, load: Math.round(load * 1000) / 1000, memory: Math.round(process.memoryUsage().rss / 1048576), up: Math.round((Date.now() - began) / 1000) }));
    } else { res.writeHead(path === "/" ? 200 : 404, { "content-type": "text/plain" }); res.end(path === "/" ? "Race server\n" : "Not found\n"); }
  });
  const allowed = (o: string | undefined) => !cfg.origins || (!!o && cfg.origins.includes(o));
  const wss = new WebSocketServer({ server: http, path: "/play", maxPayload: 256 * 1024, perMessageDeflate: false, verifyClient: ({ origin }: { origin: string }) => allowed(origin) });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    // behind a host's proxy the visitor's address is the last one it added
    const ip = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()!.trim() || req.socket.remoteAddress || "?", n = (byIp.get(ip) ?? 0) + 1;
    if (links.size >= most.links || n > most.each) { ws.close(1013, "The server is full. Try again in a few minutes."); return; }
    byIp.set(ip, n);
    const l = new Link(ws, ip);
    links.add(l);
    req.socket.setNoDelay(true);
    let asked = 0;
    const probe = setInterval(() => { if (performance.now() - l.heard > 20_000) ws.terminate(); else if (ws.readyState === 1) { asked = performance.now(); ws.ping(); } }, 2500);
    ws.on("pong", () => { l.heard = performance.now(); l.ping += (l.heard - asked - l.ping) * 0.3; });
    ws.on("error", () => ws.terminate());
    ws.on("close", () => { clearInterval(probe); links.delete(l); const k = (byIp.get(ip) ?? 1) - 1; if (k) byIp.set(ip, k); else byIp.delete(ip); l.room?.drop(l); });
    ws.on("message", (data: Buffer, binary: boolean) => {
      l.heard = performance.now();
      l.got += data.length;
      if (!l.allow(binary)) { l.close(1008, "Too many messages."); return; }
      try {
        if (binary) { l.room?.controls(l, data); return; }
        const m = JSON.parse(data.toString("utf8")) as Ask;
        if (m && typeof m === "object") hear(l, m);
      } catch (e) {
        // a broken message is the sender's problem, not everybody's
        console.error("message refused:", (e as Error).message);
      }
    });
  });

  function hear(l: Link, m: Ask) {
    if (m.k === "ping") { l.tell({ k: "pong", t: Number(m.t) || 0 }); return; }
    if (m.k === "hello") {
      if (l.id) return;
      if (m.v !== PROTOCOL) { l.error("The game has been updated. Reload the page to go on."); l.close(1002, "version"); return; }
      if (typeof m.secret !== "string" || m.secret.length < 20 || m.secret.length > 80) { l.close(1008, "identity"); return; }
      l.id = idOf(m.secret);
      l.name = cleanName(m.name) || "Driver";
      // the same person in another window: the newer one goes on
      for (const o of links) if (o !== l && o.id === l.id) { o.room?.drop(o); o.room = null; o.id = ""; o.close(4001, "You are playing in another window."); }
      l.tell({ k: "welcome", id: l.id, name: l.name, v: PROTOCOL });
      const back = [...rooms.values()].find((r) => r.people.some((p) => p.id === l.id));
      if (back) back.join(l); else l.tell({ k: "room", room: null });
      return;
    }
    if (!l.id) return;
    if (m.k === "name") { const n = cleanName(m.name); if (n) { l.name = n; const g = l.room?.people.find((p) => p.link === l); if (g && l.room!.state === "lobby") { g.name = n; l.room!.show(); } } return; }
    if (m.k === "list") { l.tell({ k: "list", rooms: [...rooms.values()].filter((r) => r.open && (r.state === "lobby" || r.state === "count") && r.people.length < r.size && r.people.some((p) => p.link)).slice(0, 50).map((r) => r.listed()) }); return; }
    if (m.k === "create") {
      if (l.room) return;
      if (rooms.size >= most.rooms) { l.error("Every lobby is taken at the moment. Try again in a few minutes."); return; }
      let season: Season | null = null;
      if (m.file) {
        season = books.open(m.file);
        if (!season || !season.people.some((p) => p.id === l.id)) { l.error("That championship could not be opened: the file has been changed or belongs to somebody else."); return; }
        if (over(season)) { l.error("That championship is over."); return; }
        // the partner may have opened it already
        const there = [...rooms.values()].find((r) => r.season?.id === season!.id);
        if (there) { const no = there.join(l); if (no) l.error(no); return; }
      }
      const w = m.season;
      if (!season && w && TEAMS.some((t) => t.name === w.team)) {
        const seats = RACERS.filter((r) => r.team === w.team).map((r) => r.number), wanted = Number(m.options?.driver);
        season = makeSeason({ id: word(10), kind: "coop", team: w.team, strength: Math.max(0, Math.min(100, Math.round(Number(w.strength) || 0))), length: (["short", "medium", "long"] as const).includes(w.length) ? w.length : "short", people: [{ id: l.id, name: l.name, driver: seats.includes(wanted) ? wanted : seats[0] }] });
      }
      let code = word(5);
      while (rooms.has(code)) code = word(5);
      const room = new Room({ circuits: cfg.circuits, books, speed: cfg.speed ?? 1 }, code, season || m.kind !== "open" ? "duo" : "open", !!m.open && !season, typeof m.options === "object" && m.options ? m.options : {}, season);
      rooms.set(code, room);
      room.join(l);
      return;
    }
    if (m.k === "join") {
      if (l.room) return;
      if (!l.joins.take()) { l.error("Too many tries. Wait a moment."); return; }
      const r = rooms.get(cleanCode(m.code)), no = r ? r.join(l) : "There is no lobby with that code.";
      if (no) l.error(no);
      return;
    }
    l.room?.ask(l, m);
  }

  // the clock: rooms look after their own time, this only wakes them often enough
  let was = performance.now(), work = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    for (const [code, r] of rooms) {
      try { r.step(now); } catch (e) {
        console.error(`room ${code} stopped:`, e);
        for (const p of [...r.people]) { p.link?.tell({ k: "room", room: null, why: "Something went wrong in this lobby. Please open a new one." }); r.leave(p); }
        rooms.delete(code);
        continue;
      }
      if (!r.people.length || (r.empty && now - r.empty > 310_000)) rooms.delete(code);
    }
    work += performance.now() - now;
    if (now - was > 5000) { load = work / (now - was); work = 0; was = now; }
  }, 4);

  await new Promise<void>((ok, no) => { http.once("error", no); http.listen(cfg.port, cfg.host, ok); });
  const port = (http.address() as { port: number }).port;
  return {
    port, rooms, links,
    get load() { return load; },
    close: () => new Promise<void>((ok) => { clearInterval(loop); cool(); for (const l of links) l.ws.terminate(); wss.close(); http.close(() => ok()); }),
  };
}
