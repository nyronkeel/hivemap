'use strict';
// Navigation-relative timings for a fresh tab or a repeat visit. FCP can
// refer to the loading UI. The map-ready mark is made by the app only after
// submitting the first map frame and enabling interaction.
const atlasBoot={loaderMs:performance.now()};
function markAtlasReady(){
  if(atlasBoot.readyMs!=null)return;
  atlasBoot.readyMs=performance.now();
  performance.mark('atlas-ready');
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    atlasBoot.afterPaintMs=performance.now();
    performance.mark('atlas-after-paint');
  }));
}
window.atlasStartup=()=>{
  const nav=performance.getEntriesByType('navigation')[0];
  const cutoff=atlasBoot.readyMs??performance.now();
  const files=performance.getEntriesByType('resource').filter(entry=>
    entry.responseEnd<=cutoff&&/^https?:/.test(entry.name)&&new URL(entry.name).origin===location.origin);
  const sum=field=>files.reduce((n,entry)=>n+entry[field],nav?.[field]||0);
  return {...atlasBoot,fcpMs:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null,
    requests:files.length,transferSize:sum('transferSize'),encodedBytes:sum('encodedBodySize'),
    cached:files.filter(f=>f.transferSize===0&&f.encodedBodySize>0).length};
};
function atlasScript(src){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=src;
    script.onload=()=>{script.remove();resolve()};
    script.onerror=()=>{script.remove();reject(Error(src))};
    document.head.append(script);
  });
}
// Resolve once before loading any base images or starting a tile request.
// A query parameter also works in portable and storage-restricted browsers.
window.surfaceSource=(()=>{
  const requested=(location.protocol==='file:'&&window.history?.state?.hiveView?.source)||
    new URLSearchParams(location.search).get('surface');
  if(requested==='generated'||requested==='original')return requested;
  try{if(window.localStorage?.getItem('hivemap.surface')==='generated')return 'generated'}catch{}
  return 'original';
})();
const surfacePrefix=window.surfaceSource==='generated'?'generated/':'';

// The offline packer reads these JSON tables too. The land mask and 53
// projected tiles are byte-identical across the two sets. Always share
// those, the outer worlds, the Moon and the numerical elevation fields.
const chartLayers=Object.freeze(["day","lights","ice","materials"]);
const sharedChartTiles=new Set([
  "4/3/4","4/5/12","4/7/13","5/3/15","5/3/16","5/4/12","5/4/15","5/5/9",
  "5/5/12","5/5/14","5/6/8","5/6/9","5/6/14","5/7/8","5/7/9","5/7/13",
  "5/8/9","5/8/23","5/9/10","5/10/24","5/10/25","5/11/24","5/13/26","5/13/27",
  "5/14/26","5/14/27","5/15/26","5/15/27","5/15/28","5/16/27","5/16/28","5/18/5",
  "5/18/6","5/18/8","5/19/5","5/19/6","5/20/5","5/20/6","5/21/6","5/21/7",
  "5/22/6","5/22/7","5/22/20","5/23/7","5/24/7","5/24/23","5/24/24","5/26/21",
  "5/27/19","5/28/16","7/63/63","7/63/64","7/64/63"
]);
const surfaceFiles=Object.freeze({
  "ice":"terrain/base/ice-gpu.png",
  "moon":"terrain/base/moon-gpu.png",
  "lights":"terrain/base/lights.jpg",
  "land":"terrain/base/land.png",
  "elevation":"terrain/base/elevation-gpu.png",
  "day":"terrain/base/day.jpg",
  "overview":"terrain/base/bays.webp",
  "realms":"terrain/relief.webp",
  "materials":"terrain/base/materials.jpg",
  "hive":"terrain/hive.webp",
  "basin":"terrain/basin.webp",
  "ledge":"terrain/ledge.jpg"
});
function surfacePath(key){
  const file=surfaceFiles[key];
  return surfacePrefix&&chartLayers.includes(key)?file.replace('terrain/','terrain/'+surfacePrefix):file;
}

async function startLocalWeather(meteo){
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  let script;
  const decoder=()=>script??=atlasScript('forecast.js').catch(error=>{script=null;throw error});
  await meteo.start(async signal=>{
    if(typeof Forecast==='undefined'){
      await decoder();
      if(location.protocol==='file:')await atlasScript('weather-data.js');
    }
    if(location.protocol==='file:'||typeof atlasEntries==='function')return Forecast.cachedAsync(signal);
    const r=await fetch('terrain/base/weather.grib2',{signal});
    if(!r.ok)throw Error('GFS '+r.status);
    return Forecast.cachedAsync(signal,await r.arrayBuffer());
  },async (time,signal)=>{
    if(typeof Forecast==='undefined')await decoder();
    return Forecast.fetchAt(time,signal);
  });
}

async function loadImage(src,w,aspect=.5,cache,signal){
  const h=Math.round(w*aspect);
  let data;
  // Decode directly at the texture size so several full camera frames
  // never accumulate in the browser's image cache.
  if(typeof createImageBitmap==='function'){
    try{
      // Avoid routing megabytes of base64 through a URL parser on each
      // reload of the outer relief. Decode the identical bytes in place.
      const comma=src.indexOf(',');
      if(cache?.has(src))data=await cache.get(src);
      else if(Uint8Array.fromBase64&&src.startsWith('data:image/')&&comma>0&&src.slice(comma-7,comma)===';base64'){
        data=new Blob([Uint8Array.fromBase64(src.slice(comma+1))],{type:src.slice(5,comma-7)});
      }else if(src.startsWith('data:')&&location.protocol==='file:'){
        const raw=atob(src.slice(comma+1)),bytes=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        data=new Blob([bytes],{type:src.slice(5,comma-7)});
      }else{
        const response=await fetch(src,{signal});
        if(!response.ok)throw Error('HTTP '+response.status);
        data=await response.blob();
      }
      const bitmap=await createImageBitmap(data,{resizeWidth:w,resizeHeight:h,resizeQuality:'medium'});
      cache?.set(src,data);
      return bitmap;
    }catch(error){
      // Avoid issuing a second network request after a missing or timed
      // out cliff texture. A local file viewer can still require Image.
      if(signal&&(signal.aborted||!data&&location.protocol!=='file:'))throw error;
    }
  }
  const img=new Image();
  const url=signal&&data?URL.createObjectURL(data):null;
  try{
    img.src=url||src;await img.decode();
    if(url&&!signal.aborted)cache?.set(src,data);
  }finally{if(url)URL.revokeObjectURL(url)}
  if(img.width===w)return img;
  const c=layer(w,h);c.drawImage(img,0,0,w,h);return c.canvas;
}

// Keep the colour and elevation of the outlying worlds out of the initial
// payload. HTTP uses the raw WebP files, file: gets one deferred local script.
let hiveArchive;
// Keep just the three compressed responses for the life of this tab.
// The decoded images and the large GPU textures are still released on exit.
const hiveFiles=new Map();
async function hiveImage(key,size){
  const request=new AbortController();
  let timer;
  const deadline=new Promise((_,reject)=>{
    timer=setTimeout(()=>{
      request.abort();
      reject(Error('Hive image timed out'));
    },12000);
  });
  const image=decodeHive(key,size,request.signal).then(result=>{
    // createImageBitmap itself cannot be aborted.
    if(request.signal.aborted)result.close?.();
    return result;
  });
  try{return await Promise.race([image,deadline])}
  finally{clearTimeout(timer)}
}
async function decodeHive(key,size,signal){
  if(!globalThis.hiveImages){
    if(location.protocol!=='file:')return loadImage(surfaceFiles[key],size,1,hiveFiles,signal);
    await (hiveArchive??=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='hive-data.js';
      signal.addEventListener('abort',()=>script.onerror(),{once:true});
      script.onload=()=>{script.remove();resolve()};
      script.onerror=()=>{script.remove();hiveArchive=null;reject(Error(script.src))};
      document.head.append(script);
    }));
  }
  return loadImage(globalThis.hiveImages[key],size,1,null,signal);
}

// Retain the compressed base responses within this document only. A
// renderer rebuild must work even when connectivity has since dropped.
const surfaceBlobs=new Map();
async function loadSurfaceImages(small,webgl=true){
  atlasBoot.decodeStartMs=performance.now();
  if(location.protocol==='file:'){
    const scripts=[];
    if(typeof textures==='undefined')scripts.push('textures.js');
    if(webgl&&typeof reliefData==='undefined')scripts.push('relief.js');
    await Promise.all(scripts.map(atlasScript));
  }
  const cache=location.protocol==='file:'?null:surfaceBlobs;
  const width=small?2048:4096;
  const images={},queue=['ice','moon','lights','land','elevation','day','overview'];
  // Canvas never reads the height mask or the fine detail sampler.
  if(webgl)queue.push('realms','materials');
  function source(k){
    if(typeof textures==='undefined')return surfacePath(k);
    return k==='realms'?reliefData:(textures[k]??chartTextures[k]);
  }
  // Keep the network busy even when driver setup stalls bitmap decoding.
  // Request only the selected source set. CPU recovery shares in-flight bytes.
  if(cache&&typeof textures==='undefined'&&typeof createImageBitmap==='function'){
    for(const k of queue){
      const src=surfacePath(k);
      if(cache.has(src))continue;
      const bytes=fetch(src).then(r=>{
        if(!r.ok)throw Error('HTTP '+r.status);
        return r.blob();
      });
      cache.set(src,bytes);
      bytes.catch(()=>{if(cache.get(src)===bytes)cache.delete(src)});
    }
  }
  // Bound parallel decoding to avoid allocating multiple full-size bitmaps
  // while the driver links programs and the geometry worker is running.
  async function decode(){
    while(queue.length){
      const k=queue.shift();
      if(k==='materials'){
        try{
          if(typeof materialData==='undefined'&&location.protocol==='file:')await atlasScript('materials-data.js');
          const url=typeof materialData==='undefined'?surfacePath('materials'):materialData;
          images.materials=await loadImage(url,2048,.5,cache);
        }catch(e){console.warn('Optional texture unavailable',e)}
        continue;
      }
      const size=k==='day'||k==='land'?width:k==='lights'?Math.min(width,3072):
        k==='moon'?800:k==='overview'&&small?1536:k==='realms'&&small?1024:k==='ice'&&small?1280:2048;
      const image=await loadImage(source(k),size,k==='ice'?.75:k==='overview'||k==='realms'?1:.5,cache);
      if(k==='moon'){moon=makeMoon(image);image.close?.()}
      else images[k]=image;
    }
  }
  const results=await Promise.allSettled([decode(),decode()]);
  const failed=results.find(r=>r.status==='rejected');
  if(failed){
    for(const image of Object.values(images))image.close?.();
    throw failed.reason;
  }
  atlasBoot.imagesMs=performance.now();
  return images;
}

// Give user input priority over a continuation of CPU or GPU setup work.
function yieldToInput(){
  return globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
}
