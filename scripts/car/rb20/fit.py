"""
Lengths taken from photographs.

The sections in body.py and the other modules were set out against a scale drawing whose lengths turned out up to 11 cm wrong.
Two photographs of the car on track (Austria 2024, cars 11 and 1) were measured with a camera solved from the outlines of the tyres,
the rims' red rings and the front wing's endplates (wheelbase 3.60 m, tyres 720 mm, car 2.00 m wide); both agree within 1 to 3 cm:

                         drawing    photo 1   photo 2   used
    airbox, front edge    -0.055     -0.101    -0.095   -0.098
    joint of the covers   -0.380     -0.428    -0.430   -0.429
    foot of the halo       1.063      0.954     0.958    0.956
    mirror blade           0.796      0.759     0.789    0.774
    rear wing endplate    -2.374     -2.478    -2.432   -2.455
    front wing endplate    2.262      2.323     2.332    2.328
    tip of the front wing  3.114      3.135              3.135

Everything is therefore moved along the car by a smooth function; parts with a fixed shape are moved as a whole.
"""
from kit import *

REAL = tab([(-2.60, -2.690), (-2.374, -2.455), (-2.10, -2.155), (-1.775, -1.800), (-1.40, -1.440), (-0.90, -0.950), (-0.380, -0.429), (-0.055, -0.098), (0.30, 0.250), (0.796, 0.752), (1.063, 0.956), (1.30, 1.255), (1.50, 1.500), (1.775, 1.800), (2.30, 2.325), (3.114, 3.135), (3.30, 3.321)])
x_real = lambda x: REAL(np.atleast_1d(x))[:, 0]

# parts that keep their shape: first letters of the name -> the place that decides how far they move
RIGID = {
    "Steering": 0.703, "Display": 0.703, "Shift lights": 0.703, "Button": 0.703, "Rotary": 0.703, "Pointer": 0.703, "Thumb": 0.703, "Grip": 0.703, "Gear paddle": 0.703, "Clutch": 0.703, "Quick release": 0.703, "Wheel screws": 0.703,
    "Mirror": 0.760, "T camera": -0.190, "Airbox camera": -0.270, "Aerial": 1.095, "Sensor": 1.500, "Pitot": 1.500, "Side camera": 2.040, "Warning light": 1.056, "Belt buckle": 0.500, "Buckle lever": 0.500, "Belt adjuster": 0.350,
    "Brake pedal": 1.000, "Throttle pedal": 1.000, "Rain light": -2.340, "Panel switches": 0.630, "Switch panel": 0.630,
}
AXLES = {"Tires": True, "Wheels": True}


# heights: the nose hangs lower than drawn, one centimetre per metre ahead of the cockpit
droop = lambda x: -0.0100 * np.maximum(0, x + 0.1)
# the halo rises later than drawn (real x, m)
HALO = tab([(0.0, 0), (0.40, 0), (0.492, -0.002), (0.574, -0.006), (0.623, -0.013), (0.656, -0.019), (0.689, -0.027), (0.721, -0.035), (0.754, -0.040), (0.787, -0.037), (0.819, -0.028), (0.852, -0.021), (0.885, -0.010), (0.93, 0), (1.3, 0)])


def apply():
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        c = o.users_collection[0].name
        if c in AXLES:
            o.location.x = math.copysign(1.800, o.location.x)
            continue
        me = o.data
        V = np.zeros(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", V)
        V = V.reshape(-1, 3).astype(float)
        r = next((x for k, x in RIGID.items() if o.name.startswith(k)), None)
        if r is not None:
            V[:, 0] += x_real(r)[0] - r
            V[:, 2] += droop(x_real(r)[0])
        else:
            y = np.abs(V[:, 1])
            if c == "Front_Wing":
                # the wing is swept a little less than drawn: tips 4.5 cm further forward than its middle
                V[:, 0] += 0.021 + 0.045 * smooth(0.12, 0.95, y)
            else:
                V[:, 0] = x_real(V[:, 0])
            d = droop(V[:, 0])
            if c == "Suspension":  # hung between the body and the wheels
                d *= 1 - smooth(0.20, 0.72, y)
            V[:, 2] += d
            if c == "Halo":
                V[:, 2] += HALO(V[:, 0])[:, 0]
            if c == "Rear_Wing":
                if o.name.startswith("Rear wing flap"):
                    V += A(0.034, 0, -0.022)
                # the endplates' upper edge falls towards the rear
                V[:, 2] -= 0.036 * smooth(-2.08, -2.46, V[:, 0]) * smooth(0.40, 0.56, y) * smooth(0.45, 0.70, V[:, 2])
        me.vertices.foreach_set("co", V.astype(np.float32).ravel())
        me.update()
