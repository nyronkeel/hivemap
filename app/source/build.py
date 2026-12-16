"""Bundle the completed offline atlas and validate the tile inventory."""
import base64, json, re, subprocess
from pathlib import Path
root = Path(__file__).resolve().parents[1]
dst = root.parent / 'HiveMap.html'
blobs = root / 'terrain'
subprocess.run(['node',str(root/'source/pack-borders.cjs')],check=True,cwd=root)

def inventory(prefix, levels):
    """Include the full ring disk, even the center skipped by the viewer."""
    if prefix=='height/':
        for x in range(36):
            for y in range(18):
                yield f'height/{x}/{y}'
        return
    for z in range(levels):
        n = 1 << z
        area = range(n) if z < 6 else range(7*n//16, 9*n//16)
        for x in area:
            for y in area:
                dx = max(0, abs(2*x+1-n)-1)
                dy = max(0, abs(2*y+1-n)-1)
                if dx*dx + dy*dy < n*n:
                    yield f'{prefix}{z}/{x}/{y}'

def tile_size(data):
    """Read the dimensions without allocating a decoded pixel buffer."""
    if (len(data) < 30 or data[:4] != b'RIFF' or data[8:12] != b'WEBP'
            or int.from_bytes(data[4:8], 'little') + 8 != len(data)):
        return None
    tag = data[12:16]
    if tag == b'VP8 ' and data[23:26] == b'\x9d\x01\x2a':
        return tuple(int.from_bytes(data[i:i+2], 'little') & 0x3fff for i in (26, 28))
    if tag == b'VP8L' and data[20] == 0x2f:
        bits = int.from_bytes(data[21:25], 'little')
        return (bits & 0x3fff)+1, ((bits >> 14) & 0x3fff)+1
    if tag == b'VP8X':
        return tuple(int.from_bytes(data[i:i+3], 'little') + 1 for i in (24, 27))
    return None

if tile_size((blobs/'relief.webp').read_bytes()) != (2048,2048):
    raise ValueError('Invalid exterior relief dimensions')
if tile_size((blobs/'hive.webp').read_bytes()) != (2048,2048):
    raise ValueError('Invalid hive dimensions')
urls = []
for prefix, levels in [('', 8), ('ring/', 5), ('hive/', 5), ('height/', 1)]:
    start = len(urls)
    for key in inventory(prefix, levels):
        p = blobs / (key + '.webp')
        data = p.read_bytes()
        if tile_size(data) != ((600,600) if prefix=='height/' else (516,516)):
            raise ValueError(f'Invalid dimensions for WebP tile: {key}')
        urls.append(key)
        sidecar = p.with_suffix('.js')
        if not sidecar.exists() or sidecar.stat().st_mtime_ns < p.stat().st_mtime_ns:
            uri = 'data:image/webp;base64,' + base64.b64encode(data).decode()
            sidecar.write_text(f'window.terrainData("{key}","{uri}");\n')
    print(f'{len(urls)-start} tiles verified in {blobs/prefix}')
(root/"relief.js").write_text("const reliefData='data:image/webp;base64,"+base64.b64encode((root/"terrain"/"relief.webp").read_bytes()).decode()+"';\n")
def encoded_hive(key):
    if key=='ledge':
        data=(blobs/'ledge.jpg').read_bytes()
        if not data.startswith(b'\xff\xd8'):
            raise ValueError('Missing cliff texture')
        return "ledge:'data:image/jpeg;base64,"+base64.b64encode(data).decode()+"'"
    raw=(blobs/(key+'.webp')).read_bytes()
    if tile_size(raw)!=(2048,2048):
        raise ValueError('Invalid dimensions for '+key)
    return key+":'data:image/webp;base64,"+base64.b64encode(raw).decode()+"'"
(root/'hive-data.js').write_text('globalThis.hiveImages={'+','.join(map(encoded_hive,('hive','basin','ledge')))+'};\n')
coasts=(blobs/'base'/'bays.webp').read_bytes()
if tile_size(coasts)!=(2048,2048):
    raise ValueError('Run node source/margins.cjs to build the central coast')
(root/'overview.js').write_text("const overviewData='data:image/webp;base64,"+base64.b64encode(coasts).decode()+"';\n")

# HTTP clients consume the original compressed binary assets. Keep the source
# tables for local files and the portable document, without recompression.
def write_base_assets():
    folder=blobs/'base'
    folder.mkdir(exist_ok=True)
    def store(name,data):
        path=folder/name
        if not path.exists() or path.read_bytes()!=data:
            path.write_bytes(data)

    layers=re.findall(r"(\w+):\s*'data:image/(jpeg|png);base64,([^']+)'",(root/'textures.js').read_text())
    if {key for key,_,_ in layers}!={'moon','ice','clouds','lights','land','elevation','day'}:
        raise ValueError('Unexpected texture keys')
    for key,kind,value in layers:
        store(key+('.jpg' if kind=='jpeg' else '.png'),base64.b64decode(value,validate=True))
    # Prepare single-channel GPU resources at their native sampling size.
    # Do this offline to avoid decoding the full source in every new tab.
    from PIL import Image
    from io import BytesIO
    for key,size in [('ice',(2048,1536)),('moon',(800,400)),('elevation',(2048,1024))]:
        src=folder/(key+'.jpg')
        target=folder/(key+'-gpu.png')
        if target.exists() and target.stat().st_mtime_ns>=src.stat().st_mtime_ns:
            continue
        with Image.open(src) as raw, BytesIO() as out:
            channel=raw.getchannel(0) if key!='moon' else raw
            channel.resize(size, Image.Resampling.LANCZOS).save(out,'PNG',compress_level=4)
            store(target.name,out.getvalue())
    photo=(root/'observed.js').read_text().split("data:image/jpeg;base64,",1)[1].split("'",1)[0]
    store('observed.jpg',base64.b64decode(photo,validate=True))

    # Extract the six original GRIB records, preserving every byte. The tiny
    # decoder and the snapshot load independently after first presentation.
    code=(root/'forecast.js').read_text()
    table=re.search(r'const snapshot=(\[.*?\]);',code,flags=re.S)
    chunks=[base64.b64decode(i,validate=True) for i in json.loads(table[1])]
    if len(chunks)!=6 or any(t[:4]!=b'GRIB' or t[-4:]!=b'7777' for t in chunks):
        raise ValueError('Invalid offline forecast records')
    store('weather.grib2',b''.join(chunks))
    sizes=[len(t) for t in chunks]
    code=code[:table.start()]+f'const sizes={sizes};'+code[table.end():]
    code,n=re.subn(r'const raw=atob\(snapshot\[i\]\).*?raw.charCodeAt\(j\);',
                   'const offset=sizes.slice(0,i).reduce((a,b)=>a+b,0);\n'
                   '      const bytes=new Uint8Array(buffer,offset,sizes[i]);',code,flags=re.S)
    if n!=1 or 'function cached()' not in code:
        raise ValueError('Unknown GFS unpacker')
    code=code.replace('function cached()', 'function cached(buffer=globalThis.atlasForecastBuffer)')
    store('forecast.js',code.encode())

write_base_assets()
page=(root/'index.html').read_text().replace('<!-- Historical plates are loaded on demand. -->','<script defer src="maps.js"></script>')
material=(blobs/'base'/'materials.jpg').read_bytes()
(root/'materials-data.js').write_text("const materialData='data:image/jpeg;base64,"+base64.b64encode(material).decode()+"';\n")
base_scripts=('textures.js','observed.js','forecast.js','relief.js','overview.js','materials-data.js')
page=page.replace('<!-- Deferred base assets. -->','\n'.join(
    f'<script defer src="{js}"></script>' for js in base_scripts))
page=page.replace('<!-- Deferred hive textures. -->','<script defer src="hive-data.js"></script>')
css=(root/'style.css').read_text()
for f in (root/'fonts').glob('*.woff2'):
    css=css.replace('fonts/'+f.name,'data:font/woff2;base64,'+base64.b64encode(f.read_bytes()).decode())
page=page.replace('<link rel="stylesheet" href="style.css">','<style>\n'+css+'\n</style>')
logo=base64.b64encode((root/'logo.svg').read_bytes()).decode('ascii')
page=page.replace('"logo.svg"', '"data:image/svg+xml;base64,'+logo+'"')
pref,post=page.split('</body>')
script_pattern=r'^[ \t]*<script defer src="([^"]+)"></script>[ \t]*\n'
scripts=re.findall(script_pattern,pref,re.M)
if 'maps.js' not in scripts or not set(base_scripts)<=set(scripts) or scripts[-1]!='app.js':
    raise ValueError('Missing standalone archive or startup script')

# Inert data blocks keep megabytes of image literals out of V8 source,
# including the image tables that are only needed in the gallery.
reader=r'''<script>
function atlasAsset(id){return document.getElementById('asset-'+id)?.textContent}
function atlasEntries(ids){
  return new Proxy(ids,{get(list,i){
    return typeof i==='string' && /^\d+$/.test(i) && list[i]!=null ? atlasAsset(list[i]) : list[i];
  }});
}
const atlasTiles=new Proxy(Object.create(null),{get(_,key){return atlasAsset('tile-'+key)}});
</script>
'''

def asset(stream,key,data):
    if '</script' in data.lower():
        raise ValueError(f'Unsafe offline data block: {key}')
    stream.write(f'<script type="application/octet-stream" id="asset-{key}">')
    stream.write(data)
    stream.write('</script>\n')

def offline_source(stream,js):
    code=(root/js).read_text()
    if js=='textures.js':
        code=re.sub(r"\bclouds:\s*'data:image/[^']+',?",'',code)
    if js=='arctic.js':
        if "base:'terrain/'" not in code or 'embedded:null' not in code:
            raise ValueError('Unknown standalone terrain configuration')
        return code.replace("base:'terrain/'",'base:null').replace('embedded:null','embedded:atlasTiles')
    if js in ('maps.js','forecast.js'):
        def table(match):
            def entry(item):
                key=match[1]+'-'+str(item.start())
                asset(stream,key,item[1])
                return f"'{key}'"
            content=re.sub(r'''['"]((?:data:image/[\w+.-]+;base64,)?[A-Za-z0-9+/=]+)['"]''',entry,match[2])
            return f'const {match[1]}=atlasEntries([{content}]);'
        code,count=re.subn(r'const (maps|thumbs|snapshot)\s*=\s*\[(.*?)\];',table,code,flags=re.S)
        if count!=(2 if js=='maps.js' else 1):
            raise ValueError(f'Unknown image table format: {js}')
        return code
    if js in ('textures.js','hive-data.js','relief.js','overview.js','materials-data.js','observed.js'):
        def image(match):
            key=js+'-'+str(match.start())
            asset(stream,key,match[2])
            read=f"atlasAsset('{key}')"
            if match[1]:
                return f'get {match[1]}(){{return {read}}}'
            return read
        return re.sub(r'''(?:(\w+):\s*)?['"](data:image/[\w+.-]+;base64,[A-Za-z0-9+/=]+)['"]''',image,code)
    return code

def early(key):
    # Height patches use the synchronous image API. Include them and the
    # coarse fallback tiles before starting the asynchronous texture decodes.
    return key.startswith('height/') or int(key.split('/')[-3])<=2

def write_tiles(stream,initial):
    for key in urls:
        if early(key)==initial:
            uri='data:image/webp;base64,'+base64.b64encode((blobs/(key+'.webp')).read_bytes()).decode()
            asset(stream,'tile-'+key,uri)

def write_city_tiles(stream):
    # Keep one inert block per tile, in the same format as the file:// sidecars.
    for level,suffix,count,magic in [('14','.pbf.gz',36,b'\x1f\x8b'),('12','.png',8,b'\x89PNG\r\n\x1a\n')]:
        files=sorted((blobs/'city'/level).glob('*/*'+suffix))
        if len(files)!=count:
            raise ValueError(f'Expected {count} city tiles at z{level}, found {len(files)}')
        for path in files:
            key=path.relative_to(blobs/'city').as_posix()[:-len(suffix)]
            data=path.read_bytes()
            if not re.fullmatch(r'\d+/\d+/\d+',key) or not data.startswith(magic):
                raise ValueError(f'Invalid city tile: {key}')
            asset(stream,'city-'+key,base64.b64encode(data).decode())

tmp=dst.with_suffix('.html.part')
with tmp.open('w') as stream:
    stream.write(re.sub(script_pattern,'',pref,flags=re.M))
    stream.write(reader)
    for name in ('ground','ground-shape'):
        data=(blobs/'base'/(name+'.webp')).read_bytes()
        if tile_size(data)!=(2048,2048):
            raise ValueError(f'Unexpected surface atlas size: {name}')
        uri='data:image/webp;base64,'+base64.b64encode(data).decode()
        (blobs/'base'/(name+'.js')).write_text("globalThis.groundAsset='"+uri+"';\n")
        asset(stream,name,uri)
    for js in scripts:
        if js=='app.js':
            asset(stream,'lines',base64.b64encode((blobs/'base'/'lines.bin').read_bytes()).decode('ascii'))
            write_tiles(stream,True)
            # Direct city links must see all seeds before startup.
            write_city_tiles(stream)
        code=offline_source(stream,js)
        stream.write('<script>\n')
        stream.write(code)
        stream.write('\n</script>\n')
    write_tiles(stream,False)
    stream.write('</body>\n')
    for f in ('../LICENSE','../README.md','fonts/OFL.txt'):
        stream.write('<!--\n'+(root/f).read_text().replace('--','—')+'\n-->\n')
    stream.write(post)
tmp.replace(dst)
print(dst.name, dst.stat().st_size)
