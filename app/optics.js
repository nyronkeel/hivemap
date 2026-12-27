'use strict';
// Local plasma used only by the few nearby lights during a flight.
// p spans [-1,1]². The halo tapers to zero before the edge of a point.
const plasmaGLSL=`
float plasmaSurge(float t,float seed){
  return smoothstep(-.58,.81,sin(2.42*t+seed)+.26*sin(4.31*t-2.*seed));
}
vec3 plasmaLight(vec2 p,vec3 hue,float t,float seed){
  float rr=dot(p,p);
  if(rr>=1.)return vec3(0.);
  float burst=plasmaSurge(t,seed);
  vec3 glow=hue*.80*exp2(-28.*rr)+vec3(.15,.23,.46)*exp2(-5.3*rr);
  if(rr<.80){
    // Three slices through the same family of folded wavefronts as
    // the eyepiece. Bend the core as well as the outline.
    vec3 phase=vec3(.83,-1.37,1.62)*t+vec3(1.,-1.6,2.4)*seed;
    vec2 xy=p+.033*sin(p.yx*12.+phase.xy);
    for(int i=-1;i<=1;i++){
      vec3 pos=vec3(xy,float(i)*.23);
      float r=sqrt(dot(pos,pos)+.002);
      vec3 n=pos/r;
      vec3 curl=sin(n.zxy*4.6+n.yzx*1.7+phase+pos.yzx*2.);
      vec3 knot=sin(n*7.2+1.93*curl+vec3(3.4,-2.6,3.8)*r+phase.yzx);
      float fold=knot.x+.74*knot.y+.43*knot.z;
      float jet=1./(1.+6.*fold*fold);
      float edge=.42-.08*burst+.05*curl.x+(.03+.32*burst)*jet;
      float plume=1.-smoothstep(.49*edge,edge+.11,r);
      vec3 fringe=mix(vec3(.21,.49,1.),vec3(.96,.27,.68),.5+.5*curl.y);
      glow+=(hue*.30+fringe*(.21+.53*jet))*plume;
    }
  }
  return glow*(1.-rr*rr);
}`;

// A small procedural optical pass, created only for the active eyepiece.
const opticsVertex=`#version 300 es
in vec3 position;
out vec2 uv;
void main(){
  uv=position.xy;gl_Position=vec4(position,1.);
}`;
const opticsFragment=`#version 300 es
precision highp float;
in vec2 uv;
uniform vec4 clock; // seconds, phase, scintillation amplitude, defocus
uniform vec3 tint;
uniform vec2 profile;
uniform sampler2D catalogue;
uniform vec4 image; // projected centre in UV, UV to stellar radii
out vec4 color;
${plasmaGLSL}
const vec4 U=vec4(.961,-.406,.756,.179);
const vec4 V=vec4(.276,.914,-.655,.984);
// Sum the slope and Hessian of crossing wave trains. Each channel samples
// a different refractive strength. A folded ray bundle makes a bright arc.
void waves(vec2 p,float t,vec4 k,vec4 speed,vec4 amp,inout vec2 slope,inout vec3 h){
  vec4 f=(p.x*U+p.y*V)*k+speed*t+vec4(.4,2.8,5.,1.4)*clock.y;
  vec4 g=cos(f)*amp,b=-sin(f)*amp*k;
  slope+=vec2(dot(g,U),dot(g,V));h+=vec3(dot(b,U*U),dot(b,V*V),dot(b,U*V));
}
vec3 spectral(vec3 h,float wave,vec2 p,float t){
  vec3 d=vec3(.967,1.,1.043)*wave*1.7;
  vec3 j=(1.+d*h.x)*(1.+d*h.y)-d*d*h.z*h.z;
  vec3 caustic=1./(1.+27.*j*j);
  // Spatially coherent regions of spectral colour.
  vec3 col=.53+.47*cos(vec3(0.,2.094,4.188)+
    (p.x*1.5+p.y*1.1+4.7*sin(t*4.7+.57*p.y)+1.6*cos(t*6.23-.56*p.x)+clock.y*6.));
  return (vec3(.029)+caustic*.95)*mix(vec3(1.),.12+1.51*col,wave);
}
// The emitter has no sphere intersection, shell normal or opaque surface.
// Integrate the emissive gas along a perturbed line of sight.
// Directions share a broad wavefront. Local knots on it stretch out into
// narrow radial jets at the crest of the pulse.
vec3 plasma(vec2 xy,vec2 slope,vec3 caustic,float t,float wave){
  float rr=dot(xy,xy),seed=clock.y;
  if(rr>3.64)return vec3(0.);
  float surge=plasmaSurge(t,seed);
  vec3 sky=mix(vec3(.12,.34,1.),vec3(.11,.83,1.),.50+.37*sin(t*1.6+seed));
  vec3 fuel=mix(vec3(.59,.18,1.),vec3(1.,.26,.55),.45+.32*cos(seed+t*1.9));
  if(profile.x==2.)fuel=vec3(.06,.64,.98);
  if(profile.x==3.){sky=vec3(.99,.33,.06);fuel=vec3(1.,.74,.22);}
  vec3 glow=(.13*sky+.035*fuel)*exp2(-2.2*rr);
  // A short-volume ray pass only covers the stellar image.
  // Fixed physical spacing keeps the tips sparse; shrinking the sampling
  // interval toward the edge would create a false circular rim.
  const float halfZ=1.51;
  if(rr>3.32)return glow;
  vec3 ray=normalize(vec3(-.16*wave*slope,-1.));
  vec3 delta=ray*(2.*halfZ/11.);
  vec3 pos=vec3(xy,0.)-5.*delta;
  float trans=1.;
  vec3 sum=vec3(0.);
  vec3 phase=vec3(.83,-1.37,1.62)*t+vec3(1.,-1.6,2.4)*seed;
  // A conservative bound on edge+.14 suppresses empty samples during
  // contraction, while keeping the spacing of the remaining samples fixed.
  float reach=1.21+.61*surge;
  for(int i=0;i<11;i++){
    float r2=dot(pos,pos)+.002;
    if(r2>reach*reach){pos+=delta;continue;}
    float r=sqrt(r2);
    vec3 n=pos/r;
    vec3 curl=sin(n.zxy*4.6+n.yzx*1.7+phase+pos.yzx*.94);
    vec3 fold=sin(n*8.6+2.35*curl+vec3(1.7,-1.3,1.9)*r+phase.yzx);
    float strand=fold.x+.74*fold.y+.43*fold.z;
    float flare=1./(1.+13.*strand*strand);
    float knot=.48+.50*fold.z;
    float lobe=.88+.094*curl.x+.047*curl.y-.16*surge;
    float edge=lobe+(.04+.78*surge)*flare*(.27+.72*knot);
    float gas=1.-smoothstep(edge-.31,edge+.14,r);
    vec3 twisting=sin(pos*5.7+1.23*sin(pos.yzx*3.1+phase.zxy)+phase);
    float twist=twisting.x+.95*twisting.y+.65*twisting.z;
    float arc=1./(1.+88.*twist*twist);
    float core=exp2(-10.*r2);
    float plume=gas*(.035+.22*flare*(.42+.86*knot)+.58*arc);
    vec3 filament=mix(sky,fuel,.5+.49*twisting.z);
    sum+=trans*(filament*plume+vec3(.76,.87,1.)*core*.47+
        (.19+.41*knot)*gas*arc*flare+caustic*gas*(.046+.36*arc));
    trans*=1.-.086*gas;
    pos+=delta;
  }
  return glow+sum*(.75+.15*surge)*halfZ;
}
void main(){
  vec2 st=.5+.5*uv;
  vec4 base=textureLod(catalogue,st,0.);
  vec2 p=(st-image.xy)*image.zw;
  float rr=dot(p,p);
  if(rr>=5.29){color=base;return;}
  float t=clock.x*1.19,phase=clock.y,A=clock.z,F=clock.w;
  float type=profile.x;
  float ring=type==2.?smoothstep(.15,.55,F):smoothstep(.57,1.,F);
  float blur=smoothstep(0.,.27,F);
  vec2 g=vec2(0.);vec3 H=vec3(0.);
  waves(p,t,vec4(2.7,4.1,5.9,8.2),vec4(6.5,-8.1,12.1,-14.2),vec4(.19,.14,.10,.07),g,H);
  vec2 q=p+A*g*.71;
  waves(vec2(-q.y,q.x),t,vec4(10.8,12.4,15.7,21.6),vec4(-15.,19.5,16.6,-22.1),
        vec4(.034,.029,.019,.013),g,H);
  // Distort filaments, never the optical axis or the centre of the ring.
  g*=smoothstep(0.,.15,rr);
  vec3 rays=spectral(H,A,q,t);
  float radius=.16+.86*F+.101*(1.-ring)+.025*A*sin(4.3*t+phase);
  float energy=.88+A*(.10*sin(t*5.9+phase)+.048*sin(t*11.1));
  float crossBar=min(abs(p.x+p.y),abs(p.x-p.y));
  vec3 flowing=vec3(0.);
  if(ring<1. && blur>0.){
    vec2 body=(p+.31*A*g)/radius;
    flowing=plasma(body,g,rays,t,A);
    if(type==1.)flowing*=1.33+.25*sin(t*8.+q.x*5.);
    if(type==2.)flowing*=vec3(.39,.75,.91);
    if(type==4.)flowing*=.60+.49*rays;
  }
  // The illuminated rim can pulse while the centre remains stationary.
  if(ring>0.){
    vec2 displaced=p+g*A*mix(.76,.12,ring);
    vec2 fold=displaced+.082*A*sin(q.yx*15.+vec2(8.1,-5.2)*t);
    vec2 bands=sin(vec2(5.,7.)*(fold+.29*q.yx)+vec2(1.8,-2.7)*t);
    float bright=exp(-21.*bands.x*bands.x)+exp(-32.*bands.y*bands.y);
    float mesh=.57+.43*cos(32.*fold.y+5.*sin(12.*fold.x+t)+3.3*t);
    float r=length(displaced);
    float disk=1.-smoothstep(radius*.68,radius*1.07,r);
    vec3 leftRight=.54+.46*cos(vec3(0.,2.1,4.2)+p.x*2.-p.y+2.7*sin(t*4.2+phase)+4.*g.x);
    vec3 pool=vec3(.10,.145,.21)+.14*leftRight;
    float edge=exp(-54.*abs(r-radius))+.38*exp(-94.*abs(r-radius+.052));
    float hole=smoothstep(.28,.36,length(p)/radius);
    vec3 grain=.54+.46*sin(vec3(1.,1.13,1.21)*(p.x*74.+p.y*29.+12.*g.y))*
                         sin(56.*p.y+6.*g.x);
    vec3 outer=(pool+.19*rays+.035*grain+pool*A*(bright*.55+mesh*.32-.33))*(1.-smoothstep(.91,1.03,r/radius));
    outer+=pool*(.89*edge+.55*exp(-33.*abs(r-.32*radius)));
    vec2 shell=(.3*q+.7*displaced)/radius;
    vec3 film=vec3(shell,sqrt(max(0.,1.-dot(shell,shell))));
    vec3 filament=sin(16.*film+1.7*sin(9.*film.yzx+vec3(2.1,-4.,3.6)*t)+clock.y);
    vec2 interference=filament.xy+.65*filament.yz;
    float net=1./(1.+27.*min(interference.x*interference.x,interference.y*interference.y));
    float crest=smoothstep(-.31,.7,p.y+.18*sin(3.*t+3.*p.x));
    outer+=A*vec3(.66,.91,1.)*net*(.07+.97*crest)*(.42+.58*mesh)*(1.-smoothstep(.94,1.03,r/radius));
    outer=(outer+.035*rays*disk)*hole;
    flowing=mix(flowing,outer,ring);
  }
  float d=length(p);
  vec3 focused=vec3(1.,1.09,1.14)*(2.1*exp(-d*d*161.)+.29*exp(-9.*d)+
      .52*exp(-crossBar*69.-d*3.2));
  vec3 light=mix(focused,flowing,blur);
  light*=mix(vec3(1.),tint,.52)*energy*profile.y;
  light+=.034*vec3(.48,.76,1.)*exp(-dot(p,p)*2.);
  // The emissive field exhausts its reach before the soft halo fades.
  // Store straight alpha like the rest of the sky catalogue.
  vec3 glow=(1.-exp(-max(light,vec3(0.))*1.73))*(1.-smoothstep(2.89,5.29,rr));
  float opacity=max(max(glow.r,glow.g),glow.b);
  float alpha=base.a+opacity*(1.-base.a);
  color=vec4((glow+base.rgb*base.a*(1.-glow))/max(alpha,.00001),alpha);
}`;

// Enrich the sky catalogue in the map renderer before the common sky,
// cloud and terrain passes. Never write into the source catalogue. This
// also lets a stationary observer animate light without a canvas upload.
function makeOptics(gl,redraw){
  const batch=createShaderBatch(gl),job=batch.begin('StellarLight');
  job.shader(gl.VERTEX_SHADER,opticsVertex);
  job.shader(gl.FRAGMENT_SHADER,opticsFragment);
  let frame,texture,width,height,uniform,failed=false,disposed=false;
  const target=gl.TEXTURE_2D;
  function fail(error){
    if(disposed||gl.isContextLost())return;
    failed=true;
    console.warn('Stellar light unavailable',error);redraw();
  }
  batch.ready().then(()=>{
    if(disposed){releaseMapProgram(gl,job.program);return}
    const loc=name=>gl.getUniformLocation(job.program,name);
    uniform={clock:loc('clock'),profile:loc('profile'),tint:loc('tint'),
      image:loc('image'),catalogue:loc('catalogue')};
    redraw();
  },fail);
  return {
    gl,get failed(){return failed},get ready(){return !!uniform&&!failed},
    expose(catalog,p,t,wave,focus,x,y,diam,room,snapshotSize){
      if(!this.ready||disposed)return;
      // Stable allocation throughout the flight. Bound expensive volume
      // samples by the available eyepiece size, independent of screen DPI.
      const k=Math.min(devicePixelRatio,1.5,500/room,Math.sqrt(1050000/(innerWidth*innerHeight)));
      const w=snapshotSize?.w??Math.max(1,Math.round(innerWidth*k));
      const h=snapshotSize?.h??Math.max(1,Math.round(innerHeight*k));
      frame??=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
      try{
        if(w!==width||h!==height){
          texture??=gl.createTexture();gl.bindTexture(target,texture);
          gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
          gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
          gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
          gl.texImage2D(target,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
          gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,target,texture,0);
          gl.bindTexture(target,catalog);
          if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
            throw new Error('Incomplete sky target');
          width=w;height=h;
        }
        gl.viewport(0,0,w,h);gl.useProgram(job.program);
        gl.uniform1i(uniform.catalogue,5);
        gl.uniform4f(uniform.clock,t*p.speed,p.hip%139/22,wave,focus);
        gl.uniform2f(uniform.profile,p.profile,p.strength);
        gl.uniform3f(uniform.tint,p.rgb[0]/255,p.rgb[1]/255,p.rgb[2]/255);
        gl.uniform4f(uniform.image,x/innerWidth,y/innerHeight,3.06*innerWidth/diam,-3.06*innerHeight/diam);
        renderMapPass(gl,job.program);
      }catch(error){
        // A rejected export allocation must not disable live stellar light.
        if(snapshotSize){width=height=0;throw error}
        fail(error);
      }finally{
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
        gl.activeTexture(gl.TEXTURE5);gl.bindTexture(target,failed?catalog:texture);
      }
    },
    release(){
      if(disposed)return;
      disposed=true;
      if(texture)gl.deleteTexture(texture);
      if(frame)gl.deleteFramebuffer(frame);
      if(uniform)releaseMapProgram(gl,job.program);
    }
  };
}
// Project the same kind of emitter into a 2D context if WebGL is absent.
// Project tilted, branching arcs with variable reach and depth attenuation.
function drawSoftLight(ctx,p,t,a,f,yaw=0,pitch=0){
  ctx.save();ctx.globalCompositeOperation='lighter';
  if(p.profile===2)f=Math.min(1,f*1.82);
  t*=1.19*(p.speed??1);
  const seed=p.hip%139/22,phase=t*5+seed,w=ctx.canvas.width/2;
  const pulse=clamp((Math.sin(2.42*t+seed)+.26*Math.sin(4.31*t-2*seed)+.58)/1.39,0,1);
  const burst=pulse*pulse*(3-2*pulse);
  ctx.translate(w,w);ctx.scale(w*.65,w*.65);
  if(f<.15){
    glow(ctx,0,0,.42,[[0,'#fff'],[.24,p.color],[1,'#0000']]);
    ctx.restore();return;
  }
  const radius=.26+.76*f+.024*a*Math.sin(phase);
  ctx.scale(radius,radius);
  if(f>.74){
    ctx.beginPath();ctx.arc(0,0,2,0,TAU);ctx.arc(0,0,(f-.74)*1.26,0,TAU);
    ctx.clip('evenodd');
  }
  if(f>.74)glow(ctx,0,0,1.1,[[0,'#bbc5e8'],[.45,'#463764'],[.87,'#163e63'],[.91,'#9ad1ee'],[1,'#0000']]);
  else glow(ctx,0,0,1.17,[[0,'#fff'],[.24,p.color],[.51,p.warmth>.73?'#ab4220':'#3e5e94'],[1,'#0000']]);
  const co=Math.cos(yaw),si=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  for(let i=0;i<18;i++){
    const ring=.38+.39*Math.sin(i*31)**2,tilt=i*2.4+.27*Math.sin(phase+i);
    const hue=(p.warmth>.73?35:220)+a*112*Math.cos(i+phase*.34);
    ctx.strokeStyle='hsl('+hue+',82%,74%)';ctx.beginPath();
    for(let j=0;j<=64;j++){
      const u=j*TAU/64,jet=Math.sin(6*u+.57*phase+i+1.23*Math.sin(3*u-phase));
      const r=ring+(.07+.64*burst)/(1+14*jet*jet),arc=r*Math.sin(u),x=r*Math.cos(u);
      const y=arc*Math.cos(tilt)+.095*a*Math.sin(5*u+phase+i);
      const z=arc*Math.sin(tilt)+.089*a*Math.cos(3*u-phase+i);
      const depth=cp*(z*co-x*si)+y*sp;
      const k=1/(1.04-.16*depth);
      ctx.lineTo((x*co+z*si)*k,(y*cp-(z*co-x*si)*sp)*k);
      if(j%8===0){
        ctx.globalAlpha=clamp(.11+.06*depth,.025,.18);ctx.lineWidth=.018;ctx.stroke();
        ctx.globalAlpha*=.28;ctx.lineWidth=.088;ctx.stroke();ctx.beginPath();
        ctx.moveTo((x*co+z*si)*k,(y*cp-(z*co-x*si)*sp)*k);
      }
    }
  }
  ctx.restore();
}
