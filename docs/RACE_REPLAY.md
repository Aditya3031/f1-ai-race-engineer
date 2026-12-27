# 3D race replay

`/replay` plays back whole races in 3D from F1's own timing feed. Built so far:
Belgium 2024 (dry), São Paulo 2024 (rain, safety cars, red flag) and Bahrain 2025
(night).

## What is real

| Kind | What |
|---|---|
| **Recorded** | Each car's place along the track, speed, revs, gear, throttle, brake, DRS; running order, gaps, lap and sector times, tyres, pit stops, flags, rain, temperatures |
| **Reconstructed** | Movement between the ~4 position samples a second; pit entry and exit; the sun, from the date and time; cloud, from how much hotter the track was than the air |
| **Illustrative** | Where a car is across the road, body roll and pitch, liveries, crowds, building fronts, spray, sparks, safety car shape and colour, all sound |

F1 snaps every car to a single line before publishing positions, so the distance
between two cars side by side was never recorded. Close cars are moved apart so
both can be seen; "What is real?" has a switch to turn that off. Order and gaps
are never changed.

## How positions are reconstructed

`backend/app/services/replay/`

- `feeds.py` loads one race from OpenF1 and puts it on one clock (0 = lights out).
- `fusion.py` removes timestamp jitter, then finds the smoothest path that agrees
  with position samples, the speed sensor and official line crossings.
- `pitlane.py` finds the mapped pit lane. The feed notices a pit entry late and
  jumps the car sideways and backwards, so cars drive the lane at their recorded
  speed, pinned to the samples taken once they are clearly in it.
- `build.py` writes the race file and five-minute motion chunks, blended where
  they join. It also marks cars whose transmitter failed (position frozen, speed
  still moving); the player hides those instead of parking them on the track.
- `codec.py` packs the motion: 1.8 to 2.3 MB for a whole race.

Accuracy, as time error at official line crossings (`accuracy` in each race file):

| Race | Before alignment, median | After, median | After, 95% |
|---|---|---|---|
| Belgium 2024 | 23 ms | 10 ms | 26 ms |
| São Paulo 2024 | 23 ms | 10 ms | 49 ms |
| Bahrain 2025 | 19 ms | 8 ms | 27 ms |

The "after" column uses those same crossings, so "before" is the independent check.

The pit feed stamps a stop when the car *leaves* the lane. The race file stores
the entry time, `date` minus the lane time.

## The player

`frontend/lib/replay/` holds the data, clock, motion and camera director;
`frontend/components/replay/engine/` the 3D scene; `hud/` the graphics. The scene
runs its own loop outside React, which only gets a snapshot up to four times a
second. Everything on screen is a function of the race time, so seeking and
playing give the same picture. No 3D models or textures are downloaded.

Address options: `/replay?year=2024&round=14&t=900&quality=high`.

## Performance

Frames per second with the full field on an RTX 3050 laptop (6 GB), production
build, Chrome, waiting for the graphics card to finish each frame. Lowest and
highest of four cameras (helicopter, chase, cockpit, broadcast):

| Quality | Size | Belgium | São Paulo | Bahrain |
|---|---|---|---|---|
| Low | 1920×1080 | 111–131 | | |
| Medium | 1920×1080 | 94–109 | | |
| High | 1920×1080 | 72–89 | 75–109 | 90–98 |
| Ultra | 1920×1080 | 59–74 | | |
| Ultra | 2560×1440 | 39–52 | | |

The player lowers its render resolution by itself when frames run late; that was
switched off for these numbers. Phones have only been tested as a window size,
not on a real device.

## Adding a race

```bash
python scripts/build_circuit.py --session 9574     # once per circuit (OpenF1 session_key)
python scripts/build_replay.py --year 2024 --round 14
```

Both download from public sources, so the first run takes several minutes. The
output in `frontend/public/replay/` is served as plain files; the API is not involved.

## Limits

- Position data exists from 2023 onwards.
- Banking is not in any of the sources, so corners are flat across.
- Liveries are approximate and carry no sponsors.
- Crashes, marshals and pit crews are not shown: no data describes them.
- Building and tree heights are estimated where the map has none.
- During some safety cars the feed has no safety car position; it is then not shown.
- Circuits without TUMFTM widths use a standard road width.
