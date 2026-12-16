"""Reproduce the offline OpenFreeMap excerpts. No geocoder or private API key."""
import argparse
import base64
import gzip
import io
import math
from pathlib import Path
import struct
import time
import urllib.request
import zlib


ROOT = Path(__file__).resolve().parents[1] / 'terrain' / 'city'
PLANET = '20261214_190122_pt'
Z = 14
LOCATIONS = (
    ('Kyiv', 50.4501, 30.5234),
    ('Paris', 48.87195, 2.3316),
    ('New York', 40.758, -73.9855),
    ('Prague', 50.0873, 14.4211),
)


def tiles(lat, lon):
    n = 1 << Z
    cx = math.floor(n * (lon + 180) / 360)
    cy = math.floor(n * (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2)
    for dx, dy in sorted(((x, y) for x in range(-1, 2) for y in range(-1, 2)),
                         key=lambda item: sum(a*a for a in item)):
        yield f'{Z}/{cx+dx}/{cy+dy}'


def check(data):
    # Check gzip CRC and length, then validate each complete MVT layer frame.
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        buf = stream.read(16 << 20)
    if not buf or len(buf) == 16 << 20:
        raise ValueError('Empty or oversized tile')
    offset = 0
    while offset < len(buf):
        if buf[offset] != 26:
            raise ValueError('Invalid tile layer tag')
        offset += 1
        length = 0
        for shift in range(0, 35, 7):
            v = buf[offset]
            offset += 1
            length |= (v & 127) << shift
            if v < 128:
                break
        else:
            raise ValueError('Invalid layer length')
        offset += length
        if not length or offset > len(buf):
            raise ValueError('Truncated tile layer')


def check_dem(data):
    if data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR':
        raise ValueError('Invalid PNG')
    if struct.unpack_from('>IIBB', data, 16) not in ((256, 256, 8, 2), (256, 256, 8, 6)):
        raise ValueError('Expected 256x256 RGB(A)')
    offset = 8
    while offset < len(data):
        length, kind = struct.unpack_from('>I4s', data, offset)
        end = offset + length + 8
        if zlib.crc32(data[offset+4:end]) != struct.unpack_from('>I', data, end)[0]:
            raise ValueError('Corrupt PNG chunk')
        offset = end + 4
        if kind == b'IEND' and offset == len(data):
            return
    raise ValueError('Missing IEND')


def fetch(key, dem):
    if dem:
        link = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{key}.png'
        mime = 'image/png'
    else:
        link = f'https://tiles.openfreemap.org/planet/{PLANET}/{key}.pbf'
        mime = 'application/vnd.mapbox-vector-tile'
    request = urllib.request.Request(link, headers={
        'Accept-Encoding': 'gzip', 'User-Agent': 'HiveMap/1.0'})
    with urllib.request.urlopen(request, timeout=18) as reply:
        if reply.status != 200 or reply.headers.get_content_type() != mime:
            raise ValueError(f'Unexpected tile response for {key}')
        data = reply.read(4 << 20)
    if len(data) == 4 << 20:
        raise ValueError(f'Oversized download for {key}')
    if dem:
        return gzip.decompress(data) if data.startswith(b'\x1f\x8b') else data
    return data if data.startswith(b'\x1f\x8b') else gzip.compress(data, mtime=0)


def sidecar(key, data):
    value = base64.b64encode(data).decode('ascii')
    return f"globalThis.citySeeds??={{}};globalThis.citySeeds['{key}']='{value}';\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--refresh', action='store_true', help='also fetch existing tiles')
    mode.add_argument('--check', action='store_true', help='verify both files per tile locally')
    args = parser.parse_args()
    total = 0
    groups = {city: list(tiles(lat, lon)) for city, lat, lon in LOCATIONS}
    parents = set()
    for keys in groups.values():
        for key in keys:
            z, x, y = map(int, key.split('/'))
            parents.add(f'{z-2}/{x//4}/{y//4}')
    groups['Terrain'] = sorted(parents)
    for city, keys in groups.items():
        size = 0
        dem = city == 'Terrain'
        for key in keys:
            raw, js = (ROOT / (key+ext) for ext in ('.png' if dem else '.pbf.gz', '.js'))
            cached = raw.exists() and not args.refresh
            if args.check or cached:
                data = raw.read_bytes()
            else:
                time.sleep(.28)
                data = fetch(key, dem)
            (check_dem if dem else check)(data)
            if args.check:
                if js.read_text('ascii') != sidecar(key, data):
                    raise ValueError(f'Sidecar differs from {key}')
            else:
                raw.parent.mkdir(parents=True, exist_ok=True)
                if not cached:
                    raw.write_bytes(data)
                if not cached or not js.exists() or js.read_text('ascii') != sidecar(key, data):
                    js.write_text(sidecar(key, data), encoding='ascii')
            size += len(data)
            print(key, len(data), flush=True)
        total += size
        print(city, size, flush=True)
    print('Total', total)


if __name__ == '__main__':
    main()
