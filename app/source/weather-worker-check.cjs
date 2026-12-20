'use strict';
// Exercise the real Blob worker source and transferable buffers without
// network requests. Only the browser's Worker plumbing is adapted to Node.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {resolveObjectURL}=require('node:buffer'),{Worker}=require('node:worker_threads');
const {createHash}=require('node:crypto');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'forecast.js'),'utf8');
const file=fs.readFileSync(path.join(root,'terrain/base/weather.grib2'));
const bytes=file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
const valid=Date.UTC(2026,11,15,3);
const exits=[];
let active=0,transfers=0;
class Background {
  constructor(url){
    const blob=resolveObjectURL(url);
    this.worker=new Worker(`
      const {workerData,parentPort}=require('node:worker_threads');
      globalThis.self=globalThis;
      self.postMessage=(data,transfer)=>{
        parentPort.postMessage(data,transfer);
        if(transfer)parentPort.postMessage({detached:transfer.every(b=>b.byteLength===0)});
      };
      workerData.text().then(text=>{
        Function(text)();
        parentPort.on('message',data=>self.onmessage({data}));
      });
    `,{eval:true,workerData:blob,resourceLimits:{maxOldGenerationSizeMb:32}});
    active++;
    this.worker.on('error',error=>{throw error});
    this.worker.on('message',data=>{
      if('detached' in data){
        assert(data.detached);
        transfers++;
        this.onmessage({data:this.result});
      }else if(data.error)this.onmessage({data});
      else this.result=data;
    });
  }
  postMessage(data){this.worker.postMessage(data)}
  terminate(){active--;exits.push(this.worker.terminate())}
}
const records=[];
for(let pos=0;pos<file.length;){
  const end=pos+file.readUInt32BE(pos+12);
  records.push(file.toString('base64',pos,end));pos=end;
}
function service(worker,weatherSnapshot){
  return Function('Worker','fetch','globalThis',source+';return Forecast')(
    worker,()=>assert.fail('External weather transport'),{weatherSnapshot});
}
function verify(out){
  assert.equal(out.time,valid);
  assert.equal(out.bands.byteLength+out.wind.byteLength,720*361*6);
  // Hash of the original Float32 → RGBA8/RG8 pipeline for the bundled run.
  const digest=createHash('sha256').update(out.bands).update(out.wind).digest('hex');
  assert.equal(digest,'95db91d4d6a751135778ae195dd4134163ab6fe16700e12feedba720a59e070b');
  assert.equal(active,0);
}
// Exercise the actual relief worker with tiny stand-ins for its unrelated
// terrain tables. If the weather module is absent it still produces terrain.
const prepare=Function('Worker','meteo','simulatedWeather',`
  let ridgeData,iceField;
  const OUTER_RATIO=.25,clamp=x=>x,ease01=x=>x;
  function randomSeries(){}
  function makeRidges(){return new Uint8Array(1)}
  function ridgesAt(){}
  function makeGlacier(){return new Uint8Array(1)}
  function noiseVolume(){return new Uint8Array(2)}
  function createProjection(){return {textureFields(){return {offsets:new Uint8Array(2),encoded:new Uint8Array(3)}}}}
  const Carto=createProjection();
  ${fs.readFileSync(path.join(root,'precompute.js'),'utf8')}
  return prepareFields();
`);
async function test(){
  // The standalone HTML uses a proxy that cannot itself cross a worker boundary.
  const forecast=service(Background,new Proxy(records,{})),start=performance.now();
  const pending=forecast.cachedAsync();
  const sent=performance.now();
  let responding=false;
  setImmediate(()=>{responding=true});
  verify(await pending);
  const finished=performance.now();
  assert(responding);
  const local=await forecast.cachedAsync(undefined,bytes);
  verify(local);
  assert.deepEqual(await service(undefined).cachedAsync(undefined,bytes),local);
  assert.equal(transfers,2);
  const controller=new AbortController();
  const interrupted=forecast.cachedAsync(controller.signal);
  controller.abort();
  await assert.rejects(interrupted,{name:'AbortError'});
  assert.equal(active,0);
  await assert.rejects(forecast.cachedAsync(controller.signal),{name:'AbortError'});
  await assert.rejects(service(Background).cachedAsync(),/NOAA GFS/);
  await assert.rejects(service(Background,records.slice(0,4)).cachedAsync(),/NOAA GFS/);
  await assert.rejects(forecast.cachedAsync(undefined,bytes.slice(0,12)),/NOAA GFS/);
  await assert.rejects(forecast.cachedAsync(undefined,bytes.slice(0,-1)),/NOAA GFS/);
  const bad=bytes.slice(0);
  new Uint8Array(bad)[0]=0;
  await assert.rejects(forecast.cachedAsync(undefined,bad),/NOAA GFS/);
  assert.equal(active,0);
  verify(await service(class{constructor(){throw Error('worker blocked')}}).cachedAsync(undefined,bytes));
  assert.equal(transfers,2);
  const generator=Function(fs.readFileSync(path.join(root,'meteorology.js'),'utf8')+';return simulatedWeather')();
  let primed;
  const weather={prime:field=>{primed=field}};
  assert.equal((await prepare(undefined,weather,generator)).encoded.length,3);
  assert.equal(primed,undefined);
  assert.equal((await prepare(Background)).weather,null);
  assert.equal((await prepare(Background,weather,generator)).weather,primed);
  assert.equal(primed.bands.length,720*361*4);
  assert.equal(primed.wind.length,720*361*2);
  assert.equal(transfers,4);
  assert.equal(active,0);
  await Promise.all(exits);
  console.log('GFS OK · 6 offline fields, cancellation, fallback, byte-exact, prewarm ·',
    'dispatch',Math.round(sent-start),'ms, ready',Math.round(finished-start),'ms');
}
test().catch(error=>{console.error(error);process.exitCode=1});
