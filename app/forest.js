'use strict';
// Rural roots and mapped features must agree on partial coverage, including
// the four-way junction when a diagonal district has not arrived yet.
const districtEdgeGLSL=`
float districtEdgeAlpha(vec2 uv,float center,vec2 edge,float corner){
  vec2 m=smoothstep(vec2(0.),vec2(.32),min(uv,1.-uv));
  return mix(mix(corner,edge.y,m.x),mix(edge.x,center,m.x),m.y);
}`;

// The image is top-down. Tree geometry measures height from the roots.
const foliageGLSL=`
uniform highp sampler2D foliage;
vec4 foliageSample(float index,vec2 uv){
  vec2 cell=vec2(mod(index,4.),floor(index*.25));
  vec2 p=vec2(uv.x,1.-uv.y);
  vec2 dx=dFdx(p)*512.,dy=dFdy(p)*512.;
  float lod=clamp(.5*log2(max(1.,max(dot(dx,dx),dot(dy,dy)))),0.,7.);
  // Keep the entire bilinear footprint inside the coarser of the two mips.
  float inset=exp2(ceil(lod))/1024.;
  vec4 c=textureLod(foliage,(cell+clamp(p,vec2(inset),vec2(1.-inset)))*.25,lod);
  return vec4(c.rgb/max(c.a,1./255.),c.a);
}
`;

const foliageCache=new WeakMap();
const foliageSize=2048,foliageLevels=8,foliageFadeMs=330;
function foliageStats(gl,stats,active){
  const entry=foliageCache.get(gl);
  stats.woodlandBytes=entry?.bytes||0;
  // Hold a still for the current decode, never for an idle atlas or its retry timer.
  if(active&&entry&&!entry.retry&&(!entry.ready||entry.revealUntil>performance.now()))stats.loading=true;
}
function releaseFoliage(gl){
  const entry=foliageCache.get(gl);
  if(!entry)return;
  foliageCache.delete(gl);
  if(entry.redraw)cancelAnimationFrame(entry.redraw);
  entry.controller?.abort();
  if(entry.resume){
    cancelAnimationFrame(entry.frame);
    entry.resume();
  }
  gl.canvas.removeEventListener('webglcontextlost',entry.lost);
  if(!gl.isContextLost())gl.deleteTexture(entry.texture);
}

// No other pass may inherit the row offset, even between two strips.
function uploadFoliage(gl,entry,image,y,rows){
  const {width,height}=image,target=gl.TEXTURE_2D;
  const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
  const alpha=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
  const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  const skip=gl.getParameter(gl.UNPACK_SKIP_ROWS);
  const left=gl.getParameter(gl.UNPACK_SKIP_PIXELS);
  try{
    gl.bindTexture(target,entry.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS,y);
    gl.texSubImage2D(target,0,0,y,width,rows,gl.RGBA,gl.UNSIGNED_BYTE,image);
    if(y+rows===height)gl.generateMipmap(target);
  }finally{
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS,skip);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,left);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,alpha);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
    gl.bindTexture(target,previous);
  }
}

async function loadFoliage(gl,entry){
  const controller=entry.controller=new AbortController();
  let image;
  try{
    let url;
    if(typeof atlasAsset==='function')url=atlasAsset('woodland');
    else if(location.protocol==='file:'){
      await atlasScript('terrain/base/ground-woodland.js');
      url=globalThis.woodlandAsset;
      delete globalThis.woodlandAsset;
      if(controller.signal.aborted)return;
    }else url=surfaceFiles.woodland;
    // ImageBitmap ignores the WebGL premultiply flag. Filter the crowns
    // with premultiplied edges in both the bitmap and Image paths.
    image=await loadImage(url,foliageSize,1,null,controller.signal,'premultiply');
    // Keep the Image fallback to one transfer to avoid repeated conversions.
    const step=image.close?256:image.height;
    for(let y=0;y<image.height;y+=step){
      if(y){
        await new Promise(resolve=>{
          entry.resume=resolve;
          entry.frame=requestAnimationFrame(resolve);
        });
        entry.resume=null;
      }
      if(foliageCache.get(gl)!==entry||gl.isContextLost())return;
      uploadFoliage(gl,entry,image,y,Math.min(step,image.height-y));
    }
    // Only ease in an atlas that was missing from an actual draw. A
    // completed prefetch must not dim a park as it comes into view.
    if(entry.waiting)entry.revealUntil=performance.now()+foliageFadeMs;
    entry.ready=true;
    dirty=true;
  }catch(error){
    if(foliageCache.get(gl)!==entry)return;
    entry.retry=performance.now()+15000;
    console.warn('Could not load woodland atlas',error);
  }finally{
    image?.close?.();
    entry.controller=null;
  }
}

function prepareFoliage(gl){
  let entry=foliageCache.get(gl);
  if(!entry){
    if(gl.isContextLost())return;
    const texture=gl.createTexture();
    if(!texture)return;
    entry={texture,ready:false,retry:0,bytes:0,lost:()=>releaseFoliage(gl)};
    foliageCache.set(gl,entry);
    gl.canvas.addEventListener('webglcontextlost',entry.lost);
    const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    // Both passes can bind the sampler before decode finishes. Replacing
    // an already sampled 1x1 image left late-arriving crowns transparent.
    gl.texStorage2D(gl.TEXTURE_2D,foliageLevels,gl.RGBA8,foliageSize,foliageSize);
    for(let i=0;i<foliageLevels;i++)entry.bytes+=4*(foliageSize>>i)**2;
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,foliageLevels-1);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D,previous);
    loadFoliage(gl,entry);
  }else if(entry.retry&&performance.now()>=entry.retry){
    entry.retry=0;
    loadFoliage(gl,entry);
  }
  return entry;
}

function bindFoliage(gl,uniform,unit){
  const entry=prepareFoliage(gl);
  if(!entry)return 0;
  gl.activeTexture(gl.TEXTURE0+unit);
  gl.bindTexture(gl.TEXTURE_2D,entry.texture);
  gl.uniform1i(uniform,unit);
  if(!entry.ready){entry.waiting=true;return 0}
  if(!entry.revealUntil)return 1;
  const left=entry.revealUntil-performance.now();
  if(left<=0){entry.revealUntil=0;return 1}
  // Both renderers can visit this atlas while the clock is paused.
  if(!entry.redraw)entry.redraw=requestAnimationFrame(()=>{entry.redraw=0;dirty=true});
  return ease01(1-left/foliageFadeMs);
}
