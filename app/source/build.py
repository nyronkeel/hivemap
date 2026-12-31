"""Bundle the completed offline atlas and validate the tile inventory."""
import argparse, base64, json, re, subprocess
from pathlib import Path
root = Path(__file__).resolve().parents[1]
dst = root.parent / 'HiveMap.html'
blobs = root / 'terrain'
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--refresh-textures',action='store_true',help='Resize the source ice, elevation and Moon images with Pillow')
args=parser.parse_args()
subprocess.run(['node',str(root/'source/pack-borders.cjs')],check=True,cwd=root)
outer=json.loads(subprocess.check_output(['node','-e',"""
    const layers=require('./arctic.js')(require('./projection.js').OUTER_RATIO,require('./hive.js').span);
    console.log(JSON.stringify(layers));
"""],cwd=root))

def inventory(prefix, levels, first=0, hole=0):
    """Match pyramid.js, including its integer test for the unpainted center."""
    if prefix=='height/':
        for x in range(36):
            for y in range(18):
                yield f'height/{x}/{y}'
        return
    for z in range(first,levels):
        n = 1 << z
        area = range(n) if z < 6 else range(7*n//16, 9*n//16)
        for x in area:
            for y in area:
                ax,ay=abs(2*x+1-n),abs(2*y+1-n)
                if hole and (ax+1)**2+(ay+1)**2 <= (hole*n)**2:
                    continue
                dx,dy=max(0,ax-1),max(0,ay-1)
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

# Use the web loader's exact files for local helpers and the portable build.
resources=(root/'resources.js').read_text()
files=json.loads(re.search(r'const surfaceFiles=Object.freeze[(]({.*?})[)];',resources,re.S)[1])
chart=json.loads(re.search(r'const chartLayers=Object.freeze[(](\[.*?\])[)];',resources,re.S)[1])
shared_tiles=set(json.loads(re.search(r'const sharedChartTiles=new Set[(](\[.*?\])[)];',resources,re.S)[1]))
if not shared_tiles.issubset(inventory('',8)):
    raise ValueError('Unknown shared terrain tile')
if args.refresh_textures:
    from PIL import Image
    for key,size in [('ice',(2048,1536)),('moon',(800,400)),('elevation',(2048,1024))]:
        target=root/files[key]
        tmp=target.with_suffix('.png.part')
        with Image.open(root/'source'/'inputs'/(key+'.jpg')) as raw:
            channel=raw if key=='moon' else raw.getchannel(0)
            channel.resize(size,Image.Resampling.LANCZOS).save(tmp,'PNG',compress_level=4)
        tmp.replace(target)
for key in ('realms','hive','basin','overview','woodland'):
    if tile_size((root/files[key]).read_bytes())!=(2048,2048):
        raise ValueError(f'Invalid texture dimensions for {key}')

urls = []
layers=[(layer['prefix'],layer['max']+1,layer['residentLevel']+1,layer['hole']) for layer in outer]
for prefix,levels,first,hole in [('',8,0,0),('generated/',8,0,0),*layers,('height/',1,0,0)]:
    start = len(urls)
    for key in inventory(prefix,levels,first,hole):
        p = blobs / (key + '.webp')
        if prefix=='generated/' and key[len(prefix):] in shared_tiles:
            if p.exists():
                raise ValueError(f'Unused duplicate of a shared tile: {key}')
            continue
        data = p.read_bytes()
        if tile_size(data) != ((600,600) if prefix=='height/' else (516,516)):
            raise ValueError(f'Invalid dimensions for WebP tile: {key}')
        urls.append(key)
        sidecar = p.with_suffix('.js')
        if not sidecar.exists() or sidecar.stat().st_mtime_ns < p.stat().st_mtime_ns:
            uri = 'data:image/webp;base64,' + base64.b64encode(data).decode()
            sidecar.write_text(f'window.terrainData("{key}","{uri}");\n')
    print(f'{len(urls)-start} tiles verified in {blobs/prefix}')
def image_uri(key,generated=False):
    path=root/files[key]
    if generated and key in chart:
        path=blobs/'generated'/path.relative_to(blobs)
    mime={'.png':'png','.jpg':'jpeg','.webp':'webp'}[path.suffix]
    return f'data:image/{mime};base64,'+base64.b64encode(path.read_bytes()).decode('ascii')

def image_table(keys,generated=False):
    return '{'+','.join(key+":'"+image_uri(key,generated)+"'" for key in keys)+'}'

def write_helpers():
    # Keep GL-only samplers and neighbouring cells out of the Canvas payload.
    shared=('moon','land','elevation','overview','pack')
    layers=[key for key in chart if key!='materials']
    (root/'textures.js').write_text(
        'const textures='+image_table(shared)+';\n'
        'const chartTextures=surfacePrefix?'+image_table(layers,True)+':'+image_table(layers)+';\n')
    (root/'hive-data.js').write_text('globalThis.hiveImages='+image_table(('hive','basin','ledge'))+';\n')
    (root/'relief.js').write_text(f"const reliefData='{image_uri('realms')}';\n")
    (root/'materials-data.js').write_text(
        f"const materialData=surfacePrefix?'{image_uri('materials', True)}':'{image_uri('materials')}';\n")

    data=(blobs/'base'/'weather.grib2').read_bytes()
    chunks=[]
    pos=0
    while pos<len(data):
        size=int.from_bytes(data[pos+8:pos+16],'big')
        if not 20<=size<=550000 or pos+size>len(data) or data[pos:pos+4]!=b'GRIB' or data[pos+size-4:pos+size]!=b'7777':
            raise ValueError('Invalid offline forecast record')
        chunks.append(base64.b64encode(data[pos:pos+size]).decode('ascii'))
        pos+=size
    if len(chunks)!=6:
        raise ValueError('Expected six offline forecast records')
    (root/'weather-data.js').write_text('globalThis.weatherSnapshot='+json.dumps(chunks)+';\n')
    return chunks

weather=write_helpers()
page=(root/'index.html').read_text()
base_scripts=('textures.js','weather-data.js','forecast.js','relief.js','materials-data.js')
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
# The web version defers this download. Embed it ahead of its decoder so
# the portable edition never has to request a script beside the HTML file.
for pack in ('city-data.js','city-aliases.js','city-locales.js','water-data.js'):
    if pack not in scripts:
        scripts.insert(scripts.index('city-catalog.js'),pack)
if 'orloj-model.js' not in scripts:
    scripts.insert(scripts.index('orloj-tower.js'),'orloj-model.js')
if not set(base_scripts)<=set(scripts) or scripts[-1]!='app.js':
    raise ValueError('Missing standalone assets or startup script')

# Keep image and forecast data in inert blocks outside the JavaScript source.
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
    if js=='arctic.js':
        if "base:'terrain/'" not in code or 'embedded:null' not in code:
            raise ValueError('Unknown standalone terrain configuration')
        return code.replace("base:'terrain/'",'base:null').replace('embedded:null','embedded:atlasTiles')
    if js=='weather-data.js':
        keys=[]
        for i,record in enumerate(weather):
            keys.append(f'snapshot-{i}')
            asset(stream,keys[-1],record)
        return f'globalThis.weatherSnapshot=atlasEntries({json.dumps(keys)});'
    if js in ('textures.js','hive-data.js','relief.js','materials-data.js'):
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
        if len(files)<count:
            raise ValueError(f'Expected at least {count} city tiles at z{level}, found {len(files)}')
        for path in files:
            key=path.relative_to(blobs/'city').as_posix()[:-len(suffix)]
            data=path.read_bytes()
            if not re.fullmatch(r'\d+/\d+/\d+',key) or not data.startswith(magic):
                raise ValueError(f'Invalid city tile: {key}')
            value=base64.b64encode(data).decode('ascii')
            helper=path.with_name(path.name[:-len(suffix)]+'.js')
            helper.write_text(f"globalThis.citySeeds??={{}};globalThis.citySeeds['{key}']='{value}';\n")
            asset(stream,'city-'+key,value)
            # The survey is optional and separate from the vector snapshot.
            trees=path.with_name(path.name[:-len(suffix)]+'.trees')
            if level=='14' and trees.exists():
                records=trees.read_bytes()
                if not 0<len(records)<=30000 or len(records)%5:
                    raise ValueError(f'Invalid tree survey: {key}')
                value=base64.b64encode(records).decode('ascii')
                trees.with_suffix('.trees.js').write_text(f"globalThis.citySeeds??={{}};globalThis.citySeeds['{key}.trees']='{value}';\n")
                asset(stream,'city-'+key+'.trees',value)

tmp=dst.with_suffix('.html.part')
with tmp.open('w') as stream:
    stream.write(re.sub(script_pattern,'',pref,flags=re.M))
    stream.write(reader)
    # The same tree cutouts are shared across both ground styles.
    woodland=image_uri('woodland')
    (root/files['woodland']).with_name('ground-woodland.js').write_text(
        "globalThis.woodlandAsset='"+woodland+"';\n")
    asset(stream,'woodland',woodland)
    for prefix in ('','generated/'):
        for name in ('ground','ground-shape'):
            path=blobs/prefix/'base'/(name+'.webp')
            data=path.read_bytes()
            if tile_size(data)!=(2048,2048):
                raise ValueError(f'Unexpected surface atlas size: {path}')
            uri='data:image/webp;base64,'+base64.b64encode(data).decode()
            path.with_suffix('.js').write_text("globalThis.groundAsset='"+uri+"';\n")
            asset(stream,prefix+name,uri)
    for js in scripts:
        if js=='forest.js':
            # Keep the original model license in portable copies too.
            stream.write('<script>\n'+(root/'terrain/base/tree-models.js').read_text()+'\n</script>\n')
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
