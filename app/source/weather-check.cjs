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
let local;
assert.equal(GFS.cycle(key,now),key-3*hour);
assert.equal(GFS.cycle(key+3*hour,now),key-3*hour);
assert.equal(GFS.cycle(Date.UTC(2021,2,22,12),now),null);
assert.equal(GFS.cycle(Date.UTC(2021,2,22,15),now),Date.UTC(2021,2,22,12));
assert.equal(GFS.cycle(now+381*hour,now),now-3*hour);
assert.equal(GFS.cycle(now+384*hour,now),null);
let timer=0,queue=new Map(),listener,calls=[],late;
const browser={
  OBSERVED:'embedded',Image:class{naturalWidth=512;naturalHeight=256;async decode(){assert.equal(this.src,'embedded')}},
  innerWidth:920,navigator:{},location:{search:''},
  document:{hidden:false,addEventListener:(_,fn)=>listener=fn,removeEventListener:()=>listener=null},
  setTimeout:(fn,delay)=>{queue.set(++timer,{fn,delay});return timer},
  clearTimeout:id=>queue.delete(id),Date:class extends Date{static now(){return now}},
  Forecast:{cycle:t=>GFS.cycle(t,now),cachedAsync:async()=>local,async fetchAt(time,signal){
    calls.push({time,signal});
    if(time===key+12*hour)await new Promise(r=>late=r);
    return {...local,time};
  }},
  fetch:()=>{throw Error('Satellite should not load for these dates')}
};
const create=Function(...Object.keys(browser),src('meteorology')+';return createMeteo')(...Object.values(browser));
function fire(){
  assert.equal(queue.size,1);
  const [id,{fn,delay}]=[...queue][0];
  assert.equal(delay,850);queue.delete(id);return fn();
}
(async()=>{
  local=await GFS.cachedAsync(undefined,bytes);
  const m=create(()=>{}),state=m.state;
  m.follow(key);m.start(false);await fire();
  assert(state().valid&&!state().sat);
  assert.equal(m.pack().bands.length,720*361*4);
  assert.equal(m.pack(),local);
  assert.equal(m.pack().wind.length,720*361*2);
  m.follow(key+6*hour);assert(!state().valid);assert(!queue.size);
  m.auto(true);
  for(let n=1;n<4;n++)m.follow(key+n*3*hour);
  await fire();assert.equal(calls.length,1);assert.equal(calls[0].time,key+9*hour);
  m.follow(key+12*hour);const job=fire();m.follow(key+9*hour);
  assert(calls[1].signal.aborted);late();await job;
  assert.equal(state().forecast.time,key+9*hour);assert(!queue.size);
  m.follow(key+6*hour,900);assert(!queue.size);assert(!state().valid);
  m.follow(key+6*hour,0);browser.document.hidden=true;listener();assert(!queue.size);
  browser.document.hidden=false;listener();await fire();
  assert(state().valid);assert.equal(calls.length,3);
  m.follow(key+15*hour,900);assert.equal(state().forecast.time,key+9*hour);
  m.follow(Date.UTC(1910,1,1));assert(!queue.size&&!state().valid&&state().detail.includes('outside GFS range'));
  assert.equal(state().forecast,null);
  assert.equal(state().timeStatus,'Simulated clouds');
  m.dispose();assert(!listener&&!queue.size);
  const offline=create(()=>{});
  offline.follow(key+6*hour);offline.start(false);
  const sim=offline.pack();
  assert.equal(sim.bands.length,720*361*4);assert.equal(sim.wind.length,720*361*2);
  const primed=create(()=>{});
  primed.prime(null);primed.prime({bands:[]});primed.prime(sim);primed.prime(local);
  assert.equal(primed.pack(),sim);
  const cover=(x,y)=>sim.bands[4*(x+y*720)+3];
  for(const y of [0,360])for(let x=1;x<720;x++)assert.equal(cover(x,y),cover(0,y));
  assert(new Set(Array.from({length:720},(_,i)=>cover(i,180))).size>25);
  await fire();
  const previous=()=>{assert.equal(offline.state().forecast,local);assert(!offline.state().valid)};
  previous();assert(!offline.state().sat);assert.equal(calls.length,3);
  const sample=offline.cloudAt(0,0,key+6*hour);
  assert(Math.abs(sample.cloud-original.total[180*720]*100)<=50/255);
  assert(Math.abs(sample.wind-Math.hypot(original.u[180*720],original.v[180*720]))<=Math.SQRT1_2);
  offline.follow(key+72*hour);previous();
  offline.follow(key+72*hour+1);assert.equal(offline.state().forecast,null);
  assert.equal(offline.pack(),sim);
  assert.deepEqual(offline.cloudAt(12,180,key-hour*4),offline.cloudAt(12,-180,key-hour*4));
  assert.equal(offline.cloudAt(12,180,key-hour*4).time,null);
  offline.follow(key+72*hour);previous();
  offline.follow(key);assert(offline.state().valid&&!queue.size);
  offline.follow(key+hour);await fire();assert(offline.state().sat);
  offline.follow(key+6*hour);previous();assert(!offline.state().sat);
  const success=browser.Forecast.fetchAt;
  let attempts=0;
  browser.Forecast.fetchAt=async t=>{attempts++;assert.equal(t,key+6*hour);throw Error('offline')};
  await offline.refresh();previous();assert(offline.state().error);assert.equal(attempts,1);
  browser.Forecast.fetchAt=async()=>({...local,time:key+9*hour});
  await offline.refresh();previous();assert(offline.state().error);
  browser.Forecast.fetchAt=success;
  await offline.refresh();assert(offline.state().valid&&!offline.state().error);
  assert.equal(offline.state().forecast.time,key+6*hour);
  offline.follow(key+3*hour);previous();
  offline.follow(key+9*hour);assert.equal(offline.state().forecast.time,key+6*hour);
  offline.dispose();assert(!listener&&!queue.size);primed.dispose();
  console.log('OK — GFS, cache, offline, 72 h limit, simulated field, ground, recovery, cancellation');
})().catch(err=>{console.error(err);process.exitCode=1});
