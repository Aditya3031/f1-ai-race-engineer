"""blender --background --python render.py -- <out folder> <samples> <width> <views, comma separated> [level]   studio pictures of the model"""
import json, math, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
from lib import *
import car as design

out, samples, width, views = sys.argv[sys.argv.index("--") + 1:][:4]
level = int(sys.argv[sys.argv.index("--") + 5]) if len(sys.argv) > sys.argv.index("--") + 5 else 0
t0 = time.time()
clear()
sc = bpy.context.scene
sc.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "OPTIX"
pr.get_devices()
for d in pr.devices:
    d.use = d.type == "OPTIX"
sc.cycles.device = "GPU"
sc.cycles.samples = int(samples)
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 5
sc.render.use_persistent_data = True
sc.render.resolution_x, sc.render.resolution_y = int(width), int(width) * 9 // 16
sc.render.image_settings.file_format = "JPEG"
sc.render.image_settings.quality = 90
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"


def material(name, rgb, metal=0.0, rough=0.5, coat=0.0, emit=0.0, check=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = rough
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.03
    if emit:
        p.inputs["Emission Color"].default_value = (*rgb, 1)
        p.inputs["Emission Strength"].default_value = emit
    return m


def painted():
    m = material("paint", (0.02, 0.06, 0.32), 0.35, 0.3, 1.0)
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n["Principled BSDF"]
    a = n.new("ShaderNodeAttribute"); a.attribute_name = "mask"
    mx = n.new("ShaderNodeMix"); mx.data_type = "RGBA"
    geo = n.new("ShaderNodeTexCoord"); sep = n.new("ShaderNodeSeparateXYZ")
    l.new(geo.outputs["Object"], sep.inputs[0])
    ramp = n.new("ShaderNodeValToRGB"); ramp.color_ramp.interpolation = "CONSTANT"
    e = ramp.color_ramp.elements
    e[0].color, e[0].position = (0.012, 0.012, 0.014, 1), 0.0
    e[1].color, e[1].position = (0.70, 0.02, 0.015, 1), 0.30
    x = e.new(0.335); x.color = (0.02, 0.05, 0.30, 1)
    l.new(sep.outputs["Z"], ramp.inputs[0])
    l.new(a.outputs["Fac"], mx.inputs["Factor"])
    l.new(ramp.outputs[0], mx.inputs["A"]); mx.inputs["B"].default_value = (0.004, 0.004, 0.004, 1)
    l.new(mx.outputs["Result"], p.inputs["Base Color"])
    inv = n.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1.0
    l.new(a.outputs["Fac"], inv.inputs[1]); l.new(inv.outputs[0], p.inputs["Coat Weight"])
    return m


carbon = material("carbon", (0.016, 0.016, 0.018), 0, 0.42, 0.35)
MAT = {Z["paint"]: painted(), Z["carbon"]: carbon, Z["satin"]: material("satin", (0.013,) * 3, 0, 0.62), Z["metal"]: material("metal", (0.42, 0.38, 0.34), 1, 0.33), Z["helmet"]: material("helmet", (0.75, 0.75, 0.72), 0, 0.3, 1.0),
       Z["light"]: material("light", (0.6, 0.01, 0.01), 0, 0.3, 1.0, 1.5), Z["tcam"]: material("tcam", (0.55, 0.5, 0.02), 0, 0.4), Z["screen"]: material("screen", (0.05, 0.2, 0.25), 0, 0.3, 0, 0.6), Z["glass"]: material("glass", (0.8, 0.82, 0.85), 1, 0.04),
       Z["suit"]: material("suit", (0.02, 0.03, 0.09), 0, 0.9), Z["glow"]: material("glow", (0.1, 0.09, 0.09), 0.6, 0.5), Z["halo"]: material("halo", (0.014,) * 3, 0, 0.4, 0.5), Z["face"]: material("face", (0.02,) * 3, 0, 0.42, 0.3), Z["grip"]: material("grip", (0.03,) * 3, 0, 0.8), Z["glove"]: material("glove", (0.03, 0.03, 0.035), 0, 0.85), Z["belt"]: material("belt", (0.35, 0.02, 0.02), 0, 0.8), Z["foam"]: material("foam", (0.018,) * 3, 0, 0.7), Z["button"]: material("button", (0.45, 0.08, 0.03), 0, 0.4, 0.4), Z["tub"]: material("tub", (0.02,) * 3, 0, 0.6), Z["tread"]: material("tread", (0.018, 0.017, 0.016), 0, 0.85), Z["side"]: material("side", (0.014,) * 3, 0, 0.6),
       Z["rim"]: material("rim", (0.09, 0.09, 0.095), 0.9, 0.35), Z["cover"]: material("wheelcover", (0.02, 0.02, 0.022), 0, 0.3, 0.6), Z["nut"]: material("nut", (0.6, 0.03, 0.02), 0.8, 0.3), Z["barrel"]: material("barrel", (0.03,) * 3, 0.5, 0.5)}
for k, base in ((Z["wingF"], "wingF"), (Z["wingR"], "wingR"), (Z["plateF"], "plateF"), (Z["plateR"], "plateR")):
    MAT[k] = material(base, (0.02, 0.05, 0.30) if "plate" in base else (0.016, 0.016, 0.018), 0.3 if "plate" in base else 0, 0.32, 1.0)

model = design.build(level)
tri = 0
for p in model.flap.parts:
    p.v = p.v + A(design.HINGE[0], design.HINGE[1], 0)
for p in model.parts + model.flap.parts:
    me = mesh_of(p)
    at = me.attributes.new("mask", "FLOAT", "POINT")
    at.data.foreach_set("value", p.mask)
    me.materials.append(MAT[p.zone])
    o = bpy.data.objects.new(p.name, me)
    sc.collection.objects.link(o)
    n = sum(len(q) - 2 for q in p.f)
    tri += n
    if "-t" in sys.argv:
        print(f"{p.name:14s} {n}")
    m = o.modifiers.new("mirror", "MIRROR")
    m.use_axis = (False, True, False)
    m.use_mirror_merge = False
    if p.kind == RIG["head"]:
        o["head"] = 1
for name, spots in model.wheels.items() if hasattr(model, "wheels") else ():
    for p in spots["parts"]:
        me = mesh_of(p)
        me.materials.append(MAT[p.zone])
        tri += sum(len(q) - 2 for q in p.f)
        for s in (1, -1):
            o = bpy.data.objects.new(p.name, me)
            o.location = (spots["at"][0], -s * spots["at"][2], spots["at"][1])
            o.rotation_euler = (0, 0, 0 if s > 0 else PI)
            sc.collection.objects.link(o)
print("built", round(time.time() - t0, 1), "s,", tri, "triangles")

# ground and light
bpy.ops.mesh.primitive_plane_add(size=60)
g = material("ground", (0.10, 0.10, 0.105), 0, 0.55)
bpy.context.object.data.materials.append(g)
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.72, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 0.35


def soft_light(loc, to, size, power, rgb=(1, 1, 1)):
    L = bpy.data.lights.new("a", "AREA"); L.shape = "RECTANGLE"; L.size, L.size_y = size; L.energy = power; L.color = rgb
    o = bpy.data.objects.new("a", L); o.location = loc
    o.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(o)


soft_light((0.5, 0, 4.2), (0.3, 0, 0), (7, 1.6), 520)
soft_light((2.5, -5, 2.4), (0, 0, 0.4), (6, 1.0), 300, (1, 0.95, 0.88))
soft_light((-4.5, 4.5, 2.2), (0, 0, 0.4), (5, 1.0), 240, (0.85, 0.92, 1))
soft_light((-5.5, -2.5, 1.6), (-1.5, 0, 0.5), (3, 0.8), 160)

VIEW = {  # eye, aim, lens, in car space
    "r1": ((-3.30, 0.80, 0.55), (-1.95, 0.42, 0.0), 45), "r2": ((-3.5, 0.45, 0.0), (-2.0, 0.42, 0.0), 40), "r3": ((-2.9, 1.35, 0.35), (-1.8, 0.45, 0.0), 40), "r4": ((-3.0, 0.62, 1.35), (-2.05, 0.55, 0.35), 45), "fw": ((3.9, 0.85, 1.5), (2.55, 0.18, 0.55), 45), "fe": ((2.6, 0.45, 2.1), (2.55, 0.18, 0.85), 60),
    "eye": ((0.03, 0.775, 0.0), (0.62, 0.62, 0.0), 21), "hands": ((0.03, 0.80, 0.10), (0.40, 0.575, 0.06), 34), "hand": ((0.05, 0.84, 0.13), (0.36, 0.575, 0.12), 60), "tcam": ((-0.30, 1.115, 0.0), (0.9, 0.86, 0), 24), "over": ((-0.05, 1.75, 0.35), (0.16, 0.62, 0.0), 45), "halo": ((1.9, 1.15, 1.5), (0.30, 0.78, 0), 60), "backs": ((1.10, 0.95, 0.55), (0.35, 0.58, 0.05), 40), "in": ((0.75, 0.98, 0.0), (0.0, 0.55, 0), 28),
    "front": ((6.4, 1.45, 3.9), (0.45, 0.32, 0.0), 52), "side": ((0.25, 0.9, 8.6), (0.25, 0.42, 0), 50), "rear": ((-5.8, 1.75, 3.9), (-0.3, 0.36, 0), 50), "top": ((0.6, 8.6, 1.6), (0.25, 0.3, 0), 50),
    "pod": ((2.2, 1.05, 2.9), (0.1, 0.42, 0.45), 62), "podtop": ((0.3, 1.9, 2.3), (-0.45, 0.45, 0.3), 58), "nose": ((4.5, 0.85, 1.5), (2.2, 0.28, 0.25), 58), "tail": ((-4.4, 1.0, 1.5), (-1.9, 0.45, 0.15), 58),
    "wheel": ((2.9, 0.55, 2.7), (1.75, 0.36, 0.7), 60), "cockpit": ((2.0, 1.55, 1.1), (0.25, 0.72, 0), 58), "low": ((4.6, 0.32, 1.9), (1.0, 0.3, 0.2), 50), "head": ((5.8, 0.75, 0.0), (0, 0.45, 0), 60), "back": ((-5.4, 0.9, 0.0), (0, 0.45, 0), 58), "under": ((1.6, 0.35, 2.6), (0.2, 0.2, 0.5), 50),
}
cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); sc.collection.objects.link(co); sc.camera = co
os.makedirs(out, exist_ok=True)
for v in views.split(","):
    e, a, f = VIEW[v]
    E, T = Vector((e[0], -e[2], e[1])), Vector((a[0], -a[2], a[1]))
    co.location = E
    co.rotation_euler = (T - E).to_track_quat("-Z", "Y").to_euler()
    cam.lens = f
    cam.clip_start = 0.01
    for o in sc.objects:
        if "head" in o:
            o.hide_render = v in ("eye", "hands", "in")
    sc.render.filepath = os.path.join(out, v + ".jpg")
    bpy.ops.render.render(write_still=True)
print("rendered", round(time.time() - t0, 1), "s")
