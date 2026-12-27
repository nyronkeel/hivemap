'use strict';
// The coast of the Antarctic shelf is independent of the two tile pyramids.
// The centre of the band is one inner-map radius from the pole. Heights in
// the B channel span a slightly larger square so the ridge crosses that circle.
function makeGlacier() {
  const size=512, field=new Uint8Array(size*size);
  // Coherent valleys running from the divide towards each sea. Sample in
  // Cartesian coordinates so there is no wrap seam on a meridian.
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=(i-255.5)*(2.25/512),y=(j-255.5)*(2.25/512);
    const d2=x*x+y*y;
    if(d2<.84*.84||d2>1.114*1.114)continue;
    const d=Math.sqrt(d2);
    const u=x/d,v=y/d;
    const drift=ridgesAt(.015*u+.012*v+.42,.015*v-.012*u+.1);
    const tongues=ridgesAt(.044*x-.014,.044*y+.013);
    const cuts=ridgesAt(.122*x-.08*y,.08*x+.122*y);
    const spurs=ridgesAt(.27*x+.17*y,.27*y-.17*x);
    // A broad drainage divide feeds both fronts. Different catchments
    // terminate in deep embayments or extended tongues of fast ice.
    const delta=d-1;
    const lobes=ridgesAt(.019*v-.31,.019*u+.51);
    const inner=delta<0;
    const width=inner ? .034+.043*drift+.021*tongues+.012*cuts :
                        .019+.022*lobes+.014*cuts+.008*spurs;
    const coast=width-Math.abs(delta);
    // Store offshore distance BELOW the shoreline code. Plate retention
    // follows the bays even where the terrain itself has returned to zero.
    let code=51+coast*1100;
    if(coast>0){
      const offset=delta-.024*(drift-.52)-.013*(tongues-.5);
      const divide=1-ease01(Math.abs(offset)/(.019+.022*lobes));
      const range=ease01((.55*lobes+.45*cuts-.24)/.45);
      const uplift=range*(.16+.42*tongues+.42*spurs);
      const plain=.131+.022*drift+.013*cuts;
      const h=plain+.105*divide+(.24+.51*divide)*uplift;
      code=51+204*h*ease01(coast/.005);
    }
    field[j*size+i]=Math.max(0,Math.round(code));
  }
  return field;
}

let iceField;
function shelfField(){return iceField??=makeGlacier()}
function shelfSample(x,y){
  const u=255.5+x*(512/2.25),v=255.5+y*(512/2.25);
  const a=Math.floor(u),b=Math.floor(v),p=u-a,q=v-b,i=a+512*b;
  const h=shelfField();
  return ((1-q)*(h[i]*(1-p)+h[i+1]*p)+q*(h[i+512]*(1-p)+h[i+513]*p))/255;
}
// The chart blend is for the height sampler only. The material uses the
// irregular shoreline and retained ice, never the atlas transition.
const shelfEdge=.2,shelfOuter=1.07,shelfEnd=1.112;
// Cross-fade only the sky illumination in Canvas, in inverse chart space.
function shelfLightBlend(radius){
  return ease01((radius/OUTER_RATIO-.966)/(1.069-.966));
}
function shelfWeight(d){
  return ease01((d-.845)/.035)*(1-ease01((d-shelfOuter)/(shelfEnd-shelfOuter)));
}
function shelfCoverage(h,px){
  const aa=Math.min(.045,9.5/px);
  return ease01(.5+(h-shelfEdge)/(2*aa));
}
function floeCoverage(h,plate,px){
  const aa=Math.min(.035,5/px);
  return ease01(.5+(h+.17*plate-.235)/(2*aa));
}
function glacierHeight(x,y){
  const h=(shelfSample(x,y)-shelfEdge)*1.25;
  if(h<=0)return 0;
  const m=ridgesAt(.048*x-.036*y,.036*x+.048*y);
  const relief=.58*m+.34*ridgesAt(.22*x-.12*y,.12*x+.22*y)+.08*ridgesAt(x,y);
  const uplift=ease01((h-.15)/.36);
  return h*(.27+.04*relief+uplift*(.79*relief-.09));
}
// Invert the cell's radial map before sampling either calibrated shelf.
// The outer ring uses a rotated frame with its own coastal compression.
function firstShelf(x,y){
  const r=Math.hypot(x,y),d=Hive.chartRadius(x,y,r,true)/(123/448);
  return [x/r*d,y/r*d,d];
}
function secondShelf(x,y,sourceRadius){
  const r=Math.hypot(x,y),u=x/r,v=y/r;
  const d=1+((sourceRadius??Hive.chartRadius(u,v,r,true))-233/448)*2.78;
  return [(u*.8-v*.6)*d,(v*.8+u*.6)*d,d];
}

// The polar G channel is sampled only inside |xy| < .062 and shelf B
// inside |xy| < 1.115. Their first and last rows lie beyond both footprints.
// Use those rows for the two 16-bit contours without a new texture unit.
function packRims(pixels){
  for(let i=0;i<512;i++)for(let j=0;j<2;j++){
    const k=4*(i+512*511*j),code=Hive.centralRims[2*i+j]*65536;
    pixels[k+1]=code>>8;
    pixels[k+2]=code&255;
  }
  return pixels;
}
const rimGLSL=`
  // Return source coordinates in the supplied units. Earth and the far
  // headlands keep their surveyed locations in both projection modes.
  float radiusAt(int i,int row){
    return dot(texelFetch(ridgeMap,ivec2(i&511,row),0).gb,vec2(65280.,255.))/65536.;
  }
  vec2 chartPoint(vec2 xy,float unit){
    const float A=123./448.,B=233./448.,start=.835*A,finish=1.;
    float r=length(xy)*(A/unit);
    if(r<=start||r>=finish)return xy;
    float index=atan(xy.y,xy.x)*(512./TAU);
    int i=int(floor(index));
    float f=fract(index);
    float a=mix(radiusAt(i,0),radiusAt(i+1,0),f);
    float b=mix(radiusAt(i,511),radiusAt(i+1,511),f);
    float shelf=mix(b,.745,(.57-B)/(.745-B));
    float t;
    if(r<shelf){
      t=r<a?mix(start,A,(r-start)/(a-start)):
        r<b?mix(A,B,(r-a)/(b-a)):mix(B,.57,(r-b)/(shelf-b));
    }else{
      vec2 n=normalize(xy);
      float x=n.x,y=n.y;
      float opening=clamp((.948-.646*x-.763*y)*11.,0.,1.);
      float reach=.056+.55*(b-B)+.027*x*(1.-4.*y*y)+.058*x*y*(x*x-y*y);
      float mid=.745+smoothstep(0.,1.,opening)*clamp(reach,.003,.11);
      t=r<mid?mix(.57,.745,(r-shelf)/(mid-shelf)):mix(.745,1.,(r-mid)/(1.-mid));
    }
    return xy*(t/r);
  }
`;

// One opaque material on both central shelves and the basin walls. The
// swatch carries long wind streaks, the ridge field warps the crevasses.
// Integrate thin cracks over their pixel footprint before they disappear.
const glacierMaterialGLSL=`
  // Redistribute snow within the existing bank. Zero coverage stays
  // open, the fixed divide remains opaque and the transfer is monotone.
  float glacierFringe(float cover,float grain,float streak){
    float shift=clamp(2.4*(grain-.5)+.84*streak,-.96,.96);
    return cover+cover*(1.-cover)*shift;
  }
  // The same photographed snow and fracture map continue through the
  // grounding line. Steep faces expose blue ice, flats retain dry snow.
  vec3 glacierMaterial(float up,float cavity,float mass,float grain,float streak,float plate){
    float cut=1.-smoothstep(.045,.47,plate);
    float lip=smoothstep(.83,.99,plate);
    float snow=clamp(.65+.16*mass+.34*(grain-.5)+.46*streak+.17*(plate-.6)
                     -.64*cavity-1.6*(1.-up),0.,1.);
    vec3 blue=mix(vec3(.085,.29,.45),vec3(.46,.725,.84),up);
    vec3 ice=mix(blue,vec3(.963,.985,1.),snow);
    ice+=vec3(.070,.057,.043)*lip;
    float exposed=clamp(.65+.44*(grain-.5)+.55*streak-.48*mass,.10,.9);
    return mix(ice,vec3(.045,.274,.415)+.19*plate,cut*exposed);
  }
`;

// The full shelf covers the join. Only the two sea margins blend with
// the existing chart. Never sample both chart shaders for the same pixel.
const glacierGLSL=`
  ${glacierMaterialGLSL}
  const float shelfEdge=${shelfEdge},shelfOuter=${shelfOuter},shelfEnd=${shelfEnd};
  float shelfBase(vec2 xy){
    return textureLod(ridgeMap,.5+xy/2.25,0.).b;
  }
  float shelfCoverage(float h,float px){
    float aa=min(.045,9.5/px);
    return smoothstep(shelfEdge-aa,shelfEdge+aa,h);
  }
  const mat2 glacierDrift=mat2(1.536,1.152,-1.152,1.536);
  float shelfRelief(vec2 xy,float h,vec3 mip){
    h=max(0.,(h-shelfEdge)*1.25);
    if(h==0.)return 0.;
    float mass=textureLod(ridgeMap,glacierDrift*xy,mip.x).r;
    float peaks=mip.y<9.?textureLod(ridgeMap,mat2(7.04,3.84,-3.84,7.04)*xy,mip.y).r:.5;
    float powder=mip.z<9.?textureLod(ridgeMap,xy*32.,mip.z).r:.5;
    float relief=.58*mass+.34*peaks+.08*powder;
    return h*(.27+.04*relief+smoothstep(.15,.51,h)*(.79*relief-.09));
  }
  float glacierHeight(vec2 xy){
    return shelfRelief(xy,shelfBase(xy),vec3(0.));
  }
  float beltWeight(float d){
    return smoothstep(.845,.88,d)*(1.-smoothstep(shelfOuter,shelfEnd,d));
  }
  vec3 secondShelf(vec2 p){
    float r=length(p);
    vec2 a=p/r;
    float d=1.+(r-233./448.)*2.78;
    return vec3(mat2(.8,.6,-.6,.8)*a*d,d);
  }

  // Use one undistorted sheet across the shelf and the adjacent plain.
  // At overview scale the narrow repeating offshore strips average out.
  float icePlate(vec2 xy,float px){
    float width=float(textureSize(iceMap,0).x)/3.24;
    return textureLod(iceMap,.5+xy/3.24,max(0.,log2(width/max(1.,px))-.35)).r;
  }
  struct ShelfMask {
    float base,land,dry,grain,plate,shoal;
    vec3 water;
  };
  float floeCoverage(float h,float plate,float px){
    float aa=min(.035,5./px);
    return smoothstep(.235-aa,.235+aa,h+.17*plate);
  }
  // The atlas image includes its own bright strip of bare ice. Where
  // the new front has broken away, expose ocean before clouds and waves.
  vec3 shelfSea(vec3 photo,float radius){
    float oldIce=smoothstep(.827,.855,radius)*smoothstep(.064,.17,photo.r);
    vec3 tide=vec3(.023,.118,.24)+vec3(.014,.047,.084)*photo.b;
    return mix(photo,tide,oldIce);
  }
  ShelfMask shelfMask(vec2 xy,float px){
    ShelfMask m;
    m.base=shelfBase(xy);
    m.land=shelfCoverage(m.base,px);
    m.grain=textureLod(ridgeMap,mat2(.31,.24,-.24,.31)*xy,max(0.,log2(201./px))).r;
    // Let detached plates drift together with the swell. Motion falls
    // to zero before the fracture reaches the fixed grounded contour.
    vec2 sheet=xy;
    if(m.base<shelfEdge&&swell.y>0.){
      vec2 current=vec2(sin(.19*swell.x+4.*xy.y),cos(.13*swell.x-3.*xy.x));
      sheet+=.00048*current*min(1.,swell.y)*(1.-smoothstep(.09,shelfEdge,m.base));
    }
    m.plate=packSample(sheet,px);
    m.dry=max(m.land,floeCoverage(m.base,m.plate,px));
    if(m.land<1.&&m.base>.045){
      // Small blocks occupy some of the broad leads off the calving front.
      // Their axes diverge from the parent plate as the pack breaks up.
      float brash=packSample(mat2(3.8,2.7,-2.7,3.8)*sheet,px*.215);
      float chips=floeCoverage(m.base-.032,brash,px);
      m.plate=mix(m.plate,brash,chips*(1.-m.dry));
      m.dry=max(m.dry,chips);
    }
    // Open leads are water. The shallow tint comes from the same
    // bathymetry as the ice front, independent of the atlas boundary.
    m.shoal=smoothstep(.07,.22,m.base);
    m.water=mix(vec3(.016,.095,.21),vec3(.036,.35,.455),m.shoal*(.48+.52*m.grain));
    return m;
  }
  vec3 shelfAlbedo(ShelfMask mask,vec2 xy,float px,vec3 normal,float cavity){
    float streak=swatch(xy*1.6,7.,px*.625);
    float mass=smoothstep(.31,.63,mask.base);
    vec3 ice=glacierMaterial(normal.z,cavity,mass,mask.grain,streak,mask.plate);
    if(px>1450.){
      // Secondary faults traverse the larger sheet in patches. Never
      // change the silhouette or open a second coast at a zoom threshold.
      vec2 q=mat2(6.6,4.2,-4.2,6.6)*xy;
      float fine=swatch(q,7.,px*.128);
      float vein=packSample(q,px*.128);
      float near=smoothstep(1450.,10000.,px);
      float cut=(1.-smoothstep(.0,.32,vein))*smoothstep(.245,.73,mask.grain);
      ice=mix(ice,vec3(.09,.39,.56),.48*near*cut);
      ice+=near*(.34*fine+.11*(vein-.6));
      // Expose a blue, shaded side and a snow lip along fractures.
      float side=packSample(xy+vec2(.00039,.00028),px);
      ice+=near*vec3(.36,.28,.18)*(mask.plate-side);
    }
    return ice;
  }
  // Sample the fixed B-channel profile along the light ray. Use the same
  // mean relief scale as the distant normal and leave the skylight intact.
  float shelfVisibility(vec3 shelf,bool second,float shelfMass,vec3 ray){
    if(shelfMass<0.||shelf.z<=.89||shelf.z>=1.085||material.w<=0.||ray.z<=0.)return 1.;
    float run=length(ray.xy);
    if(run<.00001||ray.z>=run*.55*material.w)return 1.;
    vec2 along=ray.xy/run;
    if(second){
      along=mat2(.8,.6,-.6,.8)*along;
      // The outer belt compresses its circumference more than its radius.
      vec2 axis=shelf.xy/shelf.z;
      along=mix(dot(along,axis)*axis,along,.69);
    }
    float rise=ray.z/(run*.012*.40*material.w);
    vec3 dist=vec3(.0044,.009,.018);
    vec3 wall=vec3(shelfBase(shelf.xy+dist.x*along),
                   shelfBase(shelf.xy+dist.y*along),
                   shelfBase(shelf.xy+dist.z*along));
    vec3 excess=wall-shelfMass-rise*dist;
    float blocked=smoothstep(.02,.18,max(excess.x,max(excess.y,excess.z)));
    return 1.-.84*blocked;
  }
  vec3 shelfLight(vec3 rgb,vec3 shelf,bool second,float shelfMass,vec3 normal){
    if(second||sun.w==0.)return rgb;
    float weight=world.x<.9?1.-smoothstep(.966,1.069,shelf.z):1.-smoothstep(1.,shelfEnd,shelf.z);
    if(weight<=0.)return rgb;
    vec3 n=domeNormal(shelf.xy,flightUV(shelf.xy));
    float day=penumbra(solarAltitude(n));
    vec3 dusk=nightSurface(rgb,n);
    vec3 lit=rgb;
    if(day>0.){
      vec3 ray=flightSun(shelf.xy);
      float incidence=max(0.,dot(ray,normal))*shelfVisibility(shelf,false,shelfMass,ray);
      lit*=1.+.62*(incidence-max(0.,ray.z));
    }
    return mix(rgb,mix(dusk,lit,day),weight*sun.w);
  }
  // Keep the radial projection and collision heights exact. For normals,
  // resolve only the relief bands visible over the current ray footprint.
  float shelfHeightTap(vec2 xy,vec2 offset,float base,float ratio,vec3 mip,float detail){
    // Below one height texel, a bilinear derivative jumps at every grid
    // line. Estimate the broad slope across a full texel and project it
    // back to the pixel offset. Keep fine ridges at their native scale.
    float h=mix(base,shelfBase(xy+offset/ratio),ratio);
    float broad=.40*max(0.,h-shelfEdge);
    return detail==0.?broad:mix(broad,shelfRelief(xy+offset,h,mip),detail);
  }
  vec3 shelfColor(vec2 xy,float d,float px,bool second,
                  out vec3 normal,out float shelfMass,out float coverage){
    normal=vec3(0.,0.,1.);
    ShelfMask mask=shelfMask(xy,px);
    shelfMass=max(shelfEdge,mask.base);
    // Composite solid ice OVER the chart transition. At an ice pixel
    // the atlas cannot show through, even at the last offshore fragment.
    coverage=mask.dry+mask.shoal*(1.-mask.dry);
    if(coverage==0.)return vec3(0.);
    float cavity=0.;
    if(mask.land>0.){
      float detail=smoothstep(125.,760.,px);
      vec3 mip=max(vec3(0.),log2(vec3(983.,4106.,16384.)/px));
      vec2 dt=vec2(clamp(.76/px,.000085,.018),0.);
      float ratio=min(1.,dt.x*(512./2.25));
      float l=shelfHeightTap(xy,-dt,mask.base,ratio,mip,detail);
      float r=shelfHeightTap(xy, dt,mask.base,ratio,mip,detail);
      float u=shelfHeightTap(xy,-dt.yx,mask.base,ratio,mip,detail);
      float b=shelfHeightTap(xy, dt.yx,mask.base,ratio,mip,detail);
      vec2 gradient=vec2(l-r,u-b);
      if(second)gradient=mat2(.8,-.6,.6,.8)*gradient;
      normal=normalize(vec3(gradient*(mask.land*.012*material.w),2.*dt.x));
      float middle=.40*(shelfMass-shelfEdge);
      cavity=clamp(((l+r+u+b)*.25-middle)*1.4,-.17,.25);
    }
    vec3 rgb=mask.water;
    if(mask.dry>0.){
      vec3 ice=shelfAlbedo(mask,xy,px,normal,cavity);
      rgb=mix(rgb,ice,mask.dry/coverage);
    }
    return shelfLight(rgb,vec3(xy,d),second,shelfMass,normal);
  }
`;
