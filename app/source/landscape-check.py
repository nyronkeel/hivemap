"""Verify a generated preview or full atlas and its night map, read-only.

python3 landscape-check.py OUTPUT [--coast-mask app/terrain/base/land.png]
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

from nightlights import W, H, corridors


def verify_tiles(folder):
    work = folder/'work'
    full = (work/'world16384.rgb').exists()
    checked = 0
    for level in range(8 if full else 3):
        size = 1 << level
        width = size if level <= 5 else size//8
        offset = (size-width)//2
        for i in range(offset, offset+width):
            for j in range(offset, offset+width):
                dx, dy = [max(0, abs(2*k+1-width)-1) for k in (i, j)]
                if level <= 5 and dx*dx+dy*dy >= width*width:
                    continue
                with Image.open(folder/f'terrain/{level}/{i}/{j}.webp') as tile:
                    assert tile.size == (516, 516)
                    if level <= 2 or (i+j*17) % 29 == 0:
                        tile.load()
                checked += 1
    for n in (512, 1024):
        with (work/f'world{2*n}.rgb').open('rb') as src, (work/f'world{n}.rgb').open('rb') as dst:
            for _ in range(n//32):
                rgb = np.fromfile(src, 'B', 32*n*12).reshape(32, 2, n, 2, 3)
                expected = (rgb.sum(axis=(1, 3), dtype=np.uint16)+2)//4
                assert np.array_equal(expected.ravel(), np.fromfile(dst, 'B', 32*n*3))
            assert not src.read(1) and not dst.read(1)
    print(checked, 'WebP headers, sampled decodes and 2 exact mip reductions')


def verify_fields(folder, coast):
    base = folder/'terrain/base'
    with Image.open(base/'day.jpg') as day:
        assert day.mode == 'RGB' and day.size == (5400, 2700)
    with Image.open(base/'ice-gpu.png') as ice:
        assert ice.mode == 'L' and ice.size == (2048, 1536)
        raw = np.fromfile(folder/'work/ice.rgb', 'B').reshape(1536, 2048, 3)
        assert all(np.array_equal(raw[:, :, k], np.asarray(ice)) for k in range(3))
        # Both WebGL and Canvas sample the offshore band. It must include
        # open leads and snow, not just land or a constant middle gray.
        strip = raw[238:668, :, 0]
        assert np.mean(strip < 75) > .05 and np.mean(strip > 170) > .2
        assert raw[900:, :, 0].mean() > strip.mean()
        print('Offshore lead and snow fractions', round(np.mean(strip < 75), 3),
              round(np.mean(strip > 170), 3))
    if coast:
        assert coast.read_bytes() == (base/'land.png').read_bytes(), 'Coast mask changed'
    with Image.open(base/'land.png') as land, Image.open(base/'lights.jpg') as night:
        assert land.mode == night.mode == 'L' and land.size == (4096, 2048) and night.size == (W, H)
        coverage = np.asarray(land.resize((W, H), Image.Resampling.BILINEAR))
        lights = np.asarray(night)
        for lon, lat in [(30.52, 50.45), (-.12, 51.5), (2.33, 48.87), (-73.98, 40.76)]:
            x, y = int((180+lon)*10), int((90-lat)*10)
            assert lights[y-1:y+2, x-1:x+2].max() > 100, (lon, lat)
        # Glare and JPEG ringing can reach water, the luminous cores cannot.
        assert lights[coverage == 0].max() < 100
        print('Land and night map registered, bright cores', np.count_nonzero(lights > 100))


def verify_connections():
    light = np.zeros((H, W), np.float32)
    mask = np.full((H, W), 255, 'B')
    mask[800, 92] = 0
    corridors(light, mask, np.array([W-2, 2, 90, 94]), np.array([900, 900, 800, 800]),
              np.array([60., 120., 60., 120.]))
    assert light[900, 0] > 0, 'Disconnected across date line'
    assert not light[800].any(), 'Inferred connection crossed water'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--coast-mask', type=Path)
    options = parser.parse_args()
    verify_tiles(options.folder)
    verify_fields(options.folder, options.coast_mask)
    verify_connections()
