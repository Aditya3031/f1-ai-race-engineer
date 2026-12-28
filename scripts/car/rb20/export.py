"""
blender --background painted.blend --python export.py -- <file.glb> <triangles of the body> <angle for the marks> <lift in mm> [smallest mark in m] [no-marks | bare]

One game version of the car as .glb: body, four wheels that turn about their axles, steering wheel. Marks stay separate objects, so a
version without sponsor names is made with "no-marks". Materials are plain ones (colour, metal, roughness, clear coat), without textures.
"""
import json
import math
import os
import re
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

a = sys.argv[sys.argv.index("--") + 1:]
OUT, BUDGET, ANGLE, LIFT, MARKS = a[0], int(a[1]), math.radians(float(a[2])), float(a[3]) / 1000, "no-marks" not in a
REACH = 0.045 if BUDGET > 200000 else 0.06 if BUDGET > 50000 else 0.10  # longest edge of a mark
R, STILL = 0.36, ("caliper", "drum")
METAL = {"Rim": 1, "Nut": 1, "Metal": 1, "Titanium": 1, "Inconel": 1, "Screw": 1, "Mirror": 1, "Caliper": 1}
STEER = ("Steering wheel", "Button", "Grip", "Display", "Shift lights", "Pointer", "Rotary", "Thumb wheel", "Wheel screws", "Gear paddle", "Clutch paddle", "Quick release")


def group(o):
    m = re.match(r"(Front|Rear) (.*) ([LR])$", o.name.replace(" inside", ""))
    t = re.match(r"(Front|Rear) tyre ([LR]) ", o.name)
    if t:
        return f"Wheel {t[1]} {t[2]}"
    if m and any(c.name in ("Wheels", "Tires") for c in o.users_collection):
        return f"Upright {m[1]} {m[3]}" if any(k in m[2] for k in STILL) else f"Wheel {m[1]} {m[3]}"
    return "Steering" if o.name.startswith(STEER) else "Body"


dg = bpy.context.evaluated_depsgraph_get()
decals = [o for o in bpy.data.collections["Decals"].all_objects if o.type == "MESH"]
D = {o.name for o in decals}
OTHER = os.environ.get("LIVERY")  # the livery file of another car; its layers are then kept apart, so that lettering never sinks into the paint below
KIND = sorted(((e["name"], e["group"], e.get("lift", 0.25)) for e in json.load(open(OTHER or os.path.join(os.path.dirname(os.path.abspath(__file__)), "livery.json"), encoding="utf-8"))["areas"]), key=lambda e: -len(e[0]))
if OTHER:
    REACH *= 0.7
for o in decals:
    o["group"], up = next(((g, u) for n, g, u in KIND if o.name.startswith(n)), ("paint", 0.25))
    o["lift"] = LIFT * (1 + (max(0, up - 0.25) / 0.08 if OTHER else 0))
SMALL = float(a[4]) if len(a) > 4 and a[4][0].isdigit() else 0.0  # marks smaller than this (m) are left out
decals = [o for o in decals if max(o.dimensions) >= SMALL]
if "bare" in a:  # nothing but the body: the paint is baked into a texture, see bake.py
    decals = []
if not MARKS:
    decals = [o for o in decals if o.get("group") != "marks"]
light = bpy.data.collections.get("Lighting")
solid = [o for o in bpy.data.objects if o.type == "MESH" and o.name not in D and not (light and o.name in light.objects)]


def bake(o):
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    me.transform(o.matrix_world)
    return me


S = []
for o in solid:
    me = bake(o)
    if not me.polygons:
        continue
    me.calc_loop_triangles()
    ar = np.empty(len(me.polygons), np.float32)
    me.polygons.foreach_get("area", ar)
    if not np.isfinite(ar).all():
        print("area not finite:", o.name, int((~np.isfinite(ar)).sum()))
    S.append([o, me, len(me.loop_triangles), float(np.nan_to_num(ar, nan=0, posinf=0, neginf=0).sum())])
w = np.array([(n**0.5) * (s**0.5 + 0.02) for _, _, n, s in S])
n = np.array([q[2] for q in S], float)
lo, hi = 0.0, 1e9
for _ in range(80):
    k = (lo + hi) / 2
    lo, hi = (k, hi) if np.minimum(n, np.maximum(k * w, 8)).sum() < BUDGET else (lo, k)
print("source triangles", int(n.sum()), "k", lo, flush=True)
want = np.minimum(n, np.maximum(lo * w, 8))
sc = bpy.context.scene
new = bpy.data.collections.new("Export")
sc.collection.children.link(new)
parts, V, F, tot = {}, [], [], 0
for (o, me, cnt, _), t in zip(S, want):
    q = bpy.data.objects.new("x", me)
    new.objects.link(q)
    if t < cnt * 0.98:
        d = q.modifiers.new("d", "DECIMATE")
        d.ratio = max(1e-4, t / cnt)
        d.use_collapse_triangulate = True
    parts.setdefault(group(o), []).append(q)
dg = bpy.context.evaluated_depsgraph_get()
for qs in parts.values():
    for q in qs:
        me = bpy.data.meshes.new_from_object(q.evaluated_get(dg), depsgraph=dg)
        q.modifiers.clear()
        q.data = me
        me.calc_loop_triangles()
        k = len(V)
        V += [v.co.copy() for v in me.vertices]
        F += [tuple(i + k for i in t.vertices) for t in me.loop_triangles]
        tot += len(me.loop_triangles)
print("body triangles", tot, flush=True)
tree = BVHTree.FromPolygons(V, F)
marks = 0
for o in decals:
    me = bake(o)
    b = bmesh.new()
    b.from_mesh(me)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-5)
    bmesh.ops.dissolve_limit(b, angle_limit=ANGLE, use_dissolve_boundaries=False, verts=b.verts, edges=b.edges)
    bmesh.ops.triangulate(b, faces=b.faces)
    # large areas need points in between to follow the body
    for _ in range(6):
        long = [e for e in b.edges if e.calc_length() > REACH]
        if not long:
            break
        bmesh.ops.subdivide_edges(b, edges=long, cuts=1)
        bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 3])
    b.normal_update()
    put = []
    for v in b.verts:
        g = v.normal
        h = tree.ray_cast(v.co + g * 0.008, -g, 0.020)
        put.append((h[0] if h[0] else v.co) + g * o["lift"])
    for v, p in zip(b.verts, put):
        v.co = p
    marks += len(b.faces)
    b.to_mesh(me)
    b.free()
    q = bpy.data.objects.new("x", me)
    new.objects.link(q)
    parts.setdefault(group(o) + (" marks" if o.get("group") == "marks" else " paint"), []).append(q)
print("mark triangles", marks, flush=True)
for m in bpy.data.materials:
    if not m.node_tree or not m.users:
        continue
    old = m.node_tree.nodes.get("Principled BSDF")
    g = lambda s, d: d if old is None or old.inputs[s].is_linked else old.inputs[s].default_value
    rough, coat, cr, metal, col = g("Roughness", 0.4), g("Coat Weight", 0.5), g("Coat Roughness", 0.12), METAL.get(m.name, 0), tuple(m.diffuse_color)
    m.node_tree.nodes.clear()
    b = m.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    e = m.node_tree.nodes.new("ShaderNodeOutputMaterial")
    m.node_tree.links.new(b.outputs[0], e.inputs[0])
    for s, v in (("Base Color", col), ("Roughness", rough), ("Metallic", metal), ("Coat Weight", coat), ("Coat Roughness", cr)):
        b.inputs[s].default_value = v
    m.use_backface_culling = False
root = bpy.data.objects.new("RB20", None)
new.objects.link(root)
for name, qs in parts.items():
    bpy.ops.object.select_all(action="DESELECT")
    for q in qs:
        q.select_set(True)
    bpy.context.view_layer.objects.active = qs[0]
    if len(qs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    m = re.match(r"Wheel (Front|Rear) ([LR])", name)
    if m:
        c = Vector((1.8 if m[1] == "Front" else -1.8, 0.0, R))
        o.data.transform(__import__("mathutils").Matrix.Translation(-c))
        o.location = c
    o.data.validate()
    o.parent = root
bpy.ops.object.select_all(action="DESELECT")
for o in new.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_texcoords=False, export_apply=False, export_yup=True, export_draco_mesh_compression_enable=False)
print("exported", OUT, tot + marks, "triangles", len(parts), "parts", flush=True)
