'use strict';
const citiesText=typeof tr==="function"?tr:String;
// Regional Shortbread rings in 1/128 of a z14 tile. Use the same signed
// deltas on the overview and in the worker. A positive exterior can be
// followed by any number of negative island rings.
function inlandContours(encoded){
  const bytes=atob(encoded),polygons=[];
  let i=0;
  function read(){
    let n=0;
    for(let shift=0;shift<=28&&i<bytes.length;shift+=7){
      const b=bytes.charCodeAt(i++);
      n|=(b&127)<<shift;
      if(b<128)return n>>>0;
    }
    throw Error('Invalid water data');
  }
  function delta(){const n=read();return (n>>>1)^-(n&1)}
  while(i<bytes.length){
    const count=read(),ring=[];
    if(count<3||count>(bytes.length-i)/2)throw Error('Invalid shoreline');
    let u=0,v=0,area=0,left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(let j=0;j<count;j++){
      const x=u+delta(),y=v+delta();
      area+=u*y-x*v;
      u=x;v=y;ring.push([x,y]);
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    area+=u*ring[0][1]-ring[0][0]*v;
    if(area>0)polygons.push({rings:[ring],left,right,top,bottom});
    else if(area<0&&polygons.length)polygons.at(-1).rings.push(ring);
  }
  return polygons;
}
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
    const lat=Carto.latitude(Carto.chartRadius(x,y,Math.hypot(x,y),true));
    return [lat,Carto.inverse(lat,Math.atan2(x,y)/d)];
  };
  const seeds=new Set(),extensions=new Set();
  for(const [name,,lat,lon] of samples){
    const [u,v]=tile(lat,lon).map(Math.floor);
    // Include both Dnipro crossings and the east bank approach. These
    // are complete vector snapshots, including the roads and waterways.
    const east=name==='kyiv'?u+3:u+1;
    for(let i=u-1;i<=east;i++)for(let j=v-1;j<=v+1;j++){
      seeds.add('14/'+i+'/'+j);seeds.add('12/'+(i>>2)+'/'+(j>>2));
    }
  }
  // Extra measured packs are discovered by the build. No URL templates or
  // arbitrary paths from the catalogue can enter the local asset loader.
  for(const key of globalThis.CITY_PACKS||[]){
    if(typeof key!=='string'||!/^(12|14)\/\d{1,5}\/\d{1,5}$/.test(key))continue;
    const [z,x,y]=key.split('/').map(Number);
    if(x<2**z&&y<2**z){
      if(z===14&&!seeds.has(key))extensions.add(key);
      seeds.add(key);
    }
  }
  const radius=city=>Math.min(38,Math.max(.7,Math.sqrt((city.population||10000)/12500)));
  function outline(city){
    if(city.ring?.length>=3)return city.ring;
    // A population-based extent when only a centre was measured. Use the
    // same contour in the map overlay and the block generator.
    const {lat,lon}=city,phase=lat*39.13+lon*27.4,r=radius(city)/111.32;
    const c=Math.max(.08,Math.cos(lat*d)),u=Math.cos(phase),v=Math.sin(phase);
    const ring=[];
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12,k=r*(1+.13*Math.cos(3*a+phase)+.08*Math.sin(5*a-phase));
      const x=1.21*k*Math.cos(a),y=.83*k*Math.sin(a);
      ring.push([(lon+(x*u-y*v)/c+540)%360-180,lat+x*v+y*u]);
    }
    ring.push(ring[0]);
    return ring;
  }
  // Adjacent frames and all nine tiles share the spatial lookup. Project
  // each candidate contour once in a small, unwrapped Mercator window.
  const windows=new Map();
  let projected;
  function surroundings(i,j){
    const [lat,lon]=geo((i+n)%n+.5,j+.5),records=[];
    const wrap=x=>x+n*Math.round((i-x)/n);
    for(const city of CityCatalog.near(lat,lon,65,0,true)){
      const [x,y]=tile(city.lat,city.lon);
      const scale=40075016.69*Math.cos(city.lat*d)/n,r=radius(city)*1000/scale;
      if(!city.ring&&Math.max(Math.abs(wrap(x)-i-.5),Math.abs(y-j-.5))>1.6*r+4)continue;
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      const ring=outline(city).map(([lon,lat])=>{
        const [u,v]=tile(lat,lon),a=wrap(u);
        left=Math.min(a,left);right=Math.max(a,right);
        top=Math.min(v,top);bottom=Math.max(v,bottom);
        return [a,v];
      });
      if(left>i+4||right<i-3||top>j+4||bottom<j-3)continue;
      records.push({ring,left,top,right,bottom,x:wrap(x),y,radius:r,population:city.population||10000});
    }
    return {i,j,records};
  }
  function regions(i,j){
    if(typeof CityCatalog==='undefined'||CityCatalog.pending)return [];
    const key=i+':'+j;
    if(windows.has(key))return windows.get(key);
    if(!projected||Math.abs(i-projected.i)>2||Math.abs(j-projected.j)>2)projected=surroundings(i,j);
    const districts=[];
    for(const p of projected.records){
      if(p.left>i+1.3||p.right<i-.3||p.top>j+1.3||p.bottom<j-.3)continue;
      districts.push({ring:p.ring.map(([x,y])=>[x-i,y-j]),
        left:p.left-i,top:p.top-j,right:p.right-i,bottom:p.bottom-j,
        x:p.x-i,y:p.y-j,radius:p.radius,population:p.population});
    }
    if(windows.size>=36)windows.delete(windows.keys().next().value);
    windows.set(key,districts);
    return districts;
  }
  function available(i,j){
    return seeds.has('14/'+((i+n)%n)+'/'+j)||!!regions(i,j).length;
  }
  function bundled(lat,lon){
    const [x,y]=tile(lat,lon);
    return available(Math.floor(x),Math.floor(y));
  }
  function frame(f){
    const [lat,lon]=fromDisk(f.tx,f.ty);
    // Inverting the rim can put a point on the limit a few ulps past it.
    if(Math.abs(lat)>84+1e-10)return;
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
  // Invert the same tile basis as the street meshes. Keep the integer
  // block index out of the fractional position, including at the date line.
  function blockFrame(out,f){
    out.fill(0);
    const a=frame(f);
    if(!a)return;
    const [u,v,w,z]=a.m,det=u*z-v*w;
    if(!(det>1))return;
    out[0]=16*z/det;out[1]=-18*v/det;
    out[2]=-16*w/det;out[3]=18*u/det;
    out[4]=16*a.ox;out[5]=18*a.oy;
    out[6]=16*a.left;out[7]=18*a.top;
    out[8]=(f.ex-f.tx)*2e7;out[9]=(f.ey-f.ty)*2e7;
    out[10]=(out[7]*.01)%(2*Math.PI);out[11]=a.span;
    // At altitude the map curves away from the local tangent. Recover
    // the quadratic term once per frame, outside the per-pixel loop.
    const t=Math.max(0,Math.min(1,(f.D*2e7-3800)/3600));
    if(!t)return;
    const step=3000/2e7;
    function sample(i,j){
      const [x,y]=tile(...fromDisk(f.tx+i*step,f.ty+j*step));
      return [(x-a.x-n*Math.round((x-a.x)/n))*16,(y-a.y)*18];
    }
    const left=sample(-1,0),right=sample(1,0),up=sample(0,-1),down=sample(0,1),both=sample(1,1);
    for(let i=0;i<2;i++){
      const k=t*t*(3-2*t)/9e6;
      out[12+i]=k*(left[i]+right[i])*.5;
      out[14+i]=k*(up[i]+down[i])*.5;
      out[16+i]=k*(both[i]-right[i]-down[i]);
    }
  }
  return {tile,geo,fromDisk,frame,blockFrame,seeds,extensions,samples,bundled,available,outline,regions,inlandContours};
})();

// Transparent pixels and the all-zero Terrarium code (-32768 m) are
// missing data. Valid sea level is RGB(128,0,0), including on dry land.
function cityDemSample(bytes,i){
  return bytes[i+3]?bytes[i]*65536+bytes[i+1]*256+bytes[i+2]:0;
}
function fillCityDemGaps(bytes){
  let missing,count=0;
  for(let i=0;i<bytes.length;i+=4){
    if(cityDemSample(bytes,i))continue;
    (missing??=new Uint8Array(256*256))[i>>2]=1;
    count++;
  }
  if(!count)return true;
  if(count===missing.length)return false;
  // Grow in rings so each void reads only closer samples. Visit each
  // missing pixel once, including long strips on the edge of a parent.
  const queue=new Uint16Array(count);
  let end=0;
  function enqueue(i){
    missing[i]=2;
    queue[end++]=i;
  }
  for(let i=0;i<missing.length;i++){
    if(missing[i]&&((i&255)&&!missing[i-1]||(i&255)<255&&!missing[i+1]||
        i>=256&&!missing[i-256]||i<65280&&!missing[i+256]))enqueue(i);
  }
  let sum,n;
  function neighbor(i){
    if(!missing[i]){sum+=cityDemSample(bytes,4*i);n++}
    else if(missing[i]===1)enqueue(i);
  }
  for(let start=0,stop;start<end;start=stop){
    stop=end;
    for(let k=start;k<stop;k++){
      const i=queue[k],x=i&255;
      sum=n=0;
      if(x)neighbor(i-1);
      if(x<255)neighbor(i+1);
      if(i>=256)neighbor(i-256);
      if(i<65280)neighbor(i+256);
      const z=Math.round(sum/n),j=4*i;
      bytes[j]=z>>16;bytes[j+1]=(z>>8)&255;bytes[j+2]=z&255;bytes[j+3]=255;
    }
    for(let k=start;k<stop;k++)missing[queue[k]]=0;
  }
  return true;
}

// Terrarium samples are in 1/256 m, offset by 32768 m. A single deep
// outlier at a river bank can pull a whole roof below the ground. Only
// repair isolated pits near sea level, never continuous low terrain.
function repairCityDem(bytes){
  const read=i=>(bytes[i]<<16)|(bytes[i+1]<<8)|bytes[i+2];
  const pending=[],sample=[],sea=32768*256;
  pixels:for(let i=0;i<bytes.length;i+=4){
    if(bytes[i]>=128||read(i)>=sea-16*256)continue;
    const x=(i>>2)&255,y=i>>10,z=read(i);
    // Some coastal voids span two samples, each hundreds of metres
    // below a shallow shoreline. Require a complete near-sea ring around
    // the pair. A longer channel or a clipped ring is not evidence.
    if(z<sea-100*256&&x>0&&x<255&&y>0&&y<255){
      let mate=-1;
      for(let v=y-1;v<=y+1;v++)for(let u=x-1;u<=x+1;u++){
        const index=4*(u+256*v);
        if(index!==i&&read(index)<sea-100*256){
          if(mate!==-1)continue pixels;
          mate=index;
        }
      }
      if(mate!==-1){
        const a=(mate>>2)&255,b=mate>>10;
        if(!a||a===255||!b||b===255)continue;
        sample.length=0;
        for(let v=Math.min(y,b)-1;v<=Math.max(y,b)+1;v++)
          for(let u=Math.min(x,a)-1;u<=Math.max(x,a)+1;u++){
            const index=4*(u+256*v);
            if(index===i||index===mate)continue;
            if(Math.abs(read(index)-sea)>=16*256)continue pixels;
            if(Math.abs(u-x)<=1&&Math.abs(v-y)<=1)sample.push(read(index));
          }
        sample.sort((a,b)=>a-b);
        pending.push(i,sample[sample.length>>1]);
        continue;
      }
    }
    sample.length=0;
    for(let v=Math.max(0,y-1);v<=Math.min(255,y+1);v++)
      for(let u=Math.max(0,x-1);u<=Math.min(255,x+1);u++){
        const index=4*(u+256*v),value=read(index);
        // Even a single-cell-wide channel has a second low sample.
        if(index!==i&&value<=z+18*256)continue pixels;
        sample.push(value);
      }
    sample.sort((a,b)=>a-b);
    const mid=sample[sample.length>>1];
    if(Math.abs(mid-sea)<16*256)pending.push(i,mid);
  }
  // Defer writes so a correction cannot propagate to other samples.
  for(let k=0;k<pending.length;k+=2){
    const i=pending[k],v=pending[k+1];
    bytes[i]=v>>16;bytes[i+1]=(v>>8)&255;bytes[i+2]=v&255;
  }
}

// Distinguish the world DEM from the stream's Terrarium parent cache.
function cityReliefSource(){
  // A direct link can lose a parent tile before the base DEM is decoded.
  // Rebuild those placeholders when even the coarse map becomes available.
  return typeof dem==='undefined'||!dem?null:dem.reliefSource?.()??'';
}
function cityStream(accept,discard,heights,detail,hidden){
  const tiles=new Map(),dem=new Map();
  // Five open requests in total. Overlap the worker's current job with
  // a bounded window of downloads; never enqueue several meshes in JS.
  const maxRequests=5,maxAhead=3,cacheLimit=6*1024*1024;
  const cache=new Map();
  const pendingHeights=[];
  let reliefSource='';
  let grid='',worker,active,anchor,queue=[],serial=0,demReady=false;
  // Tile inputs are immutable snapshots. Identify their original objects
  // before making the worker transfer copy. Never pin evicted buffers.
  const sourceIds=new WeakMap();
  let nextSource=0;
  function revision(value){
    if(!value)return 0;
    let id=sourceIds.get(value);
    if(!id)sourceIds.set(value,id=++nextSource);
    return id;
  }
  let closeRequest,workerTimeout,cacheBytes=0,stitchPending,partialAt;
  let waterRequest,waterPack,lastPatch;
  const cooldown=new Map();
  let template,discover,refreshAt=0;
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
  // Only public web builds opt into external tiles. Keep the provider list
  // closed, share one TileJSON request and honour browser cache lifetimes.
  const ofm='https://tiles.openfreemap.org/planet';
  const versa='https://tiles.versatiles.org/tiles/';
  const aws='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
  // A driver link can stall the entire JS task queue. If the deadline
  // itself ran late, let already queued network completions drain once.
  // Keep the extension bounded even if the device remains busy.
  function networkDeadline(cancel,ms){
    const due=performance.now()+ms;
    let timer=setTimeout(()=>{
      if(performance.now()-due>100)timer=setTimeout(cancel,500);
      else cancel();
    },ms);
    return ()=>clearTimeout(timer);
  }
  async function remote(url,parent,max=3*1024*1024){
    parent.throwIfAborted();
    const host=new URL(url).origin;
    if(performance.now()<cooldown.get(host))fail('limited');
    const ctrl=new AbortController(),cancel=()=>ctrl.abort();
    parent.addEventListener('abort',cancel,{once:true});
    const stopTimer=networkDeadline(cancel,2400);
    try{
      const r=await fetch(url,{signal:ctrl.signal,credentials:'omit',mode:'cors',
        redirect:'error',referrerPolicy:'strict-origin'});
      if(r.status===429){
        const retry=r.headers.get('Retry-After');
        const ms=Number(retry)*1000||Date.parse(retry)-Date.now()||60000;
        cooldown.set(host,Math.max(cooldown.get(host)||0,performance.now()+Math.max(ms,60000)));
      }
      if(!r.ok||!r.body||+r.headers.get('content-length')>max){
        await r.body?.cancel();
        fail(r.status===404||r.status===410||r.status===204?'missing':'network');
      }
      // Content-Length is often compressed, or absent on a CORS response.
      const reader=r.body.getReader(),chunks=[];
      let total=0;
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        if((total+=value.length)>max){await reader.cancel();fail('decode')}
        chunks.push(value);
      }
      if(!total)fail('missing');
      if(chunks.length===1&&chunks[0].buffer.byteLength===total)return chunks[0].buffer;
      const data=new Uint8Array(total);
      let i=0;
      for(const chunk of chunks){data.set(chunk,i);i+=chunk.length}
      return data.buffer;
    }catch(error){
      if(!parent.aborted&&error.issue!=='missing'){
        cooldown.set(host,Math.max(cooldown.get(host)||0,performance.now()+18000));
      }
      throw error;
    }finally{
      stopTimer();
      parent.removeEventListener('abort',cancel);
    }
  }
  async function primary(key,signal){
    if(!template||performance.now()>=refreshAt){
      if(!discover){
        const ctrl=new AbortController();
        discover={ctrl,promise:remote(ofm,ctrl.signal,65536).then(data=>{
          ctrl.signal.throwIfAborted();
          const src=JSON.parse(new TextDecoder().decode(data)).tiles?.[0];
          if(typeof src!=='string'||!src.startsWith(ofm+'/')||
            !/^[a-zA-Z0-9_-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(src.slice(ofm.length+1)))fail('network');
          template=src;
          refreshAt=performance.now()+3600000;
        }).catch(error=>{
          const host=new URL(ofm).origin;
          if(!ctrl.signal.aborted)cooldown.set(host,Math.max(cooldown.get(host)||0,performance.now()+18000));
          throw error;
        }).finally(()=>{if(discover?.ctrl===ctrl)discover=null})};
      }
      await discover.promise;
    }
    return remote(template.replace('{z}/{x}/{y}',key),signal);
  }
  // A second vector source is requested only after a failed first request,
  // or when the worker finds a gap in the measured roads or buildings.
  async function vectors(t,signal){
    if(t.layers&&!t.supplement)return;
    const layers=t.layers||[];
    for(let i=t.supplement?1:0;i<2;i++){
      const key=i+':'+t.key;
      try{
        let data=recall(key);
        if(!data){
          data=await (i?remote(versa+'osm-vector/'+t.key,signal):primary(t.key,signal));
          signal.throwIfAborted();
          keep(key,data);
        }
        layers.push(data);
        t.canFill=i===0;
        break;
      }catch{signal.throwIfAborted()}
    }
    t.layers=layers;
    t.supplement=false;
  }
  async function bytes(key,signal,trees=false){
    if(!CityGeo.seeds.has(key))fail('missing');
    const limit=trees?30000:12e6;
    if(trees)key+='.trees';
    if(typeof atlasAsset==='function'||location.protocol==='file:'){
      let str;
      if(typeof atlasAsset==='function')str=atlasAsset('city-'+key);
      else{
        await atlasScript('terrain/city/'+key+'.js');
        str=globalThis.citySeeds[key];delete globalThis.citySeeds[key];
      }
      if(!str)fail('missing');
      if(trees&&str.length>40000)fail('decode');
      if(Uint8Array.fromBase64)return Uint8Array.fromBase64(str).buffer;
      const raw=atob(str),b=new Uint8Array(raw.length);
      for(let i=0;i<b.length;i++)b[i]=raw.charCodeAt(i);
      return b.buffer;
    }
    const url='terrain/city/'+key+(trees?'':key.startsWith('14/')?'.pbf.gz':'.png');
    const r=await fetch(url,{signal,credentials:'omit',mode:'same-origin'});
    if(!r.ok||+r.headers.get('content-length')>limit){
      await r.body?.cancel();
      fail(r.ok?'decode':'missing');
    }
    const data=await r.arrayBuffer();
    if(!data.byteLength)fail('missing');
    if(data.byteLength>limit)fail('decode');
    return data;
  }
  function startWorker(){
    const src=[decodeCity,cityMesh,inlandContours,cityWorker].map(fn=>fn.toString()).join('\n')+'\ncityWorker();';
    const url=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
    try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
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
    grid='';queue.length=pendingHeights.length=0;closeRequest=null;
    waterRequest=waterPack=lastPatch=undefined;
    stitchPending=partialAt=undefined;
    discover?.ctrl.abort();discover=null;
    for(const entry of tiles.values()){entry.ctrl?.abort();discard(entry)}
    for(const t of dem.values())t.ctrl?.abort();
    releaseWorker();tiles.clear();dem.clear();demReady=false;
    cache.clear();cacheBytes=0;
  }
  function regionalWater(t){
    if(!t.districts||t.counts?.water)return;
    const key=((t.x&16383)>>5)+'/'+(t.y>>5);
    const encoded=globalThis.cityWater?.[key];
    if(encoded)return {key,encoded};
  }
  function decode(t,close){
    const id=++serial;
    const replacing=!close&&t.decoded;
    // A buffered tile may have waited behind another worker job while
    // the regional script was loading. Use it on the very first decode.
    if(!close&&!t.inland)t.inland=regionalWater(t);
    active=t;
    const finish=data=>{
      if(id!==serial||active!==t)return;
      active=null;
      if(tiles.get(t.key)===t){
        if(data?.more&&t.canFill&&!close){
          t.supplement=true;t.canFill=false;
          queue.unshift(t);
        }else if(close?.bands){
          if(data&&!data.error)detail(close,data);
          else t.bandError=true;
        }else if(!data||data.error){
          forget(t.key);
          t.issue='decode';
          if(!close&&!replacing)t.error=true;
        }else if(close){
          lastPatch=close;
          detail(close,data);
        }else{
          // Keep the resident geometry until its replacement succeeds.
          // Clear all GPU objects and road pages, not its slot or DEM.
          if(replacing){
            discard(t);
            t.blocks=t.trees=t.bridges=null;
            if(lastPatch?.t===t&&!closeRequest)closeRequest=lastPatch;
          }
          accept(t,data);t.decoded=true;
          t.streets=data.streets;t.labels=data.labels;t.counts=data.counts;t.paths=data.paths;
          if(t.grounded&&!replacing)t.born=performance.now();
        }
        dirty=true;
      }
      pump();
    };
    try{
      if(!worker)startWorker();
      worker.onmessage=e=>{if(e.data.id===id)finish(e.data)};
      worker.onerror=worker.onmessageerror=()=>{
        if(id!==serial||active!==t)return;
        worker.terminate();worker=null;finish();
      };
      const {x,y}=t;
      // Only the active transfer may need a copy. Cached buffers are
      // shared by the prefetch queue, revisit path and street rasterizer.
      const buffer=cache.get(t.key)===t.buffer?t.buffer.slice(0):t.buffer;
      const l=anchor.lens;
      const focus=close?.focus||{x:anchor.x-x,y:anchor.y-y};
      if(!close&&l?.close){
        // Keep the eye inside the 220 m high-detail building radius.
        focus.x+=(l.x+90*l.vc*l.dx-anchor.x)*l.close;
        focus.y+=(l.y+90*l.vc*l.dy-anchor.y)*l.close;
      }
      const refine=!!close&&!close.bands&&t.blocks?.drawRange?.count>188000&&t.lastFocus&&Math.hypot(focus.x-t.lastFocus.x,focus.y-t.lastFocus.y)*anchor.span>145;
      if(!close||refine)t.lastFocus=focus;
      // Revisit a street from either side with the same metre grid. A scale
      // derived from the moving target shifts markings, lights and parking.
      // A building straddling a row boundary uses the southern row on both sides.
      const metres=row=>40075016.69/(16384*Math.cosh(Math.PI*(1-2*(row+.5)/16384)));
      const span=t.span??=metres(y);
      t.southSpan??=metres(y+1);
      if(close)close.span=span;
      // Reuse the same catalogue snapshot for the street inset, even if
      // more districts have become available while walking this tile.
      if(CityGeo.extensions.has(t.key))t.infill??=CityGeo.regions(x,y);
      // A late coastline, a newly merged provider or a refreshed tile
      // invalidates the prepared street geometry even at the same XYZ.
      const source=close?[t.key,revision(t.districts||t.buffer),revision(t.infill),
        revision(t.dry),revision(t.inland),...(t.layers||[]).map(revision)].join(':'):undefined;
      worker.postMessage({id,source,bytes:buffer,z:14,x,y,focus,size:anchor.size,span,southSpan:t.southSpan,
        layers:t.layers,canFill:t.canFill&&!close,census:close?undefined:t.census,
        districts:t.districts,infill:t.infill,dry:t.dry,inland:t.inland,patch:!!close,width:close?.width,bands:close?.bands,refine},[buffer]);
    }catch{finish()}
    finally{t.buffer=null}
  }
  function pump(){
    if(!grid)return;
    waterPack=globalThis.cityWater;
    clearTimeout(workerTimeout);
    if(!active){
      if(closeRequest?.t.buffer){
        const close=closeRequest;closeRequest=null;decode(close.t,close);
      }else{
        const i=queue.findIndex(t=>t.buffer);
        if(i!==-1)decode(queue.splice(i,1)[0],null);
        // A late supplement uses only the current nine slots and their
        // existing provider snapshots. Leave measured hydrography alone.
        else if(waterPack&&!closeRequest)for(const t of tiles.values()){
          if(!t.decoded||t.inland||t.ctrl||t.error)continue;
          const inland=regionalWater(t);
          if(!inland)continue;
          t.inland=inland;
          t.buffer=new ArrayBuffer(0);
          decode(t,null);
          break;
        }
      }
    }
    let busy=0,ahead=0;
    for(const t of tiles.values()){
      if(t.ctrl)busy++;
      if(t.ctrl||t.buffer)ahead++;
    }
    // Reserve room for up to three vectors online. Count only outstanding
    // elevation requests against the other two slots, even on approach.
    const reserve=anchor.online&&queue.some(v=>!v.ctrl&&!v.buffer&&v!==active)
      ?Math.max(0,maxAhead-busy):0;
    for(const t of dem.values())if(t.ctrl)busy++;
    for(const t of dem.values()){
      if(busy>=maxRequests-reserve)break;
      if(!t.ctrl&&!t.error&&!t.pixels){busy++;load(t,false)}
    }
    for(const t of closeRequest?[closeRequest.t,...queue]:queue){
      if(busy>=maxRequests||ahead>=maxAhead)break;
      if(t.ctrl||t.buffer||t===active)continue;
      busy++;ahead++;load(t,true);
    }
    if(worker&&!active&&!closeRequest&&!queue.length)workerTimeout=setTimeout(releaseWorker,2500);
  }
  // Sample the same height field as the world. Nine shared vertices per
  // edge are enough for the native DEM; interpolate at Terrarium texel centres.
  function relief(t){
    t.reliefSource=cityReliefSource();
    const ground=new Float32Array(81);
    if(typeof heightAt==='function'){
      for(let y=0;y<=8;y++)for(let x=0;x<=8;x++){
        const [lat,lon]=CityGeo.geo((t.x+x/8+16384)%16384,t.y+y/8);
        // Same 25 m per level as the skyline. The overview's vertical
        // exaggeration must never meet metre-scale Terrarium streets.
        ground[y*9+x]=heightAt(...Carto.xy(lat,lon),lat,lon,t.reliefSource)*(255*25);
      }
    }
    const p=new Uint8Array(64*64*4);
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
      const i=(x>>3)+(y>>3)*9,u=((x&7)+.5)/8,v=((y&7)+.5)/8;
      const h=(1-v)*((1-u)*ground[i]+u*ground[i+1])+v*((1-u)*ground[i+9]+u*ground[i+10]);
      const k=(y*64+x)*4,z=32768+h;
      p[k]=z>>8;p[k+1]=z;p[k+2]=z*256;p[k+3]=255;
    }
    t.relief=new Uint32Array(p.buffer);
  }
  function coastline(t){
    if(typeof CityCatalog==='undefined'||!CityCatalog.dry)return;
    const mask=new Uint8Array(13*13);
    // Include a gutter so a block crossing a seam reads the same land test
    // on either side. Elevation alone cannot identify low-lying dry land.
    for(let i=-2;i<=10;i++)for(let j=-2;j<=10;j++){
      const point=CityGeo.geo((t.x+i/8+16384)%16384,t.y+j/8);
      mask[i+2+(j+2)*13]=CityCatalog.dry(...point)?1:0;
    }
    return mask;
  }
  // Only extend the measured border. An isolated return at its very
  // edge would otherwise be repeated along an entire row, concealing
  // the spike from the road/water check on the stitched samples.
  function border(p,x,y,dx,dy){
    const src=new Uint8Array(p.buffer,p.byteOffset,p.byteLength);
    const read=i=>src[4*i]*65536+src[4*i+1]*256+src[4*i+2];
    const words=new Uint32Array(dx&&dy?1:64),bytes=new Uint8Array(words.buffer);
    for(let k=0;k<words.length;k++){
      const u=(x&3)*64+(dx?dx>0?0:63:k),v=(y&3)*64+(dy?dy>0?0:63:k);
      const i=u+v*256,h=read(i);
      words[k]=p[i];
      let low=Infinity,high=-Infinity,sum=0,n=0;
      for(let b=Math.max(0,v-1);b<=Math.min(v+1,255);b++)
        for(let a=Math.max(0,u-1);a<=Math.min(u+1,255);a++){
          if(a===u&&b===v)continue;
          const z=read(a+256*b);
          low=Math.min(low,z);high=Math.max(high,z);sum+=z;n++;
        }
      if(high-low<=4*256&&(h>=high+10*256||h<=low-10*256)){
        const z=Math.round(sum/n);
        bytes[4*k]=z>>16;bytes[4*k+1]=z>>8;bytes[4*k+2]=z;
      }
    }
    return words;
  }
  // Blend on the coarse side only. A 64² child touches at most three
  // other DEM parents. Retain their narrow profiles on this child when
  // its neighbours pan out of view, without retaining whole rasters.
  function joinRelief(out,t){
    const side=i=>(i&3)===0?-1:(i&3)===3?1:0;
    const dx=side(t.x),dy=side(t.y);
    function include(a,b){
      const x=t.x+a,y=t.y+b,key='12/'+(((x+16384)%16384)>>2)+'/'+(y>>2);
      const p=dem.get(key)?.pixels||cache.get(key);
      if(!p)return;
      const samples=border(p,x,y,a,b);
      (t.edges??=new Map()).set(key,{a,b,bytes:new Uint8Array(samples.buffer)});
    }
    if(dx)include(dx,0);
    if(dy)include(0,dy);
    if(dx&&dy)include(dx,dy);
    if(!t.edges)return;
    const edges=[...t.edges.values()],radius=32;
    const read=(p,i)=>p[i]*65536+p[i+1]*256+p[i+2];
    const base=64*((t.y-anchor.top)*192+t.x-anchor.left);
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
      let sum=0,total=0,blend=0;
      for(const {a,b,bytes} of edges){
        const u=a<0?x+1:a>0?64-x:0,v=b<0?y+1:b>0?64-y:0;
        const d2=u*u+v*v;
        if(d2>=radius*radius)continue;
        const w=(radius-Math.sqrt(d2))/(radius-1),fade=w*w*(3-2*w);
        const weight=fade/d2;
        sum+=weight*read(bytes,4*(!a?x:!b?y:0));total+=weight;blend=Math.max(blend,fade);
      }
      if(!total)continue;
      const i=4*(base+x+192*y),z=Math.round(read(out,i)*(1-blend)+sum/total*blend);
      out[i]=z>>16;out[i+1]=z>>8;out[i+2]=z;
    }
  }
  function stitch(carried=false,canWait=false){
    stitchPending=undefined;
    if(!grid)return;
    const center=[...tiles.values()].find(t=>t.x===anchor.left+1&&t.y===anchor.top+1);
    if(!center||!carried&&!demReady&&!center.relief&&!dem.get(center.parent)?.pixels)return;
    const available=[...tiles.values()].filter(t=>t.relief||dem.get(t.parent)?.pixels);
    if(!available.length)return;
    // While flying to a hidden district, keep the parent tiles themselves
    // until the last arrives or the next draw consumes the partial grid.
    // Keep the first ready time so the flight doesn't restart the fade.
    if(canWait&&available.length<tiles.size&&hidden?.()){
      partialAt??=performance.now();
      dirty=true;
      return;
    }
    // A prefetched grid can span multiple frames. Reconcile all fallback
    // tiles before publishing it, leaving measured parents untouched.
    reliefSource=cityReliefSource();
    for(const t of tiles.values())if(t.relief&&t.reliefSource!==reliefSource)relief(t);
    const out=new Uint8Array(192*192*4);
    const words=new Uint32Array(out.buffer);
    for(const t of available){
      const p=t.relief||dem.get(t.parent).pixels;
      for(let j=0;j<64;j++){
        const src=t.relief?j*64:((t.y&3)*64+j)*256+(t.x&3)*64;
        const dst=((t.y-anchor.top)*64+j)*192+(t.x-anchor.left)*64;
        words.set(p.subarray(src,src+64),dst);
      }
    }
    for(const t of available)if(t.relief)joinRelief(out,t);
    for(const t of tiles.values()){
      if(t.relief||dem.get(t.parent)?.pixels)continue;
      // Only read completed tiles. A pending parent can span two children
      // on either axis, so measure distance from the actual source edge.
      const score=u=>(t.x-u.x)**2+(t.y-u.y)**2;
      const closest=(a,b)=>a&&score(a)<score(b)?a:b;
      const side=available.filter(u=>u.y===t.y).reduce(closest,null);
      const end=available.filter(u=>u.x===t.x).reduce(closest,null);
      const base=64*((t.y-anchor.top)*192+t.x-anchor.left);
      function profile(u){
        const dx=u.x-t.x,dy=u.y-t.y;
        if(!u.relief)return border(dem.get(u.parent).pixels,u.x,u.y,dx,dy);
        const start=base+64*(dx+dy*192)+(dx<0?63:0)+(dy<0?63*192:0);
        if(!dx||dy)return words.subarray(start,start+(dx?1:64));
        const edge=new Uint32Array(64);
        for(let j=0;j<64;j++)edge[j]=words[start+j*192];
        return edge;
      }
      const edge=profile(side||end||available.reduce(closest));
      if(side&&end){
        // Blend packed heights by inverse squared distance. The next
        // stitch replaces this temporary surface with the measured DEM.
        const other=profile(end);
        const a=new Uint8Array(edge.buffer,edge.byteOffset,256);
        const b=new Uint8Array(other.buffer,other.byteOffset,256);
        const read=(p,i)=>p[i]*65536+p[i+1]*256+p[i+2];
        const x0=64*(side.x-t.x)+(side.x<t.x?63:0);
        const y0=64*(end.y-t.y)+(end.y<t.y?63:0);
        for(let j=0;j<64;j++)for(let i=0;i<64;i++){
          const x2=(x0-i)**2,y2=(y0-j)**2,k=4*(base+192*j+i);
          const z=Math.round((read(a,4*j)*y2+read(b,4*i)*x2)/(x2+y2));
          out[k]=z>>16;out[k+1]=z>>8;out[k+2]=z;out[k+3]=255;
        }
        continue;
      }
      for(let j=0;j<64;j++){
        const dst=base+192*j;
        if(end)words.set(edge,dst);
        else words.fill(edge[side?j:0],dst,dst+64);
      }
    }
    const readyAt=partialAt;
    partialAt=undefined;
    demReady=true;heights(out,readyAt);
    // Both measured parents and explicit offline fallbacks are valid.
    // Publish only these tiles, leaving existing fades intact on a pan.
    for(const t of available)if(!t.grounded){
      t.grounded=true;
      if(t.decoded)t.born=performance.now();
    }
    dirty=true;
  }
  function flush(){
    if(partialAt!==undefined)stitch();
  }
  function scheduleStitch(){
    if(stitchPending)return;
    // A synchronous window shift can publish the carried grid before a
    // cache hit's microtask runs. Never replay that task on a new window.
    const publish=()=>{if(stitchPending===publish)stitch(false,true)};
    stitchPending=publish;
    Promise.resolve().then(publish);
  }
  async function unpackDem(data,signal,large=false){
    const bitmap=await createImageBitmap(new Blob([data],{type:large?'image/webp':'image/png'}),{colorSpaceConversion:'none'});
    try{
      signal.throwIfAborted();
      const size=large?512:256;
      if(bitmap.width&&(bitmap.width!==size||bitmap.height!==size))fail('decode');
      const ctx=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true});
      ctx.drawImage(bitmap,0,0);
      const bytes=ctx.getImageData(0,0,size,size).data;
      if(large){
        // Average Terrarium heights as integers. Interpolating the RGB
        // channels separately introduces steps at every 256 m carry.
        const read=i=>cityDemSample(bytes,i);
        for(let y=0,d=0;y<512;y+=2)for(let x=0;x<512;x+=2,d+=4){
          const i=4*(512*y+x);
          const a=read(i),b=read(i+4),c=read(i+2048),e=read(i+2052);
          const count=Number(!!a)+Number(!!b)+Number(!!c)+Number(!!e);
          const h=count?Math.round((a+b+c+e)/count):0;
          bytes[d]=h>>16;bytes[d+1]=(h>>8)&255;bytes[d+2]=h&255;bytes[d+3]=255;
        }
      }
      const samples=large?bytes.subarray(0,256*256*4):bytes;
      if(!fillCityDemGaps(samples))fail('decode');
      repairCityDem(samples);
      const pixels=new Uint32Array(bytes.buffer,bytes.byteOffset,256*256);
      return large?pixels.slice():pixels;
    }finally{bitmap.close()}
  }
  async function elevation(key,signal,received){
    // Once the bytes have arrived, a busy bitmap decoder is no longer
    // a network failure. The parent signal still cancels obsolete tiles.
    function unpack(data,large=false){
      received();
      return unpackDem(data,signal,large);
    }
    if(CityGeo.seeds.has(key)){
      try{return await unpack(await bytes(key,signal))}
      catch(error){if(!anchor.online||signal.aborted)throw error}
    }
    try{return await unpack(await remote(aws+key+'.png',signal,512*1024))}
    catch{
      signal.throwIfAborted();
      return unpack(await remote(versa+'elevation-raster/'+key,signal,1536*1024),true);
    }
  }
  async function load(t,vector){
    const ctrl=t.ctrl=new AbortController(),signal=ctrl.signal;
    const stopTimer=networkDeadline(()=>ctrl.abort('timeout'),vector?10500:9500);
    const current=()=>t.ctrl===ctrl&&(vector?tiles:dem).get(t.key)===t;
    let data;
    try{
      // The camera and worker need the same shore mask on either side
      // of a pack boundary, including empty responses.
      const coast=anchor.coast;
      if(vector&&!t.dry){
        if(!coast)t.dry=coastline(t);
        else coast.then(()=>{
          if(tiles.get(t.key)!==t||t.dry)return;
          t.dry=coastline(t);
          if(t.dry?.includes(0))t.water=true;
        });
      }
      data=recall(t.key);
      if(vector){
        if(!data&&!t.districts&&CityGeo.seeds.has(t.key)){
          try{data=await bytes(t.key,signal)}
          catch(error){if(t.decoded||!anchor.online||signal.aborted)throw error}
          if(!current())return;
          if(data)keep(t.key,data);
        }
        // A bundled city link can already decode its measured footprints
        // while the place index loads. Only infill needs its outlines.
        if(coast&&(!data||CityGeo.extensions.has(t.key))){
          await Promise.all([CityCatalog.ready,coast]);
          if(!current())return;
          signal.throwIfAborted();
        }
        let water;
        if(!data){
          t.districts??=CityGeo.regions(t.x,t.y);
          if(!t.decoded&&!t.inland&&typeof urbanCoverage!=='undefined'){
            // A direct street link can skip the overview. Start its local
            // supplement in parallel, never delay a measured response.
            water=urbanCoverage.prefetch(...Carto.xy(...CityGeo.geo(t.x+.5,t.y+.5)));
            if(water&&water!==waterRequest){
              waterRequest=water;
              water.then(()=>{if(waterRequest===water&&globalThis.cityWater)pump()},()=>{});
            }
          }
        }
        // Same local supplement in online, file:// and standalone builds.
        // Do not fetch it for a street refinement or another district.
        if(t.key==='14/4824/6159'&&!t.decoded&&t.census===undefined){
          const key=t.key+'.trees';
          t.census=recall(key);
          if(!t.census){
            // The street pack is ready. Give the optional tree census its
            // own short deadline, linked to cancellation of the parent tile.
            const trees=new AbortController(),cancel=()=>trees.abort();
            signal.addEventListener('abort',cancel,{once:true});
            const stop=networkDeadline(cancel,750);
            try{
              signal.throwIfAborted();
              t.census=await bytes(t.key,trees.signal,true);
            }catch{t.census=null}
            finally{
              stop();
              signal.removeEventListener('abort',cancel);
            }
            if(!current())return;
            if(t.census)keep(key,t.census);
          }
        }
        if(anchor.online&&(!data||CityGeo.extensions.has(t.key)))await vectors(t,signal);
        if(!current())return;
        if(water&&!t.layers?.length){
          // A stalled optional script must not hold a stream slot.
          await new Promise(resolve=>{
            const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve()};
            const timer=setTimeout(finish,750);
            signal.addEventListener('abort',finish,{once:true});
            water.then(finish,finish);
          });
          if(!current())return;
          signal.throwIfAborted();
        }
        t.buffer=data||new ArrayBuffer(0);
      }else{
        if(!data){
          data=await elevation(t.key,signal,stopTimer);
          signal.throwIfAborted();
          if(!current())return;
          keep(t.key,data);
        }
        t.pixels=data;scheduleStitch();
      }
    }catch(error){
      if(!current())return;
      t.issue=signal.reason==='timeout'?'timeout':error.issue||'missing';
      if(anchor.online&&vector&&!t.decoded){
        // A missing supplement must not discard a measured pack or earlier
        // provider. Never put a different street plan over a resident mesh.
        if(!data)t.districts??=CityGeo.regions(t.x,t.y);
        t.layers??=[];t.supplement=t.canFill=false;t.buffer=data||new ArrayBuffer(0);
        return;
      }
      if(!vector){
        for(const entry of tiles.values())if(entry.parent===t.key)relief(entry);
        scheduleStitch();
      }
      if(!t.decoded){
        t.error=true;
        const index=queue.indexOf(t);
        if(index!==-1)queue.splice(index,1);
      }
      if(closeRequest?.t===t)closeRequest=null;
      dirty=true;
    }finally{
      stopTimer();
      if(current()){
        t.ctrl=null;
        // A cache hit is synchronous. Drain these in a microtask so that
        // several ready parents share one DEM stitch and upload.
        Promise.resolve().then(pump);
      }
    }
  }
  // Keep the 3×3 resident window and the network budget unchanged. Within
  // it prefer the eye, the visible road ahead, then the sides of the lens.
  // A turn only reorders waiting work: never restart a download or worker.
  function prioritize(f){
    const l=f.lens;
    for(const t of queue){
      let priority=(t.x+.5-f.x)**2+(t.y+.5-f.y)**2;
      if(l?.close&&l.vc>.01){
        const x=t.x+.5-l.x,y=t.y+.5-l.y;
        const lead=.88*f.span*l.vc;
        const forward=(x-l.dx*lead)**2+(y-l.dy*lead)**2;
        const behind=Math.max(0,l.outside?.(t)??0);
        const eye=Math.abs(x)<=.5&&Math.abs(y)<=.5;
        priority+=l.close*Math.min(1,l.vc*2)*((eye?-1:forward+behind*6)-priority);
      }
      t.priority=priority;
    }
    queue.sort((a,b)=>a.priority-b.priority);
  }
  function update(f){
    if(grid&&!!anchor.online!==!!f.online)reset();
    // At the date line the same XYZ addresses move one full revolution
    // in the unwrapped window. Rebase before testing overlap or cancelling
    // in-flight work. Mesh coordinates and DEM parents are tile-local.
    if(grid){
      const shift=16384*Math.round((f.left-anchor.left)/16384);
      if(shift)for(const t of tiles.values())t.x+=shift;
    }
    anchor=f;
    const key=[f.left,f.top].join(':');
    if(grid===key){
      // The overview can also finish a retry after our prefetch failed.
      if(waterPack!==globalThis.cityWater)pump();
      if(queue.length>1&&f.lens)prioritize(f);
      // Spread an invisible approach over the existing camera frames.
      // Finish synchronously if the lens reaches it sooner than expected.
      if(pendingHeights.length){
        const count=f.ahead?Math.min(3,pendingHeights.length):pendingHeights.length;
        for(let i=0;i<count;i++)relief(pendingHeights.pop());
        if(!pendingHeights.length)stitch();
      }else if(reliefSource!==cityReliefSource()){
        reliefSource=cityReliefSource();
        for(const t of tiles.values())if(t.relief){stitch();break}
      }
      return;
    }
    const cold=!grid,carried=demReady||partialAt!==undefined;
    stitchPending=partialAt=undefined;
    grid=key;cancelDetail();demReady=false;
    if(discover&&![...tiles.values()].some(t=>t.ctrl&&t.x>=f.left&&t.x<f.left+3&&t.y>=f.top&&t.y<f.top+3)){
      discover.ctrl.abort();discover=null;
    }
    pendingHeights.length=0;
    const wanted=[],parents=new Set(),slots=new Set([0,1,2,3,4,5,6,7,8]);
    for(const [k,t] of tiles){
      if(t.x<f.left||t.y<f.top||t.x>=f.left+3||t.y>=f.top+3){
        if(t===active)releaseWorker();
        if(lastPatch?.t===t)lastPatch=undefined;
        t.ctrl?.abort();discard(t);tiles.delete(k);
      }else slots.delete(t.slot);
    }
    const overlap=carried&&tiles.size>0;
    for(let x=f.left;x<f.left+3;x++)for(let y=f.top;y<f.top+3;y++){
      const i=(x+16384)%16384,k='14/'+i+'/'+y,parent='12/'+(i>>2)+'/'+(y>>2);
      if(f.online||CityGeo.seeds.has(parent))parents.add(parent);
      // Prioritize the centre on a cold start.
      if(x===f.left+1&&y===f.top+1&&parents.has(parent)&&!dem.has(parent))dem.set(parent,{key:parent});
      let t=tiles.get(k);
      if(!t){
        const slot=slots.values().next().value;slots.delete(slot);
        tiles.set(k,t={x,y,slot,key:k,parent});
      }
      if(!t.relief&&(!parents.has(parent)||dem.get(parent)?.error))pendingHeights.push(t);
      if(!t.decoded&&!t.error&&t!==active)wanted.push(t);
    }
    queue=wanted;prioritize(f);
    for(const [k,t] of dem)if(!parents.has(k)){t.ctrl?.abort();dem.delete(k)}
    for(const t of queue)if(parents.has(t.parent)&&!dem.has(t.parent))dem.set(t.parent,{key:t.parent});
    for(const k of parents)if(!dem.has(k))dem.set(k,{key:k});
    // On a cold approach let the nearest bundled vector start ahead of
    // the DEM parents. pump() counts its controller against both limits.
    // Parse the one shared decoder while the first bytes are in flight.
    if(cold&&f.ahead&&queue.length&&CityGeo.seeds.has(queue[0].key)){
      load(queue[0],true);
      try{
        startWorker();
        const early=worker;
        early.onerror=()=>{if(worker===early&&!active)releaseWorker()};
      }catch{ /* decode() still handles a denied or unavailable worker. */ }
    }
    // Panning across a cached parent must not briefly flatten the terrain.
    // Publish a carried-over window before returning to the WebGL pass.
    if(!f.ahead||parents.size||!pendingHeights.length){
      while(pendingHeights.length)relief(pendingHeights.pop());
      stitch(overlap);
    }
    pump();
  }
  function refine(x,y,width){
    const t=[...tiles.values()].find(t=>t.x===Math.floor(x)&&t.y===Math.floor(y));
    if(!t?.born)return false;
    if(closeRequest?.t!==t)cancelDetail();
    closeRequest={t,x,y,focus:{x:x-t.x,y:y-t.y},width,span:anchor.span};
    pump();return true;
  }
  // Only spend idle worker time on the longer ground rays. Never displace
  // the eye patch, re-download a tile or queue work for an old heading.
  function extend(t,bands){
    if(active||closeRequest||queue.length||!t.born||t.ctrl||t.bandError)return false;
    const bytes=recall(t.key);
    if(!bytes&&!t.districts)return false;
    clearTimeout(workerTimeout);
    t.buffer=bytes||new ArrayBuffer(0);
    decode(t,{t,bands,focus:bands[0]});
    return true;
  }
  function issue(){
    for(const t of tiles.values())if(t.issue)return t.issue;
    for(const t of dem.values())if(t.issue)return t.issue;
    return '';
  }
  function loading(){
    return !!(active||queue.length||closeRequest||pendingHeights.length||
      [...tiles.values(),...dem.values()].some(t=>t.ctrl));
  }
  return {tiles,update,reset,flush,refine,extend,issue,loading,demReady:()=>demReady,demFailed:()=>[...dem.values()].some(t=>t.error)};
}
