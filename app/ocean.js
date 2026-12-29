'use strict';
// At chart scale a pixel spans many waves. Integrate their slope
// distribution around the half-vector instead of drawing kilometre crests.
const offshoreGLSL=`
  float offshoreLobe(vec3 ray,vec3 source){
    vec3 h=source-ray;
    float variance=.006+.027*swell.y;
    float slope2=dot(h.xy,h.xy)/max(.0001,h.z*h.z);
    return exp2(-1.4427*slope2/variance)*smoothstep(.0,.09,source.z);
  }
  vec3 offshoreLight(vec3 sea,vec3 ray,float beam,vec2 p,float density){
    float edge=clamp(1.+ray.z,0.,1.);
    float f=.0204+.63*edge*edge*edge*edge*edge;
    vec3 body=mix(sea,vec3(.39,.55,.69),f);
    float energy=beam*swell.z;
    if(energy>.001&&swell.y>0.&&density>8.){
      // The four octaves at LOD 1 have 4, 8, 16 and 32 samples per period.
      // A slanted slice keeps the wind field anchored across camera turns.
      vec3 uv=vec3(p,dot(p,vec2(.31,-.27)))+swell.x*vec3(.007,-.004,.021);
      vec4 gust=textureLod(vaporNoise,uv,1.)-.5;
      vec4 band=vec4(8.,16.,32.,64.);
      vec4 resolved=smoothstep(band,band*2.,vec4(density));
      energy*=1.+min(1.,swell.y)*dot(gust*resolved,vec4(.19,.28,.46,.78));
    }
    return mix(body,vec3(.97,.945,.88),energy/(.91+energy));
  }
`;
function oceanState(v,o){
  const level=4.64*o.waterLevel*.01;
  const volume=o.ocean?1-ease01((v.zoom-.222)/.192):0;
  // All openings share the same floor and tide, including the Canvas path.
  const lakeDepth=volume*level;
  return {level,volume,lakeDepth,film:o.ocean?1-ease01((v.zoom-.128)/.097):0};
}
function createOcean(gl,main,batch){
  const sea=batch.begin('water above shells');
  const uniforms=`
    precision highp float;
    uniform vec4 frame,eye,sea;
    uniform vec2 size;
    uniform highp sampler2D depthMap;
    ${Hive.lensGLSL}
  `;
  sea.shader(gl.VERTEX_SHADER,`#version 300 es
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(2.*p-1.,0.,1.);
    }`);
  sea.shader(gl.FRAGMENT_SHADER,`#version 300 es
    ${uniforms}
    ${waterGLSL}
    ${hiveSurfGLSL}
    ${Hive.lakeGLSL}
    uniform sampler2D scene,ice,grain;
    uniform vec2 daylight;
    uniform highp sampler3D waves;
    out vec4 color;
    // The camera covers the lower-left viewport of a reusable target.
    // Clamp displaced reads to its last texel, including both bilinear taps.
    vec2 sceneUV(vec2 uv){
      vec2 extent=vec2(textureSize(scene,0));
      return min(uv*(size/extent),(size-.5)/extent);
    }
    // Sample one drifting slab per warped cell. Keep a margin around
    // the boundary so neither the optical foot nor the ice is cut there.
    float floeField(vec2 p,float t,float ridge,float vein){
      vec2 drift=p+.076*vec2(sin(t*3.2),cos(t*4.));
      vec2 grid=mat2(.72,-.37,.37,.72)*drift+.067*(ridge-.41);
      vec2 cell=floor(grid);
      vec3 seed=fract(vec3(cell.xyx)*vec3(.1031,.1030,.0973));
      seed+=dot(seed,seed.yzx+33.33);
      seed=fract((seed.xxy+seed.yzz)*seed.zyx);
      vec2 local=fract(grid)-.5;
      vec2 axis=normalize(seed.xy-vec2(.491,.538));
      vec2 q=mat2(axis,-axis.y,axis.x)*(local-.23*(seed.yz-.5));
      float d=max(abs(q.x),max(abs(.54*q.x+1.04*q.y),abs(.64*q.x-1.36*q.y)));
      float size=sea.w*(.096+.174*seed.z)+.117*(ridge-.37)+.067*(vein-.5);
      return min(size-d,.38-max(abs(local.x),abs(local.y)));
    }
    void main(){
      vec2 uv=gl_FragCoord.xy/size;
      vec4 original=texelFetch(scene,ivec2(gl_FragCoord.xy),0);
      color=original;
      if(sea.z==0.)return;
      vec2 pixel=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
      vec2 slopePx=(pixel-lens.xy)*lens.z;
      vec3 toEye=normalize(vec3(-slopePx.x,eye.w-eye.z*slopePx.y,eye.z+eye.w*slopePx.y));
      if(toEye.z<=.001)return;
      // Use the very same perspective ray for the air-water boundary
      // and the submerged point, including while flying below the film.
      float eyeZ=(frame.y-lens.y)*eye.w/frame.z+(lens.w+1./(frame.z*lens.z))*eye.z;
      vec2 wet=hivePlane(pixel,sea.x,frame.xyz,eye.zw);
      float film=sea.y*smoothstep(.0,.44,eyeZ-sea.x);
      float d=texelFetch(depthMap,ivec2(gl_FragCoord.xy),0).r;
      vec3 hit=d<1.?hiveHit(pixel,d,frame.xyz,eye.zw):
                   vec3(hivePlane(pixel,0.,frame.xyz,eye.zw),0.);
      // Resolve the opening at the point where this ray enters water.
      // Keep screen projection global, and measure banks from the local axis.
      bool above=eyeZ>=sea.x;
      vec2 q=above?wet:hit.xy;
      mat2 unturn=mat2(eye.x,-eye.y,eye.y,eye.x);
      vec2 p=unturn*q,origin=vec2(0.);
      if(dot(q,q)>9.68*9.68){
        if(d>=1.||dot(q,q)>95.*95.)return;
        vec2 local=lakeOffset(p);
        origin=mat2(eye.xy,-eye.y,eye.x)*(p-local);
        q-=origin;
        if(dot(q,q)>9.68*9.68)return;
      }
      vec2 contact=hit.xy-origin;
      float gap=min(eyeZ,sea.x)-hit.z;
      // Only a narrow strip of exposed cliff receives spray. The solid
      // wall still supplies both the silhouette and all depth occlusion.
      bool bank=film>0.&&swell.w*swell.y>0.&&gap>-.14&&gap<.44&&length(contact)>7.1;
      if(gap<=0.&&!bank)return;
      float path=max(0.,gap)/toEye.z;
      // Keep every wave and ice floe pinned to the water plane until the
      // eye crosses it. Only the strength fades, never the texture position.
      float r=length(q);
      float reach=mix(length(contact),r,smoothstep(.0,.44,eyeZ-sea.x));
      float amount=sea.z*(1.-smoothstep(8.53,9.68,reach))*smoothstep(.001,.08,toEye.z);
      amount*=1.-shelfHorizon(length(p));
      vec3 transmission=exp2(-min(3.8,path)*vec3(.38,.151,.072)*amount);
      vec3 scattering=vec3(.009,.186,.265);
      vec3 base=original.rgb;
      float axial=(q.y+origin.y)*eye.w+(above?sea.x:hit.z)*eye.z;
      float pitch=frame.z/max(.04,1.-(axial-lens.w)*frame.z*lens.z);
      float footprint=1./max(4.,pitch*toEye.z);
      float wallFoam=0.;
      if(bank){
        // A high dome is shallow too. Check just beyond the contact
        // for an actual cliff rising out of the water before adding surf.
        vec2 probe=hit.xy+.42*normalize(contact);
        vec2 px=frame.xy+frame.z*vec2(probe.x,probe.y*eye.z-sea.x*eye.w);
        vec4 clip=hiveClip(px,probe.y*eye.w+sea.x*eye.z,size,frame.z);
        vec2 st=clamp(.5+.5*clip.xy/max(.04,clip.w),0.,1.);
        float sampleDepth=textureLod(depthMap,sceneUV(st),0.).r;
        float z=sampleDepth<1.?hiveHit(vec2(st.x,1.-st.y)*size,sampleDepth,frame.xyz,eye.zw).z:0.;
        // Even a fully inflated shell stays at least .02 below the film.
        float wall=mix(1.,smoothstep(.0,.11,z-sea.x),smoothstep(.0,.02,gap));
        vec2 rock=mat2(eye.x,-eye.y,eye.y,eye.x)*hit.xy;
        float grainLod=max(0.,log2(float(textureSize(grain,0).x)*.6*footprint));
        float grit=textureLod(grain,.60*rock+vec2(.042,.017)*swell.x,grainLod).r;
        float width=.28+.12*min(1.3,swell.y);
        wallFoam=wall*hiveSurf(gap/width,rock*1.35,grit,.21/footprint);
        wallFoam*=smoothstep(-.14,.0,gap)*smoothstep(7.10,7.31,length(contact));
        if(gap<=0.){
          color.rgb=mix(base,vec3(.78,.93,.97),wallFoam*film*amount);
          return;
        }
      }
      // LOD 0 contains cloud density. Wind and chop live at LOD 1.
      float t=frame.w*.014;
      float windSpan=float(textureSize(waves,1).x)*footprint;
      vec2 resolved=1.-smoothstep(vec2(.38),vec2(.95),windSpan*vec2(.18,1.34));
      vec3 a=textureLod(waves,vec3(p*.36,t*.71),1.).rgb-.5;
      vec4 w=waterImpact(p,footprint)*film;
      w.w+=max(0.,dot(a.gb,vec2(.43,.58))-.07)*resolved.x*swell.y;
      // Bright, narrow caustics on the submerged ice and dome roofs.
      float focus=w.w*w.w+smoothstep(.105,.4,w.w)*.34;
      vec3 caustic=vec3(.103,.39,.45)*focus*amount*exp2(-.39*path)*smoothstep(.0,.45,abs(eyeZ-sea.x));
      base=mix(scattering,base+caustic,transmission);
      if(film>0.){
        // The ocean is a perspective plane. Its projected texel density
        // falls at the far wall and again when the ray grazes the film.
        float grainSpan=float(textureSize(grain,0).x)*footprint;
        vec2 b=textureLod(waves,vec3(p.yx*vec2(.68,1.34)-a.rg*.055,t),1.).ba-.5;
        // Filter short crosswind ripples separately from long swells.
        vec2 n=.91*w.xy+swell.y*(a.gb*(.40*resolved.x)+b*(.33*resolved.y));
        float chop=textureLod(grain,p.yx*vec2(.52,1.32)+n*.025+t*.19,max(0.,log2(1.32*grainSpan))).r;
        n+=swell.y*vec2(.22,-.14)*(chop-.37);
        float edge=smoothstep(.0,.20,path);
        vec2 slope=mat2(eye.xy,-eye.y,eye.x)*n;
        // Refraction bends the submerged image more at a grazing angle.
        // Limit the near-wall footprint so waves never pull dry rock inward.
        vec2 offset=pitch*min(2.,path)*.087*slope/size;
        offset.y*=toEye.z;
        // Reject displacements onto dry rock and soften depth discontinuities.
        vec2 bentUV=sceneUV(uv+offset);
        float other=textureLod(depthMap,bentUV,0.).r;
        vec2 displaced=pixel+offset*vec2(size.x,-size.y);
        float otherZ=other<1.?hiveHit(displaced,other,frame.xyz,eye.zw).z:0.;
        float valid=smoothstep(.0,.14,sea.x-otherZ)*(1.-smoothstep(.095,.52,abs(hit.z-otherZ)));
        vec3 bent=mix(original.rgb,textureLod(scene,bentUV,0.).rgb,valid)+caustic;
        vec3 normal=normalize(vec3(.79*slope,1.));
        float facing=clamp(dot(normal,toEye),0.,1.);
        float graze=1.-facing,g2=graze*graze;
        float fresnel=.0204+.9796*g2*g2*graze;
        // Intersect the reflected ray with a cylinder around the cavern.
        // A ray clearing the lip sees the sky. Reuse the scene already
        // captured for refraction, without a second geometry pass.
        vec3 bounce=reflect(-toEye,normal);
        float span=max(.005,length(bounce.xy));
        vec2 ray=bounce.xy/span;
        float along=dot(q,ray);
        float travel=max(0.,sqrt(max(0.,along*along+9.55*9.55-r*r))-along);
        vec2 rim=origin+q+ray*travel;
        float z=sea.x+travel*max(0.,bounce.z)/span;
        vec2 rimPx=frame.xy+frame.z*vec2(rim.x,rim.y*eye.z-z*eye.w);
        vec4 clip=hiveClip(rimPx,rim.y*eye.w+z*eye.z,size,frame.z);
        vec2 sampleUV=.5+.5*clip.xy/max(.04,clip.w);
        vec2 border=min(sampleUV,1.-sampleUV);
        float reflected=smoothstep(.0,.046,min(border.x,border.y))*(1.-smoothstep(3.75,4.24,z))*smoothstep(.04,.15,clip.w);
        // A broad overcast skylight reflected by the water surrounds the
        // narrow highlight from the same world-space sun as the rock.
        vec3 sun=${caveSunGLSL};
        vec3 key=vec3(mat2(eye.xy,-eye.y,eye.x)*sun.xy,sun.z);
        vec3 sky=mix(vec3(.82,.94,1.),vec3(.175,.425,.65),smoothstep(.0,.85,bounce.z));
        float beam=max(0.,dot(key,bounce));
        float horizon=1.-smoothstep(.02,.58,abs(bounce.z));
        sky+=vec3(.73,.69,.58)*beam*beam*beam+.15*daylight.x*(1.-horizon);
        vec3 reflection=mix(sky*daylight.y,textureLod(scene,sceneUV(sampleUV),0.).rgb,reflected);
        reflection=mix(scattering,reflection,smoothstep(-.105,.045,bounce.z));
        // Broaden the microfacet lobe where capillaries are subpixel.
        vec3 halfVector=normalize(key+toEye);
        float nh=clamp(dot(normal,halfVector),0.,1.);
        float rough=.007+.023*smoothstep(.018,.093,footprint);
        float den=1.-nh*nh*(1.-rough);
        vec2 aperture=unturn*q;
        float glint=smoothstep(.0,.32,9.55-length(aperture+sun.xy*((3.98-sea.x)/sun.z)))*swell.z*(1.-.73*daylight.x)*rough/max(.000001,den*den)*.008;
        // Apply absorption to the transmitted light only. The reflected
        // cliff and sky stay luminous even over deeper parts of the basin.
        vec3 deep=mix(scattering,bent,transmission);
        vec3 surface=sqrt(mix(deep*deep,reflection*reflection,fresnel)+glint*vec3(1.,.945,.84)*daylight.y);
        surface+=vec3(.014,.095,.105)*exp2(-path*3.);
        surface+=vec3(.011,.051,.056)*swell.y*max(0.,dot(normal.xy,key.xy));
        // A soft shoulder preserves contrast through bright sun glitter.
        vec3 excess=max(surface-.78,vec3(0.));
        surface-=excess*excess/(.22+excess);
        float crest=smoothstep(.27,.65,w.w+.60*(chop-.42));
        float foam=w.z*(.23+.46*chop)+swell.w*swell.y*.54*crest;
        surface=mix(surface,vec3(.79,.93,.97),min(.83,foam));
        if(r>5.48&&sea.w>0.){
          // Anchored wall shelf and detached drifting slabs, with blue
          // submerged feet. Thresholds operate in world space, never UV.
          float ridge=textureLod(grain,p*.143,max(0.,log2(.143*grainSpan))).r;
          float lod=max(.0,log2(float(textureSize(ice,0).x)*.092*footprint)-.45);
          vec2 st=abs(fract(p*vec2(.046,.061)+.004*ridge)*2.-1.);
          float vein=textureLod(ice,st,lod).r;
          float shelf=r-9.12+1.36*sea.w+1.05*(ridge-.37)+.52*(vein-.44);
          float pieces=floeField(p,t,ridge,vein);
          float field=max(shelf,pieces*2.+min(0.,r-6.3));
          float aa=clamp(.72*footprint,.011,.084);
          float cover=smoothstep(-aa,aa,field)*smoothstep(0.,.18,sea.w);
          float keel=smoothstep(-.17-aa,.055,field)*smoothstep(0.,.28,sea.w);
          float crack=smoothstep(.69,.94,ridge)*smoothstep(.2,.48,1.-vein);
          float rim=1.-smoothstep(.0,.046+aa,field);
          float firn=smoothstep(.13,.96,.78*vein+.39*ridge+.08*chop);
          // Cold, waterlogged perimeter with a granular cap. The
          // rim casts a broad shadow over the up-sun side of the ice.
          float openSky=1.-smoothstep(6.7,9.3,dot(aperture,sun.xy)/length(sun.xy));
          float crust=smoothstep(-aa,.085+aa,field);
          vec3 frost=mix(vec3(.18,.39,.51),vec3(.80,.89,.92),firn*(.52+.48*crust));
          frost*=mix(vec3(.55,.69,.82),vec3(.98,1.,1.),openSky)*(.73+.63*(ridge-.11));
          frost+=vec3(.06,.10,.12)*smoothstep(.38,.82,chop)*crust;
          frost=max(vec3(.04,.18,.27),frost-vec3(.23,.18,.14)*(rim+.79*crack));
          surface=mix(surface,vec3(.085,.51,.63),keel*.46);
          // Break against the moving ice margin, never across its top.
          if(field>-.17&&field<aa&&swell.w*swell.y>0.){
            float wash=hiveSurf(-field/.17,p*1.92,chop,.085/footprint);
            surface=mix(surface,vec3(.81,.95,.99),wash*smoothstep(.0,.28,sea.w));
          }
          surface=mix(surface,frost,cover);
          wallFoam*=1.-cover;
        }
        base=mix(base,surface,film*amount*edge);
        base=mix(base,vec3(.78,.93,.97),wallFoam*film*amount);
      }
      color.rgb=base;
    }`);
  let target,depth,colour,width=0,height=0,unavailable=false;
  const bind=(slot,texture)=>{gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,texture)};
  batch.afterLink(()=>{
    gl.useProgram(sea.program);
    sea.u={};
    for(const key of ['frame','eye','size','sea','swell','waterTap','lens','daylight'])
      sea.u[key]=gl.getUniformLocation(sea.program,key);
    for(const [key,unit] of Object.entries({scene:0,ice:6,grain:14,waves:12,depthMap:13}))
      gl.uniform1i(gl.getUniformLocation(sea.program,key),unit);
    gl.useProgram(main);
  });
  function attachment(type,format,filter){
    const tex=gl.createTexture();
    bind(0,tex);
    for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,filter);
    for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D,1,format,width,height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,type,gl.TEXTURE_2D,tex,0);
    return tex;
  }
  function discardTarget(){
    if(!target)return;
    gl.deleteFramebuffer(target);gl.deleteTexture(depth);gl.deleteTexture(colour);
    target=depth=colour=null;
  }
  function begin(v,o,day){
    if(unavailable||v.zoom>=.415||(!o.ocean&&!o.fog))return false;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    // Keep at most 4 MiB of spare RGBA8 + depth during adaptive descent.
    // Refit on rotation, growth and the first settled frame.
    if(target&&(width!==w||height!==h)&&
       (!o.moving||width<w||height<h||width*height-w*h>524288))discardTarget();
    if(target){gl.bindFramebuffer(gl.FRAMEBUFFER,target);return true}
    width=w;height=h;
    target=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    colour=attachment(gl.COLOR_ATTACHMENT0,gl.RGBA8,gl.LINEAR);
    depth=attachment(gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT24,gl.NEAREST);
    bind(0,day);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE)return true;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);discardTarget();unavailable=true;return false;
  }
  function finish(v,o,day){
    const {level,film,volume}=oceanState(v,o),u=sea.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);bind(13,depth);bind(0,colour);
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
    gl.useProgram(sea.program);
    gl.uniform4f(u.frame,v.x,v.y,v.r,o.waveTime);
    gl.uniform4fv(u.lens,Hive.lens(v));
    gl.uniform2f(u.daylight,o.clouds*.01,o.brightness*.01);
    setWater(gl,u.swell,o);
    setWaterTap(gl,u.waterTap,o,'ocean');
    gl.uniform4f(u.eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
    gl.uniform4f(u.sea,level,film,volume,o.iceCover*.01);
    gl.uniform2f(u.size,gl.drawingBufferWidth,gl.drawingBufferHeight);
    renderMapPass(gl,sea.program);
    bind(0,day);gl.useProgram(main);
  }
  return {begin,finish,release:discardTarget,get framebuffer(){return target}};
}

function flatOcean(ctx,v,o,ripples){
  const {level,film,volume}=oceanState(v,o);
  if(!volume)return;
  ctx.save();
  ctx.translate(v.x,v.y-level*v.r*v.c);ctx.scale(v.r,v.r*v.s);ctx.rotate(v.a);
  ctx.beginPath();
  Hive.perimeter.forEach((r,i)=>{
    const a=i*TAU/Hive.perimeter.length;ctx.lineTo((r+.22)*Math.cos(a),(r+.22)*Math.sin(a));
  });
  ctx.closePath();ctx.clip();
  const g=ctx.createRadialGradient(-2,-3,0,0,0,9);
  g.addColorStop(0,'#9de7f174');g.addColorStop(.5,'#08558242');g.addColorStop(1,'#76f3f993');
  ctx.globalAlpha=volume*(.4+.6*film);ctx.fillStyle=g;ctx.fill();
  ripples?.(v,o,level);
  if(film&&o.iceCover){
    // Isolated floes near the rock, independent of the lights inside the cell.
    const rand=randomSeries(48716);
    ctx.globalAlpha=film*.8;ctx.fillStyle='#c9edf5';
    for(let i=0;i<o.iceCover*1.6;i++){
      const a=rand()*TAU,r=6.7+rand()*1.65;
      ctx.fillRect(Math.cos(a)*r,Math.sin(a)*r,.08+rand()*.10,.075);
    }
  }
  ctx.restore();
}
