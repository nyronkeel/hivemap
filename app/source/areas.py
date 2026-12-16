"""Reproduce the atlas area check with Python 3 and Node.js (no dependencies).

Run python3 -B source/areas.py from the atlas directory. Optionally put the
three pinned Natural Earth v5.1.2 inputs in a directory and pass its location
as the first argument. The only permanent output is ../areas.js.

- ne_50m_admin_0_countries.geojson and ne_50m_admin_0_map_units.geojson
- ne_10m_admin_0_map_units.geojson

Use 10m for territories below approximately 50,000 km² at 50m and for
territories absent at 50m. Preserve the controls from area-test.json.
This is a projection consistency check. The numbers describe the source
polygons, including generalized coastlines and partial island coverage.
Avoid summing territories: e.g. the Norway control already includes Svalbard.
"""
import json
from math import radians, sin
from pathlib import Path
from hashlib import sha256
import re
import subprocess
import sys
import tempfile
from urllib.request import urlopen
import os
import nations

ROOT = Path(__file__).resolve().parent
DIGEST = "57da82be755f4afccd8f3b14251bb2752f5df1395f47d2d86f817470c4a48862"


def details():
    """Stream features instead of decoding the entire 10m world in memory."""
    key = "10m_admin_0_map_units"
    if len(sys.argv)>1:
        raw = (Path(sys.argv[1]) / ("ne_" + key + ".geojson")).read_bytes()
    else:
        with urlopen(nations.BASE + key + ".geojson",timeout=60) as response:
            raw = response.read(14_000_000)
    if sha256(raw).hexdigest()!=DIGEST:
        raise ValueError(f"Unexpected data version for {key}")
    start = raw.index(b'{"type":"Feature"')
    parse = json.JSONDecoder().raw_decode
    while start>=0:
        end = raw.find(b',{"type":"Feature"',start)
        yield parse(raw[start:end if end>=0 else None].decode())[0]
        if end<0:
            break
        start = end+1


def longitude_span(ring,limit):
    """Include the intersection with the limiting parallel on crossing edges."""
    xs = []
    x,y = ring[-1]
    for u,v in ring:
        if v<limit:
            xs.append(u)
        if (v<limit)!=(y<limit):
            xs.append(x+(u-x)*(limit-y)/(v-y))
        x,y = u,v
    if xs:
        return min(xs),max(xs)


def estimate(parts):
    """Approximate km² for source selection only. Final areas use Carto.q."""
    area = 0
    for poly in parts:
        for i,ring in enumerate(poly):
            integral = sum(radians(u-x)*(sin(radians(y))+sin(radians(v)))
                           for (x,y),(u,v) in zip(ring,ring[1:]))
            area += (-1 if i else 1)*abs(integral)*6371**2*.5
    return area


def polygons():
    areas = json.loads((ROOT/'area-test.json').read_bytes())
    base = set(areas)
    with (ROOT.parent/'nations.js').open(encoding='utf-8') as f:
        codes = {json.loads(line.rstrip(',\n'))['code'] for line in f if line.startswith('{"name":')}
    source = (ROOT.parent/'projection.js').read_text(encoding='utf-8')
    match = re.search(r'const\s+gaps\s*=\s*(\[.*?\])\s*;',source,re.S)
    band = re.search(r'function\s+angular\(lat\)\s*\{\s*if\(lat>=([\d.]+)\)',source)
    if match and band:
        gaps,limit = json.loads(match[1]),float(band[1])
    else:
        gaps,limit = [],0
        print("Cannot extract angular intervals, skipping the 10m intersection check.")
    affected = set()
    for kind in ('countries','map_units','extra'):
        if kind=='extra':
            refine = {c for c in codes-base if estimate(areas.get(c,[])) < 50_000}
            detailed = {}
        data = details() if kind=='extra' else nations.data('50m_admin_0_'+kind)
        for feature in data:
            p,g = feature['properties'],feature['geometry']
            code = p['ISO_A3'] if p['ISO_A3']!='-99' else p['ADM0_A3']
            geoms = g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
            if kind=='extra':
                # Antarctica necessarily intersects the redistributed longitudes.
                if code!='ATA' and gaps:
                    for poly in geoms:
                        span = longitude_span(poly[0],limit)
                        if span:
                            for _,a,b in gaps:
                                if span[0]<b and span[1]>a:
                                    affected.add((code,a,b))
                # The two Palestinian map units use Natural Earth's PSX.
                if code=='PSX':
                    code = 'PSE'
                if code not in refine:
                    continue
            if kind=='map_units' and code not in nations.EXTRA_UNITS:
                continue
            if code not in codes or code in base:
                continue
            if kind=='extra':
                detailed.setdefault(code,[]).extend(geoms)
            else:
                for poly in geoms:
                    areas.setdefault(code,[]).append([[[round(x,5),round(y,5)] for x,y in ring] for ring in poly])
    assert set(detailed)==refine,refine-set(detailed)
    areas.update(detailed)
    print(len(detailed),'territories at 1:10m,',len(codes)-len(detailed),'at 1:50m, plus AFR',flush=True)
    if gaps:
        print("10m longitude overlaps outside Antarctica:",sorted(affected),flush=True)
    assert set(areas)==codes|{'AFR'}, codes-set(areas)
    return areas


if __name__=='__main__':
    # The temporary file is automatically released with stdin. On POSIX
    # replace the process to avoid holding both runtimes in memory.
    command = ['node','--max-old-space-size=48',str(ROOT/'areas.cjs')]
    with tempfile.TemporaryFile(mode='w+',encoding='utf-8') as stream:
        json.dump(polygons(),stream,separators=(',',':'))
        stream.seek(0)
        if os.name=='posix':
            os.dup2(stream.fileno(),0,inheritable=True)
            os.execvp(command[0],command)
        else:
            subprocess.run(command,stdin=stream,check=True)
