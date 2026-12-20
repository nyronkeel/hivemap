'use strict';
// Run with Node. The two optional real-world checks use only the bundled
// OpenFreeMap tile snapshots, so an unavailable provider cannot break CI.
const assert=require('node:assert/strict'),fs=require('node:fs'),zlib=require('node:zlib');
const root=__dirname+'/../';
const decode=Function(fs.readFileSync(root+'city-decode.js','utf8')+';return decodeCity')();
const uint=n=>n<128?[n]:[128+n%128,...uint(Math.floor(n/128))];
const bytes=(field,...payload)=>[field*8+2,...uint(payload.length),...payload];
const string=(field,s)=>bytes(field,...Buffer.from(s)),zig=n=>n>=0?n*2:-n*2-1;
function geom(rings){
  let x=0,y=0;
  const data=[];
  for(const path of rings){
    path.forEach(([a,b],i)=>{
      if(i===0)data.push(9);
      if(i===1)data.push(...uint(8*(path.length-1)+2));
      data.push(...uint(zig(a-x)),...uint(zig(b-y)));x=a;y=b;
    });
    data.push(15);
  }
  return data;
}
// Non-default extent, negative buffered edge, 64-bit OSM id, courtyard,
// two outer rings and a duplicate 2D outline suppressed by hide_3d.
const outer=[[-1,0],[24,0],[24,24],[-1,24]];
const inner=[[6,6],[6,9],[9,9],[9,6]];
const next=[[25,25],[32,25],[32,32],[25,32]];
const id=2**38+1;
const feature=(...tags)=>bytes(2,8,...uint(id),...bytes(2,...tags),24,3,...bytes(4,...geom([outer,inner,next])));
const height=Buffer.alloc(4);height.writeFloatLE(17.25);
const building=bytes(3,...string(1,'building'),...feature(0,0,1,1,2,2),...feature(3,3),
  ...string(3,'render_height'),...string(3,'render_min_height'),...string(3,'colour'),...string(3,'hide_3d'),
  ...bytes(4,21,...height),...bytes(4,48,zig(4)),...bytes(4,...string(1,'#44aabb')),...bytes(4,56,1),
  40,32,120,2);
const line=[9,4,4,10,8,0];
const roads=bytes(3,...string(1,'transportation'),
  ...bytes(2,...bytes(2,0,0,1,1),24,2,...bytes(4,...line)),
  ...bytes(2,...bytes(2,0,0,1,2),24,2,...bytes(4,...line)),
  ...string(3,'class'),...string(3,'brunnel'),...bytes(4,...string(1,'minor')),
  ...bytes(4,...string(1,'bridge')),...bytes(4,...string(1,'tunnel')),40,32,120,2);
const tile=Uint8Array.from([...building,...roads]),sample=decode(tile,14,0,0);
assert.deepEqual(sample.buildings.map(b=>b.rings.length),[2,1]);
assert.deepEqual(sample.buildings[0],{id,height:17.25,minHeight:4,color:'#44aabb',
  rings:[outer,inner].map(ring=>ring.map(([a,b])=>[a/32,b/32]))});
assert.equal(sample.roads.length,1);assert.equal(sample.roads[0].bridge,true);
assert.equal(sample.roads[0].width,6);
assert.deepEqual(decode(tile.buffer,14,0,0),sample);
const shortbread=Uint8Array.from([
  ...bytes(3,...string(1,'buildings'),...feature(0,0,1,1),
    ...string(3,'height'),...string(3,'min_height'),
    ...bytes(4,21,...height),...bytes(4,48,zig(4)),40,32,120,2),
  ...bytes(3,...string(1,'streets'),
    ...bytes(2,...bytes(2,0,0,1,1),24,2,...bytes(4,...line)),
    ...bytes(2,...bytes(2,0,0,2,1),24,2,...bytes(4,...line)),
    ...string(3,'kind'),...string(3,'bridge'),...string(3,'tunnel'),
    ...bytes(4,...string(1,'residential')),...bytes(4,56,1),40,32,120,2),
  ...bytes(3,...string(1,'ocean'),...feature(),40,32,120,2)
]);
const alternate=decode(shortbread,14,0,0);
assert.deepEqual(alternate.buildings[0],{...sample.buildings[0],color:''});
assert.equal(alternate.roads.length,1);
assert.equal(alternate.roads[0].kind,'minor');
assert.equal(alternate.roads[0].bridge,true);
assert.equal(alternate.areas[0].kind,'ocean');
assert.deepEqual(decode(new Uint8Array(),14,0,0).buildings,[]);
// Only a neighbouring wing with a shared wall corroborates an omitted
// main building. A tower inside a courtyard must not fill that courtyard.
const wing=[[24,0],[32,0],[32,24],[24,24]];
const tower=[[6,6],[9,6],[9,9],[6,9]];
function hasMainBlock(neighbour,rings=[outer],existing=false){
  const part=(n,paths,...tags)=>bytes(2,8,n,...bytes(2,...tags),24,3,...bytes(4,...geom(paths)));
  const input=bytes(3,...string(1,'building'),...part(1,rings,0,0,2,3),
    ...part(2,[tower],0,1,1,2),...part(3,[neighbour],0,0),
    ...(existing?part(4,[tower],0,0):[]),
    ...string(3,'render_height'),...string(3,'render_min_height'),...string(3,'hide_3d'),
    ...[33,44,32].flatMap(h=>bytes(4,40,h)),...bytes(4,56,1),40,32,120,2);
  return decode(Uint8Array.from(input),14,0,0).buildings.some(b=>b.id===1);
}
assert(hasMainBlock(wing));
assert(!hasMainBlock(next));
assert(!hasMainBlock(wing,[outer,inner]));
assert(!hasMainBlock(wing,[outer],true));
// Only marine polygons are cutouts. A large lake can also span an
// entire tile, and a river or harbour may occupy the same coast tile.
const classes=['ocean','sea','lake','river','pond','reservoir','swimming_pool'];
const water=bytes(3,...string(1,'water'),...classes.flatMap((_,i)=>feature(0,i)),
  ...string(3,'class'),...classes.flatMap(c=>bytes(4,...string(1,c))),40,32,120,2);
const wet=decode(Uint8Array.from(water),14,0,0);
assert.deepEqual(wet.areas.map(a=>a.kind),classes.flatMap((_,i)=>Array(2).fill(i<2?'ocean':'water')));
assert.equal(wet.areas[0].rings.length,2);
for(const malformed of [tile.slice(0,-1),Uint8Array.of(26,3,10,4,0),Uint8Array.of(128),Uint8Array.of(3)]){
  assert.throws(()=>decode(malformed,14,0,0),/Invalid vector tile/);
}
let real=0;
for(const xyz of ['14/9581/5524','12/2074/1409']){
  const path=root+'terrain/city/'+xyz+'.pbf.gz';
  if(!fs.existsSync(path))continue;
  const data=decode(zlib.gunzipSync(fs.readFileSync(path)),...xyz.split('/').map(Number));
  assert(data.roads.length>200);assert(data.areas.some(a=>a.kind==='water'));
  if(xyz.startsWith('14')){
    assert(data.buildings.length>300);
    assert(data.buildings.some(b=>b.rings.length>1));
    assert(data.buildings.every(b=>b.height>b.minHeight&&b.minHeight>=0));
    assert(data.streets.some(s=>s.name.includes('Хрещатик')));
    assert(data.areas.some(a=>a.kind==='forest'));
  }
  real++;
}
const coast=root+'terrain/city/14/4823/6156.pbf.gz';
if(fs.existsSync(coast)){
  const data=decode(zlib.gunzipSync(fs.readFileSync(coast)),14,4823,6156);
  assert(data.areas.some(a=>a.kind==='ocean')&&data.areas.some(a=>a.kind==='water'));
  real++;
}
console.log('OK — MVT polygons, courtyards, height, road semantics, bounds, '+real+' local city samples');
