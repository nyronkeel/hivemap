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
    void main(){
      world=origin+position*(span/8.);
      vec2 st=coord(world);
      int id=int(textureLod(levels,vec3(st,.5),0.).r);
      float level=homes[id].z;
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
    ${glacierMaterialGLSL}
    ${cellDayGLSL}
    ${basinRelief}
    uniform sampler2D atlas,rock,mosaic,centralCoast;
    uniform highp sampler3D vaporNoise;
    ${offshoreGLSL}
    ${cloudDeckGLSL}
    uniform vec4 optics,detail,lens;
    uniform float drift;
    uniform bool travel;
    in vec2 world;
    out vec4 color;
    float h(vec2 st){return elevation(textureLod(bed,st,0.).rg);}
    int ownerAt(vec2 st){return int(textureLod(levels,vec3(st,.5),0.).r);}
    float basinLift(vec2 p){return ${Hive.slope}*clamp(dot(p,p)-2.,0.,80.);}
    // The light and receiver are in the same frame as the mesh. March
    // towards the emitter, never beyond it, testing the actual lifted ridge.
    float transmissionTo(vec3 d,vec2 p,float z,float level){
      float run=length(d.xy);
      if(run<.001||d.z>=run*2.)return 1.;
      float shade=0.;
      float stepSize=min(travel?.034:.018,run*.16);
      vec3 stepRay=d*(stepSize/run);
      for(int j=0;j<4;j++){
        if(stepSize>=run||stepRay.z>.19||shade>=1.||(travel&&j>=2))break;
        vec2 q=p+stepRay.xy;
        vec3 wall=textureLod(bed,coord(q),0.).rgb;
        float obstruction=basinZ(elevation(wall.rg),wall.b,level,basinLift(q))-z-stepRay.z;
        shade=max(shade,smoothstep(.001,.006+.11*stepSize,obstruction));
        stepRay*=2.1;
        stepSize*=2.1;
      }
      return 1.-.88*shade;
    }
    vec2 zonalFlux(int zone,vec2 p,vec3 N,float z){
      vec4 cap=homes[zone];
      int i=zone*4;
      vec4 a=lamps[i],b=lamps[i+1],m=lamps[i+2],n=lamps[i+3];
      float lift=cap.z-z;
      a.z+=lift;b.z+=lift;m.z+=lift;n.z+=lift;
      // Only a source above this receiver's horizon needs ridge tracing.
      float lens=skyLens(p,cap.xyw);
      vec2 e=sunElevations(p,cap.xyw,lens,a,b);
      vec2 visibility=vec2(1.);
      if(e.x>-skyTwilight)visibility.x=transmissionTo(vec3(a.xy-p,a.z),p,z,cap.z);
      if(e.y>-skyTwilight)visibility.y=transmissionTo(vec3(b.xy-p,b.z),p,z,cap.z);
      return localFlux(p,N,cap.xyw,a,b,m,n,visibility,lens,e);
    }
    void main(){
      vec2 p=world;
      float r=length(p);
      if(r<1.006||r>9.18)discard;
      vec2 uv=coord(p);
      float density=max(1.,frame.z*gl_FragCoord.w*eye.z);
      float lod=max(0.,log2(float(textureSize(atlas,0).x)/(18.6*density))-.27);
      vec3 rgb=textureLod(atlas,uv,lod).rgb;
      if(frame.z>80.&&detail.w>0.){
        vec2 t=(detail.xy+p*detail.z)*detail.w;
        vec2 d=min(t,1.-t);
        vec4 a=textureLod(mosaic,t,0.);
        rgb=mix(rgb,a.rgb/max(a.a,.00392),smoothstep(.003,.10,min(d.x,d.y))*a.a);
      }
      vec3 data=textureLod(bed,uv,0.).rgb;
      float floorZ=elevation(data.rg);
      float ice=smoothstep(.04,.84,data.b);
      int zone=ownerAt(uv),i=zone*4;
      vec4 home=homes[zone];
      float level=home.z;
      vec3 N=vec3(0.,0.,1.);
      float stepSize=max(.010,.73/density);
      vec2 dt=vec2(stepSize/(2.*span),0.);
      // Classify at the original 2048² resolution, not on the coarse
      // triangle grid. The same depth field still drives absorption.
      bool frozen=level>0.&&home.w>0.&&data.b<.75;
      bool wet=level>0.&&floorZ<level;
      // Reflections and the cloud tops use the same local light rays.
      vec2 weights=vec2(0.);
      vec3 primary=vec3(0.),secondary=vec3(0.);
      if(wet||optics.y>0.){
        vec4 a=lamps[i],b=lamps[i+1];
        weights=sunWeights(p,a,b,home.xyw);
        primary=emitterDirection(a,p);
        secondary=emitterDirection(b,p);
      }
      if(wet){
        float depth=level-floorZ;
        float transmission=exp(-depth*15.);
        vec3 shallows=mix(vec3(.009,.050,.117),vec3(.045,.48,.57),transmission);
        float water=smoothstep(.0,.027,depth);
        vec3 sea=mix(rgb,shallows,.31*water);
        // Anchor fractured ice to the bathymetry. Resolve open leads on
        // the shelf and retain dark water between the offshore floes.
        float packIce=0.,iceWash=0.;
        if(frozen||depth<.095){
          float driftIce=textureLod(rock,p*.129,max(1.25,log2(66./density))).r;
          float grain=textureLod(rock,p.yx*.53+.031*driftIce,max(1.,log2(271./density))).r;
          float edge=driftIce+.46*grain+.18*transmission;
          float width=clamp(2.4/density,.034,.15);
          float reach=1.;
          if(!frozen){
            // Calved tongues and detached plates only beside an actual
            // bank. Warp the sampling footprint in world space so the
            // fronts remain stationary through a zoom or camera turn.
            vec2 arm=vec2(1.,.84*(grain-.5))*(.029+.090*driftIce)/(2.*span);
            vec2 side=vec2(-arm.y,arm.x);
            vec2 banks=max(vec2(textureLod(bed,uv+arm,0.).b,textureLod(bed,uv-arm,0.).b),
                           vec2(textureLod(bed,uv+side,0.).b,textureLod(bed,uv-side,0.).b));
            reach=max(banks.x,banks.y)*(1.-smoothstep(.059,.095,depth));
            edge+=.18*data.b-.045;
          }
          // A zero reach masks out both the slab and its leading foam.
          if(reach>0.){
            float slab=packSample(p*.246,density/.246);
            float freeze=edge+.71*(slab-.61)-.62*(1.-reach);
            packIce=smoothstep(.76-width,.76+width,freeze)*smoothstep(.002,.011,depth);
            packIce*=smoothstep(.0,.32,reach)*smoothstep(.07,.31,slab);
            // A floating edge can meet the swell over deep water. Use
            // the ice contour itself and keep foam on the exposed side.
            float lead=(.76-freeze)/width;
            if(density>18.&&lead>-.5&&lead<1.&&swell.w*swell.y>0.){
              iceWash=hiveSurf(max(0.,lead),p*5.7,grain,density*.05)*
                      smoothstep(.07,.31,slab)*smoothstep(.0,.32,reach)*.71;
            }
            vec3 floe=glacierMaterial(1.,0.,.0,grain,0.,slab);
            sea=mix(sea,floe,packIce);
          }
        }
        if(packIce<1.){
          // Invert the same perspective lens and yaw as the water above
          // the domes. Both emitters share the ray through this fragment.
          vec2 offset=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)-lens.xy)*lens.z;
          vec2 along=vec2(offset.x,eye.z*offset.y-eye.w);
          vec3 ray=normalize(vec3(mat2(eye.x,-eye.y,eye.y,eye.x)*along,-eye.z-eye.w*offset.y));
          float beam=weights.x*offshoreLobe(ray,primary);
          if(weights.y>0.)beam+=weights.y*offshoreLobe(ray,secondary);
          if(!travel)sea=mix(seaDetail(sea,p*.29,density/.29,swell.x,swell.y),sea,packIce);
          vec3 lit=offshoreLight(sea,ray,beam,p*.92,density/.92);
          if(waterTap.w>0.)lit+=impactLight(p,density);
          sea=mix(sea,lit,water*(1.-packIce));
        }
        // Use the uncompressed seabed, including inlets between the ice
        // rings. Vary the width of the shoal with the local wave energy.
        float wash=iceWash;
        if(depth<.026&&swell.w*swell.y>0.&&packIce<1.&&density>18.){
          float surfDepth=.013+.008*min(1.3,swell.y);
          float mip=max(0.,log2(1.76*float(textureSize(rock,0).x)/density));
          float grit=textureLod(rock,p*1.76+vec2(.02,-.018)*swell.x,mip).r;
          wash=max(wash,hiveSurf(depth/surfDepth,p*5.7,grit,density*.05));
        }
        sea=mix(sea,vec3(.78,.93,.97),wash*smoothstep(18.,58.,density)*(1.-packIce));
        rgb=sea;
      }else{
        float l=h(uv-dt),u=h(uv-dt.yx),b=h(uv+dt.yx),a=h(uv+dt);
        // Measure the crest from a continuous datum. A change of reservoir
        // on the divide must not also switch the gradient of its ice.
        float rise=floorZ-${Hive.slope}*clamp(dot(p,p)-2.,0.,80.);
        float gain=mix(.26,.13+.27*smoothstep(.094,.17,rise),ice);
        N=normalize(vec3(vec2(l-a,u-b)*optics.w*gain,stepSize*2.));
        float cavity=clamp((.25*(a+b+l+u)-floorZ)*gain/stepSize,-.20,.48);
        if(frozen){
          float cracks=swatch(p*.81,7.,frame.z*1.235);
          float snow=clamp(.19+.56*N.z+.26*min(1.,(floorZ-level)*14.)-.64*cavity+cracks,.0,1.);
          vec3 rockFace=vec3(.16,.27,.39)+.26*rgb.g;
          rgb=mix(rockFace,vec3(.85,.935,.98),snow);
        }else if(!travel&&ice<1.)rgb=landDetail(rgb,p*.167,frame.z*6.,.32*(1.-N.z),1.-N.z,optics.w);
        if(ice>0.){
          float grain=textureLod(rock,p*.91,max(0.,log2(466./density))).r;
          float streak=swatch(p*.464,7.,density*2.155);
          float flow=textureLod(rock,mat2(.088,.057,-.033,.15)*p,max(0.,log2(78./density))).r;
          float field=.55*grain+.45*flow;
          float slab=packSample(p*.246,density/.246);
          vec3 glacier=glacierMaterial(N.z,cavity,smoothstep(.0,.22,rise),field,streak,slab);
          rgb=mix(rgb,glacier,glacierFringe(ice,field,streak+.48*(slab-.6)));
        }
        rgb*=(.73+.27*N.z)*max(.48,1.-.44*cavity);
        rgb+=vec3(.07,.14,.18)*data.b*(1.-N.z);
      }
      if(r<1.82){
        vec4 shore=textureLod(centralCoast,.5+.25*p,0.);
        // The rock projects from under the neighbouring ice. Retain the
        // relief, snow lighting and fracture detail of the physical divide.
        rgb=mix(rgb,shore.rgb,shore.a*(1.-ice));
      }
      if(optics.y>0.){
        vec3 lamp=weights.x*primary+weights.y*secondary;
        vec2 slope=eye.yx*eye.w/max(.18,eye.z);
        rgb=remoteBanks(rgb,p,slope,lamp,drift,frame.z,min(1.,optics.y*1.16));
      }
      if(localStrength>0.){
        float z=basinZ(floorZ,data.b,level,basinLift(p));
        vec2 flux=zonalFlux(zone,p,N,z);
        if(ice>0.){
          // Sample across the crest, including junctions of three caps.
          // A common irradiance on the divide avoids a hard ownership seam.
          // Interpolate on a fixed grid. Moving a four-tap cross with the
          // fragment made light jump by 25% as each tap crossed a border.
          const float cells=256.;
          vec2 tile=uv*cells-.5,f=fract(tile);
          vec2 corner=(floor(tile)+.5)/cells,offset=vec2(1./cells,0.);
          ivec4 zones=ivec4(ownerAt(corner),ownerAt(corner+offset),
                           ownerAt(corner+offset.yx),ownerAt(corner+offset.xx));
          // Interior ice has exactly the receiver's irradiance. Collect
          // weights by emitter first so a bent border or junction never
          // traces the same sun twice, even on diagonally opposite taps.
          if(any(notEqual(zones,ivec4(zone)))){
            vec4 weight=vec4(1.-f.x,f.x,1.-f.x,f.x)*vec4(1.-f.y,1.-f.y,f.y,f.y);
            vec2 sharedFlux=vec2(0.);
            for(int k=0;k<4;k++){
              if(zones[k]<0)continue;
              int next=zones[k];
              bvec4 same=equal(zones,ivec4(next));
              vec2 value=flux;
              if(next!=zone)value=zonalFlux(next,p,N,z);
              sharedFlux+=dot(weight,vec4(same))*value;
              zones=ivec4(mix(vec4(zones),vec4(-1.),same));
            }
            flux=mix(flux,sharedFlux,ice);
          }
        }
        rgb=lightLand(rgb,flux);
      }
      float alpha=smoothstep(1.006,1.048,r)*(1.-smoothstep(8.9,9.18,r));
      color=vec4(rgb*optics.x,alpha*frame.w);
    }`);
  const {program}=job;
  const at=n=>gl.getUniformLocation(program,n),loc={};
  let light;
  shaders.afterLink(()=>{
    light=cellDayBinding(gl,program,prepared);
    gl.useProgram(program);
    for(const [name,unit] of Object.entries({bed:0,heightMap:1,levels:2,vaporNoise:12,centralCoast:7,mosaic:8,rock:14,atlas:15}))
      gl.uniform1i(at(name),unit);
    for(const n of ['frame','eye','size','optics','detail','drift','travel','swell','waterTap','lens'])loc[n]=at(n);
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
    gl.uniform1i(loc.travel,o.moving||o.playbackPreview?1:0);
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
