'use strict';
// Landsat / ISS residuals occupy the third R8 array slice. Sample in
// ground coordinates, never in screen or stretched latitude-longitude UV.
// Rows: fields, dunes, Bahama channels, mountain rock / forested folds,
// Tsushima waves, arid foothills, glacier. All eight patches are periodic.
const terrainMaterials=`
  uniform highp sampler2DArray heightMap;
  // The second slice is the same calving texture in every basin. Keep
  // the plate scale fixed in the world and filter only subpixel cracks.
  float packSample(vec2 p,float px){
    vec2 uv=fract(mat2(.78,.64,-.32,1.56)*p);
    float lod=clamp(log2(1260./px),0.,10.);
    float value=textureLod(heightMap,vec3(uv,1.),lod).r;
    // The elevation layer clamps latitude. Rejoin only the ice rows
    // across the repeat seam without wrapping terrain at the poles.
    float border=min(uv.y,1.-uv.y)*1024.*exp2(-lod);
    if(border<.5){
      float other=textureLod(heightMap,vec3(uv.x,1.-uv.y,1.),lod).r;
      value=mix(value,other,.5-border);
    }
    return value;
  }
  float swatch(vec2 p,float tile,float pixels){
    if(pixels<8.||textureSize(heightMap,0).z<3)return 0.;
    float mip=clamp(log2(460./pixels),0.,5.);
    float edge=exp2(ceil(mip))*.5/512.;
    vec2 uv=clamp(fract(p),vec2(edge),vec2(1.-edge));
    uv=(uv+vec2(mod(tile,4.),floor(tile*.25)))*vec2(.25,.5);
    return (textureLod(heightMap,vec3(uv,2.),mip).r-.502)*smoothstep(8.,45.,pixels);
  }
  // Dissolve the long and short wavelengths independently. The irrational
  // scale ratio prevents the repeated landmarks of a single tiled texture.
  float textureBand(vec2 p,float tile,float px){
    vec2 q=mat2(.901,.434,-.434,.901)*p;
    float one=swatch(q,tile,px);
    float two=swatch(mat2(-1.914,1.04,-1.04,-1.914)*p+.41,tile,px*.459);
    return one*(1.-.75*smoothstep(940.,4700.,px))+.68*two;
  }
  // Split lowland blocks into staggered strips. Keep the boundaries in
  // chart coordinates so a pan or change of terrain resolution cannot
  // move a field. Filter the boundaries using the local ray footprint.
  vec3 fieldPattern(vec3 tone,vec2 xy,float px,float coverage){
    float width=20000000./px;
    coverage*=smoothstep(.35,2.4,width)*(1.-smoothstep(24.,105.,width));
    if(coverage<.01)return tone;
    vec2 p=mat2(.928,.372,-.372,.928)*xy*9400.;
    p+=.087*sin(p.yx*vec2(1.71,2.8))+.022*sin(p.yx*9.4);
    vec2 block=floor(p);
    vec2 s=fract(p);
    vec3 hash=fract(block.xyx*vec3(.1031,.11369,.13787));
    hash+=dot(hash,hash.yzx+19.19);
    vec2 split=fract((hash.xx+hash.yz)*hash.zy);
    if(split.x>.5)s=s.yx;
    float bands=2.+floor(3.*split.y);
    float row=floor(s.y*bands);
    float strips=4.+floor(7.*fract(split.x+row*.379));
    vec2 count=vec2(strips,bands);
    vec2 q=s*count;
    float seed=fract(split.y*21.73+row*.766+floor(q.x)*.382);
    vec2 edge=min(fract(q),1.-fract(q))*2128./count;
    float d=min(edge.x,edge.y);
    float border=smoothstep(.0,max(2.,width*1.6),d);
    float hedge=1.-smoothstep(1.,5.+width,d);
    vec3 crops=mix(vec3(.63,.86,.75),vec3(1.64,1.19,.88),seed);
    crops*=.91+.22*fract(seed*7.31);
    crops=mix(vec3(1.),crops,border);
    crops*=1.-.47*hedge*min(1.,5./width);
    return tone*mix(vec3(1.),crops,coverage);
  }
  // Bridge the source map and metre-scale ground with two bands spanning
  // ~18 and ~5 km. Evaluate at the same map point in all three programs.
  vec3 regionalDetail(vec3 base,vec2 xy,float px,float height,float pale,float dry){
    float visible=smoothstep(36000.,205000.,px)*(1.-smoothstep(8.e6,45.e6,px));
    if(visible<.001)return base;
    vec2 p=mat2(.91,.414,-.414,.91)*xy*1100.;
    float ridge=smoothstep(.03,.16,height);
    float woods=swatch(p,4.,px/1100.);
    // Olive vegetation, like sand, has little blue. Use red versus
    // green to keep lowland fields visible through the summer tint.
    float farms=swatch(p*1.72,0.,px/1892.);
    float arid=dry*smoothstep(.012,.112,base.r-base.g);
    float field=smoothstep(.105,.30,base.g)*(1.-ridge)*(1.-arid)*(1.-pale);
    float folds=mix(woods,farms,field);
    vec2 q=mat2(-.81,.59,-.59,-.81)*xy*3850.+woods*.035;
    float fine=swatch(q,3.,px/3850.);
    float crags=swatch(p+.041*fine,7.,px/1100.);
    float detail=mix(folds,crags,max(ridge,pale))+(.57-.31*field)*fine;
    vec3 tone=base*(1.+clamp(detail*.89,-.39,.33));
    tone+=field*farms*vec3(.185,.068,-.018);
    // Keep vegetation tint out of alpine snow. Preserve local contrast
    // on illuminated slopes without tinting sand or lowland fields.
    float snow=ridge*pale*(1.-dry);
    float luminance=dot(tone,vec3(.25,.62,.13));
    tone=mix(tone,vec3(.93,.975,1.035)*luminance,snow*.83);
    tone=fieldPattern(tone,xy,px,field*smoothstep(-.105,.075,woods+.36*farms));
    return mix(base,tone,visible*(1.-.44*arid));
  }
  vec3 landDetail(vec3 base,vec2 p,float px,float h,float slope,float gain){
    float on=smoothstep(180.,1820.,px);
    if(on<=0.)return base;
    float pale=smoothstep(.43,.75,min(base.b,base.r));
    float warm=base.r-base.b;
    float sand=smoothstep(.061,.192,warm)*smoothstep(.24,.52,base.r)*(1.-pale);
    float hill=smoothstep(.075,.37,h+.6*slope);
    float field=smoothstep(.17,.37,base.g)*(1.-smoothstep(.018,.118,base.g-base.r))
               *(1.-smoothstep(.018,.148,h))*(1.-smoothstep(.08,.38,slope))*(1.-sand);
    float crag=swatch(p*5.61,6.,px/5.61);
    vec2 offset=vec2(sin(29.*p.x+34.*p.y),cos(42.*p.x-17.*p.y));
    vec2 q=p*8.83+.043*offset+.016*crag;
    // Keep a single sampler site for the five coarse/fine material pairs.
    // The array has one elevation layer and one optional material layer.
    float a=0.,fine=0.,alpine=0.;
    vec2 f=p*63.+.018*crag;
    int count=textureSize(heightMap,0).z>2?5:0;
    for(int i=0;i<count;i++){
      float tile,weight;
      vec2 uv;
      float pixels;
      if(i==0){tile=4.;weight=1.;uv=q;pixels=px/8.83;}
      else if(i==1){tile=0.;weight=field;uv=p*14.61;pixels=px/14.61;}
      else if(i==2){tile=1.;weight=sand;uv=q*2.15;pixels=px/19.;}
      else if(i==3){tile=3.;weight=hill;uv=q*1.41;pixels=px/12.45;}
      else{tile=7.;weight=pale;uv=q*.94;pixels=px/8.3;}
      if((i==3?hill+pale:weight)<=.01)continue;
      float band=textureBand(uv,tile,pixels);
      if(i==3)alpine=band;
      else if(i==4)alpine=mix(alpine,band,pale);
      else if(i==2)a=mix(a,.73*band+.11*crag,sand);
      else a=mix(a,band,i==1?.94*field:1.);
      if(px>6200.&&weight>.01)fine=mix(fine,swatch(f,tile,px/63.),weight);
    }
    if(hill+pale>.01)a=mix(a,alpine,max(hill,pale));
    if(px>6200.){
      float close=swatch(mat2(161.,228.,-228.,161.)*p,6.,px/280.);
      a+=(.85*fine+.49*close)*smoothstep(6200.,28000.,px);
    }
    float rel=(.69+.21*hill-.31*sand-.13*pale);
    // Keep snow highlights and detail in the shadows of forested valleys.
    vec3 soil=base*vec3(1.026,1.01,.994);
    vec3 shadow=vec3(.031,.055,.076)*(.56*hill+.39*pale);
    float value=clamp((a*rel+.132*crag)*(.46+.54*gain),-.46,.48);
    vec3 tint=mix(vec3(.44,.55,.31),vec3(.85,.51,.22),sand);
    vec3 colour=soil+value*(soil*.92+tint*.104)+shadow*max(0.,-value);
    colour+=vec3(.022,.016,.005)*field*a;
    return mix(base,colour,on);
  }
  vec3 seaDetail(vec3 c,vec2 p,float px,float sunGlint,float time,float wind){
    float on=smoothstep(75.,1400.,px);
    if(on<=0.)return c;
    float clear=smoothstep(.118,.405,c.g-c.r);
    float shoal=clear*smoothstep(.23,.53,c.g);
    float bank=swatch(mat2(8.81,-6.32,6.32,8.81)*p,2.,px/10.84);
    float channels=bank;
    if(shoal>.015)channels+=.59*textureBand(p*22.2+.034*bank,2.,px/22.2);
    vec2 u=mat2(.79,.61,-.61,.79)*p;
    vec2 drift=time*min(1.,wind)*vec2(.0013,-.00075);
    float train=textureBand(u*23.84+bank*.025+drift,5.,px/23.84);
    if(px>2800.)train+=.76*swatch(u.yx*112.-drift*4.,5.,px/112.)*smoothstep(2800.,13000.,px);
    // Preserve the actual shelf. Suppress the opaque bathymetry in deep
    // water. Fine sand channels appear only where the bottom is visible.
    vec3 deep=c*vec3(.45,.58,.72)+vec3(.003,.019,.041);
    deep+=vec3(.003,.021,.029)*bank;
    vec3 turquoise=c*vec3(.69,1.04,.99)+vec3(.015,.039,.037);
    turquoise+=vec3(.035,.32,.28)*clamp(channels,-.40,.42);
    vec3 result=mix(deep,turquoise,shoal);
    float light=smoothstep(.095,.49,train);
    float resolved=smoothstep(1200.,26000.,px);
    result+=vec3(.055,.105,.134)*train*(.24+.52*wind)*(.44+.56*resolved)
           +vec3(.085,.119,.13)*light*sunGlint;
    return mix(c,max(vec3(.0),result),on);
  }
`;
