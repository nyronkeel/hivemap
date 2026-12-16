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
let active=0,transfers=0,requests=0;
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
const labels=['LCDC:low cloud layer','MCDC:middle cloud layer','HCDC:high cloud layer',
  'TCDC:entire atmosphere','UGRD:700 mb','VGRD:700 mb'];
let pos=0;
const index=labels.map((key,i)=>{
  const line=(i+1)+':'+pos+':d=2026121500:'+key+':3 hour fcst:';
  pos+=file.readUInt32BE(pos+12);
  return line;
}).concat('7:'+file.length+':').join('\n');
async function localTransport(url,{headers}){
  requests++;
  let packet=index,status=200;
  if(!url.endsWith('.idx')){
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(headers.Range);
    packet=file.subarray(+a,+b+1);
    status=206;
  }
  return new Response(packet,{status,headers:{'content-length':String(packet.length)}});
}
function service(worker){
  return Function('Worker','fetch','Date',source+';return Forecast')(
    worker,localTransport,class extends Date{static now(){return valid+3600000}});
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
  const forecast=service(Background),start=performance.now();
  const pending=forecast.cachedAsync();
  const sent=performance.now();
  let responding=false;
  setImmediate(()=>{responding=true});
  verify(await pending);
  const finished=performance.now();
  assert(responding);
  verify(await forecast.cachedAsync(undefined,bytes));
  verify(await forecast.fetchAt(valid));
  assert.equal(requests,7);
  assert.equal(transfers,3);
  const controller=new AbortController();
  const interrupted=forecast.cachedAsync(controller.signal);
  controller.abort();
  await assert.rejects(interrupted,{name:'AbortError'});
  assert.equal(active,0);
  await assert.rejects(forecast.cachedAsync(controller.signal),{name:'AbortError'});
  await assert.rejects(forecast.cachedAsync(undefined,bytes.slice(0,-1)),/NOAA GFS/);
  const bad=bytes.slice(0);
  new Uint8Array(bad)[0]=0;
  await assert.rejects(forecast.cachedAsync(undefined,bad),/NOAA GFS/);
  assert.equal(active,0);
  verify(await service(class{constructor(){throw Error('worker blocked')}}).cachedAsync(undefined,bytes));
  assert.equal(transfers,3);
  const generator=Function(fs.readFileSync(path.join(root,'meteorology.js'),'utf8')+';return simulatedWeather')();
  let primed;
  const weather={prime:field=>{primed=field}};
  assert.equal((await prepare(undefined,weather,generator)).encoded.length,3);
  assert.equal(primed,undefined);
  assert.equal((await prepare(Background)).weather,null);
  assert.equal((await prepare(Background,weather,generator)).weather,primed);
  assert.equal(primed.bands.length,720*361*4);
  assert.equal(primed.wind.length,720*361*2);
  assert.equal(transfers,5);
  assert.equal(active,0);
  await Promise.all(exits);
  console.log('GFS OK · embedded, binary, 6 ranges, cancellation, fallback, byte-exact, prewarm ·',
    'dispatch',Math.round(sent-start),'ms, ready',Math.round(finished-start),'ms');
}
test().catch(error=>{console.error(error);process.exitCode=1});
