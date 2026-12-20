"""Build a local night-light estimate from the city catalog, without fetching imagery.

Run python3 nightlights.py OUTPUT.jpg --land PATH/TO/land.png with NumPy
and Pillow. Supply the same numerical coverage as the day generator. Input is
the output of city-catalog.py (GeoNames CC BY 4.0, Natural Earth urban areas).
Population, urban footprints and proximity to other towns approximate
brightness. The short connections estimate settlement corridors, not real
road alignments. The renderer colors the single-channel map.
"""
import argparse
import base64
import gzip
import math
from pathlib import Path
import struct

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

W, H, SCALE = 3600, 1800, 10
CATALOG = Path(__file__).resolve().parents[1]/'city-data.js'


def catalog():
    # Read the data literal without executing the JS bundle.
    prefix = b'globalThis.cityData="'
    row, = (line for line in CATALOG.read_bytes().splitlines() if line.startswith(prefix))
    data = gzip.decompress(base64.b64decode(row[len(prefix):-2], validate=True))
    n, labels = struct.unpack_from('<II', data)
    if not n or 8+20*n+labels >= len(data):
        raise ValueError('Truncated city index')
    return np.frombuffer(data, '<i4', n*5, 8).reshape(n, 5), memoryview(data)[8+20*n+labels:]


def outline(rings, offset):
    n = rings[offset]
    return list(struct.iter_unpack('<hh', rings[offset+1:offset+1+4*n]))


def local_scale(rings, offsets, x, y, pop, area):
    # Estimate the extent of built surfaces per resident in each neighborhood.
    # A small prior covers locations without mapped polygons. Smooth the degree
    # grid so that boundaries between countries play no part in the estimate.
    index = np.floor(y/SCALE).astype('i')*360+np.floor(x/SCALE).astype('i')%360
    built = np.zeros(len(x))
    for i in np.flatnonzero(offsets):
        points = outline(rings, int(offsets[i]))
        cross = sum(a*d-b*c for (a, b), (c, d) in zip(points, points[1:]+points[:1]))
        built[i] = abs(cross)*.5*(111.2/10000)**2*area[i]

    def nearby(values):
        grid = np.bincount(index, weights=values, minlength=64800).reshape(180, 360)
        for axis in (0, 1):
            grid = sum(np.roll(grid, i, axis)*(3-abs(i)) for i in range(-2, 3))/3
        return grid.ravel()[index]

    ratio = (nearby(built)+130)/(nearby(pop)*.00034+130)
    return np.clip(ratio**.4, .44, 1.4), nearby(np.ones(len(x)))


def district(light, rings, offset, x, y, flux):
    # Super-sample the polygon in its own tight bounding box only. Offsets
    # are 1/10000 degree from the original point in geographic coordinates.
    points = [(x+dx*.001, y-dy*.001) for dx, dy in outline(rings, offset)]
    left = math.floor(min(a for a, _ in points))
    top = math.floor(min(b for _, b in points))
    w = math.floor(max(a for a, _ in points))-left+1
    h = math.floor(max(b for _, b in points))-top+1
    patch = Image.new('L', (w*8, h*8))
    ImageDraw.Draw(patch).polygon([(8*(a-left), 8*(b-top)) for a, b in points], fill=255)
    covered = np.asarray(patch.resize((w, h), Image.Resampling.BOX), dtype='f')/255
    # Preserve the reach of a wide metropolitan area even when the catalog
    # population covers only its central municipality.
    glow = 34+min(185, .54*flux/max(covered.sum(), .35))
    light[top:top+h, np.arange(left, left+w)%W] += glow*covered


def corridors(light, coast, x, y, power):
    """Link each populated core to nearby brighter concentrations over land.

    Keep the brightest centre per pixel. A bounded neighborhood search and
    the cap on connections in each direction prevent starbursts in cities.
    """
    cores = {}
    for i in np.flatnonzero(power > 10):
        pos = int(x[i]) % W, int(y[i])
        cores[pos] = max(cores.get(pos, 0), float(power[i]))
    bins = {}
    count = 0
    # Six pixels cover about 67 km at the equator. Search wider longitude
    # intervals at high latitudes and wrap across the Pacific.
    for (a, b), energy in sorted(cores.items(), key=lambda p: -p[1]):
        factor = max(.35, math.cos(math.radians(90-(b+.5)/SCALE)))
        col, row = a//12, b//6
        neighbors = []
        width = 2 if factor < .5 else 1
        for i in range(col-width, col+width+1):
            for j in range(row-1, row+2):
                for u, v, strength in bins.get((i % (W//12), j), ()):
                    dx, dy = (u-a+W//2) % W-W//2, v-b
                    d2 = (dx*factor)**2+dy**2
                    if d2 <= 36:
                        neighbors.append((d2/(1+min(strength, 400)/500), dx, dy, d2))
        bins.setdefault((col, row), []).append((a, b, energy))
        seen = set()
        for _, dx, dy, d2 in sorted(neighbors):
            sector = math.floor(math.atan2(dy, dx*factor)*2/math.pi)
            if sector in seen:
                continue
            seen.add(sector)
            n = max(abs(dx), abs(dy))
            if n < 2:
                continue
            line = [((a+round(k*dx/n)) % W, b+round(k*dy/n)) for k in range(1, n)]
            if min(coast[j, i] for i, j in line) < 70:
                continue
            # Fainter, broken strings between towns in the same catchment.
            value = min(23, 1.5*math.sqrt(energy))*(1-.015*d2)
            for i, j in line:
                light[j, i] += value*(.4+((i*71+j*97) % 103)/103)
            count += 1
            if energy < 40 or len(seen) >= 2:
                break
    print(count, 'estimated local connections')


def sources():
    rows, rings = catalog()
    lat, lon, pop, _, offsets = rows.T
    if (np.abs(lat)>8400000).any() or (np.abs(lon)>18000000).any() or (pop<0).any():
        raise ValueError('Unexpected city coordinates or population')
    x = (180+lon/1e5)*SCALE
    y = (90-lat/1e5)*SCALE
    # Geographic pixels cover less ground at high latitudes. Bound that
    # correction so isolated northern settlements stay small.
    area = np.maximum(.35, np.cos(np.radians(lat/1e5)))
    surface, count = local_scale(rings, offsets, x, y, pop, area)
    # Nearby suburbs share lighting, so avoid counting them as separate cores.
    shared = .33+1.26/(1+count/160)**.81
    flux = 27*(np.maximum(pop, 1300)/10000)**.89*surface*shared/area**.36
    # Smaller towns in low-density, extensively built-up areas support a
    # broader network of lights than dense, overlapping city centres.
    spread = np.clip((surface-.92)*2.6, 0, 1)/(1+(count/400)**2)
    flux *= .87+2.25*spread
    light = np.zeros((H, W), np.float32)
    for i in np.flatnonzero(offsets):
        district(light, rings, int(offsets[i]), x[i], y[i], flux[i])
    # Conserve energy at half-pixel offsets and across the antimeridian.
    power = np.minimum(flux*np.where(offsets, .69, 1.), 1650)
    left = np.floor(x-.5).astype('i')
    top = np.floor(y-.5).astype('i')
    dx, dy = x-.5-left, y-.5-top
    for i, u in enumerate((1-dx, dx)):
        for j, v in enumerate((1-dy, dy)):
            np.add.at(light, (top+j, (left+i)%W), power*u*v)
    print(len(rows), 'settlements,', np.count_nonzero(offsets), 'urban footprints')
    return light, x, y, power


def emit(coast):
    light, x, y, power = sources()
    corridors(light, coast, x, y, power)
    # Let ports and small islands retain lights on partially occupied pixels.
    # Bloom is applied later, so light can spill a little across the shore.
    for start in range(0, H, 64):
        light[start:start+64] *= np.sqrt(coast[start:start+64].astype('f')/255)
    # Soft exposure keeps adjacent metropolitan cores distinct.
    light *= -1/238
    np.expm1(light, out=light)
    light *= -255
    light += .5
    return Image.fromarray(light.astype('B'))


def render(land):
    with Image.open(land) as mask:
        if mask.mode != 'L' or mask.size != (4096, 2048):
            raise ValueError('Expected the day generator coverage mask')
        coast = np.asarray(mask.resize((W, H), Image.Resampling.BILINEAR))
    core = emit(coast)
    # Wrap the small bloom kernel in longitude before trimming the padding.
    padded = Image.new('L', (W+16, H))
    padded.paste(core.crop((W-8, 0, W, H)))
    padded.paste(core, (8, 0))
    padded.paste(core.crop((0, 0, 8, H)), (W+8, 0))
    halo = padded.filter(ImageFilter.GaussianBlur(1.35)).crop((8, 0, W+8, H))
    return ImageChops.add(core, halo.point(lambda value: value*.16))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--land', type=Path, default=CATALOG.parent/'terrain/base/land.png')
    options = parser.parse_args()
    destination = options.output
    if destination.exists():
        parser.error('Choose an unused output path')
    result = render(options.land)
    with destination.open('xb') as file:
        result.save(file, format='JPEG', quality=93, optimize=True)
