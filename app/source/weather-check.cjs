'use strict';
// Deterministic: real local GRIB, synthetic transport, no internet requests.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8');
const GFS=Function(src('forecast')+';return Forecast')();
const file=fs.readFileSync(path.join(__dirname,'../terrain/base/weather.grib2'));
const bytes=file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
const hour=3600000, key=Date.UTC(2026,11,15,3), now=key+30*hour;
const original=GFS.cached(bytes);
assert.equal(original.time,key);
for(const name of ['low','mid','high','total','u','v'])assert.equal(original[name].length,720*361);

const create=Function(src('meteorology')+';return createMeteo')();
const projection=require('../projection.js');
const cloudWindField=Function(src('atmosphere')+';return cloudWindField')();
{
  // Alternating cloud rows reveal lines elongated by the ocean corridors.
  const bands=new Uint8Array(720*361*4),wind=new Uint8Array(720*361*2);
  for(let i=0;i<720*361;i++){
    bands[4*i+3]=Math.floor(i/720)%2*255;
    wind[2*i]=i%256;wind[2*i+1]=255-i%256;
  }
  const packed=cloudWindField({bands,wind},projection);
  for(let i=0;i<720*361;i++){
    const raw=Math.floor(i/720)%2*255;
    assert.equal(packed[4*i],i%256);
    assert.equal(packed[4*i+1],255-i%256);
    assert.equal(packed[4*i+3],raw);
    assert.equal(bands[4*i+3],raw);
    if(i<720*137||i>=720*360||i%720===0)assert.equal(packed[4*i+2],raw);
  }
  for(const x of [124,129,327,463])for(const y of [180,181]){
    assert(Math.abs(packed[4*(y*720+x)+2]-127.5)<3,'unfiltered corridor');
  }
  const reversed=cloudWindField({bands,wind},{...projection,gaps:[...projection.gaps].reverse()});
  assert(Buffer.from(packed.buffer).equals(reversed),'overlapping filters must be order independent');
}
// Serve the bundled six records through the range transport. Gaps emulate
// interleaved average fields in the NOAA index. Winds can use one request.
async function mirrors(field){
  const rows=[],parts=new Map();
  let pos=0,base=100;
  for(const name of ['LCDC:low cloud layer','MCDC:middle cloud layer','HCDC:high cloud layer',
                     'TCDC:entire atmosphere','UGRD:700 mb','VGRD:700 mb']){
    const stop=pos+file.readUInt32BE(pos+12);
    rows.push('1:'+base+':d=2026121500:'+name+':3 hour fcst:');
    parts.set(base,file.subarray(pos,stop));base+=stop-pos;pos=stop;
    if(name!=='UGRD:700 mb'){rows.push('2:'+base+':other');base+=75}
  }
  const index=Buffer.from(rows.join('\n'));
  let aws=0,google=0,split=0,canceled=0;
  const forecast=Function('fetch','Date',src('forecast')+';return Forecast')(async (url,options)=>{
    assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.redirect,'error');
    if(url.includes('amazonaws.com')){
      aws++;
      if(options.headers.Range){
        // Simulate an intermediary silently dropping our Range header.
        return {status:200,headers:{get:()=>200000000},body:{cancel(){canceled++}},
          arrayBuffer(){assert.fail('never download the entire file')}};
      }
    }else{
      assert.match(url,/^https:\/\/storage\.googleapis\.com\/storage\/v1\/b\/global-forecast-system\/o\//);
      assert(url.endsWith('?alt=media'));google++;
    }
    assert.match(decodeURIComponent(url),/gfs\.20261215\/00\/atmos\/gfs\.t00z\.pgrb2\.0p50\.f003/);
    let data=index;
    if(options.headers.Range){
      const [start,end]=options.headers.Range.slice(6).split('-').map(Number);
      data=parts.get(start);
      if(start+data.length<=end){data=Buffer.concat([data,parts.get(start+data.length)]);split++}
      assert.equal(data.length,end-start+1);
    }
    return new Response(data,{status:data===index?200:206,headers:{'Content-Length':String(data.length)}});
  },class extends Date{static now(){return now}});
  const grid=await forecast.fetchAt(key);
  assert.deepEqual(grid,field);assert.equal(canceled,2);assert.equal(split,1);
  assert.equal(aws,3);assert.equal(google,6);
  const controller=new AbortController();controller.abort();
  await assert.rejects(forecast.fetchAt(key,controller.signal),{name:'AbortError'});
  await assert.rejects(forecast.fetchAt(key+500*hour),/Outside/);
  assert.equal(aws,3);assert.equal(google,6);
}
async function timeline(field){
  const pending=new Map(),wake=async()=>{
    assert.equal(pending.size,1);
    const [fn,delay]=pending.entries().next().value;
    pending.delete(fn);assert.equal(delay,650);
    return fn();
  };
  const build=Function('location','setTimeout','clearTimeout','atlasEntries',src('meteorology')+';return createMeteo');
  const setup=(protocol,portable)=>build({protocol},(fn,delay)=>{pending.set(fn,delay);return fn},
    fn=>pending.delete(fn),portable)(()=>{});
  const requests=[];
  function live(time,signal){
    return new Promise((resolve,reject)=>requests.push({time,signal,resolve,reject}));
  }
  for(const m of [setup('file:'),setup('https:',()=>{})]){
    m.follow(now,1,true);await m.start(()=>field,live);
    assert.equal(pending.size,0);assert.equal(m.pack(),field);m.dispose();
  }
  const unavailable=setup('https:');
  let localReads=0;
  unavailable.follow(now,1,true);
  await unavailable.start(()=>{localReads++;return field},async()=>{throw Error('Both mirrors offline')});
  assert.equal(localReads,0,'do not prefetch a stale snapshot alongside online data');
  await wake();await unavailable.start();
  assert.equal(localReads,1);assert.equal(unavailable.pack(),field);
  assert(!unavailable.state().valid&&!unavailable.state().gfsLive);
  unavailable.dispose();assert.equal(pending.size,0);
  const m=setup('https:');
  m.follow(now,900,true);await m.start(()=>field,live);
  assert.equal(m.pack(),field);assert.equal(pending.size,0);
  m.follow(now,1,true);const old=wake();
  m.follow(now+3*hour);assert(requests[0].signal.aborted);
  requests[0].resolve({...field,time:now});await old;
  assert.equal(m.pack(),field);
  const current=wake();
  requests[1].resolve({...field,time:now+3*hour});await current;
  assert(m.state().gfsLive&&m.state().valid);
  assert.equal(m.cloudAt(5,20,now+3*hour).time,now+3*hour);
  m.follow(now+6*hour);const fail=wake();
  requests[2].reject(Error('Offline'));await fail;
  assert(!m.state().valid);assert.equal(m.pack().time,now+3*hour);
  m.follow(now+3*hour);assert.equal(pending.size,0);
  m.follow(now+6*hour);const cancel=wake();
  m.follow(now+6*hour,1,false);assert(requests[3].signal.aborted);
  requests[3].resolve({...field,time:now+6*hour});await cancel;
  assert.equal(m.pack(),field);assert(!m.state().gfsLive);
  m.dispose();assert.equal(pending.size,0);
}
(async()=>{
  let reads=0;
  const field=await GFS.cachedAsync(undefined,bytes);
  const m=create(()=>{});
  m.follow(key-2*hour);
  await m.start(()=>{reads++;return field});
  const simulation=m.pack();
  assert.equal(reads,0);
  assert.equal(m.cloudAt(50,27,now).time,null);
  m.follow(key);
  await m.start();
  assert.equal(reads,1);
  assert(m.state().valid);
  assert.equal(m.pack(),field);
  assert.equal(m.cloudAt(50,27,key).time,key);
  m.follow(key+3*hour);
  assert(!m.state().valid);
  assert.equal(m.pack(),field);
  m.follow(key+72*hour+1);
  assert.equal(m.pack(),simulation);
  assert.equal(m.cloudAt(50,27,key+73*hour).time,null);
  m.follow(key);assert.equal(reads,1);
  assert.equal(m.cloudAt(22,180,key).cloud,m.cloudAt(22,-180,key).cloud);
  m.dispose();
  await mirrors(field);await timeline(field);
  console.log('GFS OK · bounded ranges, mirror fallback, cancellation, timeline and offline simulation');
})().catch(err=>{console.error(err);process.exitCode=1});
