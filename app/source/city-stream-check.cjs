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
    // Keep all 192 visible rows distinct, with opaque, non-void codes.
    out[k+2]=1+(y+Math.min(j,last))%255;out[k+3]=255;
  }
  return out;
}

const accepted=[],discarded=[],maps=[],patches=[],requests=[],local=[],jobs=[];
const pending=new Set();
const uncached='14/5005/6005'; // Valid response above the 1.5 MB cache admission limit.
let hold=()=>false,peak=0,vectorPeak=0,workers=0,running=0,maxJobs=0;
function fetch(url,{signal,credentials}){
  const m=url.match(/(\d+\/\d+\/\d+)\.(?:pbf\.gz|png)$/);
  const key=m?.[1]||'meta';
  const request={key,signal,credentials,url};
  requests.push(request);pending.add(request);
  peak=Math.max(peak,pending.size);
  vectorPeak=Math.max(vectorPeak,[...pending].filter(r=>r.key.startsWith('14/')).length);
  return new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{pending.delete(request);reject(signal.reason)},{once:true});
    request.release=()=>resolve({
      ok:true,headers:{get:()=>null},
      arrayBuffer:async()=>{
        const data=new TextEncoder().encode(key);
        if(key!==uncached)return data.buffer;
        const large=new Uint8Array(1500001);large.set(data);return large.buffer;
      }
    });
    if(!hold(key))request.release();
  }).finally(()=>pending.delete(request));
}
class Worker{
  constructor(){workers++}
  terminate(){workers--}
  postMessage({id,bytes,x,y,z,patch,focus,size,census,dry,bands,refine,width,source,inland}){
    const key=Buffer.from(bytes).subarray(0,32).toString().replace(/\0+$/,'');
    jobs.push({key,x,y,z,patch,focus,size,census,dry,bands,refine,width,source,inland});
    structuredClone(bytes,{transfer:[bytes]});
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

function register(x,y){
  for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
    const u=(i+16384)%16384;
    g.seeds.add('14/'+u+'/'+j);g.seeds.add('12/'+(u>>2)+'/'+(j>>2));
  }
}

async function checkLanding(a,b){
  const uploaded=[];
  let hidden=true;
  const flight=cityStream(()=>{},()=>{},(bytes,at)=>uploaded.push({bytes:Buffer.from(bytes),at}),()=>{},()=>hidden);
  const approach={...a,ahead:true};
  hold=key=>key.startsWith('12/');
  const center=()=>[...pending].find(r=>r.key==='12/1250/1500').release();
  flight.update(approach);await next();
  const begin=performance.now();
  center();await next();
  const ready=performance.now();
  assert.equal(pending.size,3);
  for(const parent of [...pending]){
    assert(!flight.demReady());assert.equal(uploaded.length,0);
    parent.release();await next();
  }
  flight.flush();
  assert(flight.demReady());assert.equal(uploaded.length,1);
  assert(uploaded[0].at>=begin&&uploaded[0].at<=ready,'preserve the centre arrival time');
  assert(uploaded[0].bytes.equals(raster(a.left*64,a.top*64,192)));
  flight.reset();

  // The lens reaches the centre before any of the other parents arrive.
  flight.update(approach);await next();center();await next();
  assert.equal(uploaded.length,1);
  flight.flush();flight.flush();
  assert(flight.demReady());assert.equal(uploaded.length,2);
  assert(uploaded[1].bytes.equals(raster(a.left*64,a.top*64,192,127)));
  hidden=false;flight.update(a);
  for(const parent of [...pending]){parent.release();await next()}
  assert.equal(uploaded.length,5,'publish each visible refinement');
  assert(uploaded.at(-1).bytes.equals(uploaded[0].bytes));

  // Return from a different district with the four parents cached. A
  // synchronous pan must supersede the queued upload for the old origin.
  hold=()=>false;
  flight.update(at(7003,8003));await next();
  flight.update(a);flight.update(b);
  const count=uploaded.length;
  assert(uploaded.at(-1).bytes.equals(raster(b.left*64,b.top*64,192)));
  await next();assert.equal(uploaded.length,count);
  flight.reset();
  hidden=true;hold=key=>key.startsWith('12/');
  flight.update(approach);await next();center();await next();
  flight.reset();flight.flush();await next();
  assert.equal(uploaded.length,count,'cancel partial terrain on reset');
  assert.equal(pending.size,0);
}

async function test(){
  const dem=new Uint8ClampedArray(256*256*4);
  function set(x,y,h){
    const i=4*(x+y*256),z=(h+32768)*256;
    dem.set([z>>16,(z>>8)&255,z&255,255],i);
  }
  for(let y=0;y<256;y++)for(let x=0;x<256;x++)set(x,y,x<32?-90:1.75);
  for(let y=0;y<256;y++)set(42,y,-23);
  set(165,74,-751.0546875);set(0,0,-103);set(255,255,-105);set(144,230,-12);
  set(72,68,-589);set(72,69,-154);
  set(87,41,-314);set(88,41,-746);
  set(160,20,-314);set(160,21,-746);set(160,22,-302);
  set(115,38,-180);set(116,38,-360);set(117,38,25);
  const corrected=dem.slice();
  ctx.repairCityDem(corrected);
  set(165,74,1.75);set(255,255,1.75);
  set(72,68,1.75);set(72,69,1.75);set(87,41,1.75);set(88,41,1.75);
  assert.equal(corrected.findIndex((v,i)=>v!==dem[i]),-1,'repair isolated coastal pits and retain continuous low terrain');
  // The missing pixel sits on a 256 m carry. Averaging colours instead
  // of signed heights would create a new cliff in the repaired slope.
  for(let y=0;y<256;y++)for(let x=0;x<256;x++)set(x,y,192+x);
  const voids=dem.slice();
  for(let y=39;y<=43;y++)voids.fill(0,4*(62+y*256),4*(67+y*256));
  voids.set([0,0,0,255],0);
  voids.set([128,153,0,0],4*(84+17*256));
  assert(ctx.fillCityDemGaps(voids));
  const height=(x,y)=>{const i=4*(x+y*256);return voids[i]*256+voids[i+1]+voids[i+2]/256-32768};
  assert.equal(height(64,41),256);
  assert.equal(height(0,0),192.5,'an edge reads only in-bounds neighbours');
  assert.equal(height(84,17),276);
  for(let y=39;y<=43;y++)for(let x=62;x<=66;x++)assert(Math.abs(height(x,y)-256)<=3);
  assert(!ctx.fillCityDemGaps(new Uint8Array(256*256*4)));
  assert(!/fetch\s*\(/.test(fs.readFileSync(__dirname+'/../city-ui.js','utf8')));
  assert.equal(g.seeds.size,52);
  for(const [name,,lat,lon] of g.samples){
    // The New York pack borders procedural ocean tiles. The view must
    // retain the same shore test while crossing into measured coverage.
    if(name==='nyc')ctx.CityCatalog={dry:(a,b)=>g.tile(a,b)[0]<4826.1};
    const xy=g.tile(lat,lon),[lat2,lon2]=g.geo(...xy);
    near(lat2,lat);near(lon2,lon);
    assert.deepEqual(Array.from(xy,Math.floor),centres[name]);
    const f=frame(lat,lon);
    let shoreReady;
    if(name==='nyc'){
      const coast=new Promise(resolve=>{shoreReady=resolve});
      stream.update({...f,ahead:true,coast});
    }else stream.update(f);
    await next();
    checkGrid(f);checkOrder(f,accepted.slice(-9));
    if(name==='nyc'){
      const tile=stream.tiles.get('14/4825/6157');
      assert(!tile.dry,'measured streets can load before the coast index');
      const completed=jobs.length;
      shoreReady();await next();
      stream.update(f);await next();
      assert.equal(jobs.length,completed,'direct links reuse the prepared meshes');
      assert(tile.water,'the late coast mask enables water on a prepared tile');
      assert.equal(tile.dry?.[6*13+10],1,'dry boundary in the measured tile');
      assert.equal(tile.dry[6*13+11],0,'wet gutter over the procedural neighbor');
      assert(stream.refine(4825.5,6157.5,88));await next();
      assert.deepEqual(jobs.at(-1).dry,tile.dry,'the street inset receives the measured shore mask');
      assert.equal(patches.length,1);patches.length=0;
      delete ctx.CityCatalog;
    }
  }
  assert.equal(requests.length,0);
  const crossing=at(9583,5524);
  stream.update(crossing);await next();
  checkGrid(crossing);
  assert.equal(requests.length,0);
  assert.deepEqual(new Set(local),new Set([...g.seeds].map(k=>'city-'+k)));
  assert.equal(workers,1);
  stream.reset();assert.equal(workers,0);assert.equal(stream.tiles.size,0);
  register(4824,6159);
  stream.update(at(4824,6159));await next();
  assert.deepEqual(jobs.filter(j=>j.census).map(j=>j.key),['14/4824/6159']);
  assert.equal(local.filter(id=>id.endsWith('.trees')).length,1);
  assert.equal(requests.length,0);
  stream.reset();

  // Priority follows the lens within the same 3×3 window. The eye job
  // has already been submitted when a 180° reversal reorders the rest.
  const place=at(...centres.kyiv);
  const facing=direction=>({...place,lens:{x:place.x,y:place.y,dx:0,dy:direction/place.span,vc:1,close:1,
    outside:t=>-direction*(t.y+.5-place.y)-.5}});
  const base=jobs.length;
  stream.update(facing(-1));
  for(let n=0;n<10&&jobs.length===base;n++)await Promise.resolve();
  assert.equal(jobs.length,base+1);
  stream.update(facing(1));
  await next();
  checkGrid(place);
  assert.equal(jobs.length-base,9,'no extra worker jobs after changing heading');
  assert.equal(jobs[base].key,'14/9581/5524');
  near(jobs[base].focus.y,.5-90/place.span);
  const order=jobs.slice(base).map(j=>j.key);
  assert(order.indexOf('14/9581/5525')<=3,'south must be next after the three prefetched tiles');
  stream.reset();
  stream.update(facing(1));await next();
  assert.equal(jobs.at(-8).key,'14/9581/5525');
  near(jobs.at(-9).focus.y,.5+90/place.span);
  stream.reset();
  const approach=facing(1);approach.lens.close=0;
  stream.update(approach);await next();
  checkOrder(place,accepted.slice(-9));
  near(jobs.at(-9).focus.y,.5);
  stream.reset();

  // The 3×3 window straddles four parent tiles. Up to three MVT requests
  // can overlap, but the worker must still receive one job at a time.
  delete ctx.atlasAsset;
  ctx.location.protocol='https:';
  register(5003,6003);register(5004,6004);register(7003,8003);register(6003,7003);
  const a=at(5003,6003),b=at(5004,6004);
  stream.update(a);await next();checkGrid(a);
  checkOrder(a,requests.map(r=>r.key).filter(k=>k.startsWith('14/')));
  assert.equal(requests.length,13); // 4 DEM + 9 MVT
  assert(peak<=5);assert.equal(maxJobs,1);
  assert(requests.every(r=>r.credentials==='omit'));
  const prev=new Map(stream.tiles),removed=discarded.length;
  stream.update(a);await next();assert.equal(requests.length,13);
  const centre=prev.get('14/5004/6004');
  const bands=[208,620].map(width=>({x:.25,y:.75,width,size:512}));
  stream.update(b);
  assert.equal(stream.extend(centre,bands),false,'retained tiles wait for the base window');
  await next();checkGrid(b);
  assert.equal(discarded.length-removed,5);
  assert.equal(requests.length,18); // four old tiles and all DEM parents reused
  for(const [k,t] of prev)if(stream.tiles.has(k))assert.equal(stream.tiles.get(k),t);
  assert(jobs.every(j=>j.key===`${j.z}/${j.x}/${j.y}`));
  const side=stream.tiles.get('14/5005/6004');
  assert(stream.refine(b.x,b.y,128));
  assert.equal(stream.extend(side,bands),false,'the eye patch takes priority');
  await next();
  assert.equal(requests.length,18);assert.equal(patches.length,1);
  assert(jobs.at(-1).patch);assert.equal(jobs.at(-1).key,'14/5004/6004');

  // Both longer footprints travel in one idle job. A turn must not
  // enqueue another background job before an incoming near request.
  const startBands=jobs.length,oldFocus=centre.lastFocus;
  centre.blocks={drawRange:{count:200000}};
  assert(stream.extend(centre,bands));
  assert.equal(centre.lastFocus,oldFocus,'only the near job may move the mesh focus');
  assert.equal(stream.extend(side,bands),false);
  assert(stream.refine(b.x,b.y,88));
  await next();
  assert.equal(jobs.length,startBands+2);
  const [extended,nearby]=jobs.slice(startBands);
  assert.equal(extended.key,centre.key);assert.equal(extended.patch,true);
  assert.deepEqual(extended.bands,bands);assert.deepEqual(extended.focus,bands[0]);
  assert.equal(extended.refine,false,'distance bands do not rebuild dense buildings');
  assert(extended.source&&extended.source===nearby.source,'reuse the same input across distance bands');
  assert.equal(nearby.width,88);assert.equal(nearby.bands,undefined);
  assert(nearby.refine);assert.equal(centre.lastFocus,nearby.focus);
  assert.equal(patches.at(-2).t,centre);assert.deepEqual(patches.at(-2).bands,bands);
  assert.equal(patches.at(-1).width,88);
  assert.equal(requests.length,18,'both jobs must reuse the cached vector tile');
  assert.equal(stream.extend(stream.tiles.get(uncached),bands),false);
  await next();
  assert.equal(requests.length,18,'a cache miss must not trigger a repeat download');
  assert.equal(jobs.length,startBands+2);
  assert.equal(maxJobs,1);

  // A new coast or provider invalidates street geometry at identical XYZ.
  centre.dry=new Uint8Array(169).fill(1);
  assert(stream.extend(centre,bands));await next();
  const afterCoast=jobs.at(-1).source;
  assert.notEqual(afterCoast,nearby.source);
  centre.layers=[new ArrayBuffer(16)];
  assert(stream.extend(centre,bands));await next();
  assert.notEqual(jobs.at(-1).source,afterCoast);

  // Abandon an entire region in flight and ignore all its failed callbacks.
  const n=accepted.length,h=maps.length;
  hold=()=>true;stream.update(at(7003,8003));await next();
  const blocked=requests.slice(18);
  assert.equal(blocked.length,5);assert.equal(pending.size,5);
  assert(!stream.demReady());assert.equal(maps.length,h);
  hold=()=>false;stream.update(a);await next();
  assert(blocked.every(r=>r.signal.aborted));
  assert.equal(pending.size,0);checkGrid(a);
  assert(maps.length>h);checkOrder(a,accepted.slice(n));
  const count=requests.length;
  // Outside the measured packs, derive relief locally and create jobs
  // without any network requests, including on a fine street inset.
  // Start without a base DEM, as on a direct link with a missing parent.
  ctx.heightAt=()=>0;
  // A direct street link must wait for the local water mask even when
  // the user never opened the urban overview. All three passes share it.
  let releaseMask;
  const mask=new Promise(resolve=>{releaseMask=resolve});
  const initialJobs=jobs.length;
  ctx.urbanCoverage={prefetch:()=>ctx.cityWater?undefined:mask};
  stream.update(at(3141,5926));await next();
  assert.equal(jobs.length,initialJobs,'defer procedural streets until the mask arrives');
  ctx.cityWater={'98/185':'fixture'};
  releaseMask();await next();
  const inland=jobs[initialJobs].inland;
  assert.equal(jobs[initialJobs].x,3141);
  assert.equal(jobs[initialJobs].y,5926);
  assert.equal(inland.key,'98/185');
  assert.equal(inland.encoded,'fixture');
  assert.equal(maps.at(-1)[1],0);
  ctx.dem={reliefSource:()=>''};
  ctx.heightAt=()=>.005;
  stream.update(at(3141,5926));await next();
  assert.equal(requests.length,count);assert(stream.demReady());
  assert.deepEqual([...maps.at(-1).slice(0,4)],[128,31,224,255]); // .005 × 6375 m
  assert([...stream.tiles.values()].every(t=>t.born&&!t.error));
  assert(stream.refine(3141.5,5926.5,194));await next();
  assert.equal(jobs.at(-1).inland,inland);
  assert(jobs.at(-1).patch);assert.equal(jobs.at(-1).key,'');
  const districtSource=jobs.at(-1).source;
  assert(stream.extend(stream.tiles.get('14/3141/5926'),bands));await next();
  assert.equal(jobs.at(-1).inland,inland);
  delete ctx.cityWater;delete ctx.urbanCoverage;
  assert(districtSource&&districtSource===jobs.at(-1).source,'a fresh empty buffer preserves the district');
  assert.equal(jobs.at(-1).key,'');assert.deepEqual(jobs.at(-1).bands,bands);
  assert.equal(requests.length,count,'generated streets stay offline at every distance');
  stream.reset();
  // Expire the optional 750 ms wait without wall-clock sleeps. Pan one
  // column across the z9 boundary and refine a street before water arrives.
  const slowMask=new Promise(resolve=>{releaseMask=resolve});
  const timer=ctx.setTimeout;
  ctx.setTimeout=(fn,ms)=>ms===750?queueMicrotask(fn):timer(fn,ms);
  ctx.urbanCoverage={prefetch:()=>ctx.cityWater?undefined:slowMask};
  stream.update(at(3135,5926));await next();
  const retained=stream.tiles.get('14/3135/5926'),waterBorn=retained.born;
  assert(waterBorn&&!retained.inland);
  stream.update(at(3136,5926));await next();
  ctx.setTimeout=timer;
  stream.tiles.get('14/3135/5925').counts={water:true}; // provider supplied hydrography
  stream.tiles.get('14/3135/5927').districts=undefined; // measured z14 pack
  assert(stream.refine(3135.5,5926.5,194));await next();
  const beforeWater=jobs.length,oldPatch=jobs.at(-1);
  assert(oldPatch.patch&&!oldPatch.inland);
  ctx.cityWater={'97/185':'late'};
  releaseMask();await next();
  stream.update(at(3136,5926));await next();
  const rebuilt=jobs.slice(beforeWater);
  assert.deepEqual(rebuilt.map(j=>[j.x,j.y,j.patch,j.inland?.encoded]),
    [[3135,5926,false,'late'],[3135,5926,true,'late']]);
  assert.notEqual(rebuilt[1].source,oldPatch.source);
  assert.equal(stream.tiles.get(retained.key),retained);
  assert.equal(retained.born,waterBorn);
  assert.equal(requests.length,count);
  assert(!stream.loading());
  stream.reset();
  delete ctx.cityWater;delete ctx.urbanCoverage;
  // Loading a distant city must not build all nine reliefs in the
  // first frame, nor publish a partially stitched height field.
  const expected=Buffer.from(maps.at(-1)),start=maps.length;
  const destination={...at(3141,5926),ahead:true};
  for(const n of [0,3,6,9]){
    stream.update(destination);
    assert.equal([...stream.tiles.values()].filter(t=>t.relief).length,n);
    assert.equal(stream.demReady(),n===9);
    assert.equal(maps.length,start+Number(n===9));
  }
  assert(expected.equals(Buffer.from(maps.at(-1))));
  stream.reset();
  // A reversal can keep six slots, three of which have no relief yet.
  stream.update(destination);stream.update(destination);
  stream.update(at(3142,5926));await next();
  assert(stream.demReady()&&[...stream.tiles.values()].every(t=>t.relief));
  assert(expected.equals(Buffer.from(maps.at(-1))));
  assert.equal(requests.length,count);
  stream.reset();
  // Local file:// sidecars remain usable with networking disabled.
  ctx.location.protocol='file:';
  ctx.citySeeds={};
  ctx.atlasScript=async url=>{
    const key=url.match(/^terrain\/city\/(\d+\/\d+\/\d+)\.js$/)[1];
    ctx.citySeeds[key]=Buffer.from(key).toString('base64');
  };
  const kyiv=frame(50.4501,30.5234);
  stream.update(kyiv);await next();checkGrid(kyiv);
  assert.equal(requests.length,count);assert.equal(Object.keys(ctx.citySeeds).length,0);
  ctx.location.protocol='https:';

  // Only the top-left 128×128 area includes known heights. Repeat its last
  // column and row until the three adjacent parent images have arrived.
  hold=key=>key.startsWith('12/')&&key!=='12/1250/1500';
  stream.update(a);await next();
  assert.equal(pending.size,3);assert(stream.demReady());
  assert(Buffer.from(maps.at(-1)).equals(raster(a.left*64,a.top*64,192,127)));
  // The new centre is waiting on a different parent. The retained corner
  // must still render at its previous elevation in this very frame.
  stream.update(b);assert(stream.demReady());
  assert(Buffer.from(maps.at(-1)).equals(raster(b.left*64,b.top*64,192,63)));
  const before=maps.length;
  hold=key=>key==='12/1500/1750';
  stream.update(at(6003,7003));await next();
  assert.equal(pending.size,1);assert(!stream.demReady());assert.equal(maps.length,before);
  stream.reset();assert.equal(workers,0);assert(!stream.demReady());
  assert.equal(pending.size,0);

  await checkLanding(a,b);
  // Requests wrap at ±180°, but retained tiles keep their local window X.
  hold=()=>false;
  for(const x of [0,16383])for(const y of [6003,6004]){
    register(x,y);const f=at(x,y);
    stream.update(f);await next();checkGrid(f);
    for(const t of stream.tiles.values()){
      assert.equal(t.key,`14/${(t.x+16384)%16384}/${t.y}`);
      assert(t.x>=f.left&&t.x<f.left+3);
    }
  }
  for(const x of [0,16383]){
    const retained=[...stream.tiles.values()].filter(t=>t.x===0||t.x===16384||t.x===-1||t.x===16383);
    const previous=retained.map(t=>t.born);
    const f=at(x,6004);
    stream.update(f);
    assert(stream.demReady(),'crossing the date line retains the rendered height field');
    assert.equal(retained.length,6);
    retained.forEach((t,i)=>{
      assert.equal(stream.tiles.get(t.key),t,'keep resident geometry across the date line');
      assert.equal(t.born,previous[i]);
      assert(t.x>=f.left&&t.x<f.left+3);
    });
    await next();checkGrid(f);
  }
  stream.reset();
  assert(peak<=5);assert.equal(vectorPeak,3);assert.equal(maxJobs,1);
  // Measured terrain must meet a lower-resolution neighbour without a
  // vertical step, even where one measured corner meets three coarse tiles.
  const mixed=at(3003,4003);
  ctx.heightAt=()=>6/255;
  OffscreenCanvas.prototype.getImageData=()=>({data:Buffer.alloc(256*256*4,Buffer.from([128,100,0,255]))});
  const z=(x,y)=>maps.at(-1)[(y*192+x)*4+1]+maps.at(-1)[(y*192+x)*4+2]/256;
  const opaque=OffscreenCanvas.prototype.getImageData;
  OffscreenCanvas.prototype.getImageData=()=>({data:Buffer.alloc(256*256*4)});
  g.seeds.add('12/751/1001');
  stream.update(at(3005,4005));await next();
  assert(stream.demReady()&&stream.demFailed());
  assert.equal(z(96,96),150,'a blank parent must fall back to world relief');
  assert([...stream.tiles.values()].every(t=>t.relief&&t.grounded));
  stream.reset();
  g.seeds.delete('12/751/1001');
  OffscreenCanvas.prototype.getImageData=opaque;
  g.seeds.add('12/750/1000');
  stream.update(mixed);await next();
  for(let y=0;y<192;y++)for(let x=0;x<192;x++){
    const h=z(x,y);
    if(x<128&&y<128)assert.equal(h,100);
    if(x>=159||y>=159)assert.equal(h,150);
    if(x)assert(Math.abs(h-z(x-1,y))<2.5);
    if(y)assert(Math.abs(h-z(x,y-1))<2.5);
  }
  assert.equal(z(128,87),100);assert.equal(z(91,128),100);
  stream.reset();
  g.seeds.add('12/751/1000');g.seeds.add('12/750/1001');
  stream.update(mixed);await next();
  assert.equal(z(128,128),100);assert.equal(z(191,191),150);
  assert.equal(z(127,191),100);assert.equal(z(191,127),100);
  stream.reset();
  // The border sample is a spike. Do not copy it down a row, or erase
  // the original before late road/bridge masks can make the decision.
  const edge=Buffer.alloc(256*256*4,Buffer.from([128,100,0,255]));
  edge[(255+94*256)*4+1]=160;
  OffscreenCanvas.prototype.getImageData=()=>({data:edge});
  g.seeds.add('12/1000/1250');
  stream.update(at(4004,5002));await next();
  assert.equal(z(63,30),160);assert.equal(z(64,30),100);
  const transition=z(79,30);
  assert(transition>100&&transition<150);
  stream.update(at(4005,5002));await next();
  assert.equal(z(15,30),transition,'retained coarse tile keeps the measured join');
  stream.reset();

  // Pan diagonally into the last pending parent. Each axis climbs half a
  // metre per sample. Both measured edges span two children after the pan.
  OffscreenCanvas.prototype.getImageData=function(){
    const [,x,y]=this.key.split('/').map(Number),data=Buffer.alloc(256*256*4);
    const origin=100+128*(x-1251+y-1501);
    for(let j=0;j<256;j++)for(let i=0;i<256;i++)
      data.writeUInt32BE((32768+origin+(i+j)*.5)*65536+255,4*(j*256+i));
    return {data};
  };
  hold=key=>key==='12/1251/1501';
  const delayed='14/5004/6004',workerCount=()=>accepted.filter(key=>key===delayed).length;
  const finished=workerCount()+1;
  stream.update(a);await next();
  assert.equal(pending.size,1);
  // The vector for the southeast tile is decoded ahead of its own DEM.
  // The provisional edge in the height texture is only a seam, not a
  // platform for roads, trees and buildings. Keep the decoded mesh on pan.
  const tile=stream.tiles.get(delayed);
  assert.equal(workerCount(),finished);
  assert(!tile.born,'do not publish a mesh on a temporary neighbour profile');
  const stable=stream.tiles.get('14/5003/6003'),born=stable.born;
  assert(born,'other ready districts do not wait for all four parents');
  stream.update(b);assert(stream.demReady());
  await next();
  assert.equal(stream.tiles.get(delayed),tile);
  assert(!tile.born);
  assert.equal(workerCount(),finished,'recentring must retain decoded geometry');
  for(let i=64;i<192;i++){
    assert(Math.abs(z(64,i)-z(63,i))<=.5,'pending DEM must meet its west edge at row '+i);
    assert(Math.abs(z(i,64)-z(i,63))<=.5,'pending DEM must meet its north edge at column '+i);
  }
  [...pending].find(r=>hold(r.key)).release();await next();
  assert(tile.born,'publish the retained mesh as soon as its heights arrive');
  assert.equal(stable.born,born,'neighbour data must not restart a visible fade');
  assert.equal(workerCount(),finished);
  for(let y=0;y<192;y++)for(let x=0;x<192;x++)
    assert.equal(z(x,y),100+(x+y-128)*.5,'measured DEM replaces the entire temporary join');
  stream.reset();
  console.log('OK — city projection, 52 seeds, DEM seams, priority, cache, cancellation, offline mode');
}
test().catch(error=>{console.error(error);process.exitCode=1});
