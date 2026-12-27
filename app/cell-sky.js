'use strict';

// Every cap has its own territory. Index 0 is the home cell's outer
// sea, 1 its middle belt, 2 the surveyed Earth. Each further cell has an
// outer zone followed by its nested belts, largest first.
const skyCount=3+Hive.cells.slice(1).reduce((n,c)=>n+1+c.belts,0);
const orbitSteps=128;
function orbitBoundary(edge,cx,cy){
  // Intersect rays with the actual chords once, including bowed walls.
  const table=new Float32Array(orbitSteps);
  for(let i=0;i<orbitSteps;i++){
    const t=i*TAU/orbitSteps,u=Math.cos(t),v=Math.sin(t);
    let x=edge.at(-1)[0]-cx,y=edge.at(-1)[1]-cy,h=x*v-y*u;
    for(let j=0;j<edge.length;j++){
      const a=edge[j][0]-cx,b=edge[j][1]-cy,d=a*v-b*u;
      if((d>0)!==(h>0)){
        const s=h/(h-d);
        table[i]=Math.max(table[i],(x+s*(a-x))*u+(y+s*(b-y))*v);
      }
      x=a;y=b;h=d;
    }
  }
  return table;
}
function orbitPath(zone,slot,rand){
  const {inner,outer,band}=zone,inside=!!inner,deep=!!band;
  const min=Math.min(...outer),max=inner?Math.max(...inner):0;
  // Prefer a circular orbit fitting the entire gap. If a sector is too
  // narrow, let the path follow the ice only where clearance requires it.
  const pad=deep?.014:.208,margin=inside?.014:.08*min;
  const range=[.43,.65,.56,.32][slot]+(rand()-.5)*.064;
  const f=inside?range:.26+.54*range;
  const path=new Float32Array(orbitSteps);
  for(let i=0;i<orbitSteps;i++){
    const a=inner?inner[i]:0,b=outer[i],gap=b-a;
    const lo=a+Math.min(margin,.20*gap),hi=b-Math.min(pad,.57*gap);
    const circle=max+margin+f*(min-pad-max-margin);
    path[i]=Math.max(lo,Math.min(hi,min>max+margin+pad?circle:lo+(hi-lo)*f));
  }
  return path;
}
function makeCellSkies(){
  const homes=new Float32Array(4*Hive.cells.length),zones=[],systems=[];
  const meta=new Float32Array(4*skyCount),lamps=new Float32Array(16*skyCount);
  homes[2]=-1;
  let capacity=2;
  for(const cell of Hive.cells){
    const {id,x,y,water}=cell;
    const rand=randomSeries(Math.imul(0x9e3779b9,id)^0x4ab7810);
    // Orbital rates must not perturb the established populations or paths.
    const rates=randomSeries(Math.imul(0x85ebca6b,id)^0xb729c1);
    // Keep the original sunless worlds. Within temperate worlds a
    // permanently unlit inner pocket can itself carry ice.
    const suns=id?(rand()<.16?0:rand()<.21?2:1):2;
    const moons=id?(rand()<.23?0:rand()<.26?2:1):1;
    const cold=suns===0;
    homes.set([x,y,id?water:-1,+cold],4*id);
    const bands=cell.bands.slice().reverse();
    if(!id)for(const radius of [Hive.secondRadius,Hive.firstRadius]){
      const rim=Array.from({length:orbitSteps},(_,i)=>{
        const t=i*TAU/orbitSteps,u=Math.cos(t),v=Math.sin(t),r=radius(u,v);
        return [r*u,r*v];
      });
      bands.push({x0:0,y0:0,rim});
    }
    const cx=bands[0]?.x0??x,cy=bands[0]?.y0??y;
    const bounds=[cell.edge,...bands.map(b=>b.rim)].map(r=>orbitBoundary(r,cx,cy));
    const bodies=[],stars=[],regions=[];
    for(let depth=0;depth<bounds.length;depth++){
      const band=bands[depth-1],index=zones.length;
      const ns=!depth?suns:!id?1:cold?0:rand()<.27?0:rand()<.24?2:1;
      const nm=!depth?moons:!id?1:cold&&!moons?0:rand()<.27?0:rand()<.29?2:1;
      const zone={cell,cx,cy,depth,index,band,edge:band?.rim??cell.edge,hole:bands[depth]?.rim,
        outer:bounds[depth],inner:bounds[depth+1],cold:!ns,bodies:[]};
      zones.push(zone);regions.push(zone);
      // Project each local sky about its own pole. Keep the climate bit
      // in the sign, leaving the full water datum and one vec4 per dome.
      const radius=zone.outer.reduce((sum,r)=>sum+r,0)/orbitSteps;
      meta.set([cx,cy,id?water:-1,(zone.cold?1.55:-1.55)/radius],index*4);
      if(index===2)continue; // Earth's ephemeris is supplied by the atlas.
      const first=TAU*rand(),sense=rand()<.21?-1:1;
      for(let kind=0;kind<2;kind++)for(let j=0;j<(kind?nm:ns);j++){
        const slot=2*kind+j,path=orbitPath(zone,slot,rand);
        const size=(depth?.56:.87)*(.86+.24*rand());
        const speed=sense*(1+j+depth%2);
        const body={kind,j,slot,path,zone,speed,drift:speed*(rates()-.5)*.56,
          angle:first+kind*(1.9+.66*rand())+j*(2.55+.58*rand()),
          lift:[.52,.62,.40,.32][slot],size,phase:rand()};
        zone.bodies.push(body);bodies.push(body);
      }
    }
    if(id){
      const count=5+Math.floor(6*rand());
      const reach=Math.min(.83,...cell.edge.map(([a,b])=>.86*Math.hypot(a-x,b-y)));
      for(let j=0;j<count;j++){
        const a=TAU*rand(),r=Math.sqrt(rand())*reach;
        stars.push({x:x+r*Math.sin(a),y:y+r*Math.cos(a),
          altitude:.64+.16*rand()-.20*r*r,size:.65+.55*rand(),tint:rand()});
      }
    }
    capacity+=bodies.length+stars.length;
    systems.push({cell,bodies,stars,regions});
  }
  return {homes,meta,systems,zones,lamps,central:lamps.subarray(0,32),
    phases:new Float64Array(4*skyCount),
    points:new Float32Array(8*capacity),count:0,starCount:0,strength:0};
}

// Only an integer can multiply wrapped longitude without a discontinuity.
// Accumulate the fractional part in UTC days from J2000, never frame deltas.
function skyOrbitAngle(body,longitude,days){
  return body.angle+body.speed*longitude+TAU*(body.drift*days%1);
}
function skyBodyRadius(solar,span,pxScale){
  return Math.max(1.7*pxScale,(solar?.031:.026)*span);
}

// Interpolated chord limits are periodic in azimuth, including the wrap.
function orbitSample(table,t){
  const i=Math.floor(t),f=t-i;
  return table[i&127]*(1-f)+table[(i+1)&127]*f;
}
function orbitPoint(body,angle,o,heights){
  const {zone,path,lift}=body,{cell,band,cx,cy}=zone;
  const t=angle*(orbitSteps/TAU),u=Math.cos(angle),v=Math.sin(angle);
  const edge=orbitSample(zone.outer,t);
  let r=orbitSample(path,t);
  if(zone.index===1){
    const hole=Hive.firstRadius(u,v)*(o.radius??100)*.01;
    r=Math.max(r,hole+.38*(edge-hole));
  }
  const x=cx+u*r,y=cy+v*r;
  const h=o.shellHeight*.01;
  // For a pinned cap use a conservative inscribed spherical section.
  // Lower the flight plane near its edge, including the outermost
  // segments adjacent to a three-way joint.
  let height;
  if(!band){
    const top=shellRoofZ(cell,x,y,o)-cell.water;
    // Keep two suns below the same optical horizon as a single sun.
    const paired=zone.bodies[1]?.kind===0;
    height=Math.min(.064+lift*(paired?.50:.76)*h,.72*top);
  }else{
    const peak=zone.index===1?heights[2]*(.885*233/448)/shellAltitude:
      h*.78*band.minRadius;
    const f=r/edge;
    height=peak*Math.min(lift*Math.sqrt(Math.max(0,1-f*f)),1.12*(1-f));
  }
  return [x,y,height];
}
// Decorative lights leave the central chart clear all the way to sea
// level. For orbiting discs only the segment from eye to source can
// intersect the dome. The rest of the ray is behind the source.
function skyClearance(v,o){
  const f=v.flight,r=f.ratio*Math.max(1,o.radius*.01),h=f.ratio*o.domeKm/MODEL_RADIUS_KM;
  const x=f.ex*f.ratio/r,y=f.ey*f.ratio/r,z=(f.z+f.D*v.s)*f.ratio/h;
  return (u,w,a,disc=false)=>{
    const dx=u/r-x,dy=w/r-y,dz=a/h-z;
    const length2=Math.max(1e-8,dx*dx+dy*dy+dz*dz);
    const nearest=-(x*dx+y*dy+z*dz)/length2;
    const t=clamp(nearest,0,disc?1:dz<0?-z/dz:Infinity);
    const distance=Math.hypot(x+t*dx,y+t*dy,z+t*dz);
    const background=ease01((distance-1.19)/.39);
    if(!disc||nearest<=1)return background;
    // Ease out of the glass margin as the body moves in front, using
    // depth in dome radii so zooming cannot change the transition.
    const front=ease01((nearest-1)*Math.sqrt(length2)/.39);
    return background+(ease01((distance-1)/.19)-background)*front;
  };
}
// Homogeneous differences keep the light bearing continuous even when
// a luminary crosses the eye plane. Coordinates here are in cell units.
function skyBearing(v,source,lunar){
  const f=v.flight,ca=Math.cos(v.a),sa=Math.sin(v.a);
  function ray(p){
    const x=p[0]-f.ex*f.ratio,y=p[1]-f.ey*f.ratio,z=p[2]-(f.z+f.D*v.s)*f.ratio;
    const t=x*sa+y*ca;
    return [x*ca-y*sa,t*v.s-z*v.c,-t*v.c-z*v.s];
  }
  const a=ray(source),b=ray(lunar);
  return Math.atan2(a[1]*b[2]-b[1]*a[2],a[0]*b[2]-b[0]*a[2]);
}
// The software overview and foreground share one opacity budget. The
// overview receives the computed shelf fade, the foreground the raw options.
function centralPinWeight(v,o){
  if(!o.outer||!o.hive)return 0;
  const weight=1-ease01((v.zoom-Hive.passage.overlay)/.21);
  return weight>0?weight*(o.hiveFade??hiveVisibility(v)):0;
}
function updateCellSkies(state,v,o,sky,visible){
  const {points,lamps}=state;
  state.count=state.starCount=state.strength=0;
  // Rock copies can see any system, so their light buffer is complete
  // and camera independent. Never reuse the culled software subset.
  const active=o.outer&&(o.hive||o.homeSky);
  const inputs=active&&o.solidBodies&&o.hive?[
    o.simTime,sky.sun.lon,sky.sun.lat,sky.moon.lon,sky.moon.lat,sky.phase,
    o.sun,o.moon,o.autoPhase,o.phase,o.shellHeight,o.domeKm,o.radius,
    o.sunKm,o.moonKm,o.atlas,v.flight.ratio
  ]:null;
  const reuse=inputs&&state.inputs&&inputs.every((value,i)=>value===state.inputs[i]);
  state.inputs=inputs;
  if(!reuse){
    state.generation=(state.generation||0)+1;
    lamps.fill(0);
  }
  if(!active)return;
  state.strength=o.shading?1:0;
  const heights=shellHeights(o);
  const entry=ease01((v.zoom-.104)/.14);
  const glow=entry*o.hiveFade,homeGlow=entry*(1-ease01((v.zoom-2.8)/2));
  const pinpricks=o.stars*.01*ease01((v.zoom-.178)/.17)*o.hiveFade;
  const ca=Math.cos(v.a),sa=Math.sin(v.a),h=o.shellHeight*.01;
  const sunAngle=sky.sun.lon*RAD,moonAngle=sky.moon.lon*RAD;
  const days=o.simTime==null?0:(o.simTime-946728000000)/86400000;
  const sunRadius=o.sunSize/129,moonRadius=o.moonSize/136;
  const intensity=o.bloom/100;
  const clearance=skyClearance(v,o);
  let k=0;
  function point(x,y,z,type,size,power,phase,light){
    points[k++]=x;points[k++]=y;points[k++]=z;points[k++]=type;
    points[k++]=size;points[k++]=power;points[k++]=phase;points[k++]=light;
  }
  // Only the software overview needs pinpoints beyond the overlay.
  // The central 3D pair shares the rock's depth buffer at every distance.
  const power=o.solidBodies?0:entry*centralPinWeight(v,o);
  // The distant rock basins share the same chart and lights. Fill the
  // reserved Earth slot for those copies without drawing a second globe.
  const copies=o.solidBodies&&o.hive;
  if(power>0||copies&&!reuse){
    let sun;
    for(const key of ['sun','moon']){
      const {x,y,altitude}=orbitPose(o,key,sky[key],o.atlas);
      const scale=v.flight.ratio,lunar=key==='moon';
      const location=[scale*x,scale*y,scale*altitude];
      if(!lunar)sun=location;
      if(copies&&o[key]){
        const intensity=lunar?.21*(.65-.35*Math.cos(TAU*(o.autoPhase?sky.phase:o.phase/100))):3.25;
        lamps.set([...location,intensity*location[2]**2],lunar?40:32);
      }
      if(power>0&&o[key])point(...location,lunar?-1:1,.80*(lunar?moonRadius:sunRadius),power,
        TAU*(o.autoPhase?sky.phase:o.phase/100),lunar?skyBearing(v,sun,location):intensity);
    }
  }
  for(const {cell,bodies,stars} of state.systems){
    const {x,y,id,water}=cell;
    if(id&&!o.hive)break;
    const inView=!visible||visible(ca*x-sa*y,sa*x+ca*y,1.94,1.94,water,2.30);
    if(id&&!inView&&!copies)continue;
    const amount=id?glow:homeGlow;
    if(reuse&&(!inView||amount<=0))continue;
    for(const body of bodies){
      const lunar=body.kind===1;
      if(lunar?!o.moon:!o.sun)continue;
      const sun=body.zone.bodies[0];
      const offset=16*body.zone.index+4*body.slot;
      if(!reuse){
        const a=skyOrbitAngle(body,lunar?moonAngle:sunAngle,days);
        const [u,w,height]=orbitPoint(body,a,o,heights);
        // The visible terminator and the light on the ground use one phase.
        let phase=TAU*(o.autoPhase?body.phase+sky.phase:o.phase/100);
        if(lunar&&o.autoPhase&&sun.kind===0)
          phase+=(a-body.angle-moonAngle)-(skyOrbitAngle(sun,sunAngle,days)-sun.angle-sunAngle);
        state.phases[offset/4]=phase;
        lamps[offset]=u;lamps[offset+1]=w;lamps[offset+2]=height;
        const scale=body.zone.band?Math.max(.085,height):Math.max(.18,height);
        lamps[offset+3]=scale*scale*(lunar?.21*(.65-.35*Math.cos(phase)):3.25);
      }
      if(inView&&amount>0){
        const u=lamps[offset],w=lamps[offset+1],z=water+lamps[offset+2],phase=state.phases[offset/4];
        let bearing=phase;
        if(lunar&&sun.kind===0){
          const j=16*body.zone.index;
          const source=o.sun?[lamps[j],lamps[j+1],lamps[j+2]]:
            orbitPoint(sun,skyOrbitAngle(sun,sunAngle,days),o,heights);
          source[2]+=water;
          bearing=skyBearing(v,source,[u,w,z]);
        }
        // The depth buffer clips real spheres. The chart clearance
        // envelope is only for decorative stars and the software view.
        point(u,w,z,lunar?-1:1,body.size*(lunar?moonRadius:sunRadius),
          o.solidBodies?amount:amount*clearance(u,w,z,true),phase,lunar?bearing:intensity);
      }
    }
    if(!inView||pinpricks<.003)continue;
    for(const star of stars){
      const z=Math.min(water+.133+star.altitude*h,shellRoofZ(cell,star.x,star.y,o)-.055*h-.012);
      point(star.x,star.y,z,0,star.size,pinpricks*clearance(star.x,star.y,z),star.tint,0);
      state.starCount++;
    }
  }
  state.count=k/8;
}

// The optical horizon determines day and night. Point-source falloff
// controls the brighter pool under a sun, never the reach of daylight.
const pointLightGLSL=`
  const float skyTwilight=${twilightWidth};
  float irradiance(vec4 src,vec2 p,vec3 N){
    vec3 d=vec3(src.xy-p,src.z);
    float inv=inversesqrt(max(dot(d,d),.00004));
    return src.w*max(0.,dot(N,d))*inv*inv*inv;
  }
  // Dot product of inverse stereographic directions, expressed directly
  // in cell coordinates. Both signs of cap.z have the same geometry.
  float skyLens(vec2 p,vec3 cap){
    vec2 q=p-cap.xy;
    float k2=cap.z*cap.z;
    return 2.*k2/(1.+k2*dot(q,q));
  }
  float skyElevation(vec4 src,vec2 p,vec3 cap,float lens){
    if(src.w<=0.)return -1.;
    vec2 d=src.xy-p,q=src.xy-cap.xy;
    return 1.-lens*dot(d,d)/(1.+cap.z*cap.z*dot(q,q));
  }
  vec2 sunElevations(vec2 p,vec3 cap,float lens,vec4 a,vec4 b){
    return vec2(skyElevation(a,p,cap,lens),skyElevation(b,p,cap,lens));
  }
  float localDay(vec4 src,vec2 p,vec3 N,float elevation,float visibility){
    if(elevation<=-skyTwilight)return 0.;
    vec3 d=vec3(src.xy-p,src.z);
    float inv=inversesqrt(max(dot(d,d),.00004));
    float incidence=dot(N,d)*inv;
    float beam=src.w*max(0.,incidence)*inv*inv;
    float slope=clamp(1.+.88*(incidence-max(0.,d.z*inv)),.12,1.3);
    float diffuse=.76+.31*sqrt(max(0.,elevation));
    float day=smoothstep(-skyTwilight,skyTwilight,elevation);
    return day*visibility*(diffuse*slope+.15*beam/(beam+.75));
  }
  float localMoon(vec4 src,vec2 p,vec3 N,vec3 cap,float lens){
    float elevation=skyElevation(src,p,cap,lens);
    if(elevation<=-skyTwilight)return 0.;
    return irradiance(src,p,N)*smoothstep(-skyTwilight,skyTwilight,elevation);
  }
  // Specular lobes keep their own directions when two suns cross.
  vec3 emitterDirection(vec4 src,vec2 p){
    return src.w>0.?normalize(vec3(src.xy-p,src.z)):vec3(0.,0.,1.);
  }
  vec2 sunWeights(vec2 p,vec4 a,vec4 b,vec3 cap){
    vec3 n=vec3(0.,0.,1.);
    vec2 flux=vec2(irradiance(a,p,n),irradiance(b,p,n));
    vec2 e=sunElevations(p,cap,skyLens(p,cap),a,b);
    return smoothstep(-skyTwilight,skyTwilight,e)*flux/max(.001,flux.x+flux.y);
  }
  vec2 localFlux(vec2 p,vec3 N,vec3 cap,vec4 s0,vec4 s1,vec4 m0,vec4 m1,vec2 visibility,float lens,vec2 e){
    return vec2(localDay(s0,p,N,e.x,visibility.x)+localDay(s1,p,N,e.y,visibility.y),
                localMoon(m0,p,N,cap,lens)+localMoon(m1,p,N,cap,lens));
  }
  vec2 localFlux(vec2 p,vec3 N,vec3 cap,vec4 s0,vec4 s1,vec4 m0,vec4 m1,vec2 visibility){
    float lens=skyLens(p,cap);
    return localFlux(p,N,cap,s0,s1,m0,m1,visibility,lens,sunElevations(p,cap,lens,s0,s1));
  }
  vec3 lightLand(vec3 rgb,vec2 flux){
    // Soften the overlap of two daylight regions only above unit exposure.
    float day=flux.x/(1.+.81*max(0.,flux.x-1.));
    float moon=flux.y/(flux.y+.50);
    vec3 night=rgb*vec3(.19,.25,.34)+vec3(.019,.032,.058);
    night+=moon*(rgb*vec3(.13,.25,.36)+vec3(.03,.065,.11));
    // Keep snow and sunlit crevasses distinguishable at peak exposure.
    vec3 light=mix(night,rgb*vec3(1.05,1.,.96)+vec3(.022,.012,.003),day);
    vec3 excess=max(light-.82,vec3(0.));
    return min(light,vec3(.82))+excess/(1.+excess/.18);
  }
`;
const cellDayGLSL=`
  ${pointLightGLSL}
  layout(std140) uniform LocalEmitters { vec4 lamps[${skyCount*4}]; };
  uniform float localStrength;
`;
// The two terrain programs share one upload, even if the close basins
// are culled while distant copies remain in the camera frustum.
function cellDayBinding(gl,program,scene){
  const homes=gl.getUniformLocation(program,'homes[0]');
  const amount=gl.getUniformLocation(program,'localStrength');
  gl.uniformBlockBinding(program,gl.getUniformBlockIndex(program,'LocalEmitters'),0);
  let meta;
  function set(state){
    if(meta!==state.meta)gl.uniform4fv(homes,meta=state.meta);
    gl.uniform1f(amount,state.strength);
    if(!scene.emitters){
      scene.emitters=gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER,scene.emitters);
      gl.bufferData(gl.UNIFORM_BUFFER,state.lamps.byteLength,gl.DYNAMIC_DRAW);
    }
    gl.bindBufferBase(gl.UNIFORM_BUFFER,0,scene.emitters);
    if(scene.lampVersion!==state.generation){
      gl.bufferSubData(gl.UNIFORM_BUFFER,0,state.lamps);
      scene.lampVersion=state.generation;
    }
    gl.bindBuffer(gl.UNIFORM_BUFFER,null);
  }
  set.release=()=>{
    if(scene.emitters)gl.deleteBuffer(scene.emitters);
    scene.emitters=scene.lampVersion=null;
  };
  return set;
}

function createSkyPoints(gl,main,shaders){
  const job=shaders.begin('neighbour skies',{
    transparent:true,depthWrite:false,depthFunc:THREE.LessDepth,
    blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor
  }),{shader}=job;
  shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    ${Hive.lensGLSL}
    layout(location=0) in vec4 site;
    layout(location=1) in vec4 appearance;
    uniform vec3 frame;
    uniform vec4 eye;
    uniform vec2 size;
    flat out vec2 light;
    void main(){
      // Body instances are submitted with the central pair in celestial.js.
      if(site.w!=0.){
        gl_Position=vec4(0.,0.,2.,1.);
        gl_PointSize=1.;
        return;
      }
      vec2 p=mat2(eye.xy,-eye.y,eye.x)*site.xy;
      vec2 px=frame.xy+frame.z*vec2(p.x,p.y*eye.z-site.z*eye.w);
      gl_Position=hiveClip(px,p.y*eye.w+site.z*eye.z,size,frame.z);
      float pxScale=clamp(min(size.x,size.y)/600.,.72,2.);
      float span=frame.z/max(.08,gl_Position.w);
      float strength=appearance.y*smoothstep(.12,.43,gl_Position.w);
      gl_PointSize=clamp(4.9*pxScale*appearance.x,3.8,11.);
      light=vec2(appearance.z,strength*1.24*smoothstep(26.,69.,span/pxScale));
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    flat in vec2 light;
    out vec4 color;
    void main(){
      vec2 p=2.*gl_PointCoord-1.;
      float r2=dot(p,p);
      if(r2>=1.)discard;
      vec3 rgb=mix(vec3(.58,.8,1.),vec3(1.,.82,.62),light.x)*
        (exp2(-8.*r2)+.18*exp2(-4.*r2));
      float coverage=.57*max(rgb.r,max(rgb.g,rgb.b));
      color=vec4(rgb*light.y,min(1.,coverage*light.y));
    }`);
  const {program,material}=job;
  let frame,eye,size,lens,geometry,points;
  shaders.afterLink(()=>{
    [frame,eye,size,lens]=['frame','eye','size','lens'].map(s=>gl.getUniformLocation(program,s));
  });
  function draw(v,state,testDepth){
    if(!state.starCount)return;
    if(!geometry){
      geometry=new THREE.BufferGeometry();
      points=new THREE.InterleavedBuffer(state.points,8).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('site',new THREE.InterleavedBufferAttribute(points,4,0));
      geometry.setAttribute('appearance',new THREE.InterleavedBufferAttribute(points,4,4));
    }
    // updateCellSkies fills the visible prefix of one reusable array.
    points.clearUpdateRanges();
    points.addUpdateRange(0,state.count*8);
    points.needsUpdate=true;
    geometry.setDrawRange(0,state.count);
    gl.useProgram(program);
    gl.uniform4fv(lens,Hive.lens(v));gl.uniform3f(frame,v.x,v.y,v.r);
    gl.uniform4f(eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
    gl.uniform2f(size,gl.drawingBufferWidth,gl.drawingBufferHeight);
    material.depthTest=!!testDepth;
    renderMapPoints(gl,geometry,material);
    gl.useProgram(main);
  }
  draw.release=()=>{
    geometry?.dispose();
    geometry=points=null;
  };
  return draw;
}

// The projected zero-altitude contour is a circle. A source at the
// equator gives its straight-line limit. Only the feather width is
// approximated on Canvas, the terminator itself follows the same orbit.
function flatTerminator(ctx,x,y,cx,cy,scale,opacity){
  const u=(x-cx)*scale,v=(y-cy)*scale,q=u*u+v*v;
  const width=.84*twilightWidth/scale;
  let g,inside=q>1;
  if(Math.abs(1-q)<.001){
    g=ctx.createLinearGradient(cx-u*width,cy-v*width,cx+u*width,cy+v*width);
    inside=true;
  }else{
    const k=1/((1-q)*scale),a=cx+2*u*k,b=cy+2*v*k,r=(1+q)*Math.abs(k);
    g=ctx.createRadialGradient(a,b,r-width,a,b,r+width);
  }
  const dark='rgba(6,11,23,'+opacity+')';
  g.addColorStop(0,inside?dark:'transparent');
  g.addColorStop(.5,'rgba(39,23,23,'+.5*opacity+')');
  g.addColorStop(1,inside?'transparent':dark);
  return g;
}
function flatNight(ctx,state,index){
  const m=4*index,j=4*m,a=state.lamps,cx=state.meta[m],cy=state.meta[m+1];
  const scale=Math.abs(state.meta[m+3]);
  if(!a[j+7]){
    ctx.fillStyle=a[j+3]?flatTerminator(ctx,a[j],a[j+1],cx,cy,scale,.77):'rgba(6,11,23,.77)';
    ctx.fill('evenodd');
    return;
  }
  // With two suns it is night only where both are below the horizon.
  // Multiply their masks on a single small tile reused by every system.
  const mask=state.nightTile??=layer(128,128);
  const r=2.25/scale,k=64/r;
  mask.setTransform(k,0,0,k,64-cx*k,64-cy*k);
  mask.globalCompositeOperation='copy';
  mask.fillStyle=flatTerminator(mask,a[j],a[j+1],cx,cy,scale,.77);
  mask.fillRect(cx-r,cy-r,2*r,2*r);
  mask.globalCompositeOperation='destination-in';
  mask.fillStyle=flatTerminator(mask,a[j+4],a[j+5],cx,cy,scale,1);
  mask.fillRect(cx-r,cy-r,2*r,2*r);
  ctx.drawImage(mask.canvas,cx-r,cy-r,2*r,2*r);
}
// A much fainter additive wash provides the near-source highlights.
function flatIrradiance(ctx,src,i,solar,meta,cap){
  const x=src[i],y=src[i+1],h=Math.max(.006,src[i+2]);
  const scale=Math.abs(meta[cap+3]),u=Math.hypot(x-meta[cap],y-meta[cap+1])*scale;
  const horizon=(1+u*u)/((1+u)*scale),radius=Math.min(5*h,1.22*horizon);
  const g=ctx.createRadialGradient(x,y,0,x,y,radius);
  const peak=src[i+3]/(h*h);
  for(const t of [0,.12,.24,.40,.65,.82]){
    const r=t*radius,d=r*scale;
    const elevation=1-2*d*d/((1+u*u)*(1+(u-d)**2));
    const flux=peak*ease01(.5+.5*elevation/twilightWidth)/(1+(r/h)**2)**1.5;
    g.addColorStop(t,solar?'rgba(255,215,156,'+.13*flux/(flux+.75)+')':
      'rgba(107,177,255,'+.32*flux/(flux+.50)+')');
  }
  g.addColorStop(1,'transparent');
  ctx.fillStyle=g;
  ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
}
// Draw a projected half ellipse on the bright limb. No per-moon raster.
function flatMoon(ctx,x,y,r,phase,bearing){
  ctx.save();
  ctx.translate(x,y);ctx.rotate(bearing);
  ctx.fillStyle='#19263b';
  ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fill();
  const k=Math.cos(phase);
  const g=ctx.createRadialGradient(.38*r,0,0,0,0,r);
  g.addColorStop(0,'#e1edff');g.addColorStop(1,'#93b7d4');
  ctx.fillStyle=g;
  ctx.beginPath();ctx.arc(0,0,r,-TAU/4,TAU/4);
  ctx.ellipse(0,0,Math.abs(k)*r,r,0,TAU/4,-TAU/4,k>0);
  ctx.fill();
  ctx.restore();
}
// The home cell's two skies meet over continuous ice. Cache their weights
// in the same inverse projection as paintShelf. A hard clip is appropriate
// at the stone wall only. A single scratch tile serves both moving skies.
function flatShelfMasks(edge){
  const n=512,half=.02+edge.reduce((r,[x,y])=>Math.max(r,Math.abs(x),Math.abs(y)),0);
  const masks=[layer(n,n),layer(n,n)],images=masks.map(m=>m.createImageData(n,n));
  for(let j=0,k=3;j<n;j++)for(let i=0;i<n;i++,k+=4){
    const x=((i+.5)*2/n-1)*half,y=((j+.5)*2/n-1)*half;
    const r=Hive.chartRadius(x,y,Math.hypot(x,y),true);
    const outer=ease01(.5+(r-233/448)/.043);
    images[0].data[k]=255*outer;
    images[1].data[k]=255*(1-outer)*shelfLightBlend(r);
  }
  masks.forEach((m,i)=>m.putImageData(images[i],0,0));
  return {masks,half,tile:layer(n,n),scale:n/(2*half)};
}
function flatZoneLight(ctx,state,index){
  flatNight(ctx,state,index);
  ctx.globalCompositeOperation='lighter';
  const src=state.lamps;
  for(let j=0;j<4;j++){
    const i=16*index+4*j;
    if(src[i+3])flatIrradiance(ctx,src,i,j<2,state.meta,index*4);
  }
}
function flatNeighbours(ctx,v,o,state){
  const ca=Math.cos(v.a),sa=Math.sin(v.a),r=v.r;
  const {points,count}=state;
  ctx.save();
  if(state.strength){
    const visible=Hive.frustum(v,ctx.canvas.width,ctx.canvas.height,[0,0,0,0]);
    for(const {cell,edge,hole,index} of state.zones){
      const {x,y,id,water}=cell;
      if(index===2||id&&!o.hive)continue;
      if(!visible(ca*x-sa*y,sa*x+ca*y,1.94,1.94,water,water))continue;
      ctx.save();
      ctx.globalAlpha=id?o.hiveFade:1;
      ctx.translate(v.x,v.y-r*water*v.c);ctx.scale(r,r*v.s);ctx.rotate(v.a);
      ctx.beginPath();
      for(const path of !id?[cell.edge]:hole?[edge,hole]:[edge]){
        ctx.moveTo(...path[0]);
        for(let j=1;j<path.length;j++)ctx.lineTo(...path[j]);
        ctx.closePath();
      }
      ctx.clip('evenodd');
      if(!id){
        const {masks,half,tile,scale}=state.shelfMasks??=flatShelfMasks(cell.edge);
        const n=tile.canvas.width;
        tile.save();
        tile.clearRect(0,0,n,n);
        tile.setTransform(scale,0,0,scale,n/2,n/2);
        tile.beginPath();tile.rect(-half,-half,2*half,2*half);
        flatZoneLight(tile,state,index);
        tile.resetTransform();
        tile.globalCompositeOperation='destination-in';
        tile.drawImage(masks[index].canvas,0,0);
        tile.restore();
        ctx.drawImage(tile.canvas,-half,-half,2*half,2*half);
      }else flatZoneLight(ctx,state,index);
      ctx.restore();
    }
  }
  for(let i=0;i<8*count;i+=8){
    if(points[i+5]<.003)continue;
    const x=points[i],y=points[i+1],z=points[i+2],kind=points[i+3];
    const px=v.x+(ca*x-sa*y)*r,py=v.y+((sa*x+ca*y)*v.s-z*v.c)*r;
    const size=points[i+4]*(kind?skyBodyRadius(kind>0,r,1):.84);
    if(px< -5*size||py< -5*size||px>ctx.canvas.width+5*size||py>ctx.canvas.height+5*size)continue;
    ctx.globalCompositeOperation=kind?'source-over':'lighter';
    ctx.globalAlpha=points[i+5]*(kind?1:.6);
    if(kind>0)drawSun(ctx,px,py,size,o);
    else if(kind<0)flatMoon(ctx,px,py,size,points[i+6],points[i+7]);
    else{
      ctx.fillStyle='#bcd6ef';
      ctx.beginPath();ctx.arc(px,py,size,0,TAU);ctx.fill();
    }
  }
  ctx.restore();
}
