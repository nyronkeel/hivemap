"""Rebuild the central atlas in a NEW directory using local numbers and the original polar painting.

python3 landscape.py INPUTS OUTPUT [--cover DIRECTORY] [--albedo FILE] [--coast-mask FILE] [--full]
Requires Python 3.11+, NumPy, Pillow (WebP), h5dump, Node, C++17, libwebp and libzstd.
Supply polar.png (the 1254-square original), plus these pinned numerical grids and polygons.
  https://downloads.psl.noaa.gov/Datasets/udel.airt.precip/{air,precip}.mon.v501.ltm.nc
    as air.nc and precip.nc, Willmott & Matsuura via NOAA PSL, normals 1981–2010
  https://oceania.generic-mapping-tools.org/server/earth/earth_relief/earth_relief_10m_p.grd
    as depth.grd, SRTM15+ 2.7 via GMT, https://doi.org/10.1029/2019EA000658
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_{land,lakes}.geojson
    as land.geojson and lakes.geojson, Natural Earth
With --cover, also supply greenfrac_fpar_modis_5m.tar.bz2 and
modis_landuse_20class_5m_with_lakes.tar.bz2 from the NCAR WPS collection
at https://www2.mmm.ucar.edu/wrf/src/wps_files/.
The first run computes five numerical fields in DIRECTORY. Subsequent runs
reuse those fields. With --albedo, optionally add albedo_modis.tar.bz2
from the same source. FILE caches July's scalar broadband reflectance.
The default coast comes from Natural Earth polygons. For matched comparisons
only, --coast-mask app/terrain/base/land.png retains the numerical coverage
of the original NASA SVS Draining the Oceans mask. No satellite color data
is used. The four original polar islands remain independent of this choice.
No network access. The default sample goes up to level 2. Full builds use a
one-arc-minute working grid and the same projection, tile borders and mip filter.
"""
import argparse
from array import array
import hashlib
import json
import math
import mmap
import os
from pathlib import Path
import subprocess
import tarfile

import numpy as np
from PIL import Image

APP = Path(__file__).resolve().parents[1]
HASHES = {
    'polar.png': '2d380e46816a894c4174a316a18b2fd9cb263e0fec3b78b7f2ad42893ba15cd2',
    'land.geojson': '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416',
    'lakes.geojson': '2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9',
    'depth.grd': 'bf61348f617ae6c3d6df4f71192362f6eae6861eccabaa0c0334bf3686de8ec9',
    'air.nc': '5d41b0dc4f1e7441214e5d382605602573c94749c985fc4dd5619fe66392c8a9',
    'precip.nc': '25b2a6e27087261f16e479218c4e5fe11b407287f458e54da8aa2319df2c4527',
}
W, H = 21600, 10800
WRF = {
    'greenfrac_fpar_modis_5m': '2c6694d7c92ecb7389a925674d7659d4d7092b4f526a522445043973ea457d8b',
    'modis_landuse_20class_5m_with_lakes': 'd8f7dfa9b45f86ba46f96aee6e0202209b67043e4b9b782e39a59f9d076468e0',
}
FIELDS = ('leaves', 'forest', 'snow', 'bare', 'built')


def reflectance(inputs, cache):
    """NCAR WPS albedo is north first, unlike its vegetation and land-use grids."""
    if not cache.exists():
        path = inputs/'albedo_modis.tar.bz2'
        with path.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != 'cf0d3df8e6b07a2dc7222a0cbc023205a991859395292dc6161597faf02f8e6f':
                raise ValueError('Unexpected NCAR albedo archive')
        with cache.open('xb') as f:
            f.truncate(3600*7200*2)
        grid = np.memmap(cache, '<i2', 'r+', shape=(3600, 7200))
        with tarfile.open(path, 'r:bz2') as archive:
            for member in archive:
                if not member.isfile() or member.name.endswith('/index'):
                    continue
                x, y = [int(a.split('-')[0])-1 for a in Path(member.name).name.split('.')]
                data = archive.extractfile(member)
                data.seek(6*1206**2*2)
                values = np.frombuffer(data.read(1206**2*2), '>i2').reshape((1206, 1206))
                grid[y:y+1200, x:x+1200] = values[3:-3, 3:-3]
        del grid
    with cache.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != 'a39a2fb6ca626e2d647c7332027503be14d1eba66b0662a32e96bfc798f9fa3d':
            raise ValueError('Incomplete July albedo. Choose an unused --albedo file.')
    return np.memmap(cache, '<i2', 'r', shape=(3600, 7200))


def prepare_cover(inputs, folder):
    """Read NCAR's 5-minute grids, dropping the three halo cells at each edge."""
    folder.mkdir()
    for key, digest in WRF.items():
        path = inputs/(key+'.tar.bz2')
        with path.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                raise ValueError(f'Unexpected WRF version: {key}')
        classes = key.startswith('modis_landuse')
        names = FIELDS[1:] if classes else FIELDS[:1]
        dst = [np.memmap(folder/(name+'.bin'), 'B', 'w+', shape=(2160, 4320)) for name in names]
        with tarfile.open(path, 'r|bz2', bufsize=262144) as archive:
            for member in archive:
                if not member.isfile() or member.name.endswith('/index'):
                    continue
                tile = Path(member.name).name
                x, y = [int(a.split('-')[0])-1 for a in tile.split('.')]
                w, h = min(600, 4320-x), min(600, 2160-y)
                stream = archive.extractfile(member)

                def grid():
                    return np.frombuffer(stream.read(606**2), 'B').reshape(606, 606)[3:h+3, 3:w+3]

                if classes:
                    # IGBP 1–5 forest, 8 woodland, 9 savanna, 13 urban, 15 ice, 16 bare
                    data = [np.zeros((h, w), np.uint8) for _ in names]
                    for code in range(1, 17):
                        values = grid()
                        if code <= 5:
                            data[0] += values
                        elif code in (8, 9):
                            data[0] += values//(2 if code == 8 else 4)
                        elif code in (13, 15, 16):
                            data[{13: 3, 15: 1, 16: 2}[code]][:] = values
                else:
                    for _ in range(6):
                        grid()
                    july = grid()
                    data = [np.where(july <= 100, july, 0)]
                for field, a in zip(dst, data):
                    field[2160-y-h:2160-y, x:x+w] = a[::-1]


def rasterize(path):
    """Even-odd fill at pixel centers, including holes and interior islands."""
    crossings = [array('H') for _ in range(H)]
    for feature in json.loads(path.read_bytes())['features']:
        geom = feature['geometry']
        polygons = geom['coordinates']
        if geom['type'] == 'Polygon':
            polygons = [polygons]
        for polygon in polygons:
            for ring in polygon:
                for (a, b), (c, d) in zip(ring, ring[1:]):
                    if d > b:
                        a, b, c, d = c, d, a, b
                    y0, y1 = (90-b)*60-.5, (90-d)*60-.5
                    for y in range(math.ceil(y0), math.ceil(y1)):
                        x = (180+a+(c-a)*(y-y0)/(y1-y0))*60
                        crossings[y].append(math.ceil(x-.5))
    packed = np.empty((H, W//8), np.uint8)
    row = np.empty(W, np.uint8)
    for y, line in enumerate(crossings):
        xs = sorted(line)
        if len(xs) % 2:
            raise ValueError(f'Open polygon on row {y}')
        row.fill(0)
        for a, b in zip(xs[::2], xs[1::2]):
            row[a:b] = 1
        packed[y] = np.packbits(row)
    return packed


def reduce_coverage(samples, count):
    """Integrate 675 source cells per 128 output cells, splitting fractional edges."""
    i, f = np.divmod(np.arange(count+1, dtype=np.uint32)*675, 128)
    sums = np.cumsum(samples, axis=1, dtype=np.uint32)
    values = sums[:, np.maximum(i, 1)-1]*128 + samples[:, i.clip(max=samples.shape[1]-1)]*f
    values[:, 0] = 0
    return np.diff(values, axis=1)


def shore(inputs, base, separate, coast_mask):
    if coast_mask:
        # A matched comparison keeps the application's exact fractional
        # coastline, including tiny islands and its choice of inland lakes.
        with Image.open(coast_mask) as image:
            if image.mode != 'L' or image.size != (4096, 2048):
                raise ValueError('Expected a 4096 by 2048 grayscale coverage mask')
            coast = np.asarray(image)
        (base/'land.png').write_bytes(coast_mask.read_bytes())
        return coast, rasterize(inputs/'lakes.geojson') if separate else None
    mask = rasterize(inputs/'land.geojson')
    lakes = rasterize(inputs/'lakes.geojson')
    lakes &= mask
    mask ^= lakes
    # Keep one bit per sample and reduce to the renderer's shared coverage map.
    out = Image.new('L', (4096, 2048))
    for i in range(16):
        rows = np.unpackbits(mask[i*675:(i+1)*675], axis=1)
        if separate:
            widths = reduce_coverage(rows, 4096)
            area = reduce_coverage(widths.T, 128).T
            block = Image.fromarray(((area*255+675**2//2)//675**2).astype('B'))
            del area, widths
        else:
            block = Image.fromarray(rows*255).resize((4096, 128), Image.Resampling.BOX)
        out.paste(block, (0, i*128))
    out.save(base/'land.png')
    return mask, lakes if separate else None


def climate(inputs, spring):
    # Offsets and units are specific to the exact classic NetCDF files above.
    t = np.memmap(inputs/'air.nc', '>f4', 'r', 7208, (12, 360, 720))
    p = np.memmap(inputs/'precip.nc', '>f4', 'r', 7212, (12, 360, 720))
    valid = (t.min(axis=0) > -100) & (p.min(axis=0) >= 0)
    fields = np.zeros((5 if spring else 4, 360, 720), np.float32)
    fields[:4, valid] = [t[:, valid].mean(axis=0), t[:, valid].max(axis=0),
                         p[:, valid].sum(axis=0)*10, p[5:8, valid].sum(axis=0)*10]
    if spring:
        fields[4, valid] = .32*t[4, valid]+.68*t[5, valid]
    # Extend nearest measured climate across coast pixels and small islands
    # without letting missing values turn the shore into a strip of desert.
    for _ in range(14):
        count = np.zeros_like(valid, np.float32)
        total = np.zeros_like(fields)
        for axis in [-1, -2]:
            for step in [-1, 1]:
                ok = np.roll(valid, step, axis)
                if axis == -2:
                    ok[min(step, 0)] = False
                count += ok
                total += np.roll(fields, step, axis)*ok
        fill = (~valid) & (count > 0)
        fields[:, fill] = total[:, fill]/count[fill]
        valid |= fill
    fields[:4, ~valid] = np.array([[21], [24], [1150], [300]])
    if spring:
        fields[4, ~valid] = 21
    return np.roll(fields, 360, -1)


def smooth(a, b, x):
    u = np.clip((x-a)/(b-a), 0, 1)
    return u*u*(3-2*u)


def mix(a, b, k):
    a = np.asarray(a, dtype=np.float32)
    b = np.asarray(b, dtype=np.float32)
    return a+(b-a)*k[..., None]


def resample(field, w, start, n, *, missing=None):
    """Bilinear interpolation at the same cell centers for every field."""
    h, width = field.shape
    x = (np.arange(w, dtype=np.float32)+.5)*(width/w)-.5
    y = (np.arange(start, start+n, dtype=np.float32)+.5)*(2*h/w)-.5
    ix, iy = np.floor(x).astype('i'), np.floor(y).astype('i')
    fx, fy = (x-ix).astype('f'), (y-iy).astype('f')[:, None]
    a = field[np.arange(iy[0], iy[-1]+2).clip(0, h-1)]

    def bilinear(rows):
        b = rows[:, ix]*(1-fx)+rows[:, (ix+1)%width]*fx
        return b[iy-iy[0]]*(1-fy)+b[iy-iy[0]+1]*fy

    if missing is None:
        return bilinear(a)
    # Normalize only over valid samples. Sentinel values in the ocean must
    # not darken snow and coastal dunes on the neighboring land pixels.
    valid = a != missing
    return bilinear(a*valid)/np.maximum(1e-6, bilinear(valid))


def ice(work, base):
    """Share one generated pack with the live shader and the tile builder."""
    subprocess.run(['./atlas', 'ice'], cwd=work.parent, check=True)
    sheet = np.fromfile(work/'ice.rgb', 'B').reshape(1536, 2048, 3)
    Image.fromarray(sheet[:, :, 0]).save(base/'ice-gpu.png')


def heights(tile_y, step):
    size = 600//step
    stripe = Image.new('L', (36*size, size))
    for x in range(36):
        path = APP/f'terrain/height/{x}/{tile_y}.webp'
        with Image.open(path) as tile:
            layer = tile.getchannel('R')
            if step > 1:
                layer = layer.resize((size, size), Image.Resampling.BOX)
            stripe.paste(layer, (x*size, 0))
    return np.asarray(stripe)


def cover_signal(layer, w, start, n):
    """Local vegetation contrast with a halo independent of strip boundaries."""
    # One sample on each side at native 5' spacing. A stencil in OUTPUT
    # pixels would lose the texture again as the atlas resolution increases.
    radius = max(1, round(2*w/layer.shape[1]))
    a = resample(layer, w, start-radius, n+2*radius)*.01
    mid = a[radius:-radius]
    cross = (a[:n]+a[2*radius:] + np.roll(mid, radius, 1) + np.roll(mid, -radius, 1))*.25
    # Limit large steps at water or ice, never propagate a new coastline.
    return mid, np.clip(mid-cross, -.16, .16)


def landscape(lon, lat, climate, terrain, bathy, grain, coverage, step, cover, albedo, lakes,
              canopy_detail=None):
    # Climate rates change with relief. Perturb colors alone, never positions.
    mean, warm, rain, june_august = climate[:4]
    h = terrain[1:-1]
    west = np.roll(h, 1, 1)
    east = np.roll(h, -1, 1)
    north, south = terrain[:-2], terrain[2:]
    relief = h-(west+east+north+south)*.25
    slope = (east-west+south-north)*(.026/math.sqrt(step))
    facet = .41*slope/np.sqrt(1+slope*slope)+np.clip(relief*.022, -.19, .19)
    rugged = smooth(1, 17, np.abs(relief)+.4*(np.abs(east-west)+np.abs(south-north))/step)
    wet = rain/(260+np.maximum(0, mean)*32+np.maximum(0, warm)*5)
    dry_season = smooth(.17, .01, june_august/(rain+1))*smooth(4, 16, mean)
    wet *= 1-.39*dry_season
    wet *= np.clip(1+.13*grain-.012*relief, .64, 1.36)
    # Blend foothills, steppe, temperate woodland and tropical rainforest.
    ochre = smooth(-10, -24, lat)*smooth(95, 117, lon)
    dry = mix([205, 170, 123], [163, 99, 56], ochre)
    dry = mix(dry, [117, 91, 67], smooth(7, 62, h)*(.84-.52*ochre))
    soil = mix(dry, [128, 104, 76], smooth(.04, .4, wet))
    grass = mix([92, 81, 49], [65, 72, 35], smooth(.38, .92, wet))
    soil = mix(soil, grass, smooth(.22, .76, wet))
    wood = mix([45, 59, 26], [26, 41, 13], smooth(.86, 1.44, wet))
    soil = mix(soil, wood, smooth(.65, 1.32, wet))
    # Dry-season grasslands, red sand basins and weathered uplands vary
    # within each biome. All bands use rainfall and terrain, even at the rim.
    winter = smooth(-5, -24, lat)
    savanna = winter*smooth(.28, .75, wet)*smooth(1.34, .82, wet)
    soil = mix(soil, [99, 77, 51], savanna*(.4+.22*dry_season))
    red_sand = smooth(440, 190, rain+grain*43)*smooth(2, 14, h)
    scrub = smooth(240, 550, rain+grain*49)*smooth(3, 25, h+grain*2)
    basin = mix([164, 119, 70], [137, 64, 32], red_sand)
    basin = mix(basin, [65, 71, 33], scrub)
    soil = mix(soil, basin, ochre*smooth(.56, .26, wet))
    alpine = smooth(16, 5, warm+.65*grain)*smooth(300, 1800, h*25)
    tundra = smooth(14, 6, warm+.65*grain)*smooth(52, 67, np.abs(lat))
    rock = mix([74, 67, 55], [125, 111, 98], smooth(95, 230, h))
    soil = mix(soil, rock, np.maximum(.8*alpine, .55*tundra)+.16*rugged)
    # Use the warmest month plus local height residual to locate perennial snow.
    summer = warm-.0067*(h*25-np.maximum(0, bathy))
    snow = smooth(4.5, -.8, summer+.75*grain)*smooth(12, 45, h)
    # Polar ice caps can reach the shore. In mountain belts the same feature
    # appears only on high ridges, lower on slopes with heavy snowfall.
    ice_cap = smooth(66, 74, lat)*smooth(10, 4, summer+grain)
    snow_line = 6010-3760*smooth(31, 51, np.abs(lat))-270*smooth(500, 1400, rain)
    peaks = smooth(-320, 420, h*25-snow_line+grain*85)
    snow = np.maximum(snow, np.maximum(ice_cap, peaks))
    snow = np.maximum(snow, smooth(-58, -69, lat))
    if cover:
        leaves, forest, ice, bare, urban = cover
        # July absorption of photosynthetically active radiation distinguishes
        # cultivated and dry terrain in the same rainfall zone. Combine with
        # tree cover, exposed terrain and the fraction occupied by glaciers.
        foliage = smooth(.08, .74, leaves+.038*grain)
        exposed = smooth(.10, .93, bare)
        summer_grass = mix([115, 93, 60], [48, 62, 24], foliage)
        trees = mix([59, 53, 26], [22, 38, 12], foliage)
        canopy = mix(summer_grass, trees, smooth(.02, .87, forest))
        vegetation = smooth(.01, .30, leaves+forest*.29)*(1-exposed)
        soil = mix(soil, canopy, .84*vegetation)
        soil = mix(soil, dry, exposed*(.52-.45*alpine)*(1-.64*ochre))
        soil = mix(soil, [92, 83, 68], urban*.48)
        if canopy_detail is not None:
            # Darken closed crowns, expose lighter soil through the gaps and
            # retain the boundaries of valleys and fields from the actual grid.
            leaves_edge, trees_edge = canopy_detail
            contrast = (.35*leaves_edge+.19*trees_edge)*vegetation
            temperate = smooth(12,18,warm)*smooth(29,21,warm)*smooth(.24,.76,wet)
            soil *= (1-contrast-.025*temperate*vegetation)[..., None]
            terrain_light = smooth(.18,.62,foliage)*(1-forest)*(1-exposed)
            soil += ((.48*grain-5*leaves_edge)*terrain_light)[..., None]*np.array([2.4,1.3,.55], 'f')
            # The July monsoon greens the surface before the dry substrate
            # is fully obscured. Use precipitation seasonality, not a region ID.
            monsoon = smooth(.50,.78,june_august/(rain+1))*smooth(17,26,mean)
            soil = mix(soil, [154,124,75], .29*monsoon*(1-forest)*(1-exposed))
        snow = np.maximum(ice, snow*(.41+.59*smooth(40, 69, np.abs(lat))))
        if albedo is not None:
            # Shortwave reflectance distinguishes sand seas, exposed uplands
            # and snow. Use it as a physical factor only, never as a coast mask.
            valid = smooth(.04, .11, albedo)
            desert = mix([102, 84, 65], [211, 176, 132], smooth(.12, .455, albedo))
            # Vary warm sand, bright salt pans and darker weathered outcrops.
            sand = smooth(.22, .34, albedo)*smooth(.46, .35, albedo)*smooth(190, 12, rain)
            desert += sand[..., None]*np.array([12, 0, -9], dtype='f')
            scarcity = smooth(.32, .06, leaves)*(1-forest)
            mineral = np.maximum(exposed, scarcity*.78)*valid*(1-.82*ochre)
            soil = mix(soil, desert, mineral*.83*smooth(64, 46, np.abs(lat)))
            soil *= (1+np.clip(albedo-.165, -.07, .09)*valid*(1-mineral))[..., None]
            red_soil = mix([96, 46, 22], [177, 115, 59], smooth(.135, .28, albedo))
            soil = mix(soil, red_soil, ochre*valid*smooth(.34, .15, leaves)*.73)
            cold = smooth(46, 67, np.abs(lat))*smooth(.36, .12, leaves)
            snow = np.maximum(snow, cold*smooth(.17, .30, albedo))
            # The Canadian Arctic may retain spring snow despite a positive
            # July mean. Combine May–June thaw, elevation and tree cover so
            # islands and continental lowlands at the same latitude differ.
            thaw = climate[4]-.0067*(h*25-np.maximum(0, bathy))+.66*grain
            freeze = smooth(13, 7, warm)*smooth(57, 68, lat)*(1-forest)
            snow = np.maximum(snow, smooth(2.4, -1.7, thaw)*freeze)
            # Dark summer tundra thaws early even when a coarse station
            # reports cold air. Preserve surveyed glacier coverage.
            snow = np.maximum(ice, snow*(1-.38*valid*smooth(.25,.135,albedo)
                                         *smooth(9,13,warm)*smooth(52,68,lat)))
            soil = mix(soil, [40, 45, 22], .54*smooth(46, 66, lat)*smooth(19, 8, warm))
            grain *= 1-.70*valid*exposed
            facet *= 1-.45*valid*exposed
    cap = smooth(.83,1.,snow)*(1-rugged)*smooth(60,73,np.abs(lat))
    soil = mix(soil, [236, 242, 245], snow)
    soil = mix(soil, [251, 253, 255], cap)
    soil *= (1+(1-.94*cap)*(facet+grain*(.064-.043*snow)))[..., None]
    # Bathymetric shelves and shallow turquoise water, in the color space
    # expected by the common polar ocean shader in atlas.cpp.
    depth = np.maximum(-bathy, 0)
    water = mix([2, 6, 28], [15, 51, 96], smooth(4200, 0, depth))
    warm_seas = smooth(48, 23, np.abs(lat))
    shelf = smooth(260, 10, depth)*smooth(-350, -50, bathy)
    water = mix(water, [22, 89, 125], shelf*(.12+.32*warm_seas))
    if lakes is None:
        water = mix(water, [5, 23, 49], smooth(-50, 180, bathy))
        water *= (1+.075*grain)[..., None]
    else:
        # A coarse elevation grid averages shore and water. An inlet at
        # positive mean elevation is still seawater, not an inland lake.
        water = mix(water, [16, 68, 115], .55*smooth(355, 42, depth))
        water = mix(water, [2, 6, 24], np.minimum(1, lakes/np.maximum(.001, 1-coverage)))
        water *= (1+.018*grain)[..., None]
        # atlas.cpp separates sea and land by the blue-minus-red signal.
        # Place that threshold at half the *geometric* footprint so a dark
        # vegetated island is not swallowed by bright shallow water.
        blue = water[..., 2]-water[..., 0]
        brown = soil[..., 0]-soil[..., 2]
        pivot = (blue-6)/np.maximum(1, blue+brown)
        bright = (80-water[..., 0])/np.maximum(1, soil[..., 0]-water[..., 0])
        pivot = np.clip(np.minimum(pivot, bright), .24, .81)
        coverage = coverage*pivot/(coverage*pivot+(1-coverage)*(1-pivot))
    return np.clip(mix(water, soil, coverage)+.5, 0, 255).astype('B')


def color_stream(inputs, work, mask, step, out, cover, july, lakes, preview=None):
    fields = climate(inputs, july is not None)
    subprocess.run(['h5dump', '-d', 'z', '-b', 'LE', '-o', 'depth.bin', inputs/'depth.grd'],
                   cwd=work, stdout=subprocess.DEVNULL, check=True)
    bed = np.fromfile(work/'depth.bin', '<i2').reshape((1080, 2160))[::-1].astype('f')*.5
    rng = np.random.default_rng(42891)
    noise = [rng.standard_normal((i//2, i), dtype=np.float32) for i in (288, 1080, 3240)]
    w, rows = W//step, 600//step
    lon = (np.arange(w, dtype=np.float32)+.5)*(360/w)-180
    next_tile = heights(0, step)
    prev = next_tile[:1]
    for tile_y in range(18):
        # Drop read-only archive pages between latitude bands on small hosts.
        for field in [*cover, july]:
            if field is not None and hasattr(mmap, 'MADV_DONTNEED'):
                field._mmap.madvise(mmap.MADV_DONTNEED)
        tile = next_tile
        next_tile = heights(tile_y+1, step) if tile_y < 17 else tile[-1:]
        heights_plus = np.concatenate((prev, tile, next_tile[:1]))
        prev = tile[-1:].copy()
        block = 4*step
        for k in range(0, rows, block):
            n = min(rows-k, block)
            start = tile_y*rows+k
            lat = 90-(np.arange(start, start+n, dtype=np.float32)[:, None]+.5)*(360/w)
            if mask.shape == (2048, 4096):
                coverage = resample(mask, w, start, n)/255
            else:
                land = np.unpackbits(mask[start*step:(start+n)*step], axis=1)
                coverage = land.reshape(n, step, w, step).mean(axis=(1, 3), dtype=np.float32)
            grid = [resample(layer, w, start, n) for layer in fields]
            depth = resample(bed, w, start, n)
            grain = rng.standard_normal((n, w), dtype=np.float32)*.37
            for layer, weight in zip(noise, (.68, .59, .54)):
                grain += resample(layer, w, start, n)*weight
            vegetation = [cover_signal(layer, w, start, n) for layer in cover[:2]]
            region = [band[0] for band in vegetation]
            region.extend(resample(layer, w, start, n)*.01 for layer in cover[2:])
            light = inland = None
            if july is not None:
                light = resample(july, w, start, n, missing=-999)*.0001
                lake = np.unpackbits(lakes[start*step:(start+n)*step], axis=1)
                inland = lake.reshape(n, step, w, step).mean(axis=(1, 3), dtype=np.float32)
            rgb = landscape(lon, lat, grid, heights_plus[k:k+n+2].astype('f'), depth, grain,
                            coverage, step, region, light, inland, [band[1] for band in vegetation] or None)
            out.write(rgb.tobytes())
            if preview is not None:
                cells = rgb.reshape(n//4, 4, w//4, 4, 3).sum(axis=(1, 3), dtype=np.uint16)
                preview.write(((cells+8)//16).astype('B').tobytes())


def build(inputs, output, full, directory, albedo, coast_mask=None):
    for name, digest in HASHES.items():
        if hashlib.sha256((inputs/name).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Unexpected input {name}')
    output.mkdir()
    cover = []
    if directory:
        if not directory.exists():
            prepare_cover(inputs, directory)
        cover = [np.memmap(directory/(key+'.bin'), 'B', 'r', shape=(2160, 4320)) for key in FIELDS]
        signature = hashlib.sha256()
        for field in cover:
            signature.update(field)
            if hasattr(mmap, 'MADV_DONTNEED'):
                field._mmap.madvise(mmap.MADV_DONTNEED)
        if signature.hexdigest() != '51ee847ccbbf88c5818ceb07f519facb7dff6bb32257c037c89bf1091c1c8a41':
            raise ValueError('Incomplete or incompatible cover data. Choose a new --cover directory.')
    work = output/'work'
    work.mkdir()
    base = output/'terrain'/'base'
    base.mkdir(parents=True)
    subprocess.run(['c++', '-std=c++17', '-O3' if full else '-O1', APP/'source'/'atlas.cpp', '-lwebp', '-lzstd',
                    '-o', output/'atlas'], check=True)
    subprocess.run(['node', '-e', """
        const c = require(process.argv[1]), fs = require('node:fs');
        const lat = Float32Array.from({length:16385}, (_, i) => c.latitude(i/16384));
        fs.writeFileSync('lat.raw', Buffer.from(lat.buffer));
        fs.writeFileSync('projection.raw', Buffer.from(c.grid().buffer));
    """, APP/'projection.js'], cwd=work, check=True)
    with Image.open(inputs/'polar.png') as polar:
        (work/'gr.rgb').write_bytes(polar.convert('RGB').tobytes())
    ice(work, base)
    mask, lakes = shore(inputs, base, albedo is not None, coast_mask)
    july = reflectance(inputs, albedo) if albedo else None
    env = {k: v for k, v in os.environ.items() if not k.startswith('ATLAS_')}
    env['ATLAS_DEST'] = 'terrain/'
    env['ATLAS_FLOES'] = '1'
    if full:
        env.update(ATLAS_BLOCKS='1', ATLAS_STDIN='1')
        with subprocess.Popen(['./atlas', 'pack'], cwd=output, env=env, stdin=subprocess.PIPE) as pack:
            with pack.stdin, (work/'preview.rgb').open('xb') as preview:
                color_stream(inputs, work, mask, 1, pack.stdin, cover, july, lakes, preview)
            if pack.wait():
                raise RuntimeError('Terrain packing failed')
    else:
        env.update(ATLAS_PREVIEW='1', ATLAS_LEVEL='2')
        with (work/'preview.rgb').open('wb') as out:
            color_stream(inputs, work, mask, 4, out, cover, july, lakes)
    del mask, cover, july, lakes
    with Image.frombytes('RGB', (5400, 2700), (work/'preview.rgb').read_bytes()) as day:
        day.save(base/'day.jpg', quality=96, subsampling=0)
    for args in ([['16384'], [], ['8192', '.125'], ['detail']] if full else [['2048'], []]):
        subprocess.run(['./atlas', *args], cwd=output, env=env, check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--full', action='store_true')
    parser.add_argument('--cover', type=Path)
    parser.add_argument('--albedo', type=Path)
    parser.add_argument('--coast-mask', type=Path)
    options = parser.parse_args()
    if options.albedo and not options.cover:
        parser.error('--albedo requires --cover')
    build(options.inputs.resolve(), options.output.resolve(), options.full, options.cover, options.albedo, options.coast_mask)
