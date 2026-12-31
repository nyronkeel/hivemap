'use strict';
// Deterministic network rounds. One round releases all requests that were
// already in flight, then drains microtasks. No live endpoints or timers.
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../cities.js','utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const grid=(x,y)=>({left:x-1,top:y-1,x:x+.5,y:y+.5,size:512,span:1500});
const a=grid(5003,6003),b=grid(5004,6004),c=grid(9303,6603);
const active=new Set(),network=[],accepted=[],timers=new Set(),nycJobs=[];
let peak=0,workers=0,workerPeak=0,aborted=0,stalls=false;
let nowMs=1;
const fakeClock=(fn,delay)=>{
  const ticket={fn,delay,due:nowMs+delay};
  timers.add(ticket);return ticket;
};
function fire(ticket){
  assert(timers.delete(ticket));
  nowMs=Math.max(nowMs,ticket.due);
  ticket.fn();
}
function fetch(url,{signal,credentials,mode}){
  assert.equal(mode,'same-origin');
  assert.match(url,/^terrain\/city\/(?:12\/\d+\/\d+\.png|14\/\d+\/\d+\.pbf\.gz|14\/4824\/6159\.trees)$/);
  assert.equal(credentials,'omit');
  assert(!signal.aborted);
  const key=url.slice('terrain/city/'.length).replace(/\.(png|pbf\.gz)$/,'');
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
  constructor(){Worker.last=this;workerPeak=Math.max(workerPeak,++workers)}
  terminate(){workers--}
  postMessage({id,bytes,x,y,patch},transfer){
    if(x===4824&&y===6159)nycJobs.push([new TextDecoder().decode(bytes),patch]);
    structuredClone(bytes,{transfer});
    if(!stalls)queueMicrotask(()=>this.onmessage({data:{id,pixels:new Uint8Array(4)}}));
  }
}
class OffscreenCanvas{
  getContext(){return this}
  drawImage(){}
  getImageData(){
    const data=new Uint8Array(256*256*4);
    for(let i=0;i<data.length;i+=4){data[i]=128;data[i+3]=255}
    return {data};
  }
}
const ctx=vm.createContext({
  fetch,Worker,OffscreenCanvas,performance:{now:()=>nowMs},AbortController,AbortSignal,URL,Blob,atob,dirty:false,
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
  ctx.dem={reliefSource:()=>'world'};
  stream.update(a);
  assert(stream.demReady()&&[...stream.tiles.values()].every(t=>!t.relief),
    'a world DEM revision must not replace measured Terrarium tiles');
  delete ctx.dem;
  stream.reset();
  const idle=()=>{
    assert.equal(workers,0);assert.equal(active.size,0);assert.equal(timers.size,0);
  };
  idle();
  // A descent to a known pack gets its decoder during the first fetch.
  // Repeated camera frames and a cancellation must not leave a second one.
  const bundled={...a,ahead:true},start=network.length;
  stream.update(bundled);stream.update(bundled);await settle();
  assert.equal(network[start],'14/5003/6003');
  assert.equal(network.length-start,5);assert.equal(workers,1);assert.equal(workerPeak,1);
  assert([...active].filter(job=>job.key.startsWith('14/')).length<=3);
  const staleError=Worker.last.onerror;
  stream.reset();await settle();idle();
  const onlineApproach={...bundled,online:true};
  stream.update(onlineApproach);await settle();
  assert.equal(active.size,5);
  assert.equal([...active].filter(job=>job.key.startsWith('12/')).length,2);
  staleError();assert.equal(workers,1);
  stream.reset();await settle();idle();
  const restart=network.length;
  accepted.length=0;
  stream.update(bundled);await settle();
  Worker.last.onerror();assert.equal(workers,0);
  await load(bundled);
  assert.equal(network.length-restart,13);assert.equal(accepted.length,9);
  assert.equal(accepted[0],'14/5003/6003');
  assert.equal(workerPeak,1);assert.equal(peak,5);
  stream.reset();await settle();idle();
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
  nowMs+=12000;
  fire(late);
  assert([...timers].some(t=>t.delay===500));
  await round();await load(c);
  assert(!stream.issue()&&!stream.demFailed());
  stream.reset();idle();
  // Timeouts must not block the rest of the queue.
  stream.update(c);await settle();
  const timeout=[...timers].find(t=>t.delay===10500);assert(timeout);
  fire(timeout);await settle();await round();
  assert.equal(stream.issue(),'timeout');assert(stream.demReady());
  stream.reset();await settle();idle();
  // With external providers disabled the optional census must not hold or
  // discard the local street pack, even if its parent deadline fires first.
  const nyc='14/4824/6159';
  CityGeo.seeds.add(nyc);CityGeo.extensions.add(nyc);
  for(const deadline of [750,10500,0]){
    nycJobs.length=0;
    stream.update(grid(4824,6159));await settle();
    for(let i=0;i<6;i++)await round(k=>k===nyc+'.trees'?0:200);
    assert.deepEqual([...active].map(t=>t.key),[nyc+'.trees']);
    if(deadline){
      const ticket=[...timers].find(t=>t.delay===deadline);assert(ticket);
      fire(ticket);await settle();
      assert.equal(active.size,0);
      assert(stream.refine(4824.5,6159.5,128));await settle();
      assert.deepEqual(nycJobs,[[nyc,false],[nyc,true]]);
    }
    stream.reset();await settle();idle();
    if(!deadline)assert.equal(nycJobs.length,0,'cancel stale census without publishing a tile');
  }
  // Unregistered cities must not access any files or external services.
  const count=network.length;
  await load(grid(7777,6666));
  assert.equal(network.length,count);assert(stream.demReady());assert(!stream.issue());
  stream.reset();idle();
  // The world DEM can finish halfway through a three-frame approach.
  // No fallback tile may retain the coarse stamp after the grid is published.
  let stamp='',samples=0,uploads=0;
  ctx.dem={reliefSource:()=>stamp};
  ctx.Carto={xy:()=>[0,0]};
  ctx.heightAt=(_,__,lat,lon,source)=>{
    assert.equal(source,stamp);samples++;
    return source?.2:.1;
  };
  const fallback=cityStream(()=>{},()=>{},()=>uploads++,()=>{});
  const approach={...grid(7777,6666),ahead:true};
  fallback.update(approach);
  fallback.update(approach);
  assert.equal(samples,3*81);
  stamp='A';
  fallback.update(approach);
  fallback.update(approach);
  assert.equal(uploads,1);
  const cells=[...fallback.tiles.values()];
  assert(cells.every(t=>t.reliefSource==='A'&&t.relief[0]===cells[0].relief[0]));
  const initial=samples;
  fallback.update(approach);assert.equal(samples,initial);
  stamp='B';
  fallback.update(approach);
  assert.equal(samples-initial,9*81);assert.equal(uploads,2);
  assert(cells.every(t=>t.reliefSource==='B'));
  fallback.reset();idle();
  delete ctx.dem;delete ctx.Carto;delete ctx.heightAt;
  console.log('OK — local overlap, cache, cancellation, failure, timeout, cleanup');
  await providers();
}
async function providers(){
  const source=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
  const ring=(x,y,r)=>[[x-r,y-r],[x+r,y-r],[x+r,y+r],[x-r,y+r]];
  const coast={kind:'ocean',rings:[ring(.5,.5,.5),ring(.5,.5,.1).reverse()]};
  const {compose,mergeSurvey,roadLights}=Function('decodeCity',source.replace('self.onmessage=','return {compose,mergeSurvey,roadLights};self.onmessage=')+
    ';return cityWorker()')(bytes=>{
      const code=new TextDecoder().decode(bytes);
      if(code==='bad')throw Error('corrupt tile');
      if(code==='coast'||code==='labels')return {buildings:[],roads:[],rivers:[],streets:[],
        labels:[{name:'Island'}],areas:code==='coast'?[coast]:[]};
      return {buildings:code==='empty'?[]:[{id:code}],roads:code==='full'?[{kind:'minor'}]:[],
        labels:[],streets:[],areas:code==='empty'?[]:code==='partial'?[{kind:'park',rings:[ring(.3,.4,.12)]}]:[
          {kind:'park',rings:[ring(.3,.4,.12)]},
          {kind:'water',rings:[ring(.68,.57,.012)]}
        ],rivers:[]};
    });
  // Sample transparent pixels after composition in tile and street coordinates.
  const dry=new Uint8Array(169).fill(1),shore=Uint8Array.from(dry,(_,i)=>Number(i%13<6));
  const land=[97,115,72,0],sea=[24,69,99,0];
  for(const [code,mask,expected] of [
    ['empty',dry,[land,land]],['empty',shore,[land,sea]],['labels',dry,[land,land]],['coast',dry,[sea,sea]]
  ]){
    const tile=await compose({z:14,x:7777,y:6666,span:1800,districts:[],dry:mask,
      layers:[new TextEncoder().encode(code)],canFill:false});
    if(code!=='empty')assert.deepEqual(tile.labels,[{name:'Island'}]);
    if(code==='coast'){
      assert(tile.land&&tile.surveyGround,'paint land before cutting out the mapped ocean');
      assert.deepEqual(tile.areas,[coast]);
    }
    for(const view of [{left:0,top:0,zoom:1},{left:.25,top:.25,zoom:4}]){
      const pixels=new Uint8ClampedArray(16*16*4);
      roadLights(pixels,tile.roads,1800/view.zoom,16,{...tile,...view});
      const sample=x=>Array.from(pixels.subarray(4*(8*16+x),4*(8*16+x+1)));
      assert.deepEqual([sample(4),sample(12)],expected,code+' at '+view.zoom+'x');
    }
  }
  const lot=(id,x,y)=>({id,rings:[ring(x,y,.005)]});
  // Only an uncorroborated image detection strictly offshore can be
  // suppressed. Keep the island, quay, deck, access path and mapped house.
  const marine={areas:[coast],rivers:[],roads:[{width:3,path:[[.15,.1],[.15,.5]]}],
    buildings:[lot(1,.2,.3),lot(2,.5,.5),lot(3,.4,.5),{...lot(4,.25,.3),minHeight:6},
      lot(5,.15,.25),lot(6,.75,.3)]};
  const emptyPlan={buildings:[],roads:[],areas:[]};
  for(const [source,ids] of [['Microsoft Global ML Building Footprints',[2,3,4,5,6]],['Survey',[1,2,3,4,5,6]]]){
    const tile=mergeSurvey({...marine,survey:{source}},emptyPlan,1800,[lot(61,.75,.3)]);
    assert.deepEqual(tile.buildings.map(b=>b.id),ids);
  }
  const diagonal={path:[[.1,.1],[.9,.9]],width:6};
  const mapped=lot(1,.5,.75),bridge={path:[[.4,.75],[.6,.75]],width:8,bridge:true};
  const data={buildings:[mapped],roads:[bridge,diagonal],rivers:[{path:[[.1,0],[.1,1]],width:2}],
    areas:[{kind:'water',rings:[ring(.5,.7,.15),ring(.5,.625,.04)]},{kind:'park',rings:[ring(.8,.3,.06)]}]};
  const plan={buildings:[lot(2,.5,.815),lot(4,.5,.625),lot(6,.8,.3),lot(8,.1,.7),lot(10,.25,.25),
    lot(12,.26,.81),{...lot(13,.26,.81),minHeight:10}],areas:[],roads:[{...bridge,bridge:false}]};
  const mixed=mergeSurvey(data,plan,1800);
  assert.deepEqual(mixed.buildings.map(b=>b.id),[1,4,12,13],'preserve mapped structures, island and lots away from diagonal roads');
  assert.deepEqual(mixed.roads,[bridge,diagonal],'only measured bridges may cross the water');
  let mode='partial',active=0,peak=0,frozen=0,aborts=0;
  const calls=[],failures=[],jobs=[],ofm='https://tiles.openfreemap.org/planet';
  const vs='https://tiles.versatiles.org/tiles/',meta={tiles:[ofm+'/version/{z}/{x}/{y}.pbf']};
  nowMs=1;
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
      if(mode==='freeze'||url===vs+'osm-vector/14/7784/6666'){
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
      if(mode==='partial'&&/\/(7777|7784)\/6666/.test(url))return new Response('partial');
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
      // One source pixel is absent in every other pair. Do not mix the
      // Terrarium no-data value into a valid block during downsampling.
      for(let i=0;i<data.length;i+=16)data.fill(0,i,i+4);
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
  assert(jobs.every(t=>t.areas.map(a=>a.kind).join(',')==='park,water'));
  assert(jobs.every(t=>t.areas[1].still),'small water polygons stay sheltered after provider fallback');
  assert.deepEqual(Array.from(maps.at(-1).slice(0,8)),[128,0,1,255,128,0,0,255]);
  // Only the secondary road request stalls. Its deadline must not erase
  // the primary footprints, including on a later close-up.
  jobs.length=0;
  online.update({...grid(7784,6666),online:true});
  for(let i=0;i<60&&jobs.length<8;i++)await settle();
  assert.equal(jobs.length,8);assert.equal(active,1);
  const timeout=[...timers].find(t=>t.delay===10500);assert(timeout);
  fire(timeout);await settle();
  assert.equal(jobs.length,9);assert.equal(jobs.at(-1).buildings[0].id,'partial');
  const requests=calls.length;
  assert(online.refine(7784.5,6666.5,128));await settle();
  assert.equal(calls.length,requests);assert.equal(jobs.length,10);
  assert.deepEqual(jobs.at(-1),jobs.at(-2));
  mode='limit';await visit(7800);
  assert(count(vs+'osm-vector')>0&&count(vs+'osm-vector')<=3);
  nowMs+=90000;await visit(7900);
  assert(online.demFailed());
  assert.equal(count(vs),0,'honour Retry-After across layers'); // local heights remain available
  nowMs+=35000;mode='freeze';
  online.update({...grid(8000,6666),online:true});
  await settle();
  assert(frozen>0);
  online.update(grid(8000,6666));await settle();
  assert.equal(frozen,aborts);
  online.reset();assert.equal(timers.size,0);
  console.log('OK — layered fallback, corrupt vectors, DEM carry, throttling, cancellation');
}
test().catch(error=>{console.error(error);process.exitCode=1});
