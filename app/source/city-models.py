"""Pack the rooftop, hatch spoiler and street light meshes using Python 3."""

import json
from pathlib import Path

from model_geometry import export_obj, options, triangles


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

    def build(self):
        # Preserve material order and share points across material seams.
        coords, faces = {}, []
        for finish in sorted(set(self.materials)):
            batch = [f for f, m in zip(self.faces, self.materials, strict=True) if m == finish]
            ids = {i: coords.setdefault(self.points[i], len(coords))
                   for i in sorted({i for face in batch for i in face})}
            for face in batch:
                for a, b, c in triangles(face):
                    tri = ids[a], ids[b], ids[c]
                    if len(set(tri)) != 3:
                        raise ValueError("Collapsed city mesh triangle")
                    faces.append([*tri, finish])
        return list(coords), faces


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
        a, b, c, d = glass[i-1], glass[i], edge[i], edge[i-1]
        if middle:
            # The spine splits a straight edge. Keep both seam vertices
            # without a zero-area triangle along the glass.
            p, q = middle
            for tri in [(d, a, p), (q, b, c), (d, p, q), (q, c, d)]:
                part.face(7, tri)
        else:
            part.face(7, [a, b, c, d])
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


def main():
    app = Path(__file__).resolve().parents[1]
    args = options(__doc__)
    files = {"city-mesh.js": ["penthouse"], "street-props.js": ["luminaire", "spoiler"]}
    parts = {make.__name__: make().build() for make in (penthouse, luminaire, spoiler)}
    if args.obj:
        for name, (vertices, faces) in parts.items():
            metres = ((x/1000, y/1000, z/1000) for x, y, z in vertices)
            export_obj(args.obj, name, metres, (tri[:3] for tri in faces))
        return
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
            if not args.write:
                raise ValueError(f"{filename}: regenerate with --write")
            path.write_text(result, encoding="utf-8")


if __name__ == "__main__":
    main()
