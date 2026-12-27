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
  vec4 cloudColumn(vec2 xy,vec2 warp){
    return textureLod(vaporNoise,vec3(xy+.24*warp,.5/64.),0.);
  }
  vec2 cloudSample(vec3 q,vec2 shift,float blend){
    vec2 a=textureLod(vaporNoise,blend>=1.?q+vec3(shift,0.):q,0.).rg;
    if(blend<=0.||blend>=1.)return a;
    return mix(a,textureLod(vaporNoise,q+vec3(shift,0.),0.).rg,blend);
  }
  // On the map the individual towers occupy only a few pixels. Use the
  // integrated column for their silhouette, then trace the visible crown
  // and a second point toward the local emitter for relief and parallax.
  vec3 bankOnMap(vec3 ground,vec2 p,vec2 slope,vec3 sunRay,float body,vec2 warp,float strength,float pixels){
    if(strength<.004||body<=0.)return ground;
    vec2 uv=mat2(.8,.6,-.6,.8)*p;
    vec2 ray=mat2(.8,.6,-.6,.8)*slope;
    vec2 lamp=mat2(.8,.6,-.6,.8)*sunRay.xy;
    vec2 centre=uv+.24*warp;
    vec4 column=cloudColumn(uv+.11*ray,warp);
    float h=.13+.63*column.y;
    // At subpixel scale, use the preintegrated normal and mass in one
    // fetch. Blend to separate light and camera rays as the cell grows.
    float crown=column.x,shade=crown-dot(column.ba-.5,lamp),shadow=crown;
    float detail=smoothstep(165.,340.,pixels);
    if(detail>0.){
      vec3 top=vec3(centre+ray*(.24*h),h);
      crown=mix(crown,textureLod(vaporNoise,top,0.).r,detail);
      shade=mix(shade,textureLod(vaporNoise,top+vec3(lamp*.068,.10*sunRay.z),0.).r,detail);
      shadow=mix(shadow,textureLod(vaporNoise,vec3(centre+lamp*.09,.5/64.),0.).r,detail);
    }
    float light=clamp(.65+.4*h+.28*(crown-shade),.52,1.06);
    float cloud=clamp((.28+.62*column.x+.22*crown)*body,0.,1.);
    return mix(ground*(1.-shadow*body*strength*.27),vec3(.93,.966,1.)*light,cloud*strength);
  }
  // Sample the identical density field from space, in flight and from
  // street level. RGB is premultiplied in-scattering, A is transmission.
  vec4 marchBank(vec3 start,vec3 ray,float distanceInCloud,vec2 heights,
                 vec2 travel,float phase,float cover,float profile,vec3 sunDir,
                 int steps,float detail){
    float span=heights.y-heights.x;
    vec3 a=vec3(cloudXY(start.xy-travel*phase),(start.z-heights.x)/span);
    vec3 stepRay=vec3(cloudXY(ray.xy),ray.z/span)*distanceInCloud;
    vec2 shift=cloudXY(travel);
    float blend=smoothstep(.03,.97,phase);
    vec3 sunStep=vec3(cloudXY(sunDir.xy),sunDir.z/span)*(.19*span);
    float angle=clamp(dot(ray,sunDir),-1.,1.);
    float silver=pow(max(0.,angle),10.);
    float low=exp(-abs(sunDir.z)*7.);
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
      vec3 pos=vec3(p.xy+.074*p.z*vec2(1.,-.58),p.z);
      // A low frequency displacement keeps the world continuous at tile
      // edges. Evaluate it at the moving point, never at the view midpoint.
      vec3 wind=vec3(shift,0.);
      vec3 broad=pos*vec3(.183,.183,.22);
      vec3 warp=advectedNoise(broad,broad+.183*wind,blend).xyz-.5;
      vec3 q=pos+warp*vec3(.42,.42,.29);
      q.z=clamp(q.z,.027,.985);
      vec2 bank=cloudSample(q,shift,blend);
      float shape=bank.x+.63*(cover-.82)+.48*warp.z+.14*(profile-.5)*(p.z-.35);
      if(shape<.12&&cover<.81)continue;
      vec4 n=advectedNoise(pos.yzx*vec3(1.33,.64,1.33)+.45*warp,
                           (pos+wind).yzx*vec3(1.33,.64,1.33)+.45*warp,blend)-.5;
      float edge=dot(n,vec4(.41,.25,.16,.10));
      if(detail>.5&&shape>.1){
        vec3 curl=pos*vec3(6.7,6.7,2.4)+.48*n.yxz;
        edge+=dot(advectedNoise(curl,curl+6.7*wind,blend)-.5,vec4(.19,.12,.07,.045));
      }
      float core=smoothstep(.35,.70,shape+edge);
      float veil=smoothstep(.81,1.,cover)*smoothstep(.02,.23,p.z)*(1.-smoothstep(.28,.65,p.z));
      veil*=clamp(.55+1.6*edge+warp.y,.03,1.);
      float density=max(core,.34*veil)*smoothstep(.0,.09,p.z)*(1.-smoothstep(.85,1.,p.z));
      if(density<.004)continue;
      // The density towards the emitter controls direct light. The
      // overhead column also measures diffuse light reaching the interior.
      vec3 s=q+sunStep;
      vec2 facing=detail<0.||s.z>.984||s.z<.027?vec2(0.):cloudSample(s,shift,blend);
      float depth=detail<0.?0.:.56*bank.y+.44*facing.y;
      float shade=smoothstep(.24,.73,facing.x+.58*(cover-.78));
      float beam=exp(-2.9*depth-1.72*shade);
      float powder=1.-exp(-3.2*density);
      vec3 light=ambient*(.93+.27*p.z-.54*depth+.16*powder+.27*edge)
                +rays*(.066+beam*(.48+.38*silver)+.07*powder+.075*edge);
      light=light/(1.+max(vec3(0.),light-.86)*.87);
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
    float body=.33*wind.y+.11*wind.x+dot(bands.xyz,vec3(.53,.26,.12))*(.57+.56*streak);
    vec2 eddies=wind.xy+.32*bands.xy;
    if(detail>0.){
      const float frequency=21.7;
      vec3 roll=p.yzx*frequency+.27*bands.xyz+.103*bands.yzw+wind.zxy;
      vec4 tufts=advectedNoise(roll,roll+frequency*stepWind.yzx,blend)-.5;
      body+=detail*(1.34-.82*streak)*dot(tufts.xyz,vec3(.31,.17,.086));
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
    return bankOnMap(ground,xy*2.35,tilt,lamp,body,field.yz,opacity,pixels);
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
    vec2 slope=vec2(0.,eye.y/max(.16,eye.x))*met.y;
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
    vec2 xy=inverseOrbit*(point+.52*slope);
    vec3 deck=localDeck(xy,localWind,age,blend);
    float body=deck.x;
    vec2 towardSun=shift.x*vec2(radial.y,-radial.x)+shift.y*radial;
    float lightSide=localDeck(inverseOrbit*point+towardSun*(.48*met.y/max(.24,alt)),localWind,age,blend).x;
    shade=deckCover(shade,lightSide);
    if(steps<=1){
      depth=1.56*deckCover(observed,body)*thickness;
      skyLight=depth*(.83+.24*peak);
    }else{
      for(int i=0;i<steps;i++){
        float z=1.-(float(i)+.5)/float(steps);
        vec2 st=geography(point+z*slope);
        float mask=observed;
        if(eye.x<.97)mask=mix(observed,advectedCover(st-d*t,st+d*(1.-t),blend),.86);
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
        float light=clamp(.78+.36*z+.54*loft-.21*depth,.40,1.21);
        skyLight+=mass*light;
        depth+=mass;
        if(depth>4.5)break;
      }
    }
    // Coverage measures covered area. Even a closed deck has thinner
    // veils between its dense cores, particularly over the ocean corridors.
    float alpha=(1.-exp(-depth))*amount*deckOpacity(body);
    float edge=pow(1.-eye.x,2.)*.15;
    vec3 sky=mix(vec3(.79,.88,1.),vec3(1.09,1.08,1.04),smoothstep(-.28,.6,alt));
    sky+=vec3(.28,.11,.015)*exp(-abs(alt)*7.)*sun.w+edge;
    float angle=clamp(alt*eye.x+eye.y*sqrt(max(0.,1.-alt*alt))*cos((uv.x-.5)*TAU-sun.x-eye.z),-1.,1.);
    float phase=.72*scatter(angle,.57)+.28*scatter(angle,-.23);
    float rim=.21*phase*exp(-depth*1.6);
    vec3 light=sky*(skyLight/max(.001,depth)+rim+clamp(.57*(body-lightSide),-.17,.18));
    vec3 base=ground*(1.-.33*shade*amount*deckOpacity(lightSide));
    float near=smoothstep(82.,680.,view.z*world.x);
    if(near==0.)return mix(base,light,alpha);
    vec2 incline=inverseOrbit*vec2(0.,eye.y/max(.18,eye.x));
    // deck.yz already carries the two wind phases, including their wrap.
    vec3 banks=bankOnMap(base,xy*9.6,incline,
                        vec3(towardSun,alt),1.,deck.yz,min(.97,1.43*alpha),view.z*world.x);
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
  for(const [x,y,r,height] of [[11,15,14,48],[38,6,9,21],[52,26,13,35],
      [24,42,16,30],[54,53,11,45],[8,60,6,16],[34,23,6,20]]){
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
