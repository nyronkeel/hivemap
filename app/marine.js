'use strict';
// Positions in metres from the eye. The bow wave, propeller wash and
// contact shadow are shaded only on wet fragments, before the aerial pass.
const wakeGLSL=`
  uniform vec4 tracks[2]; // centre, heading scaled by visibility
  #ifdef CITY_WATER
    uniform vec2 curvature;
    float washNoise(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                 mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
    }
  #endif
  vec3 vesselWake(vec3 base,vec2 offset,float pixel,vec3 bounce){
    for(int i=0;i<2;i++){
      vec4 lane=tracks[i];
      if(dot(lane.zw,lane.zw)<.00001)continue;
      #ifdef CITY_WATER
        const float lengthM=10.,beam=.158;
      #else
        float lengthM=i==0?10.:42.,beam=i==0?.158:.106;
      #endif
      vec2 d=(offset-lane.xy)/lengthM;
      if(dot(d,d)>24.)continue;
      float amount=length(lane.zw);
      vec2 dir=lane.zw/amount;
      float aft=.45-dot(d,dir),lateral=dot(d,vec2(-dir.y,dir.x));
      #ifdef CITY_WATER
        lateral-=curvature[i]*max(0.,aft-.45)*max(0.,aft-.45);
      #endif
      float side=abs(lateral);
      // Approximate the silhouette with a hull and a stepped deckhouse.
      // The reflected ray comes from the same normal as the sun glint.
      if(bounce.z>.0&&dot(d,bounce.xy)<0.){
        float travel=-dot(d,bounce.xy)/max(.001,dot(bounce.xy,bounce.xy));
        float across=length(d+travel*bounce.xy);
        float extent=mix(.50,beam,abs(dot(dir,bounce.xy)));
        float along=across/max(extent,.01),h=travel*bounce.z;
        float roof=.113+.147*(1.-smoothstep(.42,.88,along));
        // A far hull spans only a fraction of the unresolved wave normals.
        // Fade both ends of its angular footprint instead of cutting the
        // reflected hull at the horizontal plane of a passing wave.
        float blur=min(.28,.025+.052*travel+.24*pixel/lengthM);
        float body=(1.-smoothstep(.74,1.1+blur,along))*smoothstep(0.,blur,h)*
                   (1.-smoothstep(roof-blur*.45,roof+blur,h));
        float deck=smoothstep(.092-.5*blur,.13+.5*blur,h);
        vec3 hull=mix(vec3(.017,.044,.071),vec3(.45,.55,.61),deck);
        float coverage=1./(1.+.41*travel+travel*travel*min(1.,swell.y));
        base=mix(base,hull,.58*body*amount*coverage*(1.-smoothstep(.29,.92,bounce.z)));
      }
      if(aft<-.18||aft>4.7||side>.33+.42*aft)continue;
      float shadow=1.-smoothstep(.74,1.3,length(vec2(side/(beam*1.52),(aft-.45)*1.69)));
      base*=1.-.53*amount*shadow;
      if(swell.y<=0.||aft<-.06)continue;
      #ifdef CITY_WATER
        // Keep foam in the water as the boat turns. Rotate the fine
        // octave and fade it before the knots are smaller than a pixel.
        vec2 p=offset-lane.xy+dir*min(8.,max(0.,aft-.45)*2.);
        float n=washNoise(1.38*p+vec2(.61,.32)*swell.x);
        float grit=washNoise(mat2(4.,3.,-3.,4.)*p+vec2(.68,-.52)*swell.x)
                  *(1.-smoothstep(.07,.24,pixel));
      #else
        float lod=max(0.,log2(max(.01,128.*pixel/lengthM)));
        vec2 p=d+dir*swell.x*(i==0?.59:.16);
        float n=textureLod(ridgeMap,vec2(.31,.17)*p+.036*sin(p.yx*12.),lod).r-.5;
        float grit=textureLod(ridgeMap,p*1.28,lod+2.).r-.48;
      #endif
      float trail=max(0.,aft-.85);
      float bow=side-.34*aft;
      float w=.036+.034*max(0.,aft)+pixel/lengthM;
      float front=bow+(.048+.04*trail)*n;
      // The leading divergent crests get farther apart behind the hull.
      float v=front/w;
      float edge=exp2(-v*v)+.46*exp2(-(v+2.6)*(v+2.6));
      float wash=side/(beam+.103*trail);
      float bubbles=(1.-smoothstep(.18,1.25,wash+.46*n))*smoothstep(.56,.94,aft);
      float seam=(side-min(beam,.56*aft))/(w+.019);
      float spray=exp2(-seam*seam*1.4)*(1.-smoothstep(.36,1.01,aft));
      float energy=(edge+.79*bubbles+spray)*smoothstep(-.052,.09,aft)*(1.-smoothstep(.48,4.7,aft));
      float froth=smoothstep(.04,1.1,energy*(1.17+.77*n+1.57*grit));
      float fade=amount*min(1.,swell.y*1.8);
      base+=vec3(.014,.206,.238)*energy*fade;
      base=mix(base,vec3(.91,.97,.99),min(.96,1.32*swell.w*froth*fade));
    }
    return base;
  }
`;

// Use the actual 64 × 64 FFT height channel. Reproduce the shader's
// periodic bend and half-texel offset before interpolating each probe.
function seaHeight(data,x,y,time){
  if(!data)return 0;
  const u=(x/128+.042*Math.sin(TAU*((11*x+3*y)/4096+.00062*time)))*64-.5;
  const v=(y/128+.042*Math.sin(TAU*((15*y-7*x)/4096-.00039*time)))*64-.5;
  return 1.66*crestProbe(data,u,v);
}
function riverHeight(data,x,y,time,span){
  if(!data)return 0;
  const u=(x*30+.055*Math.sin(TAU*(3*x+2*y)+time*.13))*64-.5;
  const v=(y*30+.055*Math.sin(TAU*(3*y-4*x)-time*.09))*64-.5;
  return .19*(span/(128*30))*crestProbe(data,u,v);
}
function crestProbe(data,u,v){
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
  const l=(i&63)*4,r=((i+1)&63)*4,t=(j&63)*256,s=((j+1)&63)*256;
  const h=((1-b)*((1-a)*data[t+l]+a*data[t+r])+b*((1-a)*data[s+l]+a*data[s+r])-128)/80;
  return h+.25*(h*h-.1521);
}

// Average the waterline at two cross sections and midships. A long keel
// spans multiple waves, damping pitch without frame-rate dependent state.
function vesselPose(kind,dx,dy,height){
  const half=kind?16:3.72,beam=kind?3.7:1.26;
  const sample=(x,y)=>height(dx*y-dy*x,dy*y+dx*x);
  const a=sample(-beam,half),b=sample(beam,half),c=sample(-beam,-half),d=sample(beam,-half);
  const e=sample(-beam,0),f=sample(beam,0);
  const lift=(a+b+c+d+2*(e+f))/8;
  const pitch=Math.atan((a+b-c-d)/(4*half)),roll=Math.atan((b-a+d-c+2*(f-e))/(8*beam));
  const s=Math.sin(pitch),t=Math.sin(roll),p=Math.cos(pitch),r=Math.cos(roll);
  return {lift,axes:[
    -dy*r-dx*s*t,dx*r-dy*s*t,p*t,
    dx*p,dy*p,s,
    dy*t-dx*s*r,-dx*t-dy*s*r,p*r
  ]};
}

// Sparse, opposite-running lanes anchored to the map. One candidate per
// class can be in range. Time, not camera motion, advances the vessels.
function seaLane(kind,x,y,time){
  const spacing=kind?3900:1350,range=kind?1340:520;
  const across=kind?130:52;
  const lane=Math.round((y+across)/spacing);
  const sign=(kind?-1:1)*(lane%2?-1:1);
  const phase=Math.sin(lane*13.187);
  const speed=(kind?5.8:6.4)+phase;
  const course=spacing*phase+sign*speed*(time-5);
  const px=course+Math.round((x-course)/spacing)*spacing;
  const angle=TAU*px/(3*spacing)+phase;
  const py=lane*spacing-across+spacing*.057*Math.sin(angle);
  const tangent=.057*TAU/3*Math.cos(angle);
  const dx=sign/Math.hypot(1,tangent);
  return {x:px-x,y:py-y,dx,dy:dx*tangent,range};
}

function vesselProgram(gl,batch){
  const job=batch.begin('vessels',{transparent:true,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    in vec3 position,normal,paint;
    uniform mat3 axes;
    uniform vec4 lens,basis,centre;
    uniform bool urban;
    out vec3 tint,N,point;
    void main(){
      point=centre.xyz+axes*position;
      N=axes*normal;tint=paint;
      float back=dot(point.xy,vec2(-basis.y,basis.x));
      vec2 screen=vec2(dot(point.xy,basis.xy),-basis.z*back+basis.w*point.z);
      float w=-basis.w*back-basis.z*point.z;
      gl_Position=vec4(screen*lens.xy+lens.zw*w,urban?w*.99999-.42:0.,w);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint,N,point;
    uniform vec4 light,centre;
    uniform float brightness;
    uniform bool urban;
    out vec4 color;
    void main(){
      vec3 n=normalize(N),eye=normalize(-point);
      float up=n.z*.5+.5,sun=max(0.,dot(n,light.xyz));
      vec3 sky=mix(vec3(.13,.25,.32),vec3(.53,.65,.79),up);
      vec3 diffuse=sky+vec3(.78,.69,.56)*sun;
      vec3 rgb=tint*mix(vec3(.137,.208,.31),diffuse,light.w);
      float spec=pow(max(0.,dot(reflect(-light.xyz,n),eye)),48.);
      rgb+=light.w*(.14+.26*(1.-tint.r))*spec;
      float fog=1.-exp(-.00022*length(point));
      vec3 haze=mix(vec3(.026,.075,.16),vec3(.76,.863,.92),light.w);
      color=vec4(mix(rgb*brightness,haze,fog),centre.w);
      // Match the nonlinear depth of the displaced sea even on long faces.
      gl_FragDepth=urban?gl_FragCoord.z:1./(1.+2.*gl_FragCoord.w);
    }`);
  return job;
}

// Routes are measured in the worker after roads have been drawn. Arc
// speed falls on the tighter turns. Keep the route anchored to its tile.
function riverCourse(route,t,span){
  const [x,y,u,v,a,b]=route;
  const phase=t*5/a,c=Math.cos(phase),s=Math.sin(phase);
  const speed=Math.hypot(a*s,b*c);
  return {x:x+(u*a*c-v*b*s)/span,y:y+(v*a*c+u*b*s)/span,
    dx:(-u*a*s-v*b*c)/speed,dy:(-v*a*s+u*b*c)/speed,bend:5*a*b/speed**3};
}

function createFleet(gl,job){
  const {program,material}=job;
  const u=Object.fromEntries(['axes','lens','basis','centre','light','brightness','urban'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const origin=Carto.xy(20,-38),scale=MODEL_RADIUS_KM*1000;
  const tracks=new Float32Array(8),models=[],boats=[];
  function hull(kind){
    if(models[kind])return models[kind];
    const {vertices,indices}=vesselMesh(kind);
    const g=new THREE.BufferGeometry(),buffer=new THREE.InterleavedBuffer(vertices,9);
    for(const [i,name] of ['position','normal','paint'].entries())
      g.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,3,3*i));
    g.setIndex(new THREE.BufferAttribute(indices,1));
    return models[kind]=g;
  }
  // Keep the hull and both ends of its keel on the water side of the
  // same coast as the surf. Read the small colour swatch only on fallback.
  let atlas,swatch;
  function setAtlas(canvas){atlas=canvas;swatch=null}
  function depth(x,y,patch,charted){
    if(!atlas||heightAt(x,y)>.00001)return 0;
    if(charted){
      const land=CityCoast.shore(...CityGeo.fromDisk(x,y));
      return land<.46?1-.56*ease01(land/.46):0;
    }
    const px=patch[0]+x*patch[2]*OUTER_RATIO-.5,py=patch[1]+y*patch[2]*OUTER_RATIO-.5;
    const i=Math.floor(px),j=Math.floor(py);
    if(!swatch||i<swatch.x||j<swatch.y||i>=swatch.x+7||j>=swatch.y+7){
      swatch={x:i-3,y:j-3,data:atlas.getContext('2d').getImageData(i-3,j-3,8,8).data};
    }
    const p=((j-swatch.y)*8+i-swatch.x)*4,a=px-i,b=py-j;
    const d=swatch.data;
    const ch=k=>(1-b)*((1-a)*d[p+k]+a*d[p+k+4])+b*((1-a)*d[p+k+32]+a*d[p+k+36]);
    const red=ch(0),green=ch(1),blue=ch(2);
    if(ch(3)<248||red>105||blue-red<24||blue-green<7)return 0;
    return 1-.56*ease01(((green-red)/255-.14)/.32);
  }
  function prepare(v,o,patch,data,weight,charted){
    const f=v.flight,eye=(f.floor+f.alt)*scale;
    boats.length=0;tracks.fill(0);
    if(!patch[3]||weight<=0||eye>=1340||Math.hypot(f.ex,f.ey)>.827)return false;
    const x=(f.ex-origin[0])*scale,y=(f.ey-origin[1])*scale;
    for(let kind=0;kind<2;kind++){
      const lane=seaLane(kind,x,y,o.waveTime);
      const {x:rx,y:ry,dx,dy,range}=lane;
      const dist=Math.hypot(rx,ry,eye);
      if(dist>=range)continue;
      const px=f.ex+rx/scale,py=f.ey+ry/scale;
      const water=depth(px,py,patch,charted);
      if(!water)continue;
      const ahead=(kind?45:16)/scale;
      if(!depth(px+ahead*dx,py+ahead*dy,patch,charted)||!depth(px-ahead*dx,py-ahead*dy,patch,charted))continue;
      const visible=weight*ease01((range-dist)/(.4*range));
      tracks.set([rx,ry,dx*visible,dy*visible],kind*4);
      // A departing boat can leave its wake in frame. Only prepare the
      // hull when some part of it can reach the camera's front half-space.
      const along=rx*Math.sin(v.a)+ry*Math.cos(v.a);
      if(eye*v.s-along*v.c<(kind?-29:-7))continue;
      const focal=f.D*v.r*f.ratio;
      const height=(u,w)=>{
        // Match the footprint and grazing-angle limits on sea displacement.
        const ex=rx+u,ey=ry+w,drop=eye/Math.hypot(ex,ey,eye);
        const back=ex*Math.sin(v.a)+ey*Math.cos(v.a);
        const right=ex*Math.cos(v.a)-ey*Math.sin(v.a);
        const forward=Math.max(.001,eye*v.s-back*v.c);
        const pixel=forward/focal*Math.max(1,Math.hypot(forward,v.c*right)/Math.max(.001,eye));
        const footprint=Math.max(.21*pixel,Math.sqrt(pixel*Math.hypot(ex,ey,eye)/focal));
        const resolved=ease01((drop-.008)/.039)*(1-ease01((footprint-.72)/1.68))*(1-ease01((footprint-.72)/3.48));
        const gain=Math.min(5.8*drop/1.66,Math.min(1.3,o.waves*.01)*water*resolved);
        return seaHeight(data,px*scale+u,py*scale+w,o.waveTime)*gain;
      };
      const {lift,axes}=vesselPose(kind,dx,dy,height);
      boats.push({kind,x:rx,y:ry,z:lift-eye,axes,visible});
    }
    return boats.length>0;
  }
  const curvature=new Float32Array(2);
  function river(anchor,tiles,eye,rise,o,launchFade,data,focal){
    const {m,span,ox,oy,left,top,amount}=anchor;
    tracks.fill(0);boats.length=0;
    for(const [tile,fade] of tiles){
      if(!tile.route)continue;
      const t=o.waveTime+((tile.x*151+tile.y*283)%179);
      const route=riverCourse(tile.route,t,span);
      const px=tile.x-left+route.x,py=tile.y-top+route.y;
      const x=m[0]*(px-ox)+m[2]*(py-oy),y=m[1]*(px-ox)+m[3]*(py-oy);
      const z=rise(px,py)-eye,dist=Math.hypot(x,y,z);
      if(dist>=490)continue;
      const visible=amount*ease01((490-dist)/220)*launchFade(tile,fade,route,x,y,z);
      if(!visible)continue;
      const vx=m[0]*route.dx+m[2]*route.dy,vy=m[1]*route.dx+m[3]*route.dy;
      const dx=vx/Math.hypot(vx,vy),dy=vy/Math.hypot(vx,vy);
      const height=(u,w)=>{
        const east=(m[3]*u-m[2]*w)/(m[0]*m[3]-m[1]*m[2]);
        const south=(m[0]*w-m[1]*u)/(m[0]*m[3]-m[1]*m[2]);
        const level=rise(px+east,py+south)-eye;
        const distance=Math.hypot(x+u,y+w,level);
        const drop=-level/Math.max(.001,distance);
        if(drop<=.008||!data)return level;
        const pixel=distance*(128*30)/(span*focal*Math.sqrt(drop));
        const resolved=ease01((drop-.008)/.039)*(1-ease01((pixel-.72)/1.68))*(1-ease01((pixel-.72)/3.48));
        const gain=Math.min(5.8*drop/.19,Math.min(1.3,o.waves*.01)*resolved);
        return level+riverHeight(data,px+east,py+south,o.waveTime,span)*gain;
      };
      const {lift,axes}=vesselPose(0,dx,dy,height);
      boats.push({kind:0,x,y,z:lift,dx,dy,axes,visible,dist,bend:route.bend});
    }
    if(boats.length>2){boats.sort((a,b)=>a.dist-b.dist);boats.length=2}
    for(let i=0;i<boats.length;i++){
      const b=boats[i];
      tracks.set([b.x,b.y,b.dx*b.visible,b.dy*b.visible],4*i);
      curvature[i]=b.bend;
    }
    return boats.length>0;
  }
  function draw(v,o,sky,urban=false){
    const f=v.flight,angle=Math.atan2(f.ex,f.ey);
    const lat=Carto.latitude(Carto.chartRadius(f.ex,f.ey,Math.hypot(f.ex,f.ey),true));
    const lon=Carto.inverse(lat,angle/RAD);
    const a=lat*RAD,b=sky.sun.lat*RAD,h=(sky.sun.lon-lon)*RAD;
    const east=Math.cos(b)*Math.sin(h),south=Math.sin(a)*Math.cos(b)*Math.cos(h)-Math.cos(a)*Math.sin(b);
    const alt=Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(h);
    const c=Math.cos(angle),s=Math.sin(angle);
    gl.useProgram(program);
    gl.uniform1i(u.urban,urban?1:0);
    if(o.shading)gl.uniform4f(u.light,c*east+s*south,c*south-s*east,alt,ease01((alt+.19)/.44));
    else gl.uniform4f(u.light,-.6,-.44,.67,1);
    gl.uniform1f(u.brightness,o.brightness*.01);
    const focal=f.D*f.R;
    gl.uniform4f(u.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*f.y0/innerHeight);
    gl.uniform4f(u.basis,Math.cos(v.a),-Math.sin(v.a),v.s,v.c);
    for(const boat of boats){
      gl.uniform4f(u.centre,boat.x,boat.y,boat.z,boat.visible);
      gl.uniformMatrix3fv(u.axes,false,boat.axes);
      material.blending=boat.visible<1?THREE.NormalBlending:THREE.NoBlending;
      renderMapMesh(gl,hull(boat.kind),material);
    }
  }
  function release(){
    for(const g of models)g?.dispose();
    releaseMapProgram(gl,program);
  }
  return {setAtlas,prepare,draw,tracks,curvature,river,release};
}
