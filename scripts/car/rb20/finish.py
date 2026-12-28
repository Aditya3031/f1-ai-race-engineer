"""
blender --background painted.blend --python finish.py -- <folder> [samples] [width]

Adds the studio, saves the editable project <folder>/rb20.blend and renders the ten standard views to <folder>/renders.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import build
import studio

a = sys.argv[sys.argv.index("--") + 1:]
studio.build()
studio.settings(bpy.context.scene, 128)
bpy.context.scene.camera = bpy.data.objects["Camera 05_front_three_quarter"]
build.save(os.path.join(a[0], "rb20.blend"))
studio.render(os.path.join(a[0], "renders"), list(studio.VIEWS), int(a[1]) if len(a) > 1 else 128, int(a[2]) if len(a) > 2 else 2560)
