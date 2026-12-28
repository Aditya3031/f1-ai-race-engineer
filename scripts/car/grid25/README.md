# Ferrari SF-25, McLaren MCL39, Mercedes W16

Built like `../rb20`, from code: `<car>.py` holds the shape of one car in metres, `<car>.json` its livery. Parts that do not differ come from `../rb20`.

- Shapes and liveries were measured on photographs of the real cars with solved cameras, and compared with them side by side by eye. They are not checked against team drawings.
- Suspension, floor, cockpit and wheels are shared with the RB20 except where a car's file says otherwise.
- Sponsor marks are the ones seen in the photographs. Left out: gambling and nicotine brands.

Game files: `LIVERY=scripts/car/grid25/<car>.json blender --background painted.blend --python scripts/car/rb20/export.py -- <file.glb> 260000 3 1` (light version: `115000 9 2`).
