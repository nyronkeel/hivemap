'use strict';

// Volumetric mountain fog. Integrate only the outer banks, in a small buffer.
// Premultiplied radiance permits a single bilinear composite without fringes.
function createMist(gl,main,shaders){
  const vertex=`#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position=vec4(2.0*p-1.0,0.,1.);
    }`;
  const volume=shaders.begin('mountain fog'),composite=shaders.begin('fog composite',{
    transparent:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor
  });
  volume.shader(gl.VERTEX_SHADER,vertex);
  volume.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler3D vapor;
    uniform highp sampler2D sceneDepth,history;
    uniform vec4 eye,air;
    uniform vec3 frame,temporal;
    uniform vec2 offset,invSize,size;
    ${Hive.lensGLSL}
    out vec4 color;
    void main(){
      vec2 uv=gl_FragCoord.xy*invSize;
      vec2 pixel=vec2(uv.x,1.-uv.y)*size;
      vec2 ray=(pixel-lens.xy)*lens.z;
      vec3 toEye=vec3(-ray.x,eye.w-eye.z*ray.y,eye.z+eye.w*ray.y);
      if(toEye.z<.001){color=vec4(0.);return;}
      vec2 shelfPoint=hivePlane(pixel,3.9,frame,eye.zw);
      float shelf=length(shelfPoint);
      float outside=smoothstep(10.,21.,shelf)*(1.-smoothstep(56.,92.,shelf));
      if(outside<.001){color=vec4(0.);return;}
      // Reconstruct the visible segment in real scene coordinates. The
      // low-resolution buffer uses the same full-size lens as the rock.
      float bottom=1.35;
      if(temporal.z>.5){
        // The ocean target can exceed the current drawing buffer.
        vec2 depthUV=uv*(size/vec2(textureSize(sceneDepth,0)));
        float d=textureLod(sceneDepth,depthUV,0.).r;
        if(d<1.){
          vec3 hit=hiveHit(pixel,d,frame,eye.zw);
          bottom=max(bottom,hit.z);
          outside*=smoothstep(9.8,15.8,length(hit.xy));
          if(outside<.001){color=vec4(0.);return;}
        }
      }
      float eyeZ=(frame.y-lens.y)*eye.w/frame.z+(lens.w+1./(frame.z*lens.z))*eye.z;
      float top=min(10.25,eyeZ);
      if(top<=bottom){color=vec4(0.);return;}
      float dz=(top-bottom)/air.w;
      float stepLength=dz*min(1.7,length(toEye)/toEye.z);
      // Only jitter samples that can accumulate. A single moving frame
      // uses the centre of each interval, independent of screen pixels.
      float jitter=temporal.y>0.?fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584)))+temporal.x):.5;
      vec3 radiance=vec3(0.);
      float transmittance=1.;
      float z=top-(.24+.52*jitter)*dz;
      mat2 unrotate=mat2(eye.x,-eye.y,eye.y,eye.x);
      vec2 slope=toEye.xy/toEye.z;
      vec2 p=unrotate*(shelfPoint+(z-3.9)*slope);
      vec2 stepXY=unrotate*(dz*slope);
      for(int i=0;i<8;i++){
        if(float(i)>=air.w)break;
        vec2 xy=p-float(i)*stepXY;
        float reach=.17+.83*smoothstep(17.,62.,length(xy));
        if(reach<.0003)continue;
        vec3 world=vec3(xy+offset,z-float(i)*dz);
        // Each RGBA sample contains four octaves. Broad plumes displace
        // the smaller curls without a separate domain-warp lookup.
        vec4 swell=textureLod(vapor,world*.015,0.);
        vec4 curl=textureLod(vapor,world*vec3(.045,.037,.089)+.21*swell.rgb,0.);
        float a=dot(swell,vec4(.24,.16,.08,.04))+dot(curl,vec4(.23,.14,.076,.034));
        float bank=smoothstep(.22,.82,a+(6.6-world.z)*.058);
        float extinction=reach*(.005+.052*bank*bank)*air.x;
        float absorb=1.-exp(-extinction*stepLength);
        float light=clamp(.54+(world.z-7.)*.043+(a-.5)*.84,.0,1.);
        vec3 scattered=mix(vec3(.34,.459,.586),vec3(.79,.849,.902),light);
        radiance+=scattered*(absorb*transmittance);
        transmittance*=1.-absorb;
      }
      color=vec4(.74*radiance*air.y,1.-transmittance)*(air.z*outside);
      if(temporal.y>0.)color=mix(color,textureLod(history,uv,0.),temporal.y);
    }`);
  composite.shader(gl.VERTEX_SHADER,vertex);
  composite.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D mist;
    uniform vec2 scale;
    out vec4 color;
    void main(){color=texture(mist,gl_FragCoord.xy*scale);}`);
  const u={};
  shaders.afterLink(()=>{
    gl.useProgram(volume.program);
    for(const n of ['frame','eye','air','offset','temporal','sceneDepth','invSize','size','lens'])
      u[n]=gl.getUniformLocation(volume.program,n);
    gl.uniform1i(gl.getUniformLocation(volume.program,'vapor'),12);
    gl.uniform1i(gl.getUniformLocation(volume.program,'history'),0);
    gl.useProgram(composite.program);
    gl.uniform1i(gl.getUniformLocation(composite.program,'mist'),0);
    u.scale=gl.getUniformLocation(composite.program,'scale');gl.useProgram(main);
  });
  const frames=[];
  let current=0,phase=0,lastTime,lastView,preview=false;
  function target(index,w,h){
    let entry=frames[index];
    if(!entry){
      const buffer=gl.createFramebuffer(),texture=gl.createTexture();
      entry=frames[index]={buffer,texture};
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      for(const d of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,d,gl.CLAMP_TO_EDGE);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,entry.buffer);
    if(w!==entry.w||h!==entry.h){
      entry.w=w;entry.h=h;
      gl.bindTexture(gl.TEXTURE_2D,entry.texture);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,entry.texture,0);
    }
  }
  function draw(v,o,day,hasDepth=false){
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const alpha=o.hiveFade*(1-ease01((v.zoom-.105)/.16));
    if(!o.fog||alpha<.001){
      lastView=null;return;
    }
    gl.activeTexture(gl.TEXTURE0);
    // Test the actual projection and occluders. Pressing a button or
    // starting a gesture alone must not replace a settled bank of fog.
    const lens=Hive.lens(v);
    const key=[w,h,v.r,v.x,v.y,v.a,v.s,v.c,...lens,o.fog,o.brightness,alpha,hasDepth];
    if(hasDepth)key.push(o.terrain,o.shells,o.nested,o.shellHeight,o.shellOpacity,o.radius,o.domeKm);
    const same=lastView&&key.every((value,i)=>value===lastView[i]);
    const moving=!!o.moving&&(!same||preview);
    const dt=Math.abs(o.fogTime-lastTime);
    if(!same||moving!==preview||dt>.105){
      const down=Math.min(.42,Math.sqrt((moving?14500:54000)/(w*h)));
      const a=Math.max(1,Math.round(w*down)),b=Math.max(1,Math.round(h*down));
      const stable=same&&!preview&&dt<.34;
      // Keep short gestures in the second target. Only a settled wind
      // update needs both targets at full resolution.
      const next=stable?1-current:moving?1:0;
      const previous=stable?frames[current].texture:day;
      target(next,a,b);gl.viewport(0,0,a,b);
      gl.bindTexture(gl.TEXTURE_2D,previous);
      gl.useProgram(volume.program);
      gl.uniform1i(u.sceneDepth,hasDepth?13:0);
      gl.uniform2f(u.invSize,1/a,1/b);
      gl.uniform2f(u.size,w,h);gl.uniform4fv(u.lens,lens);
      gl.uniform3f(u.frame,v.x,v.y,v.r);
      gl.uniform4f(u.eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
      gl.uniform4f(u.air,o.fog*.01,o.brightness*.01,alpha,moving?4:stable?5:8);
      gl.uniform2f(u.offset,-o.fogTime*.067,o.fogTime*.026);
      phase=stable?(phase+.618034)%1:0;
      gl.uniform3f(u.temporal,phase,stable ? .68*(1-dt/.34) : 0,hasDepth?1:0);
      renderMapPass(gl,volume.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);
      current=next;lastView=key;lastTime=o.fogTime;preview=moving;
    }
    gl.bindTexture(gl.TEXTURE_2D,frames[current].texture);
    gl.useProgram(composite.program);gl.uniform2f(u.scale,1/w,1/h);
    renderMapMesh(gl,mapEngines.get(gl).triangle,composite.material);
    gl.bindTexture(gl.TEXTURE_2D,day);gl.useProgram(main);
  }
  draw.release=()=>{
    for(const entry of frames)if(entry){gl.deleteTexture(entry.texture);gl.deleteFramebuffer(entry.buffer)}
    frames.length=0;lastView=null;
  };
  return draw;
}
