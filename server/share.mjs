/**
 * Lets friends elsewhere play the game that runs on this computer, for as long as this program runs.
 *
 *   node share.mjs <path to cloudflared>
 *
 * The page (GAME, port 3012) and the race server (RACE, port 3020) must be running. Both go through one temporary Cloudflare address.
 * It speaks http2, which gets through more networks than the quicker QUIC (PROTOCOL=quic).
 * Only the game's own pages are handed out: nothing else on this computer can be reached.
 */
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";

const GAME = Number(process.env.GAME) || 3012, RACE = Number(process.env.RACE) || 3020, PORT = Number(process.env.PORT) || 3030;
const PAGES = /^\/(play|_next|replay|game|icon\.svg|favicon\.ico)(\/|\?|$)/;

const web = http.createServer((req, res) => {
  if (req.url === "/") { res.writeHead(302, { location: "/play" }).end(); return; }
  if (!PAGES.test(req.url) || !["GET", "HEAD"].includes(req.method)) { res.writeHead(404).end("Not found"); return; }
  const up = http.request({ host: "127.0.0.1", port: GAME, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("The game is not running."); });
  res.on("close", () => up.destroy());
  up.end();
});
web.on("upgrade", (req, a, head) => {
  if (req.url !== "/play") { a.destroy(); return; }
  a.setNoDelay(true);
  const b = net.connect(RACE, "127.0.0.1", () => {
    b.setNoDelay(true);
    // the race server counts connections by person: give it the real address, not the tunnel's
    const h = { ...req.headers, "x-forwarded-for": req.headers["cf-connecting-ip"] ?? "local" };
    b.write(`GET /play HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    if (head.length) b.write(head);
    a.pipe(b).pipe(a);
  });
  const end = () => { a.destroy(); b.destroy(); };
  for (const s of [a, b]) { s.on("error", end); s.on("close", end); }
});
/** Whether the whole internet knows the address yet. Asked over https, so that this computer does not remember a "no" from before. */
async function known(host) {
  try { return ((await (await fetch(`https://dns.google/resolve?name=${host}&type=A`, { signal: AbortSignal.timeout(8000) })).json()).Answer ?? []).length > 0; } catch { return false; }
}
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
/** A new address takes a while to become known: say it only once the game really opens there. */
async function open(at) {
  let there = false;
  for (let i = 0; i < 12; i++) {
    await wait(i ? 5 : 8);
    if (!(there ||= await known(new URL(at).host))) continue;
    try { if ((await fetch(`${at}/play`, { signal: AbortSignal.timeout(8000) })).ok) return true; } catch { /* not yet */ }
  }
  return false;
}
let tunnel = null, tries = 0;
/** Gets an address. Some days Cloudflare hands out ones that never open: then another one, after a pause. */
function dig(exe) {
  const t = (tunnel = spawn(exe, ["tunnel", "--no-autoupdate", "--protocol", process.env.PROTOCOL || "http2", "--url", `http://127.0.0.1:${PORT}`], { stdio: ["ignore", "pipe", "pipe"] }));
  let told = false, good = false;
  const again = () => {
    if (tunnel !== t) return;
    tunnel = null;
    t.kill();
    if (++tries >= 20) { console.log("No address opened. Try again later."); process.exit(1); }
    setTimeout(() => dig(exe), 45000);
  };
  const read = (d) => {
    const m = /https:\/\/(?!api\.)[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com/.exec(String(d));
    if (m && !told) {
      told = true;
      console.log(`Address ${m[0]}, waiting until it opens`);
      void open(m[0]).then((ok) => { if (tunnel !== t) return; if ((good = ok)) console.log(`Friends open: ${m[0]}/play`); else { console.log("It does not open, getting another one"); again(); } });
    }
    if (/ERR/.test(String(d))) process.stderr.write(d);
  };
  t.stdout.on("data", read); t.stderr.on("data", read);
  t.on("exit", (c) => { if (tunnel !== t) return; if (good) { console.log("The tunnel has closed."); process.exit(c ?? 0); } again(); });
}
web.listen(PORT, "127.0.0.1", () => {
  const exe = process.argv[2];
  if (!exe) { console.log(`Ready on http://localhost:${PORT} (no tunnel)`); return; }
  dig(exe);
  const stop = () => { tunnel?.kill(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
});
