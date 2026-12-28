/** A slow line between player and server, for tests: every message is delayed, by a different amount each time, but never overtakes another. */
import { WebSocket, WebSocketServer } from "ws";

export function slowLine(to: number, delay: number, jitter: number) {
  const s = new WebSocketServer({ port: 0 });
  const slow = () => { let at = 0; return (f: () => void) => { at = Math.max(at, performance.now() + delay + Math.random() * jitter); setTimeout(f, at - performance.now()); }; };
  let cut = false;
  const pairs = new Set<[WebSocket, WebSocket]>();
  s.on("connection", (a) => {
    if (cut) { a.terminate(); return; }
    const b = new WebSocket(`ws://127.0.0.1:${to}/play`), early: [Buffer, boolean][] = [], up = slow(), down = slow(), both: [WebSocket, WebSocket] = [a, b];
    pairs.add(both);
    a.on("message", (d: Buffer, bin) => up(() => (b.readyState === 1 ? b.send(d, { binary: bin }) : early.push([d, bin]))));
    b.on("open", () => { for (const [d, bin] of early) b.send(d, { binary: bin }); });
    b.on("message", (d: Buffer, bin) => down(() => a.readyState === 1 && a.send(d, { binary: bin })));
    const end = () => { pairs.delete(both); a.terminate(); b.terminate(); };
    a.on("close", end); b.on("close", (c, r) => { down(() => { if (a.readyState === 1 && c >= 1000 && c !== 1005 && c !== 1006) a.close(c, r); else end(); }); });
    a.on("error", end); b.on("error", end);
  });
  return { get port() { return (s.address() as { port: number }).port; }, /** cut the wire, or mend it */ cut(on: boolean) { cut = on; if (on) for (const [a, b] of pairs) { a.terminate(); b.terminate(); } }, close: () => new Promise<void>((ok) => { for (const [a, b] of pairs) { a.terminate(); b.terminate(); } s.close(() => ok()); }) };
}
