'use strict';
// Offline fixtures with a controllable delay and intentionally out-of-order results.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../local-weather.js'),'utf8');
const DAY=86400000,HOUR=3600000,today=Date.UTC(2026,11,15),jobs=new Map(),calls=[];
let now=today+HOUR,id=0,changes=0;
function later(fn,delay){jobs.set(++id,{at:now+delay,fn});return id}
async function step(delay){
  const end=now+delay;
  for(;;){
    const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>end)break;
    jobs.delete(next[0]);now=next[1].at;next[1].fn();
  }
  now=end;
  await Promise.resolve();await Promise.resolve();
}
const fakeFetch=(url,options)=>new Promise((resolve,reject)=>{
  const query=new URL(url);
  const call={query,options,complete:(hourly,status=200)=>resolve({status,ok:status===200,json:async()=>({hourly})})};
  options.signal.addEventListener('abort',()=>reject(Error('abort')));
  calls.push(call);
});
const LocalWeather=Function('fetch','setTimeout','clearTimeout','Date',source+'\nreturn LocalWeather;')(
  fakeFetch,later,i=>jobs.delete(i),class extends Date{static now(){return now}});
const wx=LocalWeather.create(()=>changes++);
const hourData=t=>({time:[t/1000+3600,t/1000,t/1000+7200],cloud_cover:[8,34,null],
 temperature_2m:[-1.2,-2.5,0],wind_speed_10m:[1.5,0,0],wind_direction_10m:[357,0,0],
 precipitation:[0.2,0,0],weather_code:[71,1,0],surface_pressure:[988,1000,1010]});
async function test(){
  const sample=(t,lat=52.52,on=true)=>wx.sample(lat,13.41,t,on);
  assert.equal(sample(today,52,false).status,'offline');
  for(const bad of [NaN,Infinity,today+16*DAY,Date.UTC(1939,11,31)]){
    assert.equal(sample(bad).status,'unavailable');
  }
  assert.equal(sample(today,90.1).status,'unavailable');
  assert.equal(sample(today+15*DAY).status,'loading');
  await step(300);
  for(let n=0;n<20;n++)sample(today,52+n/100);
  sample(today);
  await step(449);assert.equal(calls.length,0);
  await step(1);assert.equal(calls.length,1);
  const q=calls[0].query;
  assert.equal(q.pathname,'/v1/forecast');
  assert.equal(q.searchParams.get('wind_speed_unit'),'ms');
  assert.equal(q.searchParams.get('start_date'),'2026-12-15');
  assert.equal(q.searchParams.get('end_date'),'2026-12-15');
  assert.equal(q.searchParams.get('latitude'),'52.52');
  assert.equal(q.searchParams.get('timezone'),'GMT');
  assert.equal(calls[0].options.credentials,'omit');
  calls[0].complete(hourData(today));
  await step(0);assert.equal(changes,1);
  assert.deepEqual(sample(today+HOUR*1.9),{
    status:'ready',source:'Forecast',time:today+HOUR,cloud:8,temp:-1.2,wind:1.5,direction:357,
    precip:.2,code:71,pressure:988});
  assert.equal(sample(today).wind,0);
  assert.equal(sample(today+HOUR*2).status,'unavailable');
  assert.equal(sample(today+HOUR*3).status,'unavailable');
  const past=Date.UTC(1940,0,1);
  sample(past);
  await step(1100);assert.equal(calls[1].query.pathname,'/v1/archive');
  calls[1].complete(hourData(past));await step(0);
  assert.equal(sample(past).time,past);assert.equal(sample(past).source,'Archive');
  assert.equal(sample(today).cloud,34);assert.equal(calls.length,2);
  sample(today+DAY);await step(1100);
  sample(today+DAY*2);assert.equal(calls[2].options.signal.aborted,true);
  await step(1100);assert.equal(changes,2);
  calls[3].complete(null,503);await step(0);
  for(let i=0;i<30;i++)assert.equal(sample(today+DAY*2).status,'error');
  await step(16000);assert.equal(calls.length,4);
  wx.retry();await step(450);
  calls[4].complete(hourData(today+DAY*2));await step(0);
  assert.equal(sample(today+DAY*2).status,'ready');
  sample(today+DAY*3);await step(1100);await step(12000);
  assert.equal(sample(today+DAY*3).status,'error');
  sample(today+DAY*4);await step(1100);sample(today+DAY*4,52.52,false);
  assert.equal(calls.at(-1).options.signal.aborted,true);
  sample(today+DAY*5);wx.dispose();await step(13000);
  assert.equal(jobs.size,0);assert.equal(calls.length,7);
  assert.equal(sample(today).status,'offline');
  console.log('Local weather OK · UTC, ranges, timing, cancellation, cache, errors, retry, disposal');
}
test().catch(err=>{console.error(err);process.exitCode=1});
