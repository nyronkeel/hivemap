'use strict';
// Synthetic local relief, including the antimeridian and cancellation.
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(__dirname+'/../skyline.js','utf8');
let ready=0,finish,reads=0,west=false,east=false;
const Carto=require('../projection.js');
function heightAt(x,y,lat,lon){
  reads++;
  assert(Number.isFinite(x+y));
  assert(lon>=-180&&lon<180);
  west||=lon<-179;east||=lon>179;
  // A 200 m step north of a 225 m plateau.
  return (lat>0?17:9)/255;
}
let loading=false;
const make=Function('heightAt','Carto','dem',src+'; return createSkyline')(heightAt,Carto,{loading:()=>loading});
const helper=make(()=>{ready++;finish()});
async function read(...args){
  const done=new Promise(resolve=>finish=resolve);
  assert.equal(helper.sample(...args),null);
  const timer=setTimeout(()=>assert.fail('profile timed out'),2000);
  await done;clearTimeout(timer);
  return helper.sample(...args);
}
(async()=>{
  assert.equal(helper.sample(85,10,100),null);
  helper.sample(47,11,120);
  const profile=await read(0,180,32);
  assert(profile instanceof Float32Array&&profile.length===512);
  assert(Math.abs(profile[0]-(200-32)/2000)<1e-5);
  assert.equal(profile[256],0);
  assert(profile.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
  assert.equal(helper.sample(0,-180,32),profile);
  assert(east&&west&&reads<=8192);
  // Climb and pan through the date line, faster than the first-load delay.
  const next=new Promise(resolve=>finish=resolve),before=reads;
  for(let i=1;i<=12;i++){
    const line=helper.sample(0,-180+i*.00001,32+i);
    assert(line instanceof Float32Array,'missing ridge during climb at step '+i);
  }
  const deadline=setTimeout(()=>assert.fail('moving skyline starved'),1500);
  await next;clearTimeout(deadline);
  assert.equal(reads,before,'reuse the bearing grid during the climb');
  const latest=new Promise(resolve=>finish=resolve);
  let last=helper.sample(0,-179.99988,44);
  assert(last[0]<profile[0]&&helper.changing());
  const settle=setTimeout(()=>assert.fail('final pose timed out'),1500);
  await latest;clearTimeout(settle);
  for(let i=0;i<6;i++){
    const line=helper.sample(0,-179.99988,44);
    assert(line[0]<last[0]);
    last=line;
  }
  assert(Math.abs(last[0]-(200-44)/2000)<1e-5);
  assert(!helper.changing()&&helper.sample(0,-179.99988,44)===last);
  assert.equal(reads,before);
  const old=reads,high=await read(0,180,380);
  assert.equal(reads,old);
  assert(high.every(v=>v===0));assert.notEqual(high,profile);
  loading=true;
  assert.equal(helper.sample(0,180,380),null,'discard the coarse profile as the local DEM arrives');
  loading=false;
  const flat=await read(-1,180,1.8);
  assert(flat.every(v=>v===0),'no elevated curtain above a flat plateau');
  helper.sample(12,44,0);
  helper.dispose();
  assert.equal(helper.sample(0,180,100),null);
  assert.equal(ready,5);
  console.log('OK — local skyline slope, north/south, wrap, continuous climb, settling, height, release');
})().catch(err=>{console.error(err);process.exitCode=1});
