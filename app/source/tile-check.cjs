'use strict';
// Offline tests for the flight queues. No real images, files or GPU required.
const assert=require('node:assert/strict'), fs=require('node:fs');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const Carto=require('../projection.js');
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
assert.deepEqual([result[0],result[600],result[720000],result[720600]],[1,2,3,4]);
assert.equal(started.length,requests,'landing must reuse the pending DEM');
dem.prefetch(nepal);finish();dem.dispose();assert.equal(jobs.size,0);
console.log('OK — deferred reads, cancellation and correct height assembly');
