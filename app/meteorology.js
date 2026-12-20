'use strict';
const meteorologyText=typeof tr==="function"?tr:String;
// A repeatable weather field for the central disk when no observation or
// forecast is usable. Generate once, in the same byte layout as the shaders.
// Periodic longitude and a single value at each pole avoid projection seams.
function simulatedWeather(seed=0x48a31c75){
  const lattice=new Uint8Array(256*256);
  for(let i=0;i<lattice.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    lattice[i]=seed>>>24;
  }
  const smooth=t=>t*t*(3-2*t);
  function sample(u,v,size){
    const x=u*size,y=v*size,i=Math.floor(x),j=Math.floor(y);
    const a=smooth(x-i),b=smooth(y-j);
    const left=i&(size-1),right=(i+1)&(size-1),top=(j&255)<<8,bottom=((j+1)&255)<<8;
    return ((1-b)*((1-a)*lattice[top+left]+a*lattice[top+right])+
        b*((1-a)*lattice[bottom+left]+a*lattice[bottom+right]))/255;
  }
  const bands=new Uint8ClampedArray(720*361*4),wind=new Uint8Array(720*361*2);
  for(let y=0,k=0;y<=360;y++){
    const v=y/720,latitude=y*Math.PI/360;
    const cap=smooth(Math.min(1,Math.min(y,360-y)/12));
    const jet=14*Math.cos(latitude*6)*Math.sin(latitude);
    for(let x=0;x<720;x++,k++){
      const u=x/720,warp=sample(u,v,8)-.5;
      const a=u+.045*warp,b=v+.045*(sample(u,v+5,16)-.5);
      const field=.43*sample(a,b,16)+.28*sample(a,b,32)+.16*sample(a,b,64)
                 +.09*sample(a,b,128)+.04*sample(a,b,256);
      const cover=255*((1-cap)*.43+cap*smooth(Math.max(0,Math.min(1,(field-.34)*2.65))));
      bands[k*4]=cover*(.45+warp*.45);bands[k*4+1]=cover*.32;
      bands[k*4+2]=cover*(.28-warp*.3);bands[k*4+3]=cover;
      wind[2*k]=128+Math.round(jet+warp*12*cap);wind[2*k+1]=128+Math.round((field-.5)*18*cap);
    }
  }
  return {bands:new Uint8Array(bands.buffer),wind};
}

// One global field drives the map, the ground observer and street clouds.
// A location on the map never enters a network request.
function createMeteo(onChange){
  const hour=3600000,interval=3*hour,local=Date.UTC(2026,11,15,3);
  const slot=ms=>Math.round(ms/interval)*interval;
  const web=typeof location!=='undefined'&&/^https?:$/.test(location.protocol)&&typeof atlasEntries!=='function';
  const cache=new Map();
  let selected=Date.now(),simulation,saved,load,task,controller,disposed=false;
  let online=false,rate=0,remote,job,failed,delay,retry,reading=false;
  const fast=speed=>Math.abs(speed)>60;
  const data={forecast:null,valid:false,gfsLive:false,timeStatus:meteorologyText("Simulated clouds")};
  const covered=ms=>ms>=local-interval/2&&ms<=local+72*hour;
  function best(ms){
    let result=covered(ms)&&saved||null;
    if(online){
      for(const field of cache.values()){
        if(field.time<=ms+interval/2&&ms-field.time<=72*hour&&(!result||field.time>result.time))result=field;
      }
    }
    return result;
  }
  function publish(){
    const forecast=best(selected),valid=!!forecast&&slot(selected)===forecast.time;
    if(forecast===data.forecast&&valid===data.valid)return;
    data.forecast=forecast;data.valid=valid;data.gfsLive=!!forecast&&forecast!==saved;
    data.timeStatus=valid?meteorologyText("Cloud cover from the NOAA GFS model"):
      forecast?meteorologyText("Clouds from the previous forecast"):meteorologyText("Simulated clouds");
    onChange();
  }
  function stop(){
    clearTimeout(delay);clearTimeout(retry);
    job?.abort();job=null;
  }
  function readLocal(){
    if(!covered(selected)||!load||task||disposed)return;
    reading=true;controller=new AbortController();
    task=Promise.resolve().then(()=>load(controller.signal)).then(field=>{
      reading=false;
      if(!disposed){saved=field;publish()}
    },()=>{reading=false;if(!disposed&&slot(selected)===local)schedule()});
  }
  function schedule(){
    const key=slot(selected);
    if(disposed||!online||!remote||fast(rate)||job||cache.has(key)||failed===key||
       saved?.time===key||globalThis.document?.hidden)return;
    if(key===local&&reading)return;
    const active=job=new AbortController();
    // Let dragging the time control settle before requesting a new window.
    delay=setTimeout(async()=>{
      try{
        const field=await remote(key,active.signal);
        if(job!==active)return;
        if(field.time!==key)throw Error('Mismatched GFS timestamp');
        cache.set(key,field);
        if(cache.size>2)cache.delete(cache.keys().next().value);
        job=null;
      }catch{
        if(job!==active)return;
        job=null;failed=key;
        if(!best(selected))readLocal();
        // Avoid retrying every draw. Revisit only after a cooldown.
        retry=setTimeout(()=>{failed=null;schedule()},5*60000);
      }
      publish();
    },650);
  }
  function visibility(){
    if(globalThis.document?.hidden)stop();
    else{failed=null;schedule()}
  }
  function follow(ms,speed=0,enabled=online){
    if(disposed||!Number.isFinite(ms))return;
    const next=web&&!!enabled;
    const change=slot(ms)!==slot(selected)||next!==online||fast(speed)!==fast(rate);
    if(change){stop();failed=null}
    online=next;rate=speed;
    selected=ms;
    // Avoid paying for both a stale snapshot and the selected online
    // forecast. Prefer the snapshot for its own exact three-hour slot.
    if(!online||!remote||fast(rate)||slot(ms)===local)readLocal();
    publish();
    if(change)schedule();
  }
  function start(loader=signal=>Forecast.cachedAsync(signal),live){
    if(!load&&!disposed){
      load=loader;remote=live;
      if(web&&remote)globalThis.document?.addEventListener('visibilitychange',visibility);
      follow(selected,rate);
      schedule();
    }
    return task;
  }
  // The relief worker can supply this before the first WebGL frame. Canvas
  // and browsers that block workers use exactly the same generator on demand.
  function prime(field){
    if(!disposed&&!simulation&&field?.bands?.length===720*361*4&&field.wind?.length===720*361*2){
      simulation=field;
    }
  }
  const simulated=()=>simulation??=simulatedWeather();
  // Ground view samples the displayed weather field without starting any
  // global requests. Do not treat this estimate as a surface observation.
  function cloudAt(lat,lon,ms){
    const f=ms===selected?data.forecast:best(ms);
    const k=720*Math.max(0,Math.min(360,Math.round((90-lat)*2)))+((Math.round(lon*2)%720+720)%720);
    const model=f||simulated();
    const u=model.wind[2*k]-128,v=model.wind[2*k+1]-128;
    return {cloud:100*(model.bands[4*k+3]/255),wind:Math.hypot(u,v),
      direction:Math.atan2(-u,-v)*180/Math.PI,time:f?.time??null};
  }
  const pack=()=>data.forecast||simulated();
  function dispose(){
    disposed=true;controller?.abort();stop();cache.clear();
    if(web&&remote)globalThis.document?.removeEventListener('visibilitychange',visibility);
    saved=simulation=data.forecast=null;
  }
  return {start,follow,state:()=>({...data}),prime,pack,cloudAt,dispose};
}
