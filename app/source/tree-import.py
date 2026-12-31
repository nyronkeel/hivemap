#!/usr/bin/env python3
"""Convert NVIDIA's 20261112 forest pack to static, indexed tree meshes.

Run tree-import.py INPUT_DIR OUTPUT.js with Python 3.10+, NumPy, Pillow
a C++17 compiler and Sculta 0.6.0. INPUT_DIR contains the six files from
biome/{Maple_A,Pine_A}/model/ and either folder's matching LICENSE.
Keep the source pack outside the checkout. The WebGL runtime only loads the
generated JS. The source XML and image files are only used offline.

https://github.com/nvpro-samples/vk_forest_ray_tracing#getting-the-assets
https://developer.download.nvidia.com/ProGraphics/nvpro-samples/forest_ray_tracing_assets_20261112.zip
"""
import argparse
import base64
import collections
import ctypes
from functools import cache
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
from xml.etree import ElementTree as ET

import numpy as np
from PIL import Image

FILES = {
    'SM_Maple_A1_5.xml':
        '97c6f26bfdb7e6d80be9262f23f01e7c16008a93f80a105d1316ee33c5dd03bf',
    'SM_Pine_A1_1.xml':
        '3a6cf1cd8b74d1db30cd40dd8877612b256faa20158d762dd77f2adf94875724',
    'T_MapleBark_A3_Mold_Albedo_bcee3657c862.jpg':
        'ab3b5587b1fc86eb521985ef1e7ba434aaed0506d0f58653b6c1ad00642745e5',
    'T_Maple_A_Albedo_bf9a4013134c.jpg':
        'e84750723f0e173cc970ffa971eb107c084aab6cbafdc9f8abda1288a82c4c0d',
    'T_PineBark_A_Albedo_97b6e64c6f39.jpg':
        'ba04b448d456634516adddeb36d8e8b0ad0a8c210a197d1a929eb9b01725e9f0',
    'T_Pine_Atlas_A1_Albedo_720d5ac514d8.jpg':
        'abf45ac67b9c4e3a5c39b2fd000170b8e13e60233e3cb4aa4ed2ee679cbbb8b7',
    'LICENSE': 'bcfeaf0618b2da973f91edbc6692db3979731a4af5029f9fc8f2130f478da050',
}
SIZE = 1024
AXES = ((0, 2, 1), (1, 2, 0), (0, 1, 2))


def array(node, path, dtype='f'):
    return np.fromstring(node.findtext(path), dtype=dtype, sep=' ')


def xyz(node):
    return np.column_stack([array(node, key) for key in 'XYZ'])


def uv(obj):
    uv = np.column_stack([array(obj, 'Vertices/Texcoord'+k) for k in 'UV'])
    uv[:, 1] = 1 - uv[:, 1]
    return uv


def transform(node):
    axis = np.array([float(node.findtext('RotAxis'+k)) for k in 'XYZ'])
    x, y, z = axis / np.linalg.norm(axis)
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    angle = np.deg2rad(float(node.findtext('RotAngle')))
    rotation = np.eye(3) + skew*np.sin(angle) + (skew @ skew)*(1-np.cos(angle))
    return int(float(node.findtext('MeshID'))), xyz(node)[0], rotation*float(node.findtext('Scale'))


def load(model):
    templates, refs, bones, stems, branches = {}, [], {}, [], []
    for _, node in ET.iterparse(model):
        if node.tag == 'Mesh':
            lod = node.find('LOD')
            templates[int(node.get('ID'))] = (xyz(lod.find('Vertices')), uv(lod),
                                              array(lod, 'TriangleIndices', 'i').reshape(-1, 3))
        elif node.tag == 'Bone':
            bones[int(node.get('ID'))] = np.array([
                [float(node.get(k+v)) for v in 'XYZ'] for k in ('Start', 'End')])
        elif node.tag == 'Object':
            if node.find('Points') is not None:
                p = xyz(node.find('Points'))
                a, b = bones[int(float(node.findtext('Vertices/BoneID').strip().split(' ', 1)[0]))]
                # The editor splits the central trunk into collinear bones.
                if (b[2]-a[2] > 1 and np.linalg.norm((b-a)[:2]) < .2
                        and np.linalg.norm(a[:2]) < .6):
                    stems.append(p)
                elif len(p) > 40 and min(a[2], b[2]) > .5:
                    branches.append((a, b, p))
            refs.extend(transform(ref) for ref in node.findall('LeafReferences'))
        else:
            continue
        node.clear()
    return templates, refs, np.concatenate(stems), branches


def join(parts):
    indices, total = [], 0
    for p, _, t in parts:
        indices.append(t + total)
        total += len(p)
    return (np.concatenate([p for p, _, _ in parts]),
            np.concatenate([u for _, u, _ in parts]), np.concatenate(indices))


def grid(rows, cols):
    ids = np.arange((rows+1)*(cols+1)).reshape(rows+1, cols+1)
    return (ids[:-1, :-1].reshape(-1, 1)
            + [0, 1, cols+1, cols+1, 1, cols+2]).reshape(-1, 3)


@cache
def wood_section(cols):
    # Generate the solid in Sculta once per resolution, outside the JS bundle.
    # Fit its side walls to the skeleton below. Internal end caps would overlap
    # at every joint, so keep only the mantle and split the seam for bark UVs.
    source = Path(__file__).with_name('trunk.sculta').read_text().strip()
    cone, segments = source.rsplit(',', 1)
    if segments != '6)':
        raise ValueError('Expected the six-sided Sculta trunk template')
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp)/'section.obj'
        subprocess.run(['sculta', 'eval', '--no-fs', '-o', str(target), '-'],
                       input=f'{cone},{cols})\n', text=True, check=True, timeout=15)
        lines = target.read_text().splitlines()
    points = np.array([line.split()[1:] for line in lines if line.startswith('v ')], float)
    if points.shape != (2*cols, 3) or len(np.unique(points[:, 2])) != 2:
        raise ValueError('Unexpected Sculta section')
    top = points[:, 2] > points[:, 2].min()
    # OBJ rounds coordinates to six places. Recover exact sector angles before
    # scaling to the surveyed radii so shared edges also share their normals.
    phase = np.arctan2(points[:, 1], points[:, 0]) * (cols/(2*np.pi))
    sector = np.rint(phase).astype(int) % cols
    ring = sector[~top]
    if sorted(ring) != list(range(cols)) or sorted(sector[top]) != sorted(ring):
        raise ValueError('Invalid Sculta trunk rings')
    angles = np.sort(ring)*2*np.pi/cols
    sides = []
    for line in lines:
        if not line.startswith('f '):
            continue
        face = [int(token.split('/')[0])-1 for token in line.split()[1:]]
        if top[face].all() or not top[face].any():
            continue
        u = sector[face].copy()
        if u.max()-u.min() > 1:
            u[u == 0] = cols
        a, b, c, d = u + top[face]*(cols+1)
        if b != a+1 or d != a+cols+1 or c != d+1:
            raise ValueError('Unexpected Sculta face winding')
        sides.append(((a, b, d), (d, b, c)))
    if sorted(f[0][0] for f in sides) != list(range(cols)):
        raise ValueError('Incomplete Sculta side walls')
    return np.column_stack([np.cos(angles), np.sin(angles)]), np.array(sorted(sides)).reshape(-1, 3)


def stem(points, lod):
    # Keep one continuous set of cross-sections along the trunk. Select
    # actual source vertices in successive angular sectors around each cut.
    rows, cols = [(19, 10), (11, 6), (4, 4)][lod]
    levels = np.r_[-.05, np.linspace(.22, points[:, 2].max()-.08, rows)]
    directions, wall = wood_section(cols)
    rings = []
    for h in levels:
        dz = abs(points[:, 2]-h)
        section = points[dz < max(.075, dz.min()+.04)]
        center = np.median(section[:, :2], axis=0)
        delta = section[:, :2]-center
        radius = np.median(np.linalg.norm(delta, axis=1))
        targets = center + directions*radius
        ring = [section[np.argmin(np.sum((section[:, :2]-q)**2, axis=1)
                                   + .1*(section[:, 2]-h)**2)] for q in targets]
        rings.extend(ring + ring[:1])
    uv = np.stack(np.meshgrid(np.linspace(0, 1, cols+1), np.linspace(1, 0, rows+1)), -1)
    faces = np.concatenate([wall + i*(cols+1) for i in range(rows)])
    return np.array(rings), uv.reshape(-1, 2), faces


def limb(a, b, p):
    # Fit the low-poly section to the source vertices near each bone end.
    axis = b-a
    axis /= np.linalg.norm(axis)
    i = np.eye(3)[np.argmin(abs(axis))]
    x = np.cross(axis, i)
    x /= np.linalg.norm(x)
    y = np.cross(axis, x)
    directions, wall = wood_section(3)
    d = directions @ np.array([x, y])
    d = np.vstack([d, d[0]])
    rings = []
    for origin in [a, b]:
        t = abs((p-origin) @ axis)
        sample = p[t < t.min()+.075]
        center = np.median(sample, axis=0)
        center -= axis * ((center-origin) @ axis)
        radius = np.median(np.linalg.norm((sample-center) @ np.array([x, y]).T, axis=1))
        rings.extend(center+d*max(.009, min(radius, .16)))
    return np.array(rings), np.stack(np.meshgrid(np.linspace(0, 1, 4), [.8, .2]), -1).reshape(-1, 2), wall


def project(mesh, texture, axes, low, high, width, height, layers=1):
    p, uv, tri = mesh
    q = (p-low)/(high-low)
    x, y, z = q[:, axes].T
    pts = np.ascontiguousarray(np.column_stack([x*width, (1-y)*height, z, uv]), dtype='f')
    tri = np.ascontiguousarray(tri, dtype='i')
    out = np.zeros((layers, height, width, 4), 'uint8')
    depth = np.full((layers, height, width), -1e9, dtype="f")
    args = (width, height, layers, out, depth, texture.shape[1], texture.shape[0],
            texture, pts, len(tri), tri)
    raster(*(ctypes.c_void_p(a.ctypes.data) if isinstance(a, np.ndarray) else a for a in args))
    return out, depth


def patch(axes, low, high, depth, rect, div=1):
    xy = np.stack(np.meshgrid(np.linspace(0, 1, div+1), np.linspace(0, 1, div+1)), -1).reshape(-1, 2)
    p = np.empty((len(xy), 3))
    p[:, axes[:2]] = xy
    p[:, axes[2]] = depth
    x, y, w, h = rect
    uv = (xy * [w, -h] + [x, y+h]) / SIZE
    return low + p*(high-low), uv, grid(div, div)


def put(atlas, rect, pixels):
    x, y, w, h = rect
    img = Image.fromarray(pixels).resize((w, h), Image.Resampling.LANCZOS)
    atlas.paste(img, (x, y))


def canopy(templates, refs, texture, atlas):
    # One set of projections per unique NVIDIA twig. Retain the full
    # translation, rotation and scale of each instance in tree space.
    counts = collections.Counter(k for k, _, _ in refs)
    patches = {}
    for j, (k, count) in enumerate(counts.most_common()):
        mesh = templates[k]
        low, high = mesh[0].min(0), mesh[0].max(0)
        # Reserve the upper 675 rows for the source meshes. The six common
        # templates take the larger slots. Pine also has single-use twigs.
        for side, axes in enumerate(AXES):
            if j < 6:
                w, h = ((164, 220) if len(templates) <= 6 else (110, 110))
                cols = 6 if len(templates) <= 6 else 9
                i = j*3 + side
                x, y = (i%cols)*w, (i//cols)*h
            else:
                i = (j-6)*3 + side
                w = h = 25
                x, y = (i%40)*w, 225+(i//40)*h
            rect = x+2, y+2, w-4, h-4
            pixels = project(mesh, texture, axes, low, high, w*3, h*3)[0][0]
            put(atlas, rect, pixels)
            patches[k, side] = patch(axes, low, high, .5, rect)
    parts = []
    for j, (k, pos, transform) in enumerate(refs):
        # Split the views over the source instances, never over the camera.
        # The larger individual pine branches use crossed projections.
        sides = range(3) if counts[k] == 1 else [(j*7+k)%3]
        for side in sides:
            p, uv, tri = patches[k, side]
            parts.append((pos+p @ transform.T, uv, tri))
    return join(parts)


def slices(branch, crown, bark, atlas):
    # Orthogonal, depth-separated sections of the same volume at distance.
    # Carry the actual branch connections into the middle and far views.
    xyz, uv, t = join([branch, crown])
    uv[len(branch[0]):, 0] += 1
    mesh = xyz, uv*[.5, 1], t
    low, high = xyz.min(0), xyz.max(0)
    tex = np.concatenate((np.asarray(bark), np.asarray(atlas)), axis=1)
    medium, far = [], []
    # Six half-depth views for the neighbourhood and three merged views
    # for the horizon. Each far view contains the complete canopy.
    for n, axes in enumerate(AXES):
        pixels, depths = project(mesh, tex, axes, low, high, 480, 600, 2)
        for i, layer in enumerate(pixels):
            j = 2*n + i
            rect = (5+170*j, 682, 160, 202)
            put(atlas, rect, layer)
            # Fit 4x4 vertices to the surviving depth in their neighbourhood.
            blocks = depths[i].reshape(4, 150, 4, 120).transpose(0, 2, 1, 3)
            valid = blocks >= 0
            samples = valid.sum(axis=(2, 3))
            total = np.where(valid, blocks, 0).sum(axis=(2, 3))
            # A half-volume is wider than a cell. Limit its displacement
            # to half a cell to avoid stretching branches across gaps.
            center = (i+.5)/2
            depth = (total + center) / (samples+1)
            depth = np.clip(depth, center-1/12, center+1/12)
            p, uv, tri = patch(axes, low, high, depth[::-1].ravel(), rect, 3)
            occupied = layer[..., 3].reshape(3, 200, 3, 160).any(axis=(1, 3))
            medium.append((p, uv, tri[occupied[::-1].ravel().repeat(2)]))
        # Compose before downsizing to preserve holes and filter subpixel
        # needles. Leave extra space around these tiles for distant mipmaps.
        merged = Image.alpha_composite(Image.fromarray(pixels[0]), Image.fromarray(pixels[1]))
        rect = (16+336*n, 896, 120, 116)
        put(atlas, rect, np.asarray(merged))
        if axes[2] == 2:
            # Follow the upper envelope of the source canopy. A horizontal
            # slice halfway up the trunk exposes a cross of vertical
            # branches from above, and all its normals point down.
            # A single twig at the peak of a block must not pull the whole
            # patch out of the side silhouette. Average the front depths
            # over occupied pixels and leave isolated tips to the profiles.
            blocks = depths.max(axis=0).reshape(5, 120, 5, 96)
            valid = blocks >= 0
            samples = valid.sum(axis=(1, 3))
            total = np.where(valid, blocks, 0).sum(axis=(1, 3))
            top = np.clip((total+.55)/(samples+1), .50, .93)
            far.append(patch(axes, low, high, top[::-1].ravel(), rect, 4))
        else:
            far.append(patch(axes, low, high, .5, rect))
    return join(medium), join(far)


def b64(buf):
    return base64.b64encode(buf).decode('ascii')


def pack(tree, leaves, height):
    p, uv, tri = join([tree, leaves])
    p /= height
    assert np.isfinite(p).all() and np.abs(p).max() <= 1
    assert tri.min() >= 0 and tri.max() < min(len(p), 65536)
    assert np.isfinite(uv).all() and uv.min() >= 0 and uv.max() <= 1
    normal = np.zeros_like(p)
    a, b, c = p[tri].transpose(1, 0, 2)
    face = np.cross(b-a, c-a)
    for corners in tri.T:
        np.add.at(normal, corners, face)
    # Radial normals smooth the leaf illumination across depth sections.
    start = len(tree[0])
    normal[start:] = p[start:] - [0, 0, .63]
    normal /= np.maximum(1e-10, np.linalg.norm(normal, axis=1, keepdims=True))
    normal[np.linalg.norm(normal, axis=1) < .5] = [0, 0, 1]
    vertex = np.empty(len(p), dtype=[('xyz', '<i2', 3), ('normal', 'i1', 3),
                                     ('leaf', 'u1'), ('uv', '<u2', 2)])
    vertex['xyz'] = np.rint(p*32767)
    vertex['normal'] = np.rint(normal*127)
    vertex['leaf'] = np.arange(len(p)) >= start
    uv[:start] = (uv[:start]*(SIZE-8)+4)/SIZE
    vertex['uv'] = np.rint(uv*65535)
    print(len(p), 'vertices,', len(tri), 'triangles')
    return dict(vertices=b64(vertex), indices=b64(tri.astype('<u2')))


def convert(folder, species, atlas):
    model = list(FILES)[species]
    templates, refs, stems, branches = load(folder/model)
    bark_file, foliage = list(FILES)[2+2*species:4+2*species]
    print(model, len(refs), 'twig instances,', len(branches), 'branches')
    sheet = Image.new('RGBA', (SIZE, SIZE))
    with Image.open(folder/bark_file) as img:
        img.draft('RGB', (SIZE, SIZE))
        bark = img.resize((SIZE, SIZE), Image.Resampling.LANCZOS).convert('RGBA')
        atlas.paste(bark, (0, species*SIZE))
    with Image.open(folder/foliage) as img:
        img.draft('RGB', (SIZE*2, SIZE*2))
        near = canopy(templates, refs, np.asarray(img.convert('RGBA')), sheet)
    parts = [limb(*b) for b in branches]
    crowns = [near, *slices(join(parts), near, bark, sheet)]
    atlas.paste(sheet, (SIZE, species*SIZE))
    height = max(crowns[1][0][:, 2].max(), stems[:, 2].max())
    lods = []
    for lod, crown in enumerate(crowns):
        tree = stem(stems, lod)
        if lod == 0:
            tree = join([tree, *parts])
        lods.append(pack(tree, crown, height))
    return lods


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    for name, digest in FILES.items():
        with (args.folder/name).open('rb') as f:
            h = hashlib.sha256()
            while chunk := f.read(262144):
                h.update(chunk)
            if h.hexdigest() != digest:
                raise ValueError(f'Unexpected file {name}')
    atlas = Image.new('RGBA', (SIZE*2, SIZE*2))
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp)/'project.so'
        subprocess.run([os.environ.get('CXX', 'c++'), '-std=c++17', '-O2', '-shared', '-fPIC',
                        str(Path(__file__).with_name('tree-project.cpp')), '-o', str(target)],
                       check=True)
        global raster
        raster = ctypes.CDLL(str(target)).project
        raster.restype = None
        models = [convert(args.folder, s, atlas) for s in range(2)]
    out = io.BytesIO()
    atlas.save(out, 'WEBP', quality=82)
    data = dict(size=SIZE*2, atlas='data:image/webp;base64,'+b64(out.getvalue()), models=models)
    license = (args.folder/'LICENSE').read_text()
    header = '/* Generated by source/tree-import.py from NVIDIA forest assets 20261112.\n'
    args.output.write_text(header+license+'*/\nglobalThis.hiveTrees='+
                           json.dumps(data, separators=(',', ':'))+';\n', encoding='utf8')


if __name__ == '__main__':
    main()
