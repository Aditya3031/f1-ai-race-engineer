# Development status: Formula 1 simulation overhaul

Last updated: 29 December 2026. Branch `race-replay-3d`. The live site has everything up to `9355fbd` (29 December); online play there still needs a hosted race server.

"Done" means tested, by an automatic test or by measuring it, and where it can be seen also looked at in the running game.
Everything else is listed as unfinished.

## Audit

The physics underneath is real, not animation. Each of the four wheels has its own rotation, spring, damper, load, slip,
temperature and wear (`frontend/lib/game/car.ts`, 60 ticks a second with 4 steps each). The same code runs in the browser
and on the race server, and gives the same result at 20 to 240 pictures a second.

| Fault found | State |
|---|---|
| Wheel blur followed the speed of the car, so locked and spinning wheels looked the same as rolling ones | Fixed |
| Tyre squash came from a formula, not from the load on the wheel | Fixed |
| A wheel in the air stayed glued to the road | Fixed |
| The road was perfectly smooth, so the suspension had nothing to do on a straight | Fixed |
| Brake discs only reached about 460 °C, so brake fade could never happen | Fixed: 400 to 1100 °C at Sakhir |
| Brake fade was read from the front left disc for all four wheels | Fixed: each disc has its own |
| No brake balance control | Fixed |
| Locked wheels did no lasting damage to a tyre | Fixed: flat spots |
| Leaders drove flat out all race, so the field spread out | Fixed: they save tyres when nobody is near |
| "Medium" help let the rear wheels spin past their grip, which four keys cannot control | Fixed |
| The edges of the picture smeared while driving (motion blur, worst at the sides), and tarmac lost its grain at speed | Fixed in the game, measured in six cameras; race replays keep their blur |
| A square patch and two dark smudges on the road behind a fast car | Fixed |
| Lettering on the McLaren's halo and mirrors sinks partly into the surface | Open |
| A dropped connection while a detailed car was downloading silently gave the standard car | Fixed: two more tries |
| No Ackermann steering geometry (both front wheels turn by the same angle) | Open |
| Locking and spinning wheels of *other people's* cars are not sent online | Open |

## Done

**Wheels and suspension.** All ten required checks are automatic tests (`server/test/wheels.test.ts`): standing, acceleration,
braking, lock-up, reverse, cornering, kerbs, wheelspin, high speed, frame rates. The Red Bull was looked at from the chase
camera, the T-cam and a camera beside the wheels. The approved models and liveries were not changed.

**Tyres and brakes** (`server/test/tyres.test.ts`)
- Flat spots: one second of locked wheels from 252 km/h grinds about 45 % of a full flat spot into the fronts. It thumps once a turn, costs grip and stays until the tyres are changed.
- Graining when a tyre slides while cold inside; it cleans up when warm. Blisters when it is too hot inside; they stay.
- Brake balance from 52 to 60 % front, keys `,` and `.`. It decides which axle locks first.
- Brakes are weak when cold and fade above 1000 °C.
- Shown on the display: disc temperature at each wheel, flat spots, graining, blisters, balance. The engineer speaks about them.

**T-cam.** Higher and closer to the reference video, with gear, speed, revs, battery and DRS on the halo. The steering wheel turns
further. Rain tyres show their grooves on the Red Bull.

**Rivals.** Each driver now has its own values for pace, mistakes, attacking, defending, rain and tyre care. These are game
settings, not measurements of real people.

**Race control.** Blue flags, with 5 seconds for ignoring them (`server/test/flags.test.ts`). Black and white flag as the warning
before a track limits penalty: its display was looked at in the game, but there is no automatic test for it.

**Grid.** Four teams, eight cars.

## Measured

| What | Result |
|---|---|
| Lap without DRS, Sakhir / Spa / Interlagos | 91.27 / 105.32 / 71.12 s |
| Eight computer cars, first to last at the flag, dry | 5.4 to 7.6 s in five races of 4 to 8 laps; before, 8 to 17 s. In a sixth race one car made an extra stop and finished 24 s back |
| Contacts between computer cars | 2 light ones in 7 races |
| 0 to 100, 0 to 200 km/h; 200 to 0 | 2.80 s, 5.13 s; 62.3 m |
| Picture rate at 1280 × 720, high quality, on the development machine | 144 a second alone; 124 with eight cars just after the start (longest single picture 35 ms) |

**Keyboard driving, a correction.** Earlier figures for "medium" were measured with the traction, brake and stability help of "easy".
With the real medium settings a stand-in driver with four keys spent about 149 s beyond the white line in six laps.
After tightening traction help and stability it was about 15 s in the same six laps, with one reset. Easy remains the steadiest.
The stand-in is not a person: this has to be confirmed by somebody driving.

## Known problems

- The online test "the page is closed and opened again in the middle of a race" failed once while nine other test files ran at the same time. It passed in the seven runs after that. Cause not found.
- Without any help ("hard") the car is still very difficult on a keyboard.
- Hard tyres do not reach their working temperature on the front right at Sakhir.

## Unfinished

1. Tyre barriers that give way: begun, switched off, not finished.
2. Red flags. Practice 1 to 3 as separate sessions.
3. Ackermann steering; lock-ups and wheelspin of other people's cars online.
4. Sound and controller vibration for flat spots and lock-ups.
5. Rain drops on the lens, arrows for cars alongside.
6. Detailed cars for McLaren, Ferrari and Mercedes, after the mechanics.

## How to check

```
cd server
node build.mjs test            # everything; or: node build.mjs test tyres
```
From the project folder: `node server/build.mjs run scripts/game/heat.ts 63 5 SOFT` (temperatures over a stint),
`race.ts 63 8 8 1 3` (a whole race), and `LEVEL=medium` with `keys.ts 63 0.6` (four keys).
