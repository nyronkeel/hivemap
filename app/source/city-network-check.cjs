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
function fetch(url,{signal,credentials}){
  assert.equal(credentials,'omit');
  assert(!signal.aborted);
  const key=url.match(/(\d+\/\d+\/\d+)\./)?.[1]||'meta';
  network.push(key);
  return new Promise((resolve,reject)=>{
    const done=status=>{
      active.delete(done);
      signal.removeEventListener('abort',cancel);
      if(status<0)return reject(new TypeError('CORS or network'));
      resolve({ok:status===200,status,headers:{get:()=>null},json:async()=>({
        tiles:['https://tiles.openfreemap.org/planet/example/{z}/{x}/{y}.pbf']
      }),arrayBuffer:async()=>new TextEncoder().encode(key).buffer});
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
const ctx=vm.createContext({
  fetch,Worker,OffscreenCanvas,performance,AbortController,AbortSignal,URL,Blob,atob,dirty:false,
  setTimeout:fakeClock,clearTimeout:t=>timers.delete(t),console,location:{protocol:'https:'},
  decodeCity(){},cityWorker(){},cityMesh(){},
  async createImageBitmap(){return {width:256,height:256,close(){}}}
});
const cityStream=vm.runInContext(source+'\n;cityStream',ctx);
const stream=cityStream(t=>accepted.push(t.key),()=>{},()=>{},()=>{});
async function round(status=()=>200){
  for(const done of [...active]){const n=status(done.key);if(n)done(n)}
  await settle();
}
async function load(view){
  stream.update(view,true);await settle();
  let elapsed=0;
  while(active.size&&elapsed<18){await round();elapsed++}
  return elapsed;
}
async function test(){
  const time=await load(a);
  const before=network.length;
  assert.equal(accepted.length,9);assert.equal(accepted[0],'14/5003/6003');
  assert.equal(before,14);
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
  stream.update(a,true);await settle();await round();
  await round(k=>k==='14/5003/6003'?0:200);
  assert.equal(accepted.length,2);
  const canceled=aborted;
  stalls=true;stream.update(c,true);await settle();await round();
  assert(aborted>canceled);assert.equal(workers,1);
  stalls=false;await load(b);
  assert.equal(accepted.length,11);assert.equal(workerPeak,1);
  assert(!accepted.some(key=>key==='14/9303/6603'));
  stream.reset();idle();
  // One metadata failure, no cascade of nine identical requests.
  const first=network.length;
  stream.update(c,true);await settle();
  await round(k=>k==='meta'?-1:200);
  assert.equal(network.length-first,5);assert.equal(stream.issue(),'network');
  assert([...stream.tiles.values()].every(t=>t.error));assert(stream.demReady());
  stream.reset();idle();
  // One retry on a transient server error. A retry in backoff can also
  // be canceled without triggering a request after reset.
  for(const cancel of [true,false]){
    stream.update(c,true);await settle();
    await round(k=>k==='meta'?503:200);
    const retry=[...timers].find(t=>t.delay===450);assert(retry);
    if(!cancel){
      timers.delete(retry);retry.fn();await settle();
      await load(c);
      assert([...stream.tiles.values()].every(t=>t.born));assert(!stream.issue());
    }
    stream.reset();await settle();idle();
  }
  // Timeouts must not block the rest of the queue.
  stream.update(c,true);await settle();
  const timeout=[...timers].find(t=>t.delay===10500);assert(timeout);
  timers.delete(timeout);timeout.fn();await settle();await round();
  assert.equal(stream.issue(),'timeout');assert(stream.demReady());
  stream.reset();idle();
  // Even an explicit reset should respect a rate limit.
  stream.update(a,true);await settle();
  await round(k=>k==='meta'?429:200);assert.equal(stream.issue(),'limited');
  const count=network.length;
  stream.reset();await load(c);assert.equal(network.length-count,4);
  assert.equal(stream.issue(),'limited');stream.reset();idle();
  console.log('OK — network overlap, cache, cancellation, retry, CORS, timeout, rate limit, cleanup');
}
test().catch(error=>{console.error(error);process.exitCode=1});
