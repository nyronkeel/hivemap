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
function terrainCeilings(ceilings,highDEM,demWindow,v,o){
  ceilings.fill(0);
  const f=v.flight;
  if(!o.atlas||!f.gain||f.scale<32||!(f.alt*MODEL_RADIUS_KM*1000>=100))return;
  if(!demWindow[2]||!(highDEM instanceof Uint8Array)||highDEM.length!==1200*1200*4)return;
  const angle=Math.fround(v.a);
  const x=f.tx+Math.sin(angle)*v.c*f.D,y=f.ty+Math.cos(angle)*v.c*f.D;
  const r=Math.hypot(x,y);
  // Restrict the optimization to unwarped northern longitudes and
  // the fully resolved DEM interior. No ice, islands or LOD blends.
  if(!(r>=.10&&r<=.35))return;
  const u=.5+Math.atan2(x,y)/TAU-demWindow[0];
  const ix=Math.floor((u-Math.floor(u))*21600-.5);
  const iy=Math.floor(((90-Carto.latitude(r))/180-demWindow[1])*10800-.5);
  if(Math.min(ix,iy,1199-ix,1199-iy)<165)return;
  // 60 cells/degree. Bound longitude by asin(distance/r) and latitude
  // by 226 deg per unit radius. Pad for interpolation and grid rounding.
  const cells=Math.max(.00068,.000173/r);
  for(let i=0;i<3;i++){
    const radius=Math.ceil(cells*(i===0?1000:i===1?3000:8000)+2.5);
    let peak=0;
    for(let row=iy-radius;row<=iy+radius;row++){
      const end=(row*1200+ix+radius)*4;
      for(let p=end-8*radius;p<=end;p+=4)peak=Math.max(peak,highDEM[p]);
    }
    // Bilinear heights remain within the sample extrema and the
    // ridge multiplier can raise a height by at most .306 * .049.
    ceilings[i]=peak*(1.016/255);
  }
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
async function createSurface(canvas, loadingImages, compact=false) {
  const gl=mapContext(canvas);
  if (!gl) return null;
  // Query hardware limits before submitting any long-running shader jobs.
  const regionSize=basinRegionSize(gl);
  const linearGrid=!compact&&!!gl.getExtension('OES_texture_float_linear');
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
    ${terrainMaterials}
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
    uniform int terrainSteps;
    uniform float terrainQuality;
    uniform highp sampler2D closeHeight, ridgeMap, hiveMap;
    ${waterGLSL}
    const float HIVE=${Hive.span};
    uniform vec3 demOrigin;
    uniform vec3 demCeilings;
    uniform vec4 urbanFrame;
    uniform vec4 world;
    uniform vec4 view, eye, sun, material, air, moonlight;
    ${pointLightGLSL}
    uniform vec4 homeSources[8];
    uniform float homeStrength;
    out vec4 color;
    const float PI=3.14159265, TAU=6.28318531;
    float sat(float x){return clamp(x,0.,1.);}
    // The existing 3D noise holds four independent octaves. Oblique
    // slices avoid a visible 32-cell repeat on either world axis.
    uniform highp sampler3D vaporNoise;
    float noise(vec2 p) {
      return textureLod(vaporNoise,vec3(p,dot(p,vec2(.31,-.27))+.37)/32.,0.).a;
    }
    float fbm(vec2 p){
      vec4 value=textureLod(vaporNoise,vec3(p,dot(p,vec2(-.21,.38))+.73)*.25,0.);
      return dot(value,vec4(.52,.27,.14,.07));
    }
    // The address and bend frequencies match cityPlan. Approximate the
    // inverse of its junction warp; lots smaller than a pixel merge into
    // the mean roof colour before the street meshes take over.
    uniform vec4 blocks[5];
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
      vec2 filterSize=aa*count;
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
        highp uint address=uint(dot(floor(block*count),vec2(2.,1.)));
        float n=blockValue(id,21u+address);
        vec2 unit=fract(block*count);
        // Vary setbacks and lengths along each frontage. The roof ridge
        // follows the same lot address as the close-up mesh.
        float depth=blockValue(id,41u+address);
        vec2 center=vec2(.5+.124*(lot-.5),.5+.18*(depth-.5));
        vec2 roofEdge=abs(unit-center);
        vec2 limit=mix(vec2(.31+.09*(lot-.5),.16+.156*depth),vec2(.28+.12*n,.24+.156*depth),industry);
        vec2 cover=1.-smoothstep(limit-filterSize,limit+filterSize,roofEdge);
        float slope=1.-smoothstep(.42-filterSize.y,.42+filterSize.y,unit.y);
        // The same finish as cityPlan. At this scale two broad colour
        // ranges suffice. The warm tiles start at (.49 - .10) / .85.
        float finish=blockValue(id,51u+address);
        vec3 roof=mix(vec3(.265,.302,.341),vec3(.586,.627,.604),finish);
        if(finish>.459&&industry==0.)roof=vec3(.619,.359,.244)*(.84+.32*fract(11.05*finish+.3));
        roof+=sharp*(.15*(slope-.5)+.063*(unit.x-.5));
        vec3 resolved=mix(yard,roof,cover.x*cover.y*step(.07,n));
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
    vec3 settlement(vec3 base,vec2 point,float px,float dry,vec2 ray){
      if(urbanFrame.w<=0.||dry<.05)return base;
      vec2 uv=(point-urbanFrame.xy)*urbanFrame.z+.5;
      float edge=max(abs(uv.x-.5),abs(uv.y-.5));
      if(edge>=.5)return base;
      float area=textureLod(urbanMap,uv,clamp(log2(768.*urbanFrame.z/max(px,1.)),0.,6.)).r;
      area*=urbanFrame.w*dry*(1.-smoothstep(.38,.5,edge));
      if(area<=.001)return base;
      float pixel=20000000./max(px,1.);
      float density=fbm(point*23500.);
      vec3 urban=mix(vec3(.305,.332,.274),vec3(.516,.493,.465),density);
      if(blocks[2].w>0.&&pixel<blocks[2].w*.051)
        urban=cityBlocks(urban,ray,pixel,point);
      urban*=.76+.36*density+.154*noise(point*218000.);
      return mix(base,urban,area*(.52+.44*smoothstep(.26,.65,density)));
    }
    ${projectionGLSL}
    float fineHeight(vec2 st){
      // Fetch the four heights together and interpolate in high precision.
      vec2 at=clamp(st*1200.-.5,vec2(0.),vec2(1199.));
      ivec2 ij=min(ivec2(at),ivec2(1198));
      vec2 t=at-vec2(ij);
      vec4 c=texelFetch(closeHeight,ij,0);
      return mix(mix(c.r,c.g,t.x),mix(c.b,c.a,t.x),t.y);
    }
    // Same quadratic reconstruction as CityCoast.shore. Positive offshore,
    // in approximate metres. Keep the polar insert and both ice belts intact.
    ${coastGLSL}
    vec2 shoreline(vec2 uv,float radius,vec2 offsetM){
      if(demOrigin.z<1.5||radius<=.062||radius>=.827)return vec2(0.);
      vec2 st=uv-demOrigin.xy;
      st=vec2(fract(st.x)*18.,st.y*9.);
      vec2 edge=min(st,1.-st);
      float weight=smoothstep(.01,.12,min(edge.x,edge.y))*
        smoothstep(.062,.074,radius)*(1.-smoothstep(.811,.827,radius));
      if(weight<=0.)return vec2(0.);
      vec2 pos=st*1200.-coastAxes[2];
      if(coastAxes[2].x>0.){
        float distanceM=length(offsetM);
        if(distanceM<5000.)pos=mix(coastLocal(offsetM),pos,smoothstep(1000.,5000.,distanceM));
      }
      float dry=coastCoverage(pos);
      return vec2((.5-dry)*1570.,weight);
    }
    vec2 polar(vec2 plane){
      float a=eye.z;
      return diskUV(mat2(cos(a),-sin(a),sin(a),cos(a))*plane);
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
    // Continuous derivatives across the antimeridian.
    vec3 tex(sampler2D t,vec2 uv){
      vec2 dx=dFdx(uv),dy=dFdy(uv);
      dx.x-=round(dx.x);
      dy.x-=round(dy.x);
      return textureGrad(t,uv,dx*.68,dy*.68).rgb;
    }
    ${weatherGLSL}
    ${skyVolumeGLSL}
    vec2 foldUV(vec2 p){return abs(fract(.5*p)*2.-1.);}
    ${glacierGLSL}
    // Trace only the height range intersected by the ray. The cloud integral
    // terminates at the first ground hit, including on the far side of a ridge.
    float hills(vec2 xy){
      vec2 p=xy*world.x;
      if(dot(p,p)>.653){
        vec4 shore=textureLod(overview,.5+.25*p,0.);
        float land=smoothstep(.04,.31,shore.r-.37*shore.b);
        return land*shore.a*frustum.x*(.10+.28*textureLod(ridgeMap,xy*32.,0.).r);
      }
      float relief=textureLod(realms,.5+.5*p,0.).r;
      return relief*frustum.x*(.55+.45*textureLod(ridgeMap,xy*32.,0.).r);
    }
    float chartHeightAt(vec2 xy){
      float d2=dot(xy,xy);
      if(d2>=.7569){
        float d=sqrt(d2),r=d*world.x;
        float outerHeight=d<=1.05||world.x>.9||r>=1.82?0.:hills(xy);
        bool second=world.x<.9&&r>.455&&r<.57;
        if(!second&&d>=1.112)return outerHeight;
        // A single ice lookup site keeps four texture reads out of each
        // duplicated branch when the driver inlines the height function.
        vec3 shelf=second?secondShelf(xy*world.x):vec3(xy,d);
        float ice=glacierHeight(shelf.xy)*frustum.x;
        return d<=1.05?ice:mix(outerHeight,ice,beltWeight(shelf.z));
      }
      vec2 uv=diskUV(xy,true);
      float h=0.,w=0.;
      if(demOrigin.z>.5){
        vec2 st=uv-demOrigin.xy;
        st=vec2(fract(st.x)*18.,st.y*9.);
        vec2 edge=min(st,1.-st);
        w=smoothstep(.01,.12,min(edge.x,edge.y));
        if(w>0.)h=fineHeight(st);
      }
      if(w<1.)h=mix(textureLod(heightMap,vec3(uv,0.),0.).r,h,w);
      if(d2<.003844){
        float island=textureLod(ridgeMap,.5+xy*8.,0.).g;
        if(island>0.)return max(h,island*(.84+.23*textureLod(ridgeMap,xy*32.,0.).r))*frustum.x;
      }
      if(d2>.683929)h*=1.-smoothstep(.827,.85,sqrt(d2));
      if(h<=0.||frustum.y==0.)return h*frustum.x;
      float ridge=abs(noise(xy*6300.)-.5)+.46*abs(noise(xy*16800.)-.5);
      return h*frustum.x*(1.+(.306-ridge)*.049*frustum.y);
    }
    float heightAt(vec2 xy){
      return chartHeightAt(chartPoint(xy,1.));
    }
    float lunarFill(vec2 uv){
      float lat=(.5-uv.y)*PI;
      float alt=sin(lat)*moonlight.y+cos(lat)*moonlight.z*cos((uv.x-.5)*TAU-moonlight.x);
      return moonlight.w*smoothstep(-.02,.58,alt);
    }
    ${wakeGLSL}
    ${shoreGLSL}
    ${groundGLSL}
    float traceHeight(vec3 ro,vec3 rd,float cap){
      float sea=rd.z<-.00001?-ro.z/rd.z:1e5;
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
      float stride=terrainQuality<4.? .000094:terrainQuality<7.? .000046:.000031;
      float growth=terrainQuality<4.?1.126:terrainQuality<7.?1.084:1.066;
      float ripple=0.,strength=0.,clearance=0.;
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
        growth=mix(growth,groundFrame.z<180.?1.196:1.126,groundFrame.w);
      }
      // Each bound covers a full disc about the eye. Stop skipping as
      // soon as either surface in the local blend could reach the ray.
      if(demCeilings.z>0.){
        vec3 drop=(ro.z-2./METRES)-frustum.x*demCeilings;
        vec3 safe=min(vec3(1000.,3000.,8000.)/METRES,drop/max(.00001,-rd.z));
        float clearTo=max(safe.x,max(safe.y,safe.z));
        if(groundFrame.w>0.){
          float margin=groundFrame.z-strength*(6.84-ripple)-.03;
          float localSafe=margin/max(.00001,dot(groundDetail.xy,rd.xy)-rd.z);
          if(localSafe<1650.)clearTo=min(clearTo,localSafe/METRES);
        }
        clearance=max(clearance,clearTo);
      }
      // Share a single height query between the march and bisection. This
      // also avoids expanding the projection and ice code at each call site.
      float at=start,right=last;
      // Stop refining a bracket smaller than a tenth of a pixel along
      // the ray. The far endpoint stays on the terrain, even at ridges.
      float tolerance=.10/max(1.,view.z*world.x*camera.w);
      int remaining=0;
      for(int i=0;i<terrainSteps+10;i++){
        if(remaining==0){
          if(i>=terrainSteps)break;
          at+=stride;
          stride*=growth;
          if(at<=first)continue;
          at=min(at,last);
          if(at<clearance&&at<last){left=at;continue;}
        }else at=(left+right)*.5;
        float gap=rayGap(ro,rd,at,ripple,strength);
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
    }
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
      if(frustum.z>.0)surface=mix(surface,volumeFlight(ro,rd,along,surface,amount,sky),frustum.z);
      float seam=1.-smoothstep(.003,.095,abs(rd.z));
      return mix(surface,haze,seam*frustum.y*smoothstep(.003,.009,along));
    }

    // Preserve the high-frequency structure during a close flyover.
    vec3 pack(vec2 p,float f){
      vec2 st=p*vec2(1.7,2.25)+vec2(.34,.26);
      float b=texture(iceMap,foldUV(st.yx*2.85)).r;
      float v=texture(iceMap,foldUV(st+.007*f)).r;
      float g=texture(iceMap,foldUV(st*6.2)).r;
      float n=.5*b+.5*g;
      float ridge=clamp(.65+n*.45+.49*(v-.58)+.49*(f-.5),0.,1.);
      return mix(vec3(.16,.34,.45),vec3(.73,.88,.95),ridge)*(.72+.35*n);
    }
    ${caveMistGLSL}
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
    vec3 beyond(vec2 p,vec2 physical,vec2 q,float r,vec3 direction,float footprint){
      float a=eye.z,s=eye.x;
      // The coast replaces the circular source sheet before lighting.
      // Keep terrain detail, cloud sampling and the cyclone at one call
      // site: drivers that inline both branches otherwise double this pass.
      float apron=smoothstep(${Hive.ringBlend.start},${Hive.ringBlend.end},r);
      bool outer=world.x<.9;
      bool refine=outer&&air.w>.5&&patchInfo.w>0.&&apron<1.;
      vec4 bay=outer&&(!refine||apron>0.)?textureLod(overview,.5+.25*p,0.):vec4(0.);
      if(outer&&apron==1.&&bay.a==0.&&frustum.w==1.)return iceWorlds(p,r);
      float light=.82+.17*p.x-.09*p.y;
      vec3 col=bay.rgb;
      if(outer&&r<1.82&&(apron<1.||bay.a>0.)){
        // Relief carries elevation and a land mask only. Low detail
        // and frames awaiting a mosaic all keep the same coast and islands.
        vec4 mask=texture(realms,.5+.5*p);
        float glint=pow(max(0.,dot(reflect(direction,vec3(0.,0.,1.)),normalize(vec3(-.65,-.45,.61)))),22.)*air.z;
        if(refine){
          vec2 xy=p/world.x;
          vec4 plate=plateAt(xy);
          vec3 coast=plate.rgb;
          float edge=coast.g-plateAt(xy-vec2(1.)/patchInfo.z).g;
          coast*=clamp(1.0+edge*(material.w-1.)*.6,.7,1.3);
          coast+=vec3(.08,.11,.13)*glint*(1.-smoothstep(.045,.22,coast.r));
      #ifdef TRANSIT_PASS
          coast*=1.+.25*frustum.y*(fbm(xy*8300.)-.5);
      #else
          if(frustum.y>.001){
            vec2 dx=vec2(.000043,0.);
            vec4 h=vec4(0.);
            vec2 offsets[4]=vec2[4](-dx,dx,-dx.yx,dx.yx);
            for(int i=0;i<min(4,terrainSteps);++i)h[i]=hills(xy+offsets[i]);
            vec3 N=normalize(vec3(h.x-h.y,h.z-h.w,2.*dx.x));
            float grain=fbm(xy*8300.+2.*fbm(xy*540.))-.5;
            float scree=textureLod(ridgeMap,xy*271.+grain*.014,0.).r-.5;
            float strata=textureLod(iceMap,foldUV(xy*vec2(14.,19.)+.023*grain),0.).r;
            float grit=noise(xy*185000.)-.5;
            float light=dot(N,vec3(-.65,-.45,.61))-.61;
            float steep=smoothstep(.1,.55,1.-N.z+.13*scree);
            float mountain=smoothstep(.38,.86,mask.r);
            float snow=smoothstep(.52,.77,mask.r-.33*steep+.39*scree+.24*grain+.3*(strata-.6));
            vec3 rock=vec3(.29,.27,.255)*(.52+.69*strata+.43*scree);
            vec3 alpine=mix(rock,vec3(.73,.81,.875)*(.63+.51*strata),snow);
            vec3 land=mix(coast,alpine,max(.89*mountain,steep*.68));
            float shade=clamp(1.+.81*light+.48*grain+.32*scree+.146*grit,.26,1.68);
            vec3 sea=coast*(1.+.11*grain+.11*scree+.07*grit);
            if(mask.a<.99&&swell.y>0.){
              float px=footprint*world.x;
              vec4 wv=waveField(xy*740.,px/740.,.72);
              sea+=waterLight(wv,direction,normalize(vec3(-.65,-.45,.61)),smoothstep(.045,.40,coast.g-coast.r))*.67;
            }
            coast=mix(coast,mix(sea,land*shade,mask.a),frustum.y);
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
          if(dry<.999)col=seaDetail(col,p*2.7,density/2.7,glint,swell.x,swell.y);
          col=mix(col,terrain,dry);
        }
      #endif
        if(waterTap.w>0.&&dry<1.)
          col+=impactLight(physical,footprint*world.x)*(1.-dry);
        float cover=outerClouds(p)*material.x*mix(.82,.40,apron);
        float cyclone=vortex(p);
        cover=max(cover,cyclone*smoothstep(.0,.24,material.x));
        col=mix(col,vec3(.83,.91,.99),cover*(1.-frustum.z));
      }
      if(outer){
        col*=mix(light,clamp(.86+.13*p.x-.08*p.y,.62,1.12),apron)*material.z;
        if(apron<1.||frustum.w==1.&&bay.a==1.)return col;
        vec3 exterior=frustum.w>0.?iceWorlds(p,r):vec3(0.);
        if(frustum.w<1.){
          float cloud=fbm(p*5.)+.16*noise(p*25.);
          vec3 haze=mix(vec3(.015,.048,.095),vec3(.14,.265,.391),cloud)*material.z;
          exterior=mix(haze,exterior,frustum.w);
          // Haze follows the true divide. A radial cutoff obscures only
          // the six corners and makes the shelf look like an empty disk.
          float retreat=1.-bay.a;
          col=mix(col,haze,retreat*(1.-frustum.w)*min(.97,.69+.26*world.y));
        }
        return mix(exterior,col,bay.a);
      }
      float f=fbm(p*8.);
      float px=view.z*max(.12,-direction.z);
      float detail=icePlate(p,px);
      col=mix(vec3(.16,.39,.55),vec3(.80,.91,.98),smoothstep(.24,.74,detail));
      if(px>340.)col=mix(col,pack(p,f),smoothstep(340.,2300.,px));
      col*=light*material.z;
      float horizon=1.-smoothstep(-s*1.55-.08,-s*.55,q.y);
      float fog=smoothstep(1.13,1.205,r+.028*world.y+.035*(f-.5)+.055*(.5-detail));
      float vapor=textureLod(vaporNoise,vec3(.24+p.x*.48+air.x*.05,.44+p.y*.63,.17),0.).r;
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
      float lon=(uv.x-.5)*TAU, lat=(.5-uv.y)*PI;
      float land=tex(landMap,uv).r;
      vec3 albedo=world.w>.5?vec3(0.):tex(dayMap,uv);
      vec2 ux=dFdx(uv),uy=dFdy(uv);
      ux.x-=round(ux.x);uy.x-=round(uy.x);
      float h=textureGrad(heightMap,vec3(uv,0.),ux*.68,uy*.68).r;
      float detail=noise(p/world.x*4800.);
      float l=textureLod(heightMap,vec3(uv-vec2(.00052,.00048),0.),1.).r;
      float m=textureLod(heightMap,vec3(uv+vec2(.00052,.00048),0.),1.).r;
      float relief=clamp((l-m)*4.7+(detail-.5)*min(h*3.,.22),-.6,.8);
      // Use physical coordinates before the ice and map UV warps. At
      // local scale use the true solar altitude for dawn and dusk.
      vec2 lightDir=physical-solarFoot.xy;
      vec2 axes=vec2(dot(lightDir,solarFoot.zw),
                     dot(lightDir,vec2(solarFoot.w,-solarFoot.z))*${daylightAspect});
      float alt=max(-1.,1.-dot(axes,axes));
      if(eye.w>0.)alt=mix(alt,sin(lat)*sun.y+cos(lat)*sun.z*cos(lon-sun.x),eye.w);
      float daylight=mix(1.,smoothstep(-.19,.25,alt),sun.w);
      float lit=mix(1.,.76+.40*sqrt(max(0.,alt)),sun.w);
      float pole=world.w*(1.-smoothstep(.046,.18,r));
      float mist=material.x*(1.-pole*.84)*(1.-.52*smoothstep(.59,.92,r));
      vec3 soil=albedo*vec3(1.11,1.24,1.13)+vec3(.019,.04,.019);
      soil*=max(.25,1.+relief*material.w);
      vec3 water=vec3(.018,.10,.235)+albedo*vec3(.9,1.27,1.14);
      water+=vec3(.012,.065,.09)*smoothstep(.05,.4,albedo.b-albedo.r);
      float ripple=noise(p/world.x*vec2(120.,210.))-.5;
      float gleam=exp(-13.*dot(lightDir,lightDir))*smoothstep(.02,.42,alt)*(1.-frustum.y);
      water+=vec3(1.,.75,.41)*gleam*(.36+ripple*.23)*air.z;
      vec3 surface=mix(water,soil,land);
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
        if(r<.062){
          float island=textureLod(ridgeMap,.5+xy*8.,0.).g;
          h=max(h,island);
          land=max(land,smoothstep(.001,.068,island));
        }
        if(r>.827){
          float iceRim=shelfBase(xy);
          float replace=smoothstep(.827,.85,r);
          h=mix(h,iceRim,replace);
          land=mix(land,smoothstep(.002,.063,iceRim),replace);
          relief*=1.-replace;
        }
        float slope=1.+relief*(material.w-.65)*smoothstep(.056,.18,r)*.65;
        vec3 terrain=photo.rgb*slope;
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
      #ifdef TRANSIT_PASS
        if(frustum.y>.001){
          float ridge=fbm(xy*5600.)-.49;
          float grain=noise(xy*72000.)-.5;
          terrain*=1.+(.42*ridge+.10*grain)*frustum.y;
          if(land<.99&&swell.y>0.){
            float px=footprint*world.x;
            vec4 w=waveField(xy*740.,px/740.,.68);
            terrain+=waterLight(w,direction,flightSun(xy),.35)*smoothstep(850.,2800.,px)*.74*(1.-land)*frustum.y;
          }
        }
      #else
        if(frustum.y>.001){
          // High frequency detail is generated in equal world units on both axes.
          const float d=.000053;
          const vec2 taps[4]=vec2[4](vec2(d,0.),vec2(-d,0.),vec2(0.,d),vec2(0.,-d));
          vec2 slopeXY=vec2(0.);
          for(int i=0;i<min(4,terrainSteps);++i)slopeXY+=taps[i]*chartHeightAt(xy+taps[i]);
          vec3 normal=normalize(vec3(-slopeXY,2.*d*d));
          vec3 light=normalize(mix(vec3(-.69,-.47,.66),flightSun(xy),sun.w));
          float diffuse=max(.0,dot(normal,light));
          float ridge=fbm(xy*5600.+fbm(xy*450.)*2.)-.49;
          float grit=noise(xy*72000.)-.5;
          // Cross-fade two rock scales. Keep individual scree grains stationary
          // on the slope while the lighting changes with the viewing angle.
          vec2 face=xy*21000.+3.3*vec2(ridge,noise(xy*8200.));
          float crags=abs(fbm(face)-.5);
          float scree=fbm(mat2(.73,.64,-.64,.73)*face*3.)-.49;
          float steep=smoothstep(.015,.28,1.-normal.z);
          float fissure=1.-smoothstep(.0,.045,crags);
          float forests=fbm(xy*48000.+ridge*3.)-.46;
          float shadow=clamp(1.+.82*(diffuse-max(0.,light.z))+.39*ridge+.11*grit,.42,1.66);
          vec3 bed=mix(terrain,mix(terrain,vec3(.35,.32,.276),.35),steep);
          vec3 rock=bed*shadow*(1.+.31*scree+.21*forests+.06*grit-.125*fissure*steep);
          rock+=vec3(.02,.022,.008)*forests*max(0.,normal.z);
          float alpine=smoothstep(.53,.87,h+ridge*.19);
          float strata=textureLod(iceMap,foldUV(xy*vec2(4.8,6.4)+ridge*.008),0.).r;
          float flake=textureLod(iceMap,foldUV(xy.yx*vec2(29.,39.)+scree*.002),0.).r;
          float ledge=steep+.66*ridge+.34*scree+.52*(.6-strata);
          vec3 snow=vec3(.78,.845,.91)*(.63+.44*strata+.20*flake);
          vec3 stone=vec3(.286,.251,.23)*(.58+.67*strata+.24*flake+.7*scree);
          vec3 alpineStone=mix(snow,stone,smoothstep(.26,.88,ledge));
          rock=mix(rock,alpineStone*shadow,.88*alpine);
          vec3 ocean=terrain*(.99+.12*ridge+.044*grit);
          if(land<.99&&swell.y>0.){
            float px=footprint*world.x;
            float shelf=smoothstep(.045,.40,terrain.g-terrain.r);
            vec4 ripples=waveField(xy*740.,px/740.,.68);
            if(px>7800.)ripples+=.48*waveField(xy.yx*5900.,px/5900.,.83)*smoothstep(7800.,21000.,px);
            ocean+=waterLight(ripples,direction,light,shelf)*smoothstep(850.,2800.,px)*.74;
          }
          float glitter=pow(max(0.,dot(reflect(direction,vec3(0.,0.,1.)),light)),35.);
          ocean+=vec3(.61,.56,.45)*glitter*(.49+.71*ridge)*air.z;
          terrain=mix(terrain,mix(ocean,rock,land),frustum.y);
        }
      #endif
        terrain+=vec3(.92,.73,.45)*gleam*(.35+.2*ripple)*air.z*(1.-land);
        surface=terrain;
      }
      float wet=1.-land;
      #ifdef TRANSIT_PASS
      // Two scale bands from the same material array as the settled view.
      float density=footprint*world.x;
      float kind=land<.5?5.:h>.14?3.:surface.r-surface.b>.1?1.:4.;
      float grain=swatch(p/world.x*9.,kind,density/9.)+.52*swatch(p/world.x*63.,kind,density/63.);
      surface*=1.+.61*grain;
      #else
      // Reconstruct photo-scale detail after the projection, before shadow,
      // clouds and night lighting. Coast colours preserve sub-pixel islands.
      float density=footprint*world.x;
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
            vec2 edge=min(st,1.-st);
            hei=mix(h,fineHeight(st),smoothstep(.01,.12,min(edge.x,edge.y)));
          }
          dry=landDetail(surface,p/world.x,density,hei,abs(relief)*.49,material.w);
        }
        if(soilWeight<.999)surface=seaDetail(surface,p/world.x,density,gleam*air.z,swell.x,swell.y);
        surface=mix(surface,dry,soilWeight);
      }
      #endif
      if(world.w>.5&&land>.001&&frustum.x>0.){
        float snow=smoothstep(.46,.69,min(surface.r,surface.b));
        float sand=smoothstep(.055,.175,surface.r-surface.b);
        surface=mix(surface,regionalDetail(surface,p/world.x,density,hitHeight/frustum.x,snow,sand),land);
      }
      #ifndef SURVEY_PASS
        // The urban mask starts at scale 32, well outside the overview.
        surface=settlement(surface,physical,density,land,direction.xy*(rayT*METRES));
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
        // Emphasise the moving pool of daylight in the overview. The
        // geographic terminator, city lights and local sky keep their UTC.
        float surveyGlow=1.-eye.w;
        float pool=surveyGlow*max(alt,0.)*(1.-smoothstep(.01,.38,dot(lightDir,lightDir)));
        result+=vec3(.078,.046,.016)*pool;
        if(daylight<1.){
          float moon=lunarFill(uv);
          vec3 night=vec3(.037,.059,.099)+surface*vec3(.31,.41,.54);
          night+=moon*(vec3(.028,.045,.065)+.17*surface);
          night*=1.-.37*surveyGlow;
          if(material.y>0.){
            float lights=textureGrad(lightMap,uv,ux*.68,uy*.68).r;
            float glow=textureLod(lightMap,uv,3.).r;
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
        float dusk=exp(-abs(alt)*9.)*sun.w*(1.-pole);
        result+=vec3(.22,.067,.012)*dusk*(.3+.7*mist);
      }
      float far=smoothstep(-.15,1.,-plane.y);
      float skyFill=1.-.53*sun.w*(1.-daylight)*(1.-eye.w);
      result+=(vec3(.069,.235,.40)*air.y*far*(.2+.65*r)+vec3(.022,.048,.083)*(1.-s))*skyFill;
      // Roll off bright snow before quantisation to retain sunlit relief.
      vec3 highlight=max(result-.77,0.);
      return result-highlight+highlight/(1.+4.35*highlight);
    }
    void main(){
      vec2 q=(vec2(gl_FragCoord.x,view.w-gl_FragCoord.y)-view.xy)/view.z;
      float s=eye.x,c=eye.y,a=eye.z;
      // One pinhole ray at every distance, even at zero terrain gain.
      vec2 right=vec2(cos(a),-sin(a)),along=vec2(sin(a),cos(a));
      vec3 origin=eyeOrigin;
      vec3 direction=normalize(eyeRay);
      float cap=max(.065,camera.w*9.);
      float rayT=traceHeight(origin,direction,cap);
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
      if(!sky)p=chartPoint(p,world.x);
      vec2 plane=vec2(dot(right,p),dot(along,p));
      q=plane*vec2(1.,s);
      float r=length(p);
      float fadeY=eye.w==1.?1.:world.x<.9?smoothstep(-2.01*s-.13,-1.60*s,q.y)
                            :smoothstep(-1.48*s-.13,-1.03*s+.05,q.y);
      float fade=mix(fadeY,1.,max(eye.w,smoothstep(.46,.93,s)));
      fade=mix(fade,1.,frustum.w);
      if(fade<.001)discard;
      // Keep the ray marcher at one call site. Software GL implementations
      // inline the entire volume shader at each call during compilation.
      bool central=!sky&&r<=world.x;
      vec3 result=vec3(0.);
      if(!sky){
        float d=r/world.x;
        bool second=world.x<.9&&r>.455&&r<.57;
        vec3 shelf=second?secondShelf(p):vec3(p/world.x,d);
        float ice=beltWeight(shelf.z);
        #ifdef GROUND_PASS
          float distanceM=rayT*METRES;
          result=localSurface(physical,direction,distanceM,origin.z+rayT*direction.z,ice);
          rayT=distanceM/METRES;
        #else
          // Project one unit of the map at the actual hit distance.
          // A grazing ray spans many more waves per pixel than a vertical ray.
          float footprint=view.z*max(.001,abs(direction.z))*camera.w/max(1.e-8,rayT);
          if(ice<1.){
            if(central)result=innerColor(plane,physical,p,r,s,direction,footprint,origin.z+rayT*direction.z,rayT)*material.z;
            else result=beyond(p,physical,q,r,direction,footprint);
          }
          if(ice>0.)result=mix(result,shelfColor(shelf.xy,shelf.z,direction,second)*material.z,ice);
          // Use the chart radius to pick the belt, but actual physical
          // distances for irradiance. Preserve Earth's UTC terminator.
          if(homeStrength>0.&&d>.966&&r<1.6){
            vec2 site=physical*world.x;
            vec3 normal=vec3(0.,0.,1.);
            float amount=homeStrength*smoothstep(.966,1.069,d)*(1.-smoothstep(1.13,1.6,r));
            // Both sides of the second crest receive diffuse light from
            // their respective skies. Crossfade only within the ice.
            float t=smoothstep(233./448.-.011,233./448.+.011,r);
            vec3 outer=result,inner=result;
            if(t>0.)outer=lightLand(result,site,normal,homeSources[0],homeSources[1],homeSources[2],homeSources[3],amount);
            if(t<1.)inner=lightLand(result,site,normal,homeSources[4],homeSources[5],homeSources[6],homeSources[7],amount);
            result=mix(inner,outer,t);
          }
        #endif
      }
      if(eye.w>0.)result=aerial(result,origin,direction,rayT,material.x,sky);
      #ifdef GROUND_PASS
        float forward=-(dot(direction.xy,vec2(sin(a),cos(a)))*c+direction.z*s);
        gl_FragDepth=1.-2./(2.+max(0.,rayT*METRES*forward));
      #endif
      color=vec4(result,sky?eye.w:mix(fade,1.,1.-smoothstep(1.05,1.112,r/world.x)));
    }`;
  shader(gl.VERTEX_SHADER,vertex);
  function variant(define){
    return define?fragment.replace('#version 300 es','#version 300 es\n#define '+define):fragment;
  }
  shader(gl.FRAGMENT_SHADER,variant('SURVEY_PASS'));
  const {program}=earthPass;
  function terrainProgram(batch,name){
    const job=batch.begin(name);
    job.shader(gl.VERTEX_SHADER,vertex);
    job.shader(gl.FRAGMENT_SHADER,variant(name==='ground'?'GROUND_PASS':name==='flight'?'TRANSIT_PASS':''));
    return job.program;
  }
  function readHive(){
    return Promise.allSettled([hiveImage('hive',small?1024:2048),hiveImage('basin',2048),
      hiveImage('ledge',small?512:1024)]);
  }
  const small=compact||innerWidth<700||navigator.deviceMemory<=4;
  draw.compact=compact;
  let caps,cavern,basins,mist,ocean,neighbours,linked,retryTimer=0,retried=false;
  const skyPoints=createSkyPoints(gl,program,shaders);
  const prepared={pending:true,regionSize};
  if(location.hash==='#hive')warmHive(true);
  const chartCaps=createChartCaps(gl,program,shaders);
  const lightsInCell=createCellLights(gl,program,shaders);
  const updateSea=seaBands(gl);
  const districts=createDistricts(gl,program,()=>fleet,updateSea);
  let cityStarted=false;
  let dayTexture,urbanTexture,realmsTexture,catalogTexture,catalogRevision,catalogWidth,catalogHeight,stopped=false;
  const uniform = key => gl.getUniformLocation(program, key);
  const keys = ['day','elevation','lights','urban','land','realms','ice'];
  const names = ['dayMap','heightMap','lightMap','urbanMap','landMap','realms','iceMap'];
  function uploadImage(images,key,i){
    const mono = i !== 0 && i!==5;
    const fmt = mono ? gl.RED : i===5 ? gl.RGBA : gl.RGB;
    const texture=gl.createTexture();
    if(!i)dayTexture=texture;
    if(i===3)urbanTexture=texture;
    if(key==='realms')realmsTexture=texture;
    gl.activeTexture(gl.TEXTURE0+i);
    if(i===1){
      // Elevation and photographic detail share a single R8 array sampler.
      // This also works on devices limited to 16 fragment texture units.
      const target=gl.TEXTURE_2D_ARRAY,w=images.elevation.width,h=images.elevation.height;
      const layers=images.materials?[images.elevation,images.materials]:[images.elevation];
      gl.bindTexture(target,texture);
      gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage3D(target,1+Math.floor(Math.log2(w)),gl.R8,w,h,layers.length);
      layers.forEach((image,z)=>gl.texSubImage3D(target,0,0,0,z,w,h,1,gl.RED,gl.UNSIGNED_BYTE,image));
      gl.generateMipmap(target);
      return;
    }
    gl.bindTexture(gl.TEXTURE_2D,texture);
    if(i===5)gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    // Allocate the single-channel city mask on first descent.
    if(key==='urban')gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,mono?gl.R8:fmt,fmt,gl.UNSIGNED_BYTE,images[key]);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  // Texture uploads need no linked program. Queue the first images while
  // shaders and relief are in progress. Hand the browser an opportunity to
  // process input and paint between expensive driver calls.
  async function uploadBase(images){
    let slice=performance.now();
    for(let i=0;i<keys.length;i++){
      if(stopped||gl.isContextLost())throw Error('WebGL texture upload interrupted');
      uploadImage(images,keys[i],i);
      // Only elevation and the ring relief are read back on the CPU.
      // Release decoded bitmap copies before the much larger cave upload.
      const discard=i===1?'materials':keys[i];
      if(discard!=='realms'&&images[discard]){
        images[discard].close?.();
        delete images[discard];
      }
      if(i+1<keys.length&&performance.now()-slice>=6){
        await yieldToInput();
        slice=performance.now();
      }
    }
    return images;
  }
  const [images,{noise:noiseField,offsets,encoded}]=await Promise.all([
    Promise.resolve(loadingImages).then(uploadBase),prepareFields(linearGrid),
    shaders.ready()
  ]).catch(error=>{stopped=true;throw error});
  gl.useProgram(program);
  names.forEach((name,i)=>gl.uniform1i(uniform(name),i));
  function viewUniforms(p){
    const loc=k=>gl.getUniformLocation(p,k);
    gl.uniform1i(loc('terrainSteps'),84);
    return {p,terrainQuality:loc('terrainQuality'),locations:['view','eye','sun','material','air','world','solarFoot','moonlight'].map(loc),
      cameraLoc:loc('camera'),frustumLoc:loc('terrainLens'),centerLoc:loc('centerPx'),catalogLoc:loc('catalog'),
      homesLoc:loc('homeSources[0]'),strengthLoc:loc('homeStrength'),
      fieldLoc:loc('groundFrame'),detailLoc:loc('groundDetail'),swell:loc('swell'),waterTap:loc('waterTap'),met:loc('met'),
      urbanFrame:loc('urbanFrame'),blocks:loc('blocks[0]'),demOrigin:loc('demOrigin'),demCeilings:loc('demCeilings'),patchLoc:loc('patchInfo'),coast:loc('coastAxes')};
  }
  const mainUniforms=viewUniforms(program),demWindow=new Float32Array(3),axes=new Float32Array(8);
  const blockGrid=new Float32Array(20);
  let local,fleet,transit,detail,close,lastAtlas;
  function setup(p){
    gl.useProgram(p);
    const samplers=[...names,'overview','mosaic','projectionMap','profileMap','windMap',
      'vaporNoise','closeHeight','ridgeMap','hiveMap'];
    samplers.forEach((name,i)=>gl.uniform1i(gl.getUniformLocation(p,name),i));
    return {p,uniforms:viewUniforms(p)};
  }
  // Some drivers serialize every GL command behind a pending link. Only
  // request the next range when the camera actually approaches it.
  const started=new Set();
  const failedPasses=new Set();
  async function requestPass(name){
    if(started.has(name)||gl.isContextLost())return;
    started.add(name);
    try{
      const batch=createShaderBatch(gl),p=terrainProgram(batch,name);
      const hulls=name==='ground'?vesselProgram(gl,batch):null;
      await batch.ready();
      if(gl.isContextLost())return;
      try{
        const pass=setup(p);
        if(name==='ground'){
          fleet=createFleet(gl,hulls);
          if(lastAtlas)fleet.setAtlas(lastAtlas);
          pass.tracks=gl.getUniformLocation(p,'tracks[0]');
          gl.uniform1i(gl.getUniformLocation(p,'seaMap'),2);
          close=p;local=pass;
        }else if(name==='flight')transit=pass;
        else detail=pass;
        history.clear();
        dirty=true;
      }finally{gl.useProgram(program)}
    }catch(error){
      if(gl.isContextLost())return;
      failedPasses.add(name);
      console.warn(tr("Close-up view unavailable"),error);
      dirty=true;
    }
  }
  const fieldCache=groundCache(gl,()=>{dirty=true});
  const meadow=createMeadow(gl,program);
  const antialias=createAntialias(gl,program,()=>{dirty=true});
  draw.districts=districts;
  let oceanTraffic=false;
  draw.traffic=()=>oceanTraffic||districts.current()?.traffic;
  draw.cityStats=districts.stats;
  draw.groundStats=fieldCache.stats;
  const patchLoc=uniform('patchInfo'),patch=new Float32Array(4);
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,images.overview);
  images.overview.close?.();
  delete images.overview;
  gl.uniform1i(uniform('overview'),7);
  const atlas=gl.createTexture();
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D,atlas);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.uniform1i(uniform('mosaic'),8);
  let atlasWidth=0,atlasHeight=0;
  const history=hiveHistory();
  draw.hiveStats=history.stats;
  draw.setAtlas=(img,v,region)=>{
    lastAtlas=img;
    fleet?.setAtlas(img);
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
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,32,32,32,0,gl.RGBA,gl.UNSIGNED_BYTE,noiseField);
  gl.uniform1i(uniform('vaporNoise'),12);
  const demOrigin=uniform('demOrigin');
  channel(14,'ridgeMap',512,512,gl.RGBA,gl.RGBA8,packRims(polarRelief.texture(makeRidges(),offsets,shelfField())));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  let loaded=false,loading=false,wanted=false,releaseTimer=0,hiveTexture=null;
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
    loaded=!!image;
  }
  overview(null);
  gl.uniform1i(uniform('hiveMap'),15);
  const closeTexture=channel(13,'closeHeight',1,1,gl.RED,gl.R8,null);
  let heightRows=0,highDEM=null;
  const ceilings=new Float32Array(3);
  draw.setHeight=(img,x,y)=>{
    history.clear();
    gl.activeTexture(gl.TEXTURE13);
    const rows=img?img.length/(1200*4):0;
    if(img&&rows===heightRows)gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,1200,rows,gl.RGBA,gl.UNSIGNED_BYTE,img);
    else if(img)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1200,rows,0,gl.RGBA,gl.UNSIGNED_BYTE,img);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,null);
    heightRows=rows;
    highDEM=img?.subarray(0,1200*1200*4)||null;
    demWindow.set([x||0,y||0,rows>1200?2:img?1:0]);gl.uniform3fv(demOrigin,demWindow);
  };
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
  // The default Earth view needs none of the cave programs.
  // Link the whole group once on approach, overlapping asset reads.

  async function prepareHiveScene(geometry=true){
    if(geometry&&!prepared.ready){
      neighbours??=makeCellSkies();
      precomputeScene(basinZones(neighbours),prepared);
    }
    if(!linked){
      linked=linkHive();
      linked.catch(()=>{linked=null});
    }
    await Promise.all([linked,prepared.ready]);
  }
  function warmHive(geometry){
    // A speculative failure is retried and reported on actual entry.
    prepareHiveScene(geometry).catch(()=>{});
  }
  async function linkHive(){
    const batch=createShaderBatch(gl);
    caps=createShells(gl,program,prepared,batch);
    cavern=createCavern(gl,program,prepared,batch);
    basins=createBasins(gl,program,batch,prepared);
    ocean=createOcean(gl,program,batch);
    mist=createMist(gl,program,batch);
    await batch.ready();
  }
  async function arrive(){
    loading=true;
    const [[surface,bed,ledge],[ready]]=await Promise.all([
      readHive(),Promise.allSettled([prepareHiveScene()])
    ]);
    try{
      if(!wanted||gl.isContextLost())return;
      if(ready.status==='rejected')throw ready.reason;
      if(surface.status==='rejected'||bed.status==='rejected'||ledge.status==='rejected')
        throw surface.reason||bed.reason||ledge.reason;
      neighbours??=makeCellSkies();
      basins.upload(bed.value,dayTexture,neighbours);
      bed.value.close?.();bed.value=null;
      cavern.stone(ledge.value,dayTexture);
      ledge.value?.close?.();ledge.value=null;
      overview(surface.value);retried=false;dirty=true;
    }catch(error){
      console.warn(error);
      if(retried&&renderer===draw){
        // Keep controls live on the covered side. A new request may retry.
        if(goal.zoom<.84){
          Object.assign(goal,{...cam,zoom:Math.max(.84,cam.zoom)});
          matchMode();dirty=true;
        }
        notice(tr("Couldn’t load the hive"));
      }else{
        retryTimer=setTimeout(()=>{
          retryTimer=0;
          if(wanted&&renderer===draw&&!gl.isContextLost()){
            retried=true;dirty=true;
          }
        },5000);
      }
    }finally{
      surface.value?.close?.();bed.value?.close?.();ledge.value?.close?.();
      loading=false;
    }
  }
  // Don't keep a separate 3D terrain cache for the neighbouring worlds.
  // A short grace period avoids re-decoding on every crossing of the threshold.
  // Hold the approach at the last fully covered zoom until both the basin
  // and its material have reached the GPU, including between retry attempts.
  draw.hivePending=()=>!loaded&&!gl.isContextLost();
  draw.prepareHive=show=>{
    wanted=show;
    if(!show){
      clearTimeout(retryTimer);retryTimer=0;retried=false;
      if(loaded&&!releaseTimer)releaseTimer=setTimeout(()=>{
        releaseTimer=0;
        if(!wanted&&!gl.isContextLost()){
          overview(null);caps.release();cavern.release();basins.release();mist.release();ocean.release();
          skyPoints.release();
        }
      },2200);
      return;
    }
    if(releaseTimer){clearTimeout(releaseTimer);releaseTimer=0}
    if(loaded||loading||retryTimer||retried&&goal.zoom>=.84)return;
    return arrive();
  };
  // Compile and prepare vertices after first paint. Leave textures and
  // framebuffers unallocated until the user actually approaches the cave.
  draw.warmHive=()=>{
    if(!loading&&!gl.isContextLost())warmHive(true);
  };
  if(location.hash==='#hive')await draw.prepareHive(true);
  draw.keepsFrame=!!gl.getContextAttributes()?.preserveDrawingBuffer;
  const queue=mapFrameQueue(gl,draw,compact);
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
  }
  function draw(v,o,sky){
    oceanTraffic=false;
    beginMapFrame(gl,program);
    bindCatalog(o.catalog);
    // In the fully assembled hive the expensive Earth shader is needed
    // only under the central chart. The other meshes cover the approach.
    const probe=draw.probe;
    probe?.poll();
    const scale=o.atlas?v.flight.scale:0;
    if(scale>512){
      requestPass('ground');
      if(o.districts&&!cityStarted){cityStarted=true;districts.warm()}
    }
    if(o.streetOnly){
      history.clear();
      // The street pass owns the horizon. Never trace the same street
      // through the globe-scale elevation map or allocate a grass pass.
      gl.clearColor(.17,.24,.31,1);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.clearColor(0,0,0,0);
      probe?.begin('city');districts.draw(v,o,sky,scale);probe?.end();
      submit();
      return;
    }
    const inHive=loaded&&o.hive;
    const reflect=inHive&&probe?.skip!=='ocean'&&ocean.begin(v,o,dayTexture);
    const isolated=loaded&&o.hiveFade===1&&v.flight.blend===0;
    if(!history.reuse(reflect&&isolated&&!probe?.skip,v,o,sky.sun,canvas)){
      drawWorld(terrainCamera(v),o,sky,scale,inHive,isolated,reflect,probe);
    }
    if(inHive){
      if(reflect){
        probe?.begin('ocean');ocean.finish(v,o,dayTexture);probe?.end();
      }
      if(probe?.skip!=='mist'){probe?.begin('mist');mist(v,o,dayTexture,reflect);probe?.end()}
      if(reflect){gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D,closeTexture)}
    }
    probe?.begin('city');districts.draw(v,o,sky,scale);probe?.end();
    submit();
  }
  function drawWorld(v,o,sky,scale,inHive,isolated,reflect,probe){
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
    const samples=o.volume?(fast?1:transitPass||o.quality<.9||compact||small&&o.quality<=1?3:o.quality>1?8:5):1;
    const fields=fieldCache.bind(scale,hiveTexture,dayTexture);
    const mix=local&&scale>0?fields[0].amount*ease01((Math.log2(scale)-10.1)/1.4):0;
    const lens=v.flight.scale;
    // A deep link can skip the middle distance entirely. Only prepare
    // terrain there if the local texture or its shader cannot be used.
    if(lens>2&&(scale<3000||failedPasses.has('ground')||!fields[0].texture&&Number.isFinite(fields[0].failed))){
      const next=lens<=4||transitPass?'flight':'detail';
      requestPass(failedPasses.has(next)?(next==='flight'?'detail':'flight'):next);
    }
    const cityMask=urbanCoverage(gl,urbanTexture,v.flight,o);
    if(cityMask[3]>0)CityGeo.blockFrame(blockGrid,v.flight);
    terrainCeilings(ceilings,highDEM,demWindow,v,o);
    coastFrame(axes,v.flight,demWindow);
    function renderSurface({p,urbanFrame,demCeilings,terrainQuality,locations,swell,waterTap,met,cameraLoc,frustumLoc,fieldLoc,detailLoc,centerLoc,homesLoc,strengthLoc,catalogLoc,coast,blocks},weight=1,depth=false){
      gl.uniform3fv(demCeilings,ceilings);
      if(demWindow[2]>1.5)gl.uniformMatrix4x2fv(coast,false,axes);
      const lat=sky.sun.lat*Math.PI/180;
      gl.uniform4f(catalogLoc,1/canvas.width,1/canvas.height,o.catalog?.amount||0,o.catalog?.exposure||0);
      gl.uniform1f(strengthLoc,o.homeSky?neighbours.strength:0);
      if(o.homeSky&&neighbours.strength)gl.uniform4fv(homesLoc,neighbours.central);
      setWater(gl,swell,o);
      gl.uniform4f(locations[0],v.x,v.y,v.r,canvas.height);
      gl.uniform4f(locations[1],v.s,v.c,v.a,v.flight.blend);
      gl.uniform4f(locations[2],sky.sun.lon*Math.PI/180,Math.sin(lat),Math.cos(lat),o.shading?1:0);
      const declination=sky.moon.lat*RAD;
      gl.uniform4f(locations[7],sky.moon.lon*RAD,Math.sin(declination),Math.cos(declination),
        o.moon&&o.shading?.5-.5*Math.cos(TAU*(o.autoPhase?sky.phase:o.phase*.01)):0);
      // Satellite glow covers whole districts. Dim it while descending,
      // before the street renderer takes over the individual light sources.
      const glow=o.lights*.01*(1-.63*ease01((Math.log2(Math.max(1,scale))-5)/2.5));
      gl.uniform4f(locations[3],o.clouds/100,glow,o.brightness/100,o.terrain/100);
      gl.uniform4f(locations[4],o.cloudShift,o.atmosphere/100,o.glint/100,o.outer&&o.expanded&&o.atlas?1:0);
      gl.uniform4f(locations[5],o.outer?OUTER_RATIO:1.,o.fog/100,o.grid?1:0,o.atlas?1:0);
      if(locations[6]){
        const {u,w,ax,ay}=daylightEllipse(sky.sun,o.atlas);
        gl.uniform4f(locations[6],u,w,ax,ay);
      }
      const radius=v.r*(o.outer?OUTER_RATIO:1);
      const f=v.flight,near=ease01((Math.log2(f.scale)-4)/3);
      if(p===close){
        setWaterTap(gl,waterTap,o,'earth',f.ex,f.ey,MODEL_RADIUS_KM*1000);
      }else setWaterTap(gl,waterTap,o,'earth');
      groundFrame(gl,fieldLoc,detailLoc,fields,f);
      const volume=f.blend*ease01((Math.log2(f.scale)-3)/2);
      gl.uniform4f(cameraLoc,f.tx,f.ty,f.z,f.D);
      gl.uniform4f(frustumLoc,f.gain,near,volume,loaded?o.hiveFade:0);
      gl.uniform2f(centerLoc,f.x0*canvas.width/innerWidth,f.y0*canvas.height/innerHeight);
      const height=(.011-.0075*volume)*o.cloudHeight/100;
      gl.uniform1f(terrainQuality,transitPass||o.quality<.9?3:o.quality>1?8:5);
      gl.uniform4f(met,o.airtime,height,samples,0);
      gl.uniform4fv(urbanFrame,cityMask);
      if(cityMask[3]>0)gl.uniform4fv(blocks,blockGrid);
      renderMapPass(gl,p,weight,depth);
    }
    // The city draws last. Keep the world pass under transparent streets,
    // incomplete tiles, coastal water and the distant horizon.
    const covered=inHive?0:districts.coveredRows(v,o,scale,canvas.height);
    if(covered){
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0,covered,canvas.width,canvas.height-covered);
    }
    probe?.begin('terrain');
    function use(pass){
      gl.useProgram(pass.p);
      gl.uniform3fv(pass.uniforms.demOrigin,demWindow);
      gl.uniform4f(pass.uniforms.patchLoc,patch[0],patch[1],patch[2]*OUTER_RATIO,patch[3]);
    }
    if(mix<1){
      const pass=lens>4&&(transitPass?transit||detail:detail||transit);
      if(pass){
        use(pass);renderSurface(pass.uniforms);gl.useProgram(program);
      }else renderSurface(mainUniforms);
    }
    const stems=(!districts.current()||!districts.stats().buildings)&&meadow.visible(v.flight,fields);
    if(mix>0){
      use(local);
      const data=updateSea(o);
      const city=districts.current();
      const ships=fleet.prepare(v,o,patch,data,city&&!city.offline?mix*(1-city.amount):mix,axes[4]>0.);
      oceanTraffic=ships;
      gl.uniform4fv(local.tracks,fleet.tracks);
      renderSurface(local.uniforms,mix,stems||ships);
      if(ships)fleet.draw(v,o,sky);
      if(stems)meadow.draw(v,o,sky,patch,fields,axes);
      else gl.useProgram(program);
    }
    probe?.end();
    if(isolated||covered)gl.disable(gl.SCISSOR_TEST);
    if(inHive){
      if(probe?.skip!=='cavern'){
        probe?.begin('rim-sky');cavern.sky(v,o);probe?.end();
      }
      if(probe?.skip!=='basins'){probe?.begin('basins');basins(v,o,dayTexture,patch,neighbours);probe?.end()}
      // The fixed rock writes depth before the glass and the ocean pass.
      if(probe?.skip!=='cavern'){probe?.begin('cavern');cavern(v,o);probe?.end()}
    }
    if(probe?.skip!=='domes'){
      probe?.begin('domes');
      if(inHive||o.homeSky&&!o.hive)skyPoints(v,neighbours,inHive);
      if(o.outer&&o.nested&&o.shells&&v.zoom<2.35&&(!o.hive||loaded))chartCaps(v,o,reflect);
      // Draw in the air pocket before the outer glass can write depth.
      // The ocean is composited afterwards and never supplies light positions.
      lightsInCell(v,o);
      if(inHive)caps(v,o,reflect,neighbours);
      probe?.end();
    }
  }
  function submit(){
    if(catalogTexture){
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D,realmsTexture);
    }
    if(draw.probe?.skip!=='antialias'){
      draw.probe?.begin('antialias');
      antialias(dayTexture);
      draw.probe?.end();
    }
    queue.finish();
  };
}

// The ocean already retains both colour and depth. Far from the chart,
// refresh slow terrain lighting on a short cadence, keeping ripples,
// caustics, particles and fog live. No extra render target or blit.
function hiveHistory(){
  let last=null,stamp=0,lon=0,lat=0,drift=0,hits=0,draws=0;
  function clear(){last=null}
  function reuse(eligible,v,o,sun,canvas){
    if(!eligible||o.moving||v.zoom>.16||o.waterTap?.layer==='hive'&&o.waveTime-o.waterTap.at<2.8){clear();return false}
    const key=[canvas.width,canvas.height,v.x,v.y,v.r,v.a,v.s,v.c,v.zoom,
      o.quality,o.atlas,o.expanded,o.shading,o.terrain,o.brightness,o.lights,o.ocean,o.waterLevel,
      o.fog,o.atmosphere,o.volume,o.cloudHeight,o.clouds,o.grid,o.glint,o.foam,o.waves,
      o.nested,o.shells,o.shellHeight,o.shellOpacity,o.dome,o.domeKm,o.radius,o.stars,
      o.sun,o.moon,o.sunSize,o.moonSize,o.bloom,o.autoPhase,o.phase].join('|');
    const delta=o.waveTime-stamp;
    if(last===key&&delta>0&&delta<.20&&Math.abs(drift-o.cloudShift)<.00025&&
       Math.abs(lon-sun.lon)<.35&&Math.abs(lat-sun.lat)<.12){
      hits++;return true;
    }
    last=key;stamp=o.waveTime;lon=sun.lon;lat=sun.lat;drift=o.cloudShift;
    draws++;return false;
  }
  return {reuse,clear,stats:()=>({hits,draws})};
}
