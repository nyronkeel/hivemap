"""Pack the same one-arcminute land and lake mask as landscape.py.

python3 city-coast.py INPUTS OUTPUT_JS
Inputs are the two pinned Natural Earth GeoJSON files in landscape.py.
"""
import base64
import gzip
import hashlib
import os
from pathlib import Path
import struct
import sys

os.environ["OPENBLAS_NUM_THREADS"] = os.environ["OMP_NUM_THREADS"] = "1"
sys.dont_write_bytecode = True
import numpy as np
from landscape import HASHES, W, H, rasterize


def pack(mask):
    """Positive variable-length edge deltas. A zero byte ends each row."""
    data = bytearray()
    count = 0
    for row in mask:
        dry = np.unpackbits(row)
        edges = np.flatnonzero(np.diff(dry, prepend=np.uint8(0)))
        count += edges.size
        prev = -1
        for x in edges.tolist():
            delta = x - prev
            prev = x
            while delta >= 128:
                data.append(128 | (delta & 127))
                delta >>= 7
            data.append(delta)
        data.append(0)
    return struct.pack('<HHI', W, H, count) + data


def build(inputs, output):
    paths = [inputs / name for name in ('land.geojson', 'lakes.geojson')]
    for path in paths:
        if hashlib.sha256(path.read_bytes()).hexdigest() != HASHES[path.name]:
            raise ValueError(f'Unexpected input {path.name}')
    mask = rasterize(paths[0])
    lakes = rasterize(paths[1])
    np.bitwise_not(lakes, out=lakes)
    mask &= lakes
    del lakes
    data = pack(mask)
    encoded = base64.b64encode(gzip.compress(data, compresslevel=8, mtime=0)).decode()
    print(len(data), 'raw bytes,', len(encoded), 'base64 bytes')
    output.write_text('// Natural Earth land and lakes, built with source/city-coast.py\n'
                      + f'globalThis.cityChannels="{encoded}";\n')


if __name__ == '__main__':
    build(*map(Path, sys.argv[1:]))
