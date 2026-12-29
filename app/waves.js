'use strict';
// Directional wave packets for a wide range of map scales. The broad views
// use only analytic waves. See README.md for sources and limitations.
const waterGLSL=`
  uniform vec4 swell; // time, strength, glint, foam
  uniform vec4 waterTap; // local centre, seconds since impact, reach
  vec4 waterImpact(vec2 p,float pixel){
    if(waterTap.w<=0.||swell.y<=0.)return vec4(0.);
    vec2 d=(p-waterTap.xy)/waterTap.w;
    float age=waterTap.z/2.8;
    float r=length(d),x=r-(.05+.95*age);
    if(abs(x)>.31)return vec4(0.);
    float gain=min(1.,swell.y)*(1.-smoothstep(.0,1.,age))*
      (1.-smoothstep(.024,.068,pixel/waterTap.w));
    float wave=sin(x*42.)*exp2(-62.*x*x)*gain;
    return vec4(-d/max(.01,r)*wave,.42*swell.w*max(0.,wave),.55*abs(wave));
  }
  vec3 impactLight(vec2 p,float density){
    vec4 ripple=waterImpact(p,1./max(1.,density));
    return vec3(.23,.44,.53)*(ripple.z+.38*ripple.w)+.08*ripple.x;
  }
  #ifdef CITY_WATER
    uniform vec3 waterOrigin;
    uniform vec4 waterBend,waterPhase;
  #else
    const vec3 waterOrigin=vec3(0.);
    const vec4 waterBend=vec4(0.),waterPhase=vec4(0.);
  #endif
  // xy = slope normal, z = breaking fraction, w = focusing of light.
  vec4 waveField(vec2 pos,float pixels,float fetchFactor){
    if(swell.y<.001||pixels<1.)return vec4(0.);
    const vec4 dx=vec4(.940,-.600,.351,.801);
    const vec4 dy=vec4(.341,.800,.936,-.599);
    const vec4 k=vec4(5.67,9.43,18.3,33.1);
    float t=swell.x;
    vec2 packet=pos*vec2(.92,.52)-t*vec2(.21,.07);
    float gust=.72+.28*sin(packet.x+waterOrigin.x+sin(packet.y+waterOrigin.y))*cos(.83*packet.y+waterOrigin.z);
    // The shorter reflected train enters intermittently. Suppress frequencies
    // that cannot be resolved at this obliquity and rendering resolution.
    // The compressed crest and its reflected sun contain harmonics above
    // the carrier. Fade the carrier well before the two-pixel limit.
    vec4 filterW=1.-smoothstep(vec4(.43),vec4(1.46),k/pixels);
    vec4 A=filterW*vec4(.31,.255,.245,.216)*vec4(.93,gust,1.,gust);
    A*=min(1.28,swell.y)*fetchFactor;
    // Break the lattice of long crossing wave trains with low-frequency
    // phase drift. Resolving a second scale never changes the mean level.
    vec2 swellBend=sin(pos.yx*vec2(1.54,1.22)+packet*.69+waterBend.xy);
    vec2 shifted=pos+.13*swellBend+.044*sin(mat2(2.3,-1.7,1.8,3.2)*pos+swellBend.yx+waterBend.zw);
    vec4 phase=k*(shifted.x*dx+shifted.y*dy)-t*vec4(1.62,2.09,2.91,3.92)+vec4(.6,4.2,1.8,2.6)+waterPhase;
    vec4 c=A*cos(phase),u=A*sin(phase);
    float xx=1.-dot(dx*dx,u), yy=1.-dot(dy*dy,u), xy=-dot(dx*dy,u);
    float J=xx*yy-xy*xy;
    vec2 slope=mat2(yy,-xy,-xy,xx)*vec2(dot(dx,c),dot(dy,c));
    vec2 n=normalize(vec3(-slope,max(.16,J))).xy;
    return vec4(n,(1.-smoothstep(.34,.59,J))*swell.w,clamp(.83-J,0.,.7));
  }
  // The FFT stores signed height, two height derivatives and curvature.
  // The short band's height range is one tenth of the long band's.
  vec4 decodeSea(vec4 texel,float band){
    return (texel*255.-128.)*vec4(mix(.0125,.00125,band),.003125,.003125,.0078125);
  }
  #if defined(GROUND_PASS) || defined(CITY_WATER)
  // Phase at the bank, run-up, impact and group energy. Both water
  // passes use whole spatial cycles so moving the origin is invisible.
  vec4 shoreCycle(vec2 tile){
    vec2 q=6.2831853*mat2(19.,-13.,7.,37.)*tile;
    float group=sin(q.x-.37*swell.x+.58*sin(.23*swell.x+q.y));
    float energy=(.76+.23*group)*min(1.3,swell.y);
    float pulse=swell.x*.162+.092*group+.036*sin(q.y-.49*swell.x);
    float phase=fract(pulse);
    // The tongue advances quickly, pauses, then drains down the beach.
    float run=smoothstep(.0,.24,phase)*(1.-smoothstep(.26,1.,phase));
    float contact=fract(pulse+.25)-.25;
    float impact=smoothstep(-.095,.055,contact)*(1.-smoothstep(.055,.43,contact));
    return vec4(pulse,(run-.26)*energy,impact*energy,energy);
  }
  // Continuous ray/section intersection. A plunging wave can cover the
  // same point on the bed three times. Solve each quadratic, retaining
  // the nearest front-facing root, including the underside of the lip.
  // Projecting perpendicular to the ray gives a*s*s + 2*b*s + c = 0.
  void crestArc(vec2 A,vec2 B,vec2 C,vec2 origin,vec2 across,float part,inout vec4 hit){
    vec2 l=B-A,k=C-B-l;
    float a=dot(k,across),b=dot(l,across),c=dot(A-origin,across);
    float det=b*b-a*c;
    if(det<=0.||(a==0.&&b<=0.))return;
    float s=b<0.?(sqrt(det)-b)/a:-c/(sqrt(det)+b);
    if(!(s>=0.&&s<=1.))return;
    float height=A.y+s*(2.*l.y+s*k.y);
    if(height>hit.x)hit=vec4(height,l+s*k,part+s);
  }
  struct Roller{vec3 normal;float shift;float amount;float foam;float shade;};
  Roller stillRoller(){
    return Roller(vec3(0.,0.,1.),0.,0.,0.,1.);
  }
  vec4 surfSection(highp sampler2DArray field,vec2 uv,float rocks){
    vec4 beach=textureLod(field,vec3(uv,2.),0.);
    if(rocks<=0.)return beach;
    return mix(beach,textureLod(field,vec3(uv,3.),0.),rocks);
  }
  // The shallow-water solve cannot itself represent a multivalued free
  // surface. At the depth-limited jump launch a sheet at the measured
  // flow speed, carry its tip ballistically, then dissipate it as foam.
  Roller traceSurf(highp sampler2DArray field,vec3 ray,float distanceM,float pixel,
                   float d,vec2 axis,float rocks,vec4 cycle,float strength){
    Roller water=stillRoller();
    float drop=-ray.z;
    float amount=strength*smoothstep(.027,.11,drop)*(1.-smoothstep(.42,1.9,pixel))*
                 smoothstep(.1,2.4,d);
    if(amount<=.001||cycle.w<.01)return water;
    // The sea-level intercept can lie well beyond the breaking zone.
    // Keep the crest if its projection, not the plane, meets this ray.
    float limit=30.+max(0.,-dot(axis,ray.xy))*min(30.,2.8/drop);
    if(d>limit)return water;
    float phase=fract(cycle.x-.04);
    vec2 direction=vec2(-dot(axis,ray.xy),ray.z);
    float time=phase+.5/64.;
    vec2 uv=vec2(min(2.*d+.5,61.5)/64.,time);
    vec4 state=surfSection(field,uv,rocks)*255.;
    float gain=cycle.w;
    float shift=clamp((128.-state.r)*gain/(64.*drop),-.92*distanceM,6.);
    // Correct the intersection once using the depth gradient, including
    // the back of the bore. Keep steep front intersections for the arc pass.
    uv.x=clamp((d+shift*direction.x+.25)/32.,.5/64.,61.5/64.);
    state=surfSection(field,uv,rocks)*255.;
    float gradient=(state.g-128.)*(gain/112.);
    float residual=shift*drop+(state.r-128.)*(gain/64.);
    shift-=clamp(residual/max(.23,drop+gradient*direction.x),-2.,2.);
    water.normal=normalize(vec3(axis*gradient,1.));
    water.shift=max(-.92*distanceM,shift);
    water.amount=amount*(1.-smoothstep(24.,30.,d));
    float flow=(state.b-128.)/28.;
    water.foam=state.a*(gain/255.)*(1.+.22*abs(flow));
    // When the next wave enters this strip the previous one is already
    // in the swash zone. The solved bed and velocity stay periodic.
    float exposure=smoothstep(.01,.08,phase)*(1.-smoothstep(.90,.99,phase));
    if(exposure<=0.)return water;
    vec4 front=surfSection(field,vec2(62.5/64.,time),rocks)*255.;
    float x=d-front.r/8.;
    float H=front.b*(gain/112.);
    if(H<.09||abs(x)>3.*H+abs(direction.x)*(2.*H+.5)/drop)return water;
    float base=(front.g-128.)*(gain/64.);
    float speed=front.a/96.;
    float age=(surfSection(field,vec2(63.5/64.,time),rocks).r*255.-128.)/56.;
    // A taller wave breaks earlier. Speeds are relative to the bore.
    age+=.52*(gain-.72);
    float duration=sqrt(2.*H/9.81);
    float impact=age/duration;
    float curl=smoothstep(-.40,.45,impact);
    float flight=clamp(age,0.,duration);
    float throwM=speed*flight;
    float fall=.5*9.81*flight*flight;
    float run=clamp(throwM/H,0.,1.4);
    vec2 lip=mix(vec2(-.15,.84),vec2(-.26-run,.97-.92*fall/H),curl);
    vec2 mouth=mix(vec2(-.13,.53),vec2(.10,.50),curl);
    vec2 peak=vec2(.20,1.+curl*.11);
    vec2 origin=vec2(x,-base)/H,across=vec2(drop,direction.x);
    vec4 hit=vec4(-10.,0.,0.,0.);
    // Profile from the toe, through the hollow, around the falling lip,
    // over the crown and down its back. All control points are in H units.
    vec2 under=lip+vec2(.10,-.05);
    crestArc(vec2(-2.8,0.),vec2(-.33,.0),mouth,origin,across,0.,hit);
    crestArc(mouth,vec2(.43*curl-.11,.93),under,origin,across,1.,hit);
    crestArc(under,lip+vec2(-.17,-min(lip.y,.23*curl)),lip,origin,across,2.,hit);
    crestArc(lip,vec2(lip.x+.16,peak.y),peak,origin,across,3.,hit);
    crestArc(peak,vec2(.94,peak.y),vec2(2.8,.82),origin,across,4.,hit);
    if(hit.x<0.)return water;
    float t=-(base+hit.x*H)/drop;
    if(t<=-distanceM)return water;
    float side=abs(x+t*direction.x)/H;
    float w=exposure*smoothstep(.11,.61,H)*(1.-smoothstep(.8,2.7,side));
    w*=smoothstep(-.65,.01,impact)*(1.-smoothstep(1.04,1.91,impact));
    w*=smoothstep(.12,1.1,H/max(.001,pixel));
    w*=smoothstep(.01,.17,(distanceM+t)/distanceM);
    water.amount=max(water.amount,amount*w);
    vec3 n=normalize(vec3(axis*hit.z,hit.y));
    water.normal=normalize(mix(water.normal,n,w));
    water.shift=mix(water.shift,max(-.92*distanceM,t),w);
    float tip=1.-smoothstep(.36,1.54,abs(hit.w-2.93));
    float aerated=smoothstep(.78,1.32,impact)*(1.-smoothstep(1.38,2.1,impact));
    water.foam=mix(water.foam,1.16*tip+1.12*aerated,w);
    water.shade=1.-.39*curl*w*(1.-smoothstep(1.48,2.65,hit.w));
    return water;
  }
  // Height and slope come from the same periodic field as the hull probes.
  // Steepen the upper half of the profile, preserving the mean waterline.
  float crestHeight(float h){
    return h+.25*(h*h-.1521);
  }
  // Coordinates in 128 m patches. Intersect the front of the wave, not
  // the closest root to the flat plane (often behind the visible crest).
  // Bound the search by the packed height range and the eye position.
  vec4 swellHit(highp sampler2DArray field,vec2 uv,vec3 ray,float distanceM,
                float lift,out float shift){
    float drop=max(.001,-ray.z);
    shift=0.;
    if(lift>.001){
      // Limit the projected displacement before successive samples can
      // jump over a 6.4 m crest at the horizon. Keep its lighting normal.
      float scale=min(5.8,lift/drop);
      float front=-min(2.2*scale,.94*distanceM),back=1.05*scale;
      float t=0.;
      if(scale>3.6){
        // Bracket the first crossing on a shallow ray. A secant between
        // samples stays inside the crest even if its slope changes sign.
        float lo=front,hi=back,left=front,right=back;
        float stride=(back-front)/6.;
        for(int i=1;i<6;i++){
          float q=front+float(i)*stride;
          float h=textureLod(field,vec3(uv+ray.xy*(q/128.),0.),0.).r;
          float e=q+scale*crestHeight((255.*h-128.)*.0125);
          if(e>=0.){hi=q;right=e;break;}
          lo=q;left=e;
        }
        t=mix(lo,hi,-left/max(.00001,right-left));
        float h=textureLod(field,vec3(uv+ray.xy*(t/128.),0.),0.).r;
        float e=t+scale*crestHeight((255.*h-128.)*.0125);
        if(e<0.){lo=t;left=e;}else{hi=t;right=e;}
        t=mix(lo,hi,-left/max(.00001,right-left));
      }else{
        // A steep ray usually crosses once. Use the packed gradient.
        for(int i=0;i<2;i++){
          vec4 band=decodeSea(textureLod(field,vec3(uv+ray.xy*(t/128.),0.),0.),0.);
          float error=t+scale*crestHeight(band.x);
          float slope=1.+scale*(1.+.5*band.x)*dot(ray.xy,band.yz);
          t=clamp(t-error/max(.48,slope),front,back);
        }
      }
      shift=t;
    }
    return decodeSea(textureLod(field,vec3(uv+ray.xy*(shift/128.),0.),0.),0.);
  }
  // Short, crossing wavelets ride the longer slopes. Integer rotations
  // preserve periodicity at the edge of a map tile and at each rebase.
  // A grazing pixel is long but narrow. Keep the cross-wind component
  // beyond the point where its long axis would erase all surface detail.
  vec4 windChop(highp sampler2DArray field,vec2 uv,vec2 swellSlope,float pixel){
    if(pixel>=.85)return vec4(0.);
    vec4 chop=decodeSea(textureLod(field,vec3(uv-.17*swellSlope,1.),0.),1.);
    vec4 sum=chop*(1.-smoothstep(.20,.85,pixel));
    if(pixel<.19){
      vec2 p=mat2(4.,-3.,3.,4.)*uv-.29*chop.yz-.23*swellSlope;
      vec4 crossWave=decodeSea(textureLod(field,vec3(p-swell.x*vec2(.055,.016),1.),0.),1.);
      crossWave.yz=mat2(.8,.6,-.6,.8)*crossWave.yz;
      sum+=vec4(.19,.87,.87,.47)*crossWave*(1.-smoothstep(.035,.19,pixel));
      if(pixel<.055){
        vec2 cap=mat2(17.,8.,-8.,17.)*uv-.61*sum.yz+swell.x*vec2(-.18,.06);
        vec4 ripple=decodeSea(textureLod(field,vec3(cap,1.),0.),1.);
        ripple.yz=mat2(.905,-.426,.426,.905)*ripple.yz;
        sum+=vec4(.03,.54,.54,.22)*ripple*(1.-smoothstep(.008,.055,pixel));
      }
    }
    return sum;
  }
  // Integrate light in linear space. On the back of a wave the reflected
  // ray reaches another lit face, rather than a black strip of ocean.
  vec3 seaReflection(vec3 body,vec3 ray,vec3 n,vec3 bounce,vec3 lightDir,float cover,float rough){
    float view=clamp(-ray.z,0.,1.);
    float cosine=clamp(-dot(ray,n),0.,1.);
    float edge=1.-mix(cosine,view,rough*.46);
    float fresnel=.0204+.9796*edge*edge*edge*edge*edge;
    // A pixel collects a range of reflected directions around the
    // horizon. Soften the zero crossing before taking the square root
    // in the sky gradient, especially on unresolved, distant waves.
    float spread=.064+.18*rough;
    float elevation=.5*(bounce.z+sqrt(bounce.z*bounce.z+spread*spread));
    float cloud=clamp(cover,0.,1.);
    float sunset=1.-smoothstep(.0,.24,abs(lightDir.z));
    float beam=max(0.,dot(bounce,lightDir));
    vec3 horizon=mix(vec3(.79,.88,.94),vec3(.69,.75,.80),cloud);
    vec3 zenith=mix(vec3(.10,.39,.69),vec3(.48,.57,.67),cloud*cloud);
    vec3 sky=mix(horizon,zenith,min(1.,sqrt(elevation)*1.24));
    sky+=vec3(.34,.094,.018)*sunset*exp2(-7.*elevation)*(.26+.74*beam);
    // Drop the daylight reflection at dusk. The surface lighting pass
    // still supplies ambient and lunar light on the night side.
    sky*=.27+.73*smoothstep(-.23,.035,lightDir.z);
    float open=smoothstep(-.26-spread,.19+spread,bounce.z);
    vec3 adjacent=body*vec3(.85,1.08,1.13)+vec3(.036,.12,.133);
    vec3 reflected=mix(adjacent,sky,open);
    float masking=smoothstep(.0,.27+spread,cosine);
    vec3 radiance=mix(body*body,reflected*reflected,fresnel*(.85+.15*masking));
    // Broaden the solar disk as unresolved normal variance grows. A small
    // tail illuminates the path around the resolved pinpoints of light.
    float variance=.0013+.027*rough*rough;
    float lobe=variance/(variance+max(0.,1.-beam));
    float sun=swell.z*smoothstep(-.015,.082,lightDir.z)*(1.-.94*cloud*cloud);
    float spark=(.008/variance)*lobe*lobe+.07*pow(beam,28.);
    radiance+=mix(vec3(1.,.90,.72),vec3(1.,.51,.21),sunset)*sun*
              spark*(.14+.86*fresnel)*open*masking;
    return sqrt(max(radiance,vec3(0.)));
  }
  #endif
`;
function setWater(gl,location,o){
  gl.uniform4f(location,o.waveTime,o.waves*.01,o.glint*.01,o.foam*.01);
}
// Reduce each spatial phase in double precision before the city shader
// adds the local coordinates. Large Mercator offsets would quantize ripples.
function setWaterOrigin(gl,u,x,y){
  const wrap=r=>r%(2*Math.PI),a=.92*x,b=.52*y;
  gl.uniform3f(u.waterOrigin,wrap(a),wrap(b),wrap(.83*b));
  gl.uniform4f(u.waterBend,wrap(1.54*y+.69*a),wrap(1.22*x+.69*b),wrap(2.3*x+1.8*y),wrap(-1.7*x+3.2*y));
  gl.uniform4f(u.waterPhase,wrap(5.67*(.940*x+.341*y)),wrap(9.43*(-.600*x+.800*y)),
    wrap(18.3*(.351*x+.936*y)),wrap(33.1*(.801*x-.599*y)));
}

// Project a tap once. The water material masks the impulse on land, ice and
// buildings, so input never has to wait for a readback from the GPU.
function waterContact(view,x,y,o,districts){
  const v=terrainCamera(view),f=v.flight;
  const focal=f.R*f.D,dx=(x-f.x0)/focal,dy=(y-f.y0)/focal;
  const down=v.s+dy*v.c;
  if(down<=.001)return;
  const reach=d=>d*84/focal;
  const a=districts?.current();
  let city;
  if(a&&!a.offline&&a.amount>0){
    const [m,n,b,c]=a.m,det=m*c-n*b;
    const eye=districts.rise(a.ox,a.oy)+(f.street?.height??f.alt*2e7)+(a.deckLift||0);
    const along=v.s*dy-v.c,sa=Math.sin(v.a),ca=Math.cos(v.a);
    const u=dx*ca+along*sa,w=along*ca-dx*sa;
    let px=a.ox,py=a.oy,d;
    for(let i=0;i<3;i++){
      d=(eye-districts.rise(px,py))/down;
      px=a.ox+d*(u*c-w*b)/det;
      py=a.oy+d*(w*m-u*n)/det;
    }
    if(d>0&&px>=0&&px<=3&&py>=0&&py<=3)
      city={layer:'city',at:o.waveTime,x:px+a.left,y:py+a.top,radius:reach(d)};
  }
  const altitude=f.z+f.D*v.s,ratio=f.ratio;
  let plane=0,layer='earth',scale=1;
  if(o.outer&&o.hive&&hiveVisibility(view)>0){
    const sea=oceanState(view,o);
    if(sea.film>0&&altitude*ratio>sea.level){
      plane=sea.level/ratio;layer='ocean';scale=ratio;
    }else{
      const hit=screenToDisk(v,x,y,false,0);
      if(!hit)return;
      const cell=Hive.nearest(hit[0]*ratio,hit[1]*ratio);
      if(cell.id){
        const corrected=screenToDisk(v,x,y,false,cell.water/ratio);
        const basin=Hive.nearest(corrected[0]*ratio,corrected[1]*ratio);
        if(basin.id){plane=basin.water/ratio;layer='hive';scale=ratio}
      }
    }
  }
  const hit=screenToDisk(v,x,y,false,plane);
  if(!hit||altitude<=plane)return city;
  const tap={layer,at:o.waveTime,x:hit[0]*scale,y:hit[1]*scale,radius:scale*reach((altitude-plane)/down)};
  if(city){city.underlay=tap;return city}
  return tap;
}
function setWaterTap(gl,location,o,layer,x=0,y=0,scale=1){
  const tap=layer==='earth'&&o.waterTap?.underlay?o.waterTap.underlay:o.waterTap;
  if(!tap||tap.layer!==layer||o.waveTime<tap.at||o.waveTime-tap.at>=2.8||!o.waves)
    return gl.uniform4f(location,0,0,0,0);
  gl.uniform4f(location,(tap.x-x)*scale,(tap.y-y)*scale,o.waveTime-tap.at,
    tap.radius*(layer==='city'?1:scale));
}

// Both periods divide the 4096 m floating origin. Transfer one packed
// buffer instead of cloning an object for every deep-water mode. Keep
// double precision for phase and frequency even on long-running maps.
function seaModes(){
  const n=64,mask=n-1,random=randomSeries(72813),modes=[];
  for(const period of [128,16]){
    const first=modes.length;
    let energy=0;
    for(let y=-20;y<=20;y++)for(let x=-20;x<=20;x++){
      const k=Math.hypot(x,y),dir=.86*x+.51*y;
      if(k<2||k>20||dir<=0)continue;
      // A broad directional spectrum, with the strongest swell near 32 m.
      const power=Math.exp(-((period===128?19:11)/(k*k)))*(dir/k)**4/k**4;
      const amp=Math.sqrt(-Math.log(1-random())*power);
      if(amp<.0005)continue;
      const index=(y&mask)*n+(x&mask),opposite=(-y&mask)*n+(-x&mask);
      modes.push(index,opposite,amp,TAU*random(),Math.sqrt(9.81*TAU*k/period),Number(period===16));
      energy+=2*amp*amp;
    }
    const gain=(period===128?.39:.038)/Math.sqrt(energy);
    for(let i=first+2;i<modes.length;i+=6)modes[i]*=gain;
  }
  return new Float64Array(modes);
}

// Two independent real height fields fit in one complex inverse transform.
function seaSpectrum(modes=seaModes()){
  const n=64,count=n*n,mask=n-1;
  const re=new Float32Array(count),im=new Float32Array(count);
  const bytes=new Uint8ClampedArray(8*count),pixels=new Uint8Array(bytes.buffer);
  const cos=new Float32Array(n/2),sin=new Float32Array(n/2);
  const reverse=new Uint8Array(n);
  for(let i=0;i<n;i++){
    reverse[i]=(reverse[i>>1]>>1)|((i&1)*(n/2));
    if(i<n/2){cos[i]=Math.cos(TAU*i/n);sin[i]=Math.sin(TAU*i/n)}
  }
  // In-place radix-2 butterflies, first along rows then along columns.
  function transform(stride){
    for(let j=0;j<n;j++){
      const start=stride===1?j*n:j;
      for(let i=1;i<n;i++){
        if(reverse[i]<=i)continue;
        const a=start+i*stride,b=start+reverse[i]*stride;
        const x=re[a],y=im[a];
        re[a]=re[b];im[a]=im[b];re[b]=x;im[b]=y;
      }
      for(let half=1;half<n;half*=2){
        const step=n/(2*half);
        for(let base=0;base<n;base+=2*half)for(let k=0;k<half;k++){
          const a=start+(base+k)*stride,b=a+half*stride;
          const c=cos[k*step],s=sin[k*step];
          const x=c*re[b]-s*im[b],y=c*im[b]+s*re[b];
          re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y;
        }
      }
    }
  }
  // Height, two slopes and a crest compression proxy. Use centred
  // differences across the periodic edges, including at the four corners.
  function pack(field,layer,spacing){
    for(let i=0;i<count;i++){
      const j=4*(i+layer*count),h=field[i];
      const l=field[i&mask?i-1:i+mask],r=field[(i&mask)===mask?i-mask:i+1];
      const a=field[(i-n)&(count-1)],b=field[(i+n)&(count-1)];
      bytes[j]=128+h*(layer?800:80);
      bytes[j+1]=128+(r-l)*160/spacing;
      bytes[j+2]=128+(b-a)*160/spacing;
      bytes[j+3]=128+(4*h-l-r-a-b)*380/spacing;
    }
  }
  return time=>{
    re.fill(0);im.fill(0);
    for(let i=0;i<modes.length;i+=6){
      const index=modes[i],opposite=modes[i+1],amp=modes[i+2];
      const angle=modes[i+3]-modes[i+4]*time;
      const x=amp*Math.cos(angle),y=amp*Math.sin(angle);
      if(modes[i+5]){re[index]-=y;re[opposite]+=y;im[index]+=x;im[opposite]+=x}
      else{re[index]+=x;re[opposite]+=x;im[index]+=y;im[opposite]-=y}
    }
    transform(1);transform(n);
    pack(re,0,2);pack(im,1,.25);
    return pixels;
  };
}

// Solve two cross-shore transects in metres, once per GL context. This is
// the 1D Saint-Venant system (h, hu) with local Lax-Friedrichs flux and
// Audusse et al. hydrostatic reconstruction at each wet/dry interface.
// A periodic inflow allows camera cuts, pause and skipped frames without
// a simulation catch-up. No per-frame readbacks or texture generation.
function surfProfiles(force=1){
  const n=112,origin=32,dx=.5,g=9.81,steps=256,dt=1/(.162*steps),r=dt/dx;
  const h=new Float64Array(n+1),q=h.slice(),z=h.slice(),u=h.slice(),eta=h.slice();
  const packed=new Uint8ClampedArray(2*64*64*4);
  for(let bank=0;bank<2;bank++){
    const slope=bank?.19:.084;
    for(let i=0;i<=n;i++){
      z[i]=Math.max(-3.8,(origin-i)*slope*dx);
      h[i]=Math.max(0,-z[i]);
      q[i]=0;
    }
    const depth=-z[n],rows=[];
    function advance(step){
      // Prescribe the incoming characteristic. Reflected waves can leave
      // the offshore boundary without a wall at the last grid cell.
      const phase=2*Math.PI*step/steps;
      const wave=force*(1.12*Math.sin(phase)+.16*Math.sin(2*phase));
      const outgoing=q[n-1]/h[n-1]+2*Math.sqrt(g*h[n-1]);
      const incoming=2*Math.sqrt(g*depth)-4*Math.sqrt(g*(depth+wave));
      h[n]=(outgoing-incoming)**2/(16*g);
      q[n]=.5*(outgoing+incoming)*h[n];
      for(let i=0;i<=n;i++){
        u[i]=h[i]>.001?q[i]/h[i]:0;
        eta[i]=z[i]+h[i];
      }
      let mass=0,momentum=0;
      for(let i=0;i<n;i++){
        const bed=Math.max(z[i],z[i+1]);
        const l=Math.max(0,eta[i]-bed),a=u[i],b=u[i+1],w=Math.max(0,eta[i+1]-bed);
        const speed=Math.max(Math.abs(a)+Math.sqrt(g*l),Math.abs(b)+Math.sqrt(g*w));
        const m=.5*(l*a+w*b-speed*(w-l));
        const f=.5*(l*a*a+w*b*b-speed*(w*b-l*a))+.25*g*(l*l+w*w);
        const height=Math.max(0,h[i]+r*(mass-m));
        const flux=q[i]+r*(momentum-f+.5*g*l*l);
        h[i]=height;
        q[i]=height>.001?flux/(1+.012*dt*Math.abs(a)/height):0;
        mass=m;
        momentum=f-.5*g*w*w;
      }
    }
    for(let step=0;step<steps*6;step++){
      advance(step);
      // Encode the settled period. Columns 0..61 hold the water level,
      // derivative, shoreward velocity and local bore dissipation.
      if(step<5*steps||step%4)continue;
      const row=new Uint8ClampedArray(256);
      let peak=origin+4,steep=0;
      for(let x=0;x<62;x++){
        const i=origin+x,grad=eta[i+1]-eta[i-1];
        row[x*4]=128+64*eta[i];
        row[x*4+1]=128+112*grad;
        row[x*4+2]=128-28*u[i];
        row[x*4+3]=255*Math.max(0,grad)*(1+Math.max(0,u[i-1]-u[i+1]))*.45;
        if(x>=4&&grad>steep){peak=i;steep=grad}
      }
      // Locate the steepest front below grid resolution. The jump and
      // flow behind it supply the free sheet once the crest overturns.
      let sum=0,center=0;
      for(let i=peak-3;i<=peak+3;i++){
        const w=Math.max(0,eta[i+1]-eta[i-1])**2;
        sum+=w;center+=w*(i-origin)*dx;
      }
      const d=sum>1e-8?center/sum:0;
      const base=eta[peak-4],jump=Math.max(0,eta[peak+4]-base);
      row[248]=d*8;
      row[249]=128+64*base;
      row[250]=112*jump;
      row[251]=-96*u[peak+4];
      rows.push({row,d,breaking:steep>.4&&jump>.78*slope*d});
    }
    // Rotate the seam to the arrival of the next wave. Both transects
    // can now blend by terrain slope without a phase jump in the barrel.
    const start=Math.max(0,rows.findIndex(({d},i)=>d-rows[(i+63)%64].d>12));
    let release=Infinity;
    for(let t=0;t<64;t++)if(rows[(t+start)%64].breaking){release=t;break}
    for(let t=0;t<64;t++){
      const {row}=rows[(t+start)%64];
      row[252]=128+(t-release)*4*dt*56;
      packed.set(row,(bank*64+t)*256);
    }
  }
  return new Uint8Array(packed.buffer);
}

// The ground pass has no city-light sampler. Use its unit with the array
// target and leave the map's 2D binding untouched. One 32 KiB upload per
// distinct wave time, independent of screen size and motion resolution.
function seaBands(gl){
  let texture,compute,last,data,prepared,worker,timer,attempted=false;
  function stop(){
    if(!worker)return;
    clearTimeout(timer);
    gl.canvas.removeEventListener('webglcontextlost',stop);
    worker.terminate();worker=null;
  }
  // Only a known descent pays for this one-shot job. Never enqueue frames
  // in the worker. Ground and districts still sample the same current time.
  function prepare(waveTime){
    if(attempted||compute||typeof Worker==='undefined'||gl.isContextLost())return;
    attempted=true;
    try{
      // Only a stopped simulation has a known phase on arrival. Do not
      // predict a moving clock or queue intermediate waves during flight.
      const paused=Number.isFinite(waveTime);
      const source=`'use strict';const TAU=${TAU};
        ${randomSeries}
        ${seaModes}
        ${surfProfiles}
        ${paused?seaSpectrum:''}
        const profiles=surfProfiles(),modes=seaModes();
        const result={profiles,modes},transfer=[profiles.buffer,modes.buffer];
        ${paused?`result.waveTime=${waveTime};
          result.pixels=seaSpectrum(modes)(result.waveTime);
          transfer.push(result.pixels.buffer);`:''}
        self.postMessage(result,transfer);`;
      const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
      try{worker=new Worker(url,{name:'Hive Map surf'})}finally{URL.revokeObjectURL(url)}
      gl.canvas.addEventListener('webglcontextlost',stop);
      worker.onmessage=e=>{
        if(e.target!==worker)return;
        if(!gl.isContextLost())prepared=e.data;
        stop();
      };
      worker.onerror=e=>{e.preventDefault();stop()};
      worker.onmessageerror=stop;
      timer=setTimeout(stop,10000);
    }catch{stop()}
  }
  function update(o,unit=2){
    gl.activeTexture(gl.TEXTURE0+unit);
    if(!texture){
      texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,64,64,4);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    }else gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
    if(!o.waves)return;
    if(last===o.waveTime)return data;
    if(!compute){
      // Immediate camera jumps and blocked workers use the same solvers.
      stop();
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,2,64,64,2,gl.RGBA,gl.UNSIGNED_BYTE,prepared?.profiles||surfProfiles());
      compute=seaSpectrum(prepared?.modes);
    }
    // Resuming playback during the descent invalidates only the pixels.
    data=prepared?.pixels&&prepared.waveTime===o.waveTime?prepared.pixels:compute(o.waveTime);
    prepared=null;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,0,64,64,2,gl.RGBA,gl.UNSIGNED_BYTE,data);
    last=o.waveTime;
    return data;
  }
  update.prepare=prepare;
  return update;
}
