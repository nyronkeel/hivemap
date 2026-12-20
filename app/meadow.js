'use strict';
// Local instances only. A 32 m sliding grid stays fixed in world coordinates.
// The vertex stage reconstructs its roots on the same relief used by rayGap.
// Compact up to 8² near + 6² far grass tiles and one woodland tile.
// A tile ID stands for 14² deterministic roots. No per-blade buffers,
// texture uploads or extra draw calls when the camera moves.
function meadowTiles(out,n,rightX,rightY,s,c,h,woods){
  let count=0;
  if(h<21)for(const unit of [.25,.5]){
    const side=unit===.25?n:n*.75;
    const radius=side*.49*unit,step=14*unit;
    // Include a cell of padding for the fractional camera position.
    const margin=(step*.5+unit)*Math.SQRT2;
    for(let i=0;i<side;i+=14)for(let j=0;j<side;j+=14){
      const x=i-Math.floor(side*.5),y=j-Math.floor(side*.5);
      const u=(x+7)*unit,v=(y+7)*unit;
      const r2=u*u+v*v;
      if(r2>(radius+margin)**2)continue;
      if((v*rightX-u*rightY-margin)*c>h*s+.45)continue;
      out[count++]=x;out[count++]=y;out[count++]=unit;out[count++]=radius;
    }
  }
  if(woods){
    out[count++]=-7;out[count++]=-7;out[count++]=8;out[count++]=53;
  }
  return count;
}
function meadowProgram(gl,batch){
  const job=batch.begin('meadow',{depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler2D ridgeMap, mosaic, closeHeight;
    uniform vec4 groundFrame, groundDetail, lens, basis, weather;
    uniform vec3 patchUV;
    uniform vec4 tiles[101];
    out vec3 tint;
    out vec3 crown;
    ${groundHeightGLSL}
    ${coastGLSL}
    vec3 hash3(vec2 p){
      vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
      a+=dot(a,a.yzx+33.33);
      return fract((a.xxy+a.yzz)*a.zyx);
    }
    void main(){
      gl_Position=vec4(2.,2.,2.,1.);tint=vec3(0.);
      crown=vec3(0.,0.,-1.);
      vec2 right=basis.xy,along=vec2(-right.y,right.x);
      float s=basis.z,c=basis.w;
      vec4 tile=tiles[gl_InstanceID/196];
      int local=gl_InstanceID%196;
      float unit=tile.z;
      bool tree=unit>1.,beyond=unit==.5;
      vec2 anchor=groundFrame.xy/unit;
      vec2 id=floor(anchor)+tile.xy+vec2(local%14,local/14);
      vec3 cell=hash3(mod(id,4096./unit));
      vec2 at=(id-anchor+cell.xy)*unit;
      float d=length(at);
      if(d>tile.w||dot(at,along)*c>groundFrame.z*s+(tree?6.:.45)||(beyond&&d<weather.w*.049))return;
      vec3 hue=textureLod(mosaic,patchUV.xy+at*patchUV.z,0.).rgb;
      float green=smoothstep(-.032,.04,hue.g-hue.r)*smoothstep(.0,.072,hue.g-hue.b);
      if(green<.15||hue.r>.49||weather.z>.12)return;
      float bank=1.;
      if(coastAxes[2].x>0.){
        bank=smoothstep(.525,.56,coastCoverage(coastLocal(at)));
        if(bank<=0.)return;
      }
      vec2 point=groundFrame.xy+at;
      float clump=textureLod(ridgeMap,point/64.,1.).r;
      float size=smoothstep(.15,.83,clump+.35*cell.z);
      if(size<.04||cell.z>.94)return;
      float amplitude=smoothstep(.15,7.,weather.z*weather.y)*(.74+min(3.,length(groundDetail.xy)*14.));
      float z=dot(groundDetail.xy,at)+amplitude*(groundRipple(point)-groundRipple(groundFrame.xy));
      float flutter=sin(2.4*weather.x+dot(point,vec2(1.15355355,2.300971)));
      float gust=sin(.91*weather.x+dot(point,vec2(.073631,.047553)));
      if(tree){
        // Three overlapping leaf clusters use the same eighteen vertices
        // as a grass clump. Keep trunks rooted and fade into distant cover.
        if(green<.34||cell.z>.51||clump<.41||d<1.6)return;
        int k=gl_VertexID%6;
        float branch=float(gl_VertexID/6)-1.;
        vec2 corner=vec2(k==1||k==2||k==4?1.:0.,k==2||k>=4?1.:0.);
        float fade=(1.-smoothstep(34.,tile.w,d))*(1.-smoothstep(43.,92.,groundFrame.z));
        float tall=(5.+8.*size)*fade*groundDetail.z*smoothstep(1.6,3.,d)*bank;
        if(tall<.05)return;
        float centre=1.-abs(branch);
        float y=mix(.26+corner.y*(.55+.06*branch),corner.y,centre);
        float x=(corner.x-.5)*(.37+.17*centre)+branch*.16;
        x+=y*y*(.009*flutter+.022*gust);
        at+=tall*(right*x+along*(.48-y)*s);
        z+=tall*(.48+(y-.48)*c)-groundFrame.z-.09;
        crown=vec3(corner*2.-1.,cell.x+2.*centre);
        tint=mix(vec3(.095,.21,.094),vec3(.34,.445,.152),cell.y)*(.74+.26*y);
      }else{
        float blade=float(gl_VertexID/3);
        float k=float(gl_VertexID%3);
        float top=step(1.5,k);
        vec3 seed=hash3(231.1*cell.xy+blade*6.79);
        float fade=groundDetail.z*green*(1.-smoothstep(.47,1.,d/tile.w))*(1.-smoothstep(4.,21.,groundFrame.z));
        if(beyond)fade*=smoothstep(.049,.10,d/weather.w);
        float h=(.072+.32*size*size)*(.49+.66*seed.x)*fade*bank;
        vec2 lean=seed.yz-.5;
        // A broad travelling gust and out-of-phase tips, without stretching
        // blades in strong wind. Darker roots supply self-occlusion.
        vec2 bend=lean*1.35+vec2(.17*flutter+.28*gust,.10*gust);
        vec3 tip=normalize(vec3(bend,1.))*h;
        vec2 offset=lean*.12+top*tip.xy;
        offset+=right*((2.*k-1.)*(1.-top)*(.009+.012*seed.z)*fade*(beyond?2.3:1.));
        at+=offset;
        z+=tip.z*top-.023*(1.-top)-groundFrame.z;
        vec3 grass=mix(vec3(.145,.21,.057),vec3(.51,.56,.24),.32*seed.y+.68*size);
        vec3 dry=mix(grass,vec3(.72,.60,.36),smoothstep(.71,.95,cell.y)*.7);
        tint=dry*(.46+.69*top)*(.74+.34*seed.x+.09*top*gust);
      }
      float back=dot(at,along);
      vec2 screen=vec2(dot(at,right),-s*back+c*z);
      float w=-c*back-s*z;
      float depth=w>.012?(w-2.)*w/(w+2.):-w-.02;
      gl_Position=vec4(screen*lens.xy+lens.zw*w,depth,w);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint,crown;
    uniform vec3 light;
    out vec4 color;
    void main(){
      vec3 rgb=tint;
      if(crown.z>=0.){
        bool trunk=crown.z>1.;
        vec2 p=crown.xy;
        vec2 q=vec2(p.x,(p.y-(trunk?.24:0.))*(trunk?1.33:1.));
        float aa=1.-smoothstep(.015,.09,fwidth(p.y));
        vec2 tile=floor(p*21.+fract(crown.z)*50.);
        float leaf=mix(.5,fract(52.982*fract(dot(tile,vec2(.06711,.00584)))),aa);
        if(dot(q,q)>.81+.31*leaf){
          if(!trunk||abs(p.x)>.049||p.y>0.)discard;
          rgb=vec3(.22,.15,.091);
        }else rgb*=(.86+.25*q.y-.14*q.x)*(.78+.46*leaf);
      }
      color=vec4(rgb*light,1.);
    }`);
  return job.program;
}
function createMeadow(gl,main){
  const tiles=new Float32Array(101*4);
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
      u=Object.fromEntries(['ridgeMap','mosaic','closeHeight','coastAxes','patchUV','tiles[0]','groundFrame','groundDetail','lens','basis','weather','light']
        .map(k=>[k,gl.getUniformLocation(program,k)]));
      dirty=true;
    }catch(error){console.warn(error)}
  }
  function visible(f,fields){
    const elevation=f.gain>0?f.floor/f.gain:0;
    const show=f.blend>.99&&f.alt*20000000<92&&fields[0].texture&&elevation>1e-6&&elevation<.121;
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
  function draw(v,o,sky,patch,fields,axes){
    const f=v.flight;
    gl.useProgram(program);
    gl.uniform1i(u.ridgeMap,14);gl.uniform1i(u.mosaic,8);
    gl.uniform1i(u.closeHeight,13);gl.uniformMatrix4x2fv(u.coastAxes,false,axes);
    gl.uniform3f(u.patchUV,(patch[0]+f.ex*patch[2]*OUTER_RATIO)*patch[3],
      (patch[1]+f.ey*patch[2]*OUTER_RATIO)*patch[3],patch[2]*OUTER_RATIO*patch[3]/(MODEL_RADIUS_KM*1000));
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight);
    gl.uniform4f(u.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*f.y0/innerHeight);
    gl.uniform4f(u.basis,Math.cos(v.a),-Math.sin(v.a),v.s,v.c);
    const n=innerWidth<700||navigator.deviceMemory<=4?70:112;
    gl.uniform4f(u.weather,o.waveTime,f.gain*20000000,(f.z+f.D*v.s-f.alt)/f.gain,n);
    const lat=Carto.latitude(Math.min(.99,Math.hypot(f.ex,f.ey)));
    const lon=Carto.inverse(lat,Math.atan2(f.ex,f.ey)/RAD);
    const alt=Math.sin(lat*RAD)*Math.sin(sky.sun.lat*RAD)+Math.cos(lat*RAD)*Math.cos(sky.sun.lat*RAD)*Math.cos((lon-sky.sun.lon)*RAD);
    const day=o.shading?ease01((alt+.19)/.44):1;
    const b=o.brightness*.01;
    gl.uniform3f(u.light,b*(.115+.885*day),b*(.19+.81*day),b*(.30+.7*day));
    groundFrame(gl,u.groundFrame,u.groundDetail,fields,f);
    const count=meadowTiles(tiles,n,Math.cos(v.a),-Math.sin(v.a),v.s,v.c,f.alt*MODEL_RADIUS_KM*1000,o.woods);
    if(count){
      gl.uniform4fv(u['tiles[0]'],tiles,0,count);
      geometry.instanceCount=count/4*196;
      renderMapMesh(gl,geometry,mapEngines.get(gl).materials.get(program));
    }
    gl.useProgram(main);
  }
  return {draw,visible};
}
