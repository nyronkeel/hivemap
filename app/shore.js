'use strict';
// Wind waves in the camera-relative frame. Only the longest swells retain a
// coherent phase. Short waves refract around the previous band's crests.
const shoreGLSL=`
  vec3 closeWater(vec3 base,vec2 metres,float pixel,vec3 ray,vec3 sunDir,float shallow){
    vec2 p=metres/4096.;
    // Warp the fronts with two smooth, periodic gust fields. Integer
    // coefficients keep both the warp and the phase continuous when the
    // CPU recentres the camera by any multiple of 4096 metres.
    vec2 flow=vec2(.00062,-.00039)*swell.x;
    vec2 slope=vec2(0.);
    float crest=0.;
    if(pixel<4.2&&swell.y>0.){
      vec2 gust=vec2(textureLod(ridgeMap,p+flow,4.).r,
                     textureLod(ridgeMap,p.yx-flow+.37,4.).r)-.48;
      vec4 kx=vec4(9.,18.,-9.,153.),ky=vec4(3.,-14.,58.,39.);
      vec4 pass=1.-smoothstep(vec4(.32),vec4(1.25),pixel*vec4(.015,.035,.09,.242));
      pass*=1.-smoothstep(.42,4.2,pixel);
      vec4 phase=6.2831853*fract(p.x*kx+p.y*ky)-swell.x*vec4(.38,.585,.94,1.54);
      phase+=gust.x*vec4(3.1,-3.6,4.7,6.8)+gust.y*vec4(1.7,4.8,5.2,-6.1);
      vec4 tilt=cos(phase)*pass*vec4(.0026,.0012,.00048,.00023);
      slope=vec2(dot(kx,tilt),dot(ky,tilt));
      crest=dot(sin(phase)*pass,vec4(.11,.12,.15,.17));
    }
    // At altitude a pixel covers many breakers. Use the measured pattern of
    // wave trains instead of the few resolved sinusoids repeating to infinity.
    if(pixel>.25&&pixel<300.&&swell.y>0.){
      // Two oblique trains share a periodic bend, so recentering by 4096 m
      // never moves the fronts. Bound the UV stretch by sqrt(2) or sqrt(5)
      // plus .045 * 2pi when selecting a separate mip level for each train.
      vec2 warp=.045*sin(6.2831853*(p.yx+flow));
      vec2 a=mat2(1.,-1.,1.,1.)*p+flow+warp;
      vec2 b=mat2(2.,-1.,1.,2.)*p-flow-warp.yx;
      vec2 train=vec2(swatch(a,5.,2400./pixel),swatch(b,5.,1600./pixel));
      slope+=train*vec2(.28,.155)*smoothstep(.25,2.4,pixel);
    }
    float strength=min(1.3,swell.y);
    // Integer transforms preserve the 4096 m wrap. Rotate and stretch the
    // wave packets independently to break up parallel bands at grazing angles.
    float spray=0.;
    vec2 bend=.12*slope;
    mat2 wind=mat2(19.,-5.,8.,11.);
    for(int i=0;i<3;i++){
      float footprint=pixel*(i==0?2.55:i==1?16.:124.);
      if(strength<.001||footprint>=6.)break;
      float resolved=1.-smoothstep(.72,6.,footprint);
      float lod=max(0.,log2(max(.01,footprint*1.14)));
      float t=swell.x*(i==0?.009:i==1?.019:.042);
      vec2 uv=fract(wind*p)+bend;
      vec2 ripple=vec2(textureLod(ridgeMap,uv-vec2(t,.24*t),lod).r,
                       textureLod(ridgeMap,uv.yx+vec2(.416+.17*t,.28-.83*t),lod).r)-.48;
      ripple*=resolved;
      slope+=ripple*vec2(.34,.245)*(i==1?1.12:.9);
      crest*=(1.-.27*resolved);
      crest+=dot(ripple,vec2(.54,.65));
      spray=max(spray,crest*resolved);
      bend=.054*ripple.yx;
      wind=i==0?mat2(84.,-59.,102.,54.):mat2(953.,-163.,389.,624.);
    }
    float incidence=smoothstep(.03,.31,-ray.z);
    vec3 n=normalize(vec3(-slope*strength*mix(.19,1.,incidence),max(.54,1.-.75*crest*strength)));
    vec3 reflection=reflect(ray,n);
    float fresnel=.055+.76*pow(1.-sat(dot(-ray,n)),4.);
    vec3 sky=mix(vec3(.76,.863,.92),vec3(.078,.30,.57),1.-exp(-4.2*abs(reflection.z)));
    float beam=sat(dot(reflection,sunDir));
    float facets=smoothstep(.25,8.,pixel);
    float flash=mix(2.15,.42,facets)*pow(beam,mix(640.,105.,facets));
    sky+=swell.z*smoothstep(-.01,.1,sunDir.z)*vec3(1.,.86,.64)*(.32*pow(beam,32.)+flash);
    vec3 bed=mix(vec3(.013,.109,.18),vec3(.043,.46,.49),shallow);
    bed=mix(bed,base,.36)+vec3(.028,.122,.138)*crest*strength;
    float foam=smoothstep(.37,.69,spray*strength)*swell.w*(.62+.28*shallow);
    return mix(mix(bed,sky,fresnel),vec3(.79,.91,.94),foam);
  }
`;
