'use strict';
// Near detail stays compressed until the flight enters the last few kilometres.
// No new sampler slots. In this range the tiled atlas has replaced dayMap and
// the colony overview is invisible. Restore both bindings on the way back.
function groundCache(gl,redraw){
  const layers=['ground','ground-shape'].map((name,i)=>({
    name,unit:i?0:15,entry:i?3400:320,texture:null,wanted:false,failed:-Infinity,
    bytes:0,stamp:0,release:0
  }));
  let loading=false,raf=0;
  async function fetchNext(){
    const layer=layers.find(l=>l.wanted&&!l.texture&&performance.now()-l.failed>8000);
    if(!layer||loading||gl.isContextLost())return;
    loading=true;
    const {name,unit}=layer;
    let bitmap,texture;
    try{
      const compact=innerWidth<700||navigator.deviceMemory<=4||navigator.connection?.saveData;
      const size=compact?1024:2048;
      let url;
      if(typeof atlasAsset==='function')url=atlasAsset(name);
      else if(location.protocol==='file:'){
        await atlasScript('terrain/base/'+name+'.js');
        url=globalThis.groundAsset;
        delete globalThis.groundAsset;
      }else url='terrain/base/'+name+'.webp';
      bitmap=await loadImage(url,size,1);
      if(!layer.wanted||gl.isContextLost())return;
      texture=gl.createTexture();
      if(!texture)throw Error('WebGL texture');
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texStorage2D(gl.TEXTURE_2D,1+Math.log2(size),gl.RGBA8,size,size);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,bitmap);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      layer.bytes=Math.floor(size*size*16/3);
      layer.texture=texture;layer.stamp=performance.now();
      redraw();
    }catch(error){
      if(texture)gl.deleteTexture(texture);
      layer.failed=performance.now();
      console.warn('Could not load texture '+name,error);
    }finally{
      bitmap?.close?.();
      loading=false;fetchNext();
    }
  }
  function bind(scale,overview,day){
    for(const l of layers){
      l.wanted=scale>=l.entry||(l.wanted&&scale>=.59*l.entry);
      if(l.wanted&&l.release){clearTimeout(l.release);l.release=0}
      if(!l.wanted&&l.texture&&!l.release)l.release=setTimeout(()=>{
        l.release=0;
        if(!l.wanted&&l.texture){
          gl.deleteTexture(l.texture);
          l.texture=null;l.bytes=0;
        }
      },1800);
      gl.activeTexture(gl.TEXTURE0+l.unit);
      gl.bindTexture(gl.TEXTURE_2D,l.wanted&&l.texture?l.texture:l.unit?overview:day);
      l.amount=l.wanted&&l.texture?ease01((performance.now()-l.stamp)/360):0;
      if(l.wanted&&l.texture&&l.amount<1&&!raf)raf=requestAnimationFrame(()=>{raf=0;redraw()});
    }
    fetchNext();
    return layers;
  }
  return {bind,stats:()=>({loading,bytes:layers[0].bytes+layers[1].bytes,
    resident:layers.filter(l=>l.texture).map(l=>l.name)})};
}

// CPU coordinates are doubles. Reduce the position of the eye here, before
// conversion to GPU float. All periodic frequencies below divide 4096 metres.
function groundFrame(gl,frameLoc,detailLoc,fields,f){
  const radius=MODEL_RADIUS_KM*1000;
  const phase=x=>x*radius-Math.round(x*radius/4096)*4096;
  let sx=0,sy=0;
  const proximity=ease01((Math.log2(f.scale)-8.5)/2.3);
  if(proximity&&f.gain){
    const d=250/radius;
    sx=(heightAt(f.ex+d,f.ey)-heightAt(f.ex-d,f.ey))*f.gain/(2*d);
    sy=(heightAt(f.ex,f.ey+d)-heightAt(f.ex,f.ey-d))*f.gain/(2*d);
    // Ease exaggerated cliffs into a walkable ledge immediately at the eye.
    const k=1/Math.sqrt(1+14*(sx*sx+sy*sy));sx*=k;sy*=k;
  }
  gl.uniform4f(frameLoc,phase(f.ex),phase(f.ey),f.alt*radius,proximity);
  gl.uniform4f(detailLoc,sx,sy,fields[0].amount,fields[1].amount);
}

const groundHeightGLSL=`
  // Sub-grid relief follows the coarse elevation rather than replacing it.
  float groundRipple(vec2 point){
    vec2 p=point/4096.;
    return (textureLod(ridgeMap,p,4.).r-.48)*11.+
           (textureLod(ridgeMap,p*4.,1.).r-.48)*1.9+
           (textureLod(ridgeMap,p*64.,1.).r-.48)*.24;
  }
`;
const groundGLSL=`
  const float METRES=20000000.;
  uniform vec4 groundFrame, groundDetail;
  ${groundHeightGLSL}
  float rayGap(vec3 ro,vec3 rd,float t,float ripple,float strength){
    float metres=t*METRES;
    float w=groundFrame.w*(1.-smoothstep(220.,1650.,metres));
    float gap=0.;
    if(w<1.){
      vec3 p=ro+t*rd;
      gap=(p.z-heightAt(p.xy))*METRES;
    }
    if(w<=0.)return gap;
    vec2 offset=rd.xy*metres;
    float rise=dot(groundDetail.xy,offset);
    if(strength>0.)rise+=strength*(groundRipple(groundFrame.xy+offset)-ripple);
    return mix(gap,groundFrame.z+rd.z*metres-rise,w);
  }

  vec2 swatchUV(vec2 uv,vec2 cell,float mip){
    float gutter=.5*exp2(ceil(mip))/float(textureSize(hiveMap,0).x/2);
    return .5*(cell+clamp(fract(uv),gutter,1.-gutter));
  }
  // Diffuse, normal and height from the same material at the same LOD.
  vec3 groundSample(vec2 p,float span,float pixel,vec2 cell,vec3 ray,vec3 light,vec3 hill){
    float scale=span*(1.+cell.x*(1.-cell.y));
    vec2 uv=p/scale;
    float mip=clamp(log2(max(.001,pixel*.38*float(textureSize(hiveMap,0).x)/scale)),0.,6.);
    float shape=groundDetail.w*(1.-smoothstep(18.,125.,pixel));
    vec3 n=hill;
    float ao=1.;
    if(shape>0.){
      vec2 uv0=swatchUV(uv,cell,mip);
      vec3 map=textureLod(dayMap,uv0,mip).rgb-.5;
      if(pixel<.13){
        // Bounded parallax. Never divide by the grazing ray's tiny Z.
        vec2 shift=ray.xy*(.017*shape/max(.28,-ray.z));
        uv-=shift*map.b;
        map=textureLod(dayMap,swatchUV(uv,cell,mip),mip).rgb-.5;
      }
      n=normalize(hill+vec3(map.xy*vec2(1.,-1.)*shape*1.52,0.));
      ao+=clamp(map.b,-.39,.33)*.43*shape;
    }
    vec3 tint=textureLod(hiveMap,swatchUV(uv,cell,mip),mip).rgb;
    float diffuse=max(0.,dot(n,light));
    vec3 ambient=vec3(.39,.46,.54)*(.67+.33*max(n.z,0.));
    vec3 direct=vec3(.96,.865,.73)*diffuse;
    return tint*(ambient+direct)*ao;
  }
  // Use a physical baseline for normals. Differentiating a quantised R8 DEM
  // between adjacent pixels produces alternating flat and vertical stripes.
  vec3 fieldNormal(vec2 xy,vec2 p,float metres,float level){
    if(frustum.x<=0.||level<=.1)return vec3(0.,0.,1.);
    float w=groundFrame.w*(1.-smoothstep(220.,1650.,metres));
    vec2 g=vec2(0.);
    if(w<1.){
      const vec2 taps[4]=vec2[4](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1));
      // One shared lookup site also keeps shader compilation small.
      for(int i=0;i<min(4,terrainSteps);i++)g+=taps[i]*heightAt(xy+taps[i]*.000015);
      g/=.00003;
    }
    if(w>0.){
      vec2 e=vec2(clamp(.002*metres,.21,1.3),0.);
      vec2 delta=vec2(groundRipple(p+e)-groundRipple(p-e),groundRipple(p+e.yx)-groundRipple(p-e.yx));
      float amp=smoothstep(.15,7.,level)*(.74+min(3.,length(groundDetail.xy)*14.));
      g=mix(g,groundDetail.xy+amp*delta/(2.*e.x),w);
    }
    return normalize(vec3(-g,1.));
  }
  vec3 localSurface(vec2 xy,vec3 rd,float metres,float h,float ice){
    vec2 p=groundFrame.xy+rd.xy*metres;
    vec3 hill=fieldNormal(xy,p,metres,h*METRES);
    float grazing=max(.075,abs(dot(rd,hill)));
    float pixel=max(.0001,metres/(view.z*world.x*camera.w*grazing));
    vec3 base=plateAt(xy).rgb;
    vec3 solar=flightSun(xy);
    vec3 light=normalize(mix(vec3(-.69,-.47,.66),solar,sun.w));
    float day=mix(1.,smoothstep(-.19,.25,solar.z),sun.w);
    float relief=frustum.x>0.?h/frustum.x:0.;
    float warm=smoothstep(.055,.175,base.r-base.b);
    float pale=smoothstep(.46,.69,min(base.r,base.b))*(1.-warm);
    float cold=max(pale,max(ice,smoothstep(.295,.47,relief)*(1.-.84*warm)));
    float blue=smoothstep(.027,.112,base.b-base.r)*smoothstep(-.05,.049,base.b-base.g);
    // The plate has a much coarser shoreline than the ray-traced height.
    // Use colour to resolve flat beaches, never to paint water up a hill.
    float raised=smoothstep(.00008,.00075,relief);
    float land=max(1.-smoothstep(.34,.66,blue),max(cold,raised));
    vec3 result=vec3(0.);
    if(land<1.){
      float shoal=smoothstep(.14,.46,base.g-base.r);
      // A sloping shore can share a pixel with the horizontal water.
      // Project the wave footprint against sea level, not the cliff normal.
      // Differentiate the ray-plane hit along both pixel axes. A single
      // incidence correction blurs the sides of even a top-down view.
      float focal=view.z*world.x*camera.w;
      vec2 offset=vec2(gl_FragCoord.x,view.w-gl_FragCoord.y)-centerPx;
      float drop=max(.001*focal,eye.x*focal+eye.y*offset.y);
      float span=length(vec2(focal,eye.y*offset.x));
      float waterPixel=metres*max(.001,-rd.z)*max(drop,span)/(drop*drop);
      result=closeWater(base,p,max(.0001,waterPixel),rd,light,shoal);
    }
    if(land>0.){
      // A low frequency warp breaks up regular tiling. The two octaves
      // exchange roles continuously at every power-of-two crossing.
      vec2 u=p/4096.;
      float rock=textureLod(ridgeMap,u*2.,1.).r-.5;
      float grain=textureLod(ridgeMap,u*32.,1.).r-.5;
      float dry=warm*smoothstep(.24,.5,base.r);
      float cliff=smoothstep(.07,.34,1.-hill.z+.21*rock+.17*grain);
      float stone=max(cliff,smoothstep(.088,.21,relief+.063*rock+.024*grain));
      float frost=cold*(1.-cliff*.9);
      float desert=dry*(1.-cold);
      // Keep fractional coverage at the edge of each biome. Previously
      // a material threshold could paint a whole low hill in a flat colour.
      float bare=smoothstep(.24,.68,stone);
      float sand=smoothstep(.23,.71,desert)*(1.-smoothstep(.26,.72,cliff));
      float snow=smoothstep(.16,.83,frost);
      float lod=clamp(log2(max(.001,metres/21.)),0.,8.);
      float span=4.*exp2(floor(lod));
      vec2 warp=vec2(rock,textureLod(ridgeMap,u.yx*2.,1.).r-.5);
      vec2 q=p+warp*1.35;
      q+=vec2(.39,.24)*textureLod(ridgeMap,u*16.,3.).r;
      vec4 weights=vec4((1.-bare)*(1.-sand),bare*(1.-sand),sand,0.)*(1.-snow);
      weights.w=snow;
      vec3 soil=vec3(0.);
      for(int i=0;i<min(4,terrainSteps);i++){
        if(weights[i]<.001)continue;
        vec2 tile=vec2(i&1,i>>1);
        vec3 fine=groundSample(q,span,pixel,tile,rd,light,hill);
        vec3 coarse=groundSample(q,span*2.,pixel,tile,rd,light,hill);
        vec3 sampleColor=mix(fine,coarse,smoothstep(.0,1.,fract(lod)));
        if(i==0){
          float tuft=textureLod(ridgeMap,u*8.,1.).r;
          sampleColor=mix(sampleColor,vec3(.46,.365,.202),.35*smoothstep(.49,.85,tuft));
          sampleColor*=vec3(.81,.683,.76);
        }
        soil+=weights[i]*sampleColor;
      }
      // A wet texel of the low-resolution plate is not a useful albedo
      // for an elevated patch, even when the water blend is already zero.
      float dryPlate=1.-blue*raised;
      vec3 localTint=clamp((base+.17)/(.17+dot(base,vec3(.27,.57,.16))),.66,1.3);
      soil*=mix(vec3(1.),localTint,.29*(1.-cold)*dryPlate);
      float macro=textureLod(ridgeMap,u,2.).r-.5;
      soil*=clamp(.97+.21*macro+.26*rock+.13*grain,.65,1.26);
      soil=mix(soil,base*(.68+.54*max(0.,dot(light,hill))),.37*smoothstep(80.,2900.,metres)*dryPlate);
      soil=regionalDetail(soil,xy,METRES/pixel,relief,snow,sand);
      result=mix(result,soil,land);
    }
    vec3 night=vec3(.043,.064,.106)+result*vec3(.29,.36,.48);
    night+=lunarFill(flightUV(xy))*(vec3(.028,.045,.065)+.17*result);
    return mix(night,result,day)*material.z;
  }
`;
