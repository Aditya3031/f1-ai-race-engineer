"""
The look of every material on the car, all procedural.

The RB20 is painted in a satin, almost matt lacquer; wings, floor and brake parts are bare carbon under a satin or clear coat.
Weaves are true 2/2 twills laid out in the parts' own metric UVs, with the fibres of warp and weft reflecting along their own direction.
"""
from kit import *

# name: colour (linear), metal, roughness, coat, coat roughness, extra
PLAIN = {
    # paint and decals: one satin lacquer over everything
    "Yellow": ((0.93, 0.44, 0.004), 0, 0.42, 0.35, 0.28),
    "Bull red": ((0.68, 0.010, 0.014), 0, 0.42, 0.35, 0.28),
    "Red": ((0.72, 0.010, 0.012), 0, 0.42, 0.3, 0.28),
    "Red dim": ((0.42, 0.008, 0.010), 0, 0.45, 0.3, 0.28),
    "Dark red": ((0.24, 0.005, 0.008), 0, 0.45, 0.3, 0.28),
    "White": ((0.82, 0.83, 0.84), 0, 0.42, 0.3, 0.28),
    "White dim": ((0.52, 0.53, 0.55), 0, 0.45, 0.3, 0.28),
    "Grey light": ((0.45, 0.46, 0.48), 0, 0.45, 0.3, 0.28),
    "Grey mark": ((0.22, 0.23, 0.25), 0, 0.45, 0.3, 0.28),
    "Grey dim": ((0.13, 0.135, 0.15), 0, 0.45, 0.3, 0.28),
    "Orange": ((0.92, 0.33, 0.008), 0, 0.42, 0.3, 0.28),
    "Orange deep": ((0.80, 0.18, 0.006), 0, 0.42, 0.3, 0.28),
    "Rauch yellow": ((0.93, 0.50, 0.012), 0, 0.42, 0.3, 0.28),
    "Pink dim": ((0.62, 0.10, 0.26), 0, 0.42, 0.3, 0.28),
    "Blue": ((0.010, 0.045, 0.32), 0, 0.42, 0.3, 0.28),
    "Navy": ((0.0115, 0.0152, 0.0335), 0, 0.42, 0.3, 0.28),
    "Tag green": ((0.0, 0.19, 0.085), 0, 0.42, 0.3, 0.28),
    "Tag red": ((0.62, 0.010, 0.016), 0, 0.42, 0.3, 0.28),
    "Black ink": ((0.006, 0.006, 0.007), 0, 0.45, 0.3, 0.28),
    "Seam": ((0.004, 0.004, 0.005), 0, 0.6, 0, 0.3),
    "Tyre yellow": ((0.86, 0.56, 0.010), 0, 0.6, 0, 0.3),
    "Compound": ((0.80, 0.50, 0.010), 0, 0.6, 0, 0.3),  # medium: yellow; soft: Tyre red; hard: Tyre white
    "Tyre red": ((0.66, 0.012, 0.012), 0, 0.6, 0, 0.3),
    "Tyre white": ((0.72, 0.72, 0.70), 0, 0.6, 0, 0.3),
    # metals
    "Titanium": ((0.47, 0.43, 0.38), 1, 0.30, 0, 0.1),
    "Metal": ((0.56, 0.56, 0.57), 1, 0.27, 0, 0.1),
    "Screw": ((0.36, 0.34, 0.31), 1, 0.34, 0, 0.1),
    "Caliper": ((0.20, 0.20, 0.21), 1, 0.36, 0, 0.1),
    "Nut": ((0.16, 0.16, 0.165), 1, 0.30, 0, 0.1),
    "Rim": ((0.035, 0.035, 0.038), 0.8, 0.36, 0.3, 0.25),
    "Radiator": ((0.10, 0.10, 0.11), 0.9, 0.5, 0, 0.1),
    # rings on the wheels
    "Red ring": ((0.66, 0.010, 0.012), 0, 0.35, 0.4, 0.2),
    "Hub ring": ((0.30, 0.58, 0.025), 0, 0.35, 0.4, 0.2),
    # plastics, foam and cloth
    "Black plastic": ((0.012, 0.012, 0.013), 0, 0.42, 0, 0.1),
    "Black hose": ((0.010, 0.010, 0.011), 0, 0.5, 0, 0.1),
    "Camera black": ((0.009, 0.009, 0.010), 0, 0.36, 0.3, 0.2),
    "Glass black": ((0.004, 0.004, 0.005), 0, 0.04, 1.0, 0.02),
    "Red plastic": ((0.60, 0.010, 0.010), 0, 0.35, 0.2, 0.1),
    "Dark": ((0.003, 0.003, 0.003), 0, 0.85, 0, 0.1),
    "Headrest": ((0.93, 0.44, 0.004), 0, 0.46, 0.2, 0.3),
    "Foam": ((0.010, 0.010, 0.011), 0, 0.9, 0, 0.1),
    "Mirror": ((0.86, 0.87, 0.88), 1, 0.015, 0, 0.1),
    "Wheel face": ((0.012, 0.012, 0.013), 0, 0.38, 0.4, 0.15),
    "Button red": ((0.62, 0.012, 0.012), 0, 0.3, 0.3, 0.1),
    "Button blue": ((0.012, 0.08, 0.55), 0, 0.3, 0.3, 0.1),
    "Button green": ((0.015, 0.36, 0.05), 0, 0.3, 0.3, 0.1),
    "Button yellow": ((0.85, 0.52, 0.01), 0, 0.3, 0.3, 0.1),
    "Button white": ((0.75, 0.75, 0.74), 0, 0.3, 0.3, 0.1),
    "Button orange": ((0.88, 0.24, 0.01), 0, 0.3, 0.3, 0.1),
}
LIGHT = {"LED green": ((0.02, 0.9, 0.08), 1.2), "LED red": ((1.0, 0.03, 0.02), 1.2), "LED blue": ((0.05, 0.18, 1.0), 1.2)}


class Nodes:
    """short hand for a node tree"""

    def __init__(self, name):
        self.m = mat(name)
        self.m["look"] = 1
        self.t = self.m.node_tree
        self.t.nodes.clear()
        self.out = self("ShaderNodeOutputMaterial")
        self.b = self("ShaderNodeBsdfPrincipled")
        self.link(self.b.outputs[0], self.out.inputs[0])

    def __call__(self, kind, op=None, *ins, **kw):
        n = self.t.nodes.new(kind)
        if op:
            n.operation = op
        for k, v in kw.items():
            setattr(n, k, v)
        for i, v in enumerate(ins):
            if v is not None:
                self.set(n.inputs[i], v)
        return n

    def link(self, a, b):
        self.t.links.new(a, b)

    def set(self, sock, v):
        if hasattr(v, "is_output"):
            self.link(v, sock)
        elif sock.type == "RGBA":
            sock.default_value = (*v[:3], 1)
        else:
            sock.default_value = v

    def math(self, op, *a):
        return self("ShaderNodeMath", op, *a).outputs[0]

    def mix(self, f, a, b):
        n = self("ShaderNodeMix", data_type="RGBA")
        for i, v in ((0, f), (6, a), (7, b)):
            self.set(n.inputs[i], v)
        return n.outputs[2]

    def blend(self, f, a, b):
        return self.math("ADD", self.math("MULTIPLY", self.math("SUBTRACT", 1.0, f), a), self.math("MULTIPLY", f, b))

    def noise(self, scale, detail=3.0, coord="Object", stretch=None):
        c = self("ShaderNodeTexCoord").outputs[coord]
        if stretch:
            n = self("ShaderNodeMapping")
            self.link(c, n.inputs[0])
            n.inputs["Scale"].default_value = stretch
            c = n.outputs[0]
        n = self("ShaderNodeTexNoise")
        self.link(c, n.inputs["Vector"])
        n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = scale, detail
        return n.outputs[0]

    def bump(self, h, strength, dist):
        n = self("ShaderNodeBump")
        self.link(h, n.inputs["Height"])
        n.inputs["Strength"].default_value, n.inputs["Distance"].default_value = strength, dist
        return n.outputs[0]

    def look(self, **k):
        for n, v in k.items():
            self.set(self.b.inputs[n.replace("_", " ")], v)

    def flat(self, c):
        """colour shown in the viewport's solid mode"""
        self.m.diffuse_color = (*[min(1.0, x) for x in c], 1)


def twill(n, tow):
    """2/2 twill in the UVs: 1 where the warp lies on top, height 0..1 of the rounded tows, and a random shade for every tow"""
    uv = n("ShaderNodeSeparateXYZ")
    n.link(n("ShaderNodeUVMap").outputs[0], uv.inputs[0])
    u, v = n.math("DIVIDE", uv.outputs[0], tow), n.math("DIVIDE", uv.outputs[1], tow)
    i, j = n.math("FLOOR", u), n.math("FLOOR", v)
    over = n.math("LESS_THAN", n.math("FLOORED_MODULO", n.math("ADD", i, j), 4.0), 1.5)
    arch = lambda f: n.math("SUBTRACT", 1.0, n.math("POWER", n.math("ABSOLUTE", n.math("SUBTRACT", n.math("MULTIPLY", f, 2.0), 1.0)), 3.0))
    h = n.blend(over, arch(n.math("FRACT", v)), arch(n.math("FRACT", u)))
    r = n("ShaderNodeTexWhiteNoise", noise_dimensions="1D")
    n.link(n.blend(over, j, n.math("ADD", i, 1000.5)), r.inputs["W"])
    return over, h, r.outputs["Value"]


def carbon(name, tow=0.0023, base=0.020, rough=0.34, coat=0.5, coat_rough=0.12, tint=(1.0, 1.0, 1.06), contrast=0.55, depth=0.10):
    n = Nodes(name)
    over, h, r = twill(n, tow)
    k = n.blend(over, 1.0 - contrast, 1.0 + contrast)
    k = n.math("MULTIPLY", k, n.math("ADD", 0.86, n.math("MULTIPLY", r, 0.28)))
    k = n.math("MULTIPLY", k, n.math("ADD", 0.45, n.math("MULTIPLY", h, 0.55)))
    c = n("ShaderNodeCombineColor")
    for i in range(3):
        n.set(c.inputs[i], n.math("MULTIPLY", k, base * tint[i]))
    t = n("ShaderNodeTangent", direction_type="UV_MAP")
    n.look(Base_Color=c.outputs[0], Metallic=0.0, Roughness=rough, Specular_IOR_Level=0.6, Anisotropic=0.65, Anisotropic_Rotation=n.math("MULTIPLY", over, 0.25), Tangent=t.outputs[0],
           Coat_Weight=coat, Coat_Roughness=coat_rough, Normal=n.bump(h, depth, 0.0002))
    n.flat((base, base, base * 1.05))


def satin(name, c, rough=0.42, coat=0.35, coat_rough=0.27):
    """lacquer: hardly any grain, a trace of unevenness in the gloss"""
    n = Nodes(name)
    g = n.noise(9.0, 4.0)
    n.look(Base_Color=c, Roughness=n.math("ADD", rough - 0.03, n.math("MULTIPLY", g, 0.06)), Coat_Weight=coat, Coat_Roughness=coat_rough, Normal=n.bump(n.noise(900.0, 1.0), 0.02, 0.0002))
    n.flat(c)


def build():
    for name, (c, metal, rough, coat, cr) in PLAIN.items():
        n = Nodes(name)
        n.look(Base_Color=c, Metallic=float(metal), Roughness=rough, Coat_Weight=float(coat), Coat_Roughness=cr)
        n.flat(c)
    for name, (c, e) in LIGHT.items():
        n = Nodes(name)
        n.look(Base_Color=c, Roughness=0.25, Emission_Color=c, Emission_Strength=e, Coat_Weight=1.0, Coat_Roughness=0.05)
        n.flat(c)

    navy = (0.0115, 0.0152, 0.0335)
    satin("Paint", navy)
    satin("Paint carbon", navy)
    carbon("Carbon")
    carbon("Carbon wing", base=0.024, rough=0.36, coat=0.35, coat_rough=0.22)
    carbon("Carbon satin", base=0.013, rough=0.46, coat=0.15, coat_rough=0.32, contrast=0.28, depth=0.05)
    carbon("Suspension carbon", tow=0.0018, base=0.013, rough=0.36, coat=0.4, coat_rough=0.2, contrast=0.3, depth=0.04)
    carbon("Cover", tow=0.0020, base=0.011, rough=0.40, coat=0.3, coat_rough=0.24, contrast=0.05, depth=0.0)

    # brake discs: carbon that has been hot, turned rings and fine fibres
    n = Nodes("Carbon disc")
    f = n.noise(260.0, 3.0)
    k = n.math("ADD", 0.030, n.math("MULTIPLY", f, 0.034))
    c = n("ShaderNodeCombineColor")
    for i in range(3):
        n.link(k, c.inputs[i])
    n.look(Base_Color=c.outputs[0], Metallic=0.15, Roughness=n.math("ADD", 0.30, n.math("MULTIPLY", f, 0.22)), Normal=n.bump(f, 0.12, 0.0002))
    n.flat((0.045, 0.045, 0.048))

    # tyres: smooth sidewall, tread scrubbed by the first metres
    n = Nodes("Rubber")
    s = n("ShaderNodeSeparateXYZ")
    n.link(n("ShaderNodeTexCoord").outputs["Normal"], s.inputs[0])
    side = n.math("SMOOTHSTEP", 0.35, 0.75, n.math("ABSOLUTE", s.outputs[1])) if False else n.math("GREATER_THAN", n.math("ABSOLUTE", s.outputs[1]), 0.55)
    g, fine = n.noise(38.0, 5.0), n.noise(700.0, 3.0)
    tread = n.math("ADD", 0.016, n.math("MULTIPLY", g, 0.012))
    k = n.blend(side, tread, 0.0115)
    c = n("ShaderNodeCombineColor")
    for i, w in enumerate((1.0, 0.985, 0.97)):
        n.set(c.inputs[i], n.math("MULTIPLY", k, w))
    n.look(Base_Color=c.outputs[0], Roughness=n.blend(side, n.math("ADD", 0.58, n.math("MULTIPLY", g, 0.2)), 0.50), Specular_IOR_Level=0.45, Normal=n.bump(fine, 0.10, 0.0004))
    n.flat((0.014, 0.014, 0.014))

    # exhaust: Inconel, straw to blue where it gets hottest
    n = Nodes("Inconel")
    r = n("ShaderNodeValToRGB")
    n.link(n.noise(7.0, 3.0), r.inputs[0])
    e = r.color_ramp.elements
    e[0].position, e[0].color, e[1].position, e[1].color = 0.30, (0.40, 0.33, 0.25, 1), 0.72, (0.17, 0.17, 0.27, 1)
    for p, q in ((0.48, (0.42, 0.27, 0.13, 1)), (0.60, (0.27, 0.14, 0.20, 1))):
        e.new(p).color = q
    n.look(Base_Color=r.outputs[0], Metallic=1.0, Roughness=0.33)
    n.flat((0.35, 0.28, 0.22))

    # plank: pressed laminate, brown, streaked along the car
    n = Nodes("Plank")
    f = n.noise(60.0, 5.0, stretch=(0.12, 1.0, 1.0))
    n.look(Base_Color=n.mix(f, (0.055, 0.036, 0.022), (0.120, 0.082, 0.052)), Roughness=0.62, Normal=n.bump(f, 0.1, 0.0004))
    n.flat((0.09, 0.06, 0.04))

    n = Nodes("Red lens")
    n.look(Base_Color=(0.36, 0.006, 0.008), Roughness=0.16, Coat_Weight=1.0, Coat_Roughness=0.03, Emission_Color=(1.0, 0.01, 0.01), Emission_Strength=0.05)
    n.flat((0.36, 0.006, 0.008))

    # harness: woven webbing
    n = Nodes("Belt")
    over, h, _ = twill(n, 0.0011)
    n.look(Base_Color=n.mix(over, (0.010, 0.014, 0.034), (0.017, 0.023, 0.052)), Roughness=0.78, Sheen_Weight=0.25, Normal=n.bump(h, 0.5, 0.0003))
    n.flat((0.013, 0.018, 0.043))

    # grips: soft rubber with fine pips
    n = Nodes("Grip")
    v = n("ShaderNodeTexVoronoi")
    n.link(n("ShaderNodeUVMap").outputs[0], v.inputs["Vector"])
    v.inputs["Scale"].default_value = 420.0
    n.look(Base_Color=(0.020, 0.020, 0.022), Roughness=0.72, Normal=n.bump(v.outputs[0], 0.35, 0.0004))
    n.flat((0.02, 0.02, 0.022))

    n = Nodes("Display")
    n.look(Base_Color=(0.004, 0.005, 0.007), Roughness=0.12, Coat_Weight=1.0, Coat_Roughness=0.03, Emission_Color=(0.02, 0.05, 0.10), Emission_Strength=0.35)
    n.flat((0.02, 0.03, 0.05))
    left = [m.name for m in bpy.data.materials if m.users and not m.get("look") and m.name != "Dots Stroke"]
    if left:
        print("materials without a look:", left)
