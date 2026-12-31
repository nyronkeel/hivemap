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
      const prefix=typeof surfacePrefix==='undefined'?'':surfacePrefix;
      if(typeof atlasAsset==='function')url=atlasAsset(prefix+name);
      else if(location.protocol==='file:'){
        await atlasScript('terrain/'+prefix+'base/'+name+'.js');
        url=globalThis.groundAsset;
        delete globalThis.groundAsset;
      }else url='terrain/'+prefix+'base/'+name+'.webp';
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
      redraw();
      console.warn('Could not load texture '+name,error);
    }finally{
      bitmap?.close?.();
      loading=false;fetchNext();
    }
  }
  // Blend for a bounded time. A spatial blend alone can trace the same
  // terrain twice on every frame of a long sideways flight. Separate
  // enter/leave thresholds also keep small zoom reversals from flickering.
  const enterScale=1280,leaveScale=1024;
  // Give an actual descent an extra octave to link the ground and boats.
  // Otherwise wait until just before the first possible ground blend.
  function needsProgram(scale,approach){
    return scale>=leaveScale||scale>leaveScale*.5&&approach?.scale>=enterScale;
  }
  let near=false,progress=0,stamp;
  function blend(scale,ready){
    const now=performance.now();
    const available=ready&&layers[0].amount>0;
    const target=available&&scale>=(near?leaveScale:enterScale);
    if(!available||scale<=320)progress=0;
    else if(scale>=3000)progress=1;
    else if(stamp!==undefined&&target===near){
      progress=Math.min(1,Math.max(0,progress+(target?1:-1)*(now-stamp)/320));
    }
    // A fast approach can cross the entire band in less than 320 ms.
    // Meet both ends continuously even when the frame rate is low.
    if(available&&scale>1600)progress=Math.max(progress,Math.min(1,(scale-1600)/1400));
    if(scale<768)progress=Math.min(progress,Math.max(0,(scale-320)/448));
    stamp=now;near=target;
    if(progress!==Number(near)&&!raf)raf=requestAnimationFrame(()=>{raf=0;redraw()});
    return layers[0].amount*ease01(progress);
  }
  function bind(scale,overview,day,destination=0){
    for(const l of layers){
      // Upload during a known descent. Keep the two shared sampler slots
      // on the overview until we actually cross each detail threshold.
      l.visible=scale>=l.entry||!!l.visible&&scale>=.59*l.entry;
      l.wanted=l.visible||destination>=l.entry;
      if(l.wanted&&l.release){clearTimeout(l.release);l.release=0}
      if(!l.wanted&&l.texture&&!l.release)l.release=setTimeout(()=>{
        l.release=0;
        if(!l.wanted&&l.texture){
          gl.deleteTexture(l.texture);
          l.texture=null;l.bytes=0;
        }
      },1800);
      gl.activeTexture(gl.TEXTURE0+l.unit);
      gl.bindTexture(gl.TEXTURE_2D,l.visible&&l.texture?l.texture:l.unit?overview:day);
      l.amount=l.visible&&l.texture?ease01((performance.now()-l.stamp)/360):0;
      if(l.visible&&l.texture&&l.amount<1&&!raf)raf=requestAnimationFrame(()=>{raf=0;redraw()});
    }
    fetchNext();
    return layers;
  }
  return {bind,blend,needsProgram,stats:()=>({loading,refining:layers.some(l=>l.visible&&l.texture&&performance.now()-l.stamp<360),
    bytes:layers[0].bytes+layers[1].bytes,
    ready:layers.every(l=>l.wanted&&l.amount===1),
    resident:layers.filter(l=>l.texture).map(l=>l.name)})};
}

// CPU coordinates are doubles. Reduce the position of the eye here, before
// conversion to GPU float. All periodic frequencies below divide 4096 metres.
function groundFrame(gl,frameLoc,detailLoc,fields,f){
  const radius=MODEL_RADIUS_KM*1000;
  const phase=x=>x*radius-Math.round(x*radius/4096)*4096;
  let sx=0,sy=0;
  const proximity=ease01((Math.log2(f.scale)-8.5)/2.3);
  gl.uniform4f(frameLoc,phase(f.ex),phase(f.ey),f.alt*radius,proximity);
  // The atmosphere reuses the camera height but never needs the slope.
  if(detailLoc==null)return;
  if(proximity&&f.gain){
    const d=250/radius;
    sx=(heightAt(f.ex+d,f.ey)-heightAt(f.ex-d,f.ey))*f.gain/(2*d);
    sy=(heightAt(f.ex,f.ey+d)-heightAt(f.ex,f.ey-d))*f.gain/(2*d);
    // Ease exaggerated cliffs into a walkable ledge immediately at the eye.
    const k=1/Math.sqrt(1+14*(sx*sx+sy*sy));sx*=k;sy*=k;
  }
  gl.uniform4f(detailLoc,sx,sy,fields[0].amount,fields[1].amount);
}

const coastGLSL=`
  uniform mat4x2 coastAxes;
  vec2 coastLocal(vec2 metres){
    return coastAxes[0]*metres.x+coastAxes[1]*metres.y+coastAxes[3];
  }
  float coastCoverage(vec2 pos,out vec2 inland){
    ivec2 ij=ivec2(clamp(floor(pos)+coastAxes[2],vec2(0.),vec2(1199.)));
    ivec2 at=ivec2(ij.x/6+200*((ij.y/2)%6),1200+ij.y/12);
    uvec4 stripe=uvec4(texelFetch(closeHeight,at,0)*255.+.5);
    uvec3 rows=((ij.y&1)==0?stripe.rgb:stripe.gba)>>uint(ij.x%6);
    vec2 t=fract(pos);
    vec2 a=.5*(1.-t)*(1.-t),b=.5*t*t;
    vec3 middle=vec3((rows>>1u)&1u);
    vec3 left=vec3(rows&1u)-middle,right=vec3((rows>>2u)&1u)-middle;
    vec3 field=middle+left*a.x+right*b.x;
    // Differentiate the very same quadratic mask, in metres. A flat
    // beach still has a wave direction even where the DEM is level.
    vec3 dx=right*t.x-left*(1.-t.x);
    vec2 g=vec2(dx.y+(dx.x-dx.y)*a.y+(dx.z-dx.y)*b.y,
                (field.z-field.y)*t.y-(field.x-field.y)*(1.-t.y));
    inland=vec2(dot(g,coastAxes[0]),dot(g,coastAxes[1]));
    return field.y+(field.x-field.y)*a.y+(field.z-field.y)*b.y;
  }
  float coastCoverage(vec2 pos){
    vec2 inland;
    return coastCoverage(pos,inland);
  }
`;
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
  #if !defined(AIR_RESOLVE) && !defined(SURVEY_PASS)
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
    if(strength>0.){
      // The march uses only the sign and exact zeros. With normalized
      // samples, |groundRipple| <= .52 * (11 + 1.9 + .24) = 6.8328 m.
      // Include the eye ripple in the centre and bound only the unknown
      // contribution. Pad for highp rounding, including near cancellation.
      float centre=mix(gap,groundFrame.z+rd.z*metres-rise+strength*ripple,w);
      float bound=6.84*strength*w+.01+.000004*(abs(gap)+abs(groundFrame.z));
      if(abs(centre)>bound)return centre;
      rise+=strength*(groundRipple(groundFrame.xy+offset)-ripple);
    }
    return mix(gap,groundFrame.z+rd.z*metres-rise,w);
  }
  #endif

  #ifdef GROUND_PASS
  vec2 swatchUV(vec2 uv,vec2 cell,float mip){
    float gutter=.5*exp2(ceil(mip))/float(textureSize(hiveMap,0).x/2);
    return .5*(cell+clamp(fract(uv),gutter,1.-gutter));
  }
  // Diffuse, normal and height from the same material at the same LOD.
  vec3 groundSample(vec2 p,float span,float pixel,vec2 cell,vec3 ray,vec3 light,vec3 hill){
    float scale=span*(1.+cell.x*(1.-cell.y));
    vec2 uv=p/scale;
    float mip=clamp(log2(max(.001,pixel*.38*float(textureSize(hiveMap,0).x)/scale)),0.,6.);
    float shape=(1.-.52*cell.y)*groundDetail.w*(1.-smoothstep(18.,125.,pixel));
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
      vec2 e=vec2(clamp(.002*metres,.39,1.3),0.);
      vec2 delta=vec2(groundRipple(p+e)-groundRipple(p-e),groundRipple(p+e.yx)-groundRipple(p-e.yx));
      float amp=smoothstep(.15,7.,level)*(.74+min(3.,length(groundDetail.xy)*14.));
      g=mix(g,groundDetail.xy+amp*delta/(2.*e.x),w);
    }
    return normalize(vec3(-g,1.));
  }
  vec3 localSurface(vec2 xy,vec3 rd,inout float metres,float h,vec3 shelfChart,float shelfPx){
    vec2 p=groundFrame.xy+rd.xy*metres;
    vec3 hill=fieldNormal(xy,p,metres,h*METRES);
    float grazing=max(.075,abs(dot(rd,hill)));
    float pixel=max(.0001,metres/(view.z*world.x*camera.w*grazing));
    vec3 base=plateAt(xy).rgb;
    vec3 solar=flightSun(xy);
    vec3 light=normalize(mix(vec3(-.69,-.47,.66),solar,sun.w));
    vec3 n=domeNormal(xy,flightUV(xy));
    float day=mix(1.,penumbra(solarAltitude(n)),sun.w*(1.-smoothstep(1.,shelfEnd,length(xy))));
    float relief=frustum.x>0.?h/frustum.x:0.;
    float warm=smoothstep(.055,.175,base.r-base.b);
    float pale=smoothstep(.46,.69,min(base.r,base.b))*(1.-warm);
    float cold=max(pale,smoothstep(.295,.47,relief)*(1.-.84*warm));
    float blue=smoothstep(.027,.112,base.b-base.r)*smoothstep(-.05,.049,base.b-base.g);
    // Keep the old colour and height estimate outside the signed coast.
    float raised=smoothstep(.00008,.00075,relief);
    float land=max(1.-smoothstep(.34,.66,blue),max(cold,raised));
    // The annulus only weights the chart seam. Water within it remains
    // navigable, even when the underlying day mosaic shows bright ice.
    float ice=0.;
    vec3 waterBase=base;
    if(shelfChart.z>.845&&shelfChart.z<shelfEnd){
      ShelfMask mask=shelfMask(shelfChart.xy,shelfPx);
      ice=mask.dry;
      land=ice+land*(1.-mask.shoal)*(1.-ice);
      cold=mix(cold,1.,ice);
      vec3 sea=length(xy)<=1.?shelfSea(base,shelfChart.z):base;
      waterBase=mix(sea,mask.water,mask.shoal);
      if(ice>0.)base=mix(base,shelfAlbedo(mask,shelfChart.xy,shelfPx,hill,0.),ice);
    }
    vec2 shore=vec2(0.),inland=vec2(0.);
    float r=length(xy);
    if(demOrigin.z>1.5&&r>.062&&r<.827){
      shore=shoreline(diskUV(xy,true),r,rd.xy*metres,inland);
      shore.y*=1.-smoothstep(220.,1600.,pixel);
      if(abs(shore.x)<110.){
        // A small stationary irregularity below the survey grid. Keep
        // both the wash and the waterline on this one displaced contour.
        float bank=textureLod(ridgeMap,p/4096.,2.).r-.48;
        shore.x+=bank*27.*(1.-smoothstep(42.,110.,abs(shore.x)));
      }
      float aa=min(pixel,785.);
      land=mix(land,1.-smoothstep(-aa,aa,shore.x),shore.y);
    }
    vec4 surf=vec4(0.);
    vec3 breaker=vec3(0.);
    Roller roller=stillRoller();
    vec2 district=districtMask(xy,METRES/pixel);
    bool fallback=shore.y<1.&&blue>.07&&relief<.0017&&(relief>.000001||blue<.94);
    if(pixel<24.&&cold<1.&&(fallback||(shore.y>0.&&abs(shore.x)<74.))){
      // Measure from the midpoint of the same colour and height ramps
      // used by the wide view. Smooth the ground ripple near the eye,
      // where waves would otherwise follow every pebble up the beach.
      float local=groundFrame.w*(1.-smoothstep(220.,1650.,metres));
      vec2 uphill=mix(-hill.xy/max(.2,hill.z),groundDetail.xy,local);
      float plane=(camera.z+eye.x*camera.w)*METRES-groundFrame.z+
        dot(groundDetail.xy,rd.xy)*metres;
      float level=mix(h*METRES,plane,local*.92);
      float depth=(.000415*frustum.x*METRES-level)/max(.026,length(uphill));
      float d=(blue-.5)*410.;
      // Height exaggeration fades out at nadir. Keep open sea clear
      // even as that height scale tends to zero.
      d=mix(d,min(d,depth),smoothstep(.0,.00013,frustum.x));
      float cover=fallback?smoothstep(.07,.34,blue)*(1.-smoothstep(.0012,.0017,relief)):0.;
      cover=(1.-cold)*mix(cover,1.,shore.y)*(1.-district.g);
      d=mix(d,shore.x,shore.y);
      surf=breakers(p,pixel,d,uphill,inland,cover,rd,metres,land,breaker,roller);
    }
    // The local pass uses the same projected channel mask as the flight.
    // Share its coverage with waves, highlights and the land compositor.
    float river=district.g*land;
    land-=river;
    vec3 result=vec3(0.);
    if(land<1.){
      float shoal=max(.89*surf.x,smoothstep(.14,.46,waterBase.g-waterBase.r));
      // A sloping shore can share a pixel with the horizontal water.
      // Project the wave footprint against sea level, not the cliff normal.
      // Differentiate the ray-plane hit along both pixel axes. A single
      // incidence correction blurs the sides of even a top-down view.
      float focal=view.z*world.x*camera.w;
      vec2 offset=vec2(gl_FragCoord.x,view.w-gl_FragCoord.y)-centerPx;
      float drop=max(.001*focal,eye.x*focal+eye.y*offset.y);
      float span=length(vec2(focal,eye.y*offset.x));
      float waterPixel=metres*max(.001,-rd.z)*max(drop,span)/(drop*drop);
      float offsetM;
      vec3 sea=mix(waterBase,vec3(.036,.16,.27),shore.y*(1.-blue));
      sea=mix(sea,riverTint,river);
      result=closeWater(sea,p,metres,max(.0001,waterPixel),rd,light,shoal,district.g,breaker,roller,offsetM);
      metres+=offsetM*(1.-land);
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
      float bare=max(surf.z,smoothstep(.24,.68,stone));
      float sand=max(surf.y,smoothstep(.23,.71,desert)*(1.-smoothstep(.26,.72,cliff)));
      float snow=smoothstep(.16,.83,frost);
      float lod=clamp(log2(max(.001,metres/21.)),0.,8.);
      float span=4.*exp2(floor(lod));
      vec2 warp=vec2(rock,textureLod(ridgeMap,u.yx*2.,1.).r-.5);
      vec2 q=p+warp*(1.35-.98*max(sand,snow));
      vec4 weights=vec4((1.-bare)*(1.-sand),bare*(1.-sand),sand,0.)*(1.-snow);
      weights.w=snow;
      vec3 soil=vec3(0.);
      float mineral=weights.y*smoothstep(.095,.58,pixel);
      if(mineral>.001){
        // A 3D seam crosses both the slope and the cliff. Integer axes
        // keep the same exposure when the 4096 m floating origin moves.
        vec3 vein=vec3(mat2(37.,-31.,21.,40.)*u,relief*34.+dot(u,vec2(7.,-4.)));
        vec4 bed=textureLod(vaporNoise,vein+rock*.18,1.)-.5;
        float seam=dot(bed,vec4(.50,.26,.18,.06))*(1.-smoothstep(2.,17.,pixel));
        float shelf=cold*smoothstep(.53,.87,hill.z+.36*seam-.20*rock);
        vec3 granite=mix(vec3(.386,.372,.348),vec3(.78,.844,.92),shelf);
        float diffuse=max(0.,dot(hill,light)+.40*seam);
        vec3 irradiance=vec3(.39,.46,.55)*(.75+.25*hill.z)+vec3(1.,.884,.71)*diffuse;
        soil=mineral*granite*irradiance*(1.+.64*seam+.22*rock);
        weights.y-=mineral;
      }
      for(int i=0;i<min(4,terrainSteps);i++){
        if(weights[i]<.001)continue;
        vec2 tile=vec2(i&1,i>>1);
        // Keep the 8 m pebble patch at true scale under the mineral layer.
        vec3 sampleColor=groundSample(q,i==1?4.:span,pixel,tile,rd,light,hill);
        if(i!=1&&fract(lod)>0.){
          vec3 coarse=groundSample(q,span*2.,pixel,tile,rd,light,hill);
          sampleColor=mix(sampleColor,coarse,smoothstep(.0,1.,fract(lod)));
        }
        if(i==0){
          float tuft=textureLod(ridgeMap,u*8.,1.).r;
          sampleColor=mix(sampleColor,vec3(.46,.365,.202),.35*smoothstep(.49,.85,tuft));
          sampleColor*=vec3(.81,.683,.76);
        }
        soil+=weights[i]*sampleColor;
      }
      // A wet texel of the low-resolution plate is not a useful albedo
      // for an elevated patch, even when the water blend is already zero.
      float dryPlate=1.-blue*max(raised,shore.y);
      vec3 localTint=clamp((base+.17)/(.17+dot(base,vec3(.27,.57,.16))),.66,1.3);
      soil*=mix(vec3(1.),localTint,.29*(1.-cold)*dryPlate);
      float macro=textureLod(ridgeMap,u,2.).r-.5;
      soil*=clamp(.97+(.21*macro+.26*rock+.13*grain)*(1.-.85*max(sand,snow)),.65,1.26);
      soil=mix(soil,base*(.68+.54*max(0.,dot(light,hill))),(.37-.21*cold*mineral)*smoothstep(80.,2900.,metres)*dryPlate);
      soil=regionalDetail(soil,xy,METRES/pixel,relief,snow,sand);
      soil=settlement(soil,xy,METRES/pixel,district.r*(1.-surf.y),rd.xy*metres);
      float wet=sat(surf.x*(surf.y+surf.z));
      soil*=1.-.44*wet;
      float sheen=1.-sat(dot(-rd,hill));
      soil+=vec3(.14,.19,.22)*sheen*sheen*sheen*wet;
      if(sand>.03&&pixel<.18){
        // Vary glints with the filtered spatial signal. Periodic sine waves
        // created an interference pattern at grazing angles.
        vec3 dune=normalize(hill+vec3(warp*.065,0.)*(1.-wet*.81));
        float facing=sat(dot(dune,light)),viewCos=sat(dot(dune,-rd));
        float glancing=1.-viewCos;
        // A thin film over packed grains sharpens the sun's reflection.
        // The highlight integrates toward its mean as grains become subpixel.
        float spec=sat(dot(reflect(rd,dune),light));
        float gloss=mix(13.,88.,wet)/(1.+22.*pixel);
        float film=(.02+.98*pow(glancing,5.))*pow(spec,gloss);
        float sparkle=smoothstep(.22,.44,grain+.13*rock)*(1.-smoothstep(.002,.021,pixel));
        soil+=sand*vec3(1.,.945,.84)*facing*(film*(.24+.61*wet)+.15*sparkle*pow(spec,11.));
      }
      if(ice>0.)soil=mix(soil,base*(.63+.52*max(0.,dot(light,hill)))+.28*(soil-vec3(.75,.82,.87)),ice);
      result=mix(result,soil,land);
    }
    result=mix(result,vec3(.87,.96,.98),surf.w);
    if(day==1.)return result*material.z;
    return mix(nightSurface(result,n),result,day)*material.z;
  }
  #endif
`;
