'use strict';
// The same surface supplies the ray hit, lighting normal and crest foam.
// Coordinates are metres relative to a periodically rebased camera.
const shoreGLSL=`
  uniform highp sampler2DArray seaMap;
  vec4 seaBand(vec2 uv,float band){
    return decodeSea(textureLod(seaMap,vec3(uv,band),0.),band);
  }
  // Signed metres from the shore, positive offshore. Carry the breaker
  // toward the same contour that cuts the water, regardless of camera yaw.
  // Return shallow-water tint, beach coverage, cliff coverage and foam.
  vec4 breakers(vec2 p,float pixel,float d,vec2 uphill,float cover,inout float land){
    float slope=length(uphill);
    float rocks=smoothstep(.049,.138,slope);
    float span=mix(28.,17.,rocks);
    cover*=1.-smoothstep(8.,24.,pixel);
    float influence=cover*(1.-smoothstep(1.1,2.4,abs(d)/span));
    // Narrow the whole transition, including the quiet water beyond
    // the breakers. Fading the mask with the foam leaves a grass halo.
    if(influence<=0.){
      land=mix(land,1.-step(0.,d),cover);
      return vec4(0.);
    }
    vec2 uv=p/4096.;
    float bar=textureLod(ridgeMap,uv*7.,max(0.,log2(pixel))).r-.48;
    float seam=textureLod(ridgeMap,uv*48.,max(0.,log2(6.*pixel))).r-.48;
    d+=bar*4.3+seam*1.6;
    float amp=min(swell.y,1.3);
    float time=swell.x;
    float pulse=time*.173+bar*.22+.09*sin(.45*time+TAU*(uv.x*38.+uv.y*17.));
    float wash=amp*(.31+.69*sin(TAU*(pulse+.082)));
    float waterline=d+wash*mix(6.7,1.6,rocks);
    float aa=.46+pixel;
    land=mix(land,1.-smoothstep(-aa,aa,waterline),cover);
    float beach=influence*(1.-smoothstep(8.,span*1.58,abs(d)));
    // Receding swash leaves a darker, reflective strip above the water.
    float bank=influence*(1.-smoothstep(2.,d<0.?13.:span*1.96,abs(d)));
    vec4 result=vec4(bank,beach*(1.-rocks),beach*rocks,0.);
    if(amp<=0.||swell.w<=0.)return result;
    // Narrow advancing crest, slower widening foam behind it. Filter
    // the front in metres before it becomes narrower than one pixel.
    float phase=fract(pulse+d/span+.5)-.5;
    float blur=pixel/span;
    float lip=1.-smoothstep(.007,.062+blur,abs(phase));
    float trail=smoothstep(-.05-blur,.06+blur,phase)*(1.-smoothstep(.06,.41,phase));
    vec2 flow=vec2(.014,-.011)*time;
    float lace=textureLod(ridgeMap,uv*116.+flow+.031*bar,max(0.,log2(15.*pixel))).r;
    float spray=textureLod(ridgeMap,uv.yx*527.-flow*4.,max(0.,log2(66.*pixel))).r;
    float froth=.62*lace+.38*spray;
    // Break the leading edge into tongues and leave perforated lace
    // behind it, using the same two filtered samples as the rock spray.
    float tongue=1.-smoothstep(.006,.045+blur,abs(phase+.12*(froth-.48)));
    float front=(.56*lip+.72*tongue)*smoothstep(.10,.51,froth+.13)+trail*smoothstep(.32,.68,froth);
    float runup=1.-smoothstep(0.,aa+2.7+lace*3.,abs(waterline));
    float foam=(front+.92*runup*smoothstep(.12,.58,froth))*
      smoothstep(-aa,aa,waterline)/(1.+4.*blur);
    // On steep faces the run-up turns into a burst that rises above
    // the wet band and falls back in broken rivulets on the rock.
    if(rocks>0.&&d<6.&&d>-24.){
      float impact=fract(pulse+.35)-.35;
      float jet=smoothstep(-.074,.095,impact)*(1.-smoothstep(.095,.49,impact));
      if(jet>0.){
        // Advect spray up the face along the projected terrain gradient.
        // Its fine fringe separates into droplets before the drain-back.
        vec2 climb=uphill*(jet/slope);
        float plume=textureLod(ridgeMap,uv*78.-climb*.165,max(0.,log2(10.*pixel))).r;
        float reach=jet*(3.+7.*lace+11.*plume);
        float sheet=smoothstep(-reach-2.-aa,-reach+2.+aa,d);
        float droplets=smoothstep(-reach-5.,-reach,d)*smoothstep(.47,.86,spray);
        float mist=sheet*(.34+.85*plume)+.73*droplets;
        foam+=rocks*jet*mist*(1.-smoothstep(0.,6.,d))*smoothstep(-24.,-18.,d);
      }
    }
    result.w=sat(foam*influence*amp*swell.w*1.76);
    return result;
  }
  vec3 closeWater(vec3 base,vec2 metres,float distanceM,float pixel,vec3 ray,vec3 sunDir,float shallow,out float offsetM){
    vec2 p=metres/4096.;
    vec2 flow=vec2(.00062,-.00039)*swell.x;
    float strength=min(1.3,swell.y);
    vec2 slope=vec2(0.);
    float crest=0.,fold=0.;
    offsetM=0.;
    if(pixel<4.2&&strength>0.){
      // A slow periodic bend separates repeated patches without causing
      // swimming when the camera crosses a 4096 m boundary.
      vec2 bend=sin(6.2831853*(mat2(11.,-7.,3.,15.)*p+flow))*.042;
      vec2 uv=metres/128.+bend;
      float resolved=1.-smoothstep(.72,4.2,pixel);
      float lift=resolved*strength*(1.-.56*shallow);
      float drop=max(.01,-ray.z);
      // Start on the eye side of the mean plane. Bound the intersection
      // near the horizon, where many crests project to a single pixel.
      float scale=lift*smoothstep(.04,.21,drop)*(1.-smoothstep(.38,1.9,pixel));
      float reach=min(1.48*scale/drop,.88*distanceM);
      float t=-.48*reach;
      if(reach>.001){
        for(int i=0;i<4;i++){
          vec4 band=seaBand(uv+ray.xy*(t/128.),0.);
          float error=t*drop+scale*band.x;
          float gradient=drop+scale*dot(ray.xy,band.yz);
          t=clamp(t-error/max(.11,gradient),-reach,reach);
        }
        offsetM=t;
      }
      vec4 mainSea=seaBand(uv+ray.xy*(offsetM/128.),0.);
      slope=mainSea.yz*resolved*(1.-.38*shallow);
      crest=mainSea.x*resolved;
      fold=mainSea.w*resolved;
      metres+=ray.xy*offsetM;
      p=metres/4096.;
      if(pixel<.61){
        vec4 chop=seaBand(metres/16.-.073*slope+2.*bend.yx,1.);
        float detail=1.-smoothstep(.18,.61,pixel);
        slope+=detail*chop.yz;
        // A rotated, shorter copy gives crossing wavelets. Only resolve
        // wavelengths that cover at least a few pixels in this view.
        if(pixel<.19){
          vec2 crossUV=mat2(4.,-3.,3.,4.)*(metres/16.)-.16*slope;
          vec4 crossSea=seaBand(crossUV-swell.x*vec2(.047,.013),1.);
          float fine=1.-smoothstep(.018,.19,pixel);
          slope+=mat2(.8,.6,-.6,.8)*crossSea.yz*.86*fine;
          fold+=.31*crossSea.w*fine;
        }
        fold+=.56*chop.w*detail;
      }
    }
    // Frequencies below the grazing ray's footprint merge into a
    // rougher surface. Keep their reflected light, not isolated spikes.
    float rough=smoothstep(.18,1.8,pixel);
    // At altitude a pixel covers many breakers. Use the measured pattern of
    // wave trains instead of the few resolved sinusoids repeating to infinity.
    if(pixel>.25&&pixel<300.&&strength>0.){
      vec2 warp=.045*sin(6.2831853*(p.yx+flow));
      vec2 a=mat2(1.,-1.,1.,1.)*p+flow+warp;
      vec2 b=mat2(2.,-1.,1.,2.)*p-flow-warp.yx;
      vec2 train=vec2(swatch(a,5.,2400./pixel),swatch(b,5.,1600./pixel));
      slope+=train*vec2(.39,.26)*smoothstep(.25,1.55,pixel);
      fold+=.43*rough*(train.x+train.y);
    }
    // Capillary waves and porous foam share two filtered noise samples.
    float grain=0.;
    if(strength>0.&&pixel<1.6){
      vec2 uv=mat2(84.,-59.,102.,54.)*p-.082*slope;
      float lod=max(0.,log2(max(.01,24.*pixel)));
      vec2 noise=vec2(textureLod(ridgeMap,uv-swell.x*vec2(.023,.011),lod).r,
                      textureLod(ridgeMap,uv.yx-swell.x*vec2(.017,-.034),lod).r)-.48;
      grain=dot(noise,vec2(.84,1.13))*(1.-smoothstep(.14,1.6,pixel));
      slope+=noise*.31*(1.-smoothstep(.05,.44,pixel));
      if(pixel<.15){
        vec2 capillary=mat2(493.,-261.,387.,593.)*p-.18*slope;
        float mip=max(0.,log2(max(.01,142.*pixel)));
        vec2 fleck=vec2(textureLod(ridgeMap,capillary-swell.x*.064,mip).r,
                        textureLod(ridgeMap,capillary.yx+swell.x*.051,mip).r)-.48;
        float fine=1.-smoothstep(.012,.15,pixel);
        grain+=fine*(fleck.x+fleck.y);
        slope+=fleck*.21*fine;
      }
    }
    vec4 tap=waterImpact(ray.xy*distanceM,pixel);
    float incidence=smoothstep(.018,.19,-ray.z);
    float compression=sat(fold*.74+.39*crest);
    vec2 tilt=slope*strength*mix(.45,1.,incidence)-tap.xy*.45;
    vec3 n=normalize(vec3(-tilt,1.-.38*compression*strength));
    vec3 reflection=reflect(ray,n);
    vec3 bed=mix(vec3(.008,.127,.195),vec3(.028,.434,.45),shallow);
    bed=mix(bed,base,.27)+vec3(.024,.121,.133)*(crest*.55+.21*fold+.19*grain)*strength;
    bed+=vec3(.043,.21,.19)*shallow*(compression*compression*strength+tap.w);
    float breaking=smoothstep(.44,.84,(compression+.28*shallow+.71*grain)*strength);
    float through=sat(dot(ray,sunDir))*(1.-sat(dot(n,-ray)));
    bed+=vec3(.013,.23,.184)*(.14+.86*through)*compression*strength;
    float foam=sat(breaking*swell.w*(.76+.22*shallow)+tap.z);
    vec3 surface=seaReflection(bed,ray,n,reflection,sunDir,material.x,rough);
    surface=mix(surface,vec3(.81,.93,.95),foam);
    // At boat height the last water pixel can be only a few kilometres
    // away. Meet the sky's horizon colour before atmospheric fog sets in.
    // Leave nearby facets, boat reflections and wakes at full contrast.
    if(pixel>25.&&abs(ray.z)<.017){
      float edge=(1.-smoothstep(.0,.017,abs(ray.z)))*smoothstep(25.,210.,pixel);
      float beam=max(0.,dot(ray,eyeSun));
      vec3 horizon=vec3(.76,.863,.92)+vec3(.21,.125,.061)*pow(beam,6.);
      surface=mix(surface,horizon,edge*smoothstep(-.19,.25,sunDir.z));
    }
    return vesselWake(surface,ray.xy*(distanceM+offsetM),pixel,reflection);
  }
`;
