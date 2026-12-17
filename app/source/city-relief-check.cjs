'use strict';
// Exercise the real Terrarium upload and vertex-uniform path on a synthetic
// non-planar height field. No WebGL context, worker or network required.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../city-draw.js','utf8');
const THREE=Function(fs.readFileSync(__dirname+'/../vendor/three.js','utf8')+';return THREE')();
const triangle=new THREE.BufferGeometry(),materials=new Map(),draws=new Map();
let accept,discard;
let now=500,eye,upload,allocated=0,stale,patched,solar,drift,shade,casts=0,inset,weather,compiles=0,updates=0;
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const chunks=new Set(),neighbors=new Map(),diagonals=new Map();
let chunk;
function resource(){allocated++;return {}}
function remove(){allocated--}
const gl=new Proxy({
  createTexture:resource,createFramebuffer:resource,
  deleteTexture:remove,deleteFramebuffer:remove,
  isContextLost:()=>false,getUniformLocation:(_,key)=>key,
  uniform4f:(key,...v)=>{
    if(key==='chunk'){chunk=v[0]+'/'+v[1];chunks.add(chunk)}
    if(key==='neighbors')neighbors.set(chunk,v);
    if(key==='diagonals')diagonals.set(chunk,v);
    if(key==='eye')eye=v;
    if(key==='solar')solar=v;
    if(key==='drift'){drift=v;casts++}
    if(key==='shadowMap')shade=v;
    if(key==='inset')inset=v;
    if(key==='weather')weather=v;
  },
  texSubImage3D:(...args)=>{if(args[5]===193)upload=args.at(-1)}
},{get:(obj,key)=>obj[key]??(()=>{})});
const pixels=new Uint8Array(192*192*4);
const sample=(x,y)=>((clamp(x,0,191)**2+clamp(y,0,191)*11)%513)-120.25;
for(let y=0;y<192;y++)for(let x=0;x<192;x++){
  const h=32768+sample(x,y),i=4*(192*y+x);
  pixels[i]=h>>8;pixels[i+1]=h&255;pixels[i+2]=h%1*256;pixels[i+3]=255;
}
const vertex=(x,y)=>(sample(x,y)+sample(x-1,y)+sample(x,y-1)+sample(x-1,y-1))/4;
function reference(u,v){
  u=clamp(u*64,0,192);v=clamp(v*64,0,192);
  const x=Math.floor(u),y=Math.floor(v),dx=u-x,dy=v-y;
  const a=vertex(x,y),b=vertex(x+1,y),c=vertex(x,y+1),d=vertex(x+1,y+1);
  return dx>=dy?a+(b-a)*dx+(d-b)*dy:a+(c-a)*dy+(d-c)*dx;
}
const options={districts:true,terrain:100,brightness:100,cityOnline:true,buildings:true,shading:true,
  lights:100,waves:80,glint:100,foam:60,waveTime:15,clouds:45};
const pose={a:0,s:1,c:0,flight:{lat:0,lon:0,D:140/2e7,scale:1,alt:1.75/2e7,x0:400,y0:300,
  x:1.5,y:1.5,left:0,top:0,ox:1.5,oy:1.5,m:[1000,0,0,1000],span:1000}};
const seeds=new Set();
const creation=vm.runInNewContext(source+'\ncreateDistricts',{
  THREE,mapEngines:new Map([[gl,{triangle,materials}]]),
  releaseMapProgram(_,p){materials.get(p).dispose();materials.delete(p)},
  createShaderBatch(){
    compiles++;
    return {begin(name,options){
      materials.set(name,new THREE.RawShaderMaterial({name,depthTest:false,depthWrite:false,...options}));
      return {program:name,shader(){}};
    },ready:async()=>{}};
  },
  renderMapMesh(_,g,material){
    assert(g.isBufferGeometry);
    if(!draws.has(material.name))draws.set(material.name,new Set());
    draws.get(material.name).add(g);
  },
  ...Function(fs.readFileSync(__dirname+'/../waves.js','utf8')+';return {setWater,setWaterOrigin,waterGLSL}')(),
  navigator:{deviceMemory:4},performance:{now:()=>now},innerWidth:800,innerHeight:600,
  CityGeo:{frame:f=>f,seeds,geo:(u,v)=>[u,v]},time:0,meteo:{cloudAt:()=>({cloud:20})},
  dirty:false,requestAnimationFrame:()=>{},ease01:t=>clamp(t,0,1),RAD:Math.PI/180,clamp,
  cityStream:(_accept,_discard,heights,detail)=>({
    tiles:new Map(),reset(){this.tiles.forEach(_discard);this.tiles.clear();upload=null},demReady:()=>!!upload,demFailed:()=>false,issue:()=>'',
    update(){accept=_accept;discard=_discard;updates++;if(!upload)heights(pixels)},
    refine(x,y,width){
      stale=()=>detail({x,y,span:1000,width},pixels,null);
      return true;
    }
  })
})(gl,{});
const draw=(lon=0)=>creation.draw(pose,options,{sun:{lat:0,lon}},2600);
async function test(){
  const covers=()=>creation.covers(pose,options,2600);
  // Outside all offline windows, don't pay for an empty city.
  options.cityOnline=false;draw();
  assert.equal(creation.stats().issue,'offline');assert.equal(creation.stats().errors,9);
  assert.equal(allocated+updates+compiles,0);assert(!covers());
  creation.stop();assert.equal(creation.current(),null);
  // Only an approaching local destination may start the worker this early.
  seeds.add('14/1/1');pose.flight.D=180000/2e7;options.moving=true;
  options.approach={...pose.flight,D:1100/2e7};options.cityOnline=true;
  draw();assert.equal(allocated+updates+compiles,0);
  options.cityOnline=false;creation.draw(pose,options,{sun:{lat:0,lon:0}},.1);
  assert.equal(compiles,1);assert.equal(updates,1);assert(allocated>0);
  assert.equal(creation.current(),null,'a prefetched city is still invisible');
  delete options.approach;creation.stop();
  seeds.clear();pose.flight.D=140/2e7;options.moving=false;
  options.cityOnline=true;
  draw();await new Promise(resolve=>setImmediate(resolve));now+=120;draw();
  assert.equal(eye[3],0);stale();assert(creation.stats().street);
  now+=500;
  pose.flight.ox+=.05;draw();stale();draw();
  assert.equal(inset[3],1,'50 m recenter must retain street sharpness');
  pose.flight.ox+=.15;draw();stale();draw();
  assert.equal(inset[3],0,'a non-overlapping patch must fade in');
  const points=[-.01,0,.001,.6125,.999,1,1.001,1.5,1.67,2.1,2.999,3,3.015];
  for(const x of points)for(const y of points){
    Object.assign(pose.flight,{ox:x,oy:y});draw();
    assert.equal(eye[3],1);
    assert(Math.abs(eye[2]-reference(x,y)-1.75)<1e-6);
    assert(Math.abs(creation.rise(x,y)-reference(x,y))<1e-6);
  }
  const centre={slot:0,x:1,y:1,born:1,counts:{tallest:20,roads:1,buildings:1}};
  const mesh=new Float32Array(6*8);
  accept(centre,{pixels,mesh,trees:new Float32Array()});
  creation.tiles.set('centre',centre);
  const {pos,extra}=centre.blocks.attributes;
  assert.equal(pos.data.array,mesh);assert.equal(extra.data,pos.data);
  assert.deepEqual([pos.data.stride,pos.offset,extra.offset,centre.blocks.drawRange.count],[8,0,4,6]);
  draw(45);assert(solar[0]>0&&drift[0]<0&&shade[3]>0);assert.equal(casts,1);
  assert(draws.get('district-shadow').has(centre.blocks));
  pos.data.onUploadCallback();assert.equal(pos.data.array,null);assert.equal(extra.count,6);
  assert.equal(materials.get('district-shadow').blendEquation,THREE.MaxEquation);
  assert.equal(materials.get('districts').depthFunc,THREE.LessDepth);
  for(const name of ['district-sky','districts']){
    const m=materials.get(name);
    assert.equal(m.blending,THREE.CustomBlending);assert.equal(m.blendSrcAlpha,THREE.OneFactor);
    assert.equal(m.depthTest,name==='districts');assert.equal(m.depthWrite,name==='districts');
  }
  draw(45);assert.equal(casts,1); // unchanged sun reuses the mask
  draw(-45);assert(solar[0]<0&&drift[0]>0);assert.equal(casts,2);
  options.buildings=false;draw(-45);assert.equal(shade[3],0);
  options.buildings=true;draw(180);assert.equal(shade[3],0);assert.equal(solar[3],1);
  options.lights=0;draw(180);assert.equal(solar[3],0);
  options.brightness=150;options.lights=100;draw(0);assert.equal(solar[3],0);
  patched=stale;
  seeds.add('14/1/1');
  options.cityOnline=false;pose.flight.D=900/2e7;draw();
  patched();assert(!creation.stats().street);
  // Both positions have the same snapped shadow bounds. Only the tree
  // draw distance changes, so the cached caster mask must be invalidated.
  options.woods=true;
  const edge={slot:2,x:0,y:1,born:1,counts:{}};
  accept(edge,{pixels,mesh:new Float32Array(),trees:new Float32Array(8)});
  creation.tiles.set('edge',edge);
  assert(edge.trees.isInstancedBufferGeometry&&edge.trees.attributes.pos.isInstancedBufferAttribute);
  assert.equal(edge.trees.attributes.corner,edge.trees.attributes.extra);
  assert.deepEqual([...edge.trees.index.array],[0,1,2,2,1,3]);
  assert.equal(creation.stats().trees,2);
  Object.assign(pose.flight,{x:1.69,y:1.5,ox:1.69,oy:1.5,span:2000});
  draw();assert.equal(drift[3],1);
  assert(draws.get('district-shadow').has(edge.trees));
  assert(draws.get('districts').has(edge.trees));
  edge.trees.attributes.pos.onUploadCallback();assert.equal(edge.trees.attributes.pos.array,null);
  const withTrees=casts;
  draw();assert.equal(casts,withTrees);
  pose.flight.x=pose.flight.ox=1.71;
  draw();assert.equal(drift[3],0);assert.equal(casts,withTrees+1);
  pose.flight.x=pose.flight.ox=1.69;
  draw();assert.equal(drift[3],1);assert.equal(casts,withTrees+3);
  // The standalone sky must cover every pixel before the world is skipped.
  let released=0;
  for(const g of [centre.blocks,edge.trees])g.addEventListener('dispose',()=>released++);
  creation.tiles.forEach(discard);creation.tiles.clear();assert.equal(released,2);
  Object.assign(pose.flight,{D:25/2e7,street:{weight:1,tilt:.1,focal:600,height:1.75}});
  draw();assert(!covers());assert.equal(weather[3],0);
  for(let x=0;x<3;x++)for(let y=0;y<3;y++){
    const key='14/'+x+'/'+y;
    creation.tiles.set(key,{x,y,born:now,counts:{roads:1,buildings:1}});
  }
  now+=165;draw();assert(!covers());assert.equal(weather[3],.5);assert.equal(weather[0],.325);
  now+=165;draw();assert(covers());assert.equal(weather[3],1);assert.equal(weather[0],.2);
  assert(draws.get('district-sky').has(triangle));
  const grid=[...draws.get('districts')].find(g=>g.attributes.pos.itemSize===2);
  assert.equal(grid.index.count,64*64*6);
  grid.addEventListener('dispose',()=>released++);
  // A 125° lens 500 m above the city sees past the adjacent 800 m edges,
  // even though the orbit distance remains just 25 m.
  Object.assign(pose.flight,{x:1.5,y:1.5,ox:1.5,oy:1.5,span:1600,m:[1600,0,0,1600]});
  const rad=Math.PI/180;
  Object.assign(pose.flight.street,{height:500,tilt:75*rad,focal:400/Math.tan(62.5*rad)});
  chunks.clear();draw();assert(chunks.has('0/1')&&chunks.has('2/1'),'wide camera must draw both adjacent tiles');
  assert.deepEqual(neighbors.get('1/1'),[1,1,1,1]);
  creation.tiles.get('14/0/0').born=0;draw();
  assert.deepEqual(diagonals.get('1/1'),[0,1,1,1],'feather the missing northwest corner');
  assert.deepEqual(neighbors.get('1/1'),[1,1,1,1]);
  creation.tiles.get('14/0/0').born=1;
  // The nine ground-only tiles previously sent 40 grids for this turn.
  Object.assign(pose.flight.street,{height:150,tilt:75*rad,focal:900});
  let triangles=0;
  for(let i=0;i<8;i++){
    pose.a=i*45*rad;
    chunks.clear();draw();assert(chunks.has('1/1'));
    triangles+=chunks.size*grid.index.count/3;
  }
  assert(triangles<=24*grid.index.count/3,'skip tiles above and below the lens');
  pose.a=0;
  // The summit at (95,63) is visible above the horizon. Looking farther
  // up hides the entire northern tile unless a tower crosses the bottom.
  Object.assign(pose.flight.street,{height:75,tilt:-25*rad});
  chunks.clear();draw();assert(chunks.has('1/0'));
  pose.flight.street.tilt=-45*rad;
  chunks.clear();draw();assert(!chunks.has('1/0'));
  const north=creation.tiles.get('14/1/0');
  north.counts.tallest=900;
  chunks.clear();draw();assert(chunks.has('1/0'));
  delete north.counts.tallest;
  // Looking straight down, a tree rooted 8 m outside the centre can
  // overlap the image. Moving away still leaves an off-screen caster.
  options.terrain=0;
  Object.assign(pose.flight.street,{height:15,tilt:90*rad});
  pose.flight.ox=pose.flight.x=1.005;
  chunks.clear();draw();assert(!chunks.has('0/1'));
  const west=creation.tiles.get('14/0/1');
  west.slot=1;west.counts.tallest=50;
  accept(west,{pixels,mesh:new Float32Array(24),trees:new Float32Array([.9999,.5,23,.5])});
  draw();assert(draws.get('districts').has(west.trees));
  pose.flight.ox=pose.flight.x=1.1;
  draws.clear();chunks.clear();draw(45);
  assert(!chunks.has('0/1')&&draws.get('district-shadow').has(west.blocks));
  discard(west);delete west.blocks;delete west.trees;delete west.counts.tallest;
  options.terrain=100;pose.flight.ox=pose.flight.x=1.5;
  delete pose.flight.street;draw();assert(covers());assert.equal(weather[3],1);
  pose.flight.D=74/2e7;draw();assert(!covers());assert.equal(weather[3],.5);
  pose.flight.D=25/2e7;pose.flight.ox=1.94;
  creation.tiles.get('14/2/1').born=0;draw();
  assert.deepEqual(neighbors.get('1/1'),[1,1,0,1],'feather only the missing east neighbor');
  assert(!covers());assert.equal(weather[3],0,'do not skip world over missing streets');
  pose.flight.left++;assert(!covers(),'a previous window cannot cover the new position');
  creation.dispose();assert.equal(allocated,0);assert.equal(creation.rise(1,1),0);
  assert.equal(released,3);assert.equal(materials.size,0);
  console.log('OK —',points.length**2,'camera heights, shadows, lamps, street continuity, offline coverage, GL release');
}
test().catch(error=>{console.error(error);process.exitCode=1});
