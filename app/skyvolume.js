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

  vec3 flightSun(vec2 xy) {
    vec3 outside=normalize(vec3(-.65,-.45,.61));
    float edge=smoothstep(.969*.969,1.08*1.08,dot(xy,xy));
    if(edge>=1.)return outside;
    vec2 uv = flightUV(xy);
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

`;
const skyVolumeGLSL = `
  struct FlightCloud {
    vec3 profile;
    vec2 flow;
    float mask;
  };

  ${solarGLSL}
  // The outer worlds have no terrestrial coordinates. Their cloud deck
  // and vortex use only the static 3D noise volume, even during GFS uploads.
  float outerNoise(vec2 p) {
    vec4 n=textureLod(vaporNoise,vec3(p,.43),0.);
    vec4 high=textureLod(vaporNoise,vec3(p*4.6+.19*n.xy,.79),0.);
    float field=dot(n,vec4(.34,.23,.14,.08))+dot(high,vec4(.07,.06,.05,.03));
    return smoothstep(.405,.695,field);
  }
  float outerClouds(vec2 p) {
    return outerNoise(p*2.7+vec2(.52+air.x,.45));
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

  FlightCloud flightCloudAt(vec2 xy, float age, float blend) {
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
    vec2 uv = flightUV(xy), g = forecastUV(uv);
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
    float mask = mix(cover(uv-velocity*age),
                     cover(uv+velocity*(2400.-age)),blend);
    // Differential of the equal-area disk radius sin(colatitude / 2).
    vec2 radial = xy/max(length(xy),1.e-8);
    vec2 east = vec2(radial.y,-radial.x);
    float c = cos(.5*PI*uv.y);
    vec2 flow = (east*wind.x/max(c,.18)-radial*wind.y*c)*(.5*PI/20015115.);
    return FlightCloud(mix(profile,outside.profile,edge),mix(flow,outside.flow,edge),
                       mix(mask*oceanCloud(xy),outside.mask,edge));
  }

  // Two phases let advected features wrap at 2400 seconds without jumping.
  vec4 flightTurbulence(vec3 p, vec2 flow, float age, float blend) {
    vec3 a = p-vec3(flow*age,0.);
    return mix(textureLod(vaporNoise,a*92.,0.),
               textureLod(vaporNoise,(a+vec3(flow*2400.,0.))*92.,0.),blend);
  }

  vec3 volumeFlight(vec3 origin, vec3 direction, float farDistance,
                    vec3 ground, float visibility, bool sky) {
    vec3 base = clamp(ground,0.,1.);
    float amount = clamp(visibility,0.,1.);
    if(amount < .001 || farDistance <= 0. || met.y <= .00001) return base;
    float top = met.y, bottom = min(.00055,.2*top), span = top-bottom;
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
    if(!sky && endPoint.z >= -.0001 && endPoint.z < top
       && dot(endPoint.xy,endPoint.xy) < radius2) {
      vec3 light = flightSun(endPoint.xy);
      float sunlit = mix(1.,smoothstep(-.04,.22,light.z),sun.w);
      float offset = max(0.,bottom+.48*span-endPoint.z)/max(.22,light.z);
      vec2 caster = endPoint.xy+light.xy*offset;
      if(sunlit > .001 && dot(caster,caster) < radius2) {
        FlightCloud shadow = flightCloudAt(caster,age,blend);
        float above = 1.-smoothstep(bottom,top,endPoint.z);
        base *= 1.-.33*shadow.mask*above*sunlit*amount;
      }
    }
    #endif
    if(abs(direction.z) > 1.e-7) {
      vec2 bounds = (vec2(bottom,top)-origin.z)/direction.z;
      enter = max(enter,min(bounds.x,bounds.y));
      leave = min(leave,max(bounds.x,bounds.y));
    } else if(origin.z <= bottom || origin.z >= top) return base;
    if(enter >= leave) return base;
    // Limit the horizontal march so even grazing rays resolve nearby vapor.
    float distanceInCloud = min(leave-enter,8.*span);
    float haze = (1.-smoothstep(.012,.065,enter))*(1.-smoothstep(.025,.15,abs(direction.z)));
    haze += smoothstep(.025,.15,abs(direction.z));
    if(haze < .001) return base;
    vec3 first = origin+direction*enter;
    vec3 middle = first+direction*(.5*distanceInCloud);
    vec3 last = first+direction*distanceInCloud;
    #ifdef TRANSIT_PASS
    // Integrate a single sample over the actual visible interval, including
    // when the eye passes through the layer. Keep the same lighting model.
    const int steps = 1;
    #else
    int steps = met.z <= 1. ? 1 : (met.z <= 3. ? 6 : (met.z <= 5. ? 10 : 16));
    #endif
    // Use one lookup site for the centre and both endpoints. Inlining
    // three copies can spill the forecast and wind state on integrated GPUs.
    FlightCloud mid,front,back;
    int count=steps>1&&dot(middle.xy,middle.xy)<1.17&&length(last.xy-first.xy)>.0001?3:1;
    for(int j=0;j<count;j++){
      FlightCloud sampleField=flightCloudAt(j==0?middle.xy:j==1?first.xy:last.xy,age,blend);
      if(j==0)mid=sampleField;
      else if(j==1)front=sampleField;
      else back=sampleField;
    }
    if(world.x<.9&&dot(middle.xy,middle.xy)>1.)mid.mask=max(mid.mask,vortex(middle.xy*world.x));
    if(count==1){front=mid;back=mid;}
    if(max(mid.mask,max(front.mask,back.mask)) < .002) return base;
    vec3 light = flightSun(middle.xy);
    float day = mix(1.,smoothstep(-.18,.12,light.z),sun.w);
    float lowSun = exp(-abs(light.z)*6.)*sun.w;
    vec3 ambient = mix(vec3(.075,.12,.21),vec3(.69,.78,.9),day);
    vec3 direct = day*mix(vec3(1.,.98,.94),vec3(1.,.57,.26),lowSun);
    float angle = clamp(dot(direction,light),-1.,1.);
    float phase = min(4.,.72*scatter(angle,.57)+.28*scatter(angle,-.23));
    vec3 radiance = vec3(0.);
    float transmittance = 1.;
    float slices=float(steps);
    #ifdef GROUND_PASS
    // A ridge can clip the cloud to a fraction of a single noise cell.
    // Aim for four samples per coarse cell (1 / (92 * 32) map radii),
    // keeping the full budget across a deck. Integrate the last partial
    // interval at its own midpoint so the opacity stays continuous.
    slices=min(slices,max(2.,distanceInCloud*max(11500.,slices/span)));
    #endif
    for(int i=0;i<steps;i++) {
      float width=min(1.,slices-float(i));
      if(width<=0.)break;
      float t = (float(i)+.5*width)/slices;
      vec3 p = first+direction*(distanceInCloud*t);
      float z = clamp((p.z-bottom)/span,0.,1.);
      float edge = smoothstep(0.,.10,z)*smoothstep(0.,.13,1.-z);
      float w = abs(2.*t-1.);
      FlightCloud side = front; if(t >= .5) side = back;
      float mask = mix(mid.mask,side.mask,w);
      if(mask < .001) continue;
      vec3 profile = mix(mid.profile,side.profile,w);
      vec2 flow = mix(mid.flow,side.flow,w);
      vec3 h = (vec3(z)-vec3(.18,.49,.82))/vec3(.195,.29,.145);
      float vertical = dot(profile,exp(-h*h)*vec3(2.85,2.1,3.55));
      float density = mask*edge, shade = 0.;
      if(steps > 1) {
        vec4 n = flightTurbulence(p,flow,age,blend);
        float loft = dot(n,vec4(.50,.29,.15,.06));
        float billow = smoothstep(.1,.77,loft+.28*(mask-.5)-.14*(n.w-.5));
        density *= vertical*(.08+1.52*billow);
        if(steps >= 10 && density > .015) {
          vec3 q = p+light*min(.00063,.36*span);
          vec4 s = flightTurbulence(q,flow,age,blend);
          shade = smoothstep(.18,.78,dot(s,vec4(.5,.3,.15,.05)))*mask*(1.-z);
        } else shade = mask*(1.-z)*.5;
      } else {
        // A single integral for the low-power setting, including partial rays.
        density *= mix(1.,vertical,1.-smoothstep(.14,.66,abs(last.z-first.z)/span));
      }
      float mass = 1.85*density*distanceInCloud*width/(span*slices);
      float opacity = 1.-exp(-mass);
      vec3 lit = ambient*(.65+.25*z)+direct*(.20+.22*z+.105*phase*exp(-density));
      lit *= 1.-.32*shade;
      radiance += transmittance*opacity*lit;
      transmittance *= 1.-opacity;
      if(transmittance < .018) break;
    }
    return clamp(mix(base,base*transmittance+radiance,amount*haze),0.,1.);
  }
`;
