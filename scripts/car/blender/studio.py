"""blender --background --python studio.py -- <out.png> [samples]   light on the showroom's floor under and around the car

The menu's studio has a glossy dark floor below rows of light bars. How the car shades that floor is traced once here;
components/game/menu/showroom.ts draws the bars at the same places."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from lib import *
import car as design

out, *rest = sys.argv[sys.argv.index("--") + 1:]
clear()
sc = bpy.context.scene
sc.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "OPTIX"
pr.get_devices()
for d in pr.devices:
    d.use = d.type == "OPTIX"
sc.cycles.device = "GPU"
sc.cycles.samples = int(rest[0]) if rest else 512
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 4
W, D = 11.0, 7.0                      # metres of floor covered, along and across the car
sc.render.resolution_x, sc.render.resolution_y = 704, 448
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "BW"
sc.render.image_settings.color_depth = "16"
sc.view_settings.view_transform = "Raw"


def material(name, rgb, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = 0.8
    if emit:
        p.inputs["Emission Color"].default_value = (1, 1, 1, 1)
        p.inputs["Emission Strength"].default_value = emit
    return m


dark = material("car", (0.03,) * 3)
model = design.build(1)
for p in model.flap.parts:
    p.v = p.v + A(design.HINGE[0], design.HINGE[1], 0)
parts = [(p, (0, 0, 0)) for p in model.parts + model.flap.parts]
for w in model.wheels.values():
    parts += [(p, w["at"]) for p in w["parts"]]
for p, at in parts:
    for side in (1, -1):
        me = mesh_of(p)
        me.materials.append(dark)
        o = bpy.data.objects.new(p.name, me)
        o.location = (at[0], -at[2] * side, at[1])
        o.scale = (1, side, 1)
        o.visible_camera = False
        sc.collection.objects.link(o)

bpy.ops.mesh.primitive_plane_add(size=60)
bpy.context.object.data.materials.append(material("floor", (0.5,) * 3))
bar = material("bar", (0, 0, 0), 9.0)
for i in range(-3, 4):                # seven bars across the car, 1.7 m apart
    bpy.ops.mesh.primitive_plane_add(size=1, location=(i * 1.7, 0, 3.9), rotation=(math.pi, 0, 0))
    o = bpy.context.object
    o.scale = (0.22, 6.4, 1)
    o.visible_camera = False
    o.data.materials.append(bar)
sc.world = bpy.data.worlds.new("w")
sc.world.color = (0.012,) * 3

cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.data.type = "ORTHO"
cam.data.ortho_scale = W
cam.location = (0, 0, 20)
sc.collection.objects.link(cam)
sc.camera = cam
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print("floor traced")
