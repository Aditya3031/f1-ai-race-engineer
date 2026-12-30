"use client";
import type { CircuitFile, Manifest } from "@/lib/replay/types";

/** What on screen is measured, what is worked out, and what is only for show. */
export function About({ m, c, illustrate, onIllustrate, onClose }: { m: Manifest; c: CircuitFile; illustrate: boolean; onIllustrate: (v: boolean) => void; onClose: () => void }) {
  const a = m.accuracy;
  return (
    <div role="dialog" aria-label="What is real in this replay" className="absolute inset-y-0 right-0 z-30 w-[430px] max-w-full overflow-y-auto bg-[#0b0c0f]/95 p-6 text-[14px] leading-relaxed text-neutral-300">
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 className="font-display text-2xl font-bold text-white">What is real in this replay</h2>
        <button onClick={onClose} className="px-2 text-xl text-neutral-400 hover:text-white" aria-label="Close">×</button>
      </div>
      <H>Recorded</H>
      <p>Each car&apos;s place along the track, speed, revs, gear, throttle, brake and DRS. Running order, gaps, lap and sector times, tyres, pit stops, flags, safety car, rain and temperatures. All of it comes from {m.source}.</p>
      <H>Worked out from the recording</H>
      <p>Smooth movement between position samples, which arrive about four times a second with uneven clocks. {a && <>Checked against {Math.round(a.crossings * a.used).toLocaleString()} official line crossings, cars cross within {Math.round(a.after_median_s * 1000)} ms on average ({Math.round(a.after_p95_s * 1000)} ms for 95% of them) after alignment. </>}When the feed drops out, the car&apos;s panel says &ldquo;Position estimated&rdquo;. If a car&apos;s position signal freezes, the car is hidden until it works again and the timing tower says &ldquo;No signal&rdquo;.</p>
      <p className="mt-2">F1&apos;s feed is late to notice a car turning into the pits, so pit entry and exit follow the mapped pit lane at the car&apos;s recorded speed.</p>
      <p className="mt-2">{c.accuracy.road_source === "photo" ? "The road and both its edges were measured on an aerial photograph" : <>The circuit follows {c.accuracy.road_source === "recorded" ? "the recorded cars" : "its mapped outline"}, with {c.accuracy.width_source === "satellite" ? "road widths measured from satellite images" : "a standard road width"}</>}; the terrain is surveyed. Buildings, water and woods stand where the map has them{c.own?.ground ? ", grass, gravel and tarmac where the photograph shows them" : ""}. Sunlight matches the real date and time; cloud is estimated from how much hotter the track was than the air.</p>
      <H>For show only</H>
      <p>F1&apos;s feed places every car on one line, so <b className="font-semibold text-white">where a car was across the road is not known</b>. Cars running close together are moved apart sideways so you can see both. Who is ahead, and by how much, is never changed.</p>
      <label className="mt-3 flex cursor-pointer items-center gap-3 text-white">
        <input type="checkbox" checked={illustrate} onChange={(e) => onIllustrate(e.target.checked)} className="h-4 w-4 accent-[#e10600]" />
        Spread close cars apart
      </label>
      <p className="mt-3">Car bodies, approximate liveries, body roll, steering and suspension movement, kerbs, trees, building fronts, crowds, floodlight positions, tyre marks on the road, the safety car&apos;s shape and colour, and all sound are modelled.</p>
      <p className="mt-2">Spray, rain, sparks, wheelspin smoke, brake glow and dust, and heat haze are approximations set off by the recording: a wet track, top speed, throttle, braking, track temperature. Nobody recorded the effects themselves. Lock-ups, punctures, contact, crashes, marshals at work and pit crews are not shown because no data describes them.</p>
      <H>Sources</H>
      <ul className="list-disc space-y-1 pl-5">{c.credits.map((x) => <li key={x}>{x}</li>)}</ul>
      <p className="mt-4 text-neutral-500">Not associated with Formula 1, the FIA or any team.</p>
    </div>
  );
}
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-1 mt-5 font-display text-lg font-bold text-white">{children}</h3>;
