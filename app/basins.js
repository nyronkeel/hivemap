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

// Refine in CSS pixels. Changing the backing buffer must not change the
// relief. Each new vertex starts on a parent edge, then rises in place.
function basinRadius(v){return v.flight.R/v.flight.ratio}
function basinDetail(v){
  const r=basinRadius(v);
  const t=r<94?(r-46)/38:(r-94)/58;
  const x=Math.min(1,Math.max(0,t));
  return (r<94?0:1)+x*x*(3-2*x);
}

function basinPatch(level){
  return basinGrid(level===2?32:16,level);
}
function basinGrid(n,level=0){
  // First bisect the diagonal of each square, then the four sides.
  // ZW give the offset from a midpoint to either end of its parent edge.
  const centers=level===1,stride=level?4:2;
  const corners=(n+1)**2;
  const vertices=new Float32Array((corners+(centers?n*n:0))*stride);
  const indices=new Uint16Array(n*n*(centers?12:6));
  let i=0,k=0;
  for(let y=0;y<=n;y++)for(let x=0;x<=n;x++,i++){
    vertices[stride*i]=x/n;vertices[stride*i+1]=y/n;
    if(level===2&&((x^y)&1)){
      vertices[stride*i+2]=(x&1)/n;
      vertices[stride*i+3]=(y&1)/n;
    }
  }
  // Keep the transformed vertices of the previous row in cache.
  for(let strip=0;strip<n;strip+=7){
    const right=Math.min(n,strip+7);
    for(let y=0;y<n;y++)for(let x=strip;x<right;x++){
      const a=y*(n+1)+x,b=a+1,c=a+n+1,d=c+1;
      if(centers){
        const m=corners+y*n+x;
        vertices[4*m]=(x+.5)/n;vertices[4*m+1]=(y+.5)/n;
        vertices[4*m+2]=.5/n;vertices[4*m+3]=-.5/n;
        indices[k++]=a;indices[k++]=b;indices[k++]=m;
        indices[k++]=b;indices[k++]=d;indices[k++]=m;
        indices[k++]=d;indices[k++]=c;indices[k++]=m;
        indices[k++]=c;indices[k++]=a;indices[k++]=m;
      }else if(level===2&&!((x^y)&1)){
        // Keep both diagonals through the previous square's center.
        indices[k++]=a;indices[k++]=b;indices[k++]=d;
        indices[k++]=a;indices[k++]=d;indices[k++]=c;
      }else{
        indices[k++]=a;indices[k++]=b;indices[k++]=c;
        indices[k++]=b;indices[k++]=d;indices[k++]=c;
      }
    }
  }
  return {vertices,indices,stride};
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
// One bathymetry and the same finite differences for the primary basin
// and the rotated/mirrored floors in neighbouring rock openings.
const basinBedGLSL=()=>`
  const float span=${Hive.span};
  vec2 coord(vec2 p){return .5+p/(2.*span);}
  uniform highp sampler2D bed;
  float elevation(vec2 c){return dot(c,vec2(65280.,255.))/16384.-.5;}
  float h(vec2 st){return elevation(textureLod(bed,st,0.).rg);}
  vec3 basinNormal(vec2 uv,vec2 p,float floorZ,float ice,float density,float terrain,
                   out float rise,out float cavity){
    float stepSize=max(.010,.73/density);
    vec2 dt=vec2(stepSize/(2.*span),0.);
    float l=h(uv-dt),u=h(uv-dt.yx),b=h(uv+dt.yx),a=h(uv+dt);
    // Measure the crest from a continuous datum across reservoir boundaries.
    rise=floorZ-${Hive.slope}*clamp(dot(p,p)-2.,0.,80.);
    float gain=mix(.26,.13+.27*smoothstep(.094,.17,rise),ice);
    cavity=clamp((.25*(a+b+l+u)-floorZ)*gain/stepSize,-.20,.48);
    return normalize(vec3(vec2(l-a,u-b)*terrain*gain,stepSize*2.));
  }
`;
// Bound the visible annulus in framebuffer pixels. The prism encloses
// the rotated bed for every yaw. Small framebuffers still benefit when
// the near plane cuts the prism. In that case cover the entire viewport,
// limiting the extended range to 32 blocks of 128² at 20 B/pixel (10 MiB).
function compactBasin(w,h){
  return w<=1024&&h<=1024&&Math.ceil(w/128)*Math.ceil(h/128)<=32;
}
function basinBox(v,w,h,L){
  const compact=compactBasin(w,h);
  if(v.r>(compact?80:42))return;
  const [ox,oy,k,target]=L;
  let left=w,right=0,top=h,bottom=0;
  for(const z of [-.45,1.65])for(const y of [-9.18,9.18]){
    const d=1-(y*v.c+z*v.s-target)*v.r*k;
    if(d<=.04)return compact?{x:0,y:0,width:w,height:h}:undefined;
    const t=oy+(v.y-oy+v.r*(y*v.s-z*v.c))/d;
    left=Math.min(left,ox+(v.x-ox-9.18*v.r)/d);
    right=Math.max(right,ox+(v.x-ox+9.18*v.r)/d);
    top=Math.min(top,t);bottom=Math.max(bottom,t);
  }
  // Align to the same 2x2 fragment quads as the display.
  const x=Math.max(0,2*Math.floor(left/2)-2),y=Math.max(0,2*Math.floor((h-bottom)/2)-2);
  const width=Math.min(w,Math.ceil(right)+2)-x,height=Math.min(h,h-Math.floor(top)+2)-y;
  if(width>0&&height>0&&width<=1024&&height<=1024)return {x,y,width,height};
}

// At overview scale a single pixel may contain many subpixel triangles.
// Keep their exact interpolated coordinates and depth. Evaluate lighting,
// sky and ice only on the front surface, in contiguous pixel quads.
function basinVisibility(gl){
  let fb,depth,tex,width=0,height=0,failed=false;
  const zero=new Uint32Array(4);
  function release(){
    if(depth)gl.deleteRenderbuffer(depth);
    if(tex)gl.deleteTexture(tex);
    if(fb)gl.deleteFramebuffer(fb);
    depth=tex=fb=null;
    width=height=0;
  }
  function begin(box,target,w,h){
    if(failed)return false;
    const growW=Math.max(width,box.width),growH=Math.max(height,box.height);
    // Reuse storage while it fits the budget. A rotation must not combine
    // the longest sides of portrait and landscape into a square buffer.
    const refit=compactBasin(w,h)&&!compactBasin(growW,growH);
    if(!fb||refit||growW>width||growH>height){
      const nextWidth=128*Math.ceil((refit?box.width:growW)/128);
      const nextHeight=128*Math.ceil((refit?box.height:growH)/128);
      release();
      width=nextWidth;height=nextHeight;
      fb=gl.createFramebuffer();depth=gl.createRenderbuffer();tex=gl.createTexture();
      if(fb&&depth&&tex){
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        gl.activeTexture(gl.TEXTURE13);
        // The ocean borrows unit 13's 2D target for depth. Leave it intact.
        const type=gl.TEXTURE_2D_ARRAY;
        gl.bindTexture(type,tex);
        gl.texStorage3D(type,1,gl.RGBA32UI,width,height,1);
        for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(type,p,gl.NEAREST);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,tex,0,0);
        gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,width,height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER,null);
      }
      gl.activeTexture(gl.TEXTURE0);
      if(!fb||!depth||!tex||gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
        gl.bindFramebuffer(gl.FRAMEBUFFER,target);
        release();failed=true;return false;
      }
    }else gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.viewport(-box.x,-box.y,w,h);
    gl.enable(gl.SCISSOR_TEST);gl.scissor(0,0,box.width,box.height);
    gl.depthMask(true);
    gl.clearBufferuiv(gl.COLOR,0,zero);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    return true;
  }
  function read(target,w,h,box){
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.viewport(0,0,w,h);
    gl.scissor(box.x,box.y,box.width,box.height);
    gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D_ARRAY,tex);
  }
  return {begin,read,release};
}
// All three meshes sample the same 513 × 513 nodes. Cache the exact
// float bits on the GPU, leaving the full bed and normals untouched.
function basinHeights(gl,target,w,h,paint){
  const type=gl.TEXTURE_2D_ARRAY,fb=gl.createFramebuffer(),tex=gl.createTexture();
  let ready=false;
  try{
    if(!fb||!tex)return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    // Unit 11's 2D wind map is independent of its array binding.
    gl.activeTexture(gl.TEXTURE11);
    gl.bindTexture(type,tex);
    gl.texStorage3D(type,1,gl.R32UI,513,513,1);
    for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(type,filter,gl.NEAREST);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,tex,0,0);
    // Never sample the attachment being written, even in an unused branch.
    gl.bindTexture(type,null);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)return null;
    gl.viewport(0,0,513,513);
    paint();
    ready=true;
    return tex;
  }catch(error){
    console.warn('Basin height cache unavailable',error);
    return null;
  }finally{
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    gl.viewport(0,0,w,h);
    if(fb)gl.deleteFramebuffer(fb);
    if(ready){
      gl.activeTexture(gl.TEXTURE11);
      gl.bindTexture(type,tex);
    }else if(tex)gl.deleteTexture(tex);
    gl.activeTexture(gl.TEXTURE0);
  }
}
// One floor material for the central mesh and the rotated rock openings.
// The latter reuse the atlas, relief and emitter buffers without a second
// grid or render target. Only rays and sampling footprints change basis.
const basinFloorGLSL=()=>`
    ${waterGLSL}
    ${hiveSurfGLSL}
    ${terrainMaterials}
    ${glacierMaterialGLSL}
    ${cellDayGLSL}
    ${basinRelief}
    uniform highp sampler3D vaporNoise;
    ${offshoreGLSL}
    ${cloudDeckGLSL}
    uniform sampler2D centralCoast;
    uniform float chartRadius;
    int ownerAt(vec2 st){return int(textureLod(levels,vec3(st,.5),0.).r);}
    float basinLift(vec2 p){return ${Hive.slope}*clamp(dot(p,p)-2.,0.,80.);}
    // The light and receiver are in the same frame as the mesh. March
    // towards the emitter, never beyond it, testing the actual lifted ridge.
    float transmissionTo(vec3 d,vec2 p,float z,float level){
      float run=length(d.xy);
      if(run<.001||d.z>=run*2.)return 1.;
      float shade=0.;
      float stepSize=min(.018,run*.16);
      vec3 stepRay=d*(stepSize/run);
      for(int j=0;j<4;j++){
        if(stepSize>=run||stepRay.z>.19||shade>=1.)break;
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
      // The three central skies have no basin datum. Their sources are
      // already chart-relative, and -1 is a sentinel, not an altitude.
      if(cap.z<0.)return localFlux(p,N,cap.xyw,a,b,m,n,vec2(1.));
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
    vec3 basinFloor(sampler2D rock,vec3 rgb,vec2 p,vec2 uv,float r,float density,
                    float pixels,float chartPixels,mat2 toChart,float clouds,float drift,bool replica){
      // A render-scale change must not move the shoreline probes, redraw
      // floes or change the slope that holds snow. Match the mesh's CSS
      // scale, including foreshortening. Keep pixel LOD for waves and land.
      float cover=max(1.,chartPixels*eye.z);
      vec3 data=textureLod(bed,uv,0.).rgb;
      float floorZ=elevation(data.rg);
      float ice=smoothstep(.04,.84,data.b);
      int zone=ownerAt(uv);
      if(replica&&zone==0&&r<.52)zone=r<.275?2:1;
      int i=zone*4;
      vec4 home=homes[zone];
      float level=home.z;
      vec3 N=vec3(0.,0.,1.);
      // Classify at the original 2048² resolution, not on the coarse
      // triangle grid. The same depth field still drives absorption.
      bool frozen=level>0.&&home.w>0.&&data.b<.75;
      bool wet=level>0.&&floorZ<level;
      // Reflections and the cloud tops use the same local light rays.
      vec2 weights=vec2(0.);
      vec3 primary=vec3(0.),secondary=vec3(0.);
      if(wet||clouds>0.){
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
          float driftIce=textureLod(rock,p*.129,max(1.25,log2(66./cover))).r;
          float grain=textureLod(rock,p.yx*.53+.031*driftIce,max(1.,log2(271./cover))).r;
          float edge=driftIce+.46*grain+.18*transmission;
          float width=clamp(2.4/cover,.034,.15);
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
            float slab=packSample(p*.246,cover/.246);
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
          vec3 ray=normalize(vec3(toChart*(mat2(eye.x,-eye.y,eye.y,eye.x)*along),-eye.z-eye.w*offset.y));
          float beam=weights.x*offshoreLobe(ray,primary);
          if(weights.y>0.)beam+=weights.y*offshoreLobe(ray,secondary);
          sea=mix(seaDetail(sea,p*.29,density/.29,swell.x,swell.y),sea,packIce);
          vec3 lit=offshoreLight(sea,ray,beam,p*.92,density/.92);
          if(!replica&&waterTap.w>0.)lit+=impactLight(p,density);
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
        float rise,cavity;
        N=basinNormal(uv,p,floorZ,ice,cover,optics.w,rise,cavity);
        if(frozen){
          float cracks=swatch(p*.81,7.,chartPixels*1.235);
          float snow=clamp(.19+.56*N.z+.26*min(1.,(floorZ-level)*14.)-.64*cavity+cracks,.0,1.);
          vec3 rockFace=vec3(.16,.27,.39)+.26*rgb.g;
          rgb=mix(rockFace,vec3(.85,.935,.98),snow);
        }else if(ice<1.)rgb=landDetail(rgb,p*.167,pixels*6.,.32*(1.-N.z),1.-N.z,optics.w);
        if(ice>0.){
          float grain=textureLod(rock,p*.91,max(0.,log2(466./cover))).r;
          float streak=swatch(p*.464,7.,cover*2.155);
          float flow=textureLod(rock,mat2(.088,.057,-.033,.15)*p,max(0.,log2(78./cover))).r;
          float field=.55*grain+.45*flow;
          float slab=packSample(p*.246,cover/.246);
          vec3 glacier=glacierMaterial(N.z,cavity,smoothstep(.0,.22,rise),field,streak,slab);
          rgb=mix(rgb,glacier,glacierFringe(ice,field,streak+.48*(slab-.6)));
        }
        rgb*=(.73+.27*N.z)*max(.48,1.-.44*cavity);
        rgb+=vec3(.07,.14,.18)*data.b*(1.-N.z);
      }
      if(r>=1.006&&r<1.82){
        vec4 shore=textureLod(centralCoast,.5+.25*p,0.);
        // The rock projects from under the neighbouring ice. Retain the
        // relief, snow lighting and fracture detail of the physical divide.
        rgb=mix(rgb,shore.rgb,shore.a*(1.-ice));
      }
      if(clouds>0.){
        vec3 lamp=weights.x*primary+weights.y*secondary;
        vec2 slope=toChart*eye.yx*eye.w/max(.18,eye.z);
        rgb=remoteBanks(rgb,p,slope,lamp,drift,pixels,min(1.,clouds*1.16));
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
      return rgb;
    }`;

function createBasins(gl,main,shaders,prepared,visibilityBatch=shaders){
  const job=shaders.begin('basins',{
    transparent:true,blending:THREE.NormalBlending,side:THREE.BackSide,
    depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth
  }),{shader}=job;
  const common=`
    precision highp float;
    ${basinBedGLSL()}
    uniform highp usampler3D levels;
    uniform vec4 homes[${skyCount}];
    uniform vec4 frame,eye;
    uniform vec2 size;
  `;
  const heightsGLSL=`
    ${basinRelief}
    float surfaceZ(vec2 p){
      vec2 st=coord(p);
      int id=int(textureLod(levels,vec3(st,.5),0.).r);
      vec3 data=textureLod(bed,st,0.).rgb;
      float bowl=${Hive.slope}*clamp(dot(p,p)-2.,0.,80.);
      return basinZ(elevation(data.rg),data.b,homes[id].z,bowl);
    }
  `;
  const vertex=`#version 300 es
    ${common}
    ${Hive.lensGLSL}
    ${heightsGLSL}
    layout(location=0) in vec4 position;
    layout(location=1) in vec2 origin;
    uniform bool resolveBed;
    uniform float parentWeight;
    out vec2 world;
    uniform highp usampler2DArray nodeHeights;
    uniform bool useHeights;
    float heightAtNode(vec2 node){
      if(useHeights){
        ivec2 ij=ivec2(node*32.)+256;
        return uintBitsToFloat(texelFetch(nodeHeights,ivec3(ij,0),0).r);
      }
      return surfaceZ(node*(span/8.));
    }
    void main(){
      if(resolveBed){
        gl_Position=vec4(position.yx,0.,1.);
        world=vec2(0.);
        return;
      }
      // Combine binary fractions before scaling so neighbouring patches
      // reconstruct bit-identical coordinates on shared edges.
      vec2 node=origin+position.xy;
      world=node*(span/8.);
      float z=heightAtNode(node);
      if(parentWeight>0.&&any(notEqual(position.zw,vec2(0.)))){
        float a=heightAtNode(node-position.zw);
        float b=heightAtNode(node+position.zw);
        z=mix(z,.5*(a+b),parentWeight);
      }
      vec2 q=mat2(eye.xy,-eye.y,eye.x)*world;
      vec2 px=frame.xy+frame.z*vec2(q.x,q.y*eye.z-z*eye.w);
      gl_Position=hiveClip(px,q.y*eye.w+z*eye.z,size,frame.z);
    }`;
  shader(gl.VERTEX_SHADER,vertex);
  const hits=visibilityBatch.begin('basin visibility',{
    side:THREE.BackSide,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth
  });
  hits.shader(gl.VERTEX_SHADER,vertex);
  hits.shader(gl.FRAGMENT_SHADER,`#version 300 es
    ${common}
    ${heightsGLSL}
    uniform bool resolveBed;
    in vec2 world;
    out highp uvec4 sampleData;
    void main(){
      if(resolveBed){
        vec2 node=(gl_FragCoord.xy-256.5)/32.;
        sampleData=uvec4(floatBitsToUint(surfaceZ(node*(span/8.))),0u,0u,0u);
        return;
      }
      float r=length(world);
      if(r<1.006||r>9.18)discard;
      sampleData=floatBitsToUint(vec4(world,gl_FragCoord.zw));
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    ${common}
    uniform sampler2D atlas,rock,mosaic;
    uniform highp usampler2DArray bedHits;
    uniform bool resolveBed;
    uniform ivec2 corner;
    uniform vec4 optics,detail,lens;
    uniform float drift;
    in vec2 world;
    out vec4 color;
    ${basinFloorGLSL()}
    void main(){
      vec2 p=world;
      float reciprocal=gl_FragCoord.w;
      gl_FragDepth=gl_FragCoord.z;
      if(resolveBed){
        vec4 hit=uintBitsToFloat(texelFetch(bedHits,ivec3(ivec2(gl_FragCoord.xy)-corner,0),0));
        if(hit.w==0.)discard;
        p=hit.xy;
        gl_FragDepth=hit.z;
        reciprocal=hit.w;
      }
      float r=length(p);
      if(r<1.006||r>9.18)discard;
      vec2 uv=coord(p);
      float density=max(1.,frame.z*reciprocal*eye.z);
      float lod=max(0.,log2(float(textureSize(atlas,0).x)/(2.*span*density))-.27);
      vec3 rgb=textureLod(atlas,uv,lod).rgb;
      // The atlas window is in map coordinates, including when a gesture
      // temporarily reduces the framebuffer below the loading threshold.
      if(detail.w>0.){
        vec2 t=(detail.xy+p*detail.z)*detail.w;
        vec2 d=min(t,1.-t);
        vec4 a=textureLod(mosaic,t,0.);
        rgb=mix(rgb,a.rgb/max(a.a,.00392),smoothstep(.003,.10,min(d.x,d.y))*a.a);
      }
      rgb=basinFloor(rock,rgb,p,uv,r,density,frame.z,chartRadius*reciprocal,mat2(1.),optics.y,drift,false);
      float alpha=smoothstep(1.006,1.048,r)*(1.-smoothstep(8.9,9.18,r));
      color=vec4(rgb*optics.x,alpha*frame.w);
    }`);
  const {program}=job;
  const at=n=>gl.getUniformLocation(program,n),loc={};
  const hitLoc={};
  let light,hitsReady=false;
  visibilityBatch.afterLink(()=>{
    gl.useProgram(hits.program);
    for(const n of ['frame','eye','size','lens','homes[0]','levels','parentWeight','resolveBed','useHeights'])
      hitLoc[n]=gl.getUniformLocation(hits.program,n);
    gl.uniform1i(hitLoc.levels,2);
    gl.uniform1i(gl.getUniformLocation(hits.program,'nodeHeights'),11);
    gl.useProgram(main);
    hitsReady=true;
  });
  shaders.afterLink(()=>{
    light=cellDayBinding(gl,program,prepared);
    gl.useProgram(program);
    gl.uniform1i(at('bedHits'),13);
    loc.resolveBed=at('resolveBed');loc.corner=at('corner');
    for(const [name,unit] of Object.entries({bed:0,heightMap:1,levels:2,nodeHeights:11,vaporNoise:12,centralCoast:7,mosaic:8,rock:14,atlas:15}))
      gl.uniform1i(at(name),unit);
    for(const n of ['frame','eye','size','optics','detail','drift','swell','waterTap','lens','chartRadius','parentWeight','useHeights'])loc[n]=at(n);
    gl.useProgram(main);
  });
  const grids=new Map(),offsets=new Float32Array(512);
  let texture,levels,heights;
  function releaseHeights(){
    if(heights)gl.deleteTexture(heights);
    heights=undefined;
  }
  function geometry({vertices,indices,stride}){
    const grid=new THREE.InstancedBufferGeometry();
    grid.setAttribute('position',new THREE.BufferAttribute(vertices,stride));
    grid.setAttribute('origin',new THREE.InstancedBufferAttribute(offsets,2).setUsage(THREE.DynamicDrawUsage));
    grid.setIndex(new THREE.BufferAttribute(indices,1));
    return grid;
  }
  const cache=basinVisibility(gl);
  function draw(v,o,day,patch,neighbours,target){
    if(!texture)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const ca=Math.cos(v.a),sa=Math.sin(v.a),step=Hive.span/8,margin=.72*step;
    const L=Hive.lens(v),visible=Hive.frustum(v,w,h,L);
    let k=0;
    for(let y=-8;y<8;y++)for(let x=-8;x<8;x++){
      const a=(x+.5)*step,b=(y+.5)*step;
      if(a*a+b*b>(9.18+margin)**2)continue;
      if(!visible(a*ca-b*sa,a*sa+b*ca,margin,margin,-.45,1.65))continue;
      offsets[k++]=x;offsets[k++]=y;
    }
    if(!k)return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    // The optional program may finish linking after the first frame.
    // Null means allocation failed: stay on the original vertex path.
    if(hitsReady&&heights===undefined){
      gl.useProgram(hits.program);
      gl.uniform4fv(hitLoc['homes[0]'],neighbours.meta);
      heights=basinHeights(gl,target,w,h,()=>{
        gl.uniform1i(hitLoc.resolveBed,1);
        try{renderMapTriangle(gl,hits.material)}
        finally{gl.uniform1i(hitLoc.resolveBed,0)}
      });
      gl.uniform1i(hitLoc.useHeights,!!heights);
      gl.useProgram(program);
      gl.uniform1i(loc.useHeights,!!heights);
    }else gl.useProgram(program);
    light(neighbours);
    setWater(gl,loc.swell,o);
    setWaterTap(gl,loc.waterTap,o,'hive');
    gl.uniform4fv(loc.lens,L);
    gl.uniform2f(loc.size,w,h);gl.uniform4f(loc.eye,ca,sa,v.s,v.c);
    gl.uniform4f(loc.frame,v.x,v.y,v.r,o.hiveFade);
    gl.uniform4f(loc.optics,o.brightness*.01,o.clouds*.01,o.glint*.01,o.terrain*.01);
    gl.uniform4fv(loc.detail,patch);gl.uniform1f(loc.drift,o.cloudShift);
    gl.uniform1f(loc.chartRadius,basinRadius(v));
    // At most one fragment pass per cell. The grid only needs to resolve
    // broad ice divides. Fine coasts and shelf edges remain texture-limited.
    const detail=basinDetail(v),level=Math.ceil(detail);
    if(!grids.has(level))grids.set(level,geometry(basinPatch(level)));
    const grid=grids.get(level);
    grid.instanceCount=k/2;
    const origin=grid.getAttribute('origin');
    origin.clearUpdateRanges();
    origin.addUpdateRange(0,k);
    origin.needsUpdate=true;
    const box=hitsReady&&target&&o.hiveFade===1&&basinBox(v,w,h,L);
    const resolve=!!box&&cache.begin(box,target,w,h);
    if(resolve){
      gl.useProgram(hits.program);
      gl.uniform4fv(hitLoc['homes[0]'],neighbours.meta);
      gl.uniform4fv(hitLoc.lens,L);
      gl.uniform2f(hitLoc.size,w,h);gl.uniform4f(hitLoc.eye,ca,sa,v.s,v.c);
      gl.uniform4f(hitLoc.frame,v.x,v.y,v.r,o.hiveFade);
      gl.uniform1f(hitLoc.parentWeight,level-detail);
      renderMapMesh(gl,grid,hits.material);
      cache.read(target,w,h,box);
      gl.useProgram(program);
      gl.uniform2i(loc.corner,box.x,box.y);
    }
    gl.uniform1i(loc.resolveBed,resolve);
    if(resolve){
      renderMapTriangle(gl,job.material);
      gl.disable(gl.SCISSOR_TEST);
      gl.activeTexture(gl.TEXTURE0);
    }else{
      gl.uniform1f(loc.parentWeight,level-detail);
      renderMapMesh(gl,grid,job.material);
    }
    gl.bindTexture(gl.TEXTURE_2D,day);gl.useProgram(main);
  }
  draw.upload=(img,day,state)=>{
    releaseHeights();
    // TEXTURE2 carries a 2D light map and city arrays in other passes.
    // A one-slice 3D texture has its own binding, without disturbing them.
    const n=prepared.regionSize,target=gl.TEXTURE_3D;
    levels=gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,levels);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(target,dir,gl.CLAMP_TO_EDGE);
    const regions=prepared.regions??skyRegions(state,Hive.span,n);
    gl.texImage3D(target,0,gl.R8UI,n,n,1,0,gl.RED_INTEGER,gl.UNSIGNED_BYTE,regions);
    prepared.regions=null;
    gl.activeTexture(gl.TEXTURE0);
    texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,dir,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.bindTexture(gl.TEXTURE_2D,day);
    return texture;
  };
  draw.releaseVisibility=cache.release;
  draw.release=()=>{
    cache.release();
    releaseHeights();
    light.release();
    if(levels)gl.deleteTexture(levels);
    if(texture)gl.deleteTexture(texture);
    for(const grid of grids.values())grid.dispose();
    grids.clear();
    texture=levels=null;
  };
  return draw;
}
