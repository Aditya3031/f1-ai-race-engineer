"""
blender --background --factory-startup --python build.py -- out.blend [module,module...]

Builds the whole car from code and saves it as a .blend with one collection per assembly.
"""
import importlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import kit

MODULES = ["body", "wings", "floor", "wheels", "suspension", "cockpit", "halo", "small"]


def make(modules):
    kit.clear()
    for m in modules:
        importlib.import_module(m).build()
    importlib.import_module("fit").apply()
    if modules == MODULES:
        importlib.import_module("livery").build()
        importlib.import_module("materials").build()


def save(path):
    tmp = path + ".tmp.blend"
    bpy.ops.wm.save_as_mainfile(filepath=tmp, compress=False, copy=True)
    os.replace(tmp, path)


if __name__ == "__main__":
    a = sys.argv[sys.argv.index("--") + 1:]
    make(a[1].split(",") if len(a) > 1 else MODULES)
    save(a[0])
