'use strict';
const meteorologyText=typeof tr==="function"?tr:String;
// A repeatable weather field for the central disk when no observation or
// forecast is usable. Generate once, in the same byte layout as the shaders.
// Periodic longitude and a single value at each pole avoid projection seams.
function simulatedWeather(seed=Math.floor(Math.random()*4294967296)){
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

// Satellite rendering from https://clouds.matteason.co.uk/ and NOAA GFS.
// satTime is the modification or retrieval time. The JPEG doesn't give a single observation
// time for every cloud in the world. forecast.time is the model validity time.
function createMeteo(onChange){
  const source='https://clouds.matteason.co.uk/images/4096x2048/clouds.jpg';
  const interval=3*3600000, localTime=Date.UTC(2026,11,15,4,34,25);
  const small=innerWidth<700 || navigator.deviceMemory<=4 || navigator.hardwareConcurrency<=4 ||
    navigator.connection?.saveData || location.search.includes('canvas=1');
  const width=small?2048:4096;
  const slot=ms=>Math.round(ms/interval)*interval;
  const localSlot=Date.UTC(2026,11,15,3);
  const maxAge=72*3600000;
  let simulation;
  const cache=new Map(); // At most two 1.49 MiB packed forecasts, shared with the renderer.
  const data={sat:null,satTime:0,forecast:null,busy:false,satLive:false,gfsLive:false,error:'',
    valid:false,timeStatus:meteorologyText("Preparing weather data")};
  let enabled=true,started=false,disposed=false,fast=false,manual=false;
  let timer=0,action=null,readLocal;
  let selected=Date.now(),target=slot(selected);
  const available=()=>typeof Forecast!=='undefined'&&Forecast.cycle(target)!==null;
  const near=stamp=>Math.abs(selected-stamp)<=interval/2;
  // Only an exact slot satisfies a request. A previous grid is for display
  // while loading or offline, and must never suppress a fresh request.
  const empty={forecast:null,gfsLive:false};
  function bestField(ms=selected,key=target){
    if(cache.has(key))return cache.get(key);
    let best;
    for(const entry of cache.values()){
      const t=entry.forecast.time;
      if(t<key&&ms-t<=maxAge&&(!best||t>best.forecast.time))best=entry;
    }
    return best||empty;
  }
  const needsLocal=()=>target>=localSlot&&selected-localSlot<=maxAge&&
    (!data.forecast||data.forecast.time<localSlot);
  const needsImage=()=>target===localSlot&&near(localTime)&&!data.sat;
  function publish(changes){
    if(disposed)return;
    const old=data.sat;
    Object.assign(data,changes);
    data.valid=!!data.forecast&&data.forecast.time===target;
    data.canRefresh=started&&available();
    data.timeStatus=data.valid?(data.sat?meteorologyText("Image and GFS model"):meteorologyText("Cloud cover from the NOAA GFS model")):
      data.forecast?meteorologyText("Clouds from the previous forecast"):meteorologyText("Simulated clouds");
    data.detail=data.busy?meteorologyText("Updating data…"):data.valid?'':!started?meteorologyText("Preparing weather data"):
      typeof Forecast==='undefined'?meteorologyText("Weather module unavailable"):
      !available()?meteorologyText("Date outside GFS range"):
      fast?meteorologyText("Slow down or pause time to load clouds"):
      !enabled?meteorologyText("Auto-refresh off"):
      data.error?'':meteorologyText("Waiting for GFS data");
    onChange();
    if(old&&old!==data.sat)old.close?.();
  }
  function remember(f,live){
    cache.delete(f.time);cache.set(f.time,{forecast:f,gfsLive:live});
    if(cache.size>2)cache.delete(cache.keys().next().value);
    publish(cache.get(f.time));
  }
  async function decode(blob,uri){
    if(typeof createImageBitmap==='function' && blob){
      try{
        return await createImageBitmap(blob,{resizeWidth:width,resizeHeight:width/2,resizeQuality:'medium'});
      }catch{ /* Older file viewers support HTMLImageElement only. */ }
    }
    const image=new Image(), url=uri || URL.createObjectURL(blob);
    image.decoding='async';
    try{
      image.src=url;
      await image.decode();
      if(image.naturalWidth!==image.naturalHeight*2)throw Error(meteorologyText("Image size"));
      if(image.naturalWidth>width){
        const c=document.createElement('canvas');
        c.width=width;c.height=width/2;
        try{
          c.getContext('2d').drawImage(image,0,0,width,width/2);
          image.src=c.toDataURL('image/jpeg',.94);
          await image.decode();
        }finally{c.width=c.height=1}
      }
      return image;
    }finally{if(!uri)URL.revokeObjectURL(url)}
  }
  async function getSatellite(signal){
    const controller=new AbortController(), abort=()=>controller.abort();
    signal.addEventListener('abort',abort,{once:true});
    const timeout=setTimeout(abort,18000);
    try{
      const res=await fetch(source,{signal:controller.signal,credentials:'omit'});
      if(!res.ok || !/^image\/jpeg/i.test(res.headers.get('content-type')) ||
         Number(res.headers.get('content-length'))>6000000){
        await res.body?.cancel();
        throw Error(meteorologyText("Satellite map"));
      }
      const modified=Date.parse(res.headers.get('last-modified'));
      return {sat:await decode(await res.blob()),satTime:modified||Date.now()};
    }finally{
      clearTimeout(timeout);
      signal.removeEventListener('abort',abort);
    }
  }
  async function update(job){
    const signal=job.controller.signal, key=target;
    const current=()=>!disposed&&job===action&&!signal.aborted&&key===target;
    const errors=[];
    publish({busy:true,error:''});
    try{
      if(needsLocal()){
        try{
          const field=await readLocal(signal);
          if(!current())return;
          if(field.time!==localSlot)throw Error(meteorologyText("Forecast period"));
          if(needsLocal())remember(field,false);
        }catch{if(!data.valid)errors.push(meteorologyText("Saved forecast"))}
      }
      if(current()&&data.valid&&needsImage()){
        try{
          let blob;
          if(typeof createImageBitmap==='function'){
            try{blob=await (await fetch(OBSERVED,{signal})).blob()}catch{}
          }
          if(!current())return;
          const sat=await decode(blob,OBSERVED);
          if(current()&&near(localTime))publish({sat,satTime:localTime,satLive:false});
          else sat.close?.();
        }catch{ /* The GFS field also works without the satellite image. */ }
      }
      if(!current()||!job.online)return;
      if(job.force||!data.valid||!data.gfsLive){
        try{
          const field=await Forecast.fetchAt(key,signal);
          if(!current())return;
          if(field.time!==key)throw Error(meteorologyText("Forecast period"));
          remember(field,true);
          errors.length=0;
        }catch{errors.push(meteorologyText("GFS forecast"))}
      }
      if(current()&&data.valid&&near(Date.now())&&(job.force||!data.satLive)){
        try{
          const image=await getSatellite(signal);
          if(current()&&near(image.satTime))publish({...image,satLive:true});
          else image.sat.close?.();
        }catch{errors.push(meteorologyText("Satellite image"))}
      }
    }finally{
      if(current()){
        action=null;
        publish({busy:false,error:errors.length?errors.join((" "+meteorologyText("and")+" "))+(" "+meteorologyText("· failed to load")):''});
        // Only recent/future dates can gain a newer model run.
        if(enabled&&!fast&&target>=Date.now()-interval)schedule(interval,true);
      }
    }
  }
  function cancel(){
    clearTimeout(timer);
    action?.controller.abort();
    action=null;
  }
  function schedule(delay=850,force=false){
    clearTimeout(timer);
    if(!started||disposed||document.hidden||action||!available())return;
    if(!manual&&(fast||!enabled)&&!needsLocal()&&!needsImage())return;
    if(!manual&&!force&&data.valid&&data.gfsLive&&!needsImage()){
      if(target>=Date.now()-interval)schedule(interval,true);
      return;
    }
    const launch=()=>{
      if(disposed||document.hidden||action)return;
      const job=action={controller:new AbortController(),manual,online:manual||(enabled&&!fast),force:manual||force};
      manual=false;
      job.promise=update(job);
      return job.promise;
    };
    if(delay)timer=setTimeout(launch,delay);
    else return launch();
  }
  function follow(ms,speed=0){
    if(disposed||!Number.isFinite(ms))return;
    const previous=selected;
    selected=ms;
    const key=slot(ms),skip=Math.abs(speed)>300;
    if(key===target&&skip===fast){
      // The three-hour slot can span the 72 h limit in either direction.
      if(!data.valid&&(previous>key)!==(ms>key)){
        const best=bestField();
        if(best.forecast!==data.forecast)publish(best);
        if(needsLocal())schedule();
      }
      if(data.sat&&!near(data.satTime))publish({sat:null,satTime:0,satLive:false});
      if(needsImage()&&Math.abs(previous-localTime)>interval/2)schedule();
      return;
    }
    const sameSlot=key===target;
    target=key;fast=skip;manual=false;
    cancel();
    publish({...bestField(),busy:false,error:'',
      ...(!sameSlot||!near(data.satTime)?{sat:null,satTime:0,satLive:false}:{})});
    schedule();
  }
  function visibility(){
    if(document.hidden){
      if(action)manual=action.manual;
      cancel();publish({busy:false});
    }else schedule();
  }
  function auto(value){
    if(enabled===!!value)return;
    enabled=!!value;
    cancel();publish({busy:false,error:''});
    schedule();
  }
  function refresh(){
    if(disposed)return;
    if(action)return action.promise;
    manual=true;
    return schedule(0,true);
  }
  function start(automatic=true,loader=signal=>Forecast.cachedAsync(signal)){
    if(started||disposed)return;
    started=true;enabled=!!automatic;readLocal=loader;
    document.addEventListener('visibilitychange',visibility);
    publish({});
    return schedule();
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
    const f=bestField(ms,slot(ms)).forecast;
    const k=720*Math.max(0,Math.min(360,Math.round((90-lat)*2)))+((Math.round(lon*2)%720+720)%720);
    const model=f||simulated();
    const u=model.wind[2*k]-128,v=model.wind[2*k+1]-128;
    return {cloud:100*(model.bands[4*k+3]/255),wind:Math.hypot(u,v),
      direction:Math.atan2(-u,-v)*180/Math.PI,time:f?.time??null};
  }
  const pack=()=>data.forecast||simulated();
  function dispose(){
    disposed=true;cancel();cache.clear();
    document.removeEventListener('visibilitychange',visibility);
    data.sat?.close?.();
    data.sat=data.forecast=simulation=null;
    data.busy=false;
  }
  return {start,refresh,auto,follow,state:()=>({...data}),prime,pack,cloudAt,dispose};
}
