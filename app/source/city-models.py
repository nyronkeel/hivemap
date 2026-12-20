"""Bake Hive Map's original rooftop, hatch spoiler and street light meshes.

Blender 4.5 LTS, built-in glTF 2.0 exporter. Check from the repository root:
blender -b --factory-startup -t 1 --python-exit-code 1 -P app/source/city-models.py
Append ' -- --write' to refresh only the marked literals. No runtime glTF loader.
"""

import json
from pathlib import Path
import struct
import sys
import tempfile

import bpy


class Part:
    """Z-up loft sections in millimetres. Roof coordinates span a unit square."""

    def __init__(self):
        self.points = []
        self.faces = []
        self.materials = []

    def face(self, material, ids):
        self.materials.append(material)
        self.faces.append(tuple(ids))

    def ring(self, points, previous=None, material=0):
        ids = list(range(len(self.points), len(self.points) + len(points)))
        self.points.extend(points)
        if previous is not None:
            assert len(ids) == len(previous)
            for i in range(len(ids)):
                self.face(material, (previous[i-1], previous[i], ids[i], ids[i-1]))
        return ids

    def build(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(v / 1000 for v in p) for p in self.points], [], self.faces)
        if mesh.validate():
            raise ValueError(f"{name}: invalid mesh")
        names = sorted(set(self.materials))
        for value in names:
            key = f"finish_{value}"
            mesh.materials.append(bpy.data.materials.get(key) or bpy.data.materials.new(key))
        for face, value in zip(mesh.polygons, self.materials, strict=True):
            face.material_index = names.index(value)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.select_set(True)


def penthouse():
    part = Part()

    def storey(x, y, w, d, floor, ceiling, finish):
        def loop(z):
            return [(x, y, z), (x+w, y, z), (x+w, y+d, z), (x, y+d, z)]
        foot = part.ring(loop(floor))
        # Open bases sit flush on the supporting slab, never coplanar caps.
        part.face(-4.25, part.ring(loop(ceiling), foot, finish))

    storey(0, 0, 1000, 1000, 0, 640, -4.5)       # louvred mechanical floor
    storey(55, 85, 390, 830, 640, 1000, -3.25)   # stone lift overrun
    storey(560, 190, 342, 620, 640, 880, -4.5)   # intake
    return part


def luminaire():
    part = Part()

    def rim(w, end, neck, z):
        return [(-w+44, end, z), (w-44, end, z), (w, end+65, z),
                (w, neck-105, z), (w-72, neck, z), (-w+72, neck, z),
                (-w, neck-105, z), (-w, end+65, z)]

    # Two luminous lenses separated by a narrow metal spine. The rear
    # shell wraps around the swan neck ending at (0, -890, 6660).
    glass = part.ring(rim(176, -1485, -914, 6560))
    left, right, back, far = part.ring([
        (-14, -1485, 6560), (14, -1485, 6560),
        (14, -914, 6560), (-14, -914, 6560)])
    part.face(8, [left, glass[0], glass[7], glass[6], glass[5], far])
    part.face(8, [right, back, glass[4], glass[3], glass[2], glass[1]])
    part.face(7, [left, far, back, right])
    edge = part.ring(rim(218, -1544, -731, 6620))
    for i in range(8):
        middle = {1: [left, right], 5: [back, far]}.get(i, [])
        part.face(7, [glass[i-1], *middle, glass[i], edge[i], edge[i-1]])
    part.face(7, part.ring(rim(126, -1465, -770, 6740), edge, 7))
    return part


def spoiler():
    part = Part()
    # Follow the upper hatch seam. Wider lips at the centre, tapered
    # painted end plates, a brake strip inset between black trim panels.
    def section(y, x, z):
        return [(x, y, z), (x, y, z+34), (-1090, y, z+21), (-1115, y, 1378)]

    previous = None
    for y in [-560, -225, 225, 560]:
        end = abs(y) > 225
        ids = part.ring(section(y, -1212 if end else -1288, 1390 if end else 1406))
        if previous is None:
            part.face(0, reversed(ids))
        else:
            for i, material in enumerate((2, 5 if y == 225 else 2, 0, 0)):
                part.face(material, [previous[i-1], previous[i], ids[i], ids[i-1]])
        previous = ids
    part.face(0, ids)
    return part


def unpack(path):
    """Read the actual triangulated GLB. Strip per-material vertex duplicates."""
    data = path.read_bytes()
    magic, version, length, size, kind = struct.unpack_from("<4sIII4s", data)
    assert (magic, version, length, kind) == (b"glTF", 2, len(data), b"JSON")
    doc = json.loads(data[20:20+size])
    assert data[24+size:28+size] == b"BIN\0"
    binary = memoryview(data)[28+size:]

    def read(index, vector=False):
        a = doc["accessors"][index]
        view = doc["bufferViews"][a["bufferView"]]
        fmt = struct.Struct("<3f" if vector else {5121: "<B", 5123: "<H", 5125: "<I"}[a["componentType"]])
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        step = view.get("byteStride", fmt.size)
        return (fmt.unpack_from(binary, start+i*step) for i in range(a["count"]))

    for mesh in doc["meshes"]:
        coords, triangles = {}, []
        for p in mesh["primitives"]:
            assert p.get("mode", 4) == 4
            finish = json.loads(doc["materials"][p["material"]]["name"].removeprefix("finish_"))
            indices = []
            for xyz in read(p["attributes"]["POSITION"], True):
                point = tuple(round(v*1000) for v in xyz)
                indices.append(coords.setdefault(point, len(coords)))
            values = [indices[i] for i, in read(p["indices"])]
            for i in range(0, len(values), 3):
                tri = values[i:i+3]
                assert len(set(tri)) == 3
                triangles.append([*tri, finish])
        yield mesh["name"], list(coords), triangles


def bake(directory):
    bpy.ops.object.select_all(action="DESELECT")
    penthouse().build("penthouse")
    luminaire().build("luminaire")
    spoiler().build("spoiler")
    path = Path(directory) / "parts.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True,
        export_yup=False, export_normals=False, export_texcoords=False)
    return {name: [v, f] for name, v, f in unpack(path)}


def main():
    app = Path(__file__).resolve().parents[1]
    write = sys.argv[-2:] == ["--", "--write"]
    files = {"city-mesh.js": ["penthouse"], "street-props.js": ["luminaire", "spoiler"]}
    with tempfile.TemporaryDirectory() as directory:
        parts = bake(directory)
    for filename, names in files.items():
        path = app / filename
        source = result = path.read_text(encoding="utf-8")
        for name in names:
            vertices, faces = parts[name]
            start, end = "/* glTF " + name + " */", "/* end " + name + " */"
            if result.count(start) != 1 or result.count(end) != 1:
                raise ValueError(f"{filename}: missing or duplicate {name} markers")
            left, tail = result.split(start)
            right = tail.split(end)[1]
            literal = json.dumps([vertices, faces], separators=(",", ":"))
            result = left + start + literal + end + right
            print(f"{name}: {len(vertices)} vertices, {len(faces)} triangles, {len(literal)} bytes")
        if result != source:
            if not write:
                raise ValueError(f"{filename}: regenerate with -- --write")
            path.write_text(result, encoding="utf-8")


if __name__ == "__main__":
    main()
