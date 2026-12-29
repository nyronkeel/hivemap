'use strict';
// Offline tests for the flight queues. No real images, files or GPU required.
const assert=require('node:assert/strict'), fs=require('node:fs');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const Carto=require('../projection.js');
// Entering a drag can halve the backing size without changing the map.
// Exercise the real atlas gates and count uploads, including a late tile.
{
  const events=[];
  let arrived;
  const screen={canvas:{addEventListener(){}},setTransform(){},clearRect(){},drawImage(){}};
  const make=Function('Hive','OUTER_RATIO','navigator','innerWidth','innerHeight','layer','createPyramid',
    read('arctic')+';return createAtlas')(require('../hive.js'),Carto.OUTER_RATIO,{deviceMemory:8},
    1280,720,()=>screen,notify=>{
      arrived=notify;
      return {clear(){events.push('clear')},draw(){events.push('draw')}};
    });
  const atlas=make(()=>{}),renderer={setAtlas(c){events.push(c?'upload':'drop')}};
  const app=read('app');
  const draw=Function('atlas','renderer','wide','v','target','d','o','tiled',
    'const output=null,scene={hive:true},gpu=true,motionAtlas=()=>o.moving;\n'+
    app.slice(app.indexOf('  const resident='),app.indexOf('  // Promote useful predictions'))+
    '\nreturn mosaic');
  function frame(moving,d=1,{r=220,tx=0,expanded=true,enabled=true}={}){
    const flight={tx,ty:0,scale:r*Carto.OUTER_RATIO/720};
    return draw(atlas,renderer,{r,flight},{r:r*Carto.OUTER_RATIO,flight},
      {width:1280*d,height:720*d},d,{outer:true,moving,expanded,borders:false,lost:false},()=>enabled);
  }
  assert.equal(frame(true),null);
  assert.deepEqual(events,[],'no cold requests for a distant preview');
  const window=frame(false);
  assert(window);
  events.length=0;
  for(const d of [1,.75,.5,.32,1])assert.equal(frame(true,d),window);
  assert.equal(frame(false),window);
  assert.deepEqual(events,[],'drag and release should keep all three layers');
  arrived();
  assert.equal(frame(true),window);
  assert.deepEqual(events,[]);
  frame(false);
  assert.deepEqual(events,['draw','draw','draw','upload'],'pending tile should survive a gesture');
  for(const change of [{expanded:false},{enabled:false},{tx:5},{r:118},{r:80}]){
    frame(false);events.length=0;
    assert.equal(frame(true,1,change),null);
    assert.deepEqual(events,['clear','clear','clear','drop'],'retire a mismatched atlas');
  }
  frame(false,1,{r:16000});
  assert.equal(frame(true),null,'do not retain a street window on a return to the hive');
  const retina=frame(false,2,{r:90});
  assert(retina);
  events.length=0;
  assert.equal(frame(true,.65,{r:90}),retina);
  assert.deepEqual(events,[],'the gesture must retain the full-DPR chart');
}
// The same logical target must resolve to the right HTTP file or embedded
// key. Reuse identical central tiles and all neighbouring cell imagery.
for(const portable of [false,true]){
  const paths=[];
  class Picture{set src(url){paths.push(url)}removeAttribute(){}}
  const make=Function('window','location','Image','createImageBitmap','portable',
    [read('resources'),read('arctic'),read('pyramid')].join('\n')+
    '\nif(portable)ATLAS_TILES.embedded=new Proxy({},{get:(_,id)=>id});return createPyramid;')(
    {},{protocol:'https:',search:'?surface=generated'},Picture,null,portable);
  const context={canvas:{width:128,height:128},getTransform:()=>({a:1})};
  for(const [x,prefix,want] of [[3,'','4/3/4'],[4,'','generated/4/4/4'],[4,'ring/','ring/4/4/4']]){
    paths.length=0;
    const map=make(()=>{},{prefix,residentLevel:0});
    map.draw(context,{x:64+4096-(x+.5)*512,y:64+4096-4.5*512,r:4096,s:1,a:0});
    assert.deepEqual(paths,[portable?want:'terrain/'+want+'.webp']);
    map.clear();
  }
}
const started=[];
class FakeImage {
  set src(path){this.path=path;started.push(this)}
  removeAttribute(){this.discarded=true}
}
const createPyramid=Function('Image','location','navigator','createImageBitmap',
  read('arctic')+'\n'+read('pyramid')+'\nreturn createPyramid')(FakeImage,{protocol:'http:'},{deviceMemory:8},null);
const pyramid=createPyramid(()=>{});
const draws=[];
const ctx=new Proxy({canvas:{width:1792,height:1792}, getTransform:()=>({a:1}),
  drawImage(image){draws.push(image.path)}},{get:(obj,k)=>obj[k]??(()=>{})});
const view=x=>({x:896-x*8192,y:896,r:8192,s:1,a:0});
const here=view(.5);
pyramid.draw(ctx,here);
pyramid.prefetch(ctx,view(-.5));
for(let i=0;i<4;i++)started[i].onload();
const obsolete=started.filter(img=>img.fetchPriority==='low');
assert.equal(obsolete.length,1);
pyramid.prefetch(ctx,view(-.25));
assert(obsolete[0].discarded);
const next=started.length;
for(let i=4;i<started.length;i++){
  if(!started[i].discarded)started[i].onload();
}
const predicted=started.slice(next-1).map((img,i)=>img.fetchPriority==='low'?i:-1).filter(i=>i>=0);
assert.equal(predicted.length,4);
assert(predicted[3]<9,'destination requests should start before finishing the transient area');
pyramid.draw(ctx,here);
const status=pyramid.status();
assert.equal(status.loaded,status.total);
const full=draws.length;
draws.length=0;
pyramid.draw(ctx,here,{x:0,y:0,w:100,h:100});
assert.equal(draws.length,1);
assert.deepEqual(pyramid.status(),status);
pyramid.clear();
console.log('OK — queued destination, cancelled stale fetch, partial repaint',full,'→',draws.length);

let seq=0,reads=0,uploads=0;
const jobs=new Map(),idle=fn=>{jobs.set(++seq,fn);return seq};
const advance=()=>{const [id,fn]=jobs.entries().next().value;jobs.delete(id);fn()};
const offscreen={canvas:{width:1,height:1},drawImage(){},getImageData(){
  reads++;return {data:new Uint8Array(600*600*4).fill(reads)}
}};
let now=0;
const frames=new Map();
const elevation=Function('Image','layer','Carto','location','requestIdleCallback','cancelIdleCallback',
  'performance','requestAnimationFrame','cancelAnimationFrame',
  'const RAD=Math.PI/180,clamp=(x,l,h)=>Math.max(l,Math.min(h,x));\n'+read('flight')+'\n'+
  read('arctic')+'\n'+read('elevation')+'\nreturn elevationPatch')(
    FakeImage,()=>offscreen,Carto,{protocol:'http:'},idle,id=>jobs.delete(id),
    {now:()=>now},fn=>{frames.set(++seq,fn);return seq},id=>frames.delete(id));
let result,weight=0;
const renderer={setHeight(data){uploads++;result=data},setHeightBlend(w){weight=w}};
const dem=elevation(renderer,()=>{});
const target=(lat,lon,scale=18)=>{
  const [tx,ty]=Carto.xy(lat,lon);
  return {adjusted:true,flight:{tx,ty,scale}};
};
const nepal=target(28,84),italy=target(42,12);
function finish(){
  for(const image of started.slice(-4)){
    image.naturalWidth=image.naturalHeight=600;
    image.onload();
  }
}
dem.prefetch(nepal);finish();assert.equal(jobs.size,1);
dem.prefetch(italy);assert.equal(jobs.size,0);
finish();
const requests=started.length;
dem.prefetch(null,italy);
for(let n=1;n<=4;n++){
  assert.equal(jobs.size,1);
  advance();assert.equal(reads,n);dem.update(italy);
  assert.equal(uploads,Number(n===4));
}
const cell=(x,y)=>Array.from(result.subarray((1200*y+x)*4,(1200*y+x)*4+4));
assert(result instanceof Uint8Array);
assert.equal(result.length,1200*1200*4);
assert.deepEqual(cell(599,599),[1,2,3,4]);
assert.deepEqual(cell(598,599),[1,1,3,3]);
assert.deepEqual(cell(599,598),[1,2,1,2]);
assert.deepEqual(cell(1198,1198),[4,4,4,4]);
// A late tile must not move the camera by the full height difference
// in its first frame, even when the map clock is paused.
function settle(patch,view,lon,lat,raw){
  const coarse=.64;
  assert.equal(patch.sample(lon,lat,coarse),coarse);
  for(let i=0;i<12;i++){
    assert.equal(frames.size,1);
    const [id,fn]=frames.entries().next().value;
    frames.delete(id);now+=30;fn();
    const prev=weight;
    assert(patch.update(view),'camera must follow the GPU relief in the same frame');
    assert(weight>prev&&weight-prev<.13);
    assert(Math.abs(patch.sample(lon,lat,coarse)-(coarse+(raw/255-coarse)*weight))<1e-10);
    const source=patch.reliefSource();
    assert.equal(!!source,weight===1);
    assert(Math.abs(patch.sample(lon,lat,coarse,source)-(source?raw/255:coarse))<1e-10);
  }
  assert.equal(weight,1);
  assert.equal(frames.size,0);
}
settle(dem,italy,10,40,2.5);
assert.equal(started.length,requests,'landing must reuse the pending DEM');
for(const scale of [18,15,12.001,12,11.999,12.001,15,18]){
  dem.update(target(42,12,scale));
  assert(Math.abs(dem.sample(10,40,0)-weight*2.5/255)<1e-10);
  if(scale<=12.001)assert(weight<1e-6);
  if(scale===15)assert.equal(weight,.5);
  if(scale===18)assert.equal(weight,1);
}
assert.equal(uploads,1,'moving through the blend must not upload another DEM');
assert.equal(started.length,requests);
dem.prefetch(nepal);finish();dem.dispose();assert.equal(jobs.size,0);
// Reversing the read order must never overwrite the neighbouring channels.
const reversed=elevation(renderer,()=>{});
reversed.prefetch(italy);
for(const image of started.slice(-4).reverse()){
  image.naturalWidth=image.naturalHeight=600;
  image.onload();advance();reversed.update(italy);
}
assert.deepEqual(cell(599,599),[8,7,6,5]);
settle(reversed,italy,10,40,6.5);
reversed.dispose();
// Each 10° tile has a unique, repeatable height. Crossing into a new
// window keeps the old weight in shared cells, including the 35/0 wrap.
let value;
offscreen.drawImage=img=>{
  const [,x,y]=img.path.match(/height\/(\d+)\/(\d+)\.webp$/);
  value=Number(x)*5+Number(y);
};
offscreen.getImageData=()=>({data:new Uint8Array(600*600*4).fill(value)});
const pan=elevation(renderer,()=>{});
function load(view){
  pan.update(view);finish();
  for(let i=0;i<4;i++)advance();
  pan.update(view);
}
const east=target(42,179.9);
load(east);
settle(pan,east,179.9,42,179);
const beforeWrap=started.length;
pan.update(target(42,-179.9));
assert.equal(started.length,beforeWrap,'the same date line window must be reused');
const spot=()=>pan.sample(-175,42,.35);
const beforePan=spot();
// The whole visible strip must agree at the switch, including the two
// peripheries outside the overlap at an oblique camera angle.
const profile=()=>Array.from({length:121},(_,i)=>pan.sample((170+i*.25+180)%360-180,42,.35));
pan.update(target(42,-175.1));
const old=profile();
load(target(42,-174.9));
assert.equal(started.length,beforeWrap+4);
assert.equal(weight,1);
assert.equal(spot(),beforePan);
profile().forEach((h,i)=>assert(Math.abs(old[i]-h)<1e-10));
assert.equal(frames.size,0,'no second reveal over a resident ridge');
// Keep the incoming 35/0 window pending while the camera crosses the
// western edge of 0/1. Neither side of the resident strip may flip.
pan.update(target(42,-179.9));
const waiting=profile(),pending=started.length;
pan.update(target(42,179.9));
assert.equal(started.length,pending);
assert.deepEqual(profile(),waiting,'a delayed western window must retain the outgoing flank');
const edge=()=>pan.sample(-161.3,42,.35);
pan.update(target(42,-161.3));
const partial=edge();
load(target(42,-161.3));
assert(Math.abs(weight-.5)<1e-10);
assert(Math.abs(edge()-partial)<1e-10,'retain partial coverage after a fast pan');
load(nepal);
assert.equal(weight,0,'a distant jump starts from the coarse surface');
assert.equal(frames.size,1);
pan.dispose();assert.equal(frames.size,0);
// The GPU may filter one R32F channel or decode byte pairs. Check every
// longitude and latitude, including the first and last column of each row.
const bytes=Carto.textureFields().encoded,linear=Carto.textureFields(true).encoded;
assert.equal(linear.length,(Carto.W+1)*Carto.H);
for(let y=0;y<Carto.H;y++){
  for(let x=0;x<Carto.W;x++){
    const i=y*Carto.W+x;
    assert.equal(linear[i+y],bytes[4*i]*256+bytes[4*i+1]);
    assert.equal(linear[y*(Carto.W+1)+Carto.W],bytes[4*i+2]*256+bytes[4*i+3]);
  }
}
console.log('OK — deferred reads, cancellation and correct height assembly');
