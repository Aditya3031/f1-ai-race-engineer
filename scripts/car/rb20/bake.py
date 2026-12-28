"""
blender --background --factory-startup --python bake.py -- <detailed.glb> <bare.glb> <out.glb> [size of the texture]

Bakes the colours, roughness and metal of the detailed game version, marks included, into one texture sheet on a light body.
"""
import os
import sys
import tempfile

import bpy

a = sys.argv[sys.argv.index("--") + 1:]
SIZE = int(a[3]) if len(a) > 3 else 4096
bpy.ops.wm.read_factory_settings(use_empty=True)


def load(path):
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in old]


def pick(objs, act=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = act or objs[0]


high = [o for o in load(a[0]) if o.type == "MESH"]
low_all = load(a[1])
low = [o for o in low_all if o.type == "MESH"]
for o in low:
    o.data.materials.clear()
    for p in o.data.polygons:
        p.material_index = 0
pick(low)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=1.05, island_margin=0.0012, area_weight=0.0, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")
mat = bpy.data.materials.new("RB20 baked")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes["Principled BSDF"]
for o in low:
    o.data.materials.append(mat)

values = {}
for o in high:
    for s in o.material_slots:
        m = s.material
        b = m.node_tree.nodes.get("Principled BSDF")
        values[m.name] = (m, tuple(b.inputs["Base Color"].default_value)[:3], b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value)
for m, *_ in values.values():
    m.node_tree.nodes.clear()
    e = m.node_tree.nodes.new("ShaderNodeEmission")
    t = m.node_tree.nodes.new("ShaderNodeOutputMaterial")
    m.node_tree.links.new(e.outputs[0], t.inputs[0])
sc = bpy.context.scene
sc.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "OPTIX"
pr.get_devices()
for d in pr.devices:
    d.use = d.type == "OPTIX"
sc.cycles.device = "GPU"
bk = sc.render.bake
bk.use_selected_to_active, bk.cage_extrusion, bk.max_ray_distance, bk.margin = True, 0.007, 0.020, 8


def sheet(name, colour, space, samples):
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    img.colorspace_settings.name = space
    n = nt.nodes.new("ShaderNodeTexImage")
    n.image = img
    nt.nodes.active = n
    for m, *v in values.values():
        next(q for q in m.node_tree.nodes if q.type == "EMISSION").inputs[0].default_value = (*colour(*v), 1)
    sc.cycles.samples = samples
    for k, o in enumerate(low):
        bk.use_clear = k == 0
        # each part only from its own counterparts, so that a wheel is not painted with the body behind it
        pick([h for h in high if h.name.split(".")[0].replace(" marks", "").replace(" paint", "") == o.name.split(".")[0]] + [o], o)
        bpy.ops.object.bake(type="EMIT")
    img.filepath_raw = os.path.join(tempfile.gettempdir(), name + ".png")
    img.file_format = "PNG"
    img.save()
    return n


c = sheet("rb20_colour", lambda col, r, m: col, "sRGB", 16)
o_ = sheet("rb20_surface", lambda col, r, m: (1, r, m), "Non-Color", 4)
sep = nt.nodes.new("ShaderNodeSeparateColor")
nt.links.new(c.outputs[0], bsdf.inputs["Base Color"])
nt.links.new(o_.outputs[0], sep.inputs[0])
nt.links.new(sep.outputs[1], bsdf.inputs["Roughness"])
nt.links.new(sep.outputs[2], bsdf.inputs["Metallic"])
bsdf.inputs["Coat Weight"].default_value, bsdf.inputs["Coat Roughness"].default_value = 0.35, 0.2
pick(low_all)
bpy.ops.export_scene.gltf(filepath=a[2], export_format="GLB", use_selection=True, export_image_format="JPEG", export_jpeg_quality=90)
print("baked", sum(len(o.data.polygons) for o in low), "triangles", round(os.path.getsize(a[2]) / 1e6, 2), "MB")
