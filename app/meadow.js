'use strict';
// Local instances only. A 32 m sliding grid stays fixed in world coordinates.
// The vertex stage reconstructs its roots on the same relief used by rayGap.
function meadowProgram(gl,batch){
  const job=batch.begin('meadow',{depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler2D ridgeMap, mosaic;
    uniform vec4 groundFrame, groundDetail, lens, basis, weather;
    uniform vec2 patchUV;
    out vec3 tint;
    ${groundHeightGLSL}
    vec3 hash3(vec2 p){
      vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
      a+=dot(a,a.yzx+33.33);
      return fract((a.xxy+a.yzz)*a.zyx);
    }
    void main(){
      gl_Position=vec4(2.,2.,2.,1.);tint=vec3(0.);
      vec3 hue=textureLod(mosaic,patchUV,0.).rgb;
      float green=smoothstep(-.032,.04,hue.g-hue.r)*smoothstep(.0,.072,hue.g-hue.b);
      if(green<.15||hue.r>.49||weather.z>.12)return;
      vec2 right=basis.xy,along=vec2(-right.y,right.x);
      float s=basis.z,c=basis.w;
      float index=float(gl_InstanceID);
      bool beyond=index>=weather.w*weather.w;
      float side=beyond?weather.w*.75:weather.w;
      if(beyond)index-=weather.w*weather.w;
      float unit=beyond?.5:.25;
      vec2 anchor=groundFrame.xy/unit;
      vec2 id=floor(anchor)-floor(side*.5)+vec2(mod(index,side),floor(index/side));
      vec3 cell=hash3(mod(id,16384.));
      vec2 at=(id-anchor+cell.xy)*unit;
      float d=length(at);
      if(d>side*.49*unit||dot(at,along)*c>groundFrame.z*s+.45||(beyond&&d<weather.w*.049))return;
      vec2 point=groundFrame.xy+at;
      float clump=textureLod(ridgeMap,point/64.,1.).r;
      float size=smoothstep(.15,.83,clump+.35*cell.z);
      if(size<.04||cell.z>.94)return;
      float amplitude=smoothstep(.15,7.,weather.z*weather.y)*(.74+min(3.,length(groundDetail.xy)*14.));
      float z=dot(groundDetail.xy,at)+amplitude*(groundRipple(point)-groundRipple(groundFrame.xy));
      float blade=float(gl_VertexID/3);
      float k=float(gl_VertexID%3);
      float top=step(1.5,k);
      vec3 seed=hash3(231.1*cell.xy+blade*6.79);
      float fade=groundDetail.z*green*(1.-smoothstep(.23,.49,d/(side*unit)))*(1.-smoothstep(4.,21.,groundFrame.z));
      if(beyond)fade*=smoothstep(.049,.10,d/weather.w);
      float h=(.072+.32*size*size)*(.49+.66*seed.x)*fade;
      vec2 lean=seed.yz-.5;
      float flutter=sin(2.4*weather.x+dot(point,vec2(1.15355355,2.300971)));
      vec2 offset=lean*.12+top*h*(lean*1.51+vec2(.13*flutter,.045));
      offset+=right*((2.*k-1.)*(1.-top)*(.009+.012*seed.z)*fade*(beyond?2.3:1.));
      at+=offset;
      z+=h*top-.023*(1.-top)-groundFrame.z;
      float back=dot(at,along);
      vec2 screen=vec2(dot(at,right),-s*back+c*z);
      float w=-c*back-s*z;
      if(w<=.012)return;
      gl_Position=vec4(screen*lens.xy+lens.zw*w,(w-2.)*w/(w+2.),w);
      vec3 grass=mix(vec3(.145,.21,.057),vec3(.51,.56,.24),.32*seed.y+.68*size);
      vec3 dry=mix(grass,vec3(.72,.60,.36),smoothstep(.71,.95,cell.y)*.7);
      tint=dry*(.48+.65*top)*(.74+.34*seed.x);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint;
    uniform vec3 light;
    out vec4 color;
    void main(){color=vec4(tint*light,1.);}`);
  return job.program;
}
function createMeadow(gl,main){
  let pending=false,program=null,u,geometry,release=0;
  async function prepare(){
    pending=true;
    try{
      const batch=createShaderBatch(gl),p=meadowProgram(gl,batch);
      await batch.ready();
      if(gl.isContextLost())return;
      program=p;
      // The vertex shader generates six triangles per clump from the IDs.
      geometry=new THREE.InstancedBufferGeometry();
      geometry.setDrawRange(0,18);
      u=Object.fromEntries(['ridgeMap','mosaic','patchUV','groundFrame','groundDetail','lens','basis','weather','light']
        .map(k=>[k,gl.getUniformLocation(program,k)]));
      dirty=true;
    }catch(error){console.warn(error)}
  }
  function visible(f,fields){
    const elevation=f.gain>0?f.floor/f.gain:0;
    const show=f.blend>.99&&f.alt*20000000<35&&fields[0].texture&&elevation>1e-6&&elevation<.121;
    if(!show){
      if(program&&!release)release=setTimeout(()=>{
        geometry.dispose();geometry=null;
        releaseMapProgram(gl,program);program=null;pending=false;release=0;
      },4500);
      return false;
    }
    if(release){clearTimeout(release);release=0}
    if(!pending)prepare();
    return !!program;
  }
  function draw(v,o,sky,patch,fields){
    const f=v.flight;
    gl.useProgram(program);
    gl.uniform1i(u.ridgeMap,14);gl.uniform1i(u.mosaic,8);
    gl.uniform2f(u.patchUV,(patch[0]+f.ex*patch[2]*OUTER_RATIO)*patch[3],(patch[1]+f.ey*patch[2]*OUTER_RATIO)*patch[3]);
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight);
    gl.uniform4f(u.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*f.y0/innerHeight);
    gl.uniform4f(u.basis,Math.cos(v.a),-Math.sin(v.a),v.s,v.c);
    const n=innerWidth<700||navigator.deviceMemory<=4?72:112;
    gl.uniform4f(u.weather,o.waveTime,f.gain*20000000,(f.z+f.D*v.s-f.alt)/f.gain,n);
    const lat=Carto.latitude(Math.min(.99,Math.hypot(f.ex,f.ey)));
    const lon=Carto.inverse(lat,Math.atan2(f.ex,f.ey)/RAD);
    const alt=Math.sin(lat*RAD)*Math.sin(sky.sun.lat*RAD)+Math.cos(lat*RAD)*Math.cos(sky.sun.lat*RAD)*Math.cos((lon-sky.sun.lon)*RAD);
    const day=o.shading?ease01((alt+.19)/.44):1;
    const b=o.brightness*.01;
    gl.uniform3f(u.light,b*(.115+.885*day),b*(.19+.81*day),b*(.30+.7*day));
    groundFrame(gl,u.groundFrame,u.groundDetail,fields,f);
    geometry.instanceCount=n*n*25/16;
    renderMapMesh(gl,geometry,mapEngines.get(gl).materials.get(program));
    gl.useProgram(main);
  }
  return {draw,visible};
}
