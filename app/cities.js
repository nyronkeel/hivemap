'use strict';
const citiesText=typeof tr==="function"?tr:String;
// Web Mercator is only the address of a data tile. Use the actual derivative
// of the polar projection at the target, in double precision, for rendering.
const CityGeo=(()=>{
  const n=16384,d=Math.PI/180;
  const samples=[
    ['kyiv',citiesText("Kyiv"),50.4501,30.5234,'Київ Kyiv Kiev Майдан Незалежності'],
    ['paris',citiesText("Paris"),48.87195,2.3316,'Paris Опера Гарнье Opéra Garnier'],
    ['prague',citiesText("Prague"),50.0873,14.4211,'Praha Prague Староместская площадь'],
    ['nyc',citiesText("New York"),40.758,-73.9855,'New York NYC Нью Йорк Манхэттен Times Square Таймс-сквер']
  ];
  const tile=(lat,lon)=>[(lon/360+.5)*n,(1-Math.asinh(Math.tan(lat*d))/Math.PI)*n*.5];
  const geo=(x,y)=>[Math.atan(Math.sinh(Math.PI*(1-2*y/n)))/d,x/n*360-180];
  const fromDisk=(x,y)=>{
    const lat=Carto.latitude(Math.hypot(x,y));
    return [lat,Carto.inverse(lat,Math.atan2(x,y)/d)];
  };
  const seeds=new Set();
  for(const [,,lat,lon] of samples){
    const [u,v]=tile(lat,lon).map(Math.floor);
    for(let i=u-1;i<=u+1;i++)for(let j=v-1;j<=v+1;j++){
      seeds.add('14/'+i+'/'+j);seeds.add('12/'+(i>>2)+'/'+(j>>2));
    }
  }
  function bundled(lat,lon){
    const [x,y]=tile(lat,lon);
    return seeds.has('14/'+Math.floor(x)+'/'+Math.floor(y));
  }
  function frame(f){
    const [lat,lon]=fromDisk(f.tx,f.ty);
    if(Math.abs(lat)>84)return;
    const [x,y]=tile(lat,lon),left=Math.floor(x)-1,top=Math.floor(y)-1;
    const p=Carto.xy(...geo(x+.001,y)),q=Carto.xy(...geo(x,y+.001));
    const a=(p[0]-f.tx)*2e10,b=(p[1]-f.ty)*2e10,c=(q[0]-f.tx)*2e10,e=(q[1]-f.ty)*2e10;
    const det=a*e-b*c;if(!(det>1))return;
    const ex=(f.ex-f.tx)*2e7,ey=(f.ey-f.ty)*2e7;
    let ox=x-left+(ex*e-ey*c)/det,oy=y-top+(ey*a-ex*b)/det;
    const span=40075016.69*Math.cos(lat*d)/n,m=[a,b,c,e];
    // At street scale a metre must be a metre on both axes. Preserve the
    // geographic eye (including the date line) during the smooth handoff.
    const weight=Math.max(0,Math.min(1,(3800-f.D*2e7)/3100));
    if(weight>0){
      const t=weight*weight*(3-2*weight);
      const angle=Math.atan2(f.tx,f.ty),u=Math.cos(angle)*span,w=Math.sin(angle)*span;
      const local=[u,-w,w,u];
      for(let i=0;i<4;i++)m[i]+=t*(local[i]-m[i]);
      const [px,py]=tile(...fromDisk(f.ex,f.ey));
      ox+=t*(px-left-ox-n*Math.round((px-x)/n));
      oy+=t*(py-top-oy);
    }
    return {lat,lon,x,y,left,top,ox,oy,m,span};
  }
  return {tile,geo,fromDisk,frame,seeds,samples,bundled};
})();

function cityStream(accept,discard,heights,detail){
  const tiles=new Map(),dem=new Map();
  // Five open requests in total. Overlap the worker's current job with
  // a bounded window of downloads; never enqueue several meshes in JS.
  const maxRequests=5,maxAhead=3,cacheLimit=6*1024*1024;
  const cache=new Map(),cooldown=new Map();
  let grid='',worker,template,network=true,active,anchor,queue=[],serial=0,demReady=false;
  let closeRequest,workerTimeout,cacheBytes=0,stitchPending=false;
  function forget(key){
    const value=cache.get(key);
    if(value){cacheBytes-=value.byteLength;cache.delete(key)}
    return value;
  }
  function keep(key,value){
    if(value.byteLength>1500000)return;
    forget(key);cache.set(key,value);cacheBytes+=value.byteLength;
    while(cacheBytes>cacheLimit)forget(cache.keys().next().value);
  }
  function recall(key){
    const value=forget(key);
    if(value)keep(key,value);
    return value;
  }
  function fail(issue){throw Object.assign(Error(issue),{issue})}
  function wait(signal){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},450);
      const cancel=()=>{clearTimeout(timer);reject(signal.reason)};
      signal.addEventListener('abort',cancel,{once:true});
    });
  }
  async function get(url,signal,remote){
    // A single short backoff for transient gateway errors. Never retry
    // missing tiles, CORS failures or rate limits in a loop.
    for(let i=0;;i++){
      signal.throwIfAborted();
      const r=await fetch(url,{signal,credentials:'omit'});
      if(r.ok&&+r.headers.get('content-length')<=12e6)return r;
      await r.body?.cancel();
      if(r.status===429)fail('limited');
      if(r.ok)fail('decode');
      if(r.status===404||r.status===410)fail('missing');
      if(!remote||i||r.status<500)fail('network');
      await wait(signal);
    }
  }
  async function bytes(key,signal){
    const vector=key.startsWith('14/'),local=CityGeo.seeds.has(key);
    let url;
    if(local){
      if(typeof atlasAsset==='function'||location.protocol==='file:'){
        let str;
        if(typeof atlasAsset==='function')str=atlasAsset('city-'+key);
        else{
          await atlasScript('terrain/city/'+key+'.js');
          str=globalThis.citySeeds[key];delete globalThis.citySeeds[key];
        }
        if(!str)fail('missing');
        if(Uint8Array.fromBase64)return Uint8Array.fromBase64(str).buffer;
        const raw=atob(str),b=new Uint8Array(raw.length);
        for(let i=0;i<b.length;i++)b[i]=raw.charCodeAt(i);
        return b.buffer;
      }
      url='terrain/city/'+key+(vector?'.pbf.gz':'.png');
    }else{
      if(!network)fail('offline');
      const block=cooldown.get(vector);
      if(block&&performance.now()<block.until)throw block;
      if(!vector)url='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+key+'.png';
      else{
        // Only one remote vector download is admitted until TileJSON
        // resolves. Its versioned URL is shared by the remaining requests.
        if(!template){
          const res=await get('https://tiles.openfreemap.org/planet',signal,true);
          const src=(await res.json()).tiles?.[0];
          signal.throwIfAborted();
          if(!src?.startsWith('https://tiles.openfreemap.org/planet/')||!src.includes('{z}/{x}/{y}'))fail('network');
          template=src;
        }
        url=template.replace('{z}/{x}/{y}',key);
      }
    }
    const r=await get(url,signal,!local);
    const data=await r.arrayBuffer();
    if(!data.byteLength)fail('missing');
    if(data.byteLength>12e6)fail('decode');
    return data;
  }
  function releaseWorker(){
    clearTimeout(workerTimeout);worker?.terminate();worker=null;active=null;
  }
  function cancelDetail(){
    const t=closeRequest?.t;
    if(!t)return;
    // A patch may have finished downloading while another mesh was in
    // flight. Free its prefetch slot if the camera changes focus.
    t.ctrl?.abort();t.ctrl=null;t.buffer=null;
    closeRequest=null;
  }
  function reset(){
    grid='';queue.length=0;closeRequest=null;
    for(const entry of tiles.values()){entry.ctrl?.abort();discard(entry)}
    for(const t of dem.values())t.ctrl?.abort();
    releaseWorker();tiles.clear();dem.clear();demReady=false;
    cache.clear();cacheBytes=0;template=null;
    for(const [key,block] of cooldown)if(block.issue!=='limited')cooldown.delete(key);
  }
  function decode(t,close){
    const id=++serial;
    active=t;
    const finish=data=>{
      if(id!==serial||active!==t)return;
      active=null;
      if(tiles.get(t.key)===t){
        if(!data||data.error){
          forget(t.key);
          t.issue='decode';
          if(!close)t.error=true;
        }else if(close)detail(close,data.pixels,data.mesh);
        else{
          accept(t,data);t.born=performance.now();t.streets=data.streets;t.labels=data.labels;t.counts=data.counts;t.paths=data.paths;
        }
        dirty=true;
      }
      pump();
    };
    try{
      if(!worker){
        const src=[decodeCity,cityMesh,cityWorker].map(fn=>fn.toString()).join('\n')+'\ncityWorker();';
        const url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
        try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
      }
      worker.onmessage=e=>{if(e.data.id===id)finish(e.data)};
      worker.onerror=worker.onmessageerror=()=>{
        if(id!==serial||active!==t)return;
        worker.terminate();worker=null;finish();
      };
      const {x,y}=t;
      // Only the active transfer may need a copy. Cached buffers are
      // shared by the prefetch queue, revisit path and street rasterizer.
      const buffer=cache.get(t.key)===t.buffer?t.buffer.slice(0):t.buffer;
      const focus=close?.focus||{x:anchor.x-x,y:anchor.y-y};
      const refine=!!close&&t.blocks?.n>188000&&t.lastFocus&&Math.hypot(focus.x-t.lastFocus.x,focus.y-t.lastFocus.y)*anchor.span>145;
      if(!close||refine)t.lastFocus=focus;
      worker.postMessage({id,bytes:buffer,z:14,x,y,focus,size:close?1024:anchor.size,span:anchor.span,
        patch:!!close,width:close?.width,refine},[buffer]);
    }catch{finish()}
    finally{t.buffer=null}
  }
  function pump(){
    if(!grid)return;
    clearTimeout(workerTimeout);
    if(!active){
      if(closeRequest?.t.buffer){
        const close=closeRequest;closeRequest=null;decode(close.t,close);
      }else{
        const i=queue.findIndex(t=>t.buffer);
        if(i!==-1)decode(queue.splice(i,1)[0],null);
      }
    }
    let busy=0,ahead=0;
    for(const t of tiles.values()){
      if(t.ctrl)busy++;
      if(t.ctrl||t.buffer)ahead++;
    }
    for(const t of dem.values())if(t.ctrl)busy++;
    for(const t of dem.values()){
      if(busy===maxRequests)break;
      if(!t.ctrl&&!t.error&&!t.pixels){busy++;load(t,false)}
    }
    for(const t of closeRequest?[closeRequest.t,...queue]:queue){
      if(busy>=maxRequests||ahead>=maxAhead)break;
      if(t.ctrl||t.buffer||t===active)continue;
      if(!template&&ahead&&!CityGeo.seeds.has(t.key))continue;
      busy++;ahead++;load(t,true);
    }
    if(worker&&!active&&!closeRequest&&!queue.length)workerTimeout=setTimeout(releaseWorker,2500);
  }
  function stitch(){
    stitchPending=false;
    if(!grid)return;
    const center=[...tiles.values()].find(t=>t.x===anchor.left+1&&t.y===anchor.top+1);
    if(!center||!dem.get(center.parent)?.pixels)return;
    const out=new Uint8Array(192*192*4);
    const words=new Uint32Array(out.buffer);
    const available=[...tiles.values()].filter(t=>dem.get(t.parent)?.pixels);
    for(const t of tiles.values()){
      // Extend the closest measured edge while a neighbouring DEM is in
      // flight. Keep the relief on all tiles that survived a pan.
      const score=u=>(t.x-u.x)**2+(t.y-u.y)**2;
      const near=available.reduce((a,b)=>score(a)<score(b)?a:b);
      const p=dem.get(near.parent).pixels;
      for(let j=0;j<64;j++){
        const row=near.y===t.y?j:near.y>t.y?0:63;
        const src=((near.y&3)*64+row)*256+(near.x&3)*64;
        const dst=((t.y-anchor.top)*64+j)*192+(t.x-anchor.left)*64;
        if(near.x===t.x)words.set(p.subarray(src,src+64),dst);
        else words.fill(p[src+(near.x>t.x?0:63)],dst,dst+64);
      }
    }
    demReady=true;heights(out);dirty=true;
  }
  function scheduleStitch(){
    if(stitchPending)return;
    stitchPending=true;
    Promise.resolve().then(stitch);
  }
  async function unpackDem(data,signal){
    const bitmap=await createImageBitmap(new Blob([data],{type:'image/png'}),{colorSpaceConversion:'none'});
    try{
      signal.throwIfAborted();
      if(bitmap.width&&(bitmap.width!==256||bitmap.height!==256))fail('decode');
      const ctx=new OffscreenCanvas(256,256).getContext('2d',{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);
      const bytes=ctx.getImageData(0,0,256,256).data;
      return new Uint32Array(bytes.buffer,bytes.byteOffset,256*256);
    }finally{bitmap.close()}
  }
  async function load(t,vector){
    const ctrl=t.ctrl=new AbortController(),signal=ctrl.signal;
    const timer=setTimeout(()=>ctrl.abort('timeout'),vector?10500:9500);
    const current=()=>t.ctrl===ctrl&&(vector?tiles:dem).get(t.key)===t;
    try{
      let data=recall(t.key);
      if(!data){
        data=await bytes(t.key,signal);
        if(!vector)data=await unpackDem(data,signal);
        signal.throwIfAborted();
        if(!current())return;
        keep(t.key,data);
      }
      if(vector)t.buffer=data;
      else{t.pixels=data;scheduleStitch()}
    }catch(error){
      if(!current())return;
      const issue=t.issue=signal.reason==='timeout'?'timeout':error.issue||'network';
      if(!error.until&&!CityGeo.seeds.has(t.key)){
        if(issue==='limited'||issue==='network'||issue==='timeout'||(vector&&!template&&issue==='missing')){
          const backoff=issue==='limited'?30000:2500;
          const until=performance.now()+backoff;
          if((cooldown.get(vector)?.until||0)<until)cooldown.set(vector,{issue,until});
        }
      }
      if(!t.born){
        t.error=true;
        const index=queue.indexOf(t);
        if(index!==-1)queue.splice(index,1);
      }
      if(closeRequest?.t===t)closeRequest=null;
      dirty=true;
    }finally{
      clearTimeout(timer);
      if(current()){
        t.ctrl=null;
        // A cache hit is synchronous. Drain these in a microtask so that
        // several ready parents share one DEM stitch and upload.
        Promise.resolve().then(pump);
      }
    }
  }
  function update(f,online){
    anchor=f;
    const key=[f.left,f.top,online].join(':');
    if(grid===key)return;
    if(network!==online)reset();
    network=online;grid=key;cancelDetail();demReady=false;
    const wanted=[],parents=new Set(),slots=new Set([0,1,2,3,4,5,6,7,8]);
    for(const [k,t] of tiles){
      if(t.x<f.left||t.y<f.top||t.x>=f.left+3||t.y>=f.top+3){
        if(t===active)releaseWorker();
        t.ctrl?.abort();discard(t);tiles.delete(k);
      }else slots.delete(t.slot);
    }
    for(let x=f.left;x<f.left+3;x++)for(let y=f.top;y<f.top+3;y++){
      const i=(x+16384)%16384,k='14/'+i+'/'+y,parent='12/'+(i>>2)+'/'+(y>>2);
      parents.add(parent);
      let t=tiles.get(k);
      if(!t){
        const slot=slots.values().next().value;slots.delete(slot);
        tiles.set(k,t={x,y,slot,key:k,parent});
      }
      if(!t.born&&!t.error&&t!==active)wanted.push(t);
    }
    queue=wanted.sort((a,b)=>Math.hypot(a.x+.5-f.x,a.y+.5-f.y)-Math.hypot(b.x+.5-f.x,b.y+.5-f.y));
    for(const [k,t] of dem)if(!parents.has(k)){t.ctrl?.abort();dem.delete(k)}
    for(const k of parents)if(!dem.has(k))dem.set(k,{key:k});
    // Panning across a cached parent must not briefly flatten the terrain.
    // Publish a carried-over window before returning to the WebGL pass.
    if([...dem.values()].some(t=>t.pixels))stitch();
    pump();
  }
  function refine(x,y,width){
    const t=[...tiles.values()].find(t=>t.x===Math.floor(x)&&t.y===Math.floor(y));
    if(!t?.born)return false;
    if(closeRequest?.t!==t)cancelDetail();
    closeRequest={t,x,y,focus:{x:x-t.x,y:y-t.y},width,span:anchor.span};
    pump();return true;
  }
  function issue(){
    for(const t of tiles.values())if(t.issue)return t.issue;
    for(const t of dem.values())if(t.issue)return t.issue;
    return '';
  }
  return {tiles,update,reset,refine,issue,demReady:()=>demReady,demFailed:()=>[...dem.values()].some(t=>t.error)};
}
