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
  return (lat>0?300:100)/20800;
}
const make=Function('heightAt','Carto',src+'; return createSkyline')(heightAt,Carto);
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
  const profile=await read(0,180,100);
  assert(profile instanceof Float32Array&&profile.length===512);
  assert(Math.abs(profile[0]-.1)<1e-5);
  assert.equal(profile[256],0);
  assert(profile.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
  assert.equal(helper.sample(0,-180,100),profile);
  assert(east&&west&&reads<=8192);
  const old=reads,high=await read(0,180,380);
  assert.equal(reads,old);
  assert(high.every(v=>v===0));assert.notEqual(high,profile);
  helper.sample(12,44,0);
  helper.dispose();
  assert.equal(helper.sample(0,180,100),null);
  assert.equal(ready,2);
  console.log('OK — local skyline slope, north/south, wrap, debounce, height, release');
})().catch(err=>{console.error(err);process.exitCode=1});
