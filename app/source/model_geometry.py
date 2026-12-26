"""Small, deterministic helpers for the authored Z-up meshes."""

import argparse
from pathlib import Path


def options(description):
    parser = argparse.ArgumentParser(description=description, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="Update the packed mesh")
    mode.add_argument("--obj", type=Path, metavar="DIR",
                      help="Export metre-scale OBJ files for inspection in Sculta")
    return parser.parse_args()


def triangles(loop):
    """Split convex profiles in alternating ears, keeping authored winding."""
    if len(loop) < 3:
        raise ValueError("A face needs at least three vertices")
    if len(loop) == 4:
        a, b, c, d = loop
        yield a, b, c
        yield a, c, d
        return
    ring = list(loop)
    i = 0
    while len(ring) > 3:
        yield ring[i-1], ring[i], ring[(i+1) % len(ring)]
        del ring[i]
        i = (i+1) % len(ring)
    yield tuple(ring)


def export_obj(directory, name, points, faces):
    """Keep authoring files outside the runtime. Never clobber an edited model."""
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / (name + ".obj")).open("x", encoding="ascii") as out:
        print("o", name, file=out)
        for x, y, z in points:
            print(f"v {x:.9g} {y:.9g} {z:.9g}", file=out)
        for a, b, c in faces:
            print("f", a+1, b+1, c+1, file=out)
