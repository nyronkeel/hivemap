'use strict';
// Synthetic Terrarium replay, including the antimeridian and cancellation.
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(__dirname+'/../skyline.js','utf8');
const urls=[];
let active=0,peak=0,closed=0,ready=0,finish,signal;
async function fetchTile(url,options){
  urls.push(url);signal=options.signal;
  peak=Math.max(peak,++active);
  const [,z,x,y]=url.match(/terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/).map(Number);
  const h=y<2**(z-1)?300:100;
  return {ok:true,headers:{get:()=>0},blob:async()=>({h,x})};
}
const image=async blob=>({width:256,height:256,h:blob.h,close(){active--;closed++}});
class Canvas{
  getContext(){return this}
  drawImage(bitmap){this.h=bitmap.h}
  getImageData(){
    const data=new Uint8ClampedArray(256*256*4);
    for(let i=0;i<data.length;i+=4){data[i]=128+(this.h>>8);data[i+1]=this.h&255}
    return {data};
  }
}
const make=Function('fetch','OffscreenCanvas','createImageBitmap',src+'; return createSkyline')(fetchTile,Canvas,image);
const helper=make(()=>{ready++;finish()});
async function read(...args){
  const done=new Promise(resolve=>finish=resolve);
  assert.equal(helper.sample(...args),null);
  const timer=setTimeout(()=>assert.fail('profile timed out'),2000);
  await done;clearTimeout(timer);
  return helper.sample(...args);
}
(async()=>{
  assert.equal(helper.sample(0,0,100,false),null);
  assert.equal(helper.sample(85,10,100,true),null);
  helper.sample(47,11,120,true);
  const profile=await read(0,180,100,true);
  assert(profile instanceof Float32Array&&profile.length===512);
  assert(Math.abs(profile[0]-.1)<1e-5);
  assert.equal(profile[256],0);
  assert(profile.every(v=>Number.isFinite(v)&&v>=0&&v<=1));
  assert.equal(helper.sample(0,180,100,true),profile);
  assert.equal(urls.length,4);assert.equal(peak,1);assert.equal(closed,4);
  assert(urls.some(u=>u.includes('/9/511/'))&&urls.some(u=>u.includes('/9/0/')));
  const high=await read(0,180,380,true);
  assert.equal(urls.length,4);
  assert(high.every(v=>v===0));assert.notEqual(high,profile);
  helper.sample(12,44,0,true);
  helper.dispose();assert(signal.aborted);
  assert.equal(helper.sample(0,180,100,true),null);
  assert.equal(ready,2);
  console.log('OK — skyline slope, north/south, wrap, debounce, height, release');
})().catch(err=>{console.error(err);process.exitCode=1});
