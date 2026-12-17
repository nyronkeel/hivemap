'use strict';
// node source/city-stream-check.cjs — real projection and scheduler, no browser or network.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Carto=require('../projection.js');
const src=fs.readFileSync(__dirname+'/../cities.js','utf8');
const next=()=>new Promise(resolve=>setImmediate(resolve));
const centres={kyiv:[9581,5524],paris:[8298,5635],prague:[8848,5550],nyc:[4824,6157]};
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} != ${b}`);

// Each DEM pixel encodes its global coordinates. This catches swapped axes,
// wrong 64px quadrants, gaps, or stale rows even across parent boundaries.
function raster(x,y,n,last=n-1){
  const out=Buffer.alloc(n*n*4);
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++,k+=4){
    out.writeUInt16LE((x+Math.min(i,last))&65535,k);
    out.writeUInt16LE((y+Math.min(j,last))&65535,k+2);
  }
  return out;
}

const accepted=[],discarded=[],maps=[],patches=[],requests=[],local=[],jobs=[];
const pending=new Set();
let hold=()=>false,peak=0,vectorPeak=0,workers=0,running=0,maxJobs=0;
function fetch(url,{signal,credentials}){
  const m=url.match(/(\d+\/\d+\/\d+)\.(?:pbf|png)$/);
  const key=m?.[1]||'meta';
  const request={key,signal,credentials,url};
  requests.push(request);pending.add(request);
  peak=Math.max(peak,pending.size);
  vectorPeak=Math.max(vectorPeak,[...pending].filter(r=>r.key.startsWith('14/')).length);
  return new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{pending.delete(request);reject(signal.reason)},{once:true});
    if(!hold(key))resolve({
      ok:true,headers:{get:()=>null},
      json:async()=>({tiles:['https://tiles.openfreemap.org/planet/example/{z}/{x}/{y}.pbf']}),
      arrayBuffer:async()=>new TextEncoder().encode(key).buffer
    });
  }).finally(()=>pending.delete(request));
}
class Worker{
  constructor(){workers++}
  terminate(){workers--}
  postMessage({id,bytes,x,y,z,patch,focus,size}){
    jobs.push({key:Buffer.from(bytes).toString(),x,y,z,patch,focus,size});
    maxJobs=Math.max(maxJobs,++running);
    queueMicrotask(()=>{running--;this.onmessage({data:{id,pixels:new Uint8Array(4)}})});
  }
}
class OffscreenCanvas{
  getContext(){return this}
  drawImage(bitmap){this.key=bitmap.key}
  getImageData(){
    const [,x,y]=this.key.split('/').map(Number);
    return {data:raster(256*x,256*y,256)};
  }
}
const ctx=vm.createContext({
  Carto,fetch,Worker,OffscreenCanvas,performance,AbortController,AbortSignal,URL,Blob,atob,clearTimeout,
  setTimeout:(fn,delay)=>setTimeout(fn,delay).unref(),dirty:false,console,
  decodeCity(){},cityWorker(){},cityMesh(){},
  async createImageBitmap(blob){return {key:await blob.text(),close(){}}},
  location:{protocol:'file:'},
  atlasAsset(id){
    local.push(id);
    return Buffer.from(id.slice('city-'.length)).toString('base64');
  }
});
const {CityGeo:g,cityStream}=vm.runInContext(src+'\n;({CityGeo,cityStream})',ctx);
const stream=cityStream(t=>accepted.push(t.key),t=>discarded.push(t),map=>maps.push(map),
  patch=>patches.push(patch));
function frame(lat,lon){
  const [tx,ty]=Carto.xy(lat,lon);
  const f=g.frame({tx,ty,ex:tx,ey:ty});
  near(f.lat,lat);near(f.lon,lon);near(f.ox,f.x-f.left);near(f.oy,f.y-f.top);
  return {...f,size:512};
}
const at=(x,y)=>frame(...g.geo(x+.5,y+.5));
function checkGrid(f){
  assert(stream.demReady());assert(!stream.demFailed());
  assert.equal(stream.tiles.size,9);
  assert.equal(new Set([...stream.tiles.values()].map(t=>t.slot)).size,9);
  assert([...stream.tiles.values()].every(t=>t.born&&!t.error));
  assert(Buffer.from(maps.at(-1)).equals(raster(f.left*64,f.top*64,192)),'DEM window mismatch');
}
function checkOrder(f,keys){
  assert.equal(keys.length,9);
  assert.equal(keys[0],`14/${f.left+1}/${f.top+1}`);
  const distances=keys.map(k=>{
    const [,x,y]=k.split('/').map(Number);
    return Math.hypot(x+.5-f.x,y+.5-f.y);
  });
  assert.deepEqual(distances,distances.slice().sort((a,b)=>a-b));
}

// Neither typing nor pressing Enter in the local field sends an address.
async function checkAddressConsent(){
  const app=fs.readFileSync(__dirname+'/../app.js','utf8');
  const ui=fs.readFileSync(__dirname+'/../city-ui.js','utf8');
  const o=vm.runInNewContext(app.slice(app.indexOf('const defaults='),app.indexOf('const startingTilt'))+'({...defaults})');
  assert.equal(o.cityOnline,false);
  const fields={},sent=[],input={id:'countryQuery',value:'Example Street'};
  let focused=false;
  const elements={'#countryQuery':input,'#nearby':{replaceChildren(){}},'#addressBox':{},
    '#addressBox button':{focus(){focused=true}},'#addressState':{isConnected:true}};
  const keys=app.slice(app.indexOf('fields.onkeydown='),app.indexOf("fields.addEventListener('change'"));
  const api=vm.runInNewContext(ui+'\n'+keys+'\n;({cityFind,cityGo})',{
    fields,o,gpu:true,CityGeo:g,HiveI18n:{language:'en'},renderer:{districts:{tiles:new Map()}},
    $:key=>elements[key],tr:key=>key,URL,URLSearchParams,AbortController,AbortSignal,
    fetch:async (url,options)=>{sent.push({url,options});return {ok:true,json:async()=>({features:[]})}}
  });
  const enter=()=>fields.onkeydown({target:input,key:'Enter',preventDefault(){}});
  api.cityFind(input.value);enter();api.cityGo('address');
  assert(elements['#addressBox'].hidden&&!focused);assert.equal(sent.length,0);
  o.cityOnline=true;
  api.cityFind(input.value);enter();
  assert(!elements['#addressBox'].hidden&&focused);assert.equal(sent.length,0);
  api.cityGo('address');await next();
  assert.equal(sent.length,1);assert.equal(sent[0].url.searchParams.get('q'),input.value);
  assert.equal(sent[0].options.credentials,'omit');
  o.cityOnline=false;api.cityFind(input.value);
  assert(elements['#addressBox'].hidden);assert(sent[0].options.signal.aborted);
}

// Pan one tile east from central Kyiv, leave the saved area, then return.
async function checkOfflineCoverage(){
  const ui=fs.readFileSync(__dirname+'/../city-ui.js','utf8');
  const elements={'#cityCredit':{},'#cityState':{},'#cityRetry':{}};
  const o={cityOnline:false,clouds:100};
  const districts={
    current:()=>({amount:1,weather:{cloud:20,time:null}}),
    stats(){
      const tiles=[...stream.tiles.values()];
      return {ready:tiles.filter(t=>t.born).length,errors:tiles.filter(t=>t.error).length,issue:stream.issue()};
    }
  };
  const hud=vm.runInNewContext(ui+'\ncityHud',{o,renderer:{districts},$:key=>elements[key],tr:key=>key});
  const [x,y]=centres.kyiv,count=requests.length;
  for(const [offset,expected] of [[1,'Partial offline coverage'],[3,'Outside offline coverage'],[0,'Simulated clouds 20%']]){
    stream.update(at(x+offset,y),false);await next();
    hud();
    assert.equal(elements['#cityState'].textContent,expected);
    assert(elements['#cityRetry'].hidden);
    assert.equal(o.cityOnline,false);assert.equal(requests.length,count);
  }
}

async function test(){
  await checkAddressConsent();
  assert.equal(g.seeds.size,44);
  for(const [name,,lat,lon] of g.samples){
    const xy=g.tile(lat,lon),[lat2,lon2]=g.geo(...xy);
    near(lat2,lat);near(lon2,lon);
    assert.deepEqual(Array.from(xy,Math.floor),centres[name]);
    const f=frame(lat,lon);
    stream.update(f,false);await next();
    checkGrid(f);checkOrder(f,accepted.slice(-9));
  }
  assert.equal(requests.length,0);
  assert.deepEqual(new Set(local),new Set([...g.seeds].map(k=>'city-'+k)));
  assert.equal(workers,1);
  stream.reset();assert.equal(workers,0);assert.equal(stream.tiles.size,0);

  // The 3×3 window straddles four parent tiles. Up to three MVT requests
  // can overlap, but the worker must still receive one job at a time.
  const a=at(5003,6003),b=at(5004,6004);
  stream.update(a,true);await next();checkGrid(a);
  checkOrder(a,requests.map(r=>r.key).filter(k=>k.startsWith('14/')));
  assert.equal(requests.length,14); // 4 DEM + 1 TileJSON + 9 MVT
  assert(peak<=5);assert.equal(maxJobs,1);
  assert(requests.every(r=>r.credentials==='omit'));
  const prev=new Map(stream.tiles),removed=discarded.length;
  stream.update(a,true);await next();assert.equal(requests.length,14);
  stream.update(b,true);await next();checkGrid(b);
  assert.equal(discarded.length-removed,5);
  assert.equal(requests.length,19); // four old tiles and all DEM parents reused
  for(const [k,t] of prev)if(stream.tiles.has(k))assert.equal(stream.tiles.get(k),t);
  assert(jobs.every(j=>j.key===`${j.z}/${j.x}/${j.y}`));
  assert(stream.refine(b.x,b.y,128));await next();
  assert.equal(requests.length,19);assert.equal(patches.length,1);
  assert(jobs.at(-1).patch);assert.equal(jobs.at(-1).key,'14/5004/6004');

  // Abandon an entire region in flight and ignore all its failed callbacks.
  const n=accepted.length,h=maps.length;
  hold=()=>true;stream.update(at(7003,8003),true);await next();
  const blocked=requests.slice(19);
  assert.equal(blocked.length,5);assert.equal(pending.size,5);
  assert(!stream.demReady());assert.equal(maps.length,h);
  hold=()=>false;stream.update(a,true);await next();
  assert(blocked.every(r=>r.signal.aborted));
  assert.equal(pending.size,0);checkGrid(a);
  assert(maps.length>h);checkOrder(a,accepted.slice(n));
  const count=requests.length;
  stream.update(a,false);await next();
  assert.equal(requests.length,count);assert.equal(workers,0);
  assert(!stream.demReady()&&stream.demFailed());
  assert([...stream.tiles.values()].every(t=>t.error));
  // Local file:// sidecars remain usable with networking disabled.
  delete ctx.atlasAsset;
  ctx.citySeeds={};
  ctx.atlasScript=async url=>{
    const key=url.match(/^terrain\/city\/(\d+\/\d+\/\d+)\.js$/)[1];
    ctx.citySeeds[key]=Buffer.from(key).toString('base64');
  };
  const kyiv=frame(50.4501,30.5234);
  stream.update(kyiv,false);await next();checkGrid(kyiv);
  assert.equal(requests.length,count);assert.equal(Object.keys(ctx.citySeeds).length,0);
  await checkOfflineCoverage();

  // Only the top-left 128×128 area includes known heights. Repeat its last
  // column and row until the three adjacent parent images have arrived.
  hold=key=>key.startsWith('12/')&&key!=='12/1250/1500';
  stream.update(a,true);await next();
  assert.equal(pending.size,3);assert(stream.demReady());
  assert(Buffer.from(maps.at(-1)).equals(raster(a.left*64,a.top*64,192,127)));
  const before=maps.length;
  hold=key=>key==='12/1500/1750';
  stream.update(at(6003,7003),true);await next();
  assert.equal(pending.size,1);assert(!stream.demReady());assert.equal(maps.length,before);
  stream.reset();assert.equal(workers,0);assert(!stream.demReady());
  assert.equal(pending.size,0);

  // Requests wrap at ±180°, but retained tiles keep their local window X.
  hold=()=>false;
  for(const x of [0,16383])for(const y of [6003,6004]){
    const f=at(x,y);
    stream.update(f,true);await next();checkGrid(f);
    for(const t of stream.tiles.values()){
      assert.equal(t.key,`14/${(t.x+16384)%16384}/${t.y}`);
      assert(t.x>=f.left&&t.x<f.left+3);
    }
  }
  stream.reset();
  assert(peak<=5);assert.equal(vectorPeak,3);assert.equal(maxJobs,1);
  console.log('OK — city projection, 44 seeds, DEM seams, priority, cache, cancellation, offline mode');
}
test().catch(error=>{console.error(error);process.exitCode=1});
