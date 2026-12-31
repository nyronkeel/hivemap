// Match the street lens on the terrain behind loading or unavailable city tiles.
// Keep the geographic eye fixed. The shader reconstructs it from a target
// one focal distance ahead. R and focal are CSS pixels, v.r is device-scaled.
function terrainCamera(v){
  const f=v.flight,lens=f.street;
  if(!lens)return v;
  const {weight,tilt,focal,height}=lens,s=Math.sin(tilt),c=Math.cos(tilt);
  const D=f.D*(1-weight)+focal*weight/f.R,alt=height/(MODEL_RADIUS_KM*1000);
  const y0=f.y0*(1-weight)+innerHeight*.5*weight;
  const sa=Math.sin(v.a),ca=Math.cos(v.a);
  const tx=f.ex-sa*c*D,ty=f.ey-ca*c*D,z=f.floor+alt-s*D;
  const y=v.r*f.ratio*(y0/f.R-s*(sa*tx+ca*ty));
  return {...v,s,c,y,flight:{...f,tx,ty,z,D,alt,y0}};
}

// Build a small affine map in DEM cells per metre around the eye. The
// globe-scale projection table quantizes latitude to ~300 m per step.
// Only the distant part of the coast can tolerate that uncertainty.
function coastFrame(out,f,win){
  out.fill(0);
  const radius=Math.hypot(f.ex,f.ey);
  if(win[2]<1.5||radius<=.062||radius>=.827)return;
  const [lat,lon]=CityGeo.fromDisk(f.ex,f.ey);
  const x=((lon+540-Math.round(win[0]*36)*10)%360)*60;
  const y=(90-lat-Math.round(win[1]*18)*10)*60;
  if(Math.min(x,y,1200-x,1200-y)<32)return;
  const step=5/20000000;
  for(let i=0;i<2;i++){
    const [a,b]=CityGeo.fromDisk(f.ex+(i?0:step),f.ey+(i?step:0));
    out[2*i]=((b-lon+540)%360-180)*12;
    out[2*i+1]=(lat-a)*12;
  }
  // Keep the eye's fraction independent of the 600-cell window shift.
  // A single float for both would advance the wash in ~10 cm steps.
  out[4]=Math.floor(x);out[5]=Math.floor(y);
  out[6]=x-out[4];out[7]=y-out[5];
}
// Keep the first-hit probes fixed across motion, playback and settling.
// Only the subpixel refinement tolerance depends on the frame budget.
const terrainRaySteps=84;
function setTerrainMarch(gl,location,quality,fast){
  const stride=quality<.9?.000094:quality>1?.000031:.000046;
  const growth=quality<.9?1.126:quality>1?1.066:1.084;
  gl.uniform3f(location,stride,growth,fast?.33:.10);
}
function terrainCeilings(ceilings,highDEM,demWindow,v,o,shift,cache){
  ceilings.fill(0);
  const f=v.flight;
  if(!o.atlas||!f.gain||f.scale<32)return;
  // The coarse field can exceed the local maximum during a handover.
  if(!demWindow[2]||demWindow[3]<1||!(highDEM instanceof Uint8Array)||highDEM.length!==1200*1200*4)return;
  const angle=Math.fround(v.a);
  const x=f.tx+Math.sin(angle)*v.c*f.D,y=f.ty+Math.cos(angle)*v.c*f.D;
  const r=Math.hypot(x,y);
  // Restrict the optimization to unwarped northern longitudes and
  // the fully resolved DEM interior. No ice, islands or LOD blends.
  if(!(r>=.10&&r<=.35))return;
  const u=.5+Math.atan2(x,y)/TAU-demWindow[0];
  const ix=Math.floor((u-Math.floor(u))*21600-.5);
  const iy=Math.floor(((90-Carto.latitude(r))/180-demWindow[1])*10800-.5);
  const sx=shift?1200*shift[0]:0,sy=shift?1200*shift[1]:0;
  const interior=Math.min(ix-Math.max(0,sx),iy-Math.max(0,sy),
    1199-ix+Math.min(0,sx),1199-iy+Math.min(0,sy));
  if(!(interior>=165))return;
  // 60 cells/degree. Bound longitude by asin(distance/r) and latitude
  // by 226 deg per unit radius. Pad for interpolation and grid rounding.
  const cells=Math.max(.00068,.000173/r);
  // Above 32 km, most oblique rays have already left the 48 km disc
  // before they can hit land. Enlarge it only inside the same DEM window.
  // Even the largest disc stays north of the longitude warp (.36).
  const range=f.alt>32000/2e7&&f.alt<192000/2e7&&r<.348?
    Math.min(192000,Math.max(48000,16000*Math.floor((interior-149)/(16000*cells)))):48000;
  // Half-open rectangles of DEM samples. Each red byte is the height
  // at that post; the other channels hold its eastern/southern neighbours.
  function scan(x0,y0,x1,y1){
    let peak=0;
    for(let row=y0;row<y1;row++){
      const end=(row*1200+x1)*4;
      for(let p=(row*1200+x0)*4;p<end;p+=4)peak=Math.max(peak,highDEM[p]);
    }
    return peak;
  }
  for(let i=0;i<4;i++){
    const radius=Math.ceil(cells*(i===0?1000:i===1?3000:i===2?8000:range)+2.5);
    // Keep the entire footprint inside the fully blended window. The
    // far disc stays the same through many frames of a low approach.
    if(interior<radius+146)break;
    if(i===3&&cache){
      if(cache.dem!==highDEM)cache.blocks=null;
      else if(cache.x===ix&&cache.y===iy&&cache.radius===radius){
        ceilings[i]=cache.limit;
        break;
      }
    }
    const x0=ix-radius,y0=iy-radius,x1=ix+radius+1,y1=iy+radius+1;
    let peak;
    if(cache&&radius>=96){
      // Only large airborne queries share a second level. Cache complete
      // 16x16 blocks on first use (peak + 1, including 255). Read the
      // four fringes exactly, so no peak outside the square can enter it.
      const blocks=cache.blocks??=new Uint16Array(75*75);
      const l=(x0+15)&~15,t=(y0+15)&~15,r=x1&~15,b=y1&~15;
      peak=Math.max(scan(x0,y0,x1,t),scan(x0,b,x1,y1),scan(x0,t,l,b),scan(r,t,x1,b));
      for(let y=t;y<b;y+=16)for(let x=l;x<r;x+=16){
        const index=(y>>4)*75+(x>>4);
        if(!blocks[index])blocks[index]=scan(x,y,x+16,y+16)+1;
        peak=Math.max(peak,blocks[index]-1);
      }
    }else{
      peak=scan(x0,y0,x1,y1);
    }
    // Bilinear heights remain within the sample extrema. Keep a
    // conservative margin for grid reconstruction near the bound.
    ceilings[i]=peak*(1.016/255);
    if(i===3&&cache)Object.assign(cache,{dem:highDEM,x:ix,y:iy,radius,limit:ceilings[i]});
  }
  return range;
}

// The vertex shader reconstructs the eye from the tilted target. The ray
// cap bounds every visible hit, including grazing rays. Below .835 the
// chart projection is the identity. Leave room for float rounding.
function centralFootprint(v,excludePole=false){
  const {tx,ty,D}=v.flight;
  const reach=Math.abs(v.c*D)+Math.max(.065,9*D);
  const radius=Math.hypot(tx,ty);
  return radius+reach<.826&&(!excludePole||radius-reach>.063);
}

// Even when the far clip sphere reaches the rim, a downward view
// intersects the sea first. Bound the visible ground by the eye and the
// four sea-plane corners. Use the same off-axis lens as the vertex shader.
function innerFlight(v,canvas){
  return interiorRows(v,canvas,false)===canvas.height;
}

// Bound a strip of complete 16 px tile rows by the eye and the four sea
// hits. The projected strip is convex while every ray points down. A
// separating plane keeps its entire interior away from the polar insert,
// even when all four corners would individually miss the pole.
function interiorRows(v,canvas,excludePole){
  const {width,height}=canvas,f=v.flight;
  if(f.blend<=0||f.street||f.z<0||!(f.D>0))return 0;
  const radius=Math.hypot(f.tx,f.ty);
  const safe=(x,y)=>x*x+y*y<.826*.826&&(!excludePole||x*f.tx+y*f.ty>.063*radius);
  if(!safe(f.ex,f.ey))return 0;
  const projection={...v,r:v.r*f.ratio,flight:{...f,x0:f.x0*width/innerWidth,y0:f.y0*height/innerHeight}};
  function row(bottom){
    const y=height-bottom;
    const left=screenToDisk(projection,0,y,false,0);
    if(!left||!safe(...left))return false;
    const right=screenToDisk(projection,width,y,false,0);
    return right&&safe(...right);
  }
  if(!row(0))return 0;
  if(row(height))return height;
  let lo=0,hi=Math.ceil(height/16);
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(row(mid*16))lo=mid;
    else hi=mid;
  }
  // Don't split a pass for a small strip.
  return lo*16>=height*.25?lo*16:0;
}

// The basin mesh covers everything beyond r=1.006. Bound the aperture
// itself in projected coordinates. Centring a square on the lens instead
// can shade most of the viewport when the user looks at another cell.
function chartBounds(v,width,height){
  const [ox,oy,k,target]=Hive.lens(v),r=v.r;
  let left=width,top=height,right=0,bottom=0;
  for(const y of [-1.09,1.09])for(const z of [-.25,.25]){
    const w=1-(y*v.c+z*v.s-target)*r*k;
    if(w<=.04)return [0,0,width,height];
    const py=oy+(v.y-oy+r*(y*v.s-z*v.c))/w;
    left=Math.min(left,ox+(v.x-ox-r*1.09)/w);
    right=Math.max(right,ox+(v.x-ox+r*1.09)/w);
    top=Math.min(top,py);bottom=Math.max(bottom,py);
  }
  left=Math.max(0,Math.floor(left)-2);top=Math.max(0,Math.floor(top)-2);
  right=Math.min(width,Math.ceil(right)+2);bottom=Math.min(height,Math.ceil(bottom)+2);
  return [left,height-bottom,Math.max(0,right-left),Math.max(0,bottom-top)];
}

// Continuous orbit and perspective rays onto the map, surrounding continents and a continuous ice field.
async function createSurface(canvas, base, compact=false,starting=null,prepareCity=null) {
  const gl=mapContext(canvas);
  if (!gl) return null;
  // Query hardware limits before submitting any long-running shader jobs.
  const regionSize=basinRegionSize(gl);
  const linearGrid=!compact&&!!gl.getExtension('OES_texture_float_linear');
  const floatAir=!compact&&!!gl.getExtension('EXT_color_buffer_float');
  let splitAir=!compact;
  // Reserve a separate hit texture only when the hardware has a spare
  // sampler above the 16 used by terrain. Keep the integrated path on
  // low-memory devices, during context recovery and on smaller GPUs.
  const sharedMarch=floatAir&&navigator.deviceMemory>4&&gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)>16;
  // Query this before the first link. A late capability check can stall
  // even a driver with KHR_parallel_shader_compile.
  gl.getExtension('WEBGL_multi_draw');
  const shaders=createShaderBatch(gl);
  const earthPass=shaders.begin('earth'),{shader}=earthPass;
  const projectionGLSL=`
    // Keep motion and stills on the same grid. Some drivers round
    // filtered R8 samples back to an eight-bit value (80 m in this DEM).
    vec4 preciseGrid(highp sampler2D atlas,vec2 uv){
      vec2 n=vec2(textureSize(atlas,0));
      vec2 at=clamp(uv*n-.5,vec2(0.),n-1.);
      ivec2 ij=min(ivec2(at),ivec2(n)-2);
      vec2 f=at-vec2(ij);
      return mix(mix(texelFetch(atlas,ij,0),texelFetch(atlas,ij+ivec2(1,0),0),f.x),
                 mix(texelFetch(atlas,ij+ivec2(0,1),0),texelFetch(atlas,ij+ivec2(1),0),f.x),f.y);
    }
    vec2 diskUV(vec2 p,bool terrain){
      vec2 uv=vec2(dot(p,p)<1.e-16?.5:fract(atan(p.x,p.y)/TAU+.5),length(p));
      if(world.w>.5){
        #ifdef LINEAR_GRID
        vec2 st=(uv*vec2(2048.,1024.)+.5)/vec2(2050.,1025.);
        // The weather grid has only 361 rows. Let the sampler interpolate
        // latitude for each cloud probe, keeping terrain heights and colours
        // on the same full-precision path at every zoom.
        if(uv.y>=.36)uv.x+=(textureLod(projectionMap,st,0.).r-32768.)/129600.;
        if(!terrain){
          uv.y=textureLod(projectionMap,vec2(2049.5/2050.,st.y),0.).r/65535.;
          return uv;
        }
        // Hardware interpolation rounds the row fraction to 1/256 on
        // some GPUs. This is a visible terrace on a 20,000 km radius.
        float y=min(1024.,uv.y*1024.);
        ivec2 ij=ivec2(2049,min(1023,int(y)));
        float a=texelFetch(projectionMap,ij,0).r;
        float b=texelFetch(projectionMap,ij+ivec2(0,1),0).r;
        uv.y=mix(a,b,y-float(ij.y))/65535.;
        #else
        vec2 st=(uv*vec2(2048.,1024.)+.5)/vec2(2049.,1025.);
        vec4 data=preciseGrid(projectionMap,st);
        uv.x+=(dot(data.rg,vec2(65280.,255.))-32768.)/129600.;
        uv.y=dot(data.ba,vec2(65280.,255.))/65535.;
        #endif
      }
      return uv;
    }
    vec2 diskUV(vec2 p){return diskUV(p,false);}
  `;
  const vertex=`#version 300 es
    ${linearGrid?'#define LINEAR_GRID':''}
    uniform highp sampler2D projectionMap;
    uniform vec4 world, sun, camera, eye, view;
    uniform vec2 centerPx;
    uniform vec4 catalog;
    flat out highp vec3 eyeOrigin;
    out highp vec3 eyeRay;
    const float PI=3.14159265, TAU=6.28318531;
    flat out highp vec3 eyeSun;
    ${projectionGLSL}
    ${solarGLSL}
    uniform highp sampler2D ridgeMap;
    uniform vec4 groundFrame;
    flat out highp float eyeRipple;
    ${groundHeightGLSL}
    void main() {
      // The sun direction and the ground height at the eye are constant across the frame.
      eyeSun=flightSun(camera.xy);
      eyeRipple=groundFrame.w>0.?groundRipple(groundFrame.xy):0.;
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position=vec4(2.0*p-1.0,0.,1.);
      // Pinhole rays are affine across this triangle. Normalize after interpolation.
      vec2 along=vec2(sin(eye.z),cos(eye.z));
      eyeOrigin=vec3(camera.xy+along*eye.y*camera.w,camera.z+eye.x*camera.w);
      vec2 pixel=(vec2(p.x/catalog.x,(1.-p.y)*view.w)-centerPx)/(view.z*world.x*camera.w);
      eyeRay=vec3(vec2(along.y,-along.x)*pixel.x+along*(eye.x*pixel.y-eye.y),-eye.x-eye.y*pixel.y);
    }`;
  const fragment=`#version 300 es
    ${linearGrid?'#define LINEAR_GRID':''}
    precision highp float;
    uniform sampler2D dayMap, lightMap, urbanMap, landMap, realms, iceMap, overview, mosaic;
    uniform highp sampler2D projectionMap;
    uniform vec4 camera, terrainLens, patchInfo, catalog;
    #ifdef SURVEY_PASS
      // At map scale <= 4, relief, local haze and cloud volume are zero.
      // Let the driver remove unreachable terrain and raymarch branches.
      #define frustum vec4(0.,0.,0.,terrainLens.w)
    #else
      #define frustum terrainLens
    #endif
    uniform vec2 centerPx;
    uniform vec4 solarFoot;
    flat in highp float eyeRipple;
    flat in highp vec3 eyeSun;
    flat in highp vec3 eyeOrigin;
    in highp vec3 eyeRay;
    #ifdef SURVEY_RAY
    // 0: chart, 1: chart with terrain hits, 2: outer sector before air.
    uniform int surveyMode;
    #else
    const int surveyMode=0;
    #endif
    #if defined(READ_MARCH) || defined(SURVEY_RAY)
    uniform highp sampler2D cameraRay;
    #endif
    uniform int terrainSteps;
    uniform vec3 terrainMarch;
    uniform highp sampler2D closeHeight, ridgeMap, hiveMap;
    #ifndef AIR_RESOLVE
    ${terrainMaterials}
    ${waterGLSL}
    #endif
    const float HIVE=${Hive.span};
    uniform vec4 demOrigin;
    uniform vec2 demShift;
    uniform vec4 demCeilings;
    uniform float demReach;
    uniform vec4 urbanFrame;
    uniform vec4 world;
    uniform vec4 view, eye, sun, material, air, moonlight;
    #if !defined(AIR_RESOLVE) && !defined(GROUND_PASS)
    ${pointLightGLSL}
    uniform vec4 homeSources[8];
    uniform float homeStrength;
    #endif
    layout(location=0) out vec4 color;
    #if defined(AIR_SOURCE) && defined(PACKED_AIR)
      layout(location=1) out highp uint hitDistance;
    #elif defined(AIR_SOURCE)
      layout(location=1) out float hitDistance;
    #endif
    #ifdef AIR_RESOLVE
      uniform highp sampler2D rawColor;
      #ifdef PACKED_AIR
        uniform highp usampler2D rawDistance;
      #else
        uniform highp sampler2D rawDistance;
      #endif
    #endif
    const float PI=3.14159265, TAU=6.28318531;
    float sat(float x){return clamp(x,0.,1.);}
    // The existing 3D noise holds four independent octaves. Oblique
    // slices avoid a visible 32-cell repeat on either world axis.
    uniform highp sampler3D vaporNoise;
    float noise(vec2 p) {
      return textureLod(vaporNoise,vec3(p,dot(p,vec2(.31,-.27))+.37)/32.,1.).a;
    }
    float fbm(vec2 p){
      vec4 value=textureLod(vaporNoise,vec3(p,dot(p,vec2(-.21,.38))+.73)*.25,1.);
      return dot(value,vec4(.52,.27,.14,.07));
    }
    #if !defined(AIR_RESOLVE) && !defined(SURVEY_PASS)
    // The address and bend frequencies match cityPlan. Approximate the
    // inverse of its junction warp; lots smaller than a pixel merge into
    // the mean roof colour before the street meshes take over.
    uniform vec4 blocks[5];
    ${roofPaletteGLSL}
    float blockValue(highp ivec2 id,highp uint salt){
      highp uint h=(uint(id.x)&262143u)*374761393u^uint(id.y)*668265263u^salt*135631u;
      h=(h^(h>>13u))*1274126177u;
      return float(h^(h>>16u))/4294967296.;
    }
    vec3 cityBlocks(vec3 tint,vec2 ray,float pixel,vec2 point){
      vec2 p=ray+blocks[2].xy;
      vec2 q=mat2(blocks[0])*ray+blocks[1].xy;
      q+=blocks[3].xy*p.x*p.x+blocks[3].zw*p.y*p.y+blocks[4].xy*p.x*p.y;
      float bend=(q.x+mod(blocks[1].z,128.))*(PI/64.);
      float phase=blocks[2].z+q.y*.01;
      float y=q.y-.70*sin(6.*bend)-.28*sin(9.*bend+45.*phase)-.06;
      phase=blocks[2].z+y*.01;
      float x=q.x-.52*sin(37.*phase)-.33*sin(63.*phase+bend)-.065;
      bend+=(x-q.x)*(PI/64.);
      y=q.y-.70*sin(6.*bend)-.28*sin(9.*bend+45.*phase)-.06;
      vec2 grid=vec2(x,y);
      highp ivec2 id=ivec2(floor(grid))+ivec2(blocks[1].zw);
      id.x&=262143;
      float mass=blockValue(id>>2,7u);
      float lot=blockValue(id,12u);
      vec2 block=fract(grid);
      // Use the parcel latitude, as in cityPlan. Using the camera
      // latitude changes every roof at once across a lot-count threshold.
      float span=(40075016.69/16384.)/cosh(PI*(1.-(float(id.y)+.5)/147456.));
      vec2 width=span/vec2(16.,18.);
      vec2 aa=clamp(pixel/width*.58,vec2(.016),vec2(.48));
      vec2 side=min(block,1.-block);
      vec2 broad=1.-step(.5,mod(floor(grid+.5)+blocks[1].zw,4.));
      vec2 line=(2.85+2.65*broad)/width;
      vec2 road=1.-smoothstep(line-aa,line+aa,side);
      float park=1.-step(.108,lot);
      float industry=(1.-park)*(1.-step(.12,mass));
      float columns=clamp(floor(width.x/mix(29.,38.,step(.65,mass))),1.,3.);
      vec2 count=mix(vec2(columns,1.+step(56.,width.y)),vec2(1.),industry);
      // cityPlan subdivides only the buildable rectangle. Dividing the
      // entire block shifted the end lots onto sidewalks during a descent.
      vec2 setback=min(vec2(.29),9.5/width);
      vec2 units=count/(1.-2.*setback);
      vec2 filterSize=aa*units;
      // Crown cover spans property lines. Sample it in ground metres,
      // independent of the street grid and the visible tile window.
      float canopy=noise(point*361000.);
      vec3 garden=vec3(.218,.294,.165)*(.6+.84*canopy);
      float shade=smoothstep(.185,.683,canopy);
      vec3 yard=mix(vec3(.49,.47,.421),garden,shade*(1.-.46*industry));
      float sharp=1.-smoothstep(.16,.59,max(filterSize.x,filterSize.y));
      // Once individual lots are smaller than a pixel, integrate their
      // roof colour and missing-lot probability over the block.
      vec3 parcel=mix(yard,vec3(.504,.489,.458),.32+.14*industry);
      if(sharp>0.&&park==0.){
        vec2 local=(block-setback)*units;
        vec2 index=clamp(floor(local),vec2(0.),count-1.);
        highp uint address=uint(dot(index,vec2(2.,1.)));
        float n=blockValue(id,21u+address);
        vec2 unit=local-index;
        // The overview estimates business density from the district mass.
        // Match lot insets, depth and the street-facing side of each row.
        float business=step(.65,mass);
        float inset=mix(.09,.035,business)+.09*blockValue(id,31u+address);
        float depth=mix(.51+.21*business+.21*blockValue(id,41u+address),.9,industry);
        vec2 limit=vec2(.5-inset,.5*depth);
        vec2 center=vec2(.5,mix(limit.y,1.-limit.y,index.y));
        vec2 cover=1.-smoothstep(limit-filterSize,limit+filterSize,abs(unit-center));
        float finish=blockValue(id,51u+address)*mix(1.,.45,industry);
        // Flat roofs use the 1+covering seed in cityMesh. Only a
        // pitched roof has a ridge and courses of slate, zinc or clay.
        float cap=1.+finish;
        vec3 roof=slabColor(cap,slabFinish(cap,fract(cap*17.73)));
        if(industry==0.&&business==0.&&n>.29){
          float slope=1.-smoothstep(center.y-filterSize.y,center.y+filterSize.y,unit.y);
          roof=roofFinish(.1+.85*finish)+sharp*(.15*(slope-.5)+.063*(unit.x-.5));
        }
        vec3 resolved=mix(yard,roof,cover.x*cover.y*(count.x>1.?step(.07,n):1.));
        resolved*=1.-.39*(1.-cover.x*cover.y)*smoothstep(.42,.81,unit.y);
        parcel=mix(parcel,resolved,sharp);
      }
      parcel=mix(parcel,garden,park);
      float asphalt=max(road.x,road.y);
      float avenue=max(broad.x*road.x,broad.y*road.y);
      vec3 town=mix(parcel,vec3(.333,.344,.352),asphalt)+.058*avenue;
      town=mix(town,garden,smoothstep(.55,.78,canopy)*(.65-.32*asphalt));
      return mix(tint,town,1.-smoothstep(.24,.90,pixel/width.y));
    }
    const vec3 riverTint=vec3(.076,.199,.247);
    vec2 districtMask(vec2 point,float px){
      if(urbanFrame.w<=0.)return vec2(0.);
      vec2 uv=(point-urbanFrame.xy)*urbanFrame.z+.5;
      float edge=max(abs(uv.x-.5),abs(uv.y-.5));
      if(edge>=.5)return vec2(0.);
      vec2 mask=textureLod(urbanMap,uv,clamp(log2(768.*urbanFrame.z/max(px,1.)),0.,6.)).rg;
      return mask*urbanFrame.w*(1.-smoothstep(.38,.5,edge));
    }
    vec3 settlement(vec3 base,vec2 point,float px,float area,vec2 ray){
      if(area<=.001)return base;
      float pixel=20000000./max(px,1.);
      vec2 p=point*23500.;
      float density=.52*fbm(p)+.48*noise(mat2(3.77,-2.14,2.14,3.77)*p);
      vec3 urban=mix(vec3(.245,.296,.238),vec3(.474,.437,.405),density);
      if(blocks[2].w>0.&&pixel<blocks[2].w*.051)
        urban=cityBlocks(urban,ray,pixel,point);
      urban*=.88+.20*noise(point*218000.);
      return mix(base,urban,area*(.45+.40*smoothstep(.22,.74,density)));
    }
    #endif
    ${projectionGLSL}
    vec2 polar(vec2 plane){
      float a=eye.z;
      return diskUV(mat2(cos(a),-sin(a),sin(a),cos(a))*plane);
    }
    #ifndef AIR_RESOLVE
    float demWeight(vec2 st){
      vec2 edge=min(st-max(demShift,0.),1.-st+min(demShift,0.));
      return demOrigin.w*smoothstep(.01,.12,min(edge.x,edge.y));
    }
    // Per-fragment scratch for the last full-weight DEM lookup. A
    // negative coordinate marks a coarse sample or a blended border.
    vec2 marchCell;
    vec4 marchHeights;
    float gridHeight(vec4 h,vec2 t){
      return mix(mix(h.r,h.g,t.x),mix(h.b,h.a,t.x),t.y);
    }
    float fineHeight(vec2 st){
      // Fetch the four heights together and interpolate in high precision.
      vec2 at=clamp(st*1200.-.5,vec2(0.),vec2(1199.));
      ivec2 ij=min(ivec2(at),ivec2(1198));
      vec2 t=at-vec2(ij);
      vec4 c=texelFetch(closeHeight,ij,0);
      marchCell=at;
      marchHeights=c;
      return gridHeight(c,t);
    }
    // Same quadratic reconstruction as CityCoast.shore. Positive offshore,
    // in approximate metres. Keep the polar insert and both ice belts intact.
    ${coastGLSL}
    vec2 shoreline(vec2 uv,float radius,vec2 offsetM,out vec2 inland){
      inland=vec2(0.);
      if(demOrigin.z<1.5||radius<=.062||radius>=.827)return vec2(0.);
      vec2 st=uv-demOrigin.xy;
      st=vec2(fract(st.x)*18.,st.y*9.);
      float weight=demWeight(st)*
        smoothstep(.062,.074,radius)*(1.-smoothstep(.811,.827,radius));
      if(weight<=0.)return vec2(0.);
      vec2 pos=st*1200.-coastAxes[2];
      if(coastAxes[2].x>0.){
        float distanceM=length(offsetM);
        if(distanceM<5000.)pos=mix(coastLocal(offsetM),pos,smoothstep(1000.,5000.,distanceM));
      }
      float dry=coastCoverage(pos,inland);
      return vec2((.5-dry)*1570.,weight);
    }
    vec2 shoreline(vec2 uv,float radius,vec2 offsetM){
      vec2 inland;
      return shoreline(uv,radius,offsetM,inland);
    }
    ${rimGLSL}
    vec4 plateAt(vec2 xy){
      #ifdef GROUND_PASS
        // The close pass works with physical metre offsets up to this lookup.
        xy=chartPoint(xy,1.);
      #endif
      vec2 st=(patchInfo.xy+xy*patchInfo.z)*patchInfo.w;
      vec4 c=textureLod(mosaic,st,0.);
      vec2 edge=min(st,1.-st);
      float fade=smoothstep(.002,.105,min(edge.x,edge.y));
      vec3 back=textureLod(overview,.5+xy*(${OUTER_RATIO}/4.),0.).rgb;
      // At approach distance the mobile mosaic can be coarser than the
      // resident plate. Do not blur the named archipelagos when it arrives.
      float samples=float(textureSize(overview,0).x)*(${OUTER_RATIO}/4.);
      fade*=smoothstep(.88,1.42,patchInfo.z/samples);
      return vec4(mix(back,c.rgb/max(c.a,1./255.),fade*c.a),1.);
    }
    #endif
    ${weatherGLSL}
    ${skyVolumeGLSL}
    #ifndef AIR_RESOLVE
    // A lens profile on the physical disk. The radial latitude belongs
    // to the chart, but the bearing must stay smooth over stretched oceans.
    vec3 domeNormal(vec2 xy,vec2 uv){
      vec2 axis=dot(xy,xy)>1.e-16?normalize(xy):vec2(0.,1.);
      float lat=(.5-clamp(uv.y,0.,1.))*PI;
      return vec3(lightMeridian(axis,uv)*cos(lat),sin(lat));
    }
    float solarAltitude(vec3 n){
      return dot(n,vec3(solarFoot.zw,sun.y));
    }
    float penumbra(float altitude){
      return smoothstep(-${twilightWidth},${twilightWidth},altitude);
    }
    float lunarFill(vec3 n){
      float altitude=dot(n,moonlight.xyz);
      return moonlight.w*penumbra(altitude)*sqrt(max(0.,altitude));
    }
    vec3 nightSurface(vec3 surface,vec3 n){
      vec3 ambient=vec3(.037,.059,.099)+surface*vec3(.31,.41,.54);
      return ambient+lunarFill(n)*(vec3(.028,.045,.065)+.17*surface);
    }
    vec2 foldUV(vec2 p){return abs(fract(.5*p)*2.-1.);}
    ${glacierGLSL}
    #if !defined(SURVEY_PASS) || defined(SURVEY_RAY)
    // Trace only the height range intersected by the ray. The cloud integral
    // terminates at the first ground hit, including on the far side of a ridge.
    float hills(vec2 xy){
      vec2 p=xy*world.x;
      if(dot(p,p)>.653){
        vec4 shore=textureLod(overview,.5+.25*p,0.);
        float land=smoothstep(.04,.31,shore.r-.37*shore.b);
        return land*shore.a*terrainLens.x*(.10+.28*textureLod(ridgeMap,xy*32.,0.).r);
      }
      float relief=textureLod(realms,.5+.5*p,0.).r;
      return relief*terrainLens.x*(.55+.45*textureLod(ridgeMap,xy*32.,0.).r);
    }
    #endif
    #ifndef SURVEY_PASS
    float chartHeightAt(vec2 xy){
      #ifndef PLAIN_TERRAIN
      float d2=dot(xy,xy);
      if(d2>=.7569){
        float d=sqrt(d2),r=d*world.x;
        float outerHeight=d<=shelfOuter||world.x>.9||r>=1.82?0.:hills(xy);
        bool second=world.x<.9&&r>.455&&r<.57;
        if(!second&&d>=shelfEnd)return outerHeight;
        // A single ice lookup site keeps four texture reads out of each
        // duplicated branch when the driver inlines the height function.
        vec3 shelf=second?secondShelf(xy*world.x):vec3(xy,d);
        float ice=glacierHeight(shelf.xy)*frustum.x;
        return d<=shelfOuter?ice:mix(outerHeight,ice,beltWeight(shelf.z));
      }
      #endif
      vec2 uv=diskUV(xy,true);
      float h=0.,w=0.;
      if(demOrigin.z>.5){
        vec2 st=uv-demOrigin.xy;
        st=vec2(fract(st.x)*18.,st.y*9.);
        w=demWeight(st);
        if(w>0.)h=fineHeight(st);
      }
      #ifndef PLAIN_TERRAIN
      if(d2<.003844||d2>.683929)marchCell=vec2(-1.);
      #endif
      if(w<1.){
        marchCell=vec2(-1.);
        h=mix(textureLod(heightMap,vec3(uv,0.),0.).r,h,w);
      }
      #ifndef PLAIN_TERRAIN
      if(d2<.003844){
        float island=textureLod(ridgeMap,.5+xy*8.,0.).g;
        if(island>0.)return max(h,island*(.84+.23*textureLod(ridgeMap,xy*32.,0.).r))*frustum.x;
      }
      if(d2>.683929)h*=1.-smoothstep(.827,.85,sqrt(d2));
      #endif
      // The camera and picking sample this same elevation. Keep generated
      // rock detail in the material so zoom cannot displace the peaks.
      return h*frustum.x;
    }
    float heightAt(vec2 xy){
      #ifdef PLAIN_TERRAIN
      return chartHeightAt(xy);
      #else
      return chartHeightAt(chartPoint(xy,1.));
      #endif
    }
    #endif
    #ifdef GROUND_PASS
    ${wakeGLSL}
    ${shoreGLSL}
    #endif
    #endif
    ${groundGLSL}
    #ifndef AIR_RESOLVE
    #ifndef SURVEY_PASS
    // A grazing step can straddle a narrow ridge. Test the entry into
    // the last bilinear cell using the four heights already in hand.
    float ridgeCrossing(vec2 prev,float z,float slope,float left,float right){
      vec2 src=floor(prev),dst=floor(marchCell);
      vec2 cells=abs(dst-src);
      if(cells.x+cells.y==0.)return right;
      vec2 span=marchCell-prev;
      vec2 reciprocal=1./max(abs(span),vec2(1.e-7));
      vec2 d=prev-dst;
      vec2 fraction=abs(clamp(d,0.,1.)-d)*reciprocal;
      float u=max(fraction.x,fraction.y);
      float entry=mix(left,right,u);
      float h=gridHeight(marchHeights,clamp(d+span*u,0.,1.));
      float hit=z+slope*entry<=h*frustum.x?entry:right;
      // When crossing more than one edge, also check the first exit.
      // No new geographic projection is needed for either edge.
      if(cells.x+cells.y>1.){
        vec2 edge=step(vec2(0.),span)-fract(prev);
        vec2 exitUV=mix(vec2(1.),abs(edge)*reciprocal,greaterThan(cells,vec2(0.)));
        float v=min(exitUV.x,exitUV.y);
        float t=mix(left,right,v);
        vec4 heights=texelFetch(closeHeight,ivec2(src),0);
        h=gridHeight(heights,clamp(fract(prev)+span*v,0.,1.));
        if(t>left&&z+slope*t<=h*frustum.x)hit=t;
      }
      return hit;
    }
    #endif
    float traceHeight(vec3 ro,vec3 rd,float cap){
      float sea=rd.z<-.00001?-ro.z/rd.z:1e5;
      #ifdef SURVEY_PASS
      return min(cap,sea);
      #else
      if(frustum.x<1.e-8)return min(cap,sea);
      // Over level water the local height equation is exactly the sea
      // plane for the first 220 metres. No marching or bisection needed.
      if(groundFrame.w==1.&&sea*METRES<=220.&&ro.z*METRES==groundFrame.z&&
         all(equal(groundDetail.xy,vec2(0.))))return sea;
      float roof=frustum.x*1.04;
      if(rd.z>=0.&&ro.z>roof)return cap;
      float first=rd.z<-.00001&&ro.z>roof+.00015?max(0.,(roof+.00015-ro.z)/rd.z):0.;
      float last=min(cap,sea);
      if(first>=last)return last;
      // March in world distance. Tying the sampling interval to the
      // intersection with sea level produces false terraces at low angles.
      float left=first;
      float start=max(0.,first-.00015);
      float stride=terrainMarch.x,growth=terrainMarch.y;
      float ripple=0.,strength=0.,clearance=0.,farClear=0.;
      if(groundFrame.w>0.){
        float eyeLevel=ro.z*METRES-groundFrame.z;
        strength=smoothstep(.15,7.,eyeLevel)*(.74+min(3.,length(groundDetail.xy)*14.));
        if(strength>0.)ripple=eyeRipple;
        if(groundFrame.w==1.){
          // In the first 220 m rayGap uses the local plane exclusively.
          // A sample of the three normalized bands cannot rise more than
          // (11 + 1.9 + .24) * .52. Skip only provably empty probes and
          // leave the march and its bracket on the same sampling lattice.
          float margin=groundFrame.z-strength*(6.84-ripple)-.01;
          float approach=dot(groundDetail.xy,rd.xy)-rd.z;
          clearance=clamp(margin/max(.00001,approach),0.,220.)/METRES;
        }
        stride=mix(stride,clamp(.127*groundFrame.z,.14,348.)/METRES,groundFrame.w);
        float localGrowth=mix(1.196,1.126,smoothstep(120.,240.,groundFrame.z));
        growth=mix(growth,localGrowth,groundFrame.w);
      }
      // Each bound covers a full disc about the eye. Stop skipping as
      // soon as either surface in the local blend could reach the ray.
      if(demCeilings.z>0.){
        vec3 drop=(ro.z-2./METRES)-frustum.x*demCeilings.xyz;
        vec3 safe=min(vec3(1000.,3000.,8000.)/METRES,drop/max(.00001,-rd.z));
        float clearTo=max(safe.x,max(safe.y,safe.z));
        // Keep the full interval before a possible ridge crossing.
        if(demCeilings.w>0.&&rd.z<0.)
          farClear=min(demReach/METRES,(ro.z-2./METRES-frustum.x*demCeilings.w)/max(.00001,-rd.z));
        if(groundFrame.w>0.){
          float margin=groundFrame.z-strength*(6.84-ripple)-.03;
          float localSafe=margin/max(.00001,dot(groundDetail.xy,rd.xy)-rd.z);
          if(localSafe<1650.){
            clearTo=min(clearTo,localSafe/METRES);
            farClear=min(farClear,localSafe/METRES);
          }
        }
        clearance=max(clearance,clearTo);
      }
      // Share a single height query between the march and bisection. This
      // also avoids expanding the projection and ice code at each call site.
      float at=start,right=last;
      // A third of a motion pixel is enough when the frame budget is
      // tight. Keep the finer intersection for still views and streets.
      float tolerance=(groundFrame.w==0.?terrainMarch.z:.10)/max(1.,view.z*world.x*camera.w);
      // A rising ray that clears the global ceiling by 48 km can leave
      // earlier once it clears the entire local disc and the ground blend.
      float escape=1.13*frustum.x;
      if(demCeilings.w>0.&&rd.z>0.&&ro.z+rd.z*(48000./METRES)>escape+2./METRES)
        escape=frustum.x*demCeilings.w+2./METRES;
      vec2 previousCell=vec2(-1.);
      int remaining=0;
      for(int i=0;i<terrainSteps+10;i++){
        if(remaining==0){
          if(i>=terrainSteps)break;
          at+=stride;
          stride*=growth;
          if(at<=first)continue;
          at=min(at,last);
          // Finish the interval that crosses the ceiling. A ridge can
          // still intersect its near edge even when the end is clear.
          if(rd.z>0.&&ro.z+rd.z*left>escape&&
             (groundFrame.w==0.||left*METRES>=1650.))return cap;
          // Retain the sample before the outer boundary. Its DEM cell
          // is the starting point for the next exact ridge test.
          if((at<clearance||at+stride<farClear)&&at<last){left=at;continue;}
        }else at=(left+right)*.5;
        marchCell=vec2(-1.);
        // Refinement needs only the sign, never the previous DEM cell.
        // Preserve the bisection lattice but skip queries above the bound.
        float gap=remaining>0&&at<max(clearance,farClear)?1.:rayGap(ro,rd,at,ripple,strength);
        if(remaining==0&&demOrigin.w==1.&&at*METRES>=1650.&&at*METRES<=48000.){
          if(gap>0.&&previousCell.x>=0.&&marchCell.x>=0.){
            float hit=ridgeCrossing(previousCell,ro.z,rd.z,left,at);
            if(hit>left&&hit<at){at=hit;gap=-1.;}
          }
          previousCell=marchCell;
        }
        // An exact hit on the sea plane needs no height refinement.
        if(remaining==0&&at==last&&last==sea&&gap==0.)return last;
        bool hit=gap<=0.;
        if(hit)right=at;
        else left=at;
        if(remaining>0){
          remaining--;
          if(remaining==0||right-left<=left*tolerance)return right;
        }else if(hit)remaining=groundFrame.w>0.?10:6;
        else if(at>=last)break;
      }
      return last;
      #endif
    }
    #endif
    #ifndef AIR_SOURCE
    vec3 aerial(vec3 rgb,vec3 ro,vec3 rd,float along,float amount,bool sky){
      vec3 solar=eyeSun;
      float day=mix(1.,smoothstep(-.19,.17,solar.z),sun.w);
      float horizon=1.-exp(-max(0.,rd.z)*6.);
      vec3 haze=mix(vec3(.026,.075,.16),vec3(.76,.863,.92),day);
      vec3 zenith=mix(vec3(.003,.012,.05),vec3(.078,.30,.57),day);
      float beam=max(0.,dot(rd,solar));
      haze+=vec3(.21,.125,.061)*day*pow(beam,6.);
      vec3 skyCol=mix(haze,zenith,horizon)+day*vec3(1.,.86,.57)*pow(beam,1150.);
      if(sky&&catalog.z>0.){
        vec2 st=gl_FragCoord.xy*catalog.xy;
        vec4 stars=textureLod(realms,vec2(st.x,1.-st.y),0.);
        skyCol=mix(skyCol*(1.-catalog.w),stars.rgb,stars.a*catalog.z);
      }
      float travel=max(0.,along-camera.w*.73);
      float mist=1.-exp(-travel*(47.+56.*world.y));
      mist=max(mist,groundFrame.w*(1.-exp(-travel*(340.+300.*world.y))));
      mist=max(mist,groundFrame.w*.29*(1.-smoothstep(40.,950.,groundFrame.z))*(1.-exp(-along*22000.)));
      // Fade distant grazing intersections before the sampling footprint
      // exceeds the width of the ridges. At nadir keep the atlas clear.
      float horizonFog=1.-smoothstep(.04,.145,abs(rd.z));
      mist=max(mist,horizonFog*smoothstep(.003,.008,along));
      mist*=1.-smoothstep(.48,.92,-rd.z);
      vec3 surface=sky?skyCol:mix(rgb,haze,mist*frustum.y);
      // Haze hides the distant horizon, not the vapour in front of it.
      float seam=1.-smoothstep(.003,.095,abs(rd.z));
      surface=mix(surface,haze,seam*frustum.y*smoothstep(.003,.009,along));
      #ifndef SURVEY_PASS
      if(frustum.z>.0)surface=mix(surface,volumeFlight(ro,rd,along,surface,amount,sky),frustum.z);
      #endif
      return surface;
    }

    #endif
    #if !defined(AIR_RESOLVE) && !defined(GROUND_PASS)
    ${caveMistGLSL}
    ${offshoreGLSL}
    vec3 iceWorlds(vec2 p,float r){
      vec2 xy=p/world.x;
      vec2 uv=.5+p/(2.*HIVE);
      float lod=max(0.,log2(float(textureSize(hiveMap,0).x)*.5/(HIVE*view.z))-.18);
      if(r>9.27)return caveMist(ridgeMap,p,air.x,world.y)*material.z;
      vec3 terrain=textureLod(hiveMap,uv,lod).rgb;
      // A dedicated geometry pass covers the ice, water and weather.
      // Only a thin seam around the chart can expose this underlay.
      return mix(terrain,caveMist(ridgeMap,p,air.x,world.y),smoothstep(8.9,9.27,r))*material.z;
    }
    vec3 shelfHaze(vec2 p){
      float cloud=fbm(p*5.)+.16*noise(p*25.);
      return mix(vec3(.015,.048,.095),vec3(.14,.265,.391),cloud)*material.z;
    }
    vec3 beyond(vec2 p,vec2 physical,vec2 q,float r,vec3 direction,float footprint){
      // Only a shared sector needs the flight's actual relief and cloud
      // blend. A stand-alone survey still uses the flat chart profile.
      vec4 outerLens=surveyMode==2?terrainLens:frustum;
      float a=eye.z,s=eye.x;
      // The coast replaces the circular source sheet before lighting.
      // Keep terrain detail, cloud sampling and the cyclone at one call
      // site: drivers that inline both branches otherwise double this pass.
      float apron=smoothstep(${Hive.ringBlend.start},${Hive.ringBlend.end},r);
      bool outer=world.x<.9;
      bool refine=outer&&air.w>.5&&patchInfo.w>0.&&apron<1.;
      vec4 bay=outer&&(!refine||apron>0.)?textureLod(overview,.5+.25*p,0.):vec4(0.);
      if(outer&&apron==1.&&bay.a==0.&&frustum.w==1.)return iceWorlds(p,r);
      if(outer&&r>.96&&r<1.82&&bay.a>0.&&frustum.w<1.&&(bay.r<.20||bay.a<1.)){
        // On approach the detailed basin mesh fades to the chart. Break
        // up its exposed snowy lip, keeping the underlying land registered.
        float px=max(1.,footprint);
        float longWave=textureLod(ridgeMap,mat2(.042,.026,-.036,.066)*p,max(0.,log2(39./px))).r;
        float plate=textureLod(ridgeMap,p.yx*.24+.043*longWave,max(0.,log2(123./px))).r;
        float chips=icePlate(p*.79,px/.79);
        float drift=.103*(longWave-.5)+.058*(plate-.5)+.021*(chips-.5);
        float blend=(1.-frustum.w)*smoothstep(.96,1.04,r);
        if(bay.r<.20){
          vec4 apronIce=textureLod(overview,.5+.25*p*(1.+drift/r),0.);
          float snow=smoothstep(.36,.65,apronIce.r)*smoothstep(.015,.085,apronIce.b-apronIce.r);
          float water=(1.-smoothstep(.085,.20,bay.r))*smoothstep(.02,.08,bay.b-bay.r);
          vec3 floe=mix(vec3(.24,.50,.66),vec3(.86,.95,.98),.59*plate+.41*chips);
          bay.rgb=mix(bay.rgb,floe,blend*water*snow*apronIce.a);
        }
        // Feather the open edge into the mist, never cut the solid seam.
        float edge=smoothstep(.0,.75,bay.a)*(1.-smoothstep(.75,1.,bay.a));
        bay.a=clamp(bay.a+edge*blend*drift*9.,0.,1.);
      }
      float light=mix(.82+.17*p.x-.09*p.y,1.,homeStrength);
      vec3 col=bay.rgb;
      if(outer&&r<1.82&&(apron<1.||bay.a>0.)){
        // Relief carries elevation and a land mask only. Low detail
        // and frames awaiting a mosaic all keep the same coast and islands.
        vec4 mask=texture(realms,.5+.5*p);
        vec3 primary=normalize(vec3(-.65,-.45,.61)),secondary=primary;
        vec2 weights=vec2(1.,0.);
        if(homeStrength>0.){
          // The change of cap is inside opaque ice. The coastline and
          // waves use the same local ray directions as the direct light.
          int k=r<233./448.?4:0;
          vec2 pos=physical*world.x;
          primary=emitterDirection(homeSources[k],pos);
          secondary=emitterDirection(homeSources[k+1],pos);
          vec3 cap=vec3(0.,0.,1.55/(k==0?1.12:233./448.));
          weights=sunWeights(pos,homeSources[k],homeSources[k+1],cap);
        }
        if(refine){
          vec2 xy=p/world.x;
          vec4 plate=plateAt(xy);
          vec3 coast=plate.rgb;
          float edge=coast.g-plateAt(xy-vec2(1.)/patchInfo.z).g;
          coast*=clamp(1.0+edge*(material.w-1.)*.6,.7,1.3);
      #ifdef TRANSIT_PASS
          coast*=1.+.25*frustum.y*(fbm(xy*8300.)-.5);
      #elif !defined(SURVEY_PASS) || defined(SURVEY_RAY)
          if(outerLens.y>.001){
            vec2 dx=vec2(.000043,0.);
            vec4 h=vec4(0.);
            vec2 offsets[4]=vec2[4](-dx,dx,-dx.yx,dx.yx);
            for(int i=0;i<min(4,terrainSteps);++i)h[i]=hills(xy+offsets[i]);
            vec3 N=normalize(vec3(h.x-h.y,h.z-h.w,2.*dx.x));
            float grain=fbm(xy*8300.+2.*fbm(xy*540.))-.5;
            float scree=textureLod(ridgeMap,xy*271.+grain*.014,0.).r-.5;
            float strata=textureLod(iceMap,foldUV(xy*vec2(14.,19.)+.023*grain),0.).r;
            float grit=noise(xy*185000.)-.5;
            vec3 rays=primary*weights.x+secondary*weights.y;
            float light=dot(N,rays)-rays.z;
            float steep=smoothstep(.1,.55,1.-N.z+.13*scree);
            float mountain=smoothstep(.38,.86,mask.r);
            float snow=smoothstep(.52,.77,mask.r-.33*steep+.39*scree+.24*grain+.3*(strata-.6));
            vec3 rock=vec3(.29,.27,.255)*(.52+.69*strata+.43*scree);
            vec3 alpine=mix(rock,vec3(.73,.81,.875)*(.63+.51*strata),snow);
            vec3 land=mix(coast,alpine,max(.89*mountain,steep*.68));
            float shade=clamp(1.+.81*light+.48*grain+.32*scree+.146*grit,.26,1.68);
            vec3 sea=coast*(1.+.11*grain+.11*scree+.07*grit);
            coast=mix(coast,mix(sea,land*shade,mask.a),outerLens.y);
          }
      #endif
          col=mix(coast,bay.rgb,apron);
        }
        float terrainMask=smoothstep(.055,.25,bay.r-.24*bay.b);
        mask.ra=mix(mask.ra,vec2(bay.r*terrainMask,terrainMask),apron);
        float dry=max(mask.a,smoothstep(.102,.38,col.r)*(1.-smoothstep(.085,.29,col.b-col.r)));
        // Beyond the rim plate the terrain mask contains no shelf. Let
        // the image's own coast govern the transition into the polar cap.
        dry=max(dry,smoothstep(.78,.91,r)*smoothstep(.14,.46,col.r));
      #ifdef TRANSIT_PASS
        col*=1.+.21*swatch(p*25.,4.,footprint/25.);
      #else
        float density=footprint;
        if(density>95.){
          vec3 terrain=col;
          if(dry>.001)terrain=landDetail(col,p*3.1,density/3.1,mask.r,.28*mask.r,material.w);
          if(dry<.999)col=seaDetail(col,p*2.7,density/2.7,swell.x,swell.y);
          col=mix(col,terrain,dry);
        }
      #endif
        if(dry<.999){
          float beam=weights.x*offshoreLobe(direction,primary);
          if(weights.y>0.)beam+=weights.y*offshoreLobe(direction,secondary);
          col=mix(col,offshoreLight(col,direction,beam,p*9.,footprint/9.),1.-dry);
        }
        if(waterTap.w>0.&&dry<1.)
          col+=impactLight(physical,footprint*world.x)*(1.-dry);
        if(outerLens.z<1.&&material.x>0.){
          vec2 slope=vec2(sin(eye.z),cos(eye.z))*eye.y/max(.18,eye.x);
          col=remoteBanks(col,p,slope,vec3(-.65,-.45,.61),air.x,view.z,material.x*(1.-outerLens.z));
          float cyclone=vortex(p)*smoothstep(.0,.24,material.x);
          col=mix(col,vec3(.83,.91,.99),cyclone*(1.-outerLens.z));
        }
      }
      if(outer){
        col*=mix(light,clamp(.86+.13*p.x-.08*p.y,.62,1.12),apron*(1.-homeStrength))*material.z;
        if(apron<1.||frustum.w==1.&&bay.a==1.)return col;
        vec3 exterior=frustum.w>0.?iceWorlds(p,r):vec3(0.);
        if(frustum.w<1.){
          vec3 haze=shelfHaze(p);
          exterior=mix(haze,exterior,frustum.w);
          // Haze follows the true divide. A radial cutoff obscures only
          // the six corners and makes the shelf look like an empty disk.
          float retreat=1.-bay.a;
          col=mix(col,haze,retreat*(1.-frustum.w)*min(.97,.69+.26*world.y));
        }
        return mix(exterior,col,bay.a);
      }
      float f=fbm(p*8.);
      // When outer charts are hidden the same ice still ends at water.
      // A second opaque ice sheet here would seal every open lead.
      float detail=icePlate(p,footprint);
      col=vec3(.015,.081,.167)+vec3(.024,.081,.113)*f;
      col*=light*material.z;
      float horizon=1.-smoothstep(-s*1.55-.08,-s*.55,q.y);
      float fog=smoothstep(1.13,1.205,r+.028*world.y+.035*(f-.5)+.055*(.5-detail));
      float vapor=textureLod(vaporNoise,vec3(.24+p.x*.48+air.x*.05,.44+p.y*.63,.17),1.).r;
      float fogLight=sat(.27+.66*f+.3*vapor);
      vec3 vaporColor=mix(vec3(.015,.048,.095),vec3(.125,.24,.346),fogLight);
      vaporColor+=vec3(.14,.22,.266)*horizon;
      col=mix(col,vaporColor,fog);
      float depth=smoothstep(.92,1.82,r+(.32*f-.14));
      col*=mix(1.,.51,depth);
      col+=vec3(.055,.105,.17)*world.y*sat(horizon+.1)*(.35+f);
      return col;
    }
    vec3 innerColor(vec2 plane,vec2 physical,vec2 p,float r,float s,vec3 direction,float footprint,float hitHeight,float rayT){
      plane/=world.x;
      r/=world.x;
      vec2 raised=plane;
      vec2 uv=diskUV(p/world.x,true);
      // Share continuous derivatives across the antimeridian.
      vec2 ux=dFdx(uv),uy=dFdy(uv);
      ux.x-=round(ux.x);uy.x-=round(uy.x);
      // At full relief the plate replaces the modern mask throughout
      // the interior, away from the pole and the ice shelf.
      #ifdef SURVEY_PASS
      const bool interior=false;
      #else
      bool interior=world.w>.5&&frustum.y==1.&&frustum.x>0.&&r>=.18&&r<.827;
      #endif
      float land=interior?0.:textureGrad(landMap,uv,ux*.68,uy*.68).r;
      vec3 albedo=world.w>.5?vec3(0.):textureGrad(dayMap,uv,ux*.68,uy*.68).rgb;
      float h=textureGrad(heightMap,vec3(uv,0.),ux*.68,uy*.68).r;
      float detail=noise(p/world.x*4800.);
      float l=textureLod(heightMap,vec3(uv-vec2(.00052,.00048),0.),1.).r;
      float m=textureLod(heightMap,vec3(uv+vec2(.00052,.00048),0.),1.).r;
      float relief=clamp((l-m)*4.7+(detail-.5)*min(h*3.,.22),-.6,.8);
      vec2 lightDir=physical-solarFoot.xy;
      vec3 n=domeNormal(physical,uv);
      float alt=solarAltitude(n);
      float daylight=mix(1.,penumbra(alt),sun.w);
      float lit=mix(1.,.76+.40*sqrt(max(0.,alt)),sun.w);
      float pole=world.w*(1.-smoothstep(.046,.18,r));
      float mist=material.x*(1.-pole*.84)*(1.-.52*smoothstep(.59,.92,r));
      vec3 soil=albedo*vec3(1.11,1.24,1.13)+vec3(.019,.04,.019);
      soil*=max(.25,1.+relief*material.w);
      vec3 water=vec3(.018,.10,.235)+albedo*vec3(.9,1.27,1.14);
      water+=vec3(.012,.065,.09)*smoothstep(.05,.4,albedo.b-albedo.r);
      float ripple=noise(p/world.x*vec2(120.,210.))-.5;
      float gleam=exp(-13.*dot(lightDir,lightDir))*smoothstep(.02,.42,alt)*(1.-frustum.y);
      vec3 surface=mix(water,soil,land);
      float density=footprint*world.x;
      #ifndef SURVEY_PASS
      vec2 district=districtMask(physical,density);
      float beam=0.;
      #endif
      if(world.w>.5){
        vec2 xy=p/world.x;
        vec4 photo=plateAt(xy);
        // The ocean plate contains stretched bathymetric streaks at the
        // pole. Retain the archipelagos and use chart-space water detail.
        float polarSea=pole*(1.-smoothstep(.08,.51,photo.r))*
          smoothstep(.042,.128,photo.b-photo.r)*(1.-land);
        if(polarSea>.0){
          float packNoise=fbm(xy*79.+fbm(xy*25.));
          photo.rgb=mix(photo.rgb,vec3(.032,.122,.247)+vec3(.025,.079,.13)*packNoise,.79*polarSea);
        }
        // The historical insert and ice shelf occupy water in the modern
        // land mask. Shade the added ridges as solid terrain, without glints.
        #ifndef PLAIN_TERRAIN
        if(r<.062){
          float island=textureLod(ridgeMap,.5+xy*8.,0.).g;
          h=max(h,island);
          land=max(land,smoothstep(.001,.068,island));
        }
        if(r>.827){
          float iceRim=shelfBase(xy);
          float replace=smoothstep(.827,.85,r);
          photo.rgb=shelfSea(photo.rgb,r);
          h=mix(h,max(0.,iceRim-shelfEdge)*1.25,replace);
          land=mix(land,shelfCoverage(iceRim,max(1.,footprint*world.x)),replace);
          relief*=1.-replace;
        }
        #endif
        float slope=1.+relief*(material.w-.65)*smoothstep(.056,.18,r)*.65;
        vec3 terrain=photo.rgb*slope;
      #ifndef SURVEY_PASS
        // The broad plate and the heights can disagree by several pixels.
        // Resolve land and the underlying tint from the same coast as the surf.
        if(frustum.y>.001&&r<.84){
          float dry=frustum.x>0.?smoothstep(.00008,.00075,hitHeight/frustum.x):0.;
          float blue=smoothstep(.027,.112,terrain.b-terrain.r)*smoothstep(-.05,.049,terrain.b-terrain.g);
          if(frustum.x>0.)land=mix(land,max(dry,1.-smoothstep(.34,.66,blue)),frustum.y);
          vec2 shore=shoreline(uv,r,direction.xy*(rayT*METRES));
          float pixel=20000000./max(1.,footprint*world.x);
          float w=shore.y*(1.-smoothstep(220.,1600.,pixel));
          float aa=min(pixel,785.);
          land=mix(land,1.-smoothstep(-aa,aa,shore.x),w);
          terrain=mix(terrain,vec3(.225,.318,.183),mix(dry*.76*frustum.y,land,w)*blue);
          terrain=mix(terrain,vec3(.036,.16,.27),w*(1.-land)*(1.-blue));
        }
        // The channel is water before the lighting and wave calculations.
        // Keep the original sea wherever the base map already has water.
        terrain=mix(terrain,riverTint,district.g*land);
        land*=1.-district.g;
        if(frustum.y>.001){
          vec3 light=normalize(mix(vec3(-.69,-.47,.66),flightSun(xy),sun.w));
          if(land<.999)beam=offshoreLobe(direction,light);
      #ifdef TRANSIT_PASS
          float ridge=fbm(xy*5600.)-.49;
          float grain=noise(xy*72000.)-.5;
          terrain*=1.+(.42*ridge+.10*grain)*frustum.y;
      #else
          float ridge=fbm(xy*5600.+fbm(xy*450.)*2.)-.49;
          float grit=noise(xy*72000.)-.5;
          vec3 reliefColor=terrain*(.99+.12*ridge+.044*grit);
          // Skip the height stencil only on pure water. All fractional
          // shoreline samples retain both materials and use explicit LOD.
          if(land>0.){
            const float d=.000053;
            const vec2 taps[4]=vec2[4](vec2(d,0.),vec2(-d,0.),vec2(0.,d),vec2(0.,-d));
            vec2 slopeXY=vec2(0.);
            for(int i=0;i<min(4,terrainSteps);++i)slopeXY+=taps[i]*chartHeightAt(xy+taps[i]);
            vec3 normal=normalize(vec3(-slopeXY,2.*d*d));
            float diffuse=max(.0,dot(normal,light));
            // Cross-fade two rock scales. Keep individual scree grains stationary
            // on the slope while the lighting changes with the viewing angle.
            vec2 face=xy*21000.+3.3*vec2(ridge,noise(xy*8200.));
            float scree=fbm(mat2(.73,.64,-.64,.73)*face*3.)-.49;
            float steep=smoothstep(.015,.28,1.-normal.z);
            float fissure=steep>0.?1.-smoothstep(.0,.045,abs(fbm(face)-.5)):0.;
            float forests=fbm(xy*48000.+ridge*3.)-.46;
            float shadow=clamp(1.+.82*(diffuse-max(0.,light.z))+.39*ridge+.11*grit,.42,1.66);
            vec3 bed=mix(terrain,mix(terrain,vec3(.35,.32,.276),.35),steep);
            vec3 rock=bed*shadow*(1.+.31*scree+.21*forests+.06*grit-.125*fissure*steep);
            rock+=vec3(.02,.022,.008)*forests*max(0.,normal.z);
            float alpine=smoothstep(.53,.87,h+ridge*.19);
            if(alpine>0.){
              float strata=textureLod(iceMap,foldUV(xy*vec2(4.8,6.4)+ridge*.008),0.).r;
              float flake=textureLod(iceMap,foldUV(xy.yx*vec2(29.,39.)+scree*.002),0.).r;
              float ledge=steep+.66*ridge+.34*scree+.52*(.6-strata);
              vec3 snow=vec3(.78,.845,.91)*(.63+.44*strata+.20*flake);
              vec3 stone=vec3(.286,.251,.23)*(.58+.67*strata+.24*flake+.7*scree);
              vec3 alpineStone=mix(snow,stone,smoothstep(.26,.88,ledge));
              rock=mix(rock,alpineStone*shadow,.88*alpine);
            }
            reliefColor=mix(reliefColor,rock,land);
          }
          terrain=mix(terrain,reliefColor,frustum.y);
      #endif
        }
      #endif
        surface=terrain;
      }
      #ifndef SURVEY_PASS
      else{
        surface=mix(surface,riverTint,district.g*land);
        land*=1.-district.g;
      }
      #endif
      float wet=1.-land;
      #ifdef TRANSIT_PASS
      // Two scale bands from the same material array as the settled view.
      float kind=land<.5?5.:h>.14?3.:surface.r-surface.b>.1?1.:4.;
      float grain=swatch(p/world.x*9.,kind,density/9.)+.52*swatch(p/world.x*63.,kind,density/63.);
      surface*=1.+.61*grain;
      #else
      // Reconstruct photo-scale detail after the projection, before shadow,
      // clouds and night lighting. Coast colours preserve sub-pixel islands.
      if(density>75.){
        float blue=smoothstep(.0,.125,surface.b-surface.r)*smoothstep(-.03,.095,surface.b-surface.g);
        float soilWeight=mix(land,1.-blue,.72*smoothstep(2300.,15000.,density)*(1.-frustum.y));
        float alpine=smoothstep(.39,.66,min(surface.r,surface.g));
        soilWeight=mix(soilWeight,1.,alpine);
        wet=min(wet,1.-soilWeight);
        vec3 dry=surface;
        if(soilWeight>.001){
          float hei=h;
          if(demOrigin.z>.5&&r>.062&&r<.84){
            vec2 st=uv-demOrigin.xy;
            st=vec2(fract(st.x)*18.,st.y*9.);
            hei=mix(h,fineHeight(st),demWeight(st));
          }
          dry=landDetail(surface,p/world.x,density,hei,abs(relief)*.49,material.w);
        }
        if(soilWeight<.999)surface=seaDetail(surface,p/world.x,density,swell.x,swell.y);
        surface=mix(surface,dry,soilWeight);
      }
      #endif
      // Classify coasts and alpine snow before adding reflected sunlight.
      // A bright patch on the sea must never pick up the rock material.
      if(wet>.001){
        float glow=gleam*air.z*(.35+.20*ripple);
        surface=mix(surface,vec3(.98,.82,.59),wet*glow);
      #ifndef SURVEY_PASS
        if(world.w>.5&&frustum.y>.001)
          surface=mix(surface,offshoreLight(surface,direction,beam,p/world.x*56.,density/56.),wet*frustum.y);
      #endif
      }
      #ifndef SURVEY_PASS
      if(world.w>.5&&land>.001&&frustum.x>0.){
        float snow=smoothstep(.46,.69,min(surface.r,surface.b));
        float sand=smoothstep(.055,.175,surface.r-surface.b);
        surface=mix(surface,regionalDetail(surface,p/world.x,density,hitHeight/frustum.x,snow,sand),land);
      }
        // The urban mask starts at scale 32, well outside the overview.
        surface=settlement(surface,physical,density,land*district.r,direction.xy*(rayT*METRES));
      #endif
      // Snow and exposed blue crevasses, shaded independently of the day texture.
      float ice=(1.-world.w)*smoothstep(.72,.93,r)*smoothstep(.25,.72,albedo.r);
      if(world.w<.5&&r>.76) {
        float detailIce=fbm(raised*160.);
        float roughness=clamp(.98+(detailIce-.5)*1.07+relief*.9,.4,1.18);
        surface=mix(surface,vec3(.71,.86,.97)*roughness,ice);
      }
      if(waterTap.w>0.&&wet>0.)surface+=impactLight(physical,density)*wet*(1.-ice);
      if(world.z>.5&&eye.w>0.){
        vec2 degrees=uv*vec2(360.,180.);
        vec2 arc=abs(fract(degrees/15.+.5)-.5)*15./max(vec2(.00001),fwidth(degrees));
        surface=mix(surface,vec3(.67,.92,1.),.43*(1.-smoothstep(.3,1.2,min(arc.x,arc.y))));
      }
      if(frustum.z<1.)surface=atmosphereLayer(plane,uv,surface,alt,mist*(1.-frustum.z));
      surface*=lit;
      vec3 result=surface;
      if(sun.w>0.){
        // Concentrate the beam under the Sun without using the bright
        // core as the shadow boundary. Neither depends on camera tilt.
        float surveyGlow=1.-eye.w;
        float pool=surveyGlow*max(alt,0.)*exp2(-9.*dot(lightDir,lightDir));
        result+=vec3(.115,.073,.03)*pool;
        if(daylight<1.){
          vec3 night=nightSurface(surface,n);
          night*=1.-.37*surveyGlow;
          if(material.y>0.){
            float lights=textureGrad(lightMap,uv,ux*.68,uy*.68).r;
            float glow=textureLod(lightMap,uv,3.).r;
            #ifndef SURVEY_PASS
            lights*=1.-district.g;
            glow*=1.-.7*district.g;
            #endif
            // Replace district-size texels with light from individual lots.
            if(density>3900.){
              float local=smoothstep(3900.,36000.,density);
              float block=noise(p/world.x*37000.);
              float lamps=smoothstep(.67,.95,block)*smoothstep(.45,.87,noise(p/world.x*8900.));
              lights*=mix(1.,.038+1.12*lamps,local);
              glow*=1.-.91*local;
            }
            night+=material.y*(vec3(1.,.63,.24)*lights*1.88+vec3(1.,.40,.07)*glow*.59)*(1.-mist*.4);
          }
          result=mix(night,result,daylight);
        }
        float dusk=exp(-abs(alt)*21.)*sun.w*(1.-pole);
        result+=vec3(.22,.067,.012)*dusk*(.3+.7*mist);
      }
      float far=smoothstep(-.15,1.,-plane.y);
      float skyFill=1.-.53*sun.w*(1.-daylight)*(1.-eye.w);
      result+=(vec3(.069,.235,.40)*air.y*far*(.2+.65*r)+vec3(.022,.048,.083)*(1.-s))*skyFill;
      // Roll off bright snow before quantisation to retain sunlit relief.
      vec3 highlight=max(result-.77,0.);
      return result-highlight+highlight/(1.+4.35*highlight);
    }
    #endif
    void main(){
      vec2 q=(vec2(gl_FragCoord.x,view.w-gl_FragCoord.y)-view.xy)/view.z;
      float s=eye.x,c=eye.y,a=eye.z;
      // One pinhole ray at every distance, even at zero terrain gain.
      vec2 right=vec2(cos(a),-sin(a)),along=vec2(sin(a),cos(a));
      vec3 origin=eyeOrigin;
      vec3 direction=normalize(eyeRay);
      #ifdef WRITE_MARCH
      color=vec4(traceHeight(origin,direction,max(.065,camera.w*9.)));
      #elif defined(AIR_RESOLVE)
      ivec2 pixel=ivec2(gl_FragCoord.xy);
      vec4 source=texelFetch(rawColor,pixel,0);
      #ifdef PACKED_AIR
      highp uint encoded=texelFetch(rawDistance,pixel,0).r;
      if(encoded==0xffffffffu)discard;
      bool sky=(encoded&0x80000000u)!=0u;
      float rayT=uintBitsToFloat(encoded&0x7fffffffu);
      #else
      float rayT=texelFetch(rawDistance,pixel,0).r;
      if(source.a< -1.)discard;
      bool sky=source.a<0.;
      #endif
      if(sky)source.a=eye.w;
      if(eye.w>0.)source.rgb=aerial(source.rgb,origin,direction,rayT,material.x,sky);
      color=source;
      #else
      float cap=max(.065,camera.w*9.);
      #ifdef SURVEY_RAY
      float rayT=surveyMode!=0?texelFetch(cameraRay,ivec2(gl_FragCoord.xy),0).r:traceHeight(origin,direction,cap);
      #elif defined(READ_MARCH)
      float rayT=texelFetch(cameraRay,ivec2(gl_FragCoord.xy),0).r;
      #else
      float rayT=traceHeight(origin,direction,cap);
      #endif
      bool sky=rayT>=cap*.99999;
      vec2 p=(origin.xy+direction.xy*rayT)*world.x;
      if(frustum.w>0.&&eye.w==0.&&!sky){
        // Continue the bowl through the fading meshes. Solve the first
        // hit of z=slope*(r²-2) on the ray back towards the eye.
        vec2 m=direction.xy/max(-direction.z,.001);
        float b=1.+2.*${Hive.slope}*dot(m,p);
        float d=${Hive.slope}*max(0.,dot(p,p)-2.);
        float z=min(80.*${Hive.slope},2.*d/max(.001,b+sqrt(max(0.,b*b-4.*${Hive.slope}*dot(m,m)*d))));
        p-=m*z;
      }
      // Reparameterize the source plate after ray intersection. Mosaics,
      // overview, land mask and the glacial shelf all use this same point.
      vec2 physical=p/world.x;
      #ifndef INNER_FLIGHT
      if(!sky)p=chartPoint(p,world.x);
      #endif
      vec2 plane=vec2(dot(right,p),dot(along,p));
      q=plane*vec2(1.,s);
      float r=length(p);
      // Share the same hit distance. Both sectors cover a small band of
      // the same shelf material to tolerate roundoff on either side.
      #ifdef CENTER_PASS
        if(!sky&&r>1.005*world.x)discard;
      #elif defined(SURVEY_RAY)
        if(surveyMode==2&&(sky||r<.995*world.x))discard;
      #endif
      float fadeY=eye.w==1.?1.:world.x<.9?smoothstep(-2.01*s-.13,-1.60*s,q.y)
                            :smoothstep(-1.48*s-.13,-1.03*s+.05,q.y);
      float fade=mix(fadeY,1.,max(eye.w,smoothstep(.46,.93,s)));
      fade=mix(fade,1.,frustum.w);
      #ifdef AIR_SOURCE
      // Mark skipped rays explicitly. Both passes cover the same scissor,
      // so no previous colour or depth can leak through after a resize.
      #ifdef PACKED_AIR
      if(fade<.001){color=vec4(0.);hitDistance=0xffffffffu;return;}
      #else
      if(fade<.001){color=vec4(0.,0.,0.,-2.);hitDistance=0.;return;}
      #endif
      #else
      if(fade<.001){
        if(surveyMode==2){color=vec4(0.,0.,0.,-2.);return;}
        discard;
      }
      #endif
      #ifdef SURVEY_PASS
      // Empty pixels beyond the last headland have no chart, shelf,
      // emitter or local atmosphere. Finish those rays before any of the
      // expensive material branches. Keep the same retreat and alpha.
      if(eye.w==0.&&world.x<.9&&r>=1.82&&!sky){
        vec4 bay=textureLod(overview,.5+.25*p,0.);
        if(bay.a==0.){
          vec3 farColor=frustum.w>0.?iceWorlds(p,r):vec3(0.);
          if(frustum.w<1.)farColor=mix(shelfHaze(p),farColor,frustum.w);
          color=vec4(farColor,fade);
          return;
        }
      }
      #endif
      // Keep the ray marcher at one call site. Software GL implementations
      // inline the entire volume shader at each call during compilation.
      #ifdef CENTER_PASS
        const bool central=true;
      #else
        bool central=surveyMode!=2&&!sky&&r<=world.x;
      #endif
      vec3 result=vec3(0.);
      if(!sky){
        float d=r/world.x;
        bool second=world.x<.9&&r>.455&&r<.57;
        vec3 shelf=second?secondShelf(p):vec3(p/world.x,d);
        // Project both shelves at the hit point, including grazing rays.
        float footprint=view.z*max(.001,abs(direction.z))*camera.w/max(1.e-8,rayT);
        float shelfPx=max(1.,footprint*(second?1./2.78:world.x));
        #ifdef GROUND_PASS
          float distanceM=rayT*METRES;
          result=localSurface(physical,direction,distanceM,origin.z+rayT*direction.z,shelf,shelfPx);
          rayT=distanceM/METRES;
        #elif defined(INNER_FLIGHT)
          result=innerColor(plane,physical,p,r,s,direction,footprint,origin.z+rayT*direction.z,rayT)*material.z;
        #else
          float ice=0.,shelfMass=-1.;
          vec3 shelfNormal=vec3(0.,0.,1.);
          if(shelf.z>.845&&shelf.z<shelfEnd){
            result=shelfColor(shelf.xy,shelf.z,shelfPx,second,shelfNormal,shelfMass,ice)*material.z;
          }
          if(ice<1.){
            vec3 under;
            if(central)under=innerColor(plane,physical,p,r,s,direction,footprint,origin.z+rayT*direction.z,rayT)*material.z;
            else under=beyond(p,physical,q,r,direction,footprint);
            result=mix(under,result,ice);
          }
          // Use the chart radius to pick the belt, but actual physical
          // distances for irradiance. Preserve Earth's UTC terminator.
          if(homeStrength>0.&&d>.966&&r<1.6){
            vec2 site=physical*world.x;
            float amount=homeStrength*smoothstep(.966,1.069,d)*(1.-smoothstep(1.13,1.6,r));
            // Integrate incident energy across the full width of the ridge.
            // Each sun casts its own shadow, including paired systems.
            float t=smoothstep(-.052,.052,r-233./448.);
            vec2 flux=vec2(0.);
            // Only the narrow saddle between the two caps has two
            // contributors. Both limits are exact outside that strip.
            for(int k=t<=0.?1:0;k<(t>=1.?1:2);k++){
              float weight=k==0?t:1.-t;
              int base=k*4;
              vec4 s0=homeSources[base],s1=homeSources[base+1];
              vec2 visibility=vec2(1.);
              if(ice>0.){
                if(s0.w>0.)visibility.x=shelfVisibility(shelf,second,shelfMass,vec3(s0.xy-site,s0.z));
                if(s1.w>0.)visibility.y=shelfVisibility(shelf,second,shelfMass,vec3(s1.xy-site,s1.z));
              }
              vec3 cap=vec3(0.,0.,1.55/(k==0?1.12:233./448.));
              flux+=weight*localFlux(site,shelfNormal,cap,s0,s1,homeSources[base+2],homeSources[base+3],visibility);
            }
            result=mix(result,lightLand(result,flux),amount);
          }
        #endif
      }
      #if defined(AIR_SOURCE) && defined(PACKED_AIR)
      // Ray distances are nonnegative. Preserve every mantissa bit and
      // use the spare sign bit for sky, leaving RGBA8 for the surface.
      hitDistance=floatBitsToUint(abs(rayT))|(sky?0x80000000u:0u);
      #elif defined(AIR_SOURCE)
      hitDistance=rayT;
      #else
      if(surveyMode!=2&&eye.w>0.)result=aerial(result,origin,direction,rayT,material.x,sky);
      #endif
      color=vec4(result,sky?eye.w:mix(fade,1.,1.-smoothstep(shelfOuter,shelfEnd,r/world.x)));
      #ifdef AIR_SOURCE
      if(sky)color.a=-1.;
      #endif
      #endif
      #if defined(AIR_RESOLVE) || (defined(GROUND_PASS) && !defined(AIR_SOURCE))
        float forward=-(dot(direction.xy,vec2(sin(a),cos(a)))*c+direction.z*s);
        gl_FragDepth=1.-2./(2.+max(0.,rayT*METRES*forward));
      #endif
    }`;
  shader(gl.VERTEX_SHADER,vertex);
  function variant(define){
    return define?fragment.replace('#version 300 es','#version 300 es\n#define '+define):fragment;
  }
  const surveyRay=sharedMarch&&innerWidth<700;
  shader(gl.FRAGMENT_SHADER,variant(sharedMarch?'SURVEY_PASS\n#define SURVEY_RAY':'SURVEY_PASS'));
  const {program}=earthPass;
  function terrainProgram(batch,name,split=false,march=false){
    const job=batch.begin(name);
    job.shader(gl.VERTEX_SHADER,vertex);
    const flags=[name==='inner_survey'?'SURVEY_PASS':'',
        name==='center'||name==='plain_center'?'CENTER_PASS':'',
        name==='ground'?'GROUND_PASS':name==='flight'||name==='inland'?'TRANSIT_PASS':'',
        name==='inland'||name==='plain_center'||name==='inner_survey'?'INNER_FLIGHT':'',
        name==='resolve'?'AIR_RESOLVE':split?'AIR_SOURCE':'',
        !floatAir&&(split||name==='resolve')?'PACKED_AIR':'',
        name==='plain_march'||name==='plain_center'?'PLAIN_TERRAIN':'',
        name==='march'||name==='plain_march'?'WRITE_MARCH':march?'READ_MARCH':''].filter(Boolean);
    job.shader(gl.FRAGMENT_SHADER,variant(flags.join('\n#define ')));
    return job.program;
  }
  const small=compact||innerWidth<700||navigator.deviceMemory<=4;
  // Keep the full ray distance, even across a grazing mountain silhouette.
  // One air program serves all distances and never delays the survey map.
  let skyReady,marchReady,surveyHit,plainHit,innerSurvey;
  // Keep the full chart available while the optional interior program
  // links alongside the other parallel warmup jobs.
  async function prepareInnerSurvey(){
    const batch=createShaderBatch(gl),p=terrainProgram(batch,'inner_survey');
    await batch.ready();
    if(stopped||gl.isContextLost())return;
    try{innerSurvey=setup(p)}
    finally{gl.useProgram(program)}
  }
  function prepareAir(){
    if(splitAir&&!skyReady)skyReady=loadAir().catch(error=>{
      if(!gl.isContextLost())console.warn('Using integrated atmosphere',error);
      return null;
    });
  }
  async function loadAir(){
    const batch=createShaderBatch(gl),p=terrainProgram(batch,'resolve');
    await batch.ready();
    try{
      const air=setup(p);
      gl.uniform1i(gl.getUniformLocation(p,'rawColor'),3);
      gl.uniform1i(gl.getUniformLocation(p,'rawDistance'),8);
      return air;
    }finally{gl.useProgram(program)}
  }
  // Share the march across flight, stills and the ground. During a
  // crossfade both layers read the same first hit, before wave displacement.
  function prepareMarch(){
    if(!splitAir||!sharedMarch)return;
    if(marchReady)return;
    marchReady=loadMarch('march').catch(error=>{
      surveyHit=null;
      if(!gl.isContextLost()){
        console.warn('Using integrated terrain',error);
        dirty=true;
      }
      return null;
    });
    // Queue in the existing parallel warmup. Never delay a frame or
    // disable shared hits if the optional specialization is unavailable.
    if(canQueue)loadMarch('plain_march').catch(error=>{
      if(!gl.isContextLost())console.warn('Using general terrain trace',error);
    });
  }
  async function loadMarch(name){
    const batch=createShaderBatch(gl),p=terrainProgram(batch,name);
    await batch.ready();
    if(gl.isContextLost())return null;
    if(!splitAir&&name==='plain_march'){
      releaseMapProgram(gl,p);
      return null;
    }
    try{
      if(name==='plain_march'){
        plainHit=setup(p);
        return plainHit;
      }
      surveyHit=setup(p);
      if(surveyRay)dirty=true;
      return surveyHit;
    }
    finally{gl.useProgram(program)}
  }
  const buffer=airTarget(gl,sharedMarch,floatAir);
  draw.compact=compact;
  let cavern,basins,mist,ocean,neighbours,linked;
  const skyPoints=createSkyPoints(gl,program,shaders);
  const luminaries=createLuminaries(gl,program,shaders);
  const prepared={pending:true,regionSize};
  const {chartCaps,caps}=createShells(gl,program,prepared,shaders);
  const lightsInCell=createCellLights(gl,program,shaders);
  const updateSea=seaBands(gl);
  const districts=createDistricts(gl,program,()=>fleet,updateSea);
  let local,fleet,transit,detail,center,plainCenter,close,lastAtlas;
  function releasePlainCenter(){
    if(plainCenter)releaseMapProgram(gl,plainCenter.p);
    plainCenter=null;
  }
  function disableSplitAir(){
    splitAir=false;
    releasePlainCenter();
    if(plainHit)releaseMapProgram(gl,plainHit.p);
    plainHit=null;
  }
  const history=hiveHistory(),started=new Set(),failedPasses=new Set();
  // Drivers can serialize draws behind a link even with KHR. With shared
  // hits the survey already covers the rim, so the same central program
  // serves travel and rest. Avoid a second link on the first stop.
  const canQueue=!compact&&!!gl.getExtension('KHR_parallel_shader_compile');
  const parallel=canQueue&&navigator.hardwareConcurrency>=4;
  // Use one warmup for the entire descent. On a serial driver a late
  // ground or district link can hold the next frame fence for seconds.
  // Shared hits already require float targets, spare samplers and >4 GiB.
  const prepareTravel=parallel&&!small||canQueue&&sharedMarch&&!prepareCity&&!reduced;
  // A direct hive link can finish its rock upload before the day map
  // decodes. Give both passes the same unit-zero binding from the start.
  const dayTexture=gl.createTexture();
  let urbanTexture,realmsTexture,catalogTexture,catalogRevision,catalogWidth,catalogHeight,stopped=false;
  const uniform = key => gl.getUniformLocation(program, key);
  const keys = ['day','elevation','lights','urban','land','realms','ice','overview'];
  const names = ['dayMap','heightMap','lightMap','urbanMap','landMap','realms','iceMap'];
  function uploadImage(images,key,i){
    const mono = i !== 0 && i!==5;
    const fmt = mono ? gl.RED : i===5 ? gl.RGBA : gl.RGB;
    const texture=i?gl.createTexture():dayTexture;
    if(i===3)urbanTexture=texture;
    if(key==='realms')realmsTexture=texture;
    gl.activeTexture(gl.TEXTURE0+i);
    if(i===1){
      // Elevation, photographic detail and ice share one R8 array sampler.
      // This also works on devices limited to 16 fragment texture units.
      const target=gl.TEXTURE_2D_ARRAY,w=images.elevation.width,h=images.elevation.height;
      const layers=[images.elevation,images.pack];
      if(images.materials)layers.push(images.materials);
      gl.bindTexture(target,texture);
      gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage3D(target,1+Math.floor(Math.log2(w)),gl.R8,w,h,layers.length);
      layers.forEach((image,z)=>gl.texSubImage3D(target,0,0,0,z,w,h,1,gl.RED,gl.UNSIGNED_BYTE,image));
      gl.generateMipmap(target);
      return;
    }
    gl.bindTexture(gl.TEXTURE_2D,texture);
    if(i===5||key==='overview')gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(key==='overview'){
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,images.overview);
      return;
    }
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    // Allocate the two-channel city mask on first descent.
    if(key==='urban')gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,1,1,0,gl.RG,gl.UNSIGNED_BYTE,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,mono?gl.R8:fmt,fmt,gl.UNSIGNED_BYTE,images[key]);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  // Registered synchronously, before the first decode can finish. Each
  // independent bitmap can go straight to its fixed sampler in any order.
  async function uploadBase(base){
    let failed;
    base.uploadMs=0;
    function check(){
      if(stopped||gl.isContextLost())throw Error('WebGL texture upload interrupted');
    }
    function discard(images,key){
      base.partial=true;
      images[key].close?.();
      delete images[key];
    }
    base.upload=(images,key)=>{
      if(key==='elevation'||key==='pack')return;
      const start=performance.now();
      try{
        check();
        uploadImage(images,key,keys.indexOf(key));
        if(key!=='realms'&&key!=='overview')discard(images,key);
      }catch(error){
        // A driver failure still needs a successful decode for Canvas.
        failed=error;base.upload=null;
      }
      base.uploadMs+=performance.now()-start;
    };
    let images;
    try{images=await base.ready}finally{base.upload=null}
    if(failed)throw failed;
    check();
    // Keep both outer height sources (realms and overview) alongside the
    // central elevation until readElevation has sampled them for the camera.
    uploadImage(images,'elevation',1);
    discard(images,'pack');
    if(images.materials)discard(images,'materials');
    uploadImage(images,'urban',3);
    return images;
  }
  draw.terrainLinks=0;
  // Never gate the base map on optional programs. A driver can leave
  // their completion status pending even after the survey pass is ready.
  if(prepareTravel)requestPass(sharedMarch?'center':'flight');
  else if(parallel&&!starting&&navigator.deviceMemory>4)prepareAir();
  // Direct city links always draw a ground pass, even on a small screen.
  // Queue that link before the first frame competes with the mesh uploads.
  if(prepareTravel||prepareCity){
    requestPass('ground');
    districts.warm();
    prepareCity?.(districts);
  }
  // Linking on the first frame below 218 m can stall the entire driver
  // queue while the district is fading in. Use the existing warmup window.
  const meadow=createMeadow(gl,program,prepareTravel&&sharedMarch&&!prepareCity&&!reduced);
  // Start the requested destination alongside the base upload. The
  // survey remains independent of the worker, the rock and shader links.
  let loaded=false,plateReady=false,hiveTexture=null;
  if(parallel&&prepareTravel)prepareInnerSurvey().catch(error=>{
    if(!gl.isContextLost())console.warn('Using full survey',error);
  });
  streamHive(draw,{
    compact:small,starting,alive:()=>!stopped&&!gl.isContextLost(),preview:overview,
    prepare:prepareHiveScene,
    finish(rock,bed){
      const relief=basins.upload(bed,dayTexture,neighbours);
      cavern.stone(rock,dayTexture,relief);
      history.clear();loaded=true;
    },
    release(){history.clear();basins.releaseVisibility();mist.release();ocean.release();skyPoints.release()}
  });
  if(starting)draw.prepareHive(true);
  const [images,{noise:noiseField,offsets,encoded}]=await Promise.all([
    uploadBase(base),prepareFields(linearGrid),
    shaders.ready()
  ]).catch(error=>{stopped=true;throw error});
  gl.useProgram(program);
  names.forEach((name,i)=>gl.uniform1i(uniform(name),i));
  function viewUniforms(p){
    const loc=k=>gl.getUniformLocation(p,k);
    gl.uniform1i(loc('terrainSteps'),terrainRaySteps);
    return {p,terrainMarch:loc('terrainMarch'),demReach:loc('demReach'),locations:['view','eye','sun','material','air','world','solarFoot','moonlight','localBearing'].map(loc),
      cameraLoc:loc('camera'),frustumLoc:loc('terrainLens'),centerLoc:loc('centerPx'),catalogLoc:loc('catalog'),
      homesLoc:loc('homeSources[0]'),strengthLoc:loc('homeStrength'),
      fieldLoc:loc('groundFrame'),detailLoc:loc('groundDetail'),swell:loc('swell'),waterTap:loc('waterTap'),met:loc('met'),
      urbanFrame:loc('urbanFrame'),blocks:loc('blocks[0]'),demOrigin:loc('demOrigin'),demShift:loc('demShift'),demCeilings:loc('demCeilings'),patchLoc:loc('patchInfo'),coast:loc('coastAxes')};
  }
  const mainUniforms=viewUniforms(program),demWindow=new Float32Array(4),shift=new Float32Array(2),axes=new Float32Array(8);
  const blockGrid=new Float32Array(20);
  const surveyLocation=uniform('surveyMode');
  if(sharedMarch)gl.uniform1i(uniform('cameraRay'),16);
  function setup(p){
    gl.useProgram(p);
    const samplers=[...names,'overview','mosaic','projectionMap','profileMap','windMap',
      'vaporNoise','closeHeight','ridgeMap','hiveMap'];
    samplers.forEach((name,i)=>gl.uniform1i(gl.getUniformLocation(p,name),i));
    return {p,uniforms:viewUniforms(p)};
  }
  // One link per range, including the optional high-detail pass at rest.
  async function requestPass(name){
    if(started.has(name)||gl.isContextLost())return;
    started.add(name);draw.terrainLinks++;
    draw.cancelHiveIdle?.();
    const split=splitAir;
    try{
      const batch=createShaderBatch(gl),p=terrainProgram(batch,name,split,split&&sharedMarch);
      const hulls=name==='ground'&&!fleet?vesselProgram(gl,batch):null;
      const linked=batch.ready();
      prepareAir();
      prepareMarch();
      // Link only during warmup, independently of the general program.
      // Keep that program available for the poles and mixed atmospheres.
      if(name==='center'&&split&&sharedMarch&&parallel)requestPass('plain_center');
      await linked;
      if(gl.isContextLost())return;
      if(hulls)fleet=createFleet(gl,hulls);
      const resolve=split&&await skyReady;
      if(gl.isContextLost())return;
      const rayPass=split&&sharedMarch&&await marchReady;
      if(gl.isContextLost())return;
      // On a device without a shared ray buffer an outer view can
      // request full detail while the central program is still linking.
      if((name==='inland'&&transit)||(detail&&(name==='center'||name==='plain_center'))){
        releaseMapProgram(gl,p);
        started.delete(name);
        return;
      }
      if(split&&(!resolve||!splitAir||sharedMarch&&!rayPass)){
        releaseMapProgram(gl,p);
        if(name==='plain_center')return;
        disableSplitAir();started.delete(name);
        dirty=true;
        return requestPass(name);
      }
      try{
        const pass=setup(p);
        pass.uniforms.resolve=resolve;
        if(rayPass){
          pass.uniforms.ray=rayPass;
          gl.uniform1i(gl.getUniformLocation(p,'cameraRay'),16);
        }
        if(name==='ground'){
          if(lastAtlas)fleet.setAtlas(lastAtlas);
          pass.tracks=gl.getUniformLocation(p,'tracks[0]');
          gl.uniform1i(gl.getUniformLocation(p,'seaMap'),2);
          close=p;local=pass;
        }else if(name==='flight'||name==='inland'){
          if(transit)releaseMapProgram(gl,transit.p);
          pass.inland=name==='inland';
          transit=pass;
        }else if(name==='plain_center'){
          plainCenter=pass;
          return;
        }else if(name==='center')center=pass;
        else{
          detail=pass;
          // Keep the central program until full coverage is ready.
          if(center)releaseMapProgram(gl,center.p);
          releasePlainCenter();
          center=null;
          started.delete('center');
        }
        history.clear();
        dirty=true;
      }finally{gl.useProgram(program)}
    }catch(error){
      if(gl.isContextLost())return;
      if(name==='plain_center'){
        console.warn('Using general central terrain',error);
        return;
      }
      if(name==='inland'){
        failedPasses.add(name);
        return requestPass('flight');
      }
      if(split){
        // A failed sector must never leave the other half on screen.
        if(name==='center'){
          failedPasses.add(name);
          return requestPass('detail');
        }
        disableSplitAir();
        started.delete(name);
        return requestPass(name);
      }
      failedPasses.add(name);
      console.warn(tr("Close-up view unavailable"),error);
      dirty=true;
    }finally{draw.terrainLinks--}
  }
  draw.warmFlight=()=>{
    if(detail||transit&&!transit.inland)return;
    return requestPass(sharedMarch&&splitAir&&!failedPasses.has('center')?'center':'flight');
  };
  const fieldCache=groundCache(gl,()=>{dirty=true});
  const antialias=createAntialias(gl,program,()=>{dirty=true});
  draw.districts=districts;
  let oceanTraffic=false,foliageIdle=0,canopy;
  draw.traffic=()=>oceanTraffic||districts.current()?.traffic;
  draw.cityStats=districts.stats;
  draw.groundStats=()=>{
    const stats=fieldCache.stats();
    stats.airBytes=buffer.bytes;
    foliageStats(gl,stats,!foliageIdle);
    stats.bytes+=stats.airBytes+stats.woodlandBytes;
    return stats;
  };
  const patchLoc=uniform('patchInfo'),patch=new Float32Array(4);
  gl.uniform1i(uniform('overview'),7);
  const atlas=gl.createTexture();
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D,atlas);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.uniform1i(uniform('mosaic'),8);
  let atlasWidth=0,atlasHeight=0,surveyRadius=1;
  draw.hiveStats=history.stats;
  draw.setAtlas=(img,v,region)=>{
    lastAtlas=img;
    fleet?.setAtlas(img);
    surveyRadius=v?v.r:1;
    history.clear();
    if(v){
      gl.uniform4f(patchLoc,v.x,v.y,v.r,1/img.width);
      patch[0]=v.x;patch[1]=v.y;patch[2]=v.r/OUTER_RATIO;patch[3]=1/img.width;
    }else{
      patch[3]=0;
      gl.uniform4f(patchLoc,0,0,1,0);
    }
    gl.activeTexture(gl.TEXTURE8);
    // Match the canvas backing store and avoid an unpremultiply copy.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    if(img&&atlasWidth===img.width&&atlasHeight===img.height){
      if(region){
        const {x,y,w,h}=region;
        // WebGL 2 can copy a subrectangle of the canvas without CPU readback.
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,x);gl.pixelStorei(gl.UNPACK_SKIP_ROWS,y);
        gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,img);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,0);gl.pixelStorei(gl.UNPACK_SKIP_ROWS,0);
      }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,img);
    }
    else if(img)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    atlasWidth=img?.width||0;atlasHeight=img?.height||0;
  };
  draw.setAtlas(null);

  function channel(id,name,w,h,format,internal,data){
    gl.activeTexture(gl.TEXTURE0+id);
    const texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(id===9)gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,internal,w,h,0,format,data instanceof Float32Array?gl.FLOAT:gl.UNSIGNED_BYTE,data);
    gl.uniform1i(uniform(name),id);return texture;
  }
  if(linearGrid)channel(9,'projectionMap',Carto.W+1,Carto.H,gl.RED,gl.R32F,encoded);
  else channel(9,'projectionMap',Carto.W,Carto.H,gl.RGBA,gl.RGBA8,encoded);
  channel(10,'profileMap',720,361,gl.RGBA,gl.RGBA8,null);
  channel(11,'windMap',720,361,gl.RGBA,gl.RGBA8,null);
  gl.activeTexture(gl.TEXTURE12);
  gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_NEAREST);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAX_LEVEL,1);
  const split=4*64**3;
  gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,64,64,64,0,gl.RGBA,gl.UNSIGNED_BYTE,noiseField.subarray(0,split));
  gl.texImage3D(gl.TEXTURE_3D,1,gl.RGBA8,32,32,32,0,gl.RGBA,gl.UNSIGNED_BYTE,noiseField.subarray(split));
  gl.uniform1i(uniform('vaporNoise'),12);
  channel(14,'ridgeMap',512,512,gl.RGBA,gl.RGBA8,packRims(polarRelief.texture(makeRidges(),offsets,shelfField())));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  function overview(image){
    history.clear();
    gl.activeTexture(gl.TEXTURE15);
    if(hiveTexture)gl.deleteTexture(hiveTexture);
    hiveTexture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,hiveTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    if(image){
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(gl.TEXTURE_2D);
    }else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    plateReady=!!image;
  }
  if(!plateReady)overview(null);
  gl.uniform1i(uniform('hiveMap'),15);
  const closeTexture=channel(13,'closeHeight',1,1,gl.RED,gl.R8,null);
  let heightRows=0,highDEM=null;
  const ceilings=new Float32Array(4),peakCache={};
  draw.setHeight=(img,x,y)=>{
    history.clear();
    buffer.invalidate();
    gl.activeTexture(gl.TEXTURE13);
    const rows=img?img.length/(1200*4):0;
    if(img&&rows===heightRows)gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,1200,rows,gl.RGBA,gl.UNSIGNED_BYTE,img);
    else if(img)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1200,rows,0,gl.RGBA,gl.UNSIGNED_BYTE,img);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,null);
    heightRows=rows;
    peakCache.dem=null;
    highDEM=img?.subarray(0,1200*1200*4)||null;
    demWindow.set([x||0,y||0,rows>1200?2:img?1:0,0]);
  };
  draw.setHeightBlend=(weight,x,y)=>{demWindow[3]=weight;shift[0]=x;shift[1]=y};
  let run='';
  draw.setWeather=feed=>{
    const {forecast}=feed.state();
    const next=forecast?forecast.time+'/'+forecast.run:'simulation';
    if(run!==next){
      run=next;
      const {bands,wind}=feed.pack();
      gl.activeTexture(gl.TEXTURE10);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,720,361,gl.RGBA,gl.UNSIGNED_BYTE,bands);
      gl.activeTexture(gl.TEXTURE11);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,720,361,gl.RGBA,gl.UNSIGNED_BYTE,cloudWindField({bands,wind},Carto));
    }
  };
  async function prepareHiveScene(geometry=true,permit=null){
    if(geometry&&!prepared.ready){
      neighbours??=makeCellSkies();
      precomputeScene(basinZones(neighbours),prepared);
    }
    if(permit&&!await permit)return false;
    if(!linked){
      linked=linkHive();
      linked.catch(()=>{linked=null});
    }
    await Promise.all([linked,prepared.ready]);
  }
  async function linkHive(){
    const batch=createShaderBatch(gl);
    // Some drivers queue even texture uploads behind pending links.
    // Yield a paint between groups on a live approach. Direct hive URLs
    // submit all programs together during the initial upload.
    async function checkpoint(){
      await batch.checkpoint();
      if(!document.hidden)await new Promise(requestAnimationFrame);
    }
    cavern=createCavern(gl,program,prepared,batch);
    if(!starting)await checkpoint();
    // A driver rejecting the optional integer hit buffer program must
    // still load the original direct terrain pass and the rest of the hive.
    const visibility=createShaderBatch(gl);
    basins=createBasins(gl,program,batch,prepared,visibility);
    void visibility.ready().catch(error=>console.warn('Basin visibility unavailable',error));
    if(!starting)await checkpoint();
    ocean=createOcean(gl,program,batch);
    mist=createMist(gl,program,batch);
    await batch.ready();
  }
  draw.keepsFrame=!!gl.getContextAttributes()?.preserveDrawingBuffer;
  const queue=mapFrameQueue(gl,draw);
  return draw;
  // The external lands are out of range at eye level inside Earth. Borrow
  // their RGBA slot for the transparent catalogue to stay within 16 units.
  function bindCatalog(layer){
    if(!layer){
      if(catalogTexture){gl.deleteTexture(catalogTexture);catalogTexture=null}
      return;
    }
    const target=gl.TEXTURE_2D;
    gl.activeTexture(gl.TEXTURE5);
    if(!catalogTexture){
      catalogTexture=gl.createTexture();catalogRevision=-1;
      gl.bindTexture(target,catalogTexture);
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }else gl.bindTexture(target,catalogTexture);
    if(catalogRevision!==layer.revision){
      const {width,height}=layer.canvas;
      if(catalogRevision<0||catalogWidth!==width||catalogHeight!==height){
        gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,layer.canvas);
        catalogWidth=width;catalogHeight=height;
      }else gl.texSubImage2D(target,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,layer.canvas);
      catalogRevision=layer.revision;
    }
    if(layer.expose){layer.expose(gl,catalogTexture);gl.useProgram(program)}
  }
  function draw(v,o,sky){
    oceanTraffic=false;canopy=null;
    beginMapFrame(gl,program);
    bindCatalog(o.catalog);
    // In the fully assembled hive the expensive Earth shader is needed
    // only under the central chart. The other meshes cover the approach.
    const probe=draw.probe;
    probe?.poll();
    const scale=o.atlas?v.flight.scale:0;
    // The district and meadow share one atlas, including during a switch
    // of ground materials. Leaving the hive is not a reason to evict it.
    // Let a known low destination cover the decode and the eight uploads.
    // Panning above the clouds alone must not allocate a woodland atlas.
    const landing=o.moving&&o.approach?.alt*20000000<1500;
    if(landing&&o.waves&&Math.hypot(o.approach.tx,o.approach.ty)<.87)
      updateSea.prepare(o.wavePaused?o.waveTime:undefined);
    const descending=scale>=32&&landing;
    if(o.woods&&(o.streetOnly||scale>512||descending)){
      if(foliageIdle){clearTimeout(foliageIdle);foliageIdle=0}
      if(descending||v.flight.alt*20000000<1500)prepareFoliage(gl);
    }else if(!foliageIdle&&foliageCache.has(gl)){
      const entry=foliageCache.get(gl);
      foliageIdle=setTimeout(()=>{
        if(foliageCache.get(gl)===entry)releaseFoliage(gl);
        foliageIdle=0;
      },4500);
    }
    if(o.streetOnly||v.flight.scale<=4)buffer.idle();
    // The district window already starts its own programs on approach.
    // A shallow cloud pass can cross 512 without ever needing either.
    if(fieldCache.needsProgram(scale,o.approach))requestPass('ground');
    if(o.streetOnly){
      draw.regionalWater=false;
      history.clear();
      // Skip tracing a second landscape, but keep the vegetation pass
      // alive on the same road mesh as we cross the horizon threshold.
      const street=terrainCamera(v);
      const fields=fieldCache.bind(scale,hiveTexture,dayTexture);
      if(meadow.visible(street.flight,fields,o.woods)){
        coastFrame(axes,street.flight,demWindow);
        canopy=meadow.draw(street,o,sky,patch,fields,axes);
      }
      gl.clearColor(.17,.24,.31,1);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.clearColor(0,0,0,0);
      probe?.begin('city');
      const marker=o.woods?gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0):null;
      districts.draw(v,o,sky,scale,canopy&&insertCanopy);
      if(canopy)insertCanopy();
      probe?.end();
      submit(marker);
      return;
    }
    const inHive=loaded&&o.hive;
    const reflect=inHive&&probe?.skip!=='ocean'&&ocean.begin(v,o,dayTexture);
    const isolated=loaded&&o.hiveFade===1&&v.flight.blend===0;
    let marker=null;
    if(!history.reuse(reflect&&isolated&&!probe?.skip,v,o,sky.sun,canvas)){
      marker=drawWorld(terrainCamera(v),o,sky,scale,inHive,isolated,reflect,probe,
        landing&&scale>0?o.approach.scale:0);
    }
    if(inHive){
      if(reflect){
        probe?.begin('ocean');ocean.finish(v,o,dayTexture);probe?.end();
      }
      if(probe?.skip!=='mist'){probe?.begin('mist');mist(v,o,dayTexture,reflect);probe?.end()}
      if(reflect){gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D,closeTexture)}
    }
    probe?.begin('city');
    // At low altitude the district pass can cover most of the world.
    // Admit the next interactive pose once its predecessor reaches this
    // pass, never while an older frame is still ahead of it.
    if(!marker&&o.moving&&!inHive&&o.districts&&v.flight.D*2e7<=700)
      marker=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    districts.draw(v,o,sky,scale,canopy&&insertCanopy);
    if(canopy)insertCanopy();
    probe?.end();
    submit(marker);
  }
  function insertCanopy(anchor,pages,terrain){
    canopy(anchor,pages,terrain);
    canopy=null;
  }
  function drawWorld(v,o,sky,scale,inHive,isolated,reflect,probe,destination){
    if(inHive||o.homeSky){
      neighbours??=makeCellSkies();
      const visible=Hive.frustum(v,canvas.width,canvas.height,Hive.lens(v));
      updateCellSkies(neighbours,v,o,sky,visible);
    }
    if(isolated)gl.clearColor(caveAir[0]*o.brightness*.01,caveAir[1]*o.brightness*.01,caveAir[2]*o.brightness*.01,1);
    gl.clear(gl.COLOR_BUFFER_BIT|(o.hive?gl.DEPTH_BUFFER_BIT:0));
    if(isolated){
      gl.clearColor(0,0,0,0);
      const bounds=chartBounds(v,canvas.width,canvas.height);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(...bounds);
    }
    const transitPass=o.moving||o.playbackPreview;
    const fast=transitPass&&o.lowMotion;
    // At country scale, avoid enabling full cloud self-shadow and a
    // high-DPI terrain pass in the same frame on small devices.
    const samples=o.volume?(fast?1:transitPass||o.quality<.9||compact||small&&o.quality<=1?3:o.quality>1?8:5):0;
    const fields=fieldCache.bind(scale,hiveTexture,dayTexture,destination);
    const lens=v.flight.scale;
    // A zero-height scissor still submits every draw and allocates the
    // full hit and air targets. Only skip those passes for proven opaque
    // coverage. Keep the stream, coast, ships and meadow up to date.
    const covered=inHive?0:districts.coveredRows(v,o,scale,canvas.height);
    const hidden=covered===canvas.height;
    if(hidden)buffer.idle();
    const coarseHit=fast||o.moving;
    // Start one octave ahead of the first regional link. Do not make
    // opening the chart or entering the hive pay for a terrain flight.
    if(!marchReady&&lens>1&&(surveyRay||parallel&&lens<=2))prepareMarch();
    const raySurvey=surveyRay&&surveyHit&&splitAir&&lens>4;
    if(!hidden&&lens>4&&(raySurvey||transit?.uniforms.resolve||detail?.uniforms.resolve||center?.uniforms.resolve||local?.uniforms.resolve)&&
       !buffer.prepare(urbanTexture,reflect?ocean.framebuffer:null)){
      // Recovery stays on the same renderer. Keep the survey available
      // while rebuilding just the programs that used floating targets.
      disableSplitAir();
      for(const [name,pass] of [['flight',transit],['ground',local],['detail',detail],['center',center]]){
        if(!pass?.uniforms.resolve)continue;
        releaseMapProgram(gl,pass.p);started.delete(pass.inland?'inland':name);
        if(name==='ground')local=close=null;
        else if(name==='flight')transit=null;
        else if(name==='center')center=null;
        else detail=null;
        requestPass(name);
      }
    }
    const mix=fieldCache.blend(scale,!!local);
    const inside=centralFootprint(v);
    const rows=!hidden&&splitAir&&(plainHit||plainCenter)&&lens>4?
      centralFootprint(v,true)?canvas.height:interiorRows(v,canvas,true):0;
    const plain=rows===canvas.height;
    // Up to 8x the moving pass has neither volumetric air nor fine ground.
    // Reuse the survey colours with the shared full-resolution hit distance.
    // Still views always request regional detail as soon as relief starts.
    const reuse=surveyRay&&splitAir&&surveyHit!==null;
    const threshold=reuse?(transitPass?8:4):2;
    const inner=lens>4&&(transit?.inland||reuse&&!transit&&transitPass&&lens>8)&&
      (inside||innerFlight(v,canvas));
    const movingPass=transit?.inland&&!inner?null:transit;
    // The survey can shade the outer sector only when both passes
    // read the same first-hit texture and share one atmosphere resolve.
    const sectors=splitAir&&sharedMarch;
    const regional=detail||(inside||sectors?center:null);
    // A settled camera can reach regional detail before its first drag.
    // Linking a redundant flight program then stalls even queued draws
    // on some drivers. Reuse the complete plate while it covers the view.
    if(!regional&&mix<1&&lens>threshold&&(scale<3000||failedPasses.has('ground')||!fields[0].texture&&Number.isFinite(fields[0].failed))){
      if((lens<=4||transitPass)&&!failedPasses.has('flight')){
        // A drag may arrive before KHR reports the queued center ready.
        // The survey covers the wait. Allow a fallback after a failed link.
        const pendingCenter=sectors&&started.has('center')&&!failedPasses.has('center');
        if(!movingPass&&!pendingCenter&&!started.has('flight')){
          requestPass(reuse&&inner&&!failedPasses.has('inland')?'inland':'flight');
        }
      }else{
        if(!failedPasses.has('center')&&(inside||sectors)){
          requestPass('center');
        }else requestPass(failedPasses.has('detail')?'flight':'detail');
      }
    }
    const cityMask=urbanCoverage(gl,urbanTexture,v.flight,o);
    draw.regionalWater=urbanCoverage.water;
    if(cityMask[3]>0)CityGeo.blockFrame(blockGrid,v.flight);
    const reach=hidden?0:terrainCeilings(ceilings,highDEM,demWindow,v,o,shift,peakCache);
    coastFrame(axes,v.flight,demWindow);
    function setView({locations,met,cameraLoc,frustumLoc,fieldLoc,detailLoc,centerLoc,catalogLoc},mode){
      const lat=sky.sun.lat*Math.PI/180;
      gl.uniform4f(catalogLoc,1/canvas.width,1/canvas.height,o.catalog?.amount||0,o.catalog?.exposure||0);
      gl.uniform4f(locations[0],v.x,v.y,v.r,canvas.height);
      gl.uniform4f(locations[1],v.s,v.c,v.a,v.flight.blend);
      gl.uniform4f(locations[2],sky.sun.lon*Math.PI/180,Math.sin(lat),Math.cos(lat),o.shading?1:0);
      // Satellite glow covers whole districts. Dim it while descending,
      // before the street renderer takes over the individual light sources.
      const glow=o.lights*.01*(1-.63*ease01((Math.log2(Math.max(1,scale))-5)/2.5));
      gl.uniform4f(locations[3],o.clouds/100,glow,o.brightness/100,o.terrain/100);
      gl.uniform4f(locations[4],o.cloudShift,o.atmosphere/100,o.glint/100,o.outer&&o.expanded&&o.atlas?1:0);
      gl.uniform4f(locations[5],o.outer?OUTER_RATIO:1.,o.fog/100,o.grid?1:0,o.atlas?1:0);
      if(locations[6]){
        const {x,y,sin,cos}=skyOrbit(sky.sun,o.atlas);
        gl.uniform4f(locations[6],x,y,sin*Math.cos(lat),cos*Math.cos(lat));
      }
      const f=v.flight,near=ease01((Math.log2(f.scale)-4)/3);
      groundFrame(gl,fieldLoc,detailLoc,fields,f);
      const volume=f.blend*ease01((Math.log2(f.scale)-3)/2);
      gl.uniform4f(cameraLoc,f.tx,f.ty,f.z,f.D);
      gl.uniform4f(frustumLoc,f.gain,near,volume,plateReady?o.hiveFade:0);
      gl.uniform2f(centerLoc,f.x0*canvas.width/innerWidth,f.y0*canvas.height/innerHeight);
      // The volume and its shadows keep their altitude throughout the
      // handover. Only the distant map exaggerates cloud parallax.
      gl.uniform4f(met,o.airtime,.00048*o.cloudHeight/100,samples,mode);
    }
    function setTerrain(u){
      gl.uniform4fv(u.demOrigin,demWindow);
      gl.uniform2fv(u.demShift,shift);
      if(!u.ray){
        gl.uniform4fv(u.demCeilings,ceilings);
        gl.uniform1f(u.demReach,reach||0);
        setTerrainMarch(gl,u.terrainMarch,o.quality,coarseHit);
      }
    }
    let marched=false,marker=null;
    function shade(u,weight=1,depth=false){
      const {p,urbanFrame,locations,swell,waterTap,homesLoc,strengthLoc,coast,blocks}=u;
      const f=v.flight;
      setView(u,p===close?1:0);
      setTerrain(u);
      if(demWindow[2]>1.5)gl.uniformMatrix4x2fv(coast,false,axes);
      gl.uniform1f(strengthLoc,o.homeSky?neighbours.strength:0);
      if(o.homeSky&&neighbours.strength)gl.uniform4fv(homesLoc,neighbours.central);
      setWater(gl,swell,o);
      gl.uniform4f(locations[7],...skyDirection(sky.moon),moonFlux(sky,o));
      gl.uniform1f(locations[8],localBearingWeight(scale));
      if(p===close){
        setWaterTap(gl,waterTap,o,'earth',f.ex,f.ey,MODEL_RADIUS_KM*1000);
      }else setWaterTap(gl,waterTap,o,'earth');
      gl.uniform4fv(urbanFrame,cityMask);
      if(cityMask[3]>0)gl.uniform4fv(blocks,blockGrid);
      renderMapPass(gl,p,weight,depth);
    }
    // At most two draws. Scissoring leaves the full-screen triangle and
    // its derivatives unchanged. Never replace an existing coverage mask.
    function bands(height,interior,full,draw){
      if(!height||!interior)return draw(full);
      if(height===canvas.height)return draw(interior);
      if(isolated||covered)return draw(full);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0,0,canvas.width,height);
      draw(interior);
      gl.scissor(0,height,canvas.width,canvas.height-height);
      draw(full);
      gl.disable(gl.SCISSOR_TEST);
    }
    function renderSurface(u,weight=1,depth=false,edge=false){
      const {p,resolve}=u;
      if(u.ray&&!marched){
        marched=true;
        function trace(pass){
          const r=pass.uniforms;
          gl.useProgram(r.p);
          setView(r,0);
          setTerrain(r);
          renderMapPass(gl,r.p);
        }
        // The shared R32F target stores distances, never colours. While
        // only time, lights or wind advance, keep the exact hits. Restrict
        // reuse to complete interior traces above the local ground blend.
        // Any change to the projection or DEM requires fresh visibility.
        const f=v.flight;
        const key=plain&&plainHit&&!isolated&&!covered&&lens<=2**8.5?
          [canvas.width,canvas.height,innerWidth,innerHeight,v.r,v.a,v.c,v.s,
           f.x0,f.y0,f.tx,f.ty,f.z,f.D,f.gain,f.scale,o.outer,o.atlas,o.quality,coarseHit,
           ...demWindow,...shift,...ceilings,reach]:null;
        if(buffer.trace(key))bands(rows,plainHit,u.ray,trace);
        // The CPU can prepare one fresh pose while the GPU shades the
        // current hit buffer. Near streets use the later district marker.
        if(o.moving&&!inHive&&v.flight.D*2e7>700)
          marker=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
        buffer.sample();
        gl.useProgram(p);
      }
      if(sharedMarch&&p===program){
        gl.uniform1i(surveyLocation,Number(!!u.ray));
        if(u.ray)gl.bindFramebuffer(gl.FRAMEBUFFER,reflect?ocean.framebuffer:null);
      }
      if(!resolve)return shade(u,weight,depth);
      // Blend once, after scattering. Only the final pass may write the
      // depth used by boats and vegetation in the camera framebuffer.
      buffer.begin();
      shade(u);
      if(edge){
        gl.useProgram(program);
        gl.uniform1i(surveyLocation,2);
        buffer.colorOnly();
        shade(mainUniforms);
      }
      buffer.read(reflect?ocean.framebuffer:null,edge);
      gl.useProgram(resolve.p);
      // The cost of the air pass follows motion even on a reused plate.
      setView(resolve.uniforms,p===close?1:transitPass||p===transit?.p?-1:0);
      renderMapPass(gl,resolve.p,weight,depth);
      buffer.end(urbanTexture,atlas);
    }
    // The city draws last. Keep the world pass under transparent streets,
    // incomplete tiles, coastal water and the distant horizon.
    if(covered){
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0,covered,canvas.width,canvas.height-covered);
    }
    probe?.begin('terrain');
    function use(pass){
      gl.useProgram(pass.p);
      gl.uniform4f(pass.uniforms.patchLoc,patch[0],patch[1],pass===innerSurvey?surveyRadius:patch[2]*OUTER_RATIO,patch[3]);
    }
    if(!hidden&&mix<1){
      const useSurvey=raySurvey&&splitAir&&transitPass&&lens<=8;
      let pass=lens>4&&!useSurvey&&(transitPass?movingPass||regional:regional||movingPass);
      // The .001 radial guard also covers the four .000053 normal taps.
      if(pass&&pass===center&&plainCenter&&splitAir&&plain)
        pass=plainCenter;
      if(pass){
        use(pass);renderSurface(pass.uniforms,1,false,pass===center&&!inside&&!plain);gl.useProgram(program);
      }else{
        mainUniforms.ray=raySurvey&&splitAir?surveyHit:null;
        const height=innerSurvey&&!mainUniforms.ray?interiorRows(v,canvas,false):0;
        // A single interior survey has no march fence. This marker
        // follows the entire previous frame, so the queue can admit one
        // fresh pose while shading. Captures still wait for the end fence.
        if(height===canvas.height&&o.moving&&!inHive&&!marker)
          marker=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
        bands(height,innerSurvey,null,part=>{
          if(part){use(part);shade(part.uniforms);gl.useProgram(program)}
          else renderSurface(mainUniforms);
        });
      }
    }
    // District paint masks the meadow locally. A distant building entering
    // the stream must never turn off the whole foreground.
    const stems=meadow.visible(v.flight,fields,o.woods);
    if(mix>0){
      use(local);
      const data=updateSea(o);
      const city=districts.current();
      const ships=fleet.prepare(v,o,patch,data,city&&!city.offline?mix*(1-city.amount):mix,axes[4]>0.);
      oceanTraffic=ships;
      gl.uniform4fv(local.tracks,fleet.tracks);
      if(!hidden)renderSurface(local.uniforms,mix,stems||ships);
      if(ships)fleet.draw(v,o,sky);
      if(stems)canopy=meadow.draw(v,o,sky,patch,fields,axes);
      else gl.useProgram(program);
    }
    probe?.end();
    if(isolated||covered)gl.disable(gl.SCISSOR_TEST);
    if(inHive){
      if(probe?.skip!=='cavern'){
        probe?.begin('rim-sky');cavern.sky(v,o);probe?.end();
      }
      if(probe?.skip!=='basins'){
        probe?.begin('basins');
        basins(v,o,dayTexture,patch,neighbours,reflect?ocean.framebuffer:null);
        probe?.end();
        if(o.moving)marker=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      }
      // The fixed rock writes depth before the glass and the ocean pass.
      if(probe?.skip!=='cavern'){
        probe?.begin('cavern');
        cavern(v,o,neighbours);
        buffer.end(urbanTexture,atlas);
        probe?.end();
      }
    }
    if(probe?.skip!=='domes'){
      probe?.begin('domes');
      if(inHive||o.homeSky)skyPoints(v,neighbours,inHive);
      luminaries(v,o,sky,inHive,dayTexture,(inHive||o.homeSky)?neighbours:null);
      if(o.outer&&o.nested&&o.shells&&v.zoom<2.35)chartCaps(v,o,reflect);
      // Draw in the air pocket before the outer glass can write depth.
      // The ocean is composited afterwards and never supplies light positions.
      lightsInCell(v,o);
      if(inHive)caps(v,o,reflect,neighbours);
      probe?.end();
    }
    return marker;
  }
  function submit(marker){
    if(catalogTexture){
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D,realmsTexture);
    }
    if(draw.probe?.skip!=='antialias'){
      draw.probe?.begin('antialias');
      antialias(dayTexture);
      draw.probe?.end();
    }
    queue.finish(marker);
  };
}

// The source writes radiance and opacity in RGBA16F and the hit distance
// in R32F. Half precision distance alone moves the fog and clips cloud
// edges. Keep one shared allocation while dragging and release it at rest
// on the chart or in a fully covered street.
// WebGL 2 also supports RGBA8 + R32UI without float colour attachments.
// This keeps the cloud loop out of the largest terrain shader on that path.
function airTarget(gl,march=false,floatAir=true){
  let fb,color,path,hit,ray,w=0,h=0,timer,lastTrace=null;
  const colorOnly=[gl.COLOR_ATTACHMENT0],both=[gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1];
  const bind=(unit,texture)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture)};
  function attach(at,format){
    const tex=gl.createTexture();
    if(!tex)return null;
    bind(3,tex);
    for(const mode of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,mode,gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D,1,format,w,h);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,at,gl.TEXTURE_2D,tex,0);
    return tex;
  }
  function release(){
    timer=0;
    lastTrace=null;
    if(!fb)return;
    gl.deleteFramebuffer(fb);gl.deleteTexture(color);gl.deleteTexture(path);
    if(hit)gl.deleteFramebuffer(hit);
    if(ray)gl.deleteTexture(ray);
    fb=color=path=hit=ray=null;
  }
  function prepare(urban,target){
    if(timer){clearTimeout(timer);timer=0}
    if(fb&&w>=gl.drawingBufferWidth&&h>=gl.drawingBufferHeight)return true;
    release();
    w=Math.ceil(gl.drawingBufferWidth/64)*64;
    h=Math.ceil(gl.drawingBufferHeight/64)*64;
    fb=gl.createFramebuffer();
    if(!fb)return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    color=attach(gl.COLOR_ATTACHMENT0,floatAir?gl.RGBA16F:gl.RGBA8);
    path=attach(gl.COLOR_ATTACHMENT1,floatAir?gl.R32F:gl.R32UI);
    gl.drawBuffers(both);
    let ok=color&&path&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    if(ok&&march){
      hit=gl.createFramebuffer();
      if(hit){
        gl.bindFramebuffer(gl.FRAMEBUFFER,hit);
        ray=attach(gl.COLOR_ATTACHMENT0,gl.R32F);
      }
      ok=!!ray&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    }
    bind(3,urban);
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    if(!ok)release();
    return ok;
  }
  function read(target,shared=false){
    // Both sectors use the unmodified march distance. Restore the second
    // attachment for subsequent passes, including displaced coastal water.
    if(shared)gl.drawBuffers(both);
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    bind(3,color);bind(8,shared?ray:path);
  }
  return {prepare,read,
    invalidate(){lastTrace=null},
    trace(key){
      if(key&&lastTrace&&key.every((value,i)=>value===lastTrace[i]))return false;
      lastTrace=key;
      gl.bindFramebuffer(gl.FRAMEBUFFER,hit);
      return true;
    },
    sample(){bind(16,ray)},
    begin(){gl.bindFramebuffer(gl.FRAMEBUFFER,fb)},
    colorOnly(){gl.drawBuffers(colorOnly)},
    end(urban,atlas){bind(3,urban);bind(8,atlas)},
    idle(){if(fb&&!timer)timer=setTimeout(release,1800)},
    get bytes(){return fb?w*h*(march?16:floatAir?12:8):0}};
}

// The ocean already retains both colour and depth. Far from the chart,
// refresh slow terrain lighting on a short cadence, keeping ripples,
// caustics, particles and fog live. No extra render target or blit.
function hiveHistory(){
  let last=null,stamp=0,lon=0,lat=0,drift=0,epoch=0,hits=0,draws=0;
  function clear(){last=null}
  function reuse(eligible,v,o,sun,canvas){
    if(!eligible||o.moving||v.zoom>.16||o.waterTap?.layer==='hive'&&o.waveTime-o.waterTap.at<2.8){clear();return false}
    const key=[canvas.width,canvas.height,v.x,v.y,v.r,v.a,v.s,v.c,v.zoom,
      o.quality,o.atlas,o.expanded,o.shading,o.terrain,o.brightness,o.lights,o.ocean,o.waterLevel,o.iceCover,
      o.fog,o.atmosphere,o.volume,o.cloudHeight,o.clouds,o.grid,o.glint,o.foam,o.waves,
      o.nested,o.shells,o.shellHeight,o.shellOpacity,o.dome,o.domeKm,o.radius,o.stars,
      o.sun,o.moon,o.sunSize,o.moonSize,o.bloom,o.autoPhase,o.phase].join('|');
    const delta=o.waveTime-stamp;
    // A whole-day scrub can leave Earth's Sun at the same longitude
    // while other systems have advanced through a different arc.
    if(last===key&&delta>0&&delta<.20&&Math.abs((o.simTime??0)-epoch)<80000&&
       Math.abs(drift-o.cloudShift)<.00025&&
       Math.abs(lon-sun.lon)<.35&&Math.abs(lat-sun.lat)<.12){
      hits++;return true;
    }
    last=key;epoch=o.simTime??0;stamp=o.waveTime;lon=sun.lon;lat=sun.lat;drift=o.cloudShift;
    draws++;return false;
  }
  return {reuse,clear,stats:()=>({hits,draws})};
}
