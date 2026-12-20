'use strict';
// Deterministic network rounds. One round releases all requests that were
// already in flight, then drains microtasks. No live endpoints or timers.
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../cities.js','utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const grid=(x,y)=>({left:x-1,top:y-1,x:x+.5,y:y+.5,size:512,span:1500});
const a=grid(5003,6003),b=grid(5004,6004),c=grid(9303,6603);
const active=new Set(),network=[],accepted=[],timers=new Set();
let peak=0,workers=0,workerPeak=0,aborted=0,stalls=false;
const fakeClock=(fn,delay)=>{const ticket={fn,delay};timers.add(ticket);return ticket};
function fetch(url,{signal,credentials,mode}){
  assert.equal(mode,'same-origin');
  assert.match(url,/^terrain\/city\/(?:12\/\d+\/\d+\.png|14\/\d+\/\d+\.pbf\.gz)$/);
  assert.equal(credentials,'omit');
  assert(!signal.aborted);
  const key=url.match(/(\d+\/\d+\/\d+)\./)?.[1]||'meta';
  network.push(key);
  return new Promise((resolve,reject)=>{
    const done=status=>{
      active.delete(done);
      signal.removeEventListener('abort',cancel);
      if(status<0)return reject(new TypeError('CORS or network'));
      resolve({ok:status===200,status,headers:{get:()=>null},arrayBuffer:async()=>new TextEncoder().encode(key).buffer});
    };
    done.key=key;
    const cancel=()=>{aborted++;active.delete(done);reject(signal.reason)};
    active.add(done);peak=Math.max(peak,active.size);
    signal.addEventListener('abort',cancel,{once:true});
  });
}
class Worker{
  constructor(){workerPeak=Math.max(workerPeak,++workers)}
  terminate(){workers--}
  postMessage({id,bytes},transfer){
    structuredClone(bytes,{transfer});
    if(!stalls)queueMicrotask(()=>this.onmessage({data:{id,pixels:new Uint8Array(4)}}));
  }
}
class OffscreenCanvas{
  getContext(){return this}
  drawImage(){}
  getImageData(){return {data:new Uint8Array(256*256*4)}}
}
let delayMs=0;
const ctx=vm.createContext({
  fetch,Worker,OffscreenCanvas,performance:{now:()=>performance.now()+delayMs},AbortController,AbortSignal,URL,Blob,atob,dirty:false,
  setTimeout:fakeClock,clearTimeout:t=>timers.delete(t),console,location:{protocol:'https:'},
  decodeCity(){},cityWorker(){},cityMesh(){},
  async createImageBitmap(){return {width:256,height:256,close(){}}}
});
const {cityStream,CityGeo}=vm.runInContext(source+'\n;({cityStream,CityGeo})',ctx);
for(const {left,top} of [a,b,c])for(let i=left;i<left+3;i++)for(let j=top;j<top+3;j++){
  CityGeo.seeds.add('14/'+i+'/'+j);CityGeo.seeds.add('12/'+(i>>2)+'/'+(j>>2));
}
const stream=cityStream(t=>accepted.push(t.key),()=>{},()=>{},()=>{});
async function round(status=()=>200){
  for(const done of [...active]){const n=status(done.key);if(n)done(n)}
  await settle();
}
async function load(view){
  stream.update(view);await settle();
  let elapsed=0;
  while(active.size&&elapsed<18){await round();elapsed++}
  return elapsed;
}
async function test(){
  const time=await load(a);
  const before=network.length;
  assert.equal(accepted.length,9);assert.equal(accepted[0],'14/5003/6003');
  assert.equal(before,13);
  await load(b);
  const second=network.length;
  await load(a);
  const replay=network.length-second;
  console.log('Cold request rounds:',time,'one diagonal pan:',second-before,'back:',replay,'peak requests:',peak);
  assert(time<=4);
  assert.equal(replay,0);
  assert(peak<=5);assert.equal(workerPeak,1);
  stream.reset();
  const idle=()=>{
    assert.equal(workers,0);assert.equal(active.size,0);assert.equal(timers.size,0);
  };
  idle();
  // A slow central request must not block other tiles. Moving away also
  // cancels the outstanding body and the stale worker, not just its upload.
  accepted.length=0;
  stream.update(a);await settle();
  await round(k=>k.startsWith('12/')?200:0);
  await round(k=>k==='14/5003/6003'?0:200);
  assert.equal(accepted.length,2);
  const canceled=aborted;
  stalls=true;stream.update(c);await settle();await round();
  assert(aborted>canceled);assert.equal(workers,1);
  stalls=false;await load(b);
  assert.equal(accepted.length,11);assert.equal(workerPeak,1);
  assert(!accepted.some(key=>key==='14/9303/6603'));
  stream.reset();idle();
  // A corrupt measured DEM may not block the rest of the window.
  const first=network.length;
  stream.update(c);await settle();
  await round(k=>k.startsWith('12/')?404:200);
  await load(c);
  assert.equal(network.length-first,13);assert.equal(stream.issue(),'missing');
  assert([...stream.tiles.values()].every(t=>t.born));assert(stream.demReady());assert(stream.demFailed());
  stream.reset();idle();
  // Emulate a blocking driver with elevation responses already queued.
  stream.update(c);await settle();
  const late=[...timers].find(t=>t.delay===9500);assert(late);
  delayMs+=12000;
  timers.delete(late);late.fn();
  assert([...timers].some(t=>t.delay===500));
  await round();await load(c);
  assert(!stream.issue()&&!stream.demFailed());
  stream.reset();idle();
  // Timeouts must not block the rest of the queue.
  stream.update(c);await settle();
  const timeout=[...timers].find(t=>t.delay===10500);assert(timeout);
  timers.delete(timeout);timeout.fn();await settle();await round();
  assert.equal(stream.issue(),'timeout');assert(stream.demReady());
  stream.reset();await settle();idle();
  // Unregistered cities must not access any files or external services.
  const count=network.length;
  await load(grid(7777,6666));
  assert.equal(network.length,count);assert(stream.demReady());assert(!stream.issue());
  stream.reset();idle();
  console.log('OK — local overlap, cache, cancellation, failure, timeout, cleanup');
  await providers();
}
async function providers(){
  const source=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
  const compose=Function('decodeCity',source.replace('self.onmessage=','return compose;self.onmessage=')+
    ';return cityWorker()')(bytes=>{
      const code=new TextDecoder().decode(bytes);
      if(code==='bad')throw Error('corrupt tile');
      return {buildings:code==='empty'?[]:[{id:code}],roads:code==='full'?[{kind:'minor'}]:[],
        labels:[],streets:[],areas:[],rivers:[]};
    });
  let now=0,mode='partial',active=0,peak=0,frozen=0,aborts=0;
  const calls=[],failures=[],jobs=[],ofm='https://tiles.openfreemap.org/planet';
  const vs='https://tiles.versatiles.org/tiles/',meta={tiles:[ofm+'/version/{z}/{x}/{y}.pbf']};
  ctx.performance={now:()=>now};
  ctx.TextDecoder=TextDecoder;
  ctx.fetch=async(url,options)=>{
    try{
      assert.equal(options.credentials,'omit');
      assert.equal(options.referrerPolicy,'strict-origin');
      assert.equal(options.redirect,'error');
      assert.match(url,/^https:\/\/(tiles\.(openfreemap|versatiles)\.org|s3\.amazonaws\.com)\/[a-zA-Z0-9._/-]+$/);
    }catch(error){failures.push(error)}
    calls.push(url);peak=Math.max(peak,++active);
    try{
      await settle();
      options.signal.throwIfAborted();
      if(url===ofm)return Response.json(meta);
      if(mode==='freeze'){
        frozen++;
        return await new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{
          aborts++;reject(Error('aborted'));
        },{once:true}));
      }
      if(url.includes('amazonaws'))return new Response(null,{status:404});
      if(url.startsWith(vs+'elevation-raster'))return new Response('elevation');
      if(url.startsWith(vs)){
        if(mode==='limit')return new Response(null,{status:429,headers:{'Retry-After':'120'}});
        return new Response('full');
      }
      if(mode==='partial'&&url.includes('/7777/6666'))return new Response('partial');
      if(mode==='partial'&&url.includes('/7776/6666'))return new Response('bad');
      if(mode==='partial'&&url.includes('/7778/6666'))return new Response('empty');
      return mode==='partial'?new Response('full'):new Response(null,{status:404});
    }finally{active--}
  };
  ctx.Worker=class{
    terminate(){}
    postMessage(data){
      compose(data).then(tile=>{
        if(tile)jobs.push(tile);
        this.onmessage({data:{id:data.id,more:!tile}});
      }).catch(e=>failures.push(e));
    }
  };
  ctx.createImageBitmap=async blob=>({width:blob.type==='image/webp'?512:256,height:512,close(){}});
  ctx.OffscreenCanvas=class extends OffscreenCanvas{
    getImageData(){
      const data=new Uint8ClampedArray(512*512*4);
      for(let i=0;i<data.length;i+=8)data.set([127,255,255,255,128,0,1,255],i);
      return {data};
    }
  };
  const maps=[],online=cityStream(()=>{},()=>{},p=>maps.push(p),()=>{});
  const count=prefix=>calls.filter(url=>url.startsWith(prefix)).length;
  async function visit(x){
    jobs.length=0;calls.length=0;
    online.update({...grid(x,6666),online:true});
    for(let i=0;i<60&&(!online.demReady()||jobs.length<9||active);i++)await settle();
    assert.deepEqual(failures,[]);
    assert.equal(jobs.length,9);assert(online.demReady());
    assert.equal(active,0);assert(peak<=5);
  }
  await visit(7777);
  assert(!online.demFailed());
  assert.equal(count(ofm),10);assert.equal(count(vs+'osm-vector'),3);
  assert(jobs.every(t=>t.roads.length===1&&t.buildings.length===1));
  assert.equal(jobs.filter(t=>t.buildings[0].id==='partial').length,1);
  assert.deepEqual(Array.from(maps.at(-1).slice(0,4)),[128,0,0,255]);
  mode='limit';await visit(7800);
  assert(count(vs+'osm-vector')>0&&count(vs+'osm-vector')<=3);
  now=90000;await visit(7900);
  assert(online.demFailed());
  assert.equal(count(vs),0,'honour Retry-After across layers'); // local heights remain available
  now=125000;mode='freeze';
  online.update({...grid(8000,6666),online:true});
  await settle();
  assert(frozen>0);
  online.update(grid(8000,6666));await settle();
  assert.equal(frozen,aborts);
  online.reset();assert.equal(timers.size,0);
  console.log('OK — layered fallback, corrupt vectors, DEM carry, throttling, cancellation');
}
test().catch(error=>{console.error(error);process.exitCode=1});
