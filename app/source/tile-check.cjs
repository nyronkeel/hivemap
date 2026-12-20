'use strict';
// Offline tests for the flight queues. No real images, files or GPU required.
const assert=require('node:assert/strict'), fs=require('node:fs');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const Carto=require('../projection.js');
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
const elevation=Function('Image','layer','Carto','location','requestIdleCallback','cancelIdleCallback',
  'const RAD=Math.PI/180,clamp=(x,l,h)=>Math.max(l,Math.min(h,x)),ease01=x=>Math.max(0,Math.min(1,x));\n'+
  read('arctic')+'\n'+read('elevation')+'\nreturn elevationPatch')(
    FakeImage,()=>offscreen,Carto,{protocol:'http:'},idle,id=>jobs.delete(id));
let result;
const dem=elevation({setHeight(data){uploads++;result=data}},()=>{});
const target=(lat,lon)=>{
  const [tx,ty]=Carto.xy(lat,lon);
  return {adjusted:true,flight:{tx,ty,scale:18}};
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
assert(Math.abs(dem.sample(10,40,0)-2.5/255)<1e-10);
assert.equal(started.length,requests,'landing must reuse the pending DEM');
dem.prefetch(nepal);finish();dem.dispose();assert.equal(jobs.size,0);
// Reversing the read order must never overwrite the neighbouring channels.
const reversed=elevation({setHeight(data){result=data}},()=>{});
reversed.prefetch(italy);
for(const image of started.slice(-4).reverse()){
  image.naturalWidth=image.naturalHeight=600;
  image.onload();advance();reversed.update(italy);
}
assert.deepEqual(cell(599,599),[8,7,6,5]);
assert(Math.abs(reversed.sample(10,40,0)-6.5/255)<1e-10);
reversed.dispose();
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
