'use strict';
// The volume is small and periodic. Cut it along oblique planes, bend the
// fronts with a coarser field, then sample the billows in a different frame.
// Neither the forecast grid nor the volume axes define a tile on the map.
const cloudDeckGLSL=`
  vec4 advectedNoise(vec3 a,vec3 b,float blend){
    vec4 first=textureLod(vaporNoise,blend>=1.?b:a,1.);
    if(blend<=0.||blend>=1.)return first;
    return mix(first,textureLod(vaporNoise,b,1.),blend);
  }
  vec3 cloudPlane(vec2 p){
    return vec3(.823,-.531,.319)*p.x+vec3(.319,.797,.513)*p.y;
  }
  // Distances in disk radii. A horizontal tile spans roughly 26 km, the
  // height is independent of its footprint. Tilt the lattice, shear the
  // crowns, then warp in XYZ so adjacent banks never have identical edges.
  vec2 cloudXY(vec2 a){return mat2(.8,.6,-.6,.8)*a*759.;}
  // Cut an oblique slice through the low octaves of the wind field.
  // Their wavelengths span several banks. The resulting horizontal
  // displacement crosses a bank boundary in either direction, without
  // stretching a single tower sideways as the ray changes height.
  vec3 bankSheet(vec2 xy){return cloudPlane(xy)*.081;}
  vec4 bankWarp(vec2 xy,vec3 drift,float blend){
    vec3 sheet=bankSheet(xy);
    return advectedNoise(sheet,sheet+drift,blend)-.5;
  }
  // A common condensation level across neighbouring billows, changing
  // between banks with the wind. The fourth octave is already fetched.
  // Work in fractions of the enclosing volume (7,040 m by default).
  // Preserve headroom for the tallest towers when the base rises.
  vec2 bankLevels(vec4 warp,float span){
    float lift=min(.15,.00005/span)*smoothstep(-.36,.36,
                    dot(warp,vec4(-.18,.74,.38,.43)));
    float development=smoothstep(-.39,.39,dot(warp,vec4(.76,.14,-.59,.31)));
    return vec2(lift,(1.-lift)*mix(.49,1.,development));
  }
  vec2 bankFootprint(vec2 xy,vec3 warp,vec2 shift,float blend){
    // Vary the spacing of towers *within* a front. Use two independent
    // oblique waves in addition to the noise offsets. The phase returns
    // to the same point when the two wind samples exchange roles.
    vec2 p=xy+blend*shift;
    vec2 swell=sin(mat2(.43,-.16,.11,.61)*p+warp.yx);
    return xy+warp.xy*vec2(1.58,.81)+swell*vec2(1.12,.73);
  }
  // Fronts span many 26 km banks. The long axis carries broad sheets,
  // the shorter octaves break them into ridges with scattered outliers.
  // Use one field per weather column, shared by the ray and its shadow.
  vec3 frontPlane(vec2 xy){
    return cloudPlane(mat2(.016,-.019,.009,.034)*xy)+vec3(.31,.17,.58);
  }
  vec2 cloudFront(vec2 xy,vec2 shift,float blend){
    vec4 f=advectedNoise(frontPlane(xy),frontPlane(xy+shift),blend)-.5;
    return vec2(dot(f,vec4(.76,.52,.31,.16)),f.y-.47*f.x+.33*f.w);
  }
  // Return humidity, tower growth and continuous sheet fraction. Use
  // exactly the same transition for the projected column on the ground.
  vec3 bankStructure(float cover,float overcast,vec2 front,vec3 warp){
    float anomaly=front.x+.32*warp.x+.24*warp.y;
    float wet=clamp(cover+anomaly*(.48*smoothstep(0.,.30,cover)+3.1*cover*(1.-cover)),0.,1.);
    float growth=max(smoothstep(.22,.62,wet),.40*overcast);
    float sheet=smoothstep(.58,.91,wet+.26*front.y+.34*warp.z);
    return vec3(wet,growth,sheet);
  }
  // Take an oblique section through all four octaves instead of stamping
  // the same horizontal slice of the cumulus volume across the map.
  float mapCloudHeight(vec3 p,float broad){
    vec4 weights=mix(vec4(.24,.31,.27,.18),vec4(.68,.21,.08,.03),broad);
    return dot(textureLod(vaporNoise,p,1.),weights);
  }
  vec2 cloudSample(vec3 q,vec2 shift,float blend){
    vec2 a=textureLod(vaporNoise,blend>=1.?q+vec3(shift,0.):q,0.).rg;
    if(blend<=0.||blend>=1.)return a;
    return mix(a,textureLod(vaporNoise,q+vec3(shift,0.),0.).rg,blend);
  }
  // From above, even a distorted 26 km volume reveals the same group
  // of towers next door. Cut across all three noise axes instead. The
  // humidity and drift are shared with the close volume and its shadows.
  vec2 regionalBank(vec3 pos,vec3 warp,vec2 shift,float blend){
    vec3 sheet=cloudPlane(pos.xy)*.54+.23*warp.yzx;
    vec4 n=advectedNoise(sheet,sheet+.54*cloudPlane(shift),blend)-.5;
    float ridge=dot(n,mix(vec4(.28,.44,.34,.19),vec4(.71,.21,.12,.06),
                          smoothstep(-.32,.32,warp.z-.43*warp.x)));
    float peak=.14+.72*smoothstep(-.17,.32,ridge);
    float mass=clamp(.53+1.96*ridge,0.,1.);
    if(pos.z==0.)return vec2(mass*min(1.,peak*2.7),peak);
    float z=pos.z;
    float body=smoothstep(.04,.16,z)*(1.-smoothstep(peak-.17,peak+.10,z));
    return vec2(mass*body,mass*clamp((peak-z)*1.76,0.,1.));
  }
  vec2 bankSample(vec3 pos,vec3 q,vec3 warp,vec2 shift,float blend,float regional){
    if(regional<=0.)return cloudSample(q,shift,blend);
    vec2 bank=regionalBank(pos,warp,shift,blend);
    if(regional>=1.)return bank;
    return mix(cloudSample(q,shift,blend),bank,regional);
  }
  // Resolve the silhouette first, then sample the crown and a point
  // towards the emitter for relief and parallax as the map gets closer.
  vec3 bankOnMap(vec3 ground,vec2 p,vec2 slope,vec3 sunRay,float body,vec2 warp,float strength,float pixels){
    if(strength<.004||body<=0.)return ground;
    mat2 axes=mat2(.8,.6,-.6,.8);
    vec3 centre=cloudPlane(axes*p+.145*warp);
    vec3 ray=cloudPlane(axes*slope);
    vec3 lamp=cloudPlane(axes*sunRay.xy);
    float broad=smoothstep(-.22,.22,warp.y-.54*warp.x);
    float h=mapCloudHeight(centre+.11*ray,broad);
    float mass=smoothstep(.31,.69,h);
    float crown=mass,shade=mass,shadow=mass;
    float detail=smoothstep(165.,340.,pixels);
    if(detail>0.){
      vec3 top=centre+ray*(.24*h);
      float ridge=mapCloudHeight(top,broad);
      float facing=mapCloudHeight(top+lamp*.068,broad)-.10*sunRay.z;
      crown=mix(crown,smoothstep(.32,.72,ridge),detail);
      shade=mix(shade,smoothstep(.32,.72,facing),detail);
      shadow=mix(shadow,smoothstep(.31,.69,mapCloudHeight(centre+lamp*.09,broad)),detail);
    }
    float light=clamp(.65+.4*h+.28*(crown-shade),.52,1.06);
    float cloud=clamp((.13+.73*mass+.26*crown)*body,0.,1.);
    return mix(ground*(1.-shadow*body*strength*.27),vec3(.93,.966,1.)*light,cloud*strength);
  }
  // UNORM noise bounds front.x by .875 and anomaly by 1.155. At this
  // coverage or below, wet < .205 and every step fails the growth test.
  const float clearBankCover=.04;
  // Share the density field in flight and at street level.
  // RGB is premultiplied in-scattering, A is transmission.
  vec4 marchBank(vec3 start,vec3 ray,float distanceInCloud,vec2 heights,
                 vec2 travel,float phase,float cover,float profile,vec3 sunDir,
                 int steps,float detail,float regional){
    if(cover<=clearBankCover)return vec4(0.,0.,0.,1.);
    float span=heights.y-heights.x;
    vec3 a=vec3(cloudXY(start.xy-travel*phase),(start.z-heights.x)/span);
    vec3 stepRay=vec3(cloudXY(ray.xy),ray.z/span)*distanceInCloud;
    vec2 shift=cloudXY(travel);
    vec3 drift=bankSheet(shift);
    vec3 wind=vec3(shift,0.);
    float blend=smoothstep(.03,.97,phase);
    vec2 front=cloudFront(a.xy+.5*stepRay.xy,shift,blend);
    float overcast=smoothstep(.84,1.,cover);
    // Warp is filtered UNORM noise minus .5. For cover in [0,1] the
    // growth test is monotone in both warp components. Skip the ray
    // only if even its upper bound fails every sample's growth test.
    if(cover<=1.&&bankStructure(cover,overcast,front,vec3(.501)).y<.002)
      return vec4(0.,0.,0.,1.);
    vec3 sunStep=vec3(cloudXY(sunDir.xy),sunDir.z/span)*(.19*span);
    float angle=clamp(dot(ray,sunDir),-1.,1.);
    float silver=pow(max(0.,angle),10.);
    float low=exp(-abs(sunDir.z)*7.);
    float slant=1./max(.31,abs(sunDir.z));
    vec3 rays=mix(vec3(1.,.98,.93),vec3(1.,.47,.16),low);
    vec3 ambient=mix(vec3(.50,.57,.67),vec3(.54,.42,.49),low);
    float trans=1.;
    vec3 sum=vec3(0.);
    float ds=distanceInCloud/(span*float(steps));
    vec3 seed=fract(gl_FragCoord.xyx*vec3(.1031,.1030,.0973));
    seed+=dot(seed,seed.yzx+33.33);
    float jitter=fract((seed.x+seed.y)*seed.z);
    float bias=.48*smoothstep(.9,4.,distanceInCloud/span);
    for(int i=0;i<steps;i++){
      float t=(float(i)+.5+(.11-.078*detail)*(jitter-.5))/float(steps);
      float weight=1.+bias*(2.*t-1.);
      vec3 p=a+stepRay*(t*(1.-bias*(1.-t)));
      // A low frequency displacement keeps the world continuous at tile
      // edges. Evaluate it at the moving point, never at the view midpoint.
      vec4 field=bankWarp(p.xy,drift,blend);
      vec3 warp=field.xyz;
      vec3 structure=bankStructure(cover,overcast,front,warp);
      float wet=structure.x,growth=structure.y,sheet=structure.z;
      if(growth<.002)continue;
      vec2 levels=bankLevels(field,span);
      float above=p.z-levels.x;
      float z=above/levels.y;
      if(z<=0.||z>=1.)continue;
      vec3 pos=vec3(p.xy+.074*z*vec2(1.,-.58),z);
      // The first texel plane contains integrated mass, not water vapour.
      // Fade the vertical offset with the local volume, including the
      // sun probe, so its clipping bounds don't jump at the handover.
      vec3 q=vec3(pos.xy,clamp(z-.047*warp.z*(1.-regional),.027,.985));
      if(regional<1.)q.xy=bankFootprint(pos.xy,warp,shift,blend);
      vec2 bank=bankSample(pos,q,warp,shift,blend,regional);
      float shape=bank.x+.89*(wet-.77)+.45*warp.z+.14*(profile-.5)*(z-.35);
      if(shape<.12&&sheet<.01&&overcast<.01)continue;
      float width=max(.037,.62*abs(ray.z)*ds*weight);
      // smoothstep(0,.15,.005) < .0033, below the .004 density cutoff.
      // Skip only if the sheet also contributes zero (|edge| <= .6725
      // puts its ceiling below .24, before widening by the ray step).
      if(bank.x<=.005&&((overcast==0.&&sheet==0.)||above>.24+width))continue;
      vec4 n=advectedNoise(pos.yzx*vec3(1.33,.64,1.33)+.45*warp,
                           (pos+wind).yzx*vec3(1.33,.64,1.33)+.45*warp,blend)-.5;
      float edge=dot(n,vec4(.41,.25,.16,.10));
      if(detail>.5&&shape>.1){
        vec3 curl=pos*vec3(6.7,6.7,2.4)+.48*n.yxz;
        edge+=dot(advectedNoise(curl,curl+6.7*wind,blend)-.5,vec4(.19,.12,.07,.045));
      }
      float core=growth*smoothstep(.35,.70,shape+edge)*smoothstep(0.,.15,bank.x);
      // The continuous part of a low deck is much thinner than a tower.
      // Widen both transitions by the same amount on long ray steps so
      // the layer keeps its optical mass when moving at lower sample counts.
      float floorZ=.062+.024*warp.x+.033*edge;
      float ceiling=floorZ+clamp(.106+.051*warp.z+.11*edge,.071,.142);
      float thickness=max(.35*overcast,sheet*clamp(1.48+edge+.64*warp.x,.6,1.96));
      float layer=thickness*(smoothstep(-width,width,above-floorZ)
                            -smoothstep(-width,width,above-ceiling));
      float density=max(core,layer)*smoothstep(0.,.072,z)*(1.-smoothstep(.88,1.,z));
      if(density<.004)continue;
      // The density towards the emitter controls direct light. The
      // overhead column also measures diffuse light reaching the interior.
      vec3 towards=vec3(sunStep.xy,sunStep.z/levels.y);
      vec3 s=q+towards;
      vec2 facing=detail<0.||s.z>.984||s.z<.027?vec2(0.):bankSample(pos+towards,s,warp,shift,blend,regional);
      float depth=detail<0.?0.:levels.y*(.56*bank.y+.44*facing.y);
      // The bank texture stores the towers only. Integrate the sheet
      // above the sample separately, including the oblique path to a low sun.
      float sheetDepth=thickness*max(0.,ceiling-max(floorZ,above));
      depth=max(depth*growth,sheetDepth);
      float shade=growth*smoothstep(.24,.73,facing.x+.58*(wet-.78));
      float beam=exp(-2.9*max(depth,sheetDepth*slant)-1.72*shade);
      float powder=1.-exp(-3.2*density);
      vec3 light=ambient*(.93+.27*z-.54*depth+.16*powder+.27*edge)
                +rays*(.066+beam*(.48+.38*silver)+.07*powder+.075*edge);
      vec3 highlights=max(vec3(0.),light-.70);
      light=min(light,vec3(.70))+highlights/(1.+3.6*highlights);
      float opacity=1.-exp(-density*ds*weight*(6.+5.*cover));
      sum+=trans*opacity*light;
      trans*=1.-opacity;
      if(trans<.012)break;
    }
    return vec4(sum,trans);
  }
  vec3 deckPattern(vec2 xy,vec2 stride,float blend,float detail){
    vec3 p=cloudPlane(xy),stepWind=cloudPlane(stride);
    vec3 region=p*1.83+vec3(.27,.63,.38);
    vec4 wind=advectedNoise(region,region+1.83*stepWind,blend)-.5;
    float streak=smoothstep(-.30,.32,wind.x);
    vec3 axis=vec3(2.1,10.8,3.3);
    vec3 front=p.zxy*axis+.45*wind.yxz+.089*wind.zwy;
    vec4 bands=advectedNoise(front,front+stepWind.zxy*axis,blend)-.5;
    float body=.42*wind.y+.15*wind.x+dot(bands.xyz,vec3(.58,.26,.12))*(.54+.65*streak);
    vec2 eddies=wind.xy+.32*bands.xy;
    if(detail>0.){
      const float frequency=21.7;
      vec3 roll=p.yzx*frequency+.27*bands.xyz+.103*bands.yzw+wind.zxy;
      vec4 tufts=advectedNoise(roll,roll+frequency*stepWind.yzx,blend)-.5;
      body+=detail*(1.46-1.19*streak)*dot(tufts.xyz,vec3(.31,.17,.086));
      eddies+=detail*.095*tufts.yx;
    }
    return vec3(body,eddies);
  }
  // Keep the ends of the coverage scale exact. Open wider breaks in
  // scattered cloud while retaining solid, softly varying overcast.
  float deckCover(float amount,float body){
    float broken=4.*amount*(1.-amount);
    return clamp(amount+broken*body*2.35,0.,1.);
  }
  float deckOpacity(float body){
    return clamp(.65+body*1.72,.13,1.);
  }
  vec3 remoteBanks(vec3 ground,vec2 p,vec2 slope,vec3 lamp,float phase,float pixels,float opacity){
    float angle=6.2831853*phase;
    vec2 xy=p+.18*vec2(sin(angle),cos(angle)-1.);
    vec3 field=deckPattern(xy,vec2(0.),0.,smoothstep(68.,380.,pixels));
    float body=smoothstep(-.038,.258,field.x);
    vec2 tilt=slope/max(1.,length(slope)*.55);
    // Displace by the same fraction of a world as on the central map.
    return bankOnMap(ground,xy*2.35,tilt,lamp,body,field.yz*(2.35/9.6),opacity,pixels);
  }
  float distantDeck(vec2 p,float drift,float pixels){
    float angle=6.2831853*drift;
    vec2 offset=.18*vec2(sin(angle),cos(angle)-1.);
    float body=deckPattern(p+offset,vec2(0.),0.,smoothstep(68.,380.,pixels)).x;
    return smoothstep(-.038,.258,body);
  }`;

// Local implementation of weather-mask driven volume shading.
// Cell-centred fields are shared with the observer and ground renderer.
const weatherGLSL=`
  ${cloudDeckGLSL}
  uniform sampler2D profileMap, windMap;

  uniform vec4 met;
  vec2 forecastUV(vec2 st){
    return vec2(st.x+.5+.5/720.,(st.y*360.+.5)/361.);
  }
  vec2 geography(vec2 point) {
    return polar(point);
  }
  float cover(vec2 uv){
    vec2 clouds=textureLod(windMap,forecastUV(uv),0.).ba;
    return mix(clouds.y,clouds.x,world.w*(1.-frustum.y));
  }
  // The wind phase is uniform across a frame. At either smoothstep
  // plateau sample only the active field, keeping every ray step intact.
  float advectedCover(vec2 a,vec2 b,float blend){
    float first=cover(blend>=1.?b:a);
    if(blend<=0.||blend>=1.)return first;
    return mix(first,cover(b),blend);
  }
  vec2 chartWind(vec2 radial,vec2 wind,float latitudeUV){
    float c=cos(.5*PI*latitudeUV);
    return (vec2(radial.y,-radial.x)*wind.x/max(c,.18)-radial*wind.y*c)*(.5*PI/20015115.);
  }
  vec3 localDeck(vec2 xy,vec2 flow,float age,float blend){
    float detail=smoothstep(68.,380.,view.z*world.x);
    return deckPattern(xy-flow*age,flow*2400.,blend,detail);
  }
  float scatter(float angle,float g){
    return (1.-g*g)/pow(max(.04,1.+g*g-2.*g*angle),1.5);
  }
  // With a two-phase displacement, the flow remains anchored to the latest observation.
  vec3 atmosphereLayer(vec2 point,vec2 uv,vec3 ground,float alt,float amount){
    if(amount<=.001)return ground;
    vec2 g=forecastUV(uv);
    vec4 levels=textureLod(profileMap,g,0.);
    vec2 wind=textureLod(windMap,g,0.).rg*255.-128.;
    vec2 velocity=vec2(wind.x,-wind.y)*vec2(.5/max(.18,sin(PI*uv.y)),1.)/20015115.;
    float t=fract(met.x/2400.), blend=smoothstep(.03,.97,t);
    vec2 d=velocity*2400.;
    float lamp=sun.x-(uv.x-.5)*TAU;
    vec2 shift=vec2(sin(lamp),sin((.5-uv.y)*PI)*cos(lamp)-sun.y);
    mat2 inverseOrbit=mat2(cos(eye.z),-sin(eye.z),sin(eye.z),cos(eye.z));
    float shade=cover(uv+shift*.0009);
    float mapHeight=met.y*mix(.011/.00048,1.,frustum.z);
    vec2 slope=vec2(0.,eye.y/max(.16,eye.x))*mapHeight;
    vec2 centre=geography(point+.52*slope);
    float observed=advectedCover(centre-d*t,centre+d*(1.-t),blend);
    if(max(shade,observed)<.01&&levels.w<.04)return ground;
    float thickness=min(2.6,1./max(eye.x,.2));
    float depth=0.,skyLight=0.;
    // Optical mass comes from the actual weather field, not the noise texture.
    vec3 profile=levels.xyz+.12;
    profile/=dot(profile,vec3(1.));
    float peak=clamp(.15+.80*profile.z+.38*profile.y,.15,.92);
    int steps=int(met.z);
    // Keep detail isotropic on the map, even in the outer latitudes.
    // Only the coverage mask is parameterised by geographic longitude.
    vec2 radial=vec2(sin((uv.x-.5)*TAU),cos((uv.x-.5)*TAU));
    vec2 localWind=chartWind(radial,wind,uv.y);
    float age=t*2400.;
    vec2 towardSun=shift.x*vec2(radial.y,-radial.x)+shift.y*radial;
    float lightSide=localDeck(inverseOrbit*point+towardSun*(.48*mapHeight/max(.24,alt)),localWind,age,blend).x;
    shade=deckCover(shade,lightSide);
    vec3 base=ground*(1.-.33*shade*amount*deckOpacity(lightSide));
    // An empty column can still receive a shadow. Only oblique multi-step
    // rays can encounter another weather sample along the line of sight.
    if(observed==0.&&(steps<=1||eye.x>=.97))return base;
    float near=smoothstep(82.,680.,view.z*world.x);
    vec2 xy=inverseOrbit*(point+.52*slope);
    vec3 deck=localDeck(xy,localWind,age,blend);
    float body=deck.x;
    if(steps<=1){
      depth=1.56*deckCover(observed,body)*thickness;
      if(near!=1.)skyLight=depth*(.83+.24*peak);
    }else{
      for(int i=0;i<steps;i++){
        float z=1.-(float(i)+.5)/float(steps);
        float mask=observed;
        if(eye.x<.97){
          vec2 st=geography(point+z*slope);
          mask=mix(observed,advectedCover(st-d*t,st+d*(1.-t),blend),.86);
        }
        if(mask==0.)continue;
        vec3 h=(vec3(z)-vec3(.18,.49,.82))/vec3(.195,.29,.145);
        float weight=dot(profile,exp(-h*h)*vec3(2.85,2.1,3.55));
        // Correlated columns with sheared tops and fine turbulent edges.
        vec2 location=inverseOrbit*(point+z*slope);
        vec3 q=cloudPlane(location-localWind*age)*52.9+vec3(.052,-.066,.093)*z;
        q+=vec3(deck.yz,deck.x)*.83;
        vec4 n=advectedNoise(q,q+cloudPlane(localWind)*(52.9*2400.),blend)-.5;
        float loft=dot(n,vec4(.51,.28,.14,.07));
        float density=deckCover(mask,body+.42*loft)*weight*clamp(1.+1.3*loft,.29,1.56);
        float mass=1.71*density*thickness/float(steps);
        if(near!=1.){
          float light=clamp(.78+.36*z+.54*loft-.21*depth,.40,1.21);
          skyLight+=mass*light;
        }
        depth+=mass;
        if(depth>4.5)break;
      }
    }
    // Coverage measures covered area. Even a closed deck has thinner
    // veils between its dense cores, particularly over the ocean corridors.
    float alpha=(1.-exp(-depth))*amount*deckOpacity(body);
    vec3 banks=base;
    if(near>0.){
      vec2 incline=inverseOrbit*vec2(0.,eye.y/max(.18,eye.x));
      // deck.yz already carries the two wind phases, including their wrap.
      banks=bankOnMap(base,xy*9.6,incline,
                      vec3(towardSun,alt),1.,deck.yz,min(.97,1.43*alpha),view.z*world.x);
      if(near==1.)return banks;
    }
    float edge=pow(1.-eye.x,2.)*.15;
    vec3 sky=mix(vec3(.79,.88,1.),vec3(1.09,1.08,1.04),smoothstep(-.28,.6,alt));
    sky+=vec3(.28,.11,.015)*exp(-abs(alt)*7.)*sun.w+edge;
    float angle=clamp(alt*eye.x+eye.y*sqrt(max(0.,1.-alt*alt))*cos((uv.x-.5)*TAU-sun.x-eye.z),-1.,1.);
    float phase=.72*scatter(angle,.57)+.28*scatter(angle,-.23);
    float rim=.21*phase*exp(-depth*1.6);
    vec3 light=sky*(skyLight/max(.001,depth)+rim+clamp(.57*(body-lightSide),-.17,.18));
    if(near==0.)return mix(base,light,alpha);
    return mix(mix(base,light,alpha),banks,near);
  }`;

// Precompute four octaves in one short, repeating 3D texture.
// The GPU then performs one trilinear read per active wind phase.
function noiseVolume(withClouds=false){
  const n=32,out=new Uint8Array(n**3*4);
  let seed=86613;
  for(let ch=0;ch<4;ch++){
    const m=4<<ch,base=new Uint8Array(m**3);
    for(let i=0;i<base.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;base[i]=seed>>>24;
    }
    const at=(x,y,z)=>base[(x%m)+m*((y%m)+m*(z%m))];
    for(let k=0;k<n**3;k++){
      const x=(k%n)*m/n,y=((k>>5)%n)*m/n,z=(k>>10)*m/n;
      const i=x|0,j=y|0,h=z|0,a=x-i,b=y-j,c=z-h;
      const plane=w=>(1-b)*((1-a)*at(i,j,w)+a*at(i+1,j,w))+b*((1-a)*at(i,j+1,w)+a*at(i+1,j+1,w));
      out[4*k+ch]=Math.min(255,Math.max(0,128+1.53*((1-c)*plane(h)+c*plane(h+1)-128)));
    }
  }
  if(!withClouds)return out;
  // Store two independent fields at explicit levels of the same sampler.
  // Level 1 remains the original noise used by terrain, water and weather.
  // Level 0 is a periodic 64³ bank of cumulus. Rasterize only the bounds of
  // each ellipsoid. XY wraps, the base and upper boundary are clear.
  const voxels=64**3,field=new Uint8Array(voxels*4+out.length);
  field.set(out,voxels*4);
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function lobe(x,y,z,rx,ry,rz){
    const scale=22*Math.min(rx,ry,rz);
    const reach=Math.sqrt(1+126/scale);
    for(let k=Math.max(1,Math.ceil(z-rz*reach));k<=Math.min(63,z+rz*reach);k++){
      const dz=((k-z)/rz)**2;
      for(let j=Math.ceil(y-ry*reach);j<=y+ry*reach;j++){
        const d=1-dz-((j-y)/ry)**2;
        if(scale*d<=-126)continue;
        const row=(k<<12)+((j&63)<<6);
        for(let i=Math.ceil(x-rx*reach);i<=x+rx*reach;i++){
          const a=126+scale*(d-((i-x)/rx)**2);
          if(a<=0)continue;
          const index=(row+(i&63))*4,b=field[index];
          const join=Math.max(0,42-Math.abs(a-b));
          field[index]=Math.min(255,Math.max(a,b)+join*join/168);
        }
      }
    }
  }
  // One broad bank, several separated towers and small satellite groups.
  // Keep the summed footprint close to the original coverage.
  for(const [x,y,r,height] of [[10,14,16,36],[32,5,6,17],[49,23,11,45],
      [24,42,20,47],[52,54,9,21],[8,60,4,12],[34,21,5,20]]){
    const base=9+rand()*5;
    lobe(x,y,base,r*1.25,r*.87,5.4);
    for(let j=0;j<13;j++){
      const a=rand()*Math.PI*2,t=Math.sqrt(rand());
      const u=x+r*t*Math.cos(a),v=y+.75*r*t*Math.sin(a);
      const h=height*(.45+.53*rand())*(1-.5*t*t),s=r*(.26+.26*rand());
      lobe(u,v,base+.43*h,s,s*.86,.64*h);
      for(let i=0;i<5;i++){
        const angle=rand()*Math.PI*2,w=s*(.33+.46*rand());
        lobe(u+.74*s*Math.cos(angle),v+.75*s*Math.sin(angle),base+h*(.38+.62*rand()),w,w*.87,1.35*w);
      }
    }
  }
  // Integrate the vertical optical path once. Store its prefix towards
  // the sky for self-shadow, and a projected column for subpixel banks.
  for(let i=0;i<4096;i++){
    let mass=0,peak=0;
    for(let k=63;k>0;k--){
      const p=4*(i+k*4096);
      field[p+1]=Math.min(255,Math.round(mass*7));
      const d=Math.min(1,Math.max(0,(field[p]-89)/85));
      mass+=d;
      if(d>.15&&!peak)peak=k;
    }
    field[4*i]=Math.min(255,Math.round(mass*11));
    field[4*i+1]=peak*4;
  }
  const mass=(x,y)=>field[4*((x&63)+64*(y&63))];
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const p=4*(x+y*64);
    field[p+2]=128+((mass(x-2,y)-mass(x+2,y))>>1);
    field[p+3]=128+((mass(x,y-2)-mass(x,y+2))>>1);
  }
  return field;
}

// Each forecast cell spans half a degree. Across the widened ocean
// corridors one cell can span dozens of degrees on the chart. Prefilter
// only its cloud coverage once per forecast, never the source observations.
// Wind and both coverages share one sample during cloud advection.
function cloudWindField({bands,wind},projection){
  const packed=new Uint8Array(720*361*4);
  for(let k=0;k<720*361;k++){
    packed[4*k]=wind[2*k];packed[4*k+1]=wind[2*k+1];
    packed[4*k+2]=packed[4*k+3]=bands[4*k+3];
  }
  // Weather rows run from north to south, columns start at Greenwich.
  // Leave the two polar rows and the unexpanded sector untouched.
  const strongest=new Float64Array(720);
  for(let y=1;y<360;y++){
    const expansion=1-projection.angular(90-y*.5);
    if(!expansion)continue;
    strongest.fill(0);
    for(const [width,west,east] of projection.gaps){
      const l=2*west,r=2*east,spread=width/(east-west);
      for(let x=Math.floor(l)-1;x<=Math.ceil(r)+1;x++){
        // d(smoothstep)/du in the interior, taper the filter at the
        // ends so sub-cell passages still get one filtered column.
        const u=Math.max(0,Math.min(1,(x-l)/(r-l)));
        const weight=Math.max(0,Math.min(1,1.5-Math.max(l-x,x-r)));
        const stretch=(Math.max(1,6*u*(1-u))*spread-1)*expansion;
        const radius=Math.min(14,Math.round(stretch*1.6));
        if(!weight||radius<1)continue;
        const col=(x+720)%720,left=col===0?719:-1,right=col===719?-719:1;
        // Adjacent tapers can overlap. Keep the kernel with the higher
        // fraction of weight outside its centre row, independent of order.
        const amount=weight*Math.min(1,stretch/2);
        const strength=amount*radius/(radius+1);
        if(strength<=strongest[col])continue;
        strongest[col]=strength;
        const idx=4*(y*720+col)+3;
        let sum=0,n=0;
        for(let j=Math.max(-radius,-y);j<=Math.min(radius,360-y);j++){
          const i=idx+j*2880,w=radius+1-Math.abs(j);
          sum+=(bands[i+4*left]+2*bands[i]+bands[i+4*right])*w;n+=4*w;
        }
        packed[idx-1]=Math.round(bands[idx]+(sum/n-bands[idx])*amount);
      }
    }
  }
  return packed;
}
