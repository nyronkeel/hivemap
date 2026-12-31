'use strict';
// Run with Node, optionally --all. Real-world checks use only the bundled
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
// Both tile schemas carry localized names. A tile may put derived names
// after explicit translations, or supply only a translation.
function named(layer,type,properties){
  const entries=Object.entries(properties);
  const geometry=type===1?[9,4,4]:type===2?line:geom([next]);
  return bytes(3,...string(1,layer),
    ...bytes(2,...bytes(2,...entries.flatMap((_,i)=>[i,i])),24,type,...bytes(4,...geometry)),
    ...entries.flatMap(([key])=>string(3,key)),...entries.flatMap(([,text])=>bytes(4,...string(1,text))),
    40,32,120,2);
}
const translations={en:'Market',uk:'Ринок',ru:'Рынок',de:'Markt',fr:'Marché',es:'Mercado',pl:'Rynek',pt:'Mercado'};
const fields=Object.fromEntries(Object.entries(translations).map(([code,text])=>['name:'+code,text]));
const localized=decode(Uint8Array.from([
  ...named('street_labels',2,{name:'Trh',...fields,name_en:'Trh',name_de:'Trh',kind:'residential'}),
  ...named('streets',2,{name_de:'Trh',name:'Trh',name_uk:'Ринок',kind:'residential'}),
  ...named('pois',1,{name:'Trh',...fields}),
  ...named('building',3,{name:'Trh',...fields}),
  ...named('addresses',1,{'addr:housenumber':'14a',...fields}),
  ...named('place',1,{name_pl:'Rynek'}),
  ...named('transportation_name',2,{name:'Клов','name:latin':'Klov',name_int:'Klov',name_ru:'Клов'}),
]),14,0,0);
assert.equal(localized.streets[1].uk,'Ринок');
assert.equal(localized.streets[2].latin,'Klov');
assert.equal(localized.streets[2].international,'Klov');
assert.equal(localized.labels.find(p=>p.layer==='place').name,'Rynek');
const house=localized.labels.find(p=>p.layer==='housenumber');
assert.equal(house.name,'14a');assert(!house.en);
const {names:exported,markStillWater,palette,waterRoute}=Function(fs.readFileSync(root+'city-worker.js','utf8')
  .replace('self.onmessage=','return {names,markStillWater,palette,waterRoute};self.onmessage=')+';return cityWorker()')();
// A public square beside a fountain is not evidence of paving stones.
// The same path can change finish without changing its routing class.
{
  const district=decode(Uint8Array.from([
    ...named('transportation',3,{class:'path',subclass:'pedestrian'}),
    ...named('water',3,{class:'lake'}),
    ...named('street_polygons',3,{kind:'pedestrian',surface:'paving_stones'}),
    ...named('streets',2,{kind:'footway',surface:'fine_gravel'}),
    ...named('transportation',2,{class:'path',surface:'asphalt'}),
    ...named('transportation',2,{class:'path',surface:'grass'}),
    ...named('transportation',2,{class:'track',surface:'sand'}),
    ...named('building',3,{'roof:shape':'flat','roof:material':'gravel'}),
    ...named('buildings',3,{roof_shape:'flat',roof_material:'zinc'}),
    ...named('building',3,{'roof:shape':' Gabled ','roof:material':'SLATE',roof_shape:'flat'}),
    ...named('buildings',3,{roof_shape:'hipped',roof_material:'roof_tiles'}),
    ...named('building',3,{'roof:shape':'mansard','roof:material':'copper',roof_material:'gravel'})
  ]),14,0,0);
  assert.deepEqual(district.areas.map(a=>[a.kind,a.finish]),[
    ['paved',undefined],['water',undefined],['paved','pavers']]);
  assert.deepEqual(district.roads.map(r=>[r.kind,r.finish]),[
    ['path','gravel'],['path','asphalt'],['path','turf'],['track','sandyPath']]);
  assert.notEqual(palette.turf,palette.grass);
  assert.notEqual(palette.sandyPath,palette.sand);
  assert.deepEqual(district.buildings.map(b=>[b.roofShape,b.roofMaterial,b.flatFinish]),[
    ['flat','gravel','gravel'],['flat','zinc','metal'],['gabled','slate',undefined],
    ['hipped','roof_tiles',undefined],['mansard','copper','metal']]);
  for(const [kind,tone] of Object.entries(palette)){
    if(!tone)continue;
    const [red,green]=Buffer.from(tone.slice(1),'hex');
    assert(kind==='pavers'?red-green>=28:red-green<=24,kind+' district-grid joint mask');
  }
}
localized.streets[1].x=.5;localized.streets[1].y=.5;
const prepared=exported(localized);
assert.equal(prepared.streets.length,2);
const street=prepared.streets.find(s=>s.name==='Trh');
assert(!street.path);assert.equal(street.x,.5);
for(const p of [street,...['poi','building'].map(layer=>prepared.labels.find(p=>p.layer===layer))]){
  for(const [code,text] of Object.entries(translations))assert.equal(p[code],text,code);
}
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
assert.deepEqual(wet.areas.slice(4).map(a=>a.waterKind),classes.slice(2).flatMap(c=>[c,c]));
markStillWater(wet.areas,1600);
assert.deepEqual(wet.areas.filter(a=>a.still).map(a=>a.waterKind),['pond','pond','swimming_pool','swimming_pool']);
const pools=decode(Uint8Array.from([
  ...named('water_polygons',3,{kind:'pool'}),
  ...named('water',3,{class:'water',subclass:'fountain'}),
  ...named('water',3,{class:'lake',water:'pond'}),
  ...named('waterway',2,{class:'river'})
]),14,0,0);
markStillWater(pools.areas,1600);
assert.deepEqual(pools.areas.map(a=>a.waterKind),['pool','fountain','pond']);
assert(pools.areas.every(a=>a.kind==='water'&&a.still));
assert.equal(pools.rivers[0].kind,'river');
// The same interior ring spans 75 or 150 metres. Never infer a small
// pond from the visible part of a clipped lake or an explicit river.
function still(span,ring,waterKind){
  const area={kind:'water',rings:[ring],waterKind};
  markStillWater([area],span);
  return !!area.still;
}
const square=[[.25,.25],[.375,.25],[.375,.375],[.25,.375]];
assert(still(600,square));
assert(!still(1200,square));
assert(still(600,square,'lake'));
assert(!still(1200,square,'lake'));
assert(!still(600,square,'river'));
assert(!still(600,square.map(([x,y])=>[x-.25,y])));
assert(!still(600,square.map(([x,y])=>[x,y+.64])));
assert.equal(palette.still,'#395279');
const route=color=>waterRoute(Buffer.alloc(32*32*4,Buffer.from(color.slice(1)+'80','hex')),400,32,[]);
assert(route(palette.water));
assert.equal(route(palette.still),undefined);
for(const malformed of [tile.slice(0,-1),Uint8Array.of(26,3,10,4,0),Uint8Array.of(128),Uint8Array.of(3)]){
  assert.throws(()=>decode(malformed,14,0,0),/Invalid vector tile/);
}
// Cross the Dnipro, including the turn between the islands and the
// second crossing to the east bank. Compare interpolated edge intercepts
// rather than clipped endpoints in the overlapping vector gutters.
function crossings(data,edge,axis){
  const lanes=[];
  for(const {bridge,path,kind} of data.roads)if(bridge){
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i];
      if((a[axis]<edge)===(b[axis]<edge))continue;
      const t=(edge-a[axis])/(b[axis]-a[axis]);
      const u=a[1-axis]+t*(b[1-axis]-a[1-axis]);
      if(u>=0&&u<1)lanes.push({kind,u});
    }
  }
  return lanes.sort((a,b)=>a.u-b.u);
}
const section=(x,y)=>decode(zlib.gunzipSync(fs.readFileSync(root+'terrain/city/14/'+x+'/'+y+'.pbf.gz')),14,x,y);
const west=section(9582,5525),bend=section(9583,5525),north=section(9583,5524);
const eastBank=section(9584,5524);
for(const [a,b] of [[crossings(west,1,0),crossings(bend,0,0)],[crossings(bend,0,1),crossings(north,1,1)],
  [crossings(north,1,0),crossings(eastBank,0,0)]]){
  for(const kind of ['primary','transit','path'])assert(a.some(r=>r.kind===kind));
  assert.deepEqual(a.map(r=>r.kind),b.map(r=>r.kind));
  for(let i=0;i<a.length;i++)assert(Math.abs(a[i].u-b[i].u)<1/4096,'disconnected bridge');
}
if(process.argv.includes('--all')){
  const index={};
  Function('globalThis',fs.readFileSync(root+'city-packs.js','utf8'))(index);
  let count=0,houses=0,roads=0;
  for(const xyz of index.CITY_PACKS){
    const [z,x,y]=xyz.split('/').map(Number);
    if(z!==14)continue;
    const data=section(x,y);
    for(const b of data.buildings){
      assert(Number.isFinite(b.height)&&b.height>b.minHeight&&b.minHeight>=0,xyz);
      assert(b.rings[0].length>=3,xyz);
    }
    for(const road of data.roads){
      assert(road.path.length>=2&&road.width>0,xyz);
      for(const [u,v] of road.path)assert(Number.isFinite(u)&&Number.isFinite(v),xyz);
    }
    count++;houses+=data.buildings.length;roads+=data.roads.length;
  }
  console.log('Checked',count,'vector tiles,',houses,'building records,',roads,'road records');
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
    const road=data.streets.find(s=>s.name==='вулиця Хрещатик');
    assert.equal(road.ru,'улица Крещатик');
    assert.equal(road.uk,road.name);
    assert.equal(road.en,'Khreshchatyk Street');
    const city=data.labels.find(p=>p.layer==='place'&&p.name==='Київ');
    for(const code of Object.keys(translations))assert(city[code],code);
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
