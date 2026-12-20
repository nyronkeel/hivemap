'use strict';
function oceanState(v,o){
  return {level:4.64*o.waterLevel*.01,
    film:o.ocean?1-ease01((v.zoom-.128)/.097):0,
    volume:o.ocean?1-ease01((v.zoom-.222)/.192):0};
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
    uniform sampler2D scene,ice,grain;
    uniform highp sampler3D waves;
    out vec4 color;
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
      vec4 original=textureLod(scene,uv,0.);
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
      if(film>=1.&&dot(wet,wet)>9.68*9.68)return;
      float d=textureLod(depthMap,uv,0.).r;
      vec3 hit=d<1.?hiveHit(pixel,d,frame.xyz,eye.zw):
                   vec3(hivePlane(pixel,0.,frame.xyz,eye.zw),0.);
      float gap=min(eyeZ,sea.x)-hit.z;
      // Only a narrow strip of exposed cliff receives spray. The solid
      // wall still supplies both the silhouette and all depth occlusion.
      bool bank=film>0.&&swell.w*swell.y>0.&&gap>-.14&&gap<.44&&length(hit.xy)>7.1;
      if(gap<=0.&&!bank)return;
      float path=max(0.,gap)/toEye.z;
      // Keep every wave and ice floe pinned to the water plane until the
      // eye crosses it. Only the strength fades, never the texture position.
      bool above=eyeZ>=sea.x;
      vec2 q=above?wet:hit.xy;
      float r=length(q);
      if(r>9.68)return;
      vec2 p=mat2(eye.x,-eye.y,eye.y,eye.x)*q;
      float reach=mix(length(hit.xy),r,smoothstep(.0,.44,eyeZ-sea.x));
      float amount=sea.z*(1.-smoothstep(8.53,9.68,reach))*smoothstep(.001,.08,toEye.z);
      vec3 transmission=exp2(-min(3.8,path)*vec3(.21,.105,.057)*amount);
      vec3 scattering=vec3(.012,.146,.235);
      vec3 base=original.rgb;
      float axial=q.y*eye.w+(above?sea.x:hit.z)*eye.z;
      float pitch=frame.z/max(.04,1.-(axial-lens.w)*frame.z*lens.z);
      float footprint=1./max(4.,pitch*toEye.z);
      float wallFoam=0.;
      if(bank){
        // A high dome is shallow too. Check just beyond the contact
        // for an actual cliff rising out of the water before adding surf.
        vec2 probe=hit.xy*(1.+.42/length(hit.xy));
        vec2 px=frame.xy+frame.z*vec2(probe.x,probe.y*eye.z-sea.x*eye.w);
        vec4 clip=hiveClip(px,probe.y*eye.w+sea.x*eye.z,size,frame.z);
        vec2 st=clamp(.5+.5*clip.xy/max(.04,clip.w),0.,1.);
        float sampleDepth=textureLod(depthMap,st,0.).r;
        float z=sampleDepth<1.?hiveHit(vec2(st.x,1.-st.y)*size,sampleDepth,frame.xyz,eye.zw).z:0.;
        // Even a fully inflated shell stays at least .02 below the film.
        float wall=mix(1.,smoothstep(.0,.11,z-sea.x),smoothstep(.0,.02,gap));
        vec2 rock=mat2(eye.x,-eye.y,eye.y,eye.x)*hit.xy;
        float grainLod=max(0.,log2(float(textureSize(grain,0).x)*.6*footprint));
        float grit=textureLod(grain,.60*rock+vec2(.042,.017)*swell.x,grainLod).r;
        float width=.28+.12*min(1.3,swell.y);
        wallFoam=wall*hiveSurf(gap/width,rock*1.35,grit,.21/footprint);
        wallFoam*=smoothstep(-.14,.0,gap)*smoothstep(7.10,7.31,length(hit.xy));
        if(gap<=0.){
          color.rgb=mix(base,vec3(.78,.93,.97),wallFoam*film*amount);
          return;
        }
      }
      vec4 w=waveField(p*1.22,pitch*toEye.z/1.22,.91-.12*smoothstep(7.4,9.1,r));
      w+=waterImpact(p,footprint)*film;
      // Bright, narrow caustics on the submerged ice and dome roofs.
      float focus=w.w*w.w+smoothstep(.16,.52,w.w)*.28;
      vec3 caustic=vec3(.055,.24,.31)*focus*amount*exp2(-.39*path)*smoothstep(.0,.45,abs(eyeZ-sea.x));
      base+=caustic;
      if(film>0.){
        float t=frame.w*.014;
        // The ocean is a perspective plane. Its projected texel density
        // falls at the far wall and again when the ray grazes the film.
        float grainSpan=float(textureSize(grain,0).x)*footprint;
        float windSpan=float(textureSize(waves,0).x)*footprint;
        vec3 a=textureLod(waves,vec3(p*.119,t*.41),0.).rgb;
        vec3 b=textureLod(waves,vec3(p.yx*vec2(.34,.74)-a.rg*.055,t),0.).rgb;
        vec2 resolved=1.-smoothstep(vec2(.6),vec2(1.75),windSpan*vec2(.119,.74));
        vec2 n=.72*w.xy+swell.y*((a.rg-.5)*(.28*resolved.x)+(b.gb-.5)*(.30*resolved.y));
        float chop=textureLod(grain,p.yx*vec2(.52,1.32)+n*.025+t*.19,max(0.,log2(1.32*grainSpan))).r;
        n+=swell.y*vec2(.22,-.14)*(chop-.37);
        float edge=smoothstep(.0,.20,path);
        vec2 slope=mat2(eye.xy,-eye.y,eye.x)*n;
        vec2 offset=pitch*min(2.,path)*.037*slope/size;
        // Reject displacements onto dry rock and soften depth discontinuities.
        float other=textureLod(depthMap,uv+offset,0.).r;
        vec2 displaced=pixel+offset*vec2(size.x,-size.y);
        float otherZ=other<1.?hiveHit(displaced,other,frame.xyz,eye.zw).z:0.;
        float valid=smoothstep(.0,.14,sea.x-otherZ)*(1.-smoothstep(.095,.52,abs(hit.z-otherZ)));
        vec3 bent=mix(original.rgb,textureLod(scene,uv+offset,0.).rgb,valid)+caustic;
        vec3 normal=normalize(vec3(.54*slope,1.));
        float facing=clamp(dot(normal,toEye),0.,1.);
        float graze=1.-facing,g2=graze*graze;
        float fresnel=.0204+.91*g2*g2*graze;
        // Intersect the reflected ray with a cylinder around the cavern.
        // A ray clearing the lip sees the sky. Reuse the scene already
        // captured for refraction, without a second geometry pass.
        vec3 bounce=reflect(-toEye,normal);
        float span=max(.005,length(bounce.xy));
        vec2 ray=bounce.xy/span;
        float along=dot(q,ray);
        float travel=max(0.,sqrt(max(0.,along*along+9.55*9.55-r*r))-along);
        vec2 rim=q+ray*travel;
        float z=sea.x+travel*max(0.,bounce.z)/span;
        vec2 rimPx=frame.xy+frame.z*vec2(rim.x,rim.y*eye.z-z*eye.w);
        vec4 clip=hiveClip(rimPx,rim.y*eye.w+z*eye.z,size,frame.z);
        vec2 sampleUV=.5+.5*clip.xy/max(.04,clip.w);
        vec2 border=min(sampleUV,1.-sampleUV);
        float reflected=smoothstep(.0,.046,min(border.x,border.y))*(1.-smoothstep(3.75,4.24,z))*smoothstep(.04,.15,clip.w);
        vec3 sky=mix(vec3(.72,.86,.95),vec3(.11,.35,.59),smoothstep(.0,.72,bounce.z));
        vec3 reflection=mix(sky,textureLod(scene,sampleUV,0.).rgb,reflected);
        reflection=mix(scattering,reflection,smoothstep(-.105,.045,bounce.z));
        vec2 source=mat2(eye.xy,-eye.y,eye.x)*vec2(-.16,.31);
        float sun=dot(slope-source,slope-source);
        float gleam=exp2(-.20*dot(p+vec2(3.3,3.6),p+vec2(3.3,3.6)));
        float glint=swell.z*(.12+.41*gleam)*(exp2(-sun*14.)*.135+exp2(-sun*156.)*.38);
        vec3 surface=mix(bent,reflection,fresnel)+glint*vec3(.88,.96,1.);
        surface+=vec3(.016,.09,.11)*exp2(-path*3.);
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
          vec3 frost=mix(vec3(.34,.58,.72),vec3(.91,.966,.985),firn);
          frost-=vec3(.27,.17,.10)*(rim+.79*crack);
          surface=mix(surface,vec3(.085,.51,.63),keel*.46);
          // Break against the moving ice margin, never across its top.
          if(field>-.17&&field<aa&&swell.w*swell.y>0.){
            float wash=hiveSurf(-field/.17,p*1.92,chop,.085/footprint);
            surface=mix(surface,vec3(.81,.95,.99),wash*smoothstep(.0,.28,sea.w));
          }
          surface=mix(surface,frost,cover);
          wallFoam*=1.-cover;
          transmission=mix(transmission,vec3(1.),cover*film*amount*edge);
        }
        base=mix(base,surface,film*amount*edge);
        base=mix(base,vec3(.78,.93,.97),wallFoam*film*amount);
      }
      color.rgb=mix(scattering,base,transmission);
    }`);
  let target,depth,colour,width=0,height=0,unavailable=false;
  const bind=(slot,texture)=>{gl.activeTexture(gl.TEXTURE0+slot);gl.bindTexture(gl.TEXTURE_2D,texture)};
  batch.afterLink(()=>{
    gl.useProgram(sea.program);
    sea.u={};
    for(const key of ['frame','eye','size','sea','swell','waterTap','lens'])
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
    if(target&&(width!==gl.drawingBufferWidth||height!==gl.drawingBufferHeight))discardTarget();
    if(target){gl.bindFramebuffer(gl.FRAMEBUFFER,target);return true}
    width=gl.drawingBufferWidth;height=gl.drawingBufferHeight;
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
    setWater(gl,u.swell,o);
    setWaterTap(gl,u.waterTap,o,'ocean');
    gl.uniform4f(u.eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
    gl.uniform4f(u.sea,level,film,volume,o.iceCover*.01);
    gl.uniform2f(u.size,gl.drawingBufferWidth,gl.drawingBufferHeight);
    renderMapPass(gl,sea.program);
    bind(0,day);gl.useProgram(main);
  }
  return {begin,finish,release:discardTarget};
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
