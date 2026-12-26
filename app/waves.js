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
  // Fresnel return from the same horizon and zenith as the street sky.
  // A crest looking back into the water sees the next wave face. Sun
  // reflections broaden as the pixel footprint integrates more facets.
  vec3 seaReflection(vec3 body,vec3 ray,vec3 n,vec3 bounce,vec3 lightDir,float cover,float rough){
    float cosine=clamp(-dot(ray,n),0.,1.);
    float edge=1.-mix(cosine,clamp(-ray.z,0.,1.),rough*.62);
    float fresnel=.0204+.9796*edge*edge*edge*edge*edge;
    float elevation=max(0.,bounce.z);
    vec3 sky=mix(vec3(.82,.89,.95),vec3(.066,.36,.71),min(1.,sqrt(elevation)*1.35));
    float cloud=clamp(cover,0.,1.);
    sky=mix(sky,vec3(.64,.71,.76),cloud*cloud*.85);
    float sunset=1.-smoothstep(.0,.18,abs(lightDir.z));
    sky+=vec3(.33,.096,.022)*sunset*exp(-7.*elevation);
    float visible=smoothstep(-.105,.045,bounce.z);
    vec3 reflected=mix(body*.54,sky,visible);
    float alignment=clamp(dot(bounce,lightDir),0.,1.);
    float disk=pow(alignment,mix(860.,74.,rough))*mix(2.6,.24,rough);
    float sun=swell.z*visible*smoothstep(-.01,.095,lightDir.z)*(1.-.84*cloud*cloud);
    vec3 sparkle=vec3(1.,.86,.64)*sun*(disk+.13*pow(alignment,24.));
    return mix(body,reflected,fresnel)+sparkle*(.27+.73*fresnel);
  }
  vec3 waterLight(vec4 w,vec3 viewRay,vec3 sunRay,float shallow){
    // At grazing angles a pixel integrates many facets. Keep the mean
    // sky reflection but reduce the variation from the resolved slopes.
    float incidence=clamp(-viewRay.z,0.,1.);
    vec3 n=normalize(vec3(mix(.25,.42,smoothstep(.04,.54,incidence))*w.xy,1.));
    float graze=1.-clamp(dot(n,-viewRay),0.,1.);
    float f=.024+.77*pow(graze,5.);
    float h=clamp(dot(n,normalize(sunRay-viewRay)),0.,1.);
    float shine=(pow(h,74.)*.19+pow(h,285.)*.47)*smoothstep(-.01,.1,sunRay.z);
    float elevation=2.*(1.-graze)*n.z-incidence;
    vec3 sky=mix(vec3(.025,.076,.12),vec3(.34,.525,.65),smoothstep(-.07,.15,elevation))*f;
    return sky+vec3(.98,.88,.69)*shine*swell.z+vec3(.21,.62,.65)*w.w*w.w*shallow+
           vec3(.72,.88,.91)*w.z*(.25+.42*shallow);
  }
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

// Two independent real height fields fit in one complex inverse transform.
// Both periods divide the 4096 m floating origin. The two bands cover long
// swell and wind chop. Each angular frequency follows deep-water dispersion.
function seaSpectrum(){
  const n=64,count=n*n,mask=n-1;
  const re=new Float32Array(count),im=new Float32Array(count);
  const bytes=new Uint8ClampedArray(8*count),pixels=new Uint8Array(bytes.buffer);
  const cos=new Float32Array(n/2),sin=new Float32Array(n/2);
  const reverse=new Uint8Array(n),random=randomSeries(72813),modes=[];
  for(let i=0;i<n;i++){
    reverse[i]=(reverse[i>>1]>>1)|((i&1)*(n/2));
    if(i<n/2){cos[i]=Math.cos(TAU*i/n);sin[i]=Math.sin(TAU*i/n)}
  }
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
      modes.push({index,opposite,amp,phase:TAU*random(),omega:Math.sqrt(9.81*TAU*k/period),chop:period===16});
      energy+=2*amp*amp;
    }
    const gain=(period===128?.39:.038)/Math.sqrt(energy);
    for(let i=first;i<modes.length;i++)modes[i].amp*=gain;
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
    for(let i=0;i<modes.length;i++){
      const {index,opposite,phase,omega,amp,chop}=modes[i],angle=phase-omega*time;
      const x=amp*Math.cos(angle),y=amp*Math.sin(angle);
      if(chop){re[index]-=y;re[opposite]+=y;im[index]+=x;im[opposite]+=x}
      else{re[index]+=x;re[opposite]+=x;im[index]+=y;im[opposite]-=y}
    }
    transform(1);transform(n);
    pack(re,0,2);pack(im,1,.25);
    return pixels;
  };
}

// The ground pass has no city-light sampler. Use its unit with the array
// target and leave the map's 2D binding untouched. One 32 KiB upload per
// distinct wave time, independent of screen size and motion resolution.
function seaBands(gl){
  let texture,compute,last,data;
  return (o,unit=2)=>{
    gl.activeTexture(gl.TEXTURE0+unit);
    if(!texture){
      texture=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,64,64,2);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    }else gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
    if(!o.waves)return;
    if(last===o.waveTime)return data;
    compute??=seaSpectrum();
    data=compute(o.waveTime);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,0,64,64,2,gl.RGBA,gl.UNSIGNED_BYTE,data);
    last=o.waveTime;
    return data;
  };
}
