'use strict';
// Rural roots and mapped features must agree on partial coverage, including
// the four-way junction when a diagonal district has not arrived yet.
const districtEdgeGLSL=`
float districtEdgeAlpha(vec2 uv,float center,vec2 edge,float corner){
  vec2 m=smoothstep(vec2(0.),vec2(.32),min(uv,1.-uv));
  return mix(mix(corner,edge.y,m.x),mix(edge.x,center,m.x),m.y);
}`;

const districtHeightGLSL=`
  uniform highp sampler2DArray heights;
  float heightAt(ivec2 p){return texelFetch(heights,ivec3(min(p,ivec2(192)),0),0).r;}
  float elevation(vec2 p){
    // Interpolate on the same triangle as the road, including at the eye.
    vec2 g=clamp(p*64.,0.,192.);
    ivec2 i=ivec2(g);vec2 uv=fract(g);
    float z=heightAt(i);
    if(all(equal(uv,vec2(0.))))return z;
    float m=min(uv.x,uv.y);
    return z*(1.-max(uv.x,uv.y))+m*heightAt(i+1)
           +abs(uv.x-uv.y)*heightAt(i+(uv.x>uv.y?ivec2(1,0):ivec2(0,1)));
  }
`;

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
  if(active&&entry&&!entry.retry&&(!entry.ready||entry.modelPending||entry.revealUntil>performance.now()))stats.loading=true;
}
function releaseFoliage(gl){
  const entry=foliageCache.get(gl);
  if(!entry)return;
  foliageCache.delete(gl);
  if(entry.redraw)cancelAnimationFrame(entry.redraw);
  entry.controller?.abort();
  entry.models?.dispose();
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
  if(typeof atlasScript==='function'||globalThis.hiveTrees)loadTreeModels(gl,entry);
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

// All levels use the same yaw, root and height. Only wind moves the tips.
// World-space normals and the branch UVs come from the imported mesh.
const treeShapeGLSL=`
layout(location=2) in vec4 sprig;
vec3 treeBranch(vec4 vertex,vec4 axis,float seed,float wind,vec2 u,out vec3 normal){
  mat2 yaw=mat2(u,vec2(-u.y,u.x));
  float width=.87+.26*fract(seed*17.3);
  normal=vec3(yaw*axis.xy,width*axis.z);
  vec2 offset=width*yaw*vertex.xy+vec2(.73,.41)*(wind*vertex.z*vertex.z);
  return vec3(offset,vertex.z-.015);
}
vec3 treeBranch(vec4 vertex,vec4 axis,float seed,float wind,out vec3 normal){
  float a=seed*43.89;
  return treeBranch(vertex,axis,seed,wind,vec2(cos(a),sin(a)),normal);
}
`;
const treeSurfaceGLSL=`
vec3 treeSurface(vec2 uv,vec3 n,vec3 sun,float seed,float direct){
  vec4 texel=texture(foliage,uv);
  float limit=mix(.34,.11,smoothstep(.0008,.009,length(fwidth(uv))));
  if(texel.a<limit)discard;
  vec3 colour=texel.rgb/texel.a;
  vec3 axis=normalize(n);
  float incidence=dot(axis,sun);
  float leaf=step(.5,uv.x);
  // Skylight falls off towards the base. Only thin foliage transmits
  // light from behind. Bark uses the outward-facing normal alone.
  float sky=mix(.90,.77+.23*axis.z,leaf);
  float diffuse=max(0.,incidence)+leaf*.32*max(0.,-incidence);
  vec3 tint=mix(vec3(.86,.94,1.),vec3(1.12,1.03,.88),fract(5.1*seed));
  return colour*tint*mix(sky,.64*sky+.63*diffuse,direct);
}
`;

// Interleave normalized geometry once. Coordinates in the asset use a
// Z-up tree of unit height. Each model gets one quadrant per material.
function treeGeometry(mesh,species){
  function bytes(s){
    return Uint8Array.fromBase64?Uint8Array.fromBase64(s):Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  }
  const raw=bytes(mesh.vertices),view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  const buffer=new Float32Array(raw.length/14*8);
  for(let i=0,k=0;i<raw.length;i+=14,k+=8){
    for(let j=0;j<3;j++){
      buffer[k+j]=view.getInt16(i+2*j,true)/32767;
      buffer[k+4+j]=view.getInt8(i+6+j)/127;
    }
    buffer[k+3]=(raw[i+9]+view.getUint16(i+10,true)/65535)*.5;
    buffer[k+7]=(species+view.getUint16(i+12,true)/65535)*.5;
  }
  const data=new THREE.InterleavedBuffer(buffer,8);
  const indices=bytes(mesh.indices);
  const g=new THREE.InstancedBufferGeometry();
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(indices.buffer,indices.byteOffset,indices.length/2),1));
  g.setAttribute('extra',new THREE.InterleavedBufferAttribute(data,4,0));
  g.setAttribute('sprig',new THREE.InterleavedBufferAttribute(data,4,4));
  g.bytes=buffer.byteLength+indices.byteLength;
  return g;
}

// Count in tile-local metres once, before the instance buffer is uploaded.
// A view changes which zones are visible, never the order or seed of a tree.
function treeZones(roots,span){
  const zones=[];
  if(!roots.length)return {zones,sorted:roots};
  // At z14 a tile spans at most 2446 m. The outermost cell may be partial.
  const scale=span/128,side=Math.max(1,Math.ceil(scale));
  const offsets=new Uint32Array(side*side);
  function cell(i){
    const x=Math.min(side-1,Math.max(0,roots[i]*scale|0));
    const y=Math.min(side-1,Math.max(0,roots[i+1]*scale|0));
    return y*side+x;
  }
  let previous=0,ordered=true;
  for(let i=0;i<roots.length;i+=4){
    const id=cell(i);
    if(id<previous)ordered=false;
    offsets[id]+=4;
    previous=id;
  }
  let sorted=roots;
  if(!ordered){
    sorted=new Float32Array(roots.length);
    // Reuse counts as write heads. After scattering each is the exclusive
    // end of a contiguous range in the same buffer used by the far pass.
    for(let i=0,start=0;i<offsets.length;i++){
      const count=offsets[i];
      offsets[i]=start;
      start+=count;
    }
    for(let i=0;i<roots.length;i+=4){
      const id=cell(i),j=offsets[id];
      sorted[j]=roots[i];sorted[j+1]=roots[i+1];
      sorted[j+2]=roots[i+2];sorted[j+3]=roots[i+3];
      offsets[id]+=4;
    }
  }
  for(let k=0,start=0;k<offsets.length;k++){
    const end=ordered?start+offsets[k]:offsets[k];
    if(start===end)continue;
    let x0=1,y0=1,x1=0,y1=0,h=0;
    for(let i=start;i<end;i+=4){
      const x=sorted[i],y=sorted[i+1];
      x0=Math.min(x0,x);x1=Math.max(x1,x);
      y0=Math.min(y0,y);y1=Math.max(y1,y);
      h=Math.max(h,sorted[i+2]);
    }
    zones.push({x0,y0,x1,y1,h,roots:sorted.subarray(start,end)});
    start=end;
  }
  return {zones,sorted};
}

// Limit instance uploads, not the population. Draw another batch if an
// exceptionally dense park fills the buffer. No per-root allocations.
function treeBatches(gl,source,texture){
  let bytes=0;
  const levels=source.models.flatMap((model,species)=>model.map((mesh,lod)=>{
    const g=treeGeometry(mesh,species);
    const roots=new THREE.InstancedBufferAttribute(new Float32Array(4*[128,384,1536][lod]),4);
    const site=new THREE.InstancedBufferAttribute(new Float32Array(roots.array.length),4);
    roots.setUsage(THREE.DynamicDrawUsage);
    site.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('pos',roots);
    g.setAttribute('site',site);
    bytes+=g.bytes+roots.array.byteLength+site.array.byteLength;
    return {g,roots,site,count:0,first:roots.array.length,last:0};
  }));
  function flush(batch,material){
    if(!batch.count)return;
    const {roots,g,count}=batch;
    if(batch.last>batch.first){
      for(const field of [roots,batch.site]){
        field.clearUpdateRanges();
        field.addUpdateRange(batch.first,batch.last-batch.first);
        field.needsUpdate=true;
      }
      batch.first=roots.array.length;
      batch.last=0;
    }
    g.instanceCount=count;
    renderMapMesh(gl,g,material);
    batch.count=0;
  }
  function plant(material,x,y,h,seed,d2,focal,ground=0,opacity=1){
    // Estimate projected height in CSS pixels. Changing the lens can
    // reveal more branches, but a change in render scale cannot.
    const size=Math.min(1.65,Math.max(.56,h*focal/6500))*(.91+.18*((seed*31)%1));
    const lod=d2<(23*size)**2?0:d2<(68*size)**2?1:2;
    const batch=levels[(seed<.72?0:3)+lod],{roots}=batch;
    if(batch.count===roots.count)flush(batch,material);
    const a=roots.array,b=batch.site.array,i=4*batch.count++;
    // Compact the attributes per plant, once for every branch on the GPU.
    // Compare at storage precision to avoid dirtying a stationary stand.
    ground=Math.fround(ground);opacity=Math.fround(opacity);
    if(a[i]===x&&a[i+1]===y&&a[i+2]===h&&a[i+3]===seed&&b[i]===ground&&b[i+1]===opacity)return;
    batch.first=Math.min(batch.first,i);
    batch.last=i+4;
    b[i]=ground;b[i+1]=opacity;
    if(a[i+3]!==seed||!b[i+2]&&!b[i+3]){
      b[i+2]=Math.cos(seed*43.89);b[i+3]=Math.sin(seed*43.89);
    }
    a[i]=x;a[i+1]=y;a[i+2]=h;a[i+3]=seed;
  }
  function finish(material){
    // Populate depth with both species in front before shading the
    // overlapping crowns behind them.
    for(let i=0;i<3;i++){
      flush(levels[i],material);
      flush(levels[i+3],material);
    }
  }
  function bind(){
    gl.activeTexture(gl.TEXTURE12);
    gl.bindTexture(gl.TEXTURE_2D,texture);
  }
  function dispose(){
    for(const {g} of levels)g.dispose();
    if(!gl.isContextLost())gl.deleteTexture(texture);
  }
  return {plant,finish,bind,dispose,bytes:bytes+source.size**2*4*(1-4**-6)/.75};
}

let treeRequest;
async function loadTreeModels(gl,entry){
  if(entry.models||entry.modelPending||performance.now()<(entry.modelRetry||0))return;
  entry.modelPending=true;
  let image,texture;
  try{
    if(!globalThis.hiveTrees){
      treeRequest??=atlasScript('terrain/base/tree-models.js').finally(()=>{treeRequest=null});
      await treeRequest;
    }
    const source=globalThis.hiveTrees;
    if(foliageCache.get(gl)!==entry)return;
    image=await loadImage(source.atlas,source.size,1,null,undefined,'premultiply');
    if(foliageCache.get(gl)!==entry||gl.isContextLost())return;
    texture=gl.createTexture();
    if(!texture)throw Error('Tree atlas allocation failed');
    const target=gl.TEXTURE_2D,previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(target,texture);
    gl.texStorage2D(target,6,gl.RGBA8,source.size,source.size);
    gl.texParameteri(target,gl.TEXTURE_MAX_LEVEL,5);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.bindTexture(target,previous);
    // Space atlas uploads over frames like the district cutouts.
    for(let y=0;y<source.size;y+=512){
      if(y)await new Promise(resolve=>requestAnimationFrame(resolve));
      if(foliageCache.get(gl)!==entry||gl.isContextLost()){
        if(!gl.isContextLost())gl.deleteTexture(texture);
        return;
      }
      uploadFoliage(gl,{texture},image,y,Math.min(512,source.size-y));
    }
    entry.models=treeBatches(gl,source,texture);
    entry.bytes+=entry.models.bytes;
    texture=null;
    dirty=true;
  }catch(error){
    if(texture&&!gl.isContextLost())gl.deleteTexture(texture);
    entry.modelRetry=performance.now()+15000;
    console.warn('Could not load 3D trees',error);
  }finally{
    image?.close?.();
    entry.modelPending=false;
  }
}
