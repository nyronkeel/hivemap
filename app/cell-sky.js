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
      meta.set([x,y,id?water:-1,+zone.cold],index*4);
      if(index===2)continue; // Earth's ephemeris is supplied by the atlas.
      const first=TAU*rand(),sense=rand()<.21?-1:1;
      for(let kind=0;kind<2;kind++)for(let j=0;j<(kind?nm:ns);j++){
        const slot=2*kind+j,path=orbitPath(zone,slot,rand);
        const size=(depth?.56:.87)*(.86+.24*rand());
        const body={kind,j,slot,path,zone,speed:sense*(1+j+depth%2),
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
    points:new Float32Array(8*capacity),count:0,strength:0};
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
  const labelSpace=o.labels&&f.R?ease01((v.zoom-.56)/.16)*Math.min(.48,72/f.R):0;
  return (u,w,a,disc=false)=>{
    const dx=u/r-x,dy=w/r-y,dz=a/h-z;
    const length2=Math.max(1e-8,dx*dx+dy*dy+dz*dz);
    const nearest=-(x*dx+y*dy+z*dz)/length2;
    const t=clamp(nearest,0,disc?1:dz<0?-z/dz:Infinity);
    const distance=Math.hypot(x+t*dx,y+t*dy,z+t*dz);
    const background=ease01((distance-1.19-labelSpace)/.39);
    if(!disc||nearest<=1)return background;
    // Ease out of the label margin as the body moves in front, using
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
function updateCellSkies(state,v,o,sky,visible){
  const {points,lamps}=state;
  state.count=state.strength=0;
  lamps.fill(0);
  if(!o.outer||(!o.hive&&!o.homeSky))return;
  state.strength=o.shading?1:0;
  const heights=shellHeights(o);
  const entry=ease01((v.zoom-.104)/.14);
  const glow=entry*o.hiveFade,homeGlow=entry*(1-ease01((v.zoom-2.8)/2));
  const pinpricks=o.stars*.01*ease01((v.zoom-.178)/.17)*o.hiveFade;
  const ca=Math.cos(v.a),sa=Math.sin(v.a),h=o.shellHeight*.01;
  const sunAngle=sky.sun.lon*RAD,moonAngle=sky.moon.lon*RAD;
  const sunRadius=o.sunSize/129,moonRadius=o.moonSize/136;
  const intensity=o.bloom/100;
  const clearance=skyClearance(v,o);
  let k=0;
  function point(x,y,z,type,size,power,phase,light){
    points[k++]=x;points[k++]=y;points[k++]=z;points[k++]=type;
    points[k++]=size;points[k++]=power;points[k++]=phase;points[k++]=light;
  }
  // The detailed Canvas discs are hidden by the cave lip on entry.
  // Until they are large enough, keep the same two bodies in the depth
  // buffer pass, at the exact projected latitude, longitude and altitude.
  const handover=1-ease01((v.zoom-Hive.passage.overlay)/.21);
  if(handover>0&&glow>0){
    let sun;
    for(const key of ['sun','moon']){
      const {lat,lon}=sky[key],lunar=key==='moon';
      const angle=(o.atlas?Carto.forward(lat,lon):lon)*RAD;
      const radius=o.atlas?Carto.radius(lat):(90-lat)/180;
      const scale=v.flight.ratio,altitude=orbitHeight(o,key,radius);
      const location=[scale*radius*Math.sin(angle),scale*radius*Math.cos(angle),scale*altitude];
      if(!lunar)sun=location;
      if(o[key])point(...location,lunar?-1:1,.80*(lunar?moonRadius:sunRadius),glow*handover,
        TAU*(o.autoPhase?sky.phase:o.phase/100),lunar?skyBearing(v,sun,location):intensity);
    }
  }
  for(const {cell,bodies,stars} of state.systems){
    const {x,y,id,water}=cell;
    if(id&&!o.hive)break;
    const inView=!visible||visible(ca*x-sa*y,sa*x+ca*y,1.94,1.94,water,2.30);
    if(id&&!inView)continue;
    const amount=id?glow:homeGlow;
    for(const body of bodies){
      const lunar=body.kind===1;
      if(lunar?!o.moon:!o.sun)continue;
      const a=body.angle+body.speed*(lunar?moonAngle:sunAngle);
      const [u,w,height]=orbitPoint(body,a,o,heights);
      const phase=TAU*(body.phase+(o.autoPhase?sky.phase:o.phase/100));
      // XY is in the same frame as the terrain. Store luminous intensity,
      // not a screen-space gradient. Moonlight follows the visible phase.
      const offset=16*body.zone.index+4*body.slot;
      lamps[offset]=u;lamps[offset+1]=w;lamps[offset+2]=height;
      const scale=body.zone.band?Math.max(.085,height):Math.max(.18,height);
      lamps[offset+3]=scale*scale*(lunar?.21*(.65-.35*Math.cos(phase)):3.25);
      if(inView&&amount>0){
        const z=water+height,sun=body.zone.bodies[0];
        let bearing=phase;
        if(lunar&&sun.kind===0){
          const j=16*body.zone.index;
          const source=o.sun?[lamps[j],lamps[j+1],lamps[j+2]]:
            orbitPoint(sun,sun.angle+sun.speed*sunAngle,o,heights);
          source[2]+=water;
          bearing=skyBearing(v,source,[u,w,z]);
        }
        point(u,w,z,lunar?-1:1,body.size*(lunar?moonRadius:sunRadius),
          amount*clearance(u,w,z,true),phase,lunar?bearing:intensity);
      }
    }
    if(!inView||pinpricks<.003)continue;
    for(const star of stars){
      const z=Math.min(water+.133+star.altitude*h,shellRoofZ(cell,star.x,star.y,o)-.055*h-.012);
      point(star.x,star.y,z,0,star.size,pinpricks*clearance(star.x,star.y,z),star.tint,0);
    }
  }
  state.count=k/8;
}

// Shared local direct irradiance, I * max(n dot l, 0) / distance².
// Compress highlights only after summing like sources in a territory.
const pointLightGLSL=`
  float irradiance(vec4 src,vec2 p,vec3 N){
    vec3 d=vec3(src.xy-p,src.z);
    float inv=inversesqrt(max(dot(d,d),.00004));
    return src.w*max(0.,dot(N,d))*inv*inv*inv;
  }
  vec3 lightLand(vec3 rgb,vec2 p,vec3 N,vec4 s0,vec4 s1,vec4 m0,vec4 m1,float amount){
    float sunFlux=irradiance(s0,p,N)+irradiance(s1,p,N);
    float moonFlux=irradiance(m0,p,N)+irradiance(m1,p,N);
    float day=1.22*sunFlux/(sunFlux+.68);
    float moon=moonFlux/(moonFlux+.50);
    vec3 ambient=rgb*vec3(.17,.25,.36)+vec3(.003,.009,.020);
    vec3 warm=rgb*vec3(1.07,.91,.72)+vec3(.066,.030,.005);
    vec3 cool=rgb*vec3(.13,.25,.36)+vec3(.03,.065,.11);
    return mix(rgb,min(vec3(1.),ambient+warm*day+cool*moon),amount);
  }
`;
const cellDayGLSL=`
  ${pointLightGLSL}
  layout(std140) uniform LocalEmitters { vec4 lamps[${skyCount*4}]; };
  uniform float localStrength;
`;
function cellDayBinding(gl,program){
  const homes=gl.getUniformLocation(program,'homes[0]');
  const amount=gl.getUniformLocation(program,'localStrength');
  gl.uniformBlockBinding(program,gl.getUniformBlockIndex(program,'LocalEmitters'),0);
  let buffer;
  function set(state){
    if(!buffer){
      gl.uniform4fv(homes,state.meta);
      buffer=gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER,buffer);
      gl.bufferData(gl.UNIFORM_BUFFER,state.lamps.byteLength,gl.DYNAMIC_DRAW);
    }
    gl.uniform1f(amount,state.strength);
    gl.bindBufferBase(gl.UNIFORM_BUFFER,0,buffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER,0,state.lamps);
    gl.bindBuffer(gl.UNIFORM_BUFFER,null);
  }
  set.release=()=>{if(buffer)gl.deleteBuffer(buffer);buffer=null};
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
    flat out vec4 light;
    flat out float feather;
    void main(){
      vec2 p=mat2(eye.xy,-eye.y,eye.x)*site.xy;
      vec2 px=frame.xy+frame.z*vec2(p.x,p.y*eye.z-site.z*eye.w);
      gl_Position=hiveClip(px,p.y*eye.w+site.z*eye.z,size,frame.z);
      float pxScale=clamp(min(size.x,size.y)/600.,.72,2.);
      float span=frame.z/max(.08,gl_Position.w);
      float strength=appearance.y*smoothstep(.12,.43,gl_Position.w);
      if(site.w==0.){
        gl_PointSize=clamp(4.9*pxScale*appearance.x,3.8,11.);
        strength*=1.24*smoothstep(26.,69.,span/pxScale);
      }else{
        float d=clamp(.05*span,3.8*pxScale,12.*pxScale)*appearance.x;
        gl_PointSize=d*(site.w>0.?4.4:1.75);
        strength*=smoothstep(12.,44.,span/pxScale);
      }
      feather=1.5/gl_PointSize;
      light=vec4(site.w,strength,appearance.z,appearance.w);
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    flat in vec4 light;
    flat in float feather;
    out vec4 color;
    void main(){
      vec2 p=2.*gl_PointCoord-1.;
      float r2=dot(p,p);
      if(r2>=1.)discard;
      vec3 rgb;
      float disc=0.;
      if(light.x>0.){
        float r=sqrt(r2);
        disc=1.-smoothstep(.22-feather,.22+feather,r);
        vec3 halo=vec3(.77,.37,.069)*exp2(-16.*r2)+vec3(.24,.083,.019)*exp2(-6.*r2);
        rgb=mix(halo*light.w,vec3(1.,.93,.62),disc);
      }else if(light.x<0.){
        disc=1.-smoothstep(.57-feather,.57+feather,sqrt(r2));
        vec3 n=vec3(p/.57,sqrt(max(0.,1.-r2/.325)));
        vec2 toward=vec2(cos(light.w),sin(light.w));
        float phase=max(0.,dot(n,vec3(abs(sin(light.z))*toward,-cos(light.z))));
        rgb=vec3(.74,.87,1.)*(disc*(.13+.84*sqrt(phase))+.08*exp2(-5.*r2));
      }else{
        rgb=mix(vec3(.58,.8,1.),vec3(1.,.82,.62),light.z)*
          (exp2(-8.*r2)+.18*exp2(-4.*r2));
      }
      // Discs occlude the terrain, including the unlit lunar limb. Give
      // the halo enough coverage to survive over the transparent horizon.
      float coverage=max(disc,.57*max(rgb.r,max(rgb.g,rgb.b)));
      color=vec4(rgb*light.y,min(1.,coverage*light.y));
    }`);
  const {program,material}=job;
  let frame,eye,size,lens,geometry,points;
  shaders.afterLink(()=>{
    [frame,eye,size,lens]=['frame','eye','size','lens'].map(s=>gl.getUniformLocation(program,s));
  });
  function draw(v,state,testDepth){
    if(!state.count)return;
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

// No WebGL. Use the existing CPU lens and clip a daylight wash to each
// visible rim. No extra full-screen buffer and no per-pixel animation.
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
      for(const path of hole?[edge,hole]:[edge]){
        ctx.moveTo(...path[0]);
        for(let j=1;j<path.length;j++)ctx.lineTo(...path[j]);
        ctx.closePath();
      }
      ctx.clip('evenodd');
      ctx.fillStyle='rgba(1,7,20,.71)';ctx.fill('evenodd');
      ctx.globalCompositeOperation='lighter';
      const src=state.lamps;
      for(let j=0;j<4;j++){
        const i=16*index+4*j;
        if(!src[i+3])continue;
        const u=src[i],w=src[i+1];
        const g=ctx.createRadialGradient(u,w,0,u,w,Math.max(.14,2.2*src[i+2]));
        g.addColorStop(0,j<2?'rgba(255,204,126,.48)':'rgba(107,177,255,.095)');
        g.addColorStop(1,'transparent');ctx.fillStyle=g;ctx.fill('evenodd');
      }
      ctx.restore();
    }
  }
  ctx.globalCompositeOperation='lighter';
  for(let i=0;i<8*count;i+=8){
    if(points[i+5]<.003)continue;
    const x=points[i],y=points[i+1],z=points[i+2],kind=points[i+3];
    const px=v.x+(ca*x-sa*y)*r,py=v.y+((sa*x+ca*y)*v.s-z*v.c)*r;
    const size=points[i+4]*(kind?clamp(.025*r,1.8,6):.84);
    ctx.globalAlpha=points[i+5]*(kind?1:.6);
    if(kind>0&&points[i+7]>0)
      glow(ctx,px,py,size*4,[[0,'#ffb341'],[.46,'#ff92185a'],[1,'#ff731300']]);
    ctx.fillStyle=kind>0?'#fff5b0':'#bcd6ef';
    ctx.beginPath();ctx.arc(px,py,size,0,TAU);ctx.fill();
  }
  ctx.restore();
}
