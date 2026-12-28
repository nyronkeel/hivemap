'use strict';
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
function foliageStats(gl,stats,active){
  const entry=foliageCache.get(gl);
  stats.woodlandBytes=entry?.bytes||0;
  // Hold a still for the current decode, never for an idle atlas or its retry timer.
  if(active&&entry&&!entry.ready&&!entry.retry)stats.loading=true;
}
function releaseFoliage(gl){
  const entry=foliageCache.get(gl);
  if(!entry)return;
  foliageCache.delete(gl);
  gl.canvas.removeEventListener('webglcontextlost',entry.lost);
  if(!gl.isContextLost())gl.deleteTexture(entry.texture);
}

async function loadFoliage(gl,entry){
  try{
    const image=new Image();
    if(typeof atlasAsset==='function')image.src=atlasAsset('woodland');
    else if(location.protocol==='file:'){
      await atlasScript('terrain/base/ground-woodland.js');
      image.src=globalThis.woodlandAsset;
      delete globalThis.woodlandAsset;
    }else image.src=surfaceFiles.woodland;
    await image.decode();
    if(foliageCache.get(gl)!==entry||gl.isContextLost())return;
    // The download can complete during another pass. Preserve its texture
    // unit and pixel-store flags. Premultiply before filtering transparent edges.
    const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
    const alpha=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    try{
      gl.bindTexture(gl.TEXTURE_2D,entry.texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(gl.TEXTURE_2D);
    }finally{
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,alpha);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
      gl.bindTexture(gl.TEXTURE_2D,previous);
    }
    entry.bytes=0;
    for(let i=0;i<=7;i++)entry.bytes+=4*(image.naturalWidth>>i)*(image.naturalHeight>>i);
    entry.ready=true;
    dirty=true;
  }catch(error){
    if(foliageCache.get(gl)!==entry)return;
    entry.retry=performance.now()+15000;
    console.warn('Could not load woodland atlas',error);
  }
}

function prepareFoliage(gl){
  let entry=foliageCache.get(gl);
  if(!entry){
    if(gl.isContextLost())return;
    const texture=gl.createTexture();
    if(!texture)return;
    entry={texture,ready:false,retry:0,lost:()=>releaseFoliage(gl)};
    foliageCache.set(gl,entry);
    gl.canvas.addEventListener('webglcontextlost',entry.lost);
    const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    // A complete, transparent sampler even while the atlas is downloading.
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,7);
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
  if(!entry)return false;
  gl.activeTexture(gl.TEXTURE0+unit);
  gl.bindTexture(gl.TEXTURE_2D,entry.texture);
  gl.uniform1i(uniform,unit);
  return entry.ready;
}
