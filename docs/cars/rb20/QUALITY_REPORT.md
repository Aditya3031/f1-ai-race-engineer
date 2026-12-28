# Red Bull RB20: quality report

**Car:** Oracle Red Bull Racing RB20, car No. 1, as raced at the 2024 Austrian Grand Prix. State of 28 Dec 2026.

This is a reconstruction from photographs, not a copy of the team's drawings. It is **not claimed to be 1:1**. What was measured, what was estimated and what is known to be wrong is listed below.

## How it was made

All geometry comes from the Python code in `scripts/car/rb20` (Blender 5.3.1). A Red Bull RB20 file in the owner's possession, which comes from a commercial game, was used **only as a ruler** for overall proportions. None of its meshes, topology or textures are in this model. Sponsor and team marks belong to their owners. They are separate objects and can be left out (`no-marks`).

Main reference photographs: Austria 2024 from the left (cars 1 and 11), Austria 2024 parc fermé from the front, Spa 2024 from the right and above, Zandvoort 2024 from above (nose and front wing). Show-car photographs were used only for small signs. The camera position of the main photographs was worked out, so the model can be laid over them.

Technical sources: formula1.com technical analysis of the RB20; the Autosport and Motorsport.com articles on its sidepods and cooling; Honda's RB20 page (double wishbones, pull-rod front, push-rod rear); the technical update list of the 2024 Austrian Grand Prix.

## Checked against photographs

| Part | Result |
| --- | --- |
| Overall outline, front photograph | about 1 cm |
| Body cameras (residual) | 1.2 px left side, 4.9 px Spa |
| Halo | 5 to 8 mm in four photographs |
| Front tyres and halo signs, front photograph | within 4 px |
| Sponsor marks on nose | mostly within 6 px; the round nose sign is about 2 cm off |
| Wheel ring, tyre lettering, cover holes | set from the wheels in the left-side photograph, compared by eye |
| Edge between paint and bare carbon | traced from the photographs of both sides |
| Broken geometry | every object checked for invalid points: none |

## Known differences

- Front wing: about 2 cm lower at its endplates than in the parked photograph. It was fitted to a photograph taken at speed.
- Side of the chassis at the front: about 9 mm too wide at the upper edge.
- The far mirror looks wider than in the Spa photograph; not settled.
- A small sidepod inlet at the top front corner, reported since Suzuka 2024, has not been checked and is not modelled.
- Floor: underside, diffuser interior and the shiny channel beside the tall outer plate are partly estimated. The floor's front channel is simpler than on the real car.
- Behind the front tyres the paint edge on the chassis is hidden in every photograph and was simply continued.
- The feet of the bulls, low on the nose and cover, are hidden in all photographs and estimated.
- Steering wheel: layout typical of the car, not verified button by button.
- Yellow area on the floor of the valley beside the engine cover: seen, not modelled.
- Left out because unreadable or not certain: writing on top of the headrest, a word on the mirror stay, a blue sticker on the nose.
- No driver or helmet: the car is shown with an empty cockpit.
- Tyres carry the yellow (medium) marking.

## Files (outside the repository)

`cars/rb20/rb20.blend` (editable project with studio and ten cameras), `cars/rb20/renders/` (ten pictures, 2560 px), `cars/rb20/game/`:

| Game version | Triangles | Size |
| --- | --- | --- |
| `rb20_lod0.glb` | 430,000 | 9.3 MB |
| `rb20_lod0_no_sponsors.glb` | 370,000 | 7.6 MB |
| `rb20_lod1.glb` | 190,000 | 4.6 MB |
| `rb20_lod2.glb` (paint in one 4096 px texture) | 30,000 | 6.4 MB |

Wheels turn about their axles; steering wheel, team paint and sponsor marks are separate. The two nearer versions use plain materials with the marks as geometry; the far one carries colour, roughness and metal in a baked texture, where the smallest sidepod names are no longer readable. The fine carbon weave is not baked into any of them. They have been loaded and rendered in Blender, not in the game.

## Build it again

```
blender --background --factory-startup --python scripts/car/rb20/build.py -- car.blend
blender --background painted.blend --python scripts/car/rb20/finish.py -- <folder>
blender --background painted.blend --python scripts/car/rb20/export.py -- <file.glb> 260000 3 1
blender --background --factory-startup --python scripts/car/rb20/bake.py -- <detailed.glb> <bare.glb> <out.glb>
```
