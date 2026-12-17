'use strict';
// Stable random sites in the air pocket of the central cell. The two
// height coefficients are conservative envelopes of both glass LODs.
// They fit the entire range of the two independent height controls.
function cellLightField(o){
  const [outside,,middle]=shellHeights(o);
  const old=cellLightField.last;
  if(old&&old.outside===outside&&old.middle===middle)return old;
  const rand=randomSeries(0x74bd863),count=480,data=new Float32Array(count*8);
  const colours=[[.34,.72,1],[1,.54,.24],[.74,.47,1],[.22,1,.84],[1,.34,.57],[1,.9,.51],[.74,.88,1]];
  for(let i=0;i<count;i++){
    let x,y,r2;
    // Reject the narrow strip at the ice. Thin out the shallower pockets
    // slightly so the sources do not trace the perimeter of a disc.
    do{
      x=2.28*(rand()-.5);y=2.28*(rand()-.5);r2=x*x+y*y;
    }while(r2>1.14**2||rand()<.36*r2);
    const inner=middle/shellAltitude*(.885*233/448)*Math.sqrt(Math.max(0,1-r2/.59**2));
    const low=Math.max(.135,inner+.035),high=.13+outside*(.97-.36*r2);
    const z=low+rand()*(high-low);
    const rgb=colours[Math.floor(rand()*colours.length)];
    data.set([x,y,z,rand()*TAU,...rgb,.16+.84*rand()**3],8*i);
  }
  return cellLightField.last={data,count,outside,middle};
}

// The distant cave doesn't submit even the first point. Inside, use
// the camera's position relative to the roof, including lateral travel.
function cellLightVisibility(v,o){
  if(!o.outer||!o.stars||v.zoom<=.16||v.zoom>=40)return 0;
  const f=v.flight;
  const height=(f.z+f.D*v.s)*f.ratio;
  return o.stars*.01*ease01((v.zoom-.16)/.14)*ease01((height-.075)/.14)*
    (1-ease01((v.zoom-28)/12));
}
function cellLightDetail(v,o){
  const f=v.flight,alt=.16+shellAltitude*o.shellHeight*.01;
  const x=f.ex*f.ratio,y=f.ey*f.ratio,z=(f.z+f.D*v.s)*f.ratio;
  const range=Math.sqrt((x*x+y*y)/1.94+(z/alt)**2);
  const entrance=1-ease01((range-1.05)/1.22);
  return Math.max(entrance,.32*ease01((v.zoom-.21)/1.27));
}
// A fixed prefix of the shuffled field keeps every point in place.
// Crossfade the last few instances so reversing the flight is continuous.
function cellLightBudget(detail){
  return 6+490*detail;
}
function cellLightWeight(budget,i){
  return ease01((budget-i)/Math.min(16,budget));
}

function createCellLights(gl,main,batch){
  const job=batch.begin('central cell lights',{
    transparent:true,depthWrite:false,depthFunc:THREE.LessDepth,
    blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
    blendSrcAlpha:THREE.OneFactor,blendDstAlpha:THREE.OneMinusSrcAlphaFactor
  });
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    ${Hive.lensGLSL}
    layout(location=0) in vec4 site;
    layout(location=1) in vec4 colour;
    uniform vec4 frame,eye;
    uniform vec2 size;
    uniform vec3 exposure;
    ${skyClearanceGLSL}
    out vec2 disc;
    flat out vec3 hue;
    flat out vec3 pulse;
    void main(){
      vec2 q=mat2(eye.xy,-eye.y,eye.x)*site.xy;
      float z=site.z;
      vec2 lateral=vec2(q.x,q.y*eye.z-z*eye.w);
      vec4 clip=hiveClip(frame.xy+frame.z*lateral,q.y*eye.w+z*eye.z,size,frame.z);
      float gap=clip.w/(frame.z*lens.z);
      if(clip.w<=.04){
        gl_Position=vec4(0.,0.,2.,1.);return;
      }
      vec2 offset=(clip.xy/clip.w*vec2(1.,-1.)+1.)*.5*size-lens.xy;
      float distanceToEye=gap*length(vec3(offset*lens.z,1.));
      float close=1.-smoothstep(.078,.34,distanceToEye);
      float power=colour.w;
      float t=frame.w*(.68+.54*fract(7.84*site.w));
      float flicker=sin(t*4.6+site.w)*sin(t*2.7+3.*site.w);
      float pixelScale=clamp(min(size.x,size.y)/600.,.8,2.);
      float point=(3.6+5.4*power)*pixelScale*mix(.56,1.,exposure.y);
      // Resolve the plasma only within a small angular footprint. Flying
      // through an emitter should dim it before it fills the view.
      float halo=min(21.*pixelScale,(.006+.008*power)*frame.z/clip.w);
      float diameter=mix(point,max(point,halo),close);
      float fade=smoothstep(.04,.115,clip.w)*smoothstep(.035,.132,gap);
      // Subdue foreground sparkles projected across the Earth and its
      // sky. The closest point on the ray is bounded by the water plane.
      fade*=smoothstep(1.05,1.31,skyDistance(site.xyz));
      float weight=smoothstep(0.,min(16.,exposure.z),exposure.z-float(gl_InstanceID));
      float bright=exposure.x*fade*weight*mix(.40+.65*power,.58,close)*(.93+.15*flicker);
      pulse=vec3(close,bright,site.w);
      hue=mix(colour.rgb,vec3(1.),.14*(1.-close));
      // Camera-facing instances can straddle the screen edge at close range.
      disc=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
      gl_Position=clip+vec4(disc*diameter/size*clip.w,0.,0.);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    ${plasmaGLSL}
    uniform vec4 frame;
    in vec2 disc;
    flat in vec3 hue;
    flat in vec3 pulse;
    out vec4 color;
    void main(){
      float r2=dot(disc,disc);
      if(r2>1.)discard;
      vec3 light=hue*(1.9*exp2(-26.*r2)+.32*exp2(-6.5*r2));
      if(pulse.x>.001){
        float t=frame.w*(.68+.54*fract(7.84*pulse.z));
        light=mix(light,plasmaLight(disc,hue,t,pulse.z),pulse.x);
      }
      vec3 rgb=light*pulse.y;
      // The glass can be silhouetted against the transparent sky canvas.
      // Supply coverage there, without washing out opaque terrain below it.
      color=vec4(rgb,min(1.,2.*max(rgb.r,max(rgb.g,rgb.b))));
    }`);
  const u={};
  let geometry,instances;
  batch.afterLink(()=>{
    for(const key of ['frame','eye','lens','size','exposure','eyePosition','inverseRadius'])
      u[key]=gl.getUniformLocation(job.program,key);
  });
  return function lights(v,o){
    const amount=cellLightVisibility(v,o);
    if(amount<.003)return;
    const detail=cellLightDetail(v,o),budget=cellLightBudget(detail);
    const field=cellLightField(o);
    if(!geometry){
      geometry=new THREE.InstancedBufferGeometry();
      // Preserve the strip's four gl_VertexID values as two triangles.
      geometry.setIndex([0,1,2,2,1,3]);
      instances=new THREE.InstancedInterleavedBuffer(field.data,8);
      geometry.setAttribute('site',new THREE.InterleavedBufferAttribute(instances,4,0));
      geometry.setAttribute('colour',new THREE.InterleavedBufferAttribute(instances,4,4));
    }else if(instances.array!==field.data){
      // Changing dome height moves the same fixed number of emitters.
      instances.array=field.data;
      instances.needsUpdate=true;
    }
    geometry.instanceCount=Math.min(field.count,Math.ceil(budget));
    gl.useProgram(job.program);
    gl.uniform4fv(u.lens,Hive.lens(v));
    gl.uniform4f(u.frame,v.x,v.y,v.r,o.waveTime);
    gl.uniform4f(u.eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
    setSkyClearance(gl,u.eyePosition,u.inverseRadius,v,o);
    gl.uniform2f(u.size,gl.drawingBufferWidth,gl.drawingBufferHeight);
    gl.uniform3f(u.exposure,amount*(.36+.64*detail),detail,budget);
    job.material.depthTest=!!o.hive;
    renderMapMesh(gl,geometry,job.material);
    gl.useProgram(main);
  };
}

function flatCellLights(ctx,v,o){
  const amount=cellLightVisibility(v,o);
  if(amount<.003)return;
  const detail=cellLightDetail(v,o),budget=cellLightBudget(detail);
  const {data}=cellLightField(o),ca=Math.cos(v.a),sa=Math.sin(v.a);
  const f=v.flight,D=f.ratio*f.D;
  const clearance=skyClearance(v,o);
  ctx.save();ctx.globalCompositeOperation='lighter';
  for(let i=0;i<Math.min(data.length,8*budget);i+=8){
    const x=data[i],y=data[i+1],z=data[i+2],along=x*sa+y*ca;
    const gap=D+((f.tx*sa+f.ty*ca)*f.ratio-along)*v.c+(f.z*f.ratio-z)*v.s;
    if(gap<.04*D)continue;
    const u=v.x+v.r*(x*ca-y*sa),w=v.y+v.r*(along*v.s-z*v.c);
    const near=1-ease01((gap-.078)/.262),k=.93+.16*Math.sin(data[i+3]+o.waveTime*3.1);
    const radius=(.55+data[i+7])*(1+near*1.6*k)*(.56+.44*detail);
    ctx.globalAlpha=amount*k*.72*clearance(x,y,z)*ease01((gap/D-.04)/.075)*
      ease01((gap-.035)/.097)*(.36+.64*detail)*cellLightWeight(budget,i/8);
    ctx.fillStyle='rgb('+Math.round(255*data[i+4])+','+Math.round(255*data[i+5])+','+Math.round(255*data[i+6])+')';
    ctx.beginPath();ctx.arc(u,w,radius,0,TAU);ctx.fill();
  }
  ctx.restore();
}
