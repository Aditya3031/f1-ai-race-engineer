/** Lets the browser's loaders read frontend/public from disk when a tool runs in Node. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const PUBLIC = process.env.GAME_PUBLIC ?? path.join(process.cwd(), "frontend", "public");
const real = globalThis.fetch;
globalThis.fetch = (async (url: string, o?: RequestInit) => {
  if (typeof url !== "string" || !url.startsWith("/")) return real(url, o);
  const f = path.join(PUBLIC, url);
  return existsSync(f) ? new Response(readFileSync(f)) : new Response(null, { status: 404 });
}) as typeof fetch;
