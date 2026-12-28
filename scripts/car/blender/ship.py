"""A finished model: pieces by material, soft shading traced into them, the file for the browser, studio pictures."""
import json, os
import bpy
import numpy as np
from mathutils import Vector

swap = lambda v: np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


class Ship:
    def __init__(self):
        self._got, self.repeat, self.ao, self.rig = {}, {}, {}, {}

    def add(self, name, v, k, n):
        """Corners, triangles and normals of a piece; a name "group:material" belongs to a part that is drawn several times."""
        a = self._got.setdefault(name, [[], [], [], 0])
        a[0].append(v)
        a[1].append(np.asarray(k) + a[3])
        a[2].append(n)
        a[3] += len(v)

    @property
    def parts(self):
        return {z: tuple(np.concatenate(q) for q in a[:3]) for z, a in self._got.items()}

    def _times(self, name):
        return len(self.repeat.get(name.split(":")[0], [0])) if ":" in name else 1

    def count(self):
        return {**{z: len(p[1]) for z, p in self.parts.items()}, "all": sum(len(p[1]) * self._times(z) for z, p in self.parts.items())}

    def corners(self):
        return sum(len(p[0]) for p in self.parts.values())

    # -------------------------------------------------------------- Blender

    def _stage(self):
        sc = bpy.context.scene
        for o in list(sc.objects):
            bpy.data.objects.remove(o)
        sc.render.engine = "CYCLES"
        pr = bpy.context.preferences.addons["cycles"].preferences
        pr.compute_device_type = "OPTIX"
        pr.get_devices()
        for d in pr.devices:
            d.use = d.type == "OPTIX"
        sc.cycles.device = "GPU"
        return sc

    def _put(self, name, mat, at=None, side=1):
        v, k, n = self.parts[name]
        me = bpy.data.meshes.new(name)
        me.from_pydata(swap(v).tolist(), [], k.tolist())
        me.update()
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        me.normals_split_custom_set_from_vertices(swap(n).tolist())
        me.color_attributes.active_color = me.color_attributes.new("ao", "FLOAT_COLOR", "POINT")
        me.materials.append(mat)
        o = bpy.data.objects.new(name, me)
        if at:
            o.location, o.rotation_euler = (at[0], -at[2], at[1]), (0, 0, 0 if side > 0 else np.pi)
        bpy.context.scene.collection.objects.link(o)
        return o

    def _all(self, mat):
        out = {}
        for z in self.parts:
            if ":" in z:
                for at, s in self.repeat.get(z.split(":")[0], [((0, 0, 0), 1)]):
                    self._put(z, mat(z), at, s)
            else:
                out[z] = self._put(z, mat(z))
        return out

    def shade(self, reach, ground=True):
        """How much of the sky each corner sees, 0..1. Parts drawn several times are shaded by themselves alone, as they turn."""
        sc = self._stage()
        m = bpy.data.materials.new("sky")
        m.use_nodes = True
        t = m.node_tree
        t.nodes.clear()
        o, e, a = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeEmission"), t.nodes.new("ShaderNodeAmbientOcclusion")
        a.samples, a.inputs["Distance"].default_value = 16, reach
        t.links.new(a.outputs["AO"], e.inputs["Strength"])
        t.links.new(e.outputs[0], o.inputs[0])
        sc.cycles.samples = 48

        def bake(objs):
            for z, o in objs.items():
                for q in sc.objects:
                    q.select_set(False)
                o.select_set(True)
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.bake(type="EMIT", target="VERTEX_COLORS")
                c = np.zeros(len(o.data.vertices) * 4)
                o.data.color_attributes["ao"].data.foreach_get("color", c)
                self.ao[z] = np.clip(c.reshape(-1, 4)[:, 0], 0, 1)

        got = self._all(lambda _: m)
        if ground:
            bpy.ops.mesh.primitive_plane_add(size=30)
            bpy.context.object.data.materials.append(m)
        bake(got)
        for q in list(sc.objects):
            bpy.data.objects.remove(q)
        for g in {z.split(":")[0] for z in self.parts if ":" in z}:
            objs = {z: self._put(z, m) for z in self.parts if z.startswith(g + ":")}
            bake(objs)
            for q in objs.values():
                bpy.data.objects.remove(q)

    def write(self, path, zones, body):
        """
        The raw file for ../pack.mjs: everything that keeps its place as `body`, then each part that is drawn several
        times. zones: a list of materials, or their numbers as a function; self.rig: weight and mask of a piece's corners.
        """
        number = zones if callable(zones) else zones.index
        groups = {}
        for z, (v, k, n) in self.parts.items():
            g, m = z.split(":") if ":" in z else (body, z)
            groups.setdefault(g, []).append((v, k, n, np.full(len(v), number(m)), self.ao[z], *self.rig.get(z, (np.zeros(len(v)), np.zeros(len(v))))))
        head, blob = [], b""
        for g, all_ in groups.items():
            at = np.cumsum([0] + [len(p[0]) for p in all_])
            v, n, z, ao, weight, mask = (np.concatenate([p[i] for p in all_]) for i in (0, 2, 3, 4, 5, 6))
            k = np.concatenate([p[1] + o for p, o in zip(all_, at)])
            head.append([g, len(v), len(k) * 3])
            blob += v.astype("<f4").tobytes() + n.astype("<f4").tobytes() + np.stack([z, ao, z * 0, weight, mask]).astype("<f4").tobytes() + k.astype("<u4").tobytes()
        h = json.dumps(head).encode()
        h += b" " * (-len(h) % 4)
        with open(path, "wb") as f:
            f.write(np.uint32(len(h)).tobytes() + h + blob)

    def pictures(self, folder, views, where, look, samples=40, size=(1280, 720)):
        """look: material -> colour, metal, roughness, clear coat (above 1: light). where: view -> eye, aim, lens."""
        sc, mats = self._stage(), {}

        def material(z):
            z = z.split(":")[-1]
            if z not in mats:
                rgb, metal, rough, coat = look[z]
                q = mats[z] = bpy.data.materials.new(z)
                q.use_nodes = True
                b = q.node_tree.nodes["Principled BSDF"].inputs
                b["Base Color"].default_value, b["Metallic"].default_value, b["Roughness"].default_value = (*rgb, 1), metal, rough
                if coat > 1:
                    b["Emission Color"].default_value, b["Emission Strength"].default_value = (*rgb, 1), coat
                else:
                    b["Coat Weight"].default_value, b["Coat Roughness"].default_value = coat, 0.03
            return mats[z]

        self._all(material)
        sc.cycles.samples, sc.cycles.use_denoising, sc.cycles.max_bounces = samples, True, 5
        sc.render.resolution_x, sc.render.resolution_y = size
        sc.render.image_settings.file_format, sc.render.image_settings.quality = "JPEG", 90
        sc.view_settings.view_transform, sc.view_settings.look = "AgX", "AgX - Medium High Contrast"
        bpy.ops.mesh.primitive_plane_add(size=60)
        g = bpy.data.materials.new("ground")
        g.use_nodes = True
        g.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.1, 0.1, 0.105, 1)
        bpy.context.object.data.materials.append(g)
        w = sc.world = bpy.data.worlds.new("w")
        w.use_nodes = True
        b = w.node_tree.nodes["Background"].inputs
        b[0].default_value, b[1].default_value = (0.55, 0.62, 0.72, 1), 0.4
        for loc, to, area, power in (((0.5, 0, 4.4), (0.3, 0, 0), (7, 1.6), 600), ((2.5, -5, 2.4), (0, 0, 0.4), (6, 1.0), 340), ((-4.5, 4.5, 2.2), (0, 0, 0.4), (5, 1.0), 260), ((-5.5, -2.5, 1.6), (-1.5, 0, 0.5), (3, 0.8), 180), ((5.5, 2.0, 1.8), (1.5, 0, 0.5), (3, 0.8), 160)):
            l = bpy.data.lights.new("a", "AREA")
            l.shape, (l.size, l.size_y), l.energy = "RECTANGLE", area, power
            q = bpy.data.objects.new("a", l)
            q.location, q.rotation_euler = loc, (Vector(to) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
            sc.collection.objects.link(q)
        cam = bpy.data.cameras.new("c")
        eye = sc.camera = bpy.data.objects.new("c", cam)
        sc.collection.objects.link(eye)
        for v in views:
            e, a, cam.lens = where[v]
            E, Q = Vector((e[0], -e[2], e[1])), Vector((a[0], -a[2], a[1]))
            eye.location, eye.rotation_euler = E, (Q - E).to_track_quat("-Z", "Y").to_euler()
            sc.render.filepath = os.path.join(folder, v + ".jpg")
            bpy.ops.render.render(write_still=True)
