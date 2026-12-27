'use strict';
// The volume is small and periodic. Cut it along oblique planes, bend the
// fronts with a coarser field, then sample the billows in a different frame.
// Neither the forecast grid nor the volume axes define a tile on the map.
const cloudDeckGLSL=`
  vec4 advectedNoise(vec3 a,vec3 b,float blend){
    vec4 first=textureLod(vaporNoise,blend>=1.?b:a,0.);
    if(blend<=0.||blend>=1.)return first;
    return mix(first,textureLod(vaporNoise,b,0.),blend);
  }
  vec3 cloudPlane(vec2 p){
    return vec3(.823,-.531,.319)*p.x+vec3(.319,.797,.513)*p.y;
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
    return mix(ground*(1.-.33*shade*amount*deckOpacity(lightSide)),light,alpha);
  }`;

// Precompute four octaves in one short, repeating 3D texture.
// The GPU then performs one trilinear read per active wind phase.
function noiseVolume(){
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
  return out;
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
