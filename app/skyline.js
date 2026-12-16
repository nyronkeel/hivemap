'use strict';
// Far terrain for a stationary photo camera. The foreground remains the
// original z12 surface. The profile stores rise/run, not view-space angles.
function createSkyline(onReady){
  const R=6371008.8,rad=Math.PI/180,range=35000,cache=new Map();
  let pending,disposed=false;
  function cancel(){
    if(!pending)return;
    clearTimeout(pending.timer);
    pending.controller.abort();
    pending=null;
  }
  async function tile(job,z,x,y){
    const n=2**z,key=z+'/'+((x+n)%n)+'/'+y;
    if(cache.has(key)){
      const pixels=cache.get(key);
      cache.delete(key);cache.set(key,pixels);
      return pixels;
    }
    const {signal}=job.controller;
    const deadline=setTimeout(()=>job.controller.abort(),8000);
    try{
      const response=await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+key+'.png',
        {credentials:'omit',signal});
      if(!response.ok||+response.headers.get('content-length')>1048576)throw Error('DEM');
      const blob=await response.blob();
      if(blob.size>1048576)throw Error('DEM');
      signal.throwIfAborted();
      const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'});
      try{
        signal.throwIfAborted();
        if(bitmap.width!==256||bitmap.height!==256)throw Error('DEM size');
        const ctx=new OffscreenCanvas(256,256).getContext('2d',{willReadFrequently:true});
        ctx.drawImage(bitmap,0,0);
        const pixels=ctx.getImageData(0,0,256,256).data;
        if(cache.size>=3)cache.delete(cache.keys().next().value);
        cache.set(key,pixels);
        return pixels;
      }finally{bitmap.close()}
    }finally{clearTimeout(deadline)}
  }
  async function prepare(job){
    const lat=job.lat*rad,s=Math.sin(lat),c=Math.cos(lat),angle=range/R;
    // At most a 2 by 2 footprint, even near the latitude limit. Unwrapped
    // X is intentional: only the network tile address wraps at the date line.
    const z=Math.min(9,Math.floor(Math.log2(2*Math.PI*R*c/78000)));
    const size=256*2**z,k=size/(2*Math.PI),cx=(job.lon/360+.5)*size-.5;
    const row=sin=>size*.5-k*Math.atanh(sin)-.5;
    const dx=k*Math.asin(Math.sin(angle)/c);
    const left=Math.floor(cx-dx),top=Math.floor(row(Math.sin(lat+angle)));
    const right=Math.ceil(cx+dx),bottom=Math.ceil(row(Math.sin(lat-angle)));
    const width=right-left+1,grid=job.grid||new Float32Array(width*(bottom-top+1));
    // Keep only the cropped patch for height changes, including when a
    // four-tile corner exceeds the three raw tiles kept in the LRU.
    if(!job.grid)for(let ty=top>>8;ty<=bottom>>8;ty++)for(let tx=left>>8;tx<=right>>8;tx++){
      const pixels=await tile(job,z,tx,ty);
      if(job!==pending)return;
      const x0=Math.max(left,tx*256),x1=Math.min(right,tx*256+255);
      for(let y=Math.max(top,ty*256);y<=Math.min(bottom,ty*256+255);y++){
        let p=((y&255)*256+(x0&255))*4,i=(y-top)*width+x0-left;
        for(let x=x0;x<=x1;x++,p+=4)grid[i++]=pixels[p]*256+pixels[p+1]+pixels[p+2]/256-32768;
      }
    }
    job.grid=grid;
    const result=new Float32Array(512),steps=[];
    const step=R*c/k*.65;
    for(let d=2000;d<range+step;d+=step){
      const distance=Math.min(d,range);
      steps.push({distance,sin:Math.sin(distance/R),cos:Math.cos(distance/R)});
    }
    // Sample great-circle bearings in short batches. One camera rotation
    // can reuse the same 512 values regardless of field of view or pitch.
    function batch(first){
      if(job!==pending)return;
      for(let i=first;i<first+64;i++){
        const az=i*Math.PI/256,north=Math.cos(az),east=Math.sin(az);
        let slope=0;
        for(const q of steps){
          const v=s*q.cos+c*q.sin*north;
          const x=cx-left+k*Math.atan2(east*q.sin*c,q.cos-s*v),y=row(v)-top;
          const u=Math.floor(x),w=Math.floor(y),a=x-u,b=y-w,j=w*width+u;
          const h=(1-b)*(grid[j]*(1-a)+grid[j+1]*a)+b*(grid[j+width]*(1-a)+grid[j+width+1]*a);
          if(h>job.height)slope=Math.max(slope,(h-job.height)/q.distance);
        }
        result[i]=Math.min(1,slope);
      }
      if(first+64<512)job.timer=setTimeout(()=>batch(first+64),0);
      else{job.result=result;onReady()}
    }
    batch(0);
  }
  function sample(lat,lon,height,online){
    if(disposed||!online||!Number.isFinite(lat+lon+height)||Math.abs(lat)>84||Math.abs(lon)>180){
      cancel();return null;
    }
    if(pending&&Math.abs(lat-pending.lat)<.00025&&Math.abs(lon-pending.lon)<.00025&&
       Math.abs(height-pending.height)<.5&&(!pending.retry||Date.now()<pending.retry))return pending.result;
    const grid=pending&&lat===pending.lat&&lon===pending.lon?pending.grid:null;
    cancel();
    const job=pending={lat,lon,height,grid,controller:new AbortController(),result:null};
    job.timer=setTimeout(()=>prepare(job).catch(()=>{
      if(pending===job)job.retry=Date.now()+60000;
    }),180);
    return null;
  }
  function dispose(){disposed=true;cancel();cache.clear()}
  return {sample,dispose};
}
