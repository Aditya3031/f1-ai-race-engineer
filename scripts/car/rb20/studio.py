"""
Photo studio for the finished car: a floor that runs into the backdrop without a visible edge, large soft lights, and the ten standard views.

    blender --background car.blend --python studio.py -- <folder> [views, or "all"] [samples] [width]
"""
import math
import os
import sys
import time

import bpy
from mathutils import Vector

FAR = (0.300, 0.315, 0.340)  # backdrop at the height of the horizon
HIGH = (0.050, 0.055, 0.065)  # and at the top of the picture

# eye, target, lens in mm (or the width of the view in metres, as a negative number), shape of the picture, aperture
VIEWS = {
    "01_front": ((14, 0, 0.56), (0, 0, 0.56), -2.70, 0.5625, 0),
    "02_rear": ((-14, 0, 0.56), (0, 0, 0.56), -2.70, 0.5625, 0),
    "03_side": ((0.33, 14, 0.62), (0.33, 0, 0.62), -6.10, 0.36, 0),
    "04_top": ((0.33, 0.001, 14), (0.33, 0, 0), -6.10, 0.42, 0),
    "05_front_three_quarter": ((6.6, 3.8, 1.55), (0.62, -0.10, 0.44), 52, 0.5625, 0),
    "06_rear_three_quarter": ((-6.1, 4.0, 1.85), (-0.02, -0.02, 0.42), 50, 0.5625, 0),
    "07_cockpit": ((-0.22, 0.40, 1.46), (0.72, 0.0, 0.62), 40, 0.5625, 0),
    "08_front_wing": ((4.25, 1.55, 0.95), (2.66, 0.36, 0.24), 52, 0.5625, 0),
    "09_rear_wing": ((-4.2, 1.75, 1.35), (-2.12, 0.0, 0.64), 58, 0.5625, 0),
    "10_wheel": ((2.75, 3.0, 0.62), (1.80, 0.86, 0.36), 85, 0.5625, 0),
}


def _backdrop(nt):
    """colour of the backdrop by height in the picture, used by the world and by the far floor alike"""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sx = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Window"], sx.inputs[0])
    cr = nt.nodes.new("ShaderNodeValToRGB")
    cr.color_ramp.interpolation = "EASE"
    cr.color_ramp.elements[0].position, cr.color_ramp.elements[0].color = 0.45, (*FAR, 1)
    cr.color_ramp.elements[1].position, cr.color_ramp.elements[1].color = 1.0, (*HIGH, 1)
    nt.links.new(sx.outputs["Y"], cr.inputs[0])
    return cr.outputs[0]


def _light(coll, name, loc, to, sx, sy, power, colour=(1, 1, 1)):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.size_y, d.energy, d.color = "RECTANGLE", sx, sy, power, colour
    o = bpy.data.objects.new(name, d)
    coll.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    o.visible_camera = False
    return o


def build(scene=None):
    """Adds the collection "Lighting": floor, backdrop, lights and one camera for each view."""
    sc = scene or bpy.context.scene
    old = bpy.data.collections.get("Lighting")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o)
    else:
        old = bpy.data.collections.new("Lighting")
        sc.collection.children.link(old)
    c = old
    # backdrop: the camera sees the gradient, reflections see a dim room
    w = bpy.data.worlds.new("Studio")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    out = nt.nodes["World Output"]
    room = nt.nodes["Background"]
    room.inputs[0].default_value = (0.50, 0.54, 0.60, 1)
    room.inputs[1].default_value = 0.32
    seen = nt.nodes.new("ShaderNodeBackground")
    nt.links.new(_backdrop(nt), seen.inputs[0])
    lp = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
    nt.links.new(room.outputs[0], mix.inputs[1])
    nt.links.new(seen.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    # floor
    me = bpy.data.meshes.new("Studio floor")
    me.from_pydata([(-60, -60, 0), (60, -60, 0), (60, 60, 0), (-60, 60, 0)], [], [(0, 1, 2, 3)])
    fl = bpy.data.objects.new("Studio floor", me)
    c.objects.link(fl)
    m = bpy.data.materials.new("Studio floor")
    m.use_nodes = True
    me.materials.append(m)
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.105, 0.110, 0.118, 1)
    b.inputs["Roughness"].default_value = 0.34
    b.inputs["Specular IOR Level"].default_value = 0.35
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    ln = nt.nodes.new("ShaderNodeVectorMath")
    ln.operation = "LENGTH"
    nt.links.new(geo.outputs["Position"], ln.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.interpolation_type = "SMOOTHERSTEP"
    mr.inputs["From Min"].default_value, mr.inputs["From Max"].default_value = 2.6, 11.0
    nt.links.new(ln.outputs["Value"], mr.inputs["Value"])
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(_backdrop(nt), em.inputs[0])
    mx = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mr.outputs[0], mx.inputs[0])
    nt.links.new(b.outputs[0], mx.inputs[1])
    nt.links.new(em.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], nt.nodes["Material Output"].inputs[0])
    # lights: one long box above, a strip on either side for the edge of the bodywork, two behind, one in front
    _light(c, "Top box", (0.2, 0.0, 3.9), (0.2, 0, 0), 6.4, 1.5, 330)
    _light(c, "Strip left", (0.6, 4.6, 1.9), (0.2, 0, 0.45), 6.0, 0.7, 260, (1.0, 0.97, 0.93))
    _light(c, "Strip right", (0.6, -4.6, 1.9), (0.2, 0, 0.45), 6.0, 0.7, 170, (0.92, 0.96, 1.0))
    _light(c, "Front box", (6.4, 1.2, 2.4), (1.6, 0, 0.35), 2.4, 1.2, 150)
    _light(c, "Rear box", (-6.2, -1.4, 2.6), (-1.6, 0, 0.5), 2.6, 1.1, 170, (0.92, 0.96, 1.0))
    for n, (eye, to, lens, shape, stop) in VIEWS.items():
        cam = bpy.data.cameras.new(n)
        o = bpy.data.objects.new("Camera " + n, cam)
        c.objects.link(o)
        o.location = eye
        o.rotation_euler = (Vector(to) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        cam.clip_start, cam.clip_end = 0.02, 200
        if lens < 0:
            cam.type, cam.ortho_scale = "ORTHO", -lens
        else:
            cam.lens = lens
        if stop:
            cam.dof.use_dof, cam.dof.aperture_fstop, cam.dof.focus_distance = True, stop, (Vector(to) - Vector(eye)).length
    return c


def settings(sc, samples=96):
    sc.render.engine = "CYCLES"
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "OPTIX"
    p.get_devices()
    for d in p.devices:
        d.use = d.type == "OPTIX"
    sc.cycles.device = "GPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces, sc.cycles.glossy_bounces, sc.cycles.transmission_bounces = 8, 5, 6
    sc.cycles.sample_clamp_indirect = 6
    sc.render.use_persistent_data = True
    sc.view_settings.view_transform = "Khronos PBR Neutral"


def render(folder, views, samples=96, width=1920):
    sc = bpy.context.scene
    settings(sc, samples)
    os.makedirs(folder, exist_ok=True)
    for v in views:
        t = time.time()
        sc.camera = bpy.data.objects["Camera " + v]
        sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = width, int(width * VIEWS[v][3]), 100
        sc.render.filepath = os.path.join(folder, v + ".png")
        bpy.ops.render.render(write_still=True)
        print("view", v, round(time.time() - t, 1), "s", flush=True)


if __name__ == "__main__":
    a = sys.argv[sys.argv.index("--") + 1:]
    vs = list(VIEWS) if len(a) < 2 or a[1] == "all" else [v for v in VIEWS if any(v.startswith(q) or v.endswith(q) for q in a[1].split(","))]
    build()
    render(a[0], vs, int(a[2]) if len(a) > 2 else 96, int(a[3]) if len(a) > 3 else 1920)
