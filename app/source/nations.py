"""Rebuild nations.js and the area test polygons with the Python standard library.

Source: Natural Earth vector v5.1.2, public domain.
https://www.naturalearthdata.com/about/terms-of-use/
https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson
Optional argument: directory containing the five previously downloaded files.
"""
from pathlib import Path
from math import cos, radians
from hashlib import sha256
from urllib.request import urlopen
from collections import defaultdict
import json
import sys

BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_"
DIGESTS = {
    "50m_admin_0_countries": "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
    "50m_admin_0_map_units": "b8d421aca6e9e08e8cdf09cc26af111cc3e0deba4fe915611d58ade71e8a4db0",
    "10m_admin_0_label_points": "2f26ad9dd03c543d1aec3cd593c288367fd27a0ccd68db8a31182a95ad361196",
    "10m_admin_0_boundary_lines_land": "74d9c16229c095fde65943a9919e337682f044bcebccb120764f38edf3b70f4a",
    "10m_coastline": "6f75ae0e0de157b14946e2255eb1f5486d9a13819032e26d4610852d296788f6",
}
SOURCE = Path(__file__).resolve().parent


def data(key):
    if len(sys.argv) > 1:
        raw = (Path(sys.argv[1]) / ("ne_" + key + ".geojson")).read_bytes()
    else:
        with urlopen(BASE + key + ".geojson", timeout=35) as res:
            raw = res.read(11_000_000)
    if sha256(raw).hexdigest() != DIGESTS[key]:
        raise ValueError(f"Unexpected data version for {key}")
    # These pinned sources use one compact JSON line. Decode only one
    # feature at a time instead of retaining a full world of raw geometry.
    text = raw.decode("utf-8")
    del raw
    marker = '"features":['
    cursor = text.index(marker) + len(marker)
    parse = json.JSONDecoder().raw_decode
    while True:
        feature,cursor = parse(text,cursor)
        yield feature
        if text[cursor] == "]":
            break
        assert text[cursor] == ","
        cursor += 1


# Short atlas labels in Russian. Geographic coverage follows the list of
# territories with ISO alpha-3 keys. Labels do not imply independence.
LABEL = {
    "BLR":"Беларусь", "MDA":"Молдова", "CHN":"Китай", "KOR":"Южная Корея",
    "PRK":"Северная Корея", "TKM":"Туркменистан", "KGZ":"Кыргызстан",
    "COD":"ДР Конго", "CAF":"ЦАР", "ARE":"ОАЭ", "DOM":"Доминикана",
    "HTI":"Гаити", "BHS":"Багамы", "CYM":"Каймановы острова", "IMN":"Остров Мэн",
    "SYC":"Сейшелы", "CPV":"Кабо-Верде", "VIR":"Виргинские о-ва США",
    "VGB":"Британские Виргинские о-ва", "MNP":"Северные Марианские о-ва",
    "SGS":"Южная Георгия", "IOT":"Чагос", "BES":"Карибские Нидерланды",
    "SHN":"Остров Святой Елены", "ATF":"Французские Южные территории",
    "HMD":"Херд и Макдональд", "GIB":"Гибралтар", "BVT":"Остров Буве",
    "UMI":"Атолл Мидуэй", "SJM":"Шпицберген", "PNG":"Папуа — Новая Гвинея",
}
# Some source points intentionally sit outside small islands to leave space
# for a printed label. Recenter those and a few very elongated countries.
ANCHOR = {
    "USA":(-98.4,38.6), "BRA":(-53.4,-12.1), "RUS":(96,61.5), "CHN":(104.7,35.8),
    "SWE":(15.7,62.2), "NOR":(11.9,63.9), "GRL":(-42.9,72.7), "UKR":(31.55,49.05),
    "VNM":(107.55,16.0), "NZL":(173.3,-41.37), "IDN":(116.3,-1.05),
    "GNQ":(10.47,1.56), "STP":(6.60,.25), "TTO":(-61.3,10.45),
    "SGS":(-36.81,-54.27), "IOT":(72.422,-7.335), "VCT":(-61.2,13.245),
    "ATG":(-61.802,17.074), "BES":(-68.268,12.208), "MAC":(113.53786,22.19807),
    "BHS":(-77.42,25.04), "SJM":(16.25,78.72), "JPN":(138.39,36.31),
    "MOZ":(35.0,-17.8), "PER":(-75.17,-10.0), "CHL":(-71.82,-35.99),
    "MYS":(102.24,4.0), "ITA":(12.54,42.57), "GBR":(-2.44,54.32),
}
# Approximate diameters in degrees for archipelagos, multi-part countries and
# territories spanning the date line. Remote outliers do not define framing.
SPAN = {
    "AUS":38, "USA":47, "CAN":47, "RUS":78, "BRA":43, "CHN":53, "GRL":27,
    "ATA":44, "ARG":38, "CHL":41, "FRA":12, "NOR":17, "DNK":4, "JPN":18,
    "IND":33, "IDN":51, "MYS":20, "ESP":13, "PRT":6, "NZL":15, "BES":.48,
    "ARE":5.5, "TTO":1.95, "GRC":10, "ITA":13, "PHL":17,
    "CYP":2.58, "HRV":5.2, "SJM":5.2, "SOM":17, "SEN":7, "MAR":12,
    "IOT":.38, "SLB":8.35, "MHL":5.4, "FSM":.37, "KIR":.62, "FJI":5.5,
    "SGS":1.8, "SLV":3.35, "MDV":3.6, "BHS":7.8, "ATG":.3, "STP":.41,
    "TUV":.24, "PYF":1.27, "TON":1.4, "GIB":.071, "BVT":.13, "UMI":.155,
    "TWN":4.05, "CPV":4.1, "GBR":11.0, "MLT":.41, "SYC":.46, "UKR":14.1,
}
EXTRA_UNITS = set("BES GLP REU SJM CCK CXR MTQ TKL GUF MYT".split())
OTHER_KEYS = {"NOR","FRA"}
LABEL_ONLY = {"GIB":"GIB","BVT":"BVT","MQI":"UMI"}


def area(poly):
    k = cos(radians(sum(p[1] for p in poly) / len(poly)))
    return k * abs(sum(x*v-y*u for (x,y),(u,v) in zip(poly,poly[1:])))


def entry(p, geometry, code):
    x,y = ANCHOR.get(code,(p["LABEL_X"],p["LABEL_Y"]))
    polys = geometry["coordinates"]
    if geometry["type"] == "Polygon":
        polys = [polys]
    ring = max((poly[0] for poly in polys), key=area)
    k = cos(radians(y))
    width = max(abs((u-x+180)%360-180)*k for u,v in ring)
    height = max(abs(v-y) for u,v in ring)
    d = SPAN.get(code,max(.035,2*max(width,height)))
    return dict(name=LABEL.get(code,p["NAME_RU"]),code=code,
                lat=round(y,5),lon=round(x,5),span=round(d,3))


AREA_KEYS = "RUS AFR GRL UKR AUS BRA CAN IND ARG KAZ USA CHN IDN MEX NOR ISL JPN ZAF CHL NZL DZA MDG".split()


def collect_area(areas, feature):
    p,g = feature["properties"],feature["geometry"]
    code = p["ADM0_A3"]
    africa = p["CONTINENT"] == "Africa"
    if not africa and code not in areas:
        return
    polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    for poly in polys:
        target = code
        if code == "RUS":
            # In this pinned file Crimea occupies a separate polygon.
            xs,ys = zip(*poly[0])
            if min(xs)>32 and max(xs)<37 and min(ys)>44 and max(ys)<47:
                target = "UKR"
        rings = []
        for ring in poly:
            pts = []
            for x,y in ring:
                q = [round(x,4),round(y,4)]
                if not pts or pts[-1]!=q:
                    pts.append(q)
            assert len(pts)>=4 and pts[0]==pts[-1]
            rings.append(pts)
        if africa:
            areas["AFR"].append(rings)
        if target in areas:
            areas[target].append(rings)


def nations():
    items = {}
    areas = {key:[] for key in AREA_KEYS}
    for kind in ("countries","map_units"):
        for feature in data("50m_admin_0_"+kind):
            if kind == "countries":
                collect_area(areas,feature)
            p = feature["properties"]
            code = p["ISO_A3"]
            if kind == "map_units":
                if code not in EXTRA_UNITS:
                    continue
            elif code == "-99":
                if p["ADM0_A3"] not in OTHER_KEYS:
                    continue
                code = p["ADM0_A3"]
            items[code] = entry(p,feature["geometry"],code)
    for feature in data("10m_admin_0_label_points"):
        code = LABEL_ONLY.get(feature["properties"]["sr_gu_a3"])
        if not code:
            continue
        x,y = feature["geometry"]["coordinates"]
        items[code] = dict(name=LABEL[code],code=code,lat=round(y,5),lon=round(x,5),span=SPAN[code])
    assert len(items) == 249
    assert len({n["name"] for n in items.values()}) == len(items)
    for code, n in items.items():
        assert n["name"] and -180 <= n["lon"] <= 180 and -90 <= n["lat"] <= 90 and 0 < n["span"] < 180
    assert all(areas.values()) and len(areas["UKR"])==3 and len(areas["RUS"])==100
    with (SOURCE/"area-test.json").open("w",encoding="utf-8") as out:
        json.dump(areas,out,separators=(",",":"))
        out.write("\n")
    return sorted(items.values(),key=lambda n:(-n["span"],n["code"]))


def parts(feature):
    g = feature["geometry"]
    return g["coordinates"] if g["type"]=="MultiLineString" else [g["coordinates"]]


def borders():
    lines,edges = [],defaultdict(list)
    for feature in data("10m_admin_0_boundary_lines_land"):
        p = feature["properties"]
        # Use the Ukrainian classification where supplied, otherwise the
        # ISO classification if present, then the source's ordinary line.
        category = p.get("FCLASS_UA") or p.get("FCLASS_ISO") or p["FEATURECLA"]
        if not category.startswith("International boundary"):
            continue
        for coords in parts(feature):
            points=[]
            for x,y in coords:
                assert -180 <= x <= 180 and -90 <= y <= 90
                pair=(round(x,5),round(y,5))
                if not points or pair!=points[-1]:
                    points.append(pair)
            if len(points)>1:
                edges[points[0]].append(len(lines))
                edges[points[-1]].append(len(lines))
                lines.append(points)
    # Many pieces end at internal provincial boundaries. Join only degree-2
    # vertices. This eliminates repeated endpoints without cutting bends.
    chains = []
    for line in lines:
        if not line:
            continue
        chain = line.copy()
        line.clear()
        for direction in range(2):
            while len(edges[chain[-1]])==2:
                a,b = edges[chain[-1]]
                part = lines[a] or lines[b]
                if not part:
                    break
                if part[0] != chain[-1]:
                    part.reverse()
                assert part[0]==chain[-1]
                chain.extend(part[1:])
                part.clear()
            chain.reverse()
        chains.append(chain)
    return chains,{pt for pt,adj in edges.items() if len(adj)==1}


def simplify(points,keep,tol):
    # Iterative Douglas–Peucker, split at protected vertices. Limit segment
    # length so curved parallels remain smooth after polar reprojection.
    anchors = sorted(keep)
    stack = list(zip(anchors,anchors[1:]))
    while stack:
        a,b = stack.pop()
        if b<=a+1:
            continue
        x,y = points[a]
        u,v = points[b]
        k = max(.5,cos(radians((y+v)/2)))
        dx,dy = (u-x)*k,v-y
        sq = dx*dx+dy*dy
        worst,index = tol*tol,None
        for i in range(a+1,b):
            px,py = points[i]
            rx,ry = (px-x)*k,py-y
            dot = rx*dx+ry*dy
            if dot>0:
                t = 1 if dot>=sq else dot/sq
                rx -= t*dx
                ry -= t*dy
            err = rx*rx+ry*ry
            if err>worst:
                worst,index = err,i
        if index is None and (abs(u-x)>1 or abs(v-y)>1):
            index = (a+b)//2
        if index is not None:
            keep.add(index)
            stack.extend(((a,index),(index,b)))
    return [points[i] for i in sorted(keep)]


def coasts(endpoints,tolerance=.013):
    # Protect coast vertices near the ends of terrestrial borders.
    cells = defaultdict(list)
    for x,y in endpoints:
        for i in range(round(10*x)-1,round(10*x)+2):
            for j in range(round(10*y)-1,round(10*y)+2):
                cells[i,j].append((x,y))
    for feature in data("10m_coastline"):
        if feature["properties"]["featurecla"] != "Coastline":
            continue  # Exclude the synthetic "Null Island" marker at (0,0).
        for coords in parts(feature):
            keep = {0,len(coords)-1}
            for i,(x,y) in enumerate(coords):
                for u,v in cells.get((round(10*x),round(10*y)),()):
                    if (u-x)**2+(v-y)**2<.035**2:
                        keep.add(i)
                        break
            pts = simplify(coords,keep,tolerance)
            if coords[0]==coords[-1] and len(pts)<4:
                # Keep tiny islands as rings, even at this scale.
                pts = simplify(coords,keep,tolerance*.15)
                if len(pts)<4:
                    pts = coords
            out = []
            for x,y in pts:
                p = (round(x,5),round(y,5))
                if not out or p!=out[-1]:
                    out.append(p)
            if len(out)>1:
                yield out


def js_array(result,name,items):
    result.extend(f"const {name}=[\n".encode())
    lines,vertices = 0,0
    for item in items:
        if lines:
            result.extend(b",\n")
        if name!="NATIONS":
            vertices += len(item)
            assert all(-180<=x<=180 and -90<=y<=90 for x,y in item)
            assert all(abs(a[0]-b[0])<2 for a,b in zip(item,item[1:]))
        result.extend(json.dumps(item,ensure_ascii=False,separators=(",",":")).encode())
        lines += 1
    result.extend(b"\n];\n")
    print(name,lines,"entries,",vertices,"line vertices")
    return vertices


if __name__ == "__main__":
    labels = nations()
    source = bytearray(b"// Natural Earth, public domain. See source/nations.py and README.md.\n"
                       b"// NATIONS: countries and territories, degrees. BORDERS and COASTS: polylines of [lon,lat].\n")
    js_array(source,"NATIONS",labels)
    geometry,endpoints = borders()
    nb = js_array(source,"BORDERS",geometry)
    del geometry
    nc = js_array(source,"COASTS",coasts(endpoints))
    assert 65_000<=nb<=120_000 and 90_000<=nc<=120_000
    out = SOURCE.parent / "nations.js"
    out.write_bytes(source)
    print(out.stat().st_size,"bytes")
