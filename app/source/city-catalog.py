"""Pack GeoNames cities1000 and Natural Earth 1:10m urban areas for local use."""
import base64
import gzip
import math
from pathlib import Path
import re
import struct
import sys
import zipfile

def grid(x, y):
    return int(y+90)*360 + int(x+180) % 360

def places(path):
    groups = {}
    with zipfile.ZipFile(path).open('cities1000.txt') as source:
        for line in source:
            fields = line.decode().split('\t')
            name, ascii_name, alt = fields[1:4]
            y, x = map(float, fields[4:6])
            if abs(y)>84 or fields[7] in ('PPLX','PPLH','PPLQ','PPLW'):
                continue
            tags = [name]
            if ascii_name.lower()!=name.lower():
                tags.append(ascii_name)
            # Keep short local spellings as well as a transliterated name.
            for word in alt.split(','):
                if len(tags)>=4:
                    break
                if len(word)<36 and word not in tags and re.search('[А-Яа-яІіЇїЄє]',word):
                    tags.append(word)
            text = fields[8]+'|'.join(tags)
            point = [round(y*1e5),round(x*1e5),int(fields[14]),text,None]
            groups.setdefault(grid(round(x*1e5)/1e5,round(y*1e5)/1e5),[]).append(point)
    return groups

def contains(ring, x, y):
    u,v = ring[-1]
    result = False
    for a,b in ring:
        if (b>y)!=(v>y) and x<(u-a)*(y-b)/(v-b)+a:
            result = not result
        u,v = a,b
    return result

def simplify(line, tolerance):
    # Split the closed line at its furthest vertex, then simplify both halves.
    x,y = line[0]
    dx,dy = line[-1][0]-x,line[-1][1]-y
    d = dx*dx+dy*dy
    best, split = tolerance*tolerance,0
    for i,(u,v) in enumerate(line[1:-1],1):
        u,v = u-x,v-y
        t = min(1,max(0,(u*dx+v*dy)/d)) if d else 0
        e = (u-dx*t)**2+(v-dy*t)**2
        if e>best:
            best,split = e,i
    if not split:
        return [line[0],line[-1]]
    return simplify(line[:split+1],tolerance)[:-1]+simplify(line[split:],tolerance)

def areas(path, groups):
    with zipfile.ZipFile(path).open('ne_10m_urban_areas.shp') as source:
        source.read(100)
        while header:=source.read(8):
            rec=source.read(struct.unpack('>ii',header)[1]*2)
            if struct.unpack_from('<I',rec)[0]!=5:
                continue
            left,bottom,right,top,n,total=struct.unpack_from('<4dII',rec,4)
            if right-left>6.5 or top-bottom>6.5:
                continue
            candidates=[]
            for j in range(math.floor(bottom),math.floor(top)+1):
                for i in range(math.floor(left),math.floor(right)+1):
                    for p in groups.get(grid(i,j),()):
                        if left<=p[1]/1e5<=right and bottom<=p[0]/1e5<=top:
                            candidates.append(p)
            if not candidates:
                continue
            parts=(*struct.unpack_from('<%dI'%n,rec,44),total)
            for start,end in zip(parts,parts[1:]):
                ring=list(struct.iter_unpack('<dd',rec[44+4*n+16*start:44+4*n+16*end]))
                if sum((a[0]-b[0])*(a[1]+b[1]) for a,b in zip(ring,ring[1:]))>=0:
                    continue  # Interior rings have reverse winding.
                for p in sorted(candidates,key=lambda v:-v[2]):
                    y,x=p[0]/1e5,p[1]/1e5
                    if p[4] or not contains(ring,x,y):
                        continue
                    tolerance=.003
                    simple=simplify(ring,tolerance)[:-1]
                    while len(simple)>190:
                        tolerance*=1.6
                        simple=simplify(ring,tolerance)[:-1]
                    offsets=[(round((a-x)*1e4),round((b-y)*1e4)) for a,b in simple]
                    if len(offsets)>2 and all(abs(a)<32768 and abs(b)<32768 for a,b in offsets):
                        p[4]=offsets
                    break

def pack(groups, output):
    records,labels,shapes=bytearray(),bytearray(),bytearray([0])
    count=0
    for key in sorted(groups):
        for y,x,pop,name,ring in groups[key]:
            records.extend(struct.pack('<iiIII',y,x,pop,len(labels),len(shapes) if ring else 0))
            labels.extend((name+'\n').encode())
            if ring:
                count+=1
                shapes.append(len(ring))
                for pair in ring:
                    shapes.extend(struct.pack('<hh',*pair))
    size=len(records)//20
    raw=struct.pack('<II',size,len(labels))+records+labels+shapes
    data=base64.b64encode(gzip.compress(raw,compresslevel=5,mtime=0)).decode()
    files=(output.parent/'terrain'/'city')
    packs=sorted(p.relative_to(files).as_posix().split('.')[0]
                 for p in files.glob('*/*/*') if p.name.endswith(('.pbf.gz','.png')))
    print(size,'places,',count,'measured outlines,',len(data),'packed bytes')
    header='// GeoNames (CC BY 4.0), Natural Earth. Built with source/city-catalog.py\n'
    output.with_name('city-packs.js').write_text(header+f'globalThis.CITY_PACKS={packs!r};\n')
    output.write_text(header+f'globalThis.cityData="{data}";\n')

if __name__=='__main__':
    cities,urban,out=map(Path,sys.argv[1:])
    groups=places(cities)
    areas(urban,groups)
    pack(groups,out)
