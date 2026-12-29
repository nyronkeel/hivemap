'use strict';
// Exercise the local CLI, the actual installed data, and the worker path.
// Only the raster API is stubbed. Geometry and navigation use production code.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process'),{gunzipSync}=require('node:zlib');
const source=name=>fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8');
const read=(dir,x,y)=>fs.readFileSync(path.join(dir,'14',String(x),y+'.pbf.gz'));
const {decodeCity,cityMesh}=Function(source('city-decode')+'\n'+source('city-mesh')+
  ';return {decodeCity,cityMesh}')();
const area=ring=>ring.reduce((a,[x,y],i)=>{
  const [u,v]=ring[(i+1)%ring.length];return a+x*v-y*u;
},0);
const decode=(bytes,x,y)=>decodeCity(gunzipSync(bytes),14,x,y);
const {mergeSurvey,cityPlan,surveyCoast}=Function(source('city-worker').replace('self.onmessage=',
  'return {mergeSurvey,cityPlan,surveyCoast};self.onmessage=')+';return cityWorker()')();

// A courtyard and its perimeter cross four tiles at lon=lat=0.
// Import from a stream. Intentionally wind the hole like the outer ring.
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'city-import-'));
try{
  const file=path.join(tmp,'footprints.geojsonl');
  const box=d=>[[-d,-d],[-d,d],[d,d],[d,-d],[-d,-d]];
  fs.writeFileSync(file,JSON.stringify({type:'Feature',id:9000000001,
    properties:{height:17.3,min_height:3.1,'roof:shape':'flat','roof:material':' ',roof_material:'bitumen'},
    geometry:{type:'Polygon',coordinates:[box(.0002),box(.0001)]}})+'\n');
  const pack=(...extra)=>spawnSync('python3',['-B',path.join(__dirname,'city-import.py'),file,
    '--source','Fixture','--version','1','--license','CC0-1.0','--output',tmp,...extra],{encoding:'utf8',timeout:5000});
  const result=pack();assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim().split('\n').length,4);
  let expected;
  for(const x of [8191,8192])for(const y of [8191,8192]){
    const data=decode(read(tmp,x,y),x,y);
    assert.deepEqual(data.survey,{source:'Fixture',version:'1',license:'CC0-1.0'});
    assert.equal(data.buildings.length,1);
    const [b]=data.buildings;
    assert.equal(b.id,9000000001);assert.equal(b.height,17.3);assert.equal(b.minHeight,3.1);
    assert.equal(b.roofShape,'flat');assert.equal(b.roofMaterial,'bitumen');
    assert.equal(b.flatFinish,'membrane');
    assert.equal(b.rings.length,2);assert(area(b.rings[0])>0&&area(b.rings[1])<0);
    const rings=b.rings.map(r=>r.map(([u,v])=>[x+u,y+v]));
    expected??=rings;assert.deepEqual(rings,expected);
    const vertices=cityMesh([b],2446);
    assert(vertices.length>0&&vertices.every(Number.isFinite));
  }
  const bytes=read(tmp,8192,8192);
  assert.match(pack().stderr,/Refusing to overwrite/);
  assert.equal(pack('--skip-existing').stdout.match(/skipped/g)?.length,4);
  assert(bytes.equals(read(tmp,8192,8192)));
  const zip=path.join(tmp,'region.csv.gz');
  const feature=(d,properties)=>JSON.stringify({type:'Feature',properties,
    geometry:{type:'Polygon',coordinates:[box(d)]}});
  const ms=feature(.0003,{height:-1});
  const overture='\x1e'+feature(.0004,{id:'abc-123',num_floors:4});
  const imported=[];
  for(const rows of [[ms,overture],[overture,ms]]){
    const dir=path.join(tmp,'stream-'+imported.length);
    fs.writeFileSync(zip,require('node:zlib').gzipSync(rows.join('\n')+'\n'));
    const job=spawnSync('python3',['-B',path.join(__dirname,'city-import.py'),zip,
      '--source','Fixture','--version','1','--license','CC0-1.0','--output',dir],{encoding:'utf8',timeout:5000});
    assert.equal(job.status,0,job.stderr);
    const encoded=read(dir,8192,8192);
    const houses=decode(encoded,8192,8192).buildings;
    assert.deepEqual(houses.map(b=>b.height).sort((a,b)=>a-b),[7,12.8]);
    assert.equal(houses.filter(b=>b.estimated).length,1);
    const adjacent=decode(read(dir,8191,8191),8191,8191).buildings;
    assert.deepEqual(houses.map(b=>b.height),adjacent.map(b=>b.height));
    assert(houses.every(b=>Number.isSafeInteger(b.id)));
    imported.push(encoded);
  }
  assert(imported[0].equals(imported[1]),'survey IDs must survive reordering');
  // Combining adjacent survey files and selecting a tile must produce
  // the exact same buffered geometry as a full import.
  fs.writeFileSync(file,ms+'\n');
  fs.writeFileSync(zip,require('node:zlib').gzipSync(overture+'\n'));
  const subset=path.join(tmp,'subset');
  const limited=spawnSync('python3',['-B',path.join(__dirname,'city-import.py'),file,zip,
    '--source','Fixture','--version','1','--license','CC0-1.0','--output',subset,
    '--tile-range','8192','8192','8192','8192'],{encoding:'utf8',timeout:5000});
  assert.equal(limited.status,0,limited.stderr);
  assert.equal(limited.stdout.trim().split('\n').length,1);
  assert(imported[0].equals(read(subset,8192,8192)));
  assert.match(pack('--tile-range','1','2','0','0').stderr,/Invalid z14/);
  // A 2 m channel crosses the seam between two tiles. Its banks both
  // fall between adjacent probes, even at the occupancy grid resolution.
  const marine=path.join(tmp,'marine'),sea=path.join(tmp,'ocean.geojsonl');
  const deg=360/16384;
  const ring=points=>points.map(([x,y])=>[x*deg,-y*deg]);
  const inlet=ring([[-.1,.4],[.1,.4],[.1,.7],[-.1,.7],[-.1,.6992],[.08,.6992],
    [.08,.64],[-.1,.64],[-.1,.4]]);
  const island=ring([[-.05,.47],[.05,.47],[.05,.57],[-.05,.57],[-.05,.47]]);
  fs.writeFileSync(sea,JSON.stringify({type:'Feature',id:55,properties:{},
    geometry:{type:'Polygon',coordinates:[inlet,island]}})+'\n');
  const shores=pack('--output',marine,'--ocean',sea);
  assert.equal(shores.status,0,shores.stderr);
  for(const x of [8191,8192]){
    const tile=decode(read(marine,x,8192),x,8192);
    const u=8192-x;
    const lot=(id,v)=>({id,rings:[[[u-.006,v],[u+.006,v],[u+.006,v+.009],[u-.006,v+.009]]]});
    const crossing={path:[[u,.678],[u,.708]],width:5};
    const mixed=mergeSurvey(tile,{buildings:[lot(12,.51),lot(13,.438)],roads:[crossing],areas:[]},2446);
    assert(!mixed.roads.includes(crossing),'no infill across narrow channels');
    assert(mixed.buildings.some(b=>b.id===12),'island stays dry');
    assert(!mixed.buildings.some(b=>b.id===13),'no plots over water on either side of the seam');
  }
}finally{fs.rmSync(tmp,{recursive:true,force:true})}

const x=4824,y=6159,key='14/'+x+'/'+y;
const index=fs.openSync(path.join(__dirname,'../city-packs.js'),'r');
const head=Buffer.alloc(16384);fs.readSync(index,head);fs.closeSync(index);
const registry={};
Function('globalThis',head.toString().split('\n')[1])(registry);
const geo=Function('globalThis','CityCatalog',source('cities')+';return CityGeo')(registry,{
  near:()=>[{lat:40.722,lon:-73.9955,population:8000000}]
});
assert(geo.seeds.has(key)&&geo.extensions.has(key));
assert(!geo.extensions.has('14/4824/6158'));
const folder=path.join(__dirname,'../terrain/city'),bytes=read(folder,x,y);
// Count IDs once, even when a footprint is inside several tile gutters.
for(const [region,x0,x1,total,estimated] of [['Odesa',9589,9591,10693,10693],['Monaco',8529,8530,901,4]]){
  const heights=new Map();
  const visible=new Map();
  for(const key of geo.extensions){
    const [,i,j]=key.split('/').map(Number);
    if(i<x0||i>x1)continue;
    const tile=decode(read(folder,i,j),i,j);
    if(!tile.survey?.source.includes(region))continue;
    assert.equal(tile.survey.license,region==='Monaco'?'CDLA-Permissive-2.0 + Etalab-2.0':'CDLA-Permissive-2.0');
    if(region==='Monaco'){
      assert(tile.roads.length>0&&tile.areas.some(a=>a.kind==='ocean'));
    }
    for(const b of tile.buildings){
      const prev=heights.get(b.id);
      if(prev)assert.equal(prev.height,b.height,'unstable cross-tile roof');
      heights.set(b.id,b);
    }
    if(region==='Monaco'){
      const merged=mergeSurvey(tile,{buildings:[],areas:[],roads:[]},1768);
      for(const b of merged.buildings)visible.set(b.id,b);
      assert(!merged.buildings.some(b=>b.id===6607585267477479),'isolated marine detection, including the tile gutter');
    }
  }
  assert.equal(heights.size,total);
  assert.equal([...heights.values()].filter(b=>b.estimated).length,estimated);
  if(region==='Monaco'){
    assert.equal(visible.size,total-1);
    assert(visible.has(1846193093073157),'contact within the shore tolerance is ambiguous');
  }
}
const data=decode(bytes,x,y);
assert.match(data.survey.source,/5zhs-2jue.*inkn-q76z/);
assert.match(data.survey.license,/NYC Open Data/);
assert.equal(data.survey.version,'2026-12-20');
assert.equal(data.buildings.length,677);assert.equal(data.roads.length,138);
assert.equal(data.buildings.filter(b=>b.rings.length>1).length,6);
assert(data.buildings.every(b=>b.rings.every((r,i)=>i?area(r)<0:area(r)>0)));
const house=data.buildings.find(b=>b.id===597740);
assert.equal(house.height,40.89*.3048);
assert.deepEqual(data.buildings.filter(b=>b.estimated).map(b=>b.id),[1284008]);
const [u,v]=geo.tile(40.720709495103,-73.996294026647);
assert(house.rings[0].some(([s,t])=>Math.max(Math.abs(x+s-u),Math.abs(y+t-v))<=.5/65536));
assert(data.roads.some(r=>r.name==='PRINCE ST'&&r.width===26*.3048));
const span=1853,infill=geo.regions(x,y),focus={x:u-x,y:v-y};
const dry=new Uint8Array(169).fill(1);
const harbour=decode(read(folder,8529,5974),8529,5974);
const coast=surveyCoast(harbour.areas);
assert(coast.includes(1)&&coast.includes(0));
for(const [lat,lon,land] of [[43.7316,7.4204,1],[43.7348,7.4255,0],[43.733,7.441,0]]){
  const [u,v]=geo.tile(lat,lon);
  const i=Math.floor(u),j=Math.floor(v);
  const mask=surveyCoast(decode(read(folder,i,j),i,j).areas);
  assert.equal(mask[Math.round((u-i)*8)+2+(Math.round((v-j)*8)+2)*13],land);
}
const plan=cityPlan(x,y,infill,dry);
const duplicate={...house,id:42,parcel:true};
plan.buildings.push(duplicate,{...duplicate,id:43,minHeight:5});
plan.roads.push({path:house.rings[0].slice(0,2),width:5});
const merged=mergeSurvey(data,plan,span);
assert(!merged.buildings.some(b=>b.id===42||b.id===43)&&!merged.roads.includes(plan.roads.at(-1)));
const ground=[];
cityMesh(merged.buildings,span,focus,span,ground);
assert.equal(ground.filter(b=>!b.parcel).length,677,'every measured footprint survives the mixed mesh budget');
assert(ground.some(b=>b.parcel));

let crossings=[];
class Path{
  points=[];
  moveTo(x,y){this.points.push([x,y])}
  lineTo(){}closePath(){}
}
class Canvas{
  constructor(width){this.canvas={width}}
  getContext(){return this}
  resetTransform(){} clearRect(){} fillRect(){} fill(){} setLineDash(){}
  stroke(path){if(this.strokeStyle==='#eee9d9cf')crossings.push(...path.points)}
  save(){} restore(){} translate(){} scale(){}
  getImageData(x,y,w,h){return {data:new Uint8ClampedArray(w*h*4)}}
}
let message,decodes=0;
function countDecode(...args){decodes++;return decodeCity(...args)}
const self={postMessage:m=>message=m};
Function('self','Path2D','OffscreenCanvas','decodeCity','cityMesh',source('city-worker')+
  ';cityWorker()')(self,Path,Canvas,countDecode,cityMesh);
(async()=>{
  await self.onmessage({data:{z:14,x,y,span,southSpan:span,size:512,bytes,focus,infill,dry}});
  assert(!message.error,message.error);
  const {counts,streets,mesh,paths}=message;
  assert.equal(counts.survey.buildings,677);assert.equal(counts.survey.roads,138);
  assert.equal(counts.buildings,merged.buildings.length);
  assert.equal(counts.roads,merged.roads.length);
  assert(streets.some(s=>s.name==='PRINCE ST'));
  assert(paths.length>4*138&&mesh.length>0&&mesh.length<=65536*24&&mesh.every(Number.isFinite));
  // Compare only the shared central junction in metres. The larger
  // street inset may contain additional intersections at its edges.
  const [ax,ay]=geo.tile(40.7242430,-73.9977865);
  async function corner(width,source='original'){
    crossings=[];
    await self.onmessage({data:{z:14,x,y,span,southSpan:span,size:512,bytes,infill,dry,
      focus:{x:ax-x,y:ay-y},patch:true,width,source}});
    assert(!message.error,message.error);
    return crossings.map(p=>p.map(c=>Math.round((c/1024-.5)*width*100)))
      .filter(([x,y])=>Math.hypot(x,y)<1700).sort();
  }
  const before=decodes;
  const prince=await corner(88);
  assert(prince.length>=8,'missing Broadway crossing');
  assert.deepEqual(await corner(194),prince,'crossings moved when the street inset changed');
  assert.equal(decodes,before+1,'repeated patches only decode once');
  assert.deepEqual(await corner(88,'updated'),prince);
  assert.equal(decodes,before+2,'new source at same tile must decode again');
  assert.deepEqual(await corner(88),prince);
  assert.equal(decodes,before+3,'retain at most one prepared street source');
  console.log('OK — NYC survey, mixed worker, courtyard, four seams, protected originals,',counts.buildings,'buildings');
})().catch(err=>{console.error(err);process.exitCode=1});
