"""
blender --background --factory-startup --python export.py -- <folder>

Writes the finished car for ../pack.mjs (car.raw: three levels of detail with soft
shading baked in) and the shape of its skin for ../paint_liveries.py (skin.f32).
Needs CAR_KEEP to name the file made by ../keep.mjs.
"""
import json, math, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from lib import *
import car as design

out = sys.argv[sys.argv.index("--") + 1]
t0 = time.time()
say = lambda *a: print(f"{time.time() - t0:5.1f}s", *a, flush=True)


def solid(parts, only=None):
    """One mesh out of many parts, corners split where the surface has an edge."""
    pos, nor, zone, kind, weight, mask, idx, base = [], [], [], [], [], [], [], 0
    for p in parts:
        if only and not only(p):
            continue
        me = mesh_of(p)
        me.calc_loop_triangles()
        nl, nt = len(me.loops), len(me.loop_triangles)
        lv, ln, tl = np.zeros(nl, np.int32), np.zeros(nl * 3), np.zeros(nt * 3, np.int32)
        me.loops.foreach_get("vertex_index", lv)
        me.corner_normals.foreach_get("vector", ln)
        me.loop_triangles.foreach_get("loops", tl)
        ln = ln.reshape(-1, 3)
        N = np.stack([ln[:, 0], ln[:, 2], -ln[:, 1]], 1)  # back to car space
        key = np.concatenate([lv[:, None], np.round(N * 60).astype(np.int32)], 1)
        _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
        back = back.reshape(-1)
        v = lv[first]
        T = back[tl].reshape(-1, 3)
        P = p.v[v]
        area = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1)
        T = T[area > 1e-10]
        pos.append(P); nor.append(N[first]); weight.append(p.weight[v]); mask.append(p.mask[v])
        zone.append(np.full(len(v), p.zone)); kind.append(np.full(len(v), p.kind))
        idx.append(T + base)
        base += len(v)
        bpy.data.meshes.remove(me)
    c = np.concatenate
    return dict(pos=c(pos), nor=c(nor), zone=c(zone), kind=c(kind), weight=c(weight), mask=c(mask), idx=c(idx))


# ------------------------------------------------------------------ soft shading


def studio():
    clear()
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    pr = bpy.context.preferences.addons["cycles"].preferences
    pr.compute_device_type = "OPTIX"
    pr.get_devices()
    for d in pr.devices:
        d.use = d.type == "OPTIX"
    sc.cycles.device = "GPU"
    sc.cycles.samples = 64
    sc.render.use_persistent_data = True
    m = bpy.data.materials.new("sky")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    o, e = n.new("ShaderNodeOutputMaterial"), n.new("ShaderNodeEmission")
    s = None
    for reach, w in m_reach:  # what is close shades more than what is far
        a = n.new("ShaderNodeAmbientOcclusion")
        a.samples = 16
        a.inputs["Distance"].default_value = reach
        k = n.new("ShaderNodeMath"); k.operation = "MULTIPLY"; k.inputs[1].default_value = w
        l.new(a.outputs["AO"], k.inputs[0])
        if s:
            p = n.new("ShaderNodeMath"); p.operation = "ADD"
            l.new(s, p.inputs[0]); l.new(k.outputs[0], p.inputs[1])
            s = p.outputs[0]
        else:
            s = k.outputs[0]
    l.new(s, e.inputs["Strength"])
    l.new(e.outputs[0], o.inputs[0])
    return sc, m


def place(sc, m, mat, at=(0, 0, 0), side=1, turn=False):
    v = to_blender(m["pos"])
    me = bpy.data.meshes.new("m")
    me.from_pydata(v.tolist(), [], m["idx"].tolist())
    me.update()
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.normals_split_custom_set_from_vertices(to_blender(m["nor"]).tolist())
    c = me.color_attributes.new("ao", "FLOAT_COLOR", "POINT")
    me.color_attributes.active_color = c
    me.materials.append(mat)
    o = bpy.data.objects.new("m", me)
    sc.collection.objects.link(o)
    o.location = (at[0], -at[2] * side, at[1])
    if side < 0:
        if turn:
            o.rotation_euler = (0, 0, PI)
        else:
            o.scale = (1, -1, 1)
    return o


def bake(sc, targets):
    for o in sc.objects:
        o.select_set(False)
    got = []
    for o in targets:
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type="EMIT", target="VERTEX_COLORS")
        o.select_set(False)
        a = np.zeros(len(o.data.vertices) * 4)
        o.data.color_attributes["ao"].data.foreach_get("color", a)
        got.append(a.reshape(-1, 4)[:, 0].copy())
    return got


def heal(m, a):
    """Corners buried in another part are black; let them take the shade of the visible surface beside them."""
    a = a.copy()
    T = m["idx"]
    E = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    E = np.concatenate([E, E[:, ::-1]])
    dark = a < 0.035
    for _ in range(3):
        ok = dark[E[:, 0]] & ~dark[E[:, 1]]
        s, n = np.zeros(len(a)), np.zeros(len(a))
        np.add.at(s, E[ok, 0], a[E[ok, 1]]); np.add.at(n, E[ok, 0], 1)
        f = n > 0
        a[f] = s[f] / n[f] * 0.8
        dark = dark & ~f
    return a


HIN = A(design.HINGE[0], design.HINGE[1], 0)
result, first = {}, None
for L in range(3):
    c = design.build(L)
    body, fl = solid(c.parts), solid(c.flap.parts)
    wh = {k: solid(w["parts"]) for k, w in c.wheels.items()}
    say("turned the right way out:", " ".join(sorted(set(c.turned))))
    if L == 0:
        first = c
    m_reach = ((0.12, 0.45), (0.55, 0.55))
    sc, mat = studio()
    B, F = place(sc, body, mat), place(sc, dict(fl, pos=fl["pos"] + HIN), mat)
    place(sc, body, mat, side=-1), place(sc, dict(fl, pos=fl["pos"] + HIN), mat, side=-1)
    for k, w in c.wheels.items():
        for s in (1, -1):
            place(sc, wh[k], mat, w["at"], s, True)
    open_ = bake(sc, (B, F))
    bpy.ops.mesh.primitive_plane_add(size=30)
    bpy.context.object.data.materials.append(mat)
    road = bake(sc, (B, F))
    for m, a, b in zip((body, fl), open_, road):
        m["ao"] = heal(m, 0.7 * a + 0.3 * b)
    # wheels turn, so only their own hollows may darken them
    m_reach = ((0.05, 0.4), (0.2, 0.6))
    for k in wh:
        sc, mat = studio()
        wh[k]["ao"] = heal(wh[k], bake(sc, [place(sc, wh[k], mat)])[0])
    for k, m in ((f"body{L}", body), (f"flap{L}", fl), (f"wheelF{L}", wh["F"]), (f"wheelR{L}", wh["R"])):
        result[k] = m
    full = 2 * (len(body["idx"]) + len(fl["idx"])) + 2 * (len(wh["F"]["idx"]) + len(wh["R"]["idx"]))
    say(f"level {L}: body {len(body['idx'])} triangles {len(body['pos'])} corners, flap {len(fl['idx'])}, wheels {len(wh['F']['idx'])} {len(wh['R']['idx'])}, whole car {full}")

# ------------------------------------------------------------------ files

os.makedirs(out, exist_ok=True)
with open(os.path.join(out, "car.raw"), "wb") as f:
    h = json.dumps([[k, len(m["pos"]), len(m["idx"]) * 3] for k, m in result.items()]).encode()
    h += b" " * (-len(h) % 4)
    f.write(np.uint32(len(h)).tobytes() + h)
    for m in result.values():
        n = len(m["pos"])
        f.write(m["pos"].astype("<f4").tobytes() + m["nor"].astype("<f4").tobytes())
        f.write(np.stack([m["zone"], m["ao"], m["kind"], m["weight"], m["mask"]]).astype("<f4").tobytes())
        f.write(m["idx"].astype("<u4").tobytes())

# The skin as the livery painter sees it: 160 angles (straight down to straight up) for each of
# 550 stations, distance from an axis inside the car. Same axis as in the replay's carlook.ts.
skin = solid(first.parts, lambda p: p.name in ("shell", "pod", "cover", "intake", "fin"))
keep = (skin["mask"][skin["idx"]] < 0.5).all(1)
tree = BVHTree.FromPolygons(skin["pos"].tolist(), skin["idx"][keep].tolist())
W, H = 550, 160
S = np.zeros((H, W, 2), np.float32)
for i in range(W):
    x = clamp(-2.5 + 5.5 * (i + 0.5) / W, -2.095, 2.972)
    axis = 0.42 - 0.165 * float(step(1, 2.9, x)) - 0.09 * (1 - float(step(-2.15, -1.8, x)))
    r = 0.0
    hit = []
    for j in range(H):
        a = (j + 0.5) / H * PI
        d = Vector((0, -math.cos(a), math.sin(a)))
        p, *_ = tree.ray_cast(Vector((x, axis, 0)) + d * 1.3, -d, 1.3)
        hit.append((p - Vector((x, axis, 0))).length if p else np.nan)
    hit = np.array(hit)
    ok = ~np.isnan(hit)
    hit = np.interp(np.arange(H), np.arange(H)[ok], hit[ok]) if ok.any() else np.full(H, 0.05)
    a = (np.arange(H) + 0.5) / H * PI
    S[:, i, 0], S[:, i, 1] = axis - np.cos(a) * hit, np.sin(a) * hit
S.tofile(os.path.join(out, "skin.f32"))
say("written")
