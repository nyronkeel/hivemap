"""Pack local WGS84 GeoJSON into buffered z14 building tiles, without a network.

Supply a small FeatureCollection or stream one Feature per line (.geojsonl,
.geojsonseq or a gzip-compressed stream including Microsoft .csv.gz).
Buildings use height and min_height in metres. Optional streets use name,
class and width in metres. Use --nyc for NYC OTI BUILDING and CSCL fields.
--ocean takes marine polygons with island holes for surveyed coastlines.
Use a scratch output directory to inspect files, or app/terrain/city to
install and register new tiles. Existing tiles are never overwritten.
Pass adjacent extracts from one survey together to preserve the tile
buffer. --tile-range limits the output and SQLite staging to a z14 region.
"""
import argparse
import ast
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import struct
import tempfile

N = 16384
EXTENT = 65536
# Carry complete polygons and a strip of neighbouring blocks across each edge.
GUTTER = EXTENT // 8
MAX_FEATURE = 1024 * 1024


def features(path):
    if path.suffix in ('.jsonl', '.ndjson', '.geojsonl', '.geojsonseq', '.gz'):
        with (gzip.open(path, 'rb') if path.suffix == '.gz' else path.open('rb')) as stream:
            while line := stream.readline(MAX_FEATURE + 1):
                if len(line) > MAX_FEATURE:
                    raise ValueError('Split oversized input features')
                # GDAL GeoJSONSeq can prefix records with the RFC 8142 RS.
                line = line.removeprefix(b'\x1e').strip()
                if line:
                    yield json.loads(line)
        return
    if path.stat().st_size > 5_000_000:
        raise ValueError('Use .geojsonl for inputs over 5 MB')
    obj = json.loads(path.read_bytes())
    if obj.get('type') != 'FeatureCollection':
        raise ValueError('Expected GeoJSON FeatureCollection')
    yield from obj['features']


def project(point):
    lon, lat = point[:2]
    if not (-180 <= lon <= 180 and -85 <= lat <= 85):
        raise ValueError('Expected WGS84 longitude, latitude')
    return (round((lon + 180) * N * EXTENT / 360),
            round((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * N * EXTENT / 2))


def tree_pack(filename, x, y, output):
    """Pack a filtered live-tree census. From app/source run
    python3 -c "import runpy;runpy.run_path('city-import.py')['tree_pack']('trees.csv',4824,6159,'../terrain/city')"
    """
    records = set()
    with open(filename, encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            u, v = project((float(row['longitude']), float(row['latitude'])))
            if u // EXTENT == x and v // EXTENT == y:
                # Row-major order lets the renderer trim invisible rows.
                records.add((v % EXTENT, u % EXTENT, min(255, max(0, int(row['tree_dbh'])))))
    if not 0 < len(records) <= 6000:
        raise ValueError('Expected 1 to 6000 street trees')
    with (Path(output)/'14'/str(x)/f'{y}.trees').open('xb') as f:
        for v, u, diameter in sorted(records):
            f.write(struct.pack('<HHB', u, v, diameter))


def path(points, polygon, hole):
    # Quantize once in global coordinates. Tile-local subtraction is exact.
    line = []
    for p in points:
        u = project(p)
        if not line or line[-1] != u:
            line.append(u)
    if polygon:
        if line and line[0] == line[-1]:
            line.pop()
        area = sum(x * line[i][1] - y * line[i][0] for i, (x, y) in enumerate(line[-1:] + line[:-1]))
        if not area:
            raise ValueError('Degenerate ring after coordinate quantization')
        if (area < 0) != hole:
            line.reverse()
    if not 2 <= len(line) <= 16384:
        raise ValueError('Invalid geometry or too many vertices')
    return line


def roof_tags(p):
    tags = {}
    for key in ('roof:shape', 'roof:material'):
        for name in (key, key.replace(':', '_')):
            value = p.get(name)
            if isinstance(value, str) and value.strip():
                tags[key] = value.strip()[:120]
                break
    return tags


def fields(feature, road, nyc):
    p = feature.get('properties') or {}
    if nyc:
        if road:
            if str(p.get('rw_type')) != '1':
                return None
            width = float(p.get('streetwidth') or 0) * .3048
            return {'class': 'secondary' if width >= 11 else 'minor',
                    'name': p.get('full_street_name') or '', 'width_m': width}
        if str(p.get('feature_code')) not in ('2100', '5110'):
            return None
        return {'render_height': float(p.get('height_roof') or 0) * .3048, **roof_tags(p)}
    if road:
        kind = p.get('class') or 'minor'
        if kind not in 'motorway trunk primary secondary tertiary minor service track path rail transit raceway busway'.split():
            raise ValueError('Use an OpenMapTiles transportation class')
        return {'class': kind, 'name': p.get('name') or '',
                'width_m': float(p.get('width') or 0)}
    height = float(p.get('height') or 0)
    if height == -1:  # Microsoft's unknown-height sentinel
        height = 0
    if not height and p.get('num_floors'):
        height = float(p['num_floors']) * 3.2
    return {'render_height': height,
            'render_min_height': float(p.get('min_height') or 0), **roof_tags(p)}


def identifier(feature, road, nyc):
    p = feature.get('properties') or {}
    if nyc:
        return int(p['physicalid' if road else 'doitt_id'])
    fid = feature.get('id', p.get('id'))
    if isinstance(fid, int) or isinstance(fid, str) and fid.isdecimal():
        return int(fid)
    # Keep GERS strings and features without IDs stable across differently
    # ordered extracts. Keep only the 53 bits JavaScript can read exactly.
    # Duplicate keys within a layer and tile fail the SQLite uniqueness test.
    if fid is None:
        fid = json.dumps(feature['geometry'], sort_keys=True, separators=(',', ':'))
    if not isinstance(fid, str) or not fid:
        raise ValueError('Invalid feature ID')
    return int.from_bytes(hashlib.blake2b(fid.encode(), digest_size=8).digest(), 'big') >> 11


def stage(db, filename, layer_id, nyc, bounds):
    road, ocean = layer_id == 1, layer_id == 2
    left, top, right, bottom = bounds
    for feature in features(filename):
        props = {'class': 'ocean'} if ocean else fields(feature, road, nyc)
        if props is None:
            continue
        if not all(math.isfinite(v) for v in props.values() if isinstance(v, float)):
            raise ValueError('Invalid dimensions')
        if not road and not ocean:
            low, high = props.get('render_min_height', 0), props['render_height']
            if not (0 <= low < 1400 and (high == 0 or low < high <= 1500)):
                raise ValueError('Invalid roof or base height')
        g = feature['geometry']
        kind = 'LineString' if road else 'Polygon'
        if g['type'] not in (kind, 'Multi' + kind):
            raise ValueError('Expected ' + kind + ' or Multi' + kind)
        fid = identifier(feature, road, nyc and not ocean)
        if not 0 <= fid < 2**53:
            raise ValueError('Use safe non-negative integer IDs')
        shapes = g['coordinates'] if g['type'].startswith('Multi') else [g['coordinates']]
        for part, shape in enumerate(shapes):
            lines = [path(line, not road, i > 0) for i, line in enumerate([shape] if road else shape)]
            if sum(map(len, lines)) > 16384:
                raise ValueError('Part exceeds the mesh vertex budget')
            xs, ys = zip(*lines[0])
            def tiles(values):
                if max(values) - min(values) >= (6 if ocean else 2) * EXTENT:
                    raise ValueError('Split long geometry or antimeridian crossings before import')
                return range((min(values) - GUTTER) // EXTENT, (max(values) + GUTTER) // EXTENT + 1)
            record = None
            for x in tiles(xs):
                if not left <= x % N <= right:
                    continue
                for y in tiles(ys):
                    if not top <= y <= bottom:
                        continue
                    if record is None:
                        record = json.dumps([lines, props], separators=(',', ':'))
                    db.execute('INSERT INTO features VALUES (?,?,?,?,?,?,?)',
                               (x % N, y, layer_id, fid, part, x, record))


# Minimal Mapbox Vector Tile v2 writer. The same browser decoder, geometry
# budget, gzip reader, sidecars and standalone assets service all providers.
def varint(n):
    if n < 0:
        raise ValueError('Negative unsigned integer')
    b = bytearray()
    while n > 127:
        b.append(128 | (n & 127))
        n >>= 7
    b.append(n)
    return bytes(b)


def field(tag, data):
    return varint(tag * 8 + 2) + varint(len(data)) + data


def layer(name, kind, records):
    keys, values = {}, {}
    body = bytearray(field(1, name.encode()) + b'\x78\x02\x28' + varint(EXTENT))
    for fid, lines, props in records:
        tags, coords = bytearray(), bytearray()
        for key, value in props.items():
            raw = field(1, value.encode()) if isinstance(value, str) else b'\x19' + struct.pack('<d', value)
            tags += varint(keys.setdefault(key, len(keys))) + varint(values.setdefault(raw, len(values)))
        x = y = 0
        for line in lines:
            for i, (u, v) in enumerate(line):
                if i == 0:
                    coords.append(9)
                elif i == 1:
                    coords += varint(8 * (len(line) - 1) + 2)
                for delta in (u - x, v - y):
                    coords += varint(2 * delta if delta >= 0 else -2 * delta - 1)
                x, y = u, v
            if kind == 3:
                coords.append(15)
        body += field(2, b'\x08' + varint(fid) + field(2, tags) + b'\x18' + varint(kind) + field(4, coords))
        if len(body) > 8 * 1024**2:
            raise ValueError('Oversized tile')
    for key in keys:
        body += field(3, key.encode())
    for raw in values:
        body += field(4, raw)
    return field(3, body)


def packet(db, x, y, metadata):
    count = vertices = 0

    def records(layer_id):
        nonlocal count, vertices
        for fid, origin, data in db.execute(
                'SELECT fid,origin,data FROM features WHERE x=? AND y=? AND layer=? ORDER BY fid,part',
                (x, y, layer_id)):
            lines, props = json.loads(data)
            vertices += sum(map(len, lines))
            count += 1
            if vertices >= 480000 or count >= 70000:
                raise ValueError('Tile exceeds decoder budget')
            yield fid, [[(a-origin*EXTENT, b-y*EXTENT) for a,b in ring] for ring in lines], props

    raw = layer('hive_survey', 1, [(1, [[(0, 0)]], metadata)])
    raw += layer('building', 3, records(0))
    raw += layer('transportation', 2, records(1))
    if db.execute('SELECT 1 FROM features WHERE x=? AND y=? AND layer=2 LIMIT 1', (x, y)).fetchone():
        raw += layer('water', 3, records(2))
    if len(raw) > 8 * 1024**2:
        raise ValueError('Tile exceeds decoder budget')
    return gzip.compress(raw, compresslevel=7, mtime=0)


def register(root, keys):
    # Keep the large catalogue payload byte-identical.
    index = root/'city-packs.js'
    prefix = b'globalThis.CITY_PACKS='
    with index.open('rb') as f:
        header, line = f.readline(), f.readline()
        if not line.startswith(prefix):
            raise ValueError('Missing city tile index')
        packs = set(ast.literal_eval(line[len(prefix):].decode().strip().removesuffix(';')))
        body = f.read()
    packs.update(keys)
    index.write_bytes(header + prefix + repr(sorted(packs)).encode() + b';\n' + body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path, nargs='+')
    parser.add_argument('--streets', type=Path)
    parser.add_argument('--ocean', type=Path)
    parser.add_argument('--tile-range', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'),
                        default=(0, 0, N-1, N-1), help='Inclusive z14 output tile limits')
    parser.add_argument('--nyc', action='store_true')
    for key in ('source', 'version', 'license'):
        parser.add_argument('--' + key, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--skip-existing', action='store_true',
                        help='Keep installed tiles where a new survey overlaps older data')
    args = parser.parse_args()
    left, top, right, bottom = args.tile_range
    if not (0 <= left <= right < N and 0 <= top <= bottom < N):
        parser.error('Invalid z14 tile range')
    metadata = {k: vars(args)[k] for k in ('source', 'version', 'license')}
    if not all(v.strip() and len(v.encode()) <= 500 for v in metadata.values()):
        parser.error('Supply source, version and license of at most 500 bytes each')
    with tempfile.TemporaryDirectory() as work, sqlite3.connect(Path(work)/'index.sqlite') as db:
        db.execute('CREATE TABLE features (x,y,layer,fid,part,origin,data,PRIMARY KEY(x,y,layer,fid,part)) WITHOUT ROWID')
        for filename in args.input:
            stage(db, filename, 0, args.nyc, args.tile_range)
        if args.streets:
            stage(db, args.streets, 1, args.nyc, args.tile_range)
        if args.ocean:
            stage(db, args.ocean, 2, args.nyc, args.tile_range)
        query = 'SELECT DISTINCT x,y FROM features ORDER BY x,y'
        def target(x, y):
            return args.output/'14'/str(x)/(str(y)+'.pbf.gz')
        if not db.execute('SELECT 1 FROM features LIMIT 1').fetchone():
            parser.error('No eligible features')
        # Validate and spool one tile at a time before installing any of
        # them. Keep overlap with existing packs opt-in and read-only.
        db.execute('CREATE TABLE packets (x,y,data,PRIMARY KEY(x,y)) WITHOUT ROWID')
        for x, y in db.execute(query):
            if target(x, y).exists():
                if not args.skip_existing:
                    parser.error(f'Refusing to overwrite an existing tile at 14/{x}/{y}')
                print(f'14/{x}/{y}  skipped (existing)')
                continue
            db.execute('INSERT INTO packets VALUES (?,?,?)', (x, y, packet(db, x, y, metadata)))
        for x, y, data in db.execute('SELECT x,y,data FROM packets ORDER BY x,y'):
            file = target(x, y)
            file.parent.mkdir(parents=True, exist_ok=True)
            with file.open('xb') as f:
                f.write(data)
            print(f'14/{x}/{y}  {len(data)} bytes')
        app = Path(__file__).resolve().parents[1]
        if args.output.resolve() == app/'terrain'/'city' and db.execute('SELECT 1 FROM packets LIMIT 1').fetchone():
            register(app, (f'14/{x}/{y}' for x,y in db.execute('SELECT x,y FROM packets')))


if __name__ == '__main__':
    main()
