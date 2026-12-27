'use strict';
// The same surface supplies the ray hit, lighting normal and crest foam.
// Coordinates are metres relative to a periodically rebased camera.
const shoreGLSL=`
  uniform highp sampler2DArray seaMap;
  // Signed metres from the shore, positive offshore. Carry the breaker
  // toward the same contour that cuts the water, regardless of camera yaw.
  // Return shallow-water tint, beach coverage, cliff coverage and foam.
  vec4 breakers(vec2 p,float pixel,float d,vec2 uphill,vec2 inland,float cover,
                vec3 ray,float distanceM,inout float land,out vec3 breaker,out Roller roller){
    roller=stillRoller();
    breaker=vec3(0.);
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
    vec4 cycle=shoreCycle(uv);
    float wash=cycle.y*mix(9.4,1.5,rocks);
    float waterline=d+wash;
    float aa=.46+pixel;
    land=mix(land,1.-smoothstep(-aa,aa,waterline),cover);
    float beach=influence*(1.-smoothstep(8.,span*1.58,abs(d)));
    // Receding swash leaves a darker, reflective strip above the water.
    float bank=influence*(1.-smoothstep(2.,d<0.?13.:span*1.96,abs(d)));
    float damp=smoothstep(-12.,-1.,d+wash*.38)*(1.-smoothstep(-2.,6.,d));
    vec4 result=vec4(bank,beach*(1.-rocks),beach*rocks,0.);
    result.x*=mix(.45,1.,max(damp,smoothstep(-2.,1.,d)));
    if(amp<=0.)return result;
    // Narrow advancing crest, slower widening foam behind it. Filter
    // the front in metres before it becomes narrower than one pixel.
    float phase=fract(cycle.x+d/span+bar*.045+.5)-.5;
    float blur=pixel/span;
    // Shallow water steepens the approaching face. Use its height
    // and derivative for the hit and normal even with foam disabled.
    float width=.092+blur;
    float x=phase/width;
    float peak=exp2(-x*x);
    float lift=influence*cycle.w*smoothstep(-.5,6.,d)*(1.-smoothstep(.02,.24,blur));
    vec2 axis=dot(inland,inland)>1.e-16?normalize(inland):uphill/max(.001,slope);
    breaker=vec3(axis*(1.3863*x*peak/(width*span)),peak-.17)*lift;
    if(dot(axis,axis)>.5&&pixel<1.9&&d>0.&&d<65.){
      // Convert the signed coast ramp to metres on this transect.
      // Let the underwater bar stagger release along the crest.
      float metric=clamp(1570.*length(inland),.72,1.3);
      vec4 frontCycle=cycle;
      frontCycle.x+=.056*bar;
      roller=traceSurf(seaMap,ray,distanceM,pixel,d/metric,axis,rocks,frontCycle,cover);
    }
    if(swell.w<=0.)return result;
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
    // Pin aeration to the displaced lip. Sampling at sea level would
    // stretch a thin line of white paint across the whole front.
    float washRoll=0.;
    if(roller.foam>.001){
      vec2 sheet=(p+ray.xy*roller.shift)/4096.;
      float bubbles=textureLod(ridgeMap,sheet*1151.+flow*8.,max(0.,log2(105.*pixel))).r;
      float fill=.47*froth+.53*bubbles;
      washRoll=roller.foam*(.39+.95*fill)*smoothstep(.22,.62,fill);
    }
    float foam=(mix(front*cycle.w,washRoll,roller.amount)+(.39*cycle.w+.69*cycle.z)*runup*smoothstep(.12,.58,froth))*
      smoothstep(-aa,aa,waterline)/(1.+4.*blur);
    // Leave isolated bubbles on draining sand after the sheet recedes.
    foam+=(1.-rocks)*damp*(1.-smoothstep(-2.,.0,waterline))*
          smoothstep(.57,.74,froth)*max(0.,cycle.w*.44-cycle.y);
    // On steep faces the run-up turns into a burst that rises above
    // the wet band and falls back in broken rivulets on the rock.
    if(rocks>0.&&d<6.&&d>-24.){
      float jet=cycle.z;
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
    result.w=sat(foam*influence*swell.w*1.88);
    return result;
  }
  vec3 closeWater(vec3 base,vec2 metres,float distanceM,float pixel,vec3 ray,vec3 sunDir,
                  float shallow,float river,vec3 breaker,Roller roller,out float offsetM){
    vec2 p=metres/4096.;
    vec2 flow=vec2(.00062,-.00039)*swell.x;
    float strength=min(1.3,swell.y)*(1.-.86*river);
    vec2 slope=vec2(0.);
    float crest=0.,fold=0.;
    offsetM=0.;
    float span=distanceM/max(1.,view.z*world.x*camera.w);
    float footprint=max(.21*pixel,sqrt(pixel*min(pixel,span)));
    float foamNoise=0.;
    if(footprint<4.2&&strength>0.){
      vec2 bend=sin(6.2831853*(mat2(11.,-7.,3.,15.)*p+flow))*.042;
      float resolved=1.-smoothstep(.72,4.2,footprint);
      float amplitude=1.66*(1.-.56*shallow);
      float lift=amplitude*resolved*strength*smoothstep(.008,.047,-ray.z)
                  *(1.-smoothstep(.72,2.4,footprint));
      vec4 mainSea=swellHit(seaMap,metres/128.+bend,ray,distanceM,lift,offsetM);
      slope=mainSea.yz*(amplitude*(1.+.5*mainSea.x)*resolved);
      crest=crestHeight(mainSea.x)*resolved;
      fold=mainSea.w*resolved;
      metres+=ray.xy*offsetM;
      p=metres/4096.;
      vec4 shortSea=windChop(seaMap,metres/16.+2.*bend.yx,slope,footprint);
      slope+=shortSea.yz*1.22;
      fold+=.55*shortSea.w;
      foamNoise=shortSea.w+.9*shortSea.x;
    }
    // Frequencies below the grazing ray's footprint merge into a
    // rougher surface. Keep their reflected light, not isolated spikes.
    float rough=smoothstep(.022,.82,footprint);
    // At altitude a pixel covers many breakers. Use the measured pattern of
    // wave trains instead of the few resolved sinusoids repeating to infinity.
    if(footprint>.25&&footprint<300.&&strength>0.){
      vec2 warp=.045*sin(6.2831853*(p.yx+flow));
      vec2 a=mat2(1.,-1.,1.,1.)*p+flow+warp;
      vec2 b=mat2(2.,-1.,1.,2.)*p-flow-warp.yx;
      vec2 train=vec2(swatch(a,5.,2400./footprint),swatch(b,5.,1600./footprint));
      float weight=smoothstep(.25,1.55,footprint)*(1.-smoothstep(80.,300.,footprint));
      slope+=train*vec2(.34,.26)*weight;
      fold+=.43*weight*(train.x+train.y);
    }
    // Break the cap of a steep wave into streaks and isolated bubbles.
    float grain=0.;
    if(strength>0.&&footprint<.52){
      vec2 uv=mat2(123.,-86.,110.,133.)*p-.126*slope;
      float lod=max(0.,log2(max(.01,29.*footprint)));
      vec2 noise=vec2(textureLod(ridgeMap,uv-swell.x*vec2(.023,.011),lod).r,
                      textureLod(ridgeMap,uv.yx-swell.x*vec2(.017,-.034),lod).r)-.48;
      grain=dot(noise,vec2(.84,1.13))*(1.-smoothstep(.14,.52,footprint));
      slope+=noise*.23*(1.-smoothstep(.036,.29,footprint));
    }
    vec4 tap=waterImpact(ray.xy*distanceM,pixel);
    float compression=sat(fold*.63+.52*crest);
    vec2 tilt=(slope*strength+breaker.xy)*mix(.68,1.,smoothstep(.007,.16,-ray.z))-tap.xy*.45;
    offsetM=max(-.94*distanceM,offsetM-breaker.z/max(.19,-ray.z));
    vec3 n=normalize(vec3(-tilt,1.-.29*compression*strength));
    if(roller.amount>0.){
      offsetM=mix(offsetM,roller.shift,roller.amount);
      // Leave wind-scale texture on the sheet and damp the long swell.
      vec3 sheet=normalize(roller.normal+vec3(.22*slope*strength-.45*tap.xy,0.));
      n=normalize(mix(n,sheet,roller.amount));
      crest=mix(crest,clamp(-roller.shift*ray.z,0.,1.4),roller.amount);
    }
    vec3 reflection=reflect(ray,n);
    float through=sat(dot(ray,sunDir))*(1.-sat(dot(n,-ray)));
    float light=smoothstep(-.075,.65,sunDir.z)*(1.-.38*material.x);
    float sunward=sat(dot(n,sunDir));
    vec3 bed=mix(vec3(.01,.205,.317),vec3(.034,.49,.48),shallow);
    bed=mix(bed,base,.21)*(.78+.36*light+.30*(sunward-sunDir.z));
    float translucent=sat(.19+.76*crest+.19*fold)*strength+max(0.,breaker.z)*.65;
    bed+=vec3(.044,.30,.29)*translucent*(.47+.59*light+1.12*through);
    bed+=vec3(.046,.21,.18)*shallow*(compression*compression*strength+tap.w);
    // Subpixel whitecaps cover only a fraction of a distant water pixel.
    float whitecap=(compression+.20*shallow+.27*grain+.14*foamNoise)*strength;
    whitecap*=1.-.52*smoothstep(.22,1.9,footprint);
    float foam=tap.z;
    if(whitecap>.16&&swell.w>0.){
      vec2 uv=mat2(832.,-483.,423.,665.)*p-.17*slope-swell.x*vec2(.10,.063);
      float lace=textureLod(ridgeMap,uv,max(0.,log2(max(.01,174.*footprint)))).r-.48;
      float cap=smoothstep(.31,.67,whitecap+.43*lace);
      foam+=swell.w*(cap+.46*smoothstep(.19,.42,whitecap)*smoothstep(.0,.23,lace+grain));
    }
    vec3 surface=seaReflection(bed,ray,n,reflection,sunDir,material.x,rough);
    surface*=roller.shade;
    surface+=vec3(.012,.22,.21)*(1.-roller.shade)*light;
    foam*=1.-.85*roller.amount;
    surface=mix(surface,vec3(.86,.95,.98)*(.79+.20*light+.11*grain),sat(foam));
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
