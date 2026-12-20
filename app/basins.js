'use strict';

// One horizontal datum per isolated cell, from the same boundary as its dome.
function waterPlanes(cells,byId=false){
  const vertices=[];
  for(const {id,x,y,water,edge} of cells){
    if(!id)continue;
    let prev=edge.at(-1);
    for(const p of edge){
      const value=byId?id:water;
      vertices.push(x,y,value,...prev,value,...p,value);
      prev=p;
    }
  }
  return new Float32Array(vertices);
}

// Rasterise once. The GPU uses a one-byte owner index for both level and
// lighting. The CPU reference still returns exact sea levels for mesh tests.
function basinLevels(cells,span,n,byId=false){
  const levels=byId?new Uint8Array(n*n):new Float32Array(n*n).fill(-1);
  const p=waterPlanes(cells,byId),scale=n/(2*span),offset=(n-1)*.5;
  for(let i=0;i<p.length;i+=9){
    const ax=p[i]*scale+offset,ay=p[i+1]*scale+offset;
    const bx=p[i+3]*scale+offset,by=p[i+4]*scale+offset;
    const cx=p[i+6]*scale+offset,cy=p[i+7]*scale+offset;
    const top=Math.max(0,Math.ceil(Math.min(ay,by,cy)));
    const bottom=Math.min(n,Math.ceil(Math.max(ay,by,cy)));
    for(let y=top;y<bottom;y++){
      const x0=(ay>y)!==(by>y)?ax+(bx-ax)*((y-ay)/(by-ay)):cx+(ax-cx)*((y-cy)/(ay-cy));
      const x1=(by>y)!==(cy>y)?bx+(cx-bx)*((y-by)/(cy-by)):cx+(ax-cx)*((y-cy)/(ay-cy));
      const left=Math.max(0,Math.ceil(Math.min(x0,x1)));
      const right=Math.min(n,Math.ceil(Math.max(x0,x1)));
      if(right>left)levels.fill(p[i+2],y*n+left,y*n+right);
    }
  }
  return levels;
}

// All heights in the shipped bathymetry are absolute and deliberately
// exaggerated for extracting normals. One hive unit = 20 000 × 448 / 123 km.
// Local ranges of .18 and .093 now yield 6.56 km rock and 1.22 km shelf
// peaks respectively. Keep the larger structural rise only at shared seams.
const basinRelief=`
  float basinZ(float bottom,float ice,float level,float bowl){
    float ridge=mix(bowl,bottom,.42);
    if(level<0.)return ridge;
    float above=max(0.,bottom-level);
    float skin=level+above*mix(.00050,.00018,ice);
    // Higher outer cells have more room for a gradual bank. End the
    // transition before the shared core, whose minimum is bowl + .222.
    float joint=ice*smoothstep(.094,.144+max(0.,bowl-level),above);
    return mix(skin,max(ridge,level),joint);
  }
`;

// Signed distance in breaker widths, positive in open water. The incoming
// crest moves toward zero. At contact it leaves a wider, slower backwash.
// Both water passes use the same timing and fade out unresolved fronts.
const hiveSurfGLSL=`
  float hiveSurf(float gap,vec2 p,float grain,float density){
    float t=2.27*swell.x+dot(p,vec2(2.71,-1.58))+.84*sin(4.6*p.y+2.7*p.x-.72*swell.x);
    float curl=clamp(2.1*(grain-.38),-.62,.82);
    float surge=.5+.5*cos(t+curl);
    gap+=.18*(surge-.5)+.12*curl;
    float reach=1.-smoothstep(.15,.83,gap);
    float contact=1.-smoothstep(.04,.21+.36*surge,abs(gap));
    float resolved=smoothstep(1.3,5.,density);
    float crest=smoothstep(.37,.96,cos(t+gap*6.4+curl));
    float backwash=.5+.5*cos(t-2.6*gap-1.08+curl);
    float froth=contact*(.12+.86*surge)+reach*mix(.18,.57*crest+.24*backwash,resolved);
    return clamp(froth*(.72+.65*curl)*swell.w*swell.y,0.,.92);
  }
`;

function basinGrid(n){
  const vertices=new Float32Array((n+1)**2*2),indices=new Uint16Array(n*n*6);
  let i=0,k=0;
  for(let y=0;y<=n;y++)for(let x=0;x<=n;x++,i++){
    vertices[2*i]=x/n;vertices[2*i+1]=y/n;
  }
  // Keep the transformed vertices of the previous row in cache. The same
  // triangles, winding and shared border samples are used at every LOD.
  for(let strip=0;strip<n;strip+=7){
    const right=Math.min(n,strip+7);
    for(let y=0;y<n;y++)for(let x=strip;x<right;x++){
      const p=y*(n+1)+x;
      indices[k++]=p;indices[k++]=p+1;indices[k++]=p+n+1;
      indices[k++]=p+1;indices[k++]=p+n+2;indices[k++]=p+n+1;
    }
  }
  return {vertices,indices};
}

function basinRegionSize(gl){
  return Math.min(2048,gl.getParameter(gl.MAX_3D_TEXTURE_SIZE));
}
function basinZones(state){
  // Paint from outermost to innermost. The last containing cap owns the
  // pixel. Heating, sea level and lamp indexing all use the same byte.
  return state.zones.filter(z=>z.cell.id).map(z=>({
    id:z.index,x:z.cx,y:z.cy,edge:z.edge
  }));
}
function skyRegions(state,span,n){
  return basinLevels(basinZones(state),span,n,true);
}
function createBasins(gl,main,shaders,prepared){
  const job=shaders.begin('basins',{
    transparent:true,blending:THREE.NormalBlending,side:THREE.BackSide,
    depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth
  }),{shader}=job;
  const common=`
    precision highp float;
    uniform highp sampler2D bed;
    uniform highp usampler3D levels;
    uniform vec4 homes[${skyCount}];
    uniform vec4 frame,eye;
    uniform vec2 size;
    const float span=${Hive.span};
    float elevation(vec2 c){return dot(c,vec2(65280.,255.))/16384.-.5;}
    vec2 coord(vec2 p){return .5+p/(2.*span);}
  `;
  shader(gl.VERTEX_SHADER,`#version 300 es
    ${common}
    ${Hive.lensGLSL}
    ${basinRelief}
    layout(location=0) in vec2 position;
    layout(location=1) in vec2 origin;
    out vec2 world;
    out float level;
    void main(){
      world=origin+position*(span/8.);
      vec2 st=coord(world);
      int id=int(textureLod(levels,vec3(st,.5),0.).r);
      level=homes[id].z;
      vec3 data=textureLod(bed,st,0.).rgb;
      float bowl=${Hive.slope}*clamp(dot(world,world)-2.,0.,80.);
      float z=basinZ(elevation(data.rg),data.b,level,bowl);
      vec2 q=mat2(eye.xy,-eye.y,eye.x)*world;
      vec2 px=frame.xy+frame.z*vec2(q.x,q.y*eye.z-z*eye.w);
      gl_Position=hiveClip(px,q.y*eye.w+z*eye.z,size,frame.z);
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    ${common}
    ${waterGLSL}
    ${hiveSurfGLSL}
    ${terrainMaterials}
    ${cellDayGLSL}
    uniform sampler2D atlas,rock,mosaic,weather,centralCoast;
    uniform vec4 optics,detail;
    uniform float drift;
    in vec2 world;
    in float level;
    out vec4 color;
    float h(vec2 st){return elevation(textureLod(bed,st,0.).rg);}
    void main(){
      vec2 p=world;
      float r=length(p);
      if(r<1.006||r>9.18)discard;
      vec2 uv=coord(p);
      float lod=max(0.,log2(float(textureSize(atlas,0).x)/(18.6*frame.z))-.27);
      vec3 rgb=textureLod(atlas,uv,lod).rgb;
      if(frame.z>80.&&detail.w>0.){
        vec2 t=(detail.xy+p*detail.z)*detail.w;
        vec2 d=min(t,1.-t);
        vec4 a=textureLod(mosaic,t,0.);
        rgb=mix(rgb,a.rgb/max(a.a,.00392),smoothstep(.003,.10,min(d.x,d.y))*a.a);
      }
      vec3 data=textureLod(bed,uv,0.).rgb;
      float floorZ=elevation(data.rg);
      int zone=int(textureLod(levels,vec3(uv,.5),0.).r),i=zone*4;
      vec3 N=vec3(0.,0.,1.);
      vec4 s0=lamps[i],s1=lamps[i+1];
      vec4 star=irradiance(s0,p,N)>=irradiance(s1,p,N)?s0:s1;
      vec3 sun=star.w>0.&&localStrength>0.?normalize(vec3(star.xy-p,star.z)):normalize(vec3(-.65,-.48,1.));
      float stepSize=max(.010,.73/frame.z);
      vec2 dt=vec2(stepSize/(2.*span),0.);
      float slopeShade=clamp((h(uv+sun.xy*.0047)-max(level,floorZ)-.048)*2.8,0.,.37);
      // Classify at the original 2048² resolution, not on the coarse
      // triangle grid. The same depth field still drives absorption.
      bool frozen=level>0.&&homes[zone].w>.5&&data.b<.75;
      if(level>0. && floorZ<level){
        float depth=level-floorZ;
        float transmission=exp(-depth*15.);
        float glitter=textureLod(rock,vec2(p.x,p.y*2.6)+vec2(.0,drift),lod).r;
        float glint=pow(max(.0,dot(eye.yx,p/r)*.5+.5),4.)*eye.w;
        vec3 shallows=mix(vec3(.009,.050,.117),vec3(.045,.48,.57),transmission);
        vec3 sea=mix(rgb,shallows,.31)+vec3(.23,.32,.37)*glint*optics.z*(.38+.9*glitter);
        sea+=vec3(.22,.26,.27)*smoothstep(.73,.98,glitter)*glint*optics.z;
        sea=mix(rgb,sea,smoothstep(.0,.027,depth));
        // Anchor fractured ice to the bathymetry. Resolve open leads on
        // the shelf and retain dark water between the offshore floes.
        float packIce=0.;
        if(frozen){
          float driftIce=textureLod(rock,p*.129,1.25).r;
          float grain=textureLod(rock,p.yx*.53+.031*driftIce,1.).r;
          float edge=driftIce+.46*grain+.18*transmission;
          float width=clamp(2.4/frame.z,.034,.15);
          packIce=smoothstep(.76-width,.76+width,edge)*smoothstep(.002,.011,depth);
          vec3 floe=mix(vec3(.18,.38,.49),vec3(.69,.85,.92),smoothstep(.68,1.08,edge));
          sea=mix(sea,floe,packIce);
        }
        float density=frame.z*gl_FragCoord.w*eye.z;
        if(density>18.&&swell.y>0.&&packIce<1.){
          float fetchFactor=.4+.6*smoothstep(.001,.043,depth);
          vec4 waves=waveField(p*4.3,density/4.3,fetchFactor);
          waves+=waterImpact(p,1./density);
          vec3 ray=-vec3(eye.yx*eye.w,eye.z);
          sea+=waterLight(waves,ray,sun,transmission)*(.41*smoothstep(18.,52.,density)*(1.-packIce));
        }
        if(packIce<1.)sea=mix(seaDetail(sea,p*.29,frame.z*3.45,glint*optics.z,swell.x,swell.y),sea,packIce);
        // Use the uncompressed seabed, including inlets between the ice
        // rings. Vary the width of the shoal with the local wave energy.
        if(depth<.026&&swell.w*swell.y>0.&&packIce<1.&&density>18.){
          float surfDepth=.013+.008*min(1.3,swell.y);
          float mip=max(0.,log2(1.76*float(textureSize(rock,0).x)/density));
          float grit=textureLod(rock,p*1.76+vec2(.02,-.018)*swell.x,mip).r;
          float wash=hiveSurf(depth/surfDepth,p*5.7,grit,density*.05);
          sea=mix(sea,vec3(.78,.93,.97),wash*smoothstep(18.,58.,density)*(1.-packIce));
        }
        sea*=1.-slopeShade*.68;
        rgb=sea;
      }else{
        float l=h(uv-dt),u=h(uv-dt.yx),b=h(uv+dt.yx),a=h(uv+dt);
        float gain=mix(.26,.13,data.b)+data.b*.27*smoothstep(.094,.17,floorZ-level);
        N=normalize(vec3(vec2(l-a,u-b)*optics.w*gain,stepSize*2.));
        float face=dot(N,sun);
        float cavity=clamp((.25*(a+b+l+u)-floorZ)*gain/stepSize,-.20,.48);
        if(frozen){
          float cracks=swatch(p*.81,7.,frame.z*1.235);
          float snow=clamp(.19+.56*N.z+.26*min(1.,(floorZ-level)*14.)-.64*cavity+cracks,.0,1.);
          vec3 rockFace=vec3(.16,.27,.39)+.26*rgb.g;
          rgb=mix(rockFace,vec3(.85,.935,.98),snow);
        }else if(data.b<.99)rgb=landDetail(rgb,p*.167,frame.z*6.,.32*(1.-N.z),1.-N.z,optics.w);
        if(data.b>.001){
          float grain=textureLod(rock,p*.91,lod+1.6).r;
          // Use the prefiltered glacier swatch instead of point-sampling
          // the full-resolution polar texture tens of texels apart.
          float fissures=swatch(p*.464,7.,frame.z*2.155);
          float frost=clamp(.36+.51*fissures+.38*(grain-.4)+.32*N.z-.37*cavity,0.,1.);
          vec3 glacier=mix(vec3(.11,.31,.43),vec3(.92,.965,.985),frost);
          rgb=mix(rgb,glacier,.38*data.b);
          rgb+=data.b*(vec3(.33,.31,.26)*fissures+vec3(.03,.045,.052)*N.z);
        }
        vec3 ambient=mix(vec3(.34,.46,.61),vec3(.57,.67,.77),N.z);
        vec3 lit=ambient+vec3(.56,.48,.40)*mix(max(face,0.),.58*N.z,data.b);
        rgb*=max(.35,1.-.44*cavity-slopeShade*.74)*lit;
        rgb+=vec3(.07,.14,.18)*data.b*(1.-N.z);
      }
      if(r<1.82){
        vec4 shore=textureLod(centralCoast,.5+.25*p,0.);
        // The rock projects from under the neighbouring ice. Retain the
        // relief, snow lighting and fracture detail of the physical divide.
        rgb=mix(rgb,shore.rgb,shore.a*(1.-smoothstep(.14,.96,data.b)));
      }
      vec2 t=vec2(.090*p.x-.038*p.y+.38+drift*.32,.49+.31*sin(.39*p.y+.174*p.x+.17*sin(1.8*p.x+.9*p.y)));
      float cloud=textureLod(weather,t,clamp(log2(172./frame.z),.7,4.)).r;
      rgb=mix(rgb,vec3(.88,.95,1.),cloud*optics.y*.38);
      // Diffusion inside the narrow ice ridge hides the discontinuity of
      // the integer territory index. Keep separate lighting on both shores.
      float ridge=smoothstep(.22,.96,data.b);
      float thin=1.-smoothstep(.094,.17,floorZ-level);
      vec3 core=rgb*vec3(.48,.62,.75);
      rgb=mix(rgb,core,localStrength*ridge*thin);
      float shelter=1.-mix(.52,.96,thin)*ridge;
      rgb=lightLand(rgb,p,N,s0,s1,lamps[i+2],lamps[i+3],localStrength*shelter);
      float alpha=smoothstep(1.006,1.048,r)*(1.-smoothstep(8.9,9.18,r));
      color=vec4(rgb*optics.x,alpha*frame.w);
    }`);
  const {program}=job;
  const at=n=>gl.getUniformLocation(program,n),loc={};
  let light;
  shaders.afterLink(()=>{
    light=cellDayBinding(gl,program);
    gl.useProgram(program);
    for(const [name,unit] of Object.entries({bed:0,heightMap:1,levels:2,weather:3,centralCoast:7,mosaic:8,rock:14,atlas:15}))
      gl.uniform1i(at(name),unit);
    for(const n of ['frame','eye','size','optics','detail','drift','swell','waterTap','lens'])loc[n]=at(n);
    gl.useProgram(main);
  });
  const grids=new Map(),offsets=new Float32Array(512);
  let texture,levels;
  function geometry(vertices,indices){
    const grid=new THREE.InstancedBufferGeometry();
    grid.setAttribute('position',new THREE.BufferAttribute(vertices,2));
    grid.setAttribute('origin',new THREE.InstancedBufferAttribute(offsets,2).setUsage(THREE.DynamicDrawUsage));
    grid.setIndex(new THREE.BufferAttribute(indices,1));
    return grid;
  }
  function draw(v,o,day,patch,neighbours){
    if(!texture)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const ca=Math.cos(v.a),sa=Math.sin(v.a),step=Hive.span/8,margin=.72*step;
    const L=Hive.lens(v),visible=Hive.frustum(v,w,h,L);
    let k=0;
    for(let y=-8;y<8;y++)for(let x=-8;x<8;x++){
      const a=(x+.5)*step,b=(y+.5)*step;
      if(a*a+b*b>(9.18+margin)**2)continue;
      if(!visible(a*ca-b*sa,a*sa+b*ca,margin,margin,-.45,1.65))continue;
      offsets[k++]=x*step;offsets[k++]=y*step;
    }
    if(!k)return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.useProgram(program);
    light(neighbours);
    setWater(gl,loc.swell,o);
    setWaterTap(gl,loc.waterTap,o,'hive');
    gl.uniform4fv(loc.lens,L);
    gl.uniform2f(loc.size,w,h);gl.uniform4f(loc.eye,ca,sa,v.s,v.c);
    gl.uniform4f(loc.frame,v.x,v.y,v.r,o.hiveFade);
    gl.uniform4f(loc.optics,o.brightness*.01,o.clouds*.01,o.glint*.01,o.terrain*.01);
    gl.uniform4fv(loc.detail,patch);gl.uniform1f(loc.drift,o.cloudShift);
    // At most one fragment pass per cell. The grid only needs to resolve
    // broad ice divides. Fine coasts and shelf edges remain texture-limited.
    const n=v.r<46?16:v.r<94||o.moving?20:32;
    if(!grids.has(n)){
      const {vertices,indices}=basinGrid(n);
      grids.set(n,geometry(vertices,indices));
    }
    const grid=grids.get(n);
    grid.instanceCount=k/2;
    const origin=grid.getAttribute('origin');
    origin.clearUpdateRanges();
    origin.addUpdateRange(0,k);
    origin.needsUpdate=true;
    renderMapMesh(gl,grid,job.material);
    gl.bindTexture(gl.TEXTURE_2D,day);gl.useProgram(main);
  }
  draw.upload=(img,day,state)=>{
    // TEXTURE2 carries a 2D light map and city arrays in other passes.
    // A one-slice 3D texture has its own binding, without disturbing them.
    const n=prepared.regionSize,target=gl.TEXTURE_3D;
    levels=gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,levels);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(target,dir,gl.CLAMP_TO_EDGE);
    prepared.regions??=skyRegions(state,Hive.span,n);
    gl.texImage3D(target,0,gl.R8UI,n,n,1,0,gl.RED_INTEGER,gl.UNSIGNED_BYTE,prepared.regions);
    gl.activeTexture(gl.TEXTURE0);
    texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,dir,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.bindTexture(gl.TEXTURE_2D,day);
  };
  draw.release=()=>{
    light.release();
    if(levels)gl.deleteTexture(levels);
    if(texture)gl.deleteTexture(texture);
    for(const grid of grids.values())grid.dispose();
    grids.clear();
    texture=levels=null;
  };
  return draw;
}
