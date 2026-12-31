'use strict';
// Flight through the cloud layer. All distances, including noise coordinates,
// are measured in the unrotated map frame, with the central disk as unit radius.
// The light direction and projection are shared by both shader stages.
const solarGLSL=`
  uniform float localBearing;
  vec2 lightMeridian(vec2 radial,vec2 uv){
    if(localBearing<=0.||world.w<.5)return radial;
    float lon=TAU*(uv.x-.5);
    return normalize(mix(radial,vec2(sin(lon),cos(lon)),localBearing));
  }
  vec2 flightUV(vec2 xy) {
    vec2 uv = diskUV(dot(xy,xy) < 1.e-16 ? vec2(0.,1.e-8) : xy);
    return vec2(uv.x,clamp(uv.y,0.,1.));
  }

  vec3 flightSun(vec2 xy, vec2 uv) {
    vec3 outside=normalize(vec3(-.65,-.45,.61));
    float edge=smoothstep(.969*.969,1.08*1.08,dot(xy,xy));
    if(edge>=1.)return outside;
    float lat = PI*(.5-uv.y);
    vec2 radial = dot(xy,xy)>1.e-16?normalize(xy):vec2(0.,1.);
    vec2 meridian=lightMeridian(radial,uv);
    vec2 source=sun.z*vec2(sin(sun.x),cos(sun.x));
    float equator=dot(source,meridian);
    vec2 east = vec2(radial.y,-radial.x);
    vec3 localLight=vec3(east*dot(source,vec2(meridian.y,-meridian.x))+radial*(sin(lat)*equator-cos(lat)*sun.y),
                sin(lat)*sun.y+cos(lat)*equator);
    if(edge<=0.)return localLight;
    // Keep an unambiguous direction when the two lights face one another.
    vec3 bend=max(0.,-dot(localLight,outside)-.8)*vec3(.45,-.65,0.);
    return normalize(mix(localLight,outside,edge)+bend*4.*edge*(1.-edge));
  }
  vec3 flightSun(vec2 xy){
    return flightSun(xy,dot(xy,xy)<1.08*1.08?flightUV(xy):vec2(0.));
  }

`;
const skyVolumeGLSL = `
  ${solarGLSL}
  // The outer worlds have no terrestrial coordinates. Their cloud deck
  // and vortex use only the static 3D noise volume, even during GFS uploads.
  float outerNoise(vec2 p) {
    vec3 plane=cloudPlane(p);
    vec4 n=textureLod(vaporNoise,plane+.43,1.);
    vec4 high=textureLod(vaporNoise,plane.zxy*4.6+.19*n.xyz+.79,1.);
    float field=dot(n,vec4(.34,.23,.14,.08))+dot(high,vec4(.07,.06,.05,.03));
    return smoothstep(.405,.695,field);
  }
  float outerClouds(vec2 p) {
    return distantDeck(p,air.x,view.z);
  }
  // Storm over the abyssal sea. Wind the turbulence into spiral
  // bands with an open eye. The overview and the volume use the same field.
  float vortex(vec2 p) {
    vec2 d=(p-vec2(${Hive.storm.x},${Hive.storm.y}))*${1.32/Hive.storm.radius};
    float radius=length(d);
    if(radius>1.32)return 0.;
    // Sample the inverse rotation of the storm painted by Canvas.
    float twist=3.2*log(.22+radius)-air.x*TAU*${Hive.storm.turns}.0;
    vec2 w=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*d;
    float turbulence=outerNoise(.44+.96*w)-.32;
    float cirrus=outerNoise(.43+3.46*w)-.32;
    float wave=cos(4.*atan(w.y,w.x)+1.65*turbulence);
    float arms=smoothstep(.1,1.,wave+.9*turbulence+cirrus);
    float eye=smoothstep(.027,.105,radius+turbulence*.043);
    float mist=1.-smoothstep(.13,.77,radius-.25*turbulence);
    return eye*sat(mist+.78*arms+.55*turbulence+.37*cirrus)*(1.-smoothstep(.28,1.28,radius));
  }

  #if !defined(AIR_SOURCE) && !defined(SURVEY_PASS)
  struct FlightCloud {
    vec3 profile;
    vec2 flow;
    float mask;
  };
  FlightCloud flightCloudAt(vec2 xy, vec2 uv, float age, float blend) {
    float r2=dot(xy,xy);
    float edge=smoothstep(.94*.94,1.,r2);
    FlightCloud outside=FlightCloud(vec3(.25,.47,.28),vec2(.0000012,-.0000005),0.);
    if(edge>0.){
      // Crossfade while still inside the forecast domain. The standalone
      // disk has no outer weather field, so its cloud deck thins to zero.
      if(world.x<.9){
        vec2 p=xy*world.x;
        outside.mask=outerClouds(p);
      }
      if(edge>=1.)return outside;
    }
    vec2 g = forecastUV(uv);
    vec4 levels = textureLod(profileMap,g,0.);
    vec2 wind = textureLod(windMap,g,0.).rg*255.-128.;
    // At a pole all longitudes share a single value and wind has no
    // well-defined east axis. Fade into that cap over the last half degree.
    float cap = smoothstep(0.,.003,min(uv.y,1.-uv.y));
    if(cap < 1.) {
      vec2 pole = forecastUV(vec2(.5,step(.5,uv.y)));
      levels = mix(textureLod(profileMap,pole,0.),levels,cap);
      wind *= cap;
    }
    vec3 profile = levels.rgb+.09;
    profile /= dot(profile,vec3(1.));
    vec2 velocity = vec2(wind.x,-wind.y)*vec2(.5/max(.18,sin(PI*uv.y)),1.)/20015115.;
    float mask = advectedCover(uv-velocity*age,uv+velocity*(2400.-age),blend);
    // Differential of the equal-area disk radius sin(colatitude / 2).
    vec2 radial = xy/max(length(xy),1.e-8);
    vec2 flow = chartWind(radial,wind,uv.y);
    // At either endpoint the deckCover correction is exactly zero.
    if(mask>0.&&mask<1.)mask=deckCover(mask,localDeck(xy,flow,age,blend).x);
    return FlightCloud(mix(profile,outside.profile,edge),mix(flow,outside.flow,edge),
                       mix(mask,outside.mask,edge));
  }

  vec3 volumeFlight(vec3 origin, vec3 direction, float farDistance,
                    vec3 ground, float visibility, bool sky) {
    vec3 base = clamp(ground,0.,1.);
    float amount = clamp(visibility,0.,1.);
    if(amount < .001 || farDistance <= 0. || met.y <= .00001) return base;
    float top = met.y, bottom = min(.00008,.2*top), span = top-bottom;
    // Crossfade 9–43 km above the deck. A single weight for the camera
    // keeps the horizon and projected shadows stable while turning.
    float regional=smoothstep(.00045,.00215,origin.z-top);
    float age = mod(met.x,2400.), blend = smoothstep(.03,.97,age/2400.);

    // Clip the view ray against the finite cylindrical layer. Start inside
    // the layer when the observer is immersed, including on horizontal rays.
    float enter = 0., leave = farDistance;
    float a = dot(direction.xy,direction.xy), b = dot(origin.xy,direction.xy);
    float radius2 = (frustum.w>.5?HIVE*HIVE:1.)/(world.x*world.x);
    float c = dot(origin.xy,origin.xy)-radius2;
    if(a > 1.e-12) {
      float disc = b*b-a*c;
      if(disc <= 0.) return base;
      float root = sqrt(disc);
      enter = max(enter,(-b-root)/a);
      leave = min(leave,(-b+root)/a);
    } else if(c >= 0.) return base;
    if(enter >= leave) return base;

    #ifndef TRANSIT_PASS
    // The projected shadow can be visible even from below the cloud base.
    vec3 endPoint = origin+direction*farDistance;
    // A ray above the horizon can still hit the uphill side of a valley.
    // A direction test here cast a hard horizontal stripe across the ridge.
    // The shared air pass uses negative mode in transit and positive near the ground.
    if(met.w>=0. && !sky && endPoint.z >= -.0001 && endPoint.z < top
       && dot(endPoint.xy,endPoint.xy) < radius2) {
      vec3 light = flightSun(endPoint.xy);
      float sunlit = mix(1.,smoothstep(-.04,.22,light.z),sun.w);
      vec2 slope = light.xy/max(.22,light.z);
      float offset = max(0.,bottom+.27*span-endPoint.z);
      vec2 caster = endPoint.xy+slope*offset;
      if(sunlit > .001 && dot(caster,caster) < radius2) {
        vec2 uv=dot(caster,caster)<1.?flightUV(caster):vec2(0.);
        FlightCloud shadow = flightCloudAt(caster,uv,age,blend);
        // A sheet may still cast a shadow below clearBankCover. At .03,
        // wet <= .150 and .26*front.y + .34*warp.z <= .404, so neither
        // the sheet (.58) nor tower growth (.22 wet) can be active.
        if(shadow.mask>.03){
          vec2 pos=cloudXY(caster-shadow.flow*age),shift=cloudXY(shadow.flow*2400.);
          vec4 field=bankWarp(pos,bankSheet(shift),blend);
          vec3 warp=field.xyz;
          float closed=smoothstep(.84,1.,shadow.mask);
          vec3 structure=bankStructure(shadow.mask,closed,cloudFront(pos,shift,blend),warp);
          vec2 levels=bankLevels(field,span);
          float floorZ=bottom+levels.x*span;
          float height=(endPoint.z-floorZ)/span;
          float sheet=max(.22*closed,.74*structure.z)*(1.-smoothstep(.06,.18,height));
          float towers=0.,falloff=1.-smoothstep(.06,levels.y,height);
          // Both bank masses are bounded by one. Keep a rounding margin
          // for interpolation before letting the sheet alone set the shadow.
          if(1.00001*structure.y*falloff>sheet){
            float centre=floorZ+mix(.30*levels.y,.115,.72*structure.z)*span;
            pos+=cloudXY(slope*(max(0.,centre-endPoint.z)-offset));
            vec3 q=vec3(0.,0.,.5/64.);
            if(regional<1.)q.xy=bankFootprint(pos,warp,shift,blend);
            float mass=bankSample(vec3(pos,0.),q,warp,shift,blend,regional).r;
            towers=mass*structure.y*falloff;
          }
          base *= 1.-.47*shadow.mask*max(towers,sheet)*sunlit*amount;
        }
      }
    }
    #endif
    if(abs(direction.z) > 1.e-7) {
      vec2 bounds = (vec2(bottom,top)-origin.z)/direction.z;
      enter = max(enter,min(bounds.x,bounds.y));
      leave = min(leave,max(bounds.x,bounds.y));
    } else if(origin.z <= bottom || origin.z >= top) return base;
    if(enter >= leave) return base;
    // Clip to the actual volume, including shallow views from within it.
    float haze=1.-smoothstep(.003,.032,enter)*(1.-smoothstep(.01,.14,abs(direction.z)));
    if(haze<.001)return base;
    float distanceInCloud=min(leave-enter,4.5*span);
    vec3 first=origin+direction*enter;
    vec3 middle=first+direction*(.5*distanceInCloud);
    // Both forecast and solar bearing use the same projected column.
    // The solar transition extends slightly beyond the forecast rim.
    float r2=dot(middle.xy,middle.xy);
    vec2 uv=r2<1.08*1.08?flightUV(middle.xy):vec2(0.);
    FlightCloud skyField=flightCloudAt(middle.xy,uv,age,blend);
    if(world.x<.9&&r2>1.)
      skyField.mask=max(skyField.mask,vortex(middle.xy*world.x));
    if(skyField.mask<=clearBankCover)return base;
    vec3 light=sun.w<.5?normalize(vec3(-.38,-.54,.75)):flightSun(middle.xy,uv);
    float day=mix(1.,smoothstep(-.18,.12,light.z),sun.w);
    // Fixed across the moving view to avoid bands of changing sample
    // count. marchBank scales both extinction and sheet width by step size.
    const int travelSteps=9;
    #ifdef TRANSIT_PASS
    const int steps=travelSteps;
    #else
    int steps=met.w<0.?travelSteps:(met.z<=1.?12:(met.z<=3.?18:(met.z<=5.?36:48)));
    #endif
    vec4 cloud=marchBank(first,direction,distanceInCloud,vec2(bottom,top),
                         skyField.flow*2400.,age/2400.,skyField.mask,skyField.profile.z,
                         light,met.z<.5?6:steps,met.z<.5?-1.:steps>=18?1.:0.,regional);
    vec3 lit=cloud.rgb*mix(vec3(.064,.094,.16),vec3(1.),day);
    float alpha=smoothstep(.0,.16,skyField.mask)*(1.-pow(1.-amount,4.))*haze;
    return clamp(mix(base,base*cloud.a+lit,alpha),0.,1.);
  }
  #endif
`;
