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
    const crest=1+.016*(drift-.52)+.009*(tongues-.5);
    const inner=d<crest;
    const width=(inner ? .065 : .035)+.029*(drift-.46)+.026*(tongues-.47)
                +.015*(cuts-.42)+.006*(spurs-.46);
    const distance=Math.abs(d-crest);
    const shelf=Math.max(inner ? .042 : .025,Math.min(inner ? .09 : .059,width));
    const ramp=ease01((shelf-distance)/.009);
    const peak=1-ease01(distance/(.020+.014*tongues));
    const h=ramp*(.098+.065*spurs+.15*cuts+.14*tongues+
                     peak*(.21+.20*cuts+.105*drift));
    field[j*size+i]=Math.round(255*h);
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
// A fixed isoline in the packed height field is the grounded ice edge.
// Only the width of its antialiasing filter depends on the pixel footprint.
// Fade to the outer plate only over water. The outermost occupied texel
// is at 1.0606, with a bilinear footprint reaching another 0.0063.
const shelfEdge=.05,shelfOuter=1.07,shelfEnd=1.112;
function shelfWeight(d){
  return ease01((d-.845)/.068)*(1-ease01((d-shelfOuter)/(shelfEnd-shelfOuter)));
}
function shelfCoverage(h,px){
  const aa=.0045+Math.min(.0275,9.5/px);
  return ease01(.5+(h-shelfEdge)/(2*aa));
}
function floeCoverage(plate,swash,chips,margin,px){
  const cover=.57*plate+.43*(.62*swash+.38*chips)+.36*(margin-.65);
  const aa=.085+Math.min(.19,65/px);
  return ease01(.5+(cover-.435)/(2*aa));
}
function glacierHeight(x,y){
  const h=shelfSample(x,y);
  if(h<=shelfEdge)return 0;
  const m=ridgesAt(.048*x-.036*y,.036*x+.048*y);
  const relief=.58*m+.34*ridgesAt(.22*x-.12*y,.12*x+.22*y)+.08*ridgesAt(x,y);
  return h*ease01((h-shelfEdge)/.04)*(.18+(.25+.69*ease01((h-.16)/.5))*relief);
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

// The full shelf covers the join. Only the two sea margins blend with
// the existing chart. Never sample both chart shaders for the same pixel.
const glacierGLSL=`
  const float shelfEdge=${shelfEdge},shelfOuter=${shelfOuter},shelfEnd=${shelfEnd};
  float shelfBase(vec2 xy){
    return textureLod(ridgeMap,.5+xy/2.25,0.).b;
  }
  float shelfCoverage(float h,float px){
    float aa=.0045+min(.0275,9.5/px);
    return smoothstep(shelfEdge-aa,shelfEdge+aa,h);
  }
  float glacierHeight(vec2 xy){
    float h=shelfBase(xy);
    float peaks=textureLod(ridgeMap,mat2(7.04,3.84,-3.84,7.04)*xy,0.).r;
    float mass=textureLod(ridgeMap,mat2(1.536,1.152,-1.152,1.536)*xy,0.).r;
    float relief=.58*mass+.34*peaks+.08*textureLod(ridgeMap,xy*32.,0.).r;
    return h*smoothstep(shelfEdge,shelfEdge+.04,h)*(.18+(.25+.69*smoothstep(.16,.66,h))*relief);
  }
  float beltWeight(float d){
    return smoothstep(.845,.913,d)*(1.-smoothstep(shelfOuter,shelfEnd,d));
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
    float base,land,plate,dry;
    vec3 water;
  };
  // Classify once in chart space. Mips of the moving detail textures must
  // never decide which pixels are water or change the floating ice pattern.
  ShelfMask shelfMask(vec2 xy,float d,float px){
    ShelfMask m;
    m.base=shelfBase(xy);
    m.land=shelfCoverage(m.base,px);
    m.plate=smoothstep(.24,.74,textureLod(iceMap,.5+xy/3.24,0.).r);
    m.water=vec3(.016,.087,.187);
    m.dry=1.;
    if(m.land>=1.)return m;
    vec2 u=foldUV(mat2(1.23,1.88,-.63,3.94)*xy+vec2(.31,.75));
    vec2 v=foldUV(mat2(-1.93,6.4,-1.8,-6.57)*xy+.24);
    float p1=textureLod(iceMap,u*vec2(1.,.32)+vec2(0.,.155),0.).r;
    float p2=textureLod(iceMap,v*vec2(1.,.32)+vec2(0.,.115),0.).r;
    float margin=1.-smoothstep(.025,.107,abs(d-1.));
    float cover=.57*m.plate+.43*(.62*p1+.38*p2)+.36*(margin-.65);
    float aa=.085+min(.19,65./px);
    // Take the union before shading. Two overlapping antialiased edges
    // must not turn a gap into land as the pixel footprint grows.
    m.dry=max(m.land,smoothstep(.435-aa,.435+aa,cover));
    float shoal=smoothstep(.005,.065,m.base);
    m.water=mix(m.water,vec3(.041,.375,.475),sat(.32*margin+.57*p1+.38*shoal));
    return m;
  }
  // Low-angle sunlight reveals the spurs in plan view as well as in flight.
  vec3 shelfLight(vec3 rgb,vec2 xy,float d,bool second){
    if(second||sun.w==0.||d>=shelfEnd)return rgb;
    vec3 n=domeNormal(xy,flightUV(xy));
    float shade=(1.-penumbra(solarAltitude(n)))*(1.-smoothstep(1.,shelfEnd,d));
    return mix(rgb,nightSurface(rgb,n),shade*sun.w);
  }
  vec3 shelfColor(vec2 xy,float d,float px,bool second){
    ShelfMask mask=shelfMask(xy,d,px);
    float land=mask.land;
    vec3 solar=second?normalize(vec3(-.25,-.78,.61)):flightSun(xy);
    vec3 sea=mask.water*(1.-mask.dry)+vec3(.78,.89,.94)*(mask.dry-land);
    if(land<=0.)return shelfLight(sea,xy,d,second);
    float detail=smoothstep(340.,2300.,px);
    vec2 sampleStep=vec2(clamp(.75/px,.000055,.0028),0.);
    float g=textureLod(ridgeMap,xy*32.,0.).r;
    vec2 sunDir=mix(vec2(-.73,-.58),solar.xy,sun.w);
    sunDir/=max(.19,length(sunDir));
    vec2 grad=vec2(glacierHeight(xy+sampleStep)-glacierHeight(xy-sampleStep),
                   glacierHeight(xy+sampleStep.yx)-glacierHeight(xy-sampleStep.yx));
    vec3 normal=normalize(vec3(-grad*(.008*material.w),2.*sampleStep.x));
    float slope=dot(normal.xy,sunDir);
    float h=glacierHeight(xy);
    float cleft=0.,powder=0.;
    if(detail>0.){
      // Hairline fractures are strongest in the brittle spillways. Finer
      // layers are only read once a feature spans more than a pixel.
      vec2 uv=mat2(53.,-37.,37.,53.)*xy;
      float fissure=textureLod(ridgeMap,uv*.34+vec2(.007*g),0.).r;
      float fine=textureLod(iceMap,foldUV(mat2(6.6,4.2,-3.15,8.8)*xy+.46),
                            max(0.,log2(15600./px))).r;
      cleft=detail*smoothstep(.75,.99,fissure)*(.36+.64*fine);
      powder=detail*((fine-.53)*.082+(g-.5)*.064);
      if(px>6200.){
        float close=smoothstep(6200.,26000.,px);
        vec2 face=mat2(135.,-48.,21.,240.)*xy;
        float strata=textureLod(ridgeMap,face,0.).r;
        float grain=textureLod(ridgeMap,uv*9.+strata*.017,0.).r;
        float vein=abs(strata-.59+.19*(grain-.5));
        cleft+=.58*close*(1.-smoothstep(.0,.032,vein))*smoothstep(.32,.68,fissure);
        powder+=close*((strata-.5)*.119+(grain-.5)*.079);
      }
    }
    float solid=smoothstep(.09,.46,mask.base);
    float occlusion=smoothstep(.01,.21,glacierHeight(xy+.00185*sunDir)-h);
    float rough=smoothstep(.09,.63,1.-normal.z);
    float shadow=clamp(.65+.83*slope-.39*rough-.38*occlusion+.50*(h-.26),0.,1.);
    vec3 ice=mix(vec3(.32,.57,.71),vec3(.93,.975,.995),sqrt(shadow));
    vec3 rock=mix(vec3(.09,.15,.22),vec3(.49,.53,.56),shadow);
    float outcrop=smoothstep(.58,.93,rough+.31*(g-.41)+.55*cleft-.30*slope);
    ice=mix(ice,rock,solid*outcrop*.71);
    ice+=powder;
    ice=mix(ice,vec3(.055,.32,.49),clamp(.65*cleft,0.,.77));
    ice=mix(ice,vec3(.16,.42,.58),.68*(1.-mask.plate)*(1.-detail));

    return shelfLight(sea+ice*land,xy,d,second);
  }
`;
