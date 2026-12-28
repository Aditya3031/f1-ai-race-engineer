"""Loads a module of the RB20 under another name, so that a car can replace only what differs on it."""
import importlib.util
import os


def rb20(name):
    s = importlib.util.spec_from_file_location("rb20_" + name, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "rb20", name + ".py"))
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m
