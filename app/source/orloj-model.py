"""Pack the Old Town Hall in Prague using Python 3.

Coordinates are metres right, out from the south facade and up. The survey
footprint fixes the plan. Decorative profiles are modelled by eye.
"""
import base64
import gzip
from math import cos, sin, tau, pi
from pathlib import Path
import re
import struct
import zlib

from model_geometry import export_obj, options, triangles

STONE, EDGE, SLATE, GLASS, GOLD, COPPER, BRICK, WOOD, SKY, YEAR, TIME, BLUE, IVORY = range(13)
vertices, faces, palette = [], [], []
side = 0


def face(mat, *points):
    start = len(vertices)
    for x, y, z in points:
        for _ in range(side):
            x, y = -y, x
        vertices.append((x, y, z))
    faces.append(tuple(range(start, len(vertices))))
    palette.append(mat)


def prism(mat, x, y, z, width, depth, h, taper=1, n=4):
    def ring(r, top):
        return [(x+width*r*cos((i+.5)*tau/n)/(2*cos(pi/n)),
                 y+depth*r*sin((i+.5)*tau/n)/(2*cos(pi/n)), z+top) for i in range(n)]
    a, b = ring(1, 0), ring(taper, h)
    for j in range(n):
        face(mat, a[j-1], a[j], b[j], b[j-1])
    face(mat, *a[::-1])
    face(mat, *b)


def trim(mat, x, y, z, r, w, n=48, arc=tau):
    for i in range(n):
        face(mat, *((x+rad*cos(arc*j/n), y, z+rad*sin(arc*j/n))
                    for j, rad in [(i, r), (i+1, r), (i+1, r+w), (i, r+w)]))


def disk(mat, x, y, z, r, n=48):
    face(mat, *((x+r*cos(tau*i/n), y, z+r*sin(tau*i/n)) for i in range(n)))


def rosette(x, y, z, r):
    for j in range(6):
        a = j*pi/3
        disk(EDGE, x+.61*r*cos(a), y, z+.61*r*sin(a), r*.4, 7)
    disk(GOLD, x, y+.024, z, r*.32, 8)


def pinnacle(x, y, z, w, h, m):
    prism(EDGE, x, y, z, w, w, h*.14, .92, 8)
    prism(m, x, y, z+h*.14, w*1.12, w*1.12, h*.79, .035, 8)
    prism(GOLD, x, y, z+h*.93, w*.09, w*.09, h*.07, .35, 6)


# Tower, projecting string courses, open gallery and steep hipped roof.
prism(STONE, 0, 0, -2, 11.6, 11.6, 43)
for z, w, h in [(15.4, 11.94, .3), (33, 12, .26), (40.5, 12.35, .28),
                (40.78, 12.8, .38), (43, 12.75, .32)]:
    prism(EDGE, 0, 0, z, w, w, h)
prism(SLATE, 0, 0, 41, 10.1, 10.1, 2.3)
prism(SLATE, 0, 0, 43.32, 12.7, 12.7, 14.7, .23)
prism(EDGE, 0, 0, 58, 2.93, 2.93, 1.65)
pinnacle(0, 0, 59.65, 3, 9.85, SLATE)
for side in range(4):
    for z in [19.2, 27.1]:
        prism(EDGE, 0, 5.85, z-1.82, 2.3, .31, 3.64)
        prism(GLASS, 0, 6.03, z-1.55, 1.8, .1, 3.1)
        prism(WOOD, 0, 6.11, z-1.56, .12, .1, 3.12)
        for t in [-.6, .6]:
            prism(WOOD, 0, 6.11, z+t, 1.8, .12, .1)
    prism(IVORY, 0, 5.84, 33.65, 5.65, .25, 6.7)
    disk(GLASS, 0, 6, 34.58, .69, 20)
    disk(TIME, 0, 6, 37.72, 2.24)
    trim(GOLD, 0, 6.01, 37.72, 2.22, .09)
    for j in range(-4, 5):
        prism(STONE, j*1.22, 6, 41, .36, .51, 2, .92)
        prism(EDGE, j*1.22, 6.14, 42.64, .73, .54, .38, 1.32)
        prism(EDGE, j*1.22, 6, 39.9, .29, .45, .6, 1.8)
    prism(EDGE, 0, 6, 41.55, 11.1, .53, .24)
    prism(EDGE, 5.67, 5.67, 39.5, .82, .82, 1.7, 2.54, 8)
    prism(STONE, 5.67, 5.67, 41.2, 2.08, 2.08, 2, 1, 8)
    pinnacle(5.67, 5.67, 43.2, 2.32, 9.4, SLATE)
side = 0

# Orloj bay. Each rotating surface has its own material and local UV origin.
prism(STONE, 0, 6.93, -2, 11.64, 2.54, 17.4)
prism(COPPER, 0, 6.96, 15.4, 11.85, 3.12, .85, .56)
pinnacle(0, 7.24, 15.94, 1, 8.6, COPPER)
prism(EDGE, 0, 8.26, 2.12, 4.08, .27, 8.7)
for z, mat in [(4.25, YEAR), (8.5, SKY)]:
    disk(mat, 0, 8.51, z, 1.75, 96)
    for j, (m, r, w) in enumerate([(WOOD, 1.74, .22), (EDGE, 1.88, .105),
                                    (GOLD, 1.73, .035), (STONE, 1.93, .045)]):
        trim(m, 0, 8.52+j*.019, z, r, w, 80)
    for i in range(36):
        a = i*tau/36
        disk(EDGE if i % 3 else GOLD, 1.825*cos(a), 8.59, z+1.825*sin(a), .044, 6)
    for sx in [-1, 1]:
        for sz in [-1, 1]:
            rosette(sx*1.72, 8.61, z+sz*1.69, .25)
            for dx, dz in [(1.37, 1.84), (1.84, 1.37)]:
                rosette(sx*dx, 8.6, z+sz*dz, .123)
    for j in range(24):
        a = j*pi/12
        px, pz = 1.996*cos(a), z+1.996*sin(a)
        disk(WOOD, px, 8.55, pz, .084, 8)
        disk(EDGE, px, 8.59, pz+.021, .055, 8)
for s in [-1, 1]:
    prism(EDGE, 2.08*s, 8.35, -.35, .38, .48, 12.83, .69, 8)
    for off in [-.11, .11]:
        prism(WOOD, 2.08*s+off, 8.59, .2, .06, .08, 11.92)
    for x in [2.26, 2.92]:
        for z in [4.1, 8.23]:
            # Brackets, carved niches, small robed figures and pinnacles.
            px, py = s*x, 8.72
            prism(EDGE, px, py, z-.9, .18, .24, .48, 3.2, 8)
            prism(GOLD, px, py, z-.42, .48, .55, .06, 1, 8)
            robe = [BRICK, COPPER, WOOD, IVORY][int((s > 0)*2+(x > 2.3))]
            prism(robe, px, py, z-.36, .42, .38, .52, .57, 8)
            prism(robe, px, py, z+.16, .24, .22, .29, 1.44, 8)
            prism(robe, px, py, z+.45, .35, .32, .09, .47, 8)
            prism(GOLD, px, py, z+.14, .276, .25, .038, .95, 8)
            prism(IVORY, px, py, z+.53, .125, .13, .11, 1.53, 8)
            prism(IVORY, px, py, z+.64, .19, .2, .112, .73, 8)
            prism(WOOD, px, py-.028, z+.66, .21, .18, .124, .62, 8)
            prism(GOLD, px, py, z+.73, .23, .23, .083, .25, 8)
            prism(IVORY, px, py+.1, z+.6, .039, .05, .06, .55)
            for dx in [-.04, .04]:
                disk(WOOD, px+dx, py+.104, z+.659, .012, 6)
            for dx in [-.12, -.04, .04, .12]:
                prism(robe, px+dx, py+.13, z-.35, .08, .133, .4, .11, 6)
            for sign in [-1, 1]:
                prism(robe, px+.155*sign, py+.1, z+.18, .136, .16, .28, .83, 8)
                prism(IVORY, px+.135*sign, py+.2, z+.19, .078, .088, .122, .76, 6)
            prism(GOLD, px+.125*s, py+.235, z-.28, .033, .035, .96)
            disk(GOLD, px+.125*s, py+.27, z+.7, .055, 8)
            prism(EDGE, px, py, z+.94, .64, .65, .12, .78, 8)
            pinnacle(px, py, z+1.06, .46, .96, EDGE)
            for dx in [-.207, .207]:
                pinnacle(px+dx, py+.17, z+.98, .145, .59, STONE)
            rosette(px, py+.292, z+1.14, .112)
            rosette(px, py+.29, z-.55, .106)
    px = s*.96
    prism(EDGE, px, 8.3, 10.96, .91, .26, 1.34)
    prism(BLUE, px, 8.46, 11.12, .68, .14, 1)
    for t in [-.32, 0, .32]:
        prism(WOOD, px, 8.55, 11.58+t, .69, .08, .045)
    prism(WOOD, px, 8.55, 11.1, .045, .08, 1.03)
    disk(GOLD, px, 8.61, 11.6, .07, 8)
    prism(EDGE, s*2.35, 8.33, 6.13, 1.8, .65, .18)
    pinnacle(s*2.3, 8.53, 12.23, .26, 1.33, COPPER)
prism(EDGE, 0, 8.31, 6.23, 4.15, .55, .16)
for j in range(-10, 11):
    prism(EDGE, j*.204, 8.53, 6.05, .116, .14, .18, 1.58)
    disk(WOOD, j*.204, 8.64, 6.19, .044, 6)
for j in [-1, 1]:
    prism(EDGE, j*3.48, 8.31, 0, .34, .42, 10.1, .52, 8)
    pinnacle(j*3.48, 8.31, 10, .45, 1.86, EDGE)
prism(WOOD, 0, 8.25, -.25, 1.22, .2, 1.4)
disk(WOOD, 0, 8.36, 1.15, .61, 24)
trim(EDGE, 0, 8.38, 1.15, .61, .14, 18, pi)
disk(GLASS, 0, 8.34, 12.69, .36, 14)
disk(GOLD, 0, 8.36, 12.69, .16, 10)
# Curved copper hood over the two blue shutters.
for j in range(28):
    def edge(i, y, lift):
        a = pi*i/28
        return 2.78*cos(a), y, 12.3+1.77*sin(a)**3+lift
    for m, y, h, Y, H in [(SLATE, 8.1, 0, 9.39, 0), (COPPER, 9.39, 0, 9.39, .2),
                          (GOLD, 9.4, 0, 9.4, .046), (COPPER, 9.39, .2, 8.1, .2)]:
        face(m, edge(j, y, h), edge(j+1, y, h), edge(j+1, Y, H), edge(j, Y, H))
pinnacle(0, 9.1, 14.21, .21, 1.2, GOLD)

args = options(__doc__)
if args.obj:
    # Inspect the full-precision design before the 5 mm runtime quantization.
    export_obj(args.obj, "orloj", vertices, (t for f in faces for t in triangles(f)))
    raise SystemExit

# Preserve the original single-precision coordinates before rounding.
xyz = struct.Struct("<3f")
lookup, indices = {}, []
for polygon, material in zip(faces, palette, strict=True):
    for tri in triangles(polygon):
        for i in tri:
            point = xyz.unpack(xyz.pack(*vertices[i]))
            key = (*[round(c*200) for c in point], material)
            indices.append(lookup.setdefault(key, len(lookup)))
assert len(lookup) < 65536 and max(p[2] for p in lookup) == 13900
payload = struct.pack('<I', len(lookup))+b''.join(struct.pack('<4h', *p) for p in lookup)
payload += struct.pack('<%dH' % len(indices), *indices)
out = Path(__file__).resolve().parents[1]/'orloj-model.js'
# Compare geometry, not gzip headers or the version of the compressor.
old = out.read_text() if out.exists() else ""
match = re.fullmatch(r"(?:// [^\n]*\n)?const hallMesh='([^']+)';\n?", old)
packed = match[1] if match else ""
try:
    current = gzip.decompress(base64.b64decode(packed, validate=True))
except (ValueError, gzip.BadGzipFile, EOFError, zlib.error):
    current = None
if current != payload:
    if not args.write:
        raise ValueError("orloj-model.js: regenerate with --write")
    packed = base64.b64encode(gzip.compress(payload, mtime=0)).decode()
    out.write_text("// Generated by source/orloj-model.py\nconst hallMesh='"+packed+"';\n")
print('Old Town Hall', len(lookup), 'vertices,', len(indices)//3, 'triangles,', len(packed), 'encoded bytes')
