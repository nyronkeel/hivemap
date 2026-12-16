'use strict';
// Local implementation of weather-mask driven volume shading.
// Coordinates are equirectangular for satellite, and cell-centred for GFS.
const weatherGLSL=`
  uniform sampler2D profileMap, windMap;
  uniform highp sampler3D vaporNoise;
  uniform vec4 met;
  vec2 forecastUV(vec2 st){
    return vec2(st.x+.5+.5/720.,(st.y*360.+.5)/361.);
  }
  vec2 geography(vec2 point) {
    return polar(point);
  }
  // Select a coarser weather footprint where a narrow geographic interval
  // fills an entire ocean arc. Reconstruct small cloud lobes in world units.
  float weatherLod(vec2 xy){
    if(world.w<.5||dot(xy,xy)<.13)return met.w;
    float filterWeight=textureLod(ridgeMap,.5+.5*xy,0.).a;
    return mix(met.w,max(met.w,5.15),filterWeight);
  }
  float cover(vec2 uv, float model, float lod) {
    // The geostationary composite only applies at its own observation time.
    if(met.w<0.)return textureLod(profileMap,forecastUV(uv),0.).a;
    float polarEdge=smoothstep(.342,.375,abs(uv.y-.5));
    float pixel=textureLod(cloudMap,uv,lod).r;
    return mix(smoothstep(.03,.93,pixel),model,polarEdge);
  }
  // In expanded ocean corridors a very narrow line of the satellite image
  // covers a wide arc. Preserve its coverage but distribute fine structure
  // in isotropic world space to avoid long stripes along the parallel.
  float oceanCloud(vec2 xy){
    if(world.w<.5||dot(xy,xy)<.126)return 1.;
    float stretch=smoothstep(.36,.63,length(xy));
    if(stretch<.005)return 1.;
    vec2 weather=xy+vec2(.012*air.x,.003*air.x);
    float detail=fbm(weather*46.+fbm(weather*17.));
    float field=smoothstep(.29,.71,detail*.65+.35*fbm(weather*147.));
    return mix(1.,.095+.83*field,stretch);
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
    float t=fract(met.x/1200.), blend=smoothstep(.05,.95,t);
    vec2 d=velocity*1200.;
    float lamp=sun.x-(uv.x-.5)*TAU;
    vec2 shift=vec2(sin(lamp),sin((.5-uv.y)*PI)*cos(lamp)-sun.y);
    mat2 inverseOrbit=mat2(cos(eye.z),-sin(eye.z),sin(eye.z),cos(eye.z));
    float lod=weatherLod(inverseOrbit*point);
    float shade=cover(uv+shift*.0009,levels.w,lod);
    vec2 slope=vec2(0.,eye.y/max(.16,eye.x))*met.y;
    vec2 centre=geography(point+.52*slope);
    float observed=mix(cover(centre-d*t,levels.w,lod),cover(centre+d*(1.-t),levels.w,lod),blend);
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
    vec2 localWind=velocity.y*radial+velocity.x*2.*sin(uv.y*PI)*vec2(radial.y,-radial.x);
    float age=mod(met.x,2400.);
    float crossfade=smoothstep(.03,.97,age/2400.);
    if(steps<=1){
      depth=1.56*observed*thickness;
      skyLight=depth*(.83+.24*peak);
    }else{
      for(int i=0;i<steps;i++){
        float z=1.-(float(i)+.5)/float(steps);
        vec2 st=geography(point+z*slope);
        float mask=observed;
        if(eye.x<.97)mask=mix(observed,mix(cover(st-d*t,levels.w,lod),cover(st+d*(1.-t),levels.w,lod),blend),.86);
        vec3 h=(vec3(z)-vec3(.18,.49,.82))/vec3(.195,.29,.145);
        float weight=dot(profile,exp(-h*h)*vec3(2.85,2.1,3.55));
        // Advect periodic noise without a discontinuity at the longitude seam.
        vec2 location=inverseOrbit*(point+z*slope);
        vec2 flow=localWind;
        float scale=12.;
        vec3 q=vec3((location-flow*age)*scale,z*.051);
        vec4 n=mix(textureLod(vaporNoise,q,0.),
                   textureLod(vaporNoise,q+vec3(flow*scale*2400.,0.),0.),crossfade);
        float loft=dot(n,vec4(.50,.29,.15,.06));
        float erosion=(n.z-.5)*(.62-.34*z)+.17*(n.w-.5);
        float density=mask*weight*clamp(1.+2.04*(loft-.50)-erosion,.02,1.6);
        float mass=1.71*density*thickness/float(steps);
        float light=clamp(.78+.36*z+.45*(loft-.45)-.21*depth,.40,1.21);
        skyLight+=mass*light;
        depth+=mass;
        if(depth>4.5)break;
      }
    }
    amount*=oceanCloud(inverseOrbit*point);
    float alpha=(1.-exp(-depth))*amount;
    float edge=pow(1.-eye.x,2.)*.15;
    vec3 sky=mix(vec3(.79,.88,1.),vec3(1.09,1.08,1.04),smoothstep(-.28,.6,alt));
    sky+=vec3(.28,.11,.015)*exp(-abs(alt)*7.)*sun.w+edge;
    float angle=clamp(alt*eye.x+eye.y*sqrt(max(0.,1.-alt*alt))*cos((uv.x-.5)*TAU-sun.x-eye.z),-1.,1.);
    float phase=.72*scatter(angle,.57)+.28*scatter(angle,-.23);
    float rim=.21*phase*exp(-depth*1.6);
    vec3 light=sky*(skyLight/max(.001,depth)+rim);
    return mix(ground*(1.-.33*shade*amount),light,alpha);
  }`;

// Precompute four octaves in one short, repeating 3D texture.
// The GPU then performs a single trilinear read per step.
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
