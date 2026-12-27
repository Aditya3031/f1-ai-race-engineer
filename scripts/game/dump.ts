import "./node_fetch";
import { gunzip } from "@/lib/replay/codec";
import type { CircuitFile } from "@/lib/replay/types";
import { Track } from "@/lib/game/track";
const [key, a, b, every = "2"] = process.argv.slice(2);
const track = new Track(JSON.parse(new TextDecoder().decode(await gunzip(await (await fetch(`/replay/circuits/${key}.json.gz`)).arrayBuffer()))) as CircuitFile);
for (let i = Math.round(Number(a) / track.step); i < Number(b) / track.step; i += Number(every)) console.log(Math.round(i * track.step), "kc", track.c.centre.k[i].toFixed(4), "L", track.c.left[i].toFixed(1), "R", track.c.right[i].toFixed(1), "lat", track.line.lat[i].toFixed(2), "k", track.line.k[i].toFixed(4), "kerb", track.kerbL[i].toFixed(1), track.kerbR[i].toFixed(1), "rec", track.c.lineLat[i].toFixed(1), "z", track.c.centre.z[i].toFixed(2), "dip", track.line.dip[i].toFixed(4));
