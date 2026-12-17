'use strict';
// The district meshes share the map renderer. Array texture targets keep the
// terrain samplers bound and allocate storage only on approach.
function cityProgram(gl,batch){
  // Separate alpha factors keep opaque ground opaque beneath a fading tile.
  const coverage={blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,
    blendDst:THREE.OneMinusSrcAlphaFactor,blendSrcAlpha:THREE.OneFactor};
  const job=batch.begin('districts',{...coverage,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  job.shader(gl.VERTEX_SHADER,`#version 300 es
  precision highp float;
  layout(location=0) in vec4 pos;
  layout(location=1) in vec4 extra;
  uniform highp sampler2DArray heights;
  uniform vec4 lens,basis,eye,chunk;
  uniform mat2 frame;
  uniform highp int kind;
  out vec4 meta;
  out vec4 coord;
  out vec3 local;
  out float column;
  flat out vec2 facadeData;
  float heightAt(ivec2 p){return texelFetch(heights,ivec3(min(p,ivec2(192)),0),0).r;}
  float elevation(vec2 p){
    // Interpolate on the same triangle as the road, including at the eye.
    vec2 g=clamp(p*64.,0.,192.);
    ivec2 i=ivec2(g);vec2 uv=fract(g);
    float z=heightAt(i);
    if(kind==0&&all(equal(uv,vec2(0.))))return z*eye.w;
    float m=min(uv.x,uv.y);
    return eye.w*(z*(1.-max(uv.x,uv.y))+m*heightAt(i+1)
           +abs(uv.x-uv.y)*heightAt(i+(uv.x>uv.y?ivec2(1,0):ivec2(0,1))));
  }
  void main(){
    vec2 uv=pos.xy;
    vec2 right=basis.xy,along=vec2(-right.y,right.x);
    vec2 offset=vec2(0.);
    float h=0.;
    meta=vec4(0.);coord=vec4(0.);column=0.;
    // Keep material seed and height bit-identical across the whole wall.
    // Perspective interpolation of the seed perturbs the window hash.
    facadeData=extra.zw;
    if(kind==1){
      h=pos.z>0.?pos.z:-1.6;
      meta.xy=vec2(pos.w,extra.x);
      coord.zw=vec2(extra.y,h);
      // The end vertex gives the entire wall length. Fit whole bays to
      // that length while keeping physical metres for the masonry.
      if(extra.y>=1.55&&extra.z>=0.){
        float pitch=extra.w>47.&&extra.z>.27?1.67:2.9+extra.z*.58;
        column=max(1.,round(extra.y/pitch));
      }
    }else if(kind==2){
      vec2 corner=extra.xy;
      float tall=pos.z;
      // The canopy faces the lens even from directly above.
      offset=right*(corner.x-.5)*tall*.95+along*(.5-corner.y)*basis.z*tall;
      h=tall*(.48+(corner.y-.48)*basis.w);
      coord.zw=corner;meta.z=pos.w;
      meta.xy=normalize(vec2(dot(right,frame[0]),dot(right,frame[1])));
    }
    coord.xy=uv;
    vec2 st=uv+chunk.xy;
    vec2 delta=frame*(st-eye.xy)+offset;
    // The camera height above the DEM is constant across the whole pass.
    float z=elevation(st)+h-eye.z;
    if(kind==0){coord.zw=st-eye.xy;meta.x=z;}
    if(kind==1)meta.z=z;
    float back=dot(delta,along);
    float w=-basis.w*back-basis.z*z;
    vec2 screen=vec2(dot(delta,right),-basis.z*back+basis.w*z);
    gl_Position=vec4(screen*lens.xy+lens.zw*w,w*.99999-.42,w);
    local=vec3(delta,w);
  }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform highp sampler2DArray paint;
  uniform highp sampler2DArray street;
  uniform highp sampler2DArray occlusion;
  uniform vec4 inset,shadowMap,solar;
  #define CITY_WATER
  uniform vec4 chunk,light,weather,neighbors,diagonals,eye;
  uniform highp int kind;
  in vec4 coord,meta;
  in vec3 local;
  in float column;
  flat in vec2 facadeData;
  out vec4 color;
  ${waterGLSL}
  float hash(vec2 p){
    vec3 v=fract(p.xyx*vec3(.1231,.1177,.1001));v+=dot(v,v.zxy+33.33);
    return fract((v.x+v.y)*v.z);
  }
  float sunlight(){
    return smoothstep(.0,.18,solar.z)*(1.-.56*weather.x);
  }
  vec3 house(float seed,out vec3 emission){
    emission=vec3(0.);
    vec2 face=meta.xy;
    float h=facadeData.y;
    if(seed<=-1.){
      float r=fract(-seed);
      float top=sqrt(max(0.,1.-dot(face,face)));
      float lit=mix(.88,.64+.42*max(0.,dot(vec3(face,top),solar.xyz)),sunlight());
      if(seed<=-3.){
        vec3 block=seed<=-4.?vec3(.31,.345,.38):mix(vec3(.58,.52,.45),vec3(.78,.736,.665),r);
        vec2 stone=top>.9?coord.xy*light.w:coord.zw;
        float grain=hash(floor(stone*13.))-.5;
        float edge=top>.9?0.:1.-smoothstep(.035,.105,h-coord.w);
        return lit*block*(.98+.07*grain+.11*edge);
      }
      if(seed<=-2.){
        float rib=abs(fract(coord.z/5.)-.5);
        vec3 tile=r<.5?vec3(.68,.62,.535):mix(vec3(.43,.225,.15),vec3(.63,.39,.265),r);
        return lit*(tile+vec3(.17)*smoothstep(.45,.49,rib)+.046*hash(floor(coord.xy*light.w*4.)));
      }
      vec3 stone=mix(vec3(.61,.55,.47),vec3(.875,.795,.67),r);
      vec2 p=fract(coord.zw/vec2(4.,8.))-.5;
      float arch=length(vec2(p.x,max(0.,p.y-.09)*1.75));
      float glass=(1.-smoothstep(.128,.16,arch))*step(-.26,p.y);
      float cornice=step(.437,p.y);
      return lit*stone*(.91+.14*cornice-.63*glass+.07*hash(floor(coord.zw*vec2(1.2,2.4))));
    }
    if(dot(face,face)<.2){
      vec2 uv=coord.xy*light.w;
      vec3 roof=mix(vec3(.30,.335,.37),vec3(.74,.725,.68),seed);
      if(h<30.&&seed<.24)roof=mix(vec3(.39,.24,.18),vec3(.69,.395,.246),seed*4.);
      vec2 fw=fwidth(uv);
      float pixel=max(fw.x,fw.y);
      float stripe=step(.93,fract(uv.x*1.6+uv.y*.6))*(1.-smoothstep(.06,.32,pixel));
      float gravel=mix(.5,hash(floor(uv*1.5)),1.-smoothstep(.28,.82,pixel));
      vec2 seam=abs(fract(uv*.12)-.5);
      float skylight=mix(.428,step(.378,max(seam.x,seam.y)),1.-smoothstep(.8,3.8,pixel));
      return roof*(.95+.09*gravel-.09*stripe+.05*skylight)*mix(.91,.70+.39*solar.z,sunlight());
    }
    bool tower=h>47.&&seed>.27;
    vec3 stone=mix(vec3(.655,.516,.407),vec3(.93,.90,.818),seed);
    if(seed<.16)stone=vec3(.57,.353,.27);
    if(tower)stone=vec3(.41,.49,.535);
    float unit=h/max(1.,floor(h/3.2+.45));
    vec2 p=vec2(column,coord.w/unit);
    vec2 pane=fract(p),edge=abs(pane-.5);
    // At a grazing angle a pixel can cover many bays but just one floor.
    // Average each axis separately and preserve mean light output at night.
    vec2 footprint=fwidth(p);
    vec2 detail=1.-smoothstep(vec2(.28),vec2(.94),footprint);
    float resolved=detail.x*detail.y;
    float random=hash(floor(p)+seed*52.);
    float r=mix(.5,random,resolved);
    float ao=.66+.34*smoothstep(0.,min(h,11.),coord.w);
    vec2 limit=tower?vec2(.445,.366):vec2(.18+.069*seed,.265+.047*fract(seed*11.));
    vec2 aa=clamp(footprint*.49,.008,.38);
    // Extend only selected ground-floor bays down to the pavement. The
    // integral column index stays fixed as the camera moves past the wall.
    float entrance=step(1.,column)*step(2.6,h)*step(0.,p.y)*(1.-step(1.,p.y))
      *(1.-step(1.,mod(floor(column)+floor(4.*seed)+1.,6.)))*resolved;
    float drop=entrance*(.5-limit.y)*.5;
    edge.y=abs(pane.y-.5+drop);
    limit.y+=drop;
    // Recessed arches on some low-rise ground floors. Use a continuous
    // profile so the moulding follows the glass at oblique angles too.
    float arcade=(tower?0.:step(.46,fract(seed*7.)))*(1.-step(1.,p.y));
    float curve=clamp(edge.x/limit.x,0.,1.);
    edge.y+=arcade*smoothstep(.55,.72,pane.y)*.115*curve*curve;
    vec2 glass=mix(limit*2.,1.-smoothstep(limit-aa,limit+aa,edge),detail);
    vec3 paneTint=mix(vec3(.07,.106,.13),vec3(.39,.49,.565),r*.63+smoothstep(.0,h,coord.w)*.37);
    if(tower)paneTint*=.83+.18*sin(48.*face.x+coord.z*.032);
    // The foundation extends below the DEM. Clip only that extension:
    // sill, trim, glass and emitted light share the same first-floor bay.
    float facade=step(0.,coord.w)*step(1.8,h);
    float window=glass.x*glass.y*facade;
    vec3 wall=mix(stone,paneTint,window);
    float bar=1.-smoothstep(.014-aa.x,.014+aa.x,edge.x);
    float band=1.-smoothstep(.026-aa.y,.026+aa.y,abs(pane.y-.93));
    wall*=1.-.17*band*detail.y*(1.-smoothstep(130.,520.,local.z));
    vec2 brickAA=max(vec2(.005),fwidth(coord.zw)*vec2(1.1,2.75));
    if(local.z<142.){
      float nearWall=1.-smoothstep(77.,142.,local.z);
      float fine=nearWall*resolved*(1.-smoothstep(.05,.2,max(footprint.x,footprint.y)));
      vec2 brick=coord.zw*vec2(2.2,5.5);
      brick.x+=step(.5,fract(brick.y*.5))*.5;
      vec2 joints=smoothstep(.47-brickAA,.47+brickAA,abs(fract(brick)-.5));
      float masonry=(1.-smoothstep(.1,.45,max(brickAA.x,brickAA.y)))*(1.-window)*nearWall;
      wall+=vec3(.05*max(joints.x,joints.y)+.055*(hash(floor(brick))-.5))*masonry;
      float wear=hash(floor(vec2(coord.z*1.6,p.y))+seed);
      wall*=1.-fine*(1.-window)*(.074*wear+.13*(1.-smoothstep(0.,1.15,coord.w)));
      // Shadow inside the upper reveal, pale stone surround and a projecting sill.
      vec2 inset=limit-edge;
      vec2 casing=smoothstep(-.046-aa,-.046+aa,inset);
      float rim=max(0.,casing.x*casing.y-glass.x*glass.y)*facade;
      float sill=pane.y-.5+limit.y+drop;
      float ledge=(1.-smoothstep(.024-aa.y,.024+aa.y,abs(sill+.026)))*casing.x*facade*(1.-entrance);
      float reveal=1.-smoothstep(.04-aa.y,.074+aa.y,min(inset.x,.5+limit.y-drop-pane.y));
      wall+=(vec3(.19,.178,.155)*rim+vec3(.18)*ledge-.43*wall*window*reveal)*fine;
      float plinth=1.-smoothstep(.134-aa.y,.134+aa.y,p.y);
      float eaves=smoothstep(h/unit-.073-aa.y,h/unit-.073+aa.y,p.y);
      wall*=1.-nearWall*(.32*plinth*(1.-entrance)+.27*eaves);
      // Cast a soft shadow under the string course, then catch skylight
      // on its upper lip. Disappear before the band becomes subpixel.
      float course=1.-smoothstep(.024-aa.y,.024+aa.y,abs(pane.y-.90));
      float under=smoothstep(.78,.89,pane.y)*(1.-smoothstep(.88,.9,pane.y));
      float trim=(tower?0.:fine)*(1.-window);
      wall+=trim*(vec3(.18,.16,.135)*course-.34*under*wall);
      // A transom, partially lowered blinds and solid door panels occlude
      // both the reflected light and the room lights after sunset.
      float transom=1.-smoothstep(.015-aa.y,.015+aa.y,abs(pane.y-.63));
      bar=max(bar,transom*fine);
      float blind=step(.73,r)*smoothstep(.78-(r-.73)*1.5-aa.y,.78-(r-.73)*1.5+aa.y,pane.y);
      float door=entrance*(1.-smoothstep(.57-aa.y,.57+aa.y,pane.y));
      wall=mix(wall,vec3(.57,.53,.44),window*blind*.8*fine);
      wall=mix(wall,mix(vec3(.21,.125,.075),vec3(.095,.185,.165),seed),door*window*fine);
      window*=1.-max(door,.74*blind)*fine;
      // Vertical glazing reflects sky above the eye and street below it.
      float pitch=meta.z*inversesqrt(max(.01,dot(local.xy,local.xy)+meta.z*meta.z));
      float sky=smoothstep(.04,.31,pitch+.1*(r-.5));
      vec3 reflection=mix(vec3(.048,.041,.035),vec3(.19,.28,.36),sky);
      wall+=reflection*window*(.45+.55*pane.y)*nearWall*resolved;
    }
    wall=mix(wall,tower?vec3(.18,.22,.25):vec3(.71,.67,.59),
             .84*window*bar*resolved*(1.-smoothstep(60.,210.,local.z)));
    wall*=mix(.9,.65+.49*max(0.,dot(face,solar.xy)),sunlight());
    float on=step(tower?.57:.65,random)*(1.-.63*bar);
    vec3 lamp=on*mix(vec3(1.,.59,.23),vec3(.91,.83,.62),fract(17.*random))*(.63+.34*fract(51.*random));
    emission=window*mix(vec3(.955,.71,.425)*(tower?.33:.26),lamp,resolved);
    return wall*ao;
  }
  void main(){
    vec2 uv=coord.xy;
    if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))discard;
    vec2 st=chunk.xy+uv;
    // At a junction all four tiles must agree, even when just the
    // diagonal is missing. Blend from the common corner along each edge.
    vec2 side=step(vec2(.5),uv);
    vec2 edge=mix(neighbors.xy,neighbors.zw,side);
    vec2 row=mix(diagonals.xy,diagonals.zw,side.y);
    float corner=min(mix(row.x,row.y,side.x),min(edge.x,edge.y));
    vec2 m=smoothstep(vec2(0.),vec2(.32),min(uv,1.-uv));
    float a=mix(mix(corner,edge.y,m.x),mix(edge.x,chunk.w,m.x),m.y);
    // At altitude the complete 3x3 footprint fits in the image. Gradually
    // expose its central streets first, with the terrain filling the outskirts.
    float aerial=smoothstep(550.,3200.,eye.z);
    vec2 delta=st-1.5;
    float outskirts=smoothstep(.15,2.38,dot(delta,delta));
    a*=1.-aerial*(.19+.81*outskirts);
    vec3 rgb;
    vec3 emission=vec3(0.);
    if(kind==0){
      vec4 data=texture(paint,vec3(uv,chunk.z));
      if(inset.w>0.){
        vec2 q=(st-inset.xy)*inset.z;
        float weight=(1.-smoothstep(.34,.495,max(abs(q.x),abs(q.y))))*inset.w;
        if(weight>0.)data=mix(data,texture(street,vec3(q+.5,0.)),weight);
      }
      float coverage=min(1.,data.a*(255./128.));
      float lamp=max(0.,(data.a*255.-128.)/127.);
      // In flight, unpainted sea reveals the world pass, at any zoom.
      // The standalone street camera renders its own waves beneath sky.
      if(coverage==0.&&weather.w==0.)discard;
      float night=1.-smoothstep(-.18,.03,weather.y);
      a*=mix(coverage+coverage*(1.-coverage)*night,1.,weather.w);
      vec2 p=uv*(20.*round(light.w/20.));
      vec2 fw=fwidth(p);
      float pixel=max(fw.x,fw.y);
      float fine=(hash(floor(p*5.))-.5)*(1.-smoothstep(.06,.3,pixel));
      float coarse=(hash(floor(p*.45))-.5)*(1.-smoothstep(.7,3.,pixel));
      rgb=data.rgb*(1.+.08*fine+.03*coarse);
      if(data.b-data.r>.12||coverage==0.){
        vec3 ray=normalize(vec3(coord.zw*light.w,meta.x));
        // Anchor waves to Mercator tiles, independent of the moving 3x3 window.
        vec4 ripples=waveField(st*56.,light.w/max(.001,pixel*56.),.62);
        rgb=coverage==0.?vec3(.095,.27,.39):data.rgb;
        rgb+=.84*waterLight(ripples,ray,solar.xyz,.55)+.09*ripples.x;
      }else if(local.z<70.){
        float speckle=(hash(floor(p*71.))-.5)*(1.-smoothstep(.006,.026,pixel));
        float paving=smoothstep(.6,.74,data.r)*(1.-step(.13,abs(data.r-data.b)));
        vec2 slab=p*vec2(1.26,2.4);slab.x+=.5*mod(floor(slab.y),2.);
        vec2 seam=abs(fract(slab)-.5);
        vec2 width=clamp(fw*vec2(.63,1.2),.004,.35);
        vec2 joint=smoothstep(vec2(.48)-width,vec2(.48)+width,seam);
        float grout=max(joint.x,joint.y)*(1.-smoothstep(.02,.12,pixel));
        float stone=(hash(floor(slab))-.5)*(1.-smoothstep(.12,.38,pixel));
        float textureMix=.11*speckle+paving*(-.153*grout+.086*stone);
        rgb+=textureMix*(1.-smoothstep(9.,39.,local.z));
      }
      if(shadowMap.w>0.){
        vec2 q=(st-shadowMap.xy)*shadowMap.z;
        float fade=1.-smoothstep(.40,.50,max(abs(q.x),abs(q.y)));
        float shade=texture(occlusion,vec3(q+.5,0.)).r*fade*shadowMap.w;
        rgb*=1.-vec3(.49,.435,.35)*shade;
      }
      emission=vec3(1.,.635,.26)*lamp*(.57+.39*lamp);
    }else if(kind==1)rgb=house(facadeData.x,emission);
    else{
      vec2 p=coord.zw*2.-1.;
      float r=meta.z;
      vec2 q=vec2(p.x/(.62+.31*r),(p.y-.205)*1.32);
      float leaf=hash(floor(p*22.+r*172.));
      float shape=length(q)+.15*leaf+.12*hash(floor(p*8.+r*236.));
      if(shape>1.05){
        if(abs(p.x)>.047||p.y>-.1)discard;
        rgb=vec3(.215,.154,.094);
      }else{
        float mid=sqrt(max(0.,1.-dot(q,q)));
        rgb=mix(vec3(.061,.164,.084),vec3(.305,.437,.145),r);
        float side=dot(vec3(q,mid),vec3(dot(meta.xy,solar.xy),solar.z,dot(vec2(-meta.y,meta.x),solar.xy)));
        rgb*=(.74+.31*mid+sunlight()*.34*side)*(.75+.43*leaf);
      }
    }
    if(a<.006)discard;
    float mist=smoothstep(230.,3300.,local.z);
    // Horizontal haze on the horizon is much denser than on the descent.
    float haze=mist*(.49+.32*weather.x)*(1.-.84*aerial);
    rgb*=1.-.22*aerial;
    color=vec4(mix(rgb,vec3(.60,.715,.814),haze)*light.xyz+emission*solar.w*(1.-haze),a);
  }`);
  // Compile the optional sky separately. The street mesh path has only
  // attribute-based vertices, the sky has no samplers or geometry inputs.
  const air=batch.begin('district-sky',coverage);
  air.shader(gl.VERTEX_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 lens,basis;
  out vec3 local;
  void main(){
    vec2 at=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
    vec2 ray=(at-lens.zw)/lens.xy;
    vec2 along=vec2(-basis.y,basis.x);
    local=vec3(basis.xy*ray.x-along*(basis.w+basis.z*ray.y),basis.w*ray.y-basis.z);
    gl_Position=vec4(at,0.,1.);
  }`);
  air.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 weather,light;
  uniform highp sampler2DArray horizon;
  uniform vec2 terrain;
  in vec3 local;
  out vec4 color;
  float hash(vec2 p){
    vec3 v=fract(p.xyx*vec3(.1231,.1177,.1001));v+=dot(v,v.zxy+33.33);
    return fract((v.x+v.y)*v.z);
  }
  float cloudNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  vec3 skyColour(){
    vec3 ray=normalize(local);
    float h=max(.0,ray.z);
    float blue=sqrt(h);
    vec3 sky=mix(vec3(.82,.89,.95),vec3(.066,.36,.71),min(1.,blue*1.35));
    if(weather.x>.001){
      vec2 p=ray.xy*(2.4/(h+.19))+weather.z;
      float n=.54*cloudNoise(p)+.27*cloudNoise(p*2.15)+.13*cloudNoise(p*4.38)+.06*cloudNoise(p*9.);
      float amount=smoothstep(.86,1.14,n*.79+.15+weather.x);
      vec3 grey=mix(vec3(.98,.984,.99),vec3(.55,.614,.67),weather.x*(1.46-n));
      sky=mix(sky,grey,amount);
    }
    float sunset=1.-smoothstep(.0,.18,abs(weather.y));
    sky+=vec3(.33,.096,.022)*sunset*exp(-h*7.);
    if(terrain.y>0.&&h<.71){
      float az=terrain.x+atan(ray.x,-ray.y);
      float x=fract(az*.15915494309)*512.;
      int i=int(floor(x));
      float a=texelFetch(horizon,ivec3(i&511,0,0),0).r;
      float b=texelFetch(horizon,ivec3((i+1)&511,0,0),0).r;
      float rim=mix(a,b,fract(x))*terrain.y;
      float rel=ray.z/max(.01,length(ray.xy));
      float shade=.04*cloudNoise(ray.xy*80.)+.02*cloudNoise(ray.xy*270.);
      vec3 hill=mix(vec3(.3,.433,.505),vec3(.67,.724,.789),.16+.38*weather.x)+shade;
      sky=mix(hill,sky,smoothstep(rim-.001,rim+.0015,rel));
    }
    return mix(vec3(.51,.586,.62),sky,smoothstep(-.037,.002,ray.z))*light.rgb;
  }
  void main(){color=vec4(skyColour(),weather.w);}`);
  // Orthographic silhouettes in local ground coordinates. Project the
  // same meshes, so courtyards, overhangs and adjoining tiles agree.
  const cast=batch.begin('district-shadow',{...coverage,blendEquation:THREE.MaxEquation});
  cast.shader(gl.VERTEX_SHADER,`#version 300 es
  precision highp float;
  layout(location=0) in vec4 pos;
  layout(location=1) in vec2 corner;
  uniform vec4 tile,drift;
  out vec2 leaf;
  void main(){
    vec2 p=tile.xy+pos.xy;
    leaf=vec2(0.);
    if(drift.w>0.){
      leaf=corner*2.-1.;
      vec2 axis=length(drift.xy)>.000001?normalize(drift.xy):vec2(0.,1.);
      vec2 canopy=vec2(-axis.y,axis.x)*leaf.x+axis*leaf.y;
      p+=pos.z*(drift.xy*(.63+.29*leaf.y)+drift.z*canopy*.31);
    }else p+=pos.z*drift.xy;
    gl_Position=vec4(p*tile.z,0.,1.);
  }`);
  cast.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 tile;
  in vec2 leaf;
  out vec4 color;
  void main(){
    float opacity=1.-smoothstep(.0,1.,dot(leaf,leaf));
    color=vec4(tile.w*opacity);
  }`);
  return {mesh:job.program,sky:air.program,cast:cast.program};
}
function createDistricts(gl,main){
  const target=gl.TEXTURE_2D_ARRAY;
  const {materials,triangle}=mapEngines.get(gl);
  let paint,height,grid,program,pending=false,u,size,demBorn=0,visible=null,failed=false,relief,activeKey='',since;
  let street,patch,request,samples,lowest=0,highest=0;
  let caster,castU,mask,buffer,shadow;
  function arrayTexture(unit,w,n,format=gl.RGBA8){
    gl.activeTexture(gl.TEXTURE0+unit);
    const tex=gl.createTexture();gl.bindTexture(target,tex);
    const filter=unit===3?gl.NEAREST:gl.LINEAR;
    gl.texStorage3D(target,1,format,w,w,n);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,filter);
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,filter);
    for(const edge of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(target,edge,gl.CLAMP_TO_EDGE);
    return tex;
  }
  // The worker transfers immutable arrays. The context-loss path starts
  // a fresh renderer, so discard the CPU copy after the first GPU upload.
  function uploaded(){this.array=null}
  function blocks(data){
    if(!data.length)return;
    const g=new THREE.BufferGeometry(),vertices=new THREE.InterleavedBuffer(data,8).onUpload(uploaded);
    g.setAttribute('pos',new THREE.InterleavedBufferAttribute(vertices,4,0));
    g.setAttribute('extra',new THREE.InterleavedBufferAttribute(vertices,4,4));
    g.setDrawRange(0,vertices.count);
    g.bytes=data.byteLength;
    return g;
  }
  function trees(data){
    if(!data.length)return;
    const g=new THREE.InstancedBufferGeometry();
    const centers=new THREE.InstancedBufferAttribute(data,4).onUpload(uploaded);
    // Both shaders use the same corners under different attribute names.
    // Each tile owns its little quad so eviction cannot invalidate a peer.
    const corners=new THREE.Float32BufferAttribute([0,0,1,0,0,1,1,1],2);
    g.setAttribute('pos',centers);
    g.setAttribute('extra',corners);
    g.setAttribute('corner',corners);
    g.setIndex([0,1,2,2,1,3]);
    g.instanceCount=centers.count;
    g.bytes=data.byteLength+corners.array.byteLength+g.index.array.byteLength;
    return g;
  }
  const stream=cityStream((t,data)=>{
    shadow=null;
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,paint);
    gl.texSubImage3D(target,0,0,0,t.slot,size,size,1,gl.RGBA,gl.UNSIGNED_BYTE,data.pixels);
    t.blocks=blocks(data.mesh);t.trees=trees(data.trees);
  },t=>{shadow=null;t.blocks?.dispose();t.trees?.dispose()},pixels=>{
    samples??=new Float32Array(192*192);
    lowest=Infinity;highest=-Infinity;
    for(let i=0;i<samples.length;i++){
      const z=pixels[i*4]*256+pixels[i*4+1]+pixels[i*4+2]/256-32768;
      lowest=Math.min(lowest,z);highest=Math.max(highest,z);
      samples[i]=z;
    }
    const nodes=relief||new Float32Array(193*193);
    for(let y=0;y<193;y++)for(let x=0;x<193;x++){
      const i=Math.max(x-1,0),j=Math.min(191,x),a=192*Math.max(0,y-1),b=192*Math.min(191,y);
      nodes[y*193+x]=.25*(samples[a+i]+samples[a+j]+samples[b+i]+samples[b+j]);
    }
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(target,height);
    gl.texSubImage3D(target,0,0,0,0,193,193,1,gl.RED,gl.FLOAT,nodes);
    if(!relief)demBorn=performance.now();
    relief=nodes;
  },(position,pixels,mesh)=>{
    if(!request||request.x!==position.x||request.y!==position.y)return;
    if(mesh){shadow=null;position.t.blocks?.dispose();position.t.blocks=blocks(mesh)}
    street??=arrayTexture(4,1024,1);
    gl.activeTexture(gl.TEXTURE4);gl.bindTexture(target,street);
    gl.texSubImage3D(target,0,0,0,0,1024,1024,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {x,y,span,width}=position;
    // At walking speed the next inset already overlaps sharp pavement.
    // Restarting the fade on every refocus blurs it for a quarter second.
    const overlap=patch&&Math.hypot(x-patch.x,y-patch.y)*span<patch.width*.34;
    patch={x,y,span,width,born:overlap?patch.born:performance.now()};
  });
  let skyProgram,skyU,disposed=false;
  async function prepare(){
    pending=true;
    try{
      const batch=createShaderBatch(gl),pair=cityProgram(gl,batch);await batch.ready();
      const p=pair.mesh||pair;
      if(gl.isContextLost())return;
      if(disposed){releaseMapProgram(gl,p);releaseMapProgram(gl,pair.sky);releaseMapProgram(gl,pair.cast);return}
      skyProgram=pair.sky;
      caster=pair.cast;
      if(caster)castU={tile:gl.getUniformLocation(caster,'tile'),drift:gl.getUniformLocation(caster,'drift')};
      if(skyProgram)skyU=Object.fromEntries(['lens','basis','weather','light','terrain','horizon'].map(k=>[k,gl.getUniformLocation(skyProgram,k)]));
      u=Object.fromEntries(['heights','paint','street','inset','lens','frame','basis','eye','chunk','neighbors','diagonals','kind','light','weather',
        'solar','shadowMap','occlusion','swell','waterOrigin','waterBend','waterPhase'].map(k=>[k,gl.getUniformLocation(p,k)]));
      program=p;dirty=true;
    }catch(error){failed=true;stop();console.warn(error);dirty=true}
  }
  function allocate(){
    size=innerWidth<700||navigator.deviceMemory<=4?640:1024;
    paint=arrayTexture(2,size,9);height=arrayTexture(3,193,1,gl.R32F);
    const points=[],indices=[];
    for(let y=0;y<=64;y++)for(let x=0;x<=64;x++){
      points.push(x/64,y/64);
      const i=y*65+x;
      if(x<64&&y<64)indices.push(i,i+1,i+66,i,i+66,i+65);
    }
    grid=new THREE.BufferGeometry();
    grid.setAttribute('pos',new THREE.Float32BufferAttribute(points,2));
    grid.setIndex(indices);
    grid.bytes=grid.attributes.pos.array.byteLength+grid.index.array.byteLength;
  }
  let skyline,profile,rim;
  function releaseHorizon(){
    if(skyline){skyline.dispose();skyline=null}
    if(rim){gl.deleteTexture(rim);rim=profile=null}
  }
  function stop(){
    releaseHorizon();
    activeKey='';visible=null;
    if(!paint)return;
    stream.reset();grid.dispose();gl.deleteTexture(paint);gl.deleteTexture(height);
    if(street)gl.deleteTexture(street);
    if(mask){gl.deleteFramebuffer(buffer);gl.deleteTexture(mask);mask=buffer=shadow=null}
    street=request=patch=grid=paint=height=relief=samples=null;
  }
  const tileKey=(x,y)=>'14/'+((x+16384)%16384)+'/'+y;
  const windowKey=(a,o)=>a.left+'/'+a.top+'/'+o.cityOnline;
  function localWindow({left,top}){
    for(let i=left;i<left+3;i++)for(let j=top;j<top+3;j++)
      if(CityGeo.seeds.has(tileKey(i,j)))return true;
    return false;
  }
  // Both the regular descent and the explicit camera use the same local
  // horizon. Keep the world underneath until the eye and nearby streets
  // have faded in. A direct #view link has no underlying world renderer.
  function skyAmount(f,a,now){
    if(!main)return f.street?.weight||0;
    const amount=f.street?.weight??ease01((110-f.D*2e7)/72);
    if(!amount||!stream.demReady()||stream.tiles.size!==9)return 0;
    const center=stream.tiles.get(tileKey(a.left+1,a.top+1));
    if(!center?.born||!f.street&&!(center.counts.roads||center.counts.buildings))return 0;
    let ready=ease01((now-Math.max(center.born,demBorn))/330);
    for(const t of stream.tiles.values()){
      const gap=Math.max(Math.abs(t.x-a.left+.5-a.ox),Math.abs(t.y-a.top+.5-a.oy))-.5;
      if(gap>=.8)continue;
      const fade=t.born?ease01((now-t.born)/330):0;
      ready=Math.min(ready,Math.max(fade,ease01((gap-.25)/.55)));
    }
    return amount*ready;
  }
  function tileDistance(t,{x,y,span}){
    return Math.hypot(Math.max(0,Math.abs(t.x+.5-x)-.5),Math.max(0,Math.abs(t.y+.5-y)-.5))*span;
  }
  function castShadows(o,anchor,D,east,south,up,now,treeSlots){
    // One cached R8 mask (0.9–2.25 MiB). Keep sub-metre edges on the
    // street without allocating city-scale high-resolution textures.
    const {x,y,left,top,span}=anchor;
    const half=Math.min(1.5,2**Math.ceil(Math.log2(Math.max(180,D*2.2)/span)));
    const snap=v=>half===1.5?1.5:Math.round(v*8/half)*half/8;
    const cx=snap(x-left),cy=snap(y-top);
    const dx=-east/Math.max(.28,up),dy=-south/Math.max(.28,up);
    if(shadow&&shadow.cx===cx&&shadow.cy===cy&&shadow.half===half&&shadow.treeSlots===treeSlots&&
       shadow.buildings===o.buildings&&Math.hypot(dx-shadow.dx,dy-shadow.dy)<.004)return shadow;
    const w=size*1.5;
    if(!mask){
      mask=arrayTexture(6,w,1,gl.R8);
      buffer=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,buffer);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,mask,0,0);
    }else gl.bindFramebuffer(gl.FRAMEBUFFER,buffer);
    gl.viewport(0,0,w,w);
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(caster);
    const material=materials.get(caster);
    let steady=true;
    for(const t of stream.tiles.values()){
      if(!t.born)continue;
      const tx=t.x-left-cx,ty=t.y-top-cy;
      const gap=Math.max(Math.abs(tx+.5),Math.abs(ty+.5))-.5-half;
      const fade=ease01((now-t.born)/330);
      if(fade<1)steady=false;
      if(o.buildings&&t.blocks&&gap<=Math.max(Math.abs(dx),Math.abs(dy))*t.counts.tallest/span){
        gl.uniform4f(castU.tile,tx,ty,1/half,fade);
        gl.uniform4f(castU.drift,dx/span,dy/span,1/span,0);
        renderMapMesh(gl,t.blocks,material);
      }
      if((treeSlots & (1<<t.slot))&&gap<100/span){
        gl.uniform4f(castU.tile,tx,ty,1/half,fade*.74);
        gl.uniform4f(castU.drift,dx/span,dy/span,1/span,1);
        renderMapMesh(gl,t.trees,material);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.useProgram(program);
    const view={cx,cy,half,dx,dy,treeSlots,buildings:o.buildings};
    shadow=steady?view:null;
    return view;
  }
  function draw(v,o,sky,scale){
    const f=v.flight,D=f.D*2e7;
    const near=scale>2100&&D<6800;
    // A fast descent crosses the last few kilometres in a second. Decode
    // the bundled destination in the existing worker while still aloft.
    // Do not start online tile requests or render the target at this scale.
    const regional=scale>800&&D<22000&&!o.cityOnline;
    const ahead=!near&&!regional&&o.moving&&!o.cityOnline&&o.approach?.D*2e7<22000;
    const anchor=o.districts&&(near||regional||ahead)&&CityGeo.frame(ahead?o.approach:f);
    if(!anchor||failed){stop();return}
    const {x,y,left,top,ox,oy,m,lat,lon,span}=anchor;
    const local=CityGeo.seeds.has(tileKey(left+1,top+1));
    if(!near&&!local){stop();return}
    const now=performance.now(),id=windowKey(anchor,o);
    const amount=local&&!o.cityOnline?ease01((22000-D)/19760):ease01((6400-D)/4380);
    if(main&&!o.cityOnline&&!local&&(id===activeKey?visible?.offline:!localWindow(anchor))){
      if(id!==activeKey){stop();activeKey=id}
      visible={...anchor,D,amount,level:0,offline:true};
      return;
    }
    if(!pending)prepare();
    if(id!==activeKey){
      if(!o.cityOnline)releaseHorizon();
      if(visible?.offline)visible=null;
      activeKey=id;since=visible||local?now-115:now;request=null;
      if(street)gl.deleteTexture(street);
      patch=street=null;
    }
    if(now-since<115){
      requestAnimationFrame(()=>{dirty=true});
      return;
    }
    if(!paint)allocate();
    stream.update({...anchor,size},o.cityOnline);
    if(ahead){visible=null;return}
    if(!program)return; // The compiler and tile worker can overlap.
    visible={...anchor,D,amount};
    if(!amount)return;
    // Keep a single 4 MiB street inset, reusing the source tile. A dead band
    // avoids a re-raster on every camera nudge or change in view direction.
    if(D<245){
      const px=left+ox,py=top+oy;
      if(!request||Math.hypot(request.x-px,request.y-py)*span>49){
        if(stream.refine(px,py,194))request={x:px,y:py};
      }
    }else if(D>390){
      if(street)gl.deleteTexture(street);
      street=patch=request=null;
    }
    const level=stream.demReady()?ease01((now-demBorn)/440)*Math.min(1,o.terrain*.01):0;
    visible.level=level;
    // Same UTC sun as the terrain, expressed in the mesh's east/south axes.
    const phi=lat*RAD,dec=sky.sun.lat*RAD,angle=(sky.sun.lon-lon)*RAD;
    const meridian=Math.cos(dec)*Math.cos(angle);
    const east=o.shading?Math.cos(dec)*Math.sin(angle):-.38;
    const south=o.shading?Math.sin(phi)*meridian-Math.cos(phi)*Math.sin(dec):-.54;
    const alt=o.shading?Math.sin(phi)*Math.sin(dec)+Math.cos(phi)*meridian:.75;
    const day=o.shading?ease01((alt+.18)/.21):1,b=o.brightness*.01;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,paint);gl.uniform1i(u.paint,2);
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(target,height);gl.uniform1i(u.heights,3);
    gl.activeTexture(gl.TEXTURE4);gl.bindTexture(target,street||height);gl.uniform1i(u.street,4);
    if(patch)gl.uniform4f(u.inset,patch.x-left,patch.y-top,patch.span/patch.width,ease01((now-patch.born)/230)*ease01((345-D)/134));
    else gl.uniform4f(u.inset,0,0,0,0);
    const lensPose=f.street;
    const weight=lensPose?.weight||0;
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight)*(1-weight)+(lensPose?.focal||0)*weight;
    const vs=lensPose?Math.sin(lensPose.tilt):v.s,vc=lensPose?Math.cos(lensPose.tilt):v.c;
    const y0=f.y0*(1-weight)+innerHeight*.5*weight;

    const fadeSky=skyAmount(f,anchor,now);
    visible.weather=lensPose||fadeSky?meteo.cloudAt(...CityGeo.geo(left+ox,top+oy),time):null;
    if(!lensPose&&(skyline||rim))releaseHorizon();
    const cover=o.clouds?(o.clouds+fadeSky*((visible.weather?.cloud??o.clouds)-o.clouds))/100:0;
    function expose(loc){
      gl.uniform4f(loc.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*y0/innerHeight);
      gl.uniform4f(loc.basis,Math.cos(v.a),-Math.sin(v.a),vs,vc);
      gl.uniform4f(loc.weather,cover,o.shading?alt:1,(o.airtime||0)*.002,fadeSky);
      gl.uniform4f(loc.light,b*(.183+.817*day),b*(.245+.755*day),b*(.365+.635*day),span);
    }
    expose(u);
    gl.uniform4f(u.solar,east,south,alt,b*(1-day)*(o.lights??100)*.01);
    if(u.swell)setWater(gl,u.swell,o);
    if(u.waterOrigin&&u.waterKey!==id){
      setWaterOrigin(gl,u,(left-8192)*56,(top-8192)*56);
      u.waterKey=id;
    }
    const eyeHeight=(lensPose?.height??f.alt*2e7)+rise(ox,oy);
    gl.uniform4f(u.eye,ox,oy,eyeHeight,level);gl.uniformMatrix2fv(u.frame,false,m);
    if(fadeSky>0){
      gl.useProgram(skyProgram);expose(skyU);
      if(lensPose&&o.cityOnline)skyline??=createSkyline(()=>{dirty=true});
      const line=level>.99?skyline?.sample(...CityGeo.geo(left+ox,top+oy),eyeHeight,o.cityOnline):null;
      gl.activeTexture(gl.TEXTURE5);
      if(line&&line!==profile){
        if(!rim){
          rim=gl.createTexture();gl.bindTexture(target,rim);
          gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
          gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
          gl.texStorage3D(target,1,gl.R32F,512,1,1);
        }
        gl.bindTexture(target,rim);
        gl.texSubImage3D(target,0,0,0,0,512,1,1,gl.RED,gl.FLOAT,line);
        profile=line;
      }
      visible.horizon=!!line;
      gl.bindTexture(target,rim||height);gl.uniform1i(skyU.horizon,5);
      gl.uniform2f(skyU.terrain,Math.atan2(f.tx,f.ty),line?1:0);
      renderMapMesh(gl,triangle,materials.get(skyProgram));gl.useProgram(program);
    }
    // The mask may be reused across frames, but never across the tree cut-off.
    // Keep off-screen casters within range so their shadows can enter the view.
    let treeSlots=0,hasBlocks=false;
    for(const t of stream.tiles.values()){
      if(!t.born)continue;
      if(o.buildings&&t.blocks)hasBlocks=true;
      if(o.woods&&t.trees&&tileDistance(t,anchor)<=1400)treeSlots|=1<<t.slot;
    }
    const volume=ease01((6400-D)/3550);
    const cast=volume&&caster&&alt>0&&(hasBlocks||treeSlots)
      &&castShadows(o,anchor,Math.max(D,lensPose?.height||0),east,south,alt,now,treeSlots);
    gl.activeTexture(gl.TEXTURE6);gl.bindTexture(target,cast?mask:height);gl.uniform1i(u.occlusion,6);
    if(cast)gl.uniform4f(u.shadowMap,cast.cx,cast.cy,.5/cast.half,volume*ease01(alt/.18)*(1-.56*cover));
    else gl.uniform4f(u.shadowMap,0,0,0,0);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const material=materials.get(program);
    let changing=stream.demReady()&&now-demBorn<450||patch&&now-patch.born<250;
    const list=[];
    const sin=Math.sin(v.a),cos=Math.cos(v.a);
    // Test each clip plane against the full relief and building prism.
    // Walls sink 1.6 m into the ground. Buffered roofs are clipped to tile
    // UVs in the fragment shader, and shadows already have a separate pass.
    const floor=lowest*level-eyeHeight-2,groundTop=highest*level-eyeHeight;
    function inFront(t){
      // Tree UVs stay at the trunk. Allow half of the tallest billboard
      // (city-worker) in both camera axes, plus floating-point tolerance.
      const canopy=t.trees?23:0,margin=.1+canopy*.5;
      const topZ=groundTop+Math.max(canopy,t.counts.tallest||0);
      const padX=margin*(focal+Math.max(f.x0,innerWidth-f.x0));
      const padY=margin*(focal+Math.max(y0,innerHeight-y0));
      let behind=true,toLeft=true,toRight=true,above=true,below=true;
      for(let j=0;j<=1;j++)for(let i=0;i<=1;i++){
        const u=t.x+i-left-ox,w=t.y+j-top-oy;
        const dx=m[0]*u+m[2]*w,dy=m[1]*u+m[3]*w;
        const back=dx*sin+dy*cos,lateral=(dx*cos-dy*sin)*focal;
        for(let k=0;k<2;k++){
          const z=k?topZ:floor,depth=-back*vc-z*vs;
          const vertical=(z*vc-back*vs)*focal;
          if(depth>=-margin)behind=false;
          if(lateral+padX>=-depth*f.x0)toLeft=false;
          if(lateral-padX<=depth*(innerWidth-f.x0))toRight=false;
          if(vertical-padY<=depth*y0)above=false;
          if(vertical+padY>=-depth*(innerHeight-y0))below=false;
          if(!behind&&!toLeft&&!toRight&&!above&&!below)return true;
        }
      }
      return false;
    }
    // D tracks the orbit, not an explicit camera's altitude or field of view.
    // Use the actual lens test for its nine tiles, including wide overhead shots.
    const reach=D*2.7+Math.max(90,(1150+fadeSky*1100)*vc);
    for(const t of stream.tiles.values()){
      if(!t.born)continue;
      const fade=ease01((now-t.born)/330);
      changing||=fade<1;
      if((lensPose||tileDistance(t,anchor)<reach)&&inFront(t))list.push([t,fade]);
    }
    function neighbor(x,y,fade){
      const t=stream.tiles.get(tileKey(x,y));
      return t?.born?Math.min(fade,ease01((now-t.born)/330)):0;
    }
    for(let kind=0;kind<=(volume?2:0);kind++){
      if(kind===1&&!o.buildings||kind===2&&!o.woods)continue;
      gl.uniform1i(u.kind,kind);
      for(const [t,fade] of list){
        const g=kind===0?grid:kind===1?t.blocks:t.trees;
        if(!g||kind===2&&!(treeSlots & (1<<t.slot)))continue;
        const opacity=amount*(kind?volume:1);
        gl.uniform4f(u.chunk,t.x-left,t.y-top,t.slot,opacity*fade);
        gl.uniform4f(u.neighbors,opacity*neighbor(t.x-1,t.y,fade),opacity*neighbor(t.x,t.y-1,fade),
          opacity*neighbor(t.x+1,t.y,fade),opacity*neighbor(t.x,t.y+1,fade));
        gl.uniform4f(u.diagonals,opacity*neighbor(t.x-1,t.y-1,fade),opacity*neighbor(t.x+1,t.y-1,fade),
          opacity*neighbor(t.x-1,t.y+1,fade),opacity*neighbor(t.x+1,t.y+1,fade));
        renderMapMesh(gl,g,material);
      }
    }
    gl.useProgram(main);
    if(changing)requestAnimationFrame(()=>{dirty=true});
  }
  function stats(){
    let ready=0,errors=0,buildings=0,roads=0,trees=0,bytes=paint?size*size*36+193*193*4+grid.bytes:0;
    for(const t of stream.tiles.values()){
      if(t.error)errors++;
      if(!t.born)continue;
      ready++;buildings+=t.counts.buildings;roads+=t.counts.roads;trees+=t.trees?.instanceCount||0;
      bytes+=(t.blocks?.bytes||0)+(t.trees?.bytes||0);
    }
    if(street)bytes+=4194304;
    if(mask)bytes+=(size*1.5)**2;
    const offline=visible?.offline;
    return {ready,errors:offline?9:errors,buildings,roads,trees,bytes,street:!!street,dem:stream.demReady(),demError:offline||stream.demFailed(),issue:offline?'offline':stream.issue(),failed};
  }
  function rise(x,y){
    if(!visible?.level||!relief)return 0;
    const u=clamp(x*64,0,192),w=clamp(y*64,0,192);
    const col=Math.min(191,Math.floor(u)),row=Math.min(191,Math.floor(w));
    const i=row*193+col,dx=u-col,dy=w-row;
    return visible.level*(relief[i]*(1-Math.max(dx,dy))+relief[i+194]*Math.min(dx,dy)+
      relief[i+(dx>dy?1:193)]*Math.abs(dx-dy));
  }
  function covers(v,o,scale){
    const f=v.flight;
    if(!program||failed||!o.districts||scale<=2100||f.D*2e7>=6800||
       (f.street?f.street.weight!==1:f.D*2e7>38))return false;
    const a=CityGeo.frame(f);
    return !!a&&activeKey===windowKey(a,o)&&skyAmount(f,a,performance.now())===1;
  }
  function release(){
    disposed=true;stop();
    if(program)releaseMapProgram(gl,program);
    if(skyProgram)releaseMapProgram(gl,skyProgram);
    if(caster)releaseMapProgram(gl,caster);
  }
  return {draw,stats,stop,rise,covers,dispose:release,current:()=>visible,tiles:stream.tiles,
    warm(){if(!pending&&!failed&&!disposed)prepare()}};
}
