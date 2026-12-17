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
// The offline packer reads this JSON table too. Build inputs live outside
// terrain/ and must never be shown as loading frames.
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
  "observed":"terrain/base/observed.jpg",
  "hive":"terrain/hive.webp",
  "basin":"terrain/basin.webp",
  "ledge":"terrain/ledge.jpg"
});

async function startLocalWeather(meteo,live){
  // Wait for one actual paint opportunity before unpacking the GRIB grids.
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  if(typeof Forecast==='undefined'){
    if(location.protocol==='file:'){
      await Promise.allSettled([atlasScript('forecast.js'),atlasScript('observed.js'),atlasScript('weather-data.js')]);
    }else{
      globalThis.OBSERVED=surfaceFiles.observed;
      await atlasScript('forecast.js').catch(()=>{});
    }
  }
  // Missing local records are handled by the weather service. Its online
  // refresh and the user's offline switch still work independently.
  await meteo.start(live(),async signal=>{
    if(location.protocol==='file:'||typeof atlasEntries==='function')return Forecast.cachedAsync(signal);
    const r=await fetch('terrain/base/weather.grib2',{signal});
    if(!r.ok)throw Error('GFS '+r.status);
    return Forecast.cachedAsync(signal,await r.arrayBuffer());
  });
}

async function loadImage(src,w,aspect=.5,cache){
  const h=Math.round(w*aspect);
  // Decode directly at the texture size so several full camera frames
  // never accumulate in the browser's image cache.
  if(typeof createImageBitmap==='function'){
    try{
      // Avoid routing megabytes of base64 through a URL parser on each
      // reload of the outer relief. Decode the identical bytes in place.
      let data;
      const comma=src.indexOf(',');
      if(cache?.has(src))data=cache.get(src);
      else if(Uint8Array.fromBase64&&src.startsWith('data:image/')&&comma>0&&src.slice(comma-7,comma)===';base64'){
        data=new Blob([Uint8Array.fromBase64(src.slice(comma+1))],{type:src.slice(5,comma-7)});
      }else if(src.startsWith('data:')&&location.protocol==='file:'){
        const raw=atob(src.slice(comma+1)),bytes=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        data=new Blob([bytes],{type:src.slice(5,comma-7)});
      }else{
        const response=await fetch(src);
        if(!response.ok)throw Error('HTTP '+response.status);
        data=await response.blob();
      }
      const bitmap=await createImageBitmap(data,{resizeWidth:w,resizeHeight:h,resizeQuality:'medium'});
      cache?.set(src,data);
      return bitmap;
    }catch{ /* Local data URL restrictions, e.g. a strict file viewer */ }
  }
  const img=new Image();img.src=src;await img.decode();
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
  if(!globalThis.hiveImages){
    if(location.protocol!=='file:')return loadImage(surfaceFiles[key],size,1,hiveFiles);
    await (hiveArchive??=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='hive-data.js';
      script.onload=()=>{script.remove();resolve()};
      script.onerror=()=>{script.remove();hiveArchive=null;reject(Error(script.src))};
      document.head.append(script);
    }));
  }
  return loadImage(globalThis.hiveImages[key],size,1);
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
    if(typeof textures==='undefined')return surfaceFiles[k];
    return k==='realms'?reliefData:textures[k];
  }
  // Bound parallel decoding to avoid allocating multiple full-size bitmaps
  // while the driver links programs and the geometry worker is running.
  async function decode(){
    while(queue.length){
      const k=queue.shift();
      if(k==='materials'){
        try{
          if(typeof materialData==='undefined'&&location.protocol==='file:')await atlasScript('materials-data.js');
          const url=typeof materialData==='undefined'?surfaceFiles.materials:materialData;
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
