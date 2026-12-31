'use strict';
// Project the UTC subsolar or sublunar point into east, south and up.
function districtLight(body,phi,lon){
  const dec=body.lat*RAD,angle=(body.lon-lon)*RAD;
  const meridian=Math.cos(dec)*Math.cos(angle);
  return {east:Math.cos(dec)*Math.sin(angle),
    south:Math.sin(phi)*meridian-Math.cos(phi)*Math.sin(dec),
    alt:Math.sin(phi)*Math.sin(dec)+Math.cos(phi)*meridian};
}

// The worker pads both ocean cutouts and unknown blank pixels with the
// same RGB. Prefer a mapped shoreline, including harbours missed by the
// coarse dry mask. t.water already caches the mask test when available.
function districtCoast(t){
  if(t.counts?.coast)return 1;
  if(t.counts?.water||(t.water??t.dry?.includes(0)))return 0;
  return t.dry?-1:-2;
}

// The overview and standing meshes use the same material bands.
const roofPaletteGLSL=`
  vec3 roofFinish(float r){
    vec3 base=r<.32?vec3(.265,.302,.341):r<.49?vec3(.434,.496,.478):
              r<.70?vec3(.552,.378,.283):vec3(.694,.323,.196);
    return base*(.84+.32*fract(r*13.));
  }
  float slabFinish(float surface,float variant){
    return surface>=2.?floor(surface):variant<.48?2.:variant<.81?3.:4.;
  }
  vec3 slabColor(float surface,float finish){
    vec3 base=finish==4.?vec3(.393,.459,.494):finish==3.?vec3(.595,.573,.518):vec3(.346,.363,.369);
    return base*(.76+.47*fract(surface*3.1));
  }
`;

// The district meshes share the map renderer. Array texture targets keep the
// terrain samplers bound and allocate storage only on approach.
function cityProgram(gl,batch){
  // Separate alpha factors keep opaque ground opaque beneath a fading tile.
  const coverage={blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,
    blendDst:THREE.OneMinusSrcAlphaFactor,blendSrcAlpha:THREE.OneFactor};
  // The grid and the upright geometry already draw separately. Specialize
  // their materials so roads never link the facade and foliage code.
  const visibility=`
  uniform vec4 chunk,weather,neighbors,diagonals;
  uniform vec3 focus;
  uniform float aerial;
  ${districtEdgeGLSL}
  float tileAlpha(vec2 uv,vec2 st,out float available){
    // At a junction all four tiles must agree, even when just the
    // diagonal is missing. Blend from the common corner along each edge.
    vec2 side=step(vec2(.5),uv);
    vec2 edge=mix(neighbors.xy,neighbors.zw,side);
    vec2 row=mix(diagonals.xy,diagonals.zw,side.y);
    float corner=min(mix(row.x,row.y,side.x),min(edge.x,edge.y));
    float a=districtEdgeAlpha(uv,chunk.w,edge,corner);
    // At altitude the complete 3x3 footprint fits in the image. Gradually
    // expose its central streets first, with the terrain filling the outskirts.
    // Tile indices jump by one on a pan. The projected point under
    // the crosshair stays continuous, even over a prefetched window.
    vec2 delta=st-focus.xy;
    float r2=dot(delta,delta);
    // Let distant fragments disappear before culling an entire tile.
    // The local horizon must retain its opaque ground.
    a*=1.-(1.-weather.w)*smoothstep(.56,1.,r2*focus.z);
    available=a;
    float outskirts=smoothstep(.29,1.86,r2);
    return a*(1.-aerial*outskirts);
  }`;
  const gust=`
  float wind(vec4 pos){
    float phase=pos.w*19.+dot(pos.xy,vec2(12.,17.));
    float gust=sin(swell.x*1.65+phase)+.36*sin(swell.x*3.1+phase*.6);
    return .013*min(1.25,swell.y)*gust;
  }`;
  const sunlight=`
  float sunlight(){
    return smoothstep(.0,.18,solar.z)*(1.-.56*weather.x);
  }`;
  const vertex=ground=>`#version 300 es
  precision highp float;
  layout(location=0) in vec4 pos;
  layout(location=1) in vec4 extra;
  ${districtHeightGLSL}
  uniform vec4 lens,basis,eye,swell;
  uniform float canopyLOD;
  ${visibility}
  uniform vec2 tileSpan;
  uniform mat2 frame;
  ${gust}
  ${ground?'const highp int kind=0;':'uniform highp int kind;'}
  out vec4 meta;
  out vec4 coord;
  out vec3 local;
  out float column;
  flat out vec4 facadeData;
  void main(){
    vec2 uv=pos.xy;
    vec2 terrainUV=uv;
    vec2 right=basis.xy,along=vec2(-right.y,right.x);
    vec2 offset=vec2(0.);
    float h=0.,treeGround=0.;
    meta=vec4(0.);coord=vec4(0.);column=0.;
    // Keep material seed and height bit-identical across the whole wall.
    // Perspective interpolation of the seed perturbs the window hash.
    facadeData=vec4(extra.zw,0.,-1.e6);
    if(kind==1){
      h=pos.z>0.?pos.z:-1.6;
      meta.xy=vec2(pos.w,extra.x);
      coord.zw=vec2(extra.y,h);
      if(extra.w<0.){
        // The slab, eaves and all attached parts move as a rigid unit.
        // Foundations still follow the DEM at their actual coordinates.
        highp int centre=int(-extra.w)-1;
        // Both buffered copies of a house share the exact seam.
        terrainUV=vec2(centre&4095,centre>>12)/4095.;
        facadeData.y=pos.z;
        if(extra.z<=-5.){
          // A complex hip shares a terrain anchor with every eave.
          // Course distance starts at each gutter. The upper band
          // suppresses the ridge roll on isolated hip tips.
          if(extra.y>=64.){coord.z-=64.;facadeData.y=1800.;}
        }else if(extra.z<=-3.){
          facadeData.y=extra.y;
          coord.z=dot(uv,vec2(-meta.y,meta.x))*tileSpan.x;
        }
      }
      // The end vertex gives the entire wall length. Fit whole bays to
      // that length while keeping physical metres for the masonry.
      if(extra.y<0.){
        // Perimeter distances on a flat cap, never on a wall or sloped
        // roof. Disabled edges stay outside the trim's influence.
        float packedEdge=-extra.y-1.;
        int mask=int(packedEdge)>>12;
        bvec3 activeEdge=notEqual(ivec3(mask)&ivec3(1,2,4),ivec3(0));
        vec3 side=vec3(equal(ivec3(gl_VertexID%3),ivec3(0,1,2)))*(packedEdge-float(mask<<12));
        vec3 edge=mix(vec3(50.),side,activeEdge);
        coord.zw=edge.xy;column=edge.z;
      }else if(extra.y>=1.55&&extra.z> -2.){
        float pitch=extra.z<0.?4.4:facadeData.y>47.&&extra.z>.27?1.67:2.52+1.23*fract(extra.z*13.);
        column=max(1.,round(extra.y/pitch));
      }
      if(extra.z>=0.)meta.w=facadeData.y/max(1.,floor(facadeData.y/(2.95+.64*fract(extra.z*7.))+.45));
    }else if(kind==3){
      h=pos.z;coord.zw=extra.xy;meta.x=extra.w;
      facadeData.x=pos.w;
    }else if(kind==2){
      float tall=pos.z;
      float sway=wind(pos);
      float species=pos.w<.72?floor(pos.w*(3./.72)):3.+floor((pos.w-.72)*(3./.28));
      float available;
      float alpha=tileAlpha(uv,uv+chunk.xy,available);
      if(alpha<.006||any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))){
        gl_Position=vec4(2.,2.,2.,1.);return;
      }
      facadeData=vec4(min(5.,species),pos.w,alpha,0.);
      treeGround=elevation(uv+chunk.xy);
      {
        // The last LOD keeps a raised centre above two fixed profiles.
        // Never rotate the transects or change their height with the lens.
        int slice=min(2,gl_VertexID/4);
        float a=43.89*pos.w+float(slice)*1.57079633;
        vec2 axis=vec2(cos(a),sin(a));
        vec2 side=vec2(-axis.y,axis.x);
        vec2 p=extra.xy-.5;
        // Contract the two upright slices into the crown as they fade.
        // Otherwise even a nearly transparent slice can occlude its cap.
        // Use the clearance at this root so a hillside stays in detail.
        float level=gl_VertexID==12?.99:.65;
        if(slice!=2){
          float blend=canopyLOD*smoothstep(400.,700.,eye.z-treeGround*eye.w);
          level=mix(extra.y,.65,blend);
          facadeData.z*=1.-blend;
        }
        offset=tall*(axis*p.x+(slice==2?side*p.y:vec2(0.))+vec2(.73,.41)*(sway*level*level));
        h=tall*(level-.015);
        meta.xyz=slice==2?vec3(0.,0.,1.):vec3(side,0.);
        coord.zw=extra.xy;
        if(slice==2)facadeData.x+=6.;
      }
    }
    coord.xy=uv;
    vec2 st=uv+chunk.xy;
    vec2 delta=frame*(st-eye.xy)+offset;
    // The camera height above the DEM is constant across the whole pass.
    float ground=kind==3?extra.z:kind==2?treeGround:elevation(terrainUV+chunk.xy);
    if(kind==1&&pos.z==0.&&eye.w>0.){
      // A straight footing between two high corners can bridge the low
      // diagonal of a terrain cell. Extend only ground-floor walls down
      // to the lowest post. The terrain depth clips the buried masonry.
      ivec2 i=ivec2(clamp(st*64.,0.,191.));
      float low=min(min(heightAt(i),heightAt(i+ivec2(1,0))),
                    min(heightAt(i+ivec2(0,1)),heightAt(i+1)));
      h-=max(0.,ground-low)*eye.w;
      coord.w=h;
    }
    float z=ground*eye.w+h-eye.z;
    if(kind==3)meta.z=z;
    if(kind==0){coord.zw=st-eye.xy;meta.xy=vec2(z,ground);}
    if(kind==1){
      // Roof fragments do not need the wall's storey pitch or view height.
      // Use those two channels for fixed metric UVs, not the camera scale.
      int corner=int(facadeData.y)>>11;
      facadeData.y-=float(corner<<11);
      if(extra.y<0.){
        meta=vec4(0.,0.,meta.xy);
      }else if(extra.z<=-2.||dot(meta.xy,meta.xy)<.2){
        vec2 origin=vec2(corner&1,corner>>1);
        meta.zw=(uv-origin)*(corner>=2?tileSpan.y:tileSpan.x);
      }else{
        meta.z=z;
        // Opposite sides of the house have different tenants. Quantize
        // once per face, before perspective interpolation can perturb it.
        facadeData.z=dot(round(meta.xy*7.),vec2(.73,11.31));
        // Each wall triangle ends at an eave. Keep the floor elevations
        // horizontal even where the bottom edge follows a sloping street.
        if(extra.w<0.)facadeData.w=z-h;
      }
    }
    float back=dot(delta,along);
    float w=-basis.w*back-basis.z*z;
    vec2 screen=vec2(dot(delta,right),-basis.z*back+basis.w*z);
    gl_Position=vec4(screen*lens.xy+lens.zw*w,w*.99999-.42,w);
    local=vec3(delta,w);
  }`;
  const fragment=ground=>`#version 300 es
  ${ground?'#define GROUND_GRID':''}
  precision highp float;
  uniform highp sampler2DArray paint;
  uniform highp sampler2DArray spectrum;
  uniform highp sampler2DArray street,roadAtlas,aggregate;
  uniform vec4 roadNear,roadFar;
  uniform highp sampler2DArray occlusion,foundations;
  uniform float shelter,crowns;
  uniform mat2 frame;
  ${visibility}
  uniform vec4 inset,shadowMap,solar;
  uniform float insetScale;
  uniform vec2 tileSpan;
  #define CITY_WATER
  uniform vec4 light,eye,banks;
  #ifndef GROUND_GRID
  uniform highp int kind;
  #endif
  in vec4 coord,meta;
  in vec3 local;
  in float column;
  flat in vec4 facadeData;
  out vec4 color;
  ${ground?waterGLSL:foliageGLSL}
  float hash(vec2 p){
    vec3 v=fract(p.xyx*vec3(.1231,.1177,.1001));v+=dot(v,v.zxy+33.33);
    return fract((v.x+v.y)*v.z);
  }
  float leafGroup(vec2 p){
    vec2 cell=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(cell),hash(cell+vec2(1.,0.)),f.x),
               mix(hash(cell+vec2(0.,1.)),hash(cell+1.),f.x),f.y)-.5;
  }
  #ifdef GROUND_GRID
  ${ground?wakeGLSL:''}
  uniform float coast;
  float marineAt(vec2 uv){
    vec4 c=textureLod(paint,vec3(uv,chunk.z),0.);
    return (1.-smoothstep(.0,.48,c.a))*smoothstep(.05,.25,c.b-c.r);
  }
  // The vector shore may be hundreds of metres from the coarser
  // geographic contour. Trace only the last few metres of its sea cutout.
  float bankDistance(vec2 uv,out vec2 inland){
    vec2 v=vec2(9./tileSpan.x,0.);
    inland=vec2(marineAt(uv-v)-marineAt(uv+v),marineAt(uv-v.yx)-marineAt(uv+v.yx));
    if(dot(inland,inland)<.04)return 10.;
    inland=normalize(inland);
    vec2 stepUV=inland/tileSpan.x;
    float lo=-9.,hi=9.,a=1.,b=0.;
    for(int i=0;i<4;i++){
      float m=(lo+hi)*.5;
      float sampleWater=marineAt(uv+stepUV*m);
      if(sampleWater>.5){lo=m;a=sampleWater;}
      else{hi=m;b=sampleWater;}
    }
    return mix(lo,hi,(a-.5)/max(.0001,a-b));
  }
  #else
  ${sunlight}
  ${roofPaletteGLSL}
  // Metres per pixel along each roof axis. A diagonal seam should not
  // disappear simply because the camera turned through 45 degrees.
  vec2 roofPixel(vec2 uv){
    vec2 dx=dFdx(uv),dy=dFdy(uv);
    return sqrt(dx*dx+dy*dy);
  }
  // Filter both sides of the wrap. Conserve the width of a subpixel rib,
  // then remove the periodic contrast before it aliases in flight.
  float roofLine(float phase,float radius,float width){
    float halfPixel=max(.001,.5*width);
    float d=abs(fract(phase+.5)-.5);
    return clamp((radius+halfPixel-d)/halfPixel*.5,0.,min(1.,radius/halfPixel))
           *(1.-smoothstep(.26,.55,width));
  }
  // Keep the same physical tile size, firing batches and weathering on
  // level spans, pitched faces and their lower-detail substitutes.
  vec3 roofCourses(vec3 material,float r,vec2 uv,vec2 fw,float visible){
    // Slate, standing-seam zinc, weathered clay and fired terracotta.
    // A zinc pan runs all the way to the gutter without horizontal joints.
    bool zinc=r>=.32&&r<.49;
    vec2 freq=zinc?vec2(1.86,0.):vec2(3.86,2.85);
    vec2 st=uv*freq;
    vec2 width=fw*freq;
    vec2 gain=1.-smoothstep(vec2(.19),vec2(.54),width);
    vec3 tile=material;
    if(zinc){
      tile*=1.+.48*roofLine(st.x+.041,.034,width.x)-.42*roofLine(st.x-.041,.046,width.x);
    }else{
      // The lower edge overlaps the preceding row. Slate has broken
      // joints, clay has a rounded roll continuous down the slope.
      bool slate=r<.32;
      if(slate)st.x+=.5*mod(floor(st.y),2.);
      float roll=smoothstep(.025,.31,abs(fract(st.x)-.29));
      if(!slate)st.y+=(.11*roll-.045)*gain.x;
      float joint=roofLine(st.x,slate?.028:.03,width.x);
      float bead=roofLine(st.y-.054,.041,width.y);
      float shadow=roofLine(st.y+.048,.057,width.y);
      float flute=slate?0.:(.66-roll)*gain.x;
      tile*=1.+.20*bead-.46*shadow+.33*flute-.25*joint*(slate?gain.y:.72);
    }
    // Groups of tiles share a firing batch. Blend between the bands
    // as a pixel grows wider than a course.
    float band=zinc?st.x:uv.y*.58;
    float bandPixel=zinc?width.x:fw.y*.58;
    float strip=hash(vec2(floor(band),r));
    float joint=abs(fract(band)-.5);
    tile*=1.+.14*(strip-.5)*(1.-smoothstep(.5-.28*bandPixel,.51,joint))
             *(1.-smoothstep(.29,.73,bandPixel));
    float wear=visible>0.?leafGroup(uv*vec2(.45,.17)+r*19.):0.;
    tile*=1.+(.163*wear+.17*(hash(floor(st))-.5)*gain.x*gain.y)*visible;
    return tile;
  }
  vec3 house(float seed,out vec3 emission){
    emission=vec3(0.);
    vec2 face=meta.xy;
    float h=facadeData.y;
    bool coatedSlope=seed<=-6.;
    if(coatedSlope||(seed> -2.&&dot(face,face)<.2)){
      vec2 uv=meta.zw;
      float surface=coatedSlope?-seed-4.:seed;
      if(coatedSlope)uv=vec2(dot(uv,normalize(vec2(-face.y,face.x))),coord.z);
      // Flat finishes follow the footprint's long axis. Use the surveyed
      // material when available and deterministic variation elsewhere.
      float variant=fract(surface*17.73);
      float finish=slabFinish(surface,variant);
      bool gravel=finish==3.,metal=finish==4.;
      vec3 roof=slabColor(surface,finish);
      vec2 fw=roofPixel(uv);
      float pixel=max(fw.x,fw.y);
      // Coping catches the sky above a dark, sheltered inner seam. Fade
      // both together once their combined width approaches a pixel.
      float edge=coatedSlope?coord.z:min(min(coord.z,coord.w),column);
      float aa=clamp(.5*fwidth(edge),.015,.52);
      float trim=1.-smoothstep(.245-aa,.245+aa,edge);
      float shelter=1.-smoothstep(.23,1.05,edge);
      float rim=(.67*trim-.40*shelter)*(1.-smoothstep(.29,1.54,pixel));
      if(surface>=5.){
        float r=fract(surface),visible=1.-smoothstep(.55,2.4,pixel);
        vec3 tile=roofCourses(roofFinish(r),r,uv,fw,visible);
        // Long, narrow courses merge well before the wider areas of
        // runoff and repairs. Use one basis across every cap triangle.
        float stain=visible>0.?leafGroup(uv*vec2(.21,.56)+r*77.):0.;
        return tile*mix(.88,.64+.42*max(0.,solar.z),sunlight())*(1.+rim+.22*visible*stain);
      }
      float relief=0.;
      if(pixel<4.){
        float stain=leafGroup(uv*vec2(.144,.31)+seed*13.);
        // Weathering spans the entire footprint. A triangle knows
        // only its own perimeter segments, so a wide distance-based
        // stain would expose its diagonals near a shared corner.
        relief=.18*stain*(1.-smoothstep(1.,4.,pixel));
        if(gravel){
          // Patches of aggregate, then clusters and individual stones.
          // Rotate the scales independently of the parapet.
          vec2 bed=mat2(.8,.6,-.6,.8)*uv+variant*41.;
          if(pixel<1.1)relief+=.16*leafGroup(bed*1.14)*(1.-smoothstep(.24,1.1,pixel));
          if(pixel<.32)relief+=.29*leafGroup(uv*4.2)*(1.-smoothstep(.07,.32,pixel));
          if(pixel<.11)relief+=.44*leafGroup(bed*13.)*(1.-smoothstep(.022,.11,pixel));
        }else{
          // Standing seams run the full length. Membrane rolls have
          // staggered end laps and occasionally a newer repair section.
          float frequency=metal?1.82:.84;
          float width=fw.y*frequency;
          float t=uv.y*frequency+variant;
          if(width<.66){
            float strip=hash(vec2(floor(t),seed));
            float lap=uv.x*.098+strip*5.;
            float batch=metal?strip:hash(vec2(floor(lap),floor(t))+seed);
            float gain=1.-smoothstep(.23,.66,width);
            relief+=(metal?.18:.135)*(batch-.5)*gain;
            relief-=(metal?.42:.31)*roofLine(t-.037,metal?.042:.032,width);
            relief+=(metal?.49:.19)*roofLine(t+.036,.032,width);
            if(!metal)relief-=.23*roofLine(lap,.005,fw.x*.098)*gain;
          }
          float streak=max(fw.x*.52,fw.y*3.7);
          if(streak<1.4)relief+=.135*leafGroup(uv*vec2(.52,3.7)+variant*81.)
                                    *(1.-smoothstep(.28,1.4,streak));
        }
        if(pixel<.053)relief+=(gravel?.51:.23)*leafGroup(uv*30.)*(1.-smoothstep(.009,.053,pixel));
      }
      float sun=solar.z;
      if(coatedSlope)sun=max(0.,dot(vec3(face,sqrt(max(0.,1.-dot(face,face)))),solar.xyz));
      return roof*(1.+relief+rim)*mix(.91,.70+.39*sun,sunlight());
    }
    if(seed<=-1.){
      float r=fract(-seed);
      float top=sqrt(max(0.,1.-dot(face,face)));
      float lit=mix(.88,.64+.42*max(0.,dot(vec3(face,top),solar.xyz)),sunlight());
      if(seed== -5.06){
        vec3 tile=mix(vec3(.29,.335,.37),vec3(.635,.321,.205),r);
        vec2 st=meta.zw;
        float rows=dot(st,face)*8.;
        float aa=fwidth(rows);
        float overlap=smoothstep(.72,.96,fract(rows))*(1.-smoothstep(.15,.55,aa));
        return tile*lit*(1.-.24*overlap);
      }
      if(seed<=-5.){
        bool level=dot(face,face)<.0064;
        // The fall distance starts at zero on every eave. Scale grooves
        // and overlapping courses in metres, independent of roof pitch.
        float invRise=inversesqrt(max(.001,dot(face,face)));
        float across=dot(meta.zw,vec2(-face.y,face.x))*invRise;
        // A rolled ridge sheds water above a narrow undercut. Both the
        // ridge and the darker eave survive when individual tiles average out.
        bool zinc=r>=.32&&r<.49;
        vec2 uv=level?meta.zw:vec2(across,coord.z),fw=roofPixel(uv);
        float run=max(0.,h-coord.w)*invRise;
        float pixel=max(fw.x,fw.y);
        float visible=1.-smoothstep(.55,2.4,pixel);
        vec3 material=roofFinish(r),tile=roofCourses(material,r,uv,fw,visible);
        if(level)return tile*lit;
        float cap=1.-smoothstep(.19-.46*pixel,.22+.46*pixel,run);
        float seam=1.-smoothstep(.24,.56+pixel,run);
        float gutter=1.-smoothstep(.0,.68+pixel*.48,coord.z);
        float wash=1.-smoothstep(.0,3.8,coord.z);
        tile*=1.-visible*(.34*seam+.36*gutter+.11*wash);
        // The ridge cap sits over the last course. Cover the grooves,
        // and run its short overlapping pieces along the ridge instead.
        float crown=1.28-.39*smoothstep(.01,.21,run);
        if(!zinc)crown-=.23*roofLine(across*2.35,.043,fw.x*2.35);
        return mix(tile,material*crown,cap*visible)*lit;
      }
      if(seed<=-3.){
        vec3 block=seed<=-4.?vec3(.31,.345,.38):mix(vec3(.58,.52,.45),vec3(.78,.736,.665),r);
        if(seed== -4.5&&top<.1){
          float slat=fract(coord.w*6.);
          float grille=(slat-.5)*(1.-smoothstep(.025,.11,fwidth(coord.w)));
          return lit*vec3(.405,.423,.425)*(.77+.47*grille+.37*smoothstep(h-.2,h,coord.w));
        }
        vec2 stone=top>.9?meta.zw:coord.zw;
        float grain=hash(floor(stone*13.))-.5;
        float edge=top>.9?0.:1.-smoothstep(.035,.105,h-coord.w);
        return lit*block*(.98+.07*grain+.11*edge);
      }
      if(seed<=-2.){
        float rib=abs(fract(coord.z/5.)-.5);
        vec3 tile=r<.5?vec3(.68,.62,.535):mix(vec3(.43,.225,.15),vec3(.63,.39,.265),r);
        return lit*(tile+vec3(.17)*smoothstep(.45,.49,rib)+.046*hash(floor(meta.zw*4.)));
      }
      // Two lancets and an oculus sit behind the same pointed stone arch.
      // Derive the reveal, bevel and joint shadows from the arch profile.
      vec2 bay=vec2(column,coord.w*.125);
      vec2 px=fwidth(bay),p=fract(bay)-.5;
      float aa=clamp(max(px.x,px.y)*.5,.005,.35);
      float x=abs(p.x);
      float arch=max(x-.296,max(-.304-p.y,p.y-.33+x*(.46+x*1.65)));
      float opening=1.-smoothstep(-aa,aa,arch);
      float rim=1.-smoothstep(.045-aa,.045+aa,abs(arch-.054));
      float mullion=abs(x-.137);
      float lance=max(mullion-.106,p.y-.118+mullion*(.55+5.*mullion));
      float oculus=length(vec2(x,2.*p.y-.37))-.092;
      float glass=(1.-smoothstep(-aa,aa,min(lance,oculus)))*opening;
      vec2 block=coord.zw*vec2(1.5,3.2);
      block.x+=.5*floor(block.y);
      float grain=(hash(floor(block))-.5)*(1.-smoothstep(.015,.065,aa));
      float course=smoothstep(.35,.44,p.y)*(1.-smoothstep(.435,.465,p.y));
      float pilaster=smoothstep(.36,.44,x);
      vec3 stone=mix(vec3(.54,.49,.43),vec3(.79,.73,.65),r);
      stone*=.91+.11*grain+.22*rim+.12*pilaster-.32*course+.18*step(.46,p.y);
      stone*=1.-.41*opening;
      vec3 leaded=mix(vec3(.048,.068,.084),vec3(.205,.27,.325),.5+p.y+grain*.36);
      float contact=.68+.32*smoothstep(0.,1.4,min(coord.w,h-coord.w));
      return lit*contact*mix(stone,leaded,glass);
    }
    vec2 wallUV=vec2(coord.z,facadeData.w> -1.e6?meta.z-facadeData.w:coord.w);
    bool tower=h>47.&&seed>.27;
    float style=fract(5.31*seed);
    bool ribbon=tower||(h>17.&&style>.91);
    vec3 stone=mix(vec3(.61,.495,.398),vec3(.915,.872,.792),seed);
    if(seed<.16)stone=mix(vec3(.47,.286,.22),vec3(.64,.42,.29),style);
    if(ribbon)stone=mix(vec3(.335,.39,.425),vec3(.66,.665,.64),seed);
    float unit=meta.w;
    vec2 p=vec2(column,wallUV.y/unit);
    vec2 pane=fract(p),edge=abs(pane-.5);
    // At a grazing angle a pixel can cover many bays but just one floor.
    // Average each axis separately and preserve mean light output at night.
    vec2 footprint=fwidth(p);
    vec2 detail=1.-smoothstep(vec2(.28),vec2(.94),footprint);
    float resolved=detail.x*detail.y;
    float random=hash(floor(p)+seed*52.+facadeData.z);
    float r=mix(.5,random,resolved);
    float ao=(.49+.51*smoothstep(0.,min(h,11.),wallUV.y))*
             (.73+.27*smoothstep(.03,.61,h-wallUV.y));
    vec2 limit=ribbon?vec2(.38+.082*style,.428-.115*style):vec2(.196+.16*style,.25+.098*fract(seed*11.));
    vec2 aa=clamp(footprint*.49,.008,.38);
    // Divide long elevations into groups of whole bays. The recess and
    // its pale return share the window filter, including at a grazing angle.
    float firstStorey=step(0.,p.y)*(1.-step(1.,p.y));
    // Exposed basement bays follow the same horizontal rows. Avoid
    // drawing shop doors partway up a steep embankment.
    firstStorey*=1.-smoothstep(.35,.65,abs(coord.w-wallUV.y)/unit);
    float shops=0.,shopLight=0.;
    if(!ribbon&&h>5.){
      float bays=3.+floor(4.*style);
      float section=floor(column/bays);
      float inset=step(.51,fract(section*.618+seed*3.));
      float distanceToJoint=abs(fract(column/bays+.5)-.5)*bays;
      float joint=1.-smoothstep(.055-aa.x,.055+aa.x,distanceToJoint);
      float reveal=1.-smoothstep(.08-aa.x,.21+aa.x,distanceToJoint);
      stone*=1.+detail.x*(.085-.17*inset+.185*joint-.135*(reveal-joint));
      // Shop windows and their darker stone base occupy just the first storey.
      shops=step(.52,fract(seed*23.))*firstStorey*detail.y;
      stone=mix(stone,stone.bgr*vec3(.58,.62,.65),shops);
      limit=mix(limit,vec2(.421,.365),shops);
    }
    // Extend only selected ground-floor bays down to the pavement. The
    // integral column index stays fixed as the camera moves past the wall.
    float entrance=step(1.,column)*step(2.6,h)*firstStorey
      *(1.-step(1.,mod(floor(column)+floor(4.*seed)+1.,6.)))*resolved;
    float drop=entrance*(.5-limit.y)*.5;
    edge.y=abs(pane.y-.5+drop);
    limit.y+=drop;
    // Recessed arches on some low-rise ground floors. Use a continuous
    // profile so the moulding follows the glass at oblique angles too.
    float arcade=(ribbon?0.:step(.46,fract(seed*7.)))*firstStorey*(1.-shops);
    float curve=clamp(edge.x/limit.x,0.,1.);
    edge.y+=arcade*smoothstep(.55,.72,pane.y)*.115*curve*curve;
    vec2 glass=mix(limit*2.,1.-smoothstep(limit-aa,limit+aa,edge),detail);
    // Storeys above the eye mirror the sky, while lower panes see street
    // and pavement. Keep a little vertical sky variation below the horizon.
    float invRange=inversesqrt(max(.01,dot(local.xy,local.xy)+meta.z*meta.z));
    float pitch=meta.z*invRange;
    float sky=smoothstep(-.18,.36,pitch+.1*(r-.5));
    vec3 paneTint=mix(vec3(.058,.067,.079),vec3(.39,.53,.642),.31*r+.41*sky+.28*wallUV.y/h);
    if(ribbon){
      // Grazing glass reflects a lighter sky. Vary low-frequency tint
      // across mullions without sampling another environment texture.
      float grazing=1.-clamp(-dot(face,coord.xy+chunk.xy-eye.xy)*light.w*invRange,0.,1.);
      vec3 skyGlass=mix(vec3(.55,.53,.445),vec3(.44,.686,.795),style);
      float panel=abs(fract(column*.073+seed)-.5);
      paneTint=mix(paneTint,skyGlass,.11+.27*panel+.42*grazing*grazing);
    }
    // The foundation extends below the DEM. Clip only that extension:
    // sill, trim, glass and emitted light share the same first-floor bay.
    float facade=step(0.,coord.w)*step(1.8,h);
    float window=glass.x*glass.y*facade;
    float roomLight=1.;
    vec3 reflection=vec3(0.);
    // A shadow along the upper and side reveals is visible well past the
    // range at which individual masonry joints can still be resolved.
    vec2 inset=limit-edge;
    float reveal=1.-smoothstep(.029-aa.y,.09+aa.y,min(inset.x,.5+limit.y-drop-pane.y));
    // Broad pilasters and shade below the eaves read at
    // roof height even when individual sills are already subpixel.
    float pier=smoothstep(.32,.49,edge.x)*detail.x;
    float cornice=(1.-smoothstep(.05,.94,h-wallUV.y))*detail.y;
    stone*=1.+(ribbon?.04:.115)*pier-.21*cornice;
    vec3 wall=mix(stone,paneTint*(1.-.49*resolved*reveal),window);
    float bar=1.-smoothstep(.014-aa.x,.014+aa.x,edge.x);
    float band=1.-smoothstep(.052-aa.y,.052+aa.y,abs(pane.y-.898));
    wall*=1.-(ribbon?.31:.21)*band*detail.y;
    vec2 wallPixel=fwidth(wallUV);
    if(local.z<142.){
      float nearWall=1.-smoothstep(77.,142.,local.z);
      float fine=nearWall*resolved*(1.-smoothstep(.05,.2,max(footprint.x,footprint.y)));
      float sill=pane.y-.5+limit.y+drop;
      if(!ribbon&&seed<.52){
        // Running bond with pale mortar, or larger dressed stone blocks
        // with recessed joints. Filter at the physical size of each course.
        bool brick=seed<.16;
        vec2 freq=brick?vec2(4.,12.5):vec2(1.25,2.7);
        vec2 block=wallUV*freq;
        block.x+=step(.5,fract(block.y*.5))*.5;
        vec2 width=max(vec2(.004),wallPixel*freq*.5);
        vec2 joint=.5-.005*freq;
        vec2 lines=smoothstep(joint-width,joint+width,abs(fract(block)-.5));
        float weight=(1.-smoothstep(.1,.45,max(width.x,width.y)))*(1.-window)*nearWall;
        wall+=((brick?.117:-.088)*max(lines.x,lines.y)+.061*(hash(floor(block))-.5))*weight;
      }else if(!ribbon){
        // Smooth render darkens where rain drains off the sill corners.
        float drip=1.-smoothstep(.018-aa.x,.068+aa.x,abs(inset.x));
        wall*=1.-.11*drip*(1.-smoothstep(.036,.235,abs(sill+.094)))*fine*(1.-window);
      }
      // Pale stone surround and a projecting sill.
      vec2 casing=smoothstep(-.046-aa,-.046+aa,inset);
      float rim=max(0.,casing.x*casing.y-glass.x*glass.y)*facade;
      float ledge=(1.-smoothstep(.024-aa.y,.024+aa.y,abs(sill+.026)))*casing.x*facade*(1.-entrance);
      wall+=(vec3(.19,.178,.155)*rim+vec3(.18)*ledge)*fine;
      float plinth=1.-smoothstep(.134-aa.y,.134+aa.y,p.y);
      wall*=1.-nearWall*.32*plinth*(1.-entrance);
      // Cast a soft shadow under the string course, then catch skylight
      // on its upper lip. Disappear before the band becomes subpixel.
      float course=1.-smoothstep(.024-aa.y,.024+aa.y,abs(pane.y-.90));
      float under=smoothstep(.78,.89,pane.y)*(1.-smoothstep(.88,.9,pane.y));
      float trim=(ribbon?0.:fine)*(1.-window);
      wall+=trim*(vec3(.18,.16,.135)*course-.34*under*wall);
      // Intersect a virtual room in facade coordinates. Only visible
      // nearby windows pay for parallax; no room meshes or image atlas.
      if(window*fine>.001){
        vec3 ray=normalize(vec3((coord.xy+chunk.xy-eye.xy)*light.w,meta.z));
        float incident=max(.001,-dot(ray.xy,face));
        // The vertex shader fits an integer number of bays to this wall.
        // Recover the fitted width from the two linear wall coordinates.
        float bay=max(.001,wallPixel.x/max(.000001,footprint.x));
        float depth=3.8+r*2.;
        vec3 dir=vec3(dot(ray.xy,vec2(-face.y,face.x)),ray.z,incident)
                 /vec3(bay,unit,depth);
        vec3 start=vec3(pane,0.);
        vec3 plane=(step(vec3(0.),dir)-start)/(dir+mix(vec3(-.00001),vec3(.00001),step(vec3(0.),dir)));
        vec3 hit=start+dir*min(plane.x,min(plane.y,plane.z));
        float rear=smoothstep(.95,1.,hit.z);
        float floorMask=1.-smoothstep(.0,.08,hit.y);
        float furniture=(1.-smoothstep(.24,.33,hit.y))*smoothstep(.5,.53,hit.z);
        roomLight=1.-fine*(.34*floorMask+.38*furniture+.2*(1.-rear));
        vec3 room=mix(vec3(.116,.097,.083),vec3(.35,.34,.30),hit.y)*(.63+.37*rear)*roomLight;
        if(shops>0.){
          // Display cases follow the interior wall intersection, not the
          // glass. Retain the warm mean colour when a shelf is subpixel.
          float shelf=hit.y*(2.5+floor(2.4*r))+.12;
          float blur=min(.49,aa.y*4.+aa.x*2.);
          float rail=1.-smoothstep(.059-blur,.059+blur,abs(fract(shelf)-.5));
          // Unwrap both returns in metres. Blending unrelated coordinates
          // across the back corners stretched the stock as the eye moved.
          float along=hit.x*bay+(2.*hit.x-1.)*(1.-hit.z)*depth;
          float place=along*(5.+floor(5.*r))/bay+r;
          float roll=hash(vec2(floor(place)+11.*floor(column),floor(shelf+.5))+seed*21.);
          float item=1.-smoothstep(.22-blur,.22+blur,abs(fract(place)-.5));
          item*=smoothstep(.33,.51,roll)*(1.-smoothstep(.12+.32*roll,.27+.32*roll,fract(shelf+.5)));
          vec3 timber=mix(vec3(.34,.17,.078),vec3(.32,.43,.39),style);
          vec3 display=mix(timber,vec3(.94,.78,.55)*(.48+.48*roll),item);
          display=mix(display,vec3(.103,.078,.051),rail);
          float panel=smoothstep(.04,.18,hit.y)*(1.-smoothstep(.76,.92,hit.y));
          float lit=shops*fine*panel*(1.-smoothstep(.09,.40,blur));
          room=mix(room,display,lit);
          shopLight=lit*(.35+.65*rear)*(1.-rail)*(.11+(.12+.24*r)*item);
        }
        // Fabric lies just behind the glass. Its edge moves with the
        // sight line and remains behind the mullions and reflected sky.
        float drape=abs(pane.x-.5+.13*clamp(dir.x/dir.z,-1.,1.));
        float curtain=(ribbon?0.:1.-shops)*smoothstep(.29,.64,r)
          *smoothstep(limit.x*(1.-.73*r)-aa.x,limit.x*(1.-.73*r)+aa.x,drape);
        vec3 cloth=mix(vec3(.70,.58,.41),vec3(.90,.84,.72),fract(r*19.));
        room=mix(room,cloth*(.65+.32*pane.y),curtain);
        roomLight*=1.-.67*curtain*fine;
        // Reflect the sky and its solar highlight in the vertical pane.
        // Broad reflections remain visible through the glazing at street level.
        vec3 reflected=reflect(ray,vec3(face,0.));
        float glint=pow(max(0.,dot(reflected,solar.xyz)),64.)*smoothstep(.0,.08,dot(face,solar.xy));
        vec3 environment=mix(vec3(.18,.175,.16),vec3(.52,.675,.79),sky);
        environment+=vec3(.94,.78,.56)*glint*sunlight();
        float fresnel=.22+.78*pow(1.-min(1.,incident),5.);
        // Skylight is reflected at the front pane, outside the dark
        // reveal. Only the transmitted room light receives wall shading.
        reflection=environment*fresnel*(.66+.34*sky)*fine;
        wall=mix(wall,room*(1.-fresnel),.72*window*fine);
        roomLight*=1.-.68*fine*fresnel;
      }
      // A transom, partially lowered blinds and solid door panels occlude
      // both the reflected light and the room lights after sunset.
      float transom=1.-smoothstep(.015-aa.y,.015+aa.y,abs(pane.y-.63));
      bar=max(bar,transom*fine);
      float blind=(1.-shops)*step(.73,r)*smoothstep(.78-(r-.73)*1.5-aa.y,.78-(r-.73)*1.5+aa.y,pane.y);
      float door=entrance*(1.-smoothstep(.57-aa.y,.57+aa.y,pane.y));
      wall=mix(wall,vec3(.57,.53,.44),window*blind*.8*fine);
      wall=mix(wall,mix(vec3(.21,.125,.075),vec3(.095,.185,.165),seed),door*window*fine);
      window*=1.-max(door,.74*blind)*fine;
      // Short fabric canopies over selected street-level bays. Keep
      // the opening and the light behind their shadows.
      if(!ribbon&&r>.61&&entrance>0.&&h>5.){
        float span=1.-smoothstep(limit.x+.056-aa.x,limit.x+.056+aa.x,edge.x);
        float hood=span*fine*smoothstep(.61,.86,r)*entrance;
        float shade=smoothstep(.30,.73,pane.y)*(1.-smoothstep(.72,.80,pane.y));
        float hem=(1.-smoothstep(.066-aa.y,.066+aa.y,abs(pane.y-.76)))*hood;
        vec3 canvas=mix(vec3(.17,.345,.296),vec3(.575,.222,.12),step(.51,style));
        wall=mix(wall*(1.-.48*shade*hood),canvas*clamp(1.+2.9*(pane.y-.76),.75,1.25),hem);
        window*=1.-hem;
      }
    }
    wall=mix(wall,ribbon?vec3(.18,.22,.25):vec3(.71,.67,.59),
             .84*window*bar*resolved*(1.-smoothstep(60.,210.,local.z)));
    if(shops>0.){
      float fascia=smoothstep(.83-aa.y,.86+aa.y,pane.y);
      float shop=fract(seed*11.7+floor(column/4.)*.618);
      vec3 enamel=mix(vec3(.106,.232,.228),vec3(.49,.154,.075),smoothstep(.28,.62,shop));
      enamel=mix(enamel,vec3(.20,.25,.35),smoothstep(.75,.86,shop));
      wall=mix(wall,enamel*(.67+.55*smoothstep(.867,.965,pane.y)),fascia*shops);
      window*=1.-fascia*shops;
    }
    // Warm direct illumination and a cool sky fill give shaded streets
    // depth even where the dynamic shadow tile has already faded.
    float direct=max(0.,dot(face,solar.xy));
    // Project the cornice onto the wall in metres. Only the direct
    // component disappears beneath the overhang, never the room lights.
    float overhang=ribbon?.09:.21+.17*style;
    float depth=clamp(overhang*solar.z/max(.08,direct),0.,1.8);
    float penumbra=.04+.48*wallPixel.y;
    direct*=mix(1.,smoothstep(depth-penumbra,depth+penumbra,h-wallUV.y),detail.y);
    vec3 fill=mix(vec3(.43,.50,.61),vec3(.69,.75,.83),ao);
    wall*=mix(vec3(.9),fill+vec3(.56,.48,.37)*direct,sunlight());
    float on=step(tower?.57:.65,random)*(1.-.63*bar);
    vec3 lamp=on*mix(vec3(1.,.59,.23),vec3(.91,.83,.62),fract(17.*random))*(.63+.34*fract(51.*random));
    emission=roomLight*window*mix(vec3(.955,.71,.425)*(tower?.33:.26),lamp,resolved);
    return wall*ao+(reflection+vec3(1.,.72,.42)*shopLight)*window*(1.-.84*bar*resolved);
  }
  vec3 tree(inout float opacity){
    float variation=facadeData.y;
    vec2 uv=coord.zw;
    if(variation<.5)uv.x=1.-uv.x;
    vec4 leaf=foliageSample(facadeData.x,uv);
    vec2 footprint=fwidth(uv);
    float distant=smoothstep(.02,.23,max(footprint.x,footprint.y));
    float edge=mix(.36,.14,distant);
    float aa=clamp(.42*fwidth(leaf.a),.045,.16);
    if(leaf.a<=max(.025,edge-aa))discard;
    opacity*=smoothstep(edge-aa,edge+aa,leaf.a);
    float incidence=abs(dot(meta.xyz,solar.xyz));
    vec3 tint=mix(vec3(.91,.96,1.),vec3(1.09,1.04,.91),variation);
    return leaf.rgb*tint*mix(.91,.70+.36*incidence,sunlight());
  }
  // Metric coordinates along/across the span keep the paint and timber
  // attached to the deck while the elevation layer comes into focus.
  vec3 bridge(inout float alpha){
    int part=int(facadeData.x);
    vec2 p=coord.zw,fw=max(vec2(.001),fwidth(p));
    float pixel=max(fw.x,fw.y),h=meta.x;
    vec3 point=vec3(coord.xy*tileSpan.x,meta.z);
    // Tile Y increases southwards. The map basis has the opposite
    // handedness to the screen basis used for the derivatives.
    vec3 n=normalize(cross(dFdy(point),dFdx(point)));
    vec3 steel=vec3(.135,.266,.29),base;
    float grain=(hash(floor(p*32.))-.5)*(1.-smoothstep(.025,.12,pixel));
    if(part==0){
      float board=floor(p.x*5.);
      float join=abs(fract(p.x*5.+.5)-.5)*.2;
      float gap=(1.-smoothstep(0.,.009+fw.x*.52,join))*(1.-smoothstep(.01,.08,fw.x));
      float streak=leafGroup(p*vec2(93.,2.))*(1.-smoothstep(.013,.07,fw.x));
      base=vec3(.58,.467,.34)*(.96+.15*(hash(vec2(board,1.))-.5)+.22*streak-.51*gap);
    }else if(part<=2){
      float w=abs(p.y),aa=min(.32,fw.y*.64);
      float stripe=1.-smoothstep(.067-aa,.067+aa,abs(w-(h-.24)));
      float broken=step(.49,fract(p.x*.15))*(1.-smoothstep(.6,2.,fw.x));
      stripe=max(stripe,broken*(1.-smoothstep(.077-aa,.077+aa,w)));
      base=mix(vec3(.302,.318,.327),vec3(.89,.872,.77),stripe);
      if(part==2){
        float rail=abs(abs(w-1.6)-.72);
        base=mix(base,vec3(.14,.15,.16),1.-smoothstep(.085-aa,.085+aa,rail));
        base=mix(base,vec3(.57,.61,.62),1.-smoothstep(.036-aa,.036+aa,rail));
      }
    }else if(part==3){
      base=vec3(.23,.248,.251)*(.68+.32*smoothstep(.04,.11,abs(fract(p.y*.73)-.5)));
    }else if(part==4){
      float stiff=1.-smoothstep(.02,.06+fw.x,abs(fract(p.x*.48)-.5));
      float flange=step(-.095,h);
      base=steel*(.77+.43*stiff+.62*flange);
    }else if(part==5){
      float post=abs(fract(p.x*.4+.5)-.5)*2.5;
      float bar=abs(fract(p.x*6.+.5)-.5)/6.;
      float thin=clamp(.5+(.011-bar)/fw.x,0.,1.);
      float uprights=clamp(.5+(.038-post)/fw.x,0.,1.);
      float rim=clamp(.5+(.023-abs(h-.157))/max(.001,fwidth(h)),0.,1.);
      // Below one pixel integrate the pickets over their pitch instead
      // of dropping them as the camera moves by a fraction of a metre.
      float metal=mix(thin,.132,smoothstep(.04,.15,fw.x))*step(.15,h);
      alpha*=max(rim,max(metal,mix(uprights,.03,smoothstep(.13,.96,fw.x))));
      base=steel*(.9+.38*uprights);
    }else if(part==6){
      base=vec3(.59,.411,.254);
    }else{
      float joint=abs(fract(p.x*.65)-.5);
      base=part==7?vec3(.63,.61,.556):vec3(.463,.446,.411);
      base*=.98-.19*(1.-smoothstep(.0,.018,joint))*(1.-smoothstep(.012,.14,fw.x));
    }
    float light=mix(.82+.15*n.z,.62+.18*n.z+.58*max(0.,dot(n,solar.xyz)),sunlight());
    return (base+.062*grain)*light;
  }
  #endif
  vec4 districtColor(vec3 rgb,vec3 emission,float a){
    if(a<.006)discard;
    float mist=1.-exp2(-max(0.,local.z-65.)*.00055);
    // Horizontal haze on the horizon is much denser than on the descent.
    float haze=mist*(.68+.26*weather.x)*(1.-.84*aerial);
    rgb*=1.-.22*aerial;
    return vec4(mix(rgb,vec3(.60,.715,.814),haze)*light.xyz+emission*solar.w*(1.-haze),a);
  }
  void main(){
    vec2 uv=coord.xy;
    // The ground grid ends exactly at the tile boundary. Preserve the
    // rasterizer's shared-edge ownership if interpolation rounds past it.
    #ifdef GROUND_GRID
    gl_FragDepth=gl_FragCoord.z;
    uv=clamp(uv,0.,1.);
    #else
    if(kind==2){
      float a=facadeData.z;
      vec3 rgb=tree(a);
      color=districtColor(rgb,vec3(0.),a);
      return;
    }
    if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))discard;
    #endif
    vec2 st=chunk.xy+uv;
    float available;
    float a=tileAlpha(uv,st,available);
    vec3 rgb;
    vec3 emission=vec3(0.);
    #ifdef GROUND_GRID
    {
      vec4 data=texture(paint,vec3(uv,chunk.z));
      float baseRed=data.r;
      // Ground rays at grazing angles can cross hundreds of metres in
      // just a few scanlines. Blend by footprint in each local raster,
      // keeping the source tile's own paint on both sides of a seam.
      if(roadFar.w>0.){
        vec2 farUV=(uv-roadFar.xy)*roadFar.z;
        vec2 nearUV=(uv-roadNear.xy)*roadNear.z;
        float mid=1.-smoothstep(.38,.495,max(abs(nearUV.x),abs(nearUV.y)));
        float farFade=1.-smoothstep(.38,.495,max(abs(farUV.x),abs(farUV.y)));
        float layer=roadNear.w;
        if(farFade>0.&&mid<1.)data=mix(data,textureLod(roadAtlas,vec3(farUV+.5,layer+1.),0.),farFade*roadFar.w);
        if(mid>0.)data=mix(data,textureLod(roadAtlas,vec3(nearUV+.5,layer),0.),mid*roadFar.w);
      }
      // The detail patch rasterizes a single source tile. Its transparent
      // gutter must never erase a neighboring road, park or river.
      float insetWeight=0.;
      if(inset.w>0.&&all(equal(floor(inset.xy),chunk.xy))){
        vec2 q=(st-inset.xy)*inset.z;
        float weight=(1.-smoothstep(.34,.495,max(abs(q.x),abs(q.y))*insetScale))*inset.w;
        weight*=smoothstep(0.,.003,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
        insetWeight=weight;
        if(weight>0.)data=mix(data,texture(street,vec3(q+.5,0.)),weight);
      }
      float coverage=min(1.,data.a*(255./128.));
      float lamp=max(0.,(data.a*255.-128.)/127.);
      vec2 dx=dFdx(coord.xy),dy=dFdy(coord.xy);
      vec2 footprint=abs(dx)+abs(dy);
      float tilePixel=max(footprint.x,footprint.y);
      float paintStep=fwidth(data.r);
      // The local DEM extends beyond the vector pack. Carry the river
      // over the boundary using the measured fill on its last texel row.
      // In the interior, keep elevated islands and all explicit roads.
      if(banks.x>=0.&&coverage<1.){
        float river=step(.16,data.b-data.r)*(1.-smoothstep(1.05,2.75,meta.y));
        vec4 reach=mix(vec4(1.),vec4(uv,1.-uv),step(.5,banks));
        vec2 dist=min(reach.xy,reach.zw);
        bool horizontal=dist.x<=dist.y;
        float gap=min(dist.x,dist.y);
        vec2 side=step(vec2(.5),uv);
        vec2 slot=mix(banks.xy,banks.zw,side);
        float layer=horizontal?slot.x:slot.y;
        river*=1.-smoothstep(.62,1.,gap);
        if(layer>0.&&gap<.04){
          vec2 boundary=horizontal?vec2(1.-side.x,uv.y):vec2(uv.x,1.-side.y);
          // Widen the footprint beyond the last measured row. Narrow
          // roads crossing a river should not continue as long sandbars.
          vec2 offset=(horizontal?vec2(0.,1.):vec2(1.,0.))*min(.007,gap*.67);
          float traced=0.;
          for(int k=-1;k<=1;k++){
            vec4 bank=textureLod(paint,vec3(boundary+float(k)*offset,layer-1.),0.);
            traced+=smoothstep(.094,.188,bank.b-bank.r)*min(1.,2.*bank.a);
          }
          river=mix(smoothstep(0.,2.,traced),river,smoothstep(0.,.04,gap));
        }
        float fill=(1.-coverage)*river;
        if(fill>0.){
          data.rgb=mix(data.rgb,vec3(57.,103.,121.)/255.,fill/(coverage+fill));
          coverage+=fill;
        }
      }
      // Zero alpha is a material mask. A measured harbour replaces the
      // lower-resolution world shoreline even while the sky is in flight.
      // Without any water data, never start the marine pass on an empty
      // inland tile. Unknown terrain keeps the atlas until the sky takes over.
      if(available<.006)discard;
      if(coast<0.&&coverage==0.&&data.b-data.r>=.29){
        if(coast< -1.){
          if(weather.w==0.)discard;
          a*=weather.w;
        }
        data.rgb=vec3(97.,115.,72.)/255.;
      }
      float blue=data.b-data.r;
      // Only water in the worker palette has a strong blue excess. Its
      // bank stroke, river fill and sea cutout have B-R of 48, 64 and 75.
      float wet=smoothstep(.094,.188,blue);
      float sea=smoothstep(.26,.29,blue);
      vec3 breaker=vec3(0.);
      float wash=0.,shallows=0.;
      Roller roller=stillRoller();
      // Only mapped sand can flood. Leave roads, piers and inland pools
      // alone, including those on a tile that also contains open sea.
      bool sand=abs(blue+56./255.)<.012&&abs(data.r-data.g-16./255.)<.009;
      bool edge=coverage<1.&&coverage>0.&&data.r>24./255.;
      if(coast>0.&&swell.y>0.&&tilePixel*tileSpan.x<2.5&&(sea>0.||sand||edge)){
        vec2 axis;
        float d=bankDistance(uv,axis);
        if(abs(d)<9.){
          float px=tilePixel*tileSpan.x;
          float weight=(1.-smoothstep(5.,9.,abs(d)))*(1.-smoothstep(.4,2.5,px));
          vec4 cycle=shoreCycle(uv);
          float grain=leafGroup(uv*round(tileSpan.x*.74)+swell.x*vec2(.24,-.17));
          // A pixel straddling a sand cutout retains only part of its
          // land colour. Recover the material before moving the wet edge.
          if(edge&&!sand){
            vec3 c=textureLod(paint,vec3(uv+axis*((d+2.)/tileSpan.x),chunk.z),0.).rgb;
            sand=abs(c.r-c.b-56./255.)<.012&&abs(c.r-c.g-16./255.)<.009;
          }
          float lace=leafGroup(uv*round(tileSpan.x*3.2)-swell.x*vec2(.52,.9));
          float foamPattern=smoothstep(-.31,.27,grain+.53*lace);
          if(sand){
            float front=d+3.4*cycle.y+.72*grain;
            float film=smoothstep(-.25-px,.5+px,front)*weight;
            data.rgb*=1.-.24*weight;
            wet=film;
            sea=film;
            wash=(.35*cycle.w+cycle.z)*weight*foamPattern*(1.-smoothstep(.2,2.,abs(front)));
          }else{
            float phase=fract(cycle.x+d*.083+.5)-.5;
            float lip=exp2(-62.*phase*phase);
            float impact=cycle.z*(1.-smoothstep(.0,3.8,d));
            shallows=weight*sea;
            wash=(impact+.56*lip*cycle.w)*(.32+1.04*foamPattern)*shallows;
            breaker=vec3(axis*(7.16*phase*lip),lip-.21)*(.23*cycle.w*shallows);
            if(d>0.&&shallows>.01&&textureSize(spectrum,0).z==4){
              vec3 eyeRay=vec3(coord.zw*light.w,meta.x);
              float reach=max(.001,length(eyeRay));
              // The city stencil spans only 9 m. Compress all dimensions
              // equally to fit that strip without displacing the quay.
              roller=traceSurf(spectrum,eyeRay/reach,reach*4.,px*4.,d*4.,axis,1.,cycle,shallows);
              roller.shift*=.25;
              wash=mix(wash,roller.foam*(.33+1.15*foamPattern),roller.amount);
            }
          }
        }
      }
      // Filter the *colour* between bank and water below. Both sides
      // occlude the atlas and retain the same stream and distance fades.
      a=mix(a,available,wet);
      rgb=data.rgb;
      if(wet>0.){
        vec3 point=vec3(coord.zw*light.w,meta.x);
        float distanceM=max(.001,length(point));
        vec3 ray=point/distanceM;
        float shallow=max(shallows,1.-smoothstep(.188,.251,blue));
        // Thirty full periods per tile. The same scale applies to both
        // horizontal distances and height, including the launch probes.
        float scale=128.*30.;
        float metres=tilePixel*light.w;
        float pixel=sqrt(tilePixel*min(tilePixel,min(length(dx),length(dy))))*scale;
        // The ratio survives filtering into a neutral pavement texel.
        // B-G over B-R is 39/64 in a pool, 18/64 in a river, 30/75 at sea.
        float still=smoothstep(.46,.54,(data.b-data.g)/max(.09,blue));
        float strength=min(1.3,swell.y)*(1.-still);
        float gain=mix(.19,1.,sea)*(1.-.72*shallow)*strength;
        float compression=0.,whitecap=0.,peak=0.;
        vec2 slope=vec2(0.);
        float shift=0.;
        if(gain>0.&&pixel<4.2&&textureSize(spectrum,0).z==4){
          vec2 bend=.055*sin(6.2831853*mat2(3.,-4.,2.,3.)*uv+swell.x*vec2(.13,-.09));
          float resolved=1.-smoothstep(.72,4.2,pixel);
          float lift=gain*resolved*smoothstep(.008,.047,-ray.z)*(1.-smoothstep(.72,2.4,pixel));
          vec4 band=swellHit(spectrum,uv*30.+bend,ray,distanceM*scale/light.w,lift,shift);
          vec2 pos=uv+ray.xy*(shift/scale);
          vec4 chop=windChop(spectrum,pos*240.+2.*bend.yx,band.yz,pixel);
          peak=crestHeight(band.x)*resolved;
          compression=clamp(.66*band.w+.49*peak+.31*chop.w,0.,1.)*resolved;
          slope=gain*resolved*((1.+.5*band.x)*band.yz+1.36*chop.yz);
          whitecap=smoothstep(.48,.95,compression*gain+.09*chop.w)*strength*sea;
        }
        if(gain>0.&&(pixel>.72||textureSize(spectrum,0).z!=4)){
          vec4 distant=waveField(st*56.,1./max(.00001,tilePixel*56.),mix(.11,.62,sea)*(1.-still));
          float blend=textureSize(spectrum,0).z==4?smoothstep(.72,4.2,pixel):1.;
          slope-=.34*distant.xy*blend;
          compression+=distant.w*blend;
        }
        float detail=1.-smoothstep(.28,3.8,metres);
        vec4 tap=waterImpact(st*light.w,metres);
        slope+=breaker.xy;
        shift-=breaker.z*scale/(light.w*max(.18,-ray.z));
        vec3 n=normalize(vec3(tap.xy*.45-slope,1.-.24*compression*gain));
        if(roller.amount>0.){
          shift=mix(shift,roller.shift*scale/light.w,roller.amount);
          n=normalize(mix(n,roller.normal-vec3(.24*slope,0.),roller.amount));
        }
        vec3 bounce=reflect(ray,n);
        vec3 tint=mix(rgb,vec3(.224,.404,.475),shallow*(1.-sea)*.82);
        vec3 body=mix(tint,vec3(.012,.139,.211),sand?.62:.39+.32*sea);
        if(still>0.&&detail>0.){
          // A sheltered pool reveals the stationary bed through a calm
          // film. Estimate shallow margins from the existing water mask.
          vec2 offset=vec2(2.4/tileSpan.x,0.);
          float dry=0.;
          for(int i=0;i<4;i++){
            vec3 c=textureLod(paint,vec3(uv+offset,chunk.z),0.).rgb;
            dry+=1.-smoothstep(.06,.18,c.b-c.r);
            offset=vec2(-offset.y,offset.x);
          }
          vec2 floorUV=uv*round(.58*tileSpan.x)+ray.xy*.56;
          float gravel=leafGroup(floorUV)*.12+leafGroup(floorUV*15.)*.046;
          vec3 bed=mix(vec3(.085,.225,.264),vec3(.26,.39,.33),min(1.,.43*dry));
          body=mix(body,bed+gravel,still*detail);
        }
        body*=.88+.34*(dot(n,solar.xyz)-solar.z);
        body+=vec3(.014,.157,.148)*(shallow*mix(.12,.62,sea)*(1.-still)+gain*(.56*peak+.42*compression));
        vec3 water=seaReflection(body,ray,n,bounce,solar.xyz,weather.x,smoothstep(.035,1.3,pixel));
        // Sample a reflected bank colour from the existing ground atlas.
        // Fade before the tile edge instead of repeating the opposite bank.
        if(bounce.z>0.&&bounce.z<.42&&detail>0.){
          vec2 bankUV=uv+bounce.xy*(6./(light.w*(.016+bounce.z)));
          vec2 margin=min(bankUV,1.-bankUV);
          float weight=smoothstep(.0,.018,min(margin.x,margin.y));
          vec4 bank=textureLod(paint,vec3(clamp(bankUV,0.,1.),chunk.z),0.);
          weight*=1.-smoothstep(.055,.175,bank.b-bank.r);
          weight*=smoothstep(.0,.08,bounce.z)*(1.-smoothstep(.10,.42,bounce.z));
          water=mix(water,bank.rgb*vec3(.56,.68,.77),weight*detail*min(1.,2.*bank.a)*.74);
        }
        water=mix(water*roller.shade,vec3(.81,.93,.95),min(.96,tap.z+(whitecap+wash)*swell.w));
        rgb=mix(rgb,water,wet);
        if(wet>.5){
          // Use the district projection's depth curve at the displaced
          // hit, so passing crests occlude the bottom of the launch.
          float depth=local.z*(1.+shift*light.w/(scale*distanceM));
          gl_FragDepth=.999995-.21/max(.21,depth);
          bounce.xy=frame*bounce.xy/light.w;
          if(still<.5)rgb=vesselWake(rgb,local.xy+frame*(ray.xy*(shift/scale)),metres,bounce);
        }
      }else{
        // Keep ground detail at the same metric scale across latitudes.
        float pitch=20.*round(tileSpan.x/20.);
        vec2 p=uv*pitch,fw=footprint*pitch;
        float pixel=tilePixel*pitch;
        // The 14–17 cm strokes are only two texels wide in the eye patch.
        // Recover coverage from the near-neutral road palette, filtering
        // the paint edge over a screen pixel as it recedes.
        float road=1.-smoothstep(.49,.61,baseRed);
        float base=mix(.394,.467,smoothstep(.41,.46,baseRed));
        if(road>0.&&data.r>base+.004&&data.r<.85&&local.z<32.&&insetWeight>0.){
          // Average four sub-texel positions before resolving the contour
          // so an oblique edge does not follow the source texel staircase.
          vec2 pos=(st-inset.xy)*inset.z+.5;
          vec2 stepUV=vec2(.48/1024.,.48/1024.);
          float tone=.25*(textureLod(street,vec3(pos-stepUV,0.),0.).r+
                            textureLod(street,vec3(pos+stepUV,0.),0.).r+
                            textureLod(street,vec3(pos+vec2(stepUV.x,-stepUV.y),0.),0.).r+
                            textureLod(street,vec3(pos+vec2(-stepUV.x,stepUV.y),0.),0.).r);
          float edge=min(.18,.044+paintStep*.7);
          float centre=mix(base,.82,.46);
          float stripe=mix(base,.82,smoothstep(centre-edge,centre+edge,tone));
          float neutral=1.-smoothstep(.012,.04,abs(data.r-data.g));
          float paintMask=smoothstep(.004,.033,data.r-base)*(1.-smoothstep(.82,.85,data.r));
          rgb+=(stripe-data.r)*paintMask*road*neutral*insetWeight*(1.-smoothstep(14.,32.,local.z));
        }
        float fine=0.,coarse=0.;
        if(pixel<.3)fine=leafGroup(p*5.)*(1.-smoothstep(.06,.3,pixel));
        if(pixel<3.)coarse=leafGroup(p*.45)*(1.-smoothstep(.7,3.,pixel));
        float wear=pixel<7.?leafGroup(p*.095)*(1.-smoothstep(2.,7.,pixel)):0.;
        float albedo=rgb.r;
        rgb*=1.+.12*fine+.096*coarse+.145*wear;
        // Broad sky return at grazing angles on compacted asphalt only.
        // Preserve the warmer kerb, centred stripes, grass and water.
        float chroma=max(abs(data.r-data.b),abs(data.r-data.g));
        float asphalt=(1.-smoothstep(.49,.62,albedo))*(1.-smoothstep(.02,.057,chroma));
        float grazing=1.-abs(meta.x)*inversesqrt(max(.01,dot(local.xy,local.xy)+meta.x*meta.x));
        rgb+=asphalt*(vec3(.087,.117,.144)*grazing*grazing-vec3(.046));
        if(local.z<61.){
          // Four overlapping sizes of aggregate, from a few millimetres
          // to worn patches. Rotate each band by a different angle. Whole
          // periods per 20 m keep the grain fixed across tile boundaries.
          float longest=sqrt(max(dot(dx,dx),dot(dy,dy)));
          float rho=pitch*max(.55*longest,sqrt(abs(dx.x*dy.y-dx.y*dy.x)));
          float textureMix=0.;
          if(rho<.12){
            vec2 g=p*.05;
            vec4 weight=1.-smoothstep(vec4(.35),vec4(1.08),rho*vec4(293.,83.,23.,9.));
            weight.yzw*=1.-.56*weight.xyz;
            if(weight.x>0.)textureMix+=.145*weight.x*(textureLod(aggregate,vec3(mat2(42.,18.,-18.,42.)*g,0.),0.).r-.5);
            if(weight.y>0.)textureMix+=.135*weight.y*(textureLod(aggregate,vec3(mat2(12.,-5.,5.,12.)*g,0.),0.).r-.5);
            if(weight.z>0.)textureMix+=.105*weight.z*(textureLod(aggregate,vec3(mat2(3.,2.,-2.,3.)*g,0.),0.).r-.5);
            textureMix+=.075*weight.w*(textureLod(aggregate,vec3(g.x+g.y,g.y-g.x,0.),0.).r-.5);
          }
          // Only mapped paving stones carry the warm R-G signature.
          // Concrete, quays, road paint and building footprints are
          // lighter than most streets but have no such joints.
          float paving=smoothstep(24.,28.,255.*(data.r-data.g));
          if(paving>0.&&pixel<.38){
            vec2 slab=p*vec2(1.26,2.4);slab.x+=.5*mod(floor(slab.y),2.);
            vec2 seam=abs(fract(slab)-.5);
            vec2 width=clamp(fw*vec2(.63,1.2),.004,.35);
            vec2 joint=smoothstep(vec2(.48)-width,vec2(.48)+width,seam);
            float grout=max(joint.x,joint.y)*(1.-smoothstep(.02,.12,pixel));
            float stone=(hash(floor(slab))-.5)*(1.-smoothstep(.12,.38,pixel));
            textureMix+=paving*(-.21*grout+.108*stone);
          }
          // Stipple natural soil, sand and turf independently of edge
          // wear on hard surfaces. Vary flecks in clusters rather than
          // repeating a single patch along an entire river bank.
          float soil=smoothstep(.085,.135,data.g-data.b);
          if(soil>0.&&pixel<.16){
            float grass=smoothstep(.0,.07,data.g-data.r);
            float fleck=leafGroup(mat2(12.,5.,-5.,12.)*p);
            float tufts=smoothstep(-.28,.27,coarse+.45*wear);
            float close=soil*(1.-smoothstep(.023,.16,pixel));
            textureMix+=close*(.33+.36*tufts)*fleck;
            rgb+=close*mix(vec3(.084,.045,.009),vec3(-.052,.085,-.067),grass)*(tufts-.5);
          }
          rgb+=textureMix*(1.-smoothstep(16.,61.,local.z));
        }
      }
      // End samples lie on the exact shared boundary. Unlike cast
      // shadows, this term also attenuates the skylight on cloudy days.
      // Preserve the registered canopy pattern after the 3D stand fades.
      // Keep the road paint and water visible through the gaps.
      if(crowns>0.&&wet<1.){
        vec2 point=uv+(.5-uv)/float(textureSize(foundations,0).x);
        float mask=texture(foundations,vec3(point,9.+chunk.z)).r;
        float soil=smoothstep(.03,.095,data.g-data.b);
        rgb=mix(rgb,vec3(.18,.31,.14)*(.82+.21*mask),mask*soil*(1.-wet)*crowns);
      }
      if(shelter>0.&&wet<1.){
        vec2 point=uv+(.5-uv)/float(textureSize(foundations,0).x);
        float contact=texture(foundations,vec3(point,chunk.z)).r;
        rgb*=1.-vec3(1.,.94,.83)*min(.40,.74*contact)*(1.-wet)*shelter;
      }
      if(shadowMap.w>0.){
        vec2 q=(st-shadowMap.xy)*shadowMap.z;
        float fade=1.-smoothstep(.40,.50,max(abs(q.x),abs(q.y)));
        float shade=texture(occlusion,vec3(q+.5,0.)).r*fade*shadowMap.w;
        rgb*=1.-vec3(.49,.435,.35)*shade;
      }
      emission=vec3(1.,.635,.26)*lamp*(.57+.39*lamp);
    }
    #else
    if(kind==1)rgb=house(facadeData.x,emission);
    else rgb=bridge(a);
    #endif
    color=districtColor(rgb,emission,a);
  }`;
  function layer(name,ground){
    const job=batch.begin(name,{...coverage,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
    job.shader(gl.VERTEX_SHADER,vertex(ground));
    job.shader(gl.FRAGMENT_SHADER,fragment(ground));
    return job.program;
  }
  const grid=layer('district-grid',true),mesh=layer('districts',false);
  // The lens test already sampled each trunk on its ground triangle.
  // A separate program keeps height fetches, facade varyings and branches
  // for unrelated materials out of the dense canopy pass.
  const stand=batch.begin('district-forest',{...coverage,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  stand.shader(gl.VERTEX_SHADER,`#version 300 es
  precision highp float;
  layout(location=0) in vec4 pos;
  layout(location=1) in vec4 extra;
  layout(location=3) in vec4 site;
  uniform vec4 lens,basis,swell,eye;
  uniform vec2 tile;
  uniform mat2 frame;
  out vec3 normal,leaf;
  flat out vec2 tint;
  ${treeShapeGLSL}
  ${gust}
  void main(){
    vec3 part=treeBranch(extra,sprig,pos.w,wind(pos),site.zw,normal);
    vec2 delta=frame*(pos.xy+tile-eye.xy)+pos.z*part.xy;
    float z=site.x+pos.z*part.z-eye.z;
    float back=dot(delta,vec2(-basis.y,basis.x));
    float w=-basis.w*back-basis.z*z;
    vec2 screen=vec2(dot(delta,basis.xy),-basis.z*back+basis.w*z);
    gl_Position=vec4(screen*lens.xy+lens.zw*w,w*.99999-.42,w);
    leaf=vec3(extra.w,sprig.w,w);
    tint=vec2(pos.w,site.y);
  }`);
  stand.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 light,weather,solar;
  uniform highp sampler2D foliage;
  in vec3 normal,leaf;
  flat in vec2 tint;
  out vec4 color;
  ${treeSurfaceGLSL}
  ${sunlight}
  void main(){
    vec3 rgb=treeSurface(leaf.xy,normal,solar.xyz,tint.x,sunlight());
    // Inside 230 m aerial is zero. Keep the same street haze as the grid.
    float haze=(1.-exp2(-max(0.,leaf.z-65.)*.00055))*(.68+.26*weather.x);
    color=vec4(mix(rgb,vec3(.60,.715,.814),haze)*light.xyz,tint.y);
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
    // Opaque branches may already be in the depth buffer.
    gl_Position=vec4(at,1.,1.);
  }`);
  air.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 weather,light,catalog;
  uniform vec4 cloudFlow,bankParams;
  uniform vec2 cloudLight;
  uniform highp sampler3D vaporNoise;
  ${cloudDeckGLSL}
  uniform sampler2D starMap;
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
    if(ray.z<=-.037)return vec3(.51,.586,.62)*light.rgb;
    float h=max(.0,ray.z);
    float blue=sqrt(h);
    vec3 sky=mix(vec3(.82,.89,.95),vec3(.066,.36,.71),min(1.,blue*1.35));
    if(catalog.z>0.){
      vec2 st=gl_FragCoord.xy*catalog.xy;
      vec4 stars=textureLod(starMap,vec2(st.x,1.-st.y),0.);
      sky=mix(sky*(1.-catalog.w),stars.rgb/max(vec3(.08),light.rgb),stars.a*catalog.z);
    }
    if(weather.x>.001&&bankParams.x>.00001){
      float top=bankParams.x,bottom=min(.00008,.2*top),span=top-bottom;
      float enter=0.,path=4.5*span;
      if(abs(ray.z)>1.e-7){
        vec2 bounds=(vec2(bottom,top)-bankParams.z)/ray.z;
        enter=max(0.,min(bounds.x,bounds.y));
        path=min(path,max(bounds.x,bounds.y)-enter);
      }else if(bankParams.z<=bottom||bankParams.z>=top)path=0.;
      if(path>0.&&enter<.032){
        float phase=fract(weather.z);
        vec2 radial=cloudFlow.xy/max(.000001,length(cloudFlow.xy));
        float c=max(.18,sqrt(max(0.,1.-dot(cloudFlow.xy,cloudFlow.xy))));
        vec2 travel=1.5707963*(vec2(radial.y,-radial.x)*cloudFlow.z/c+radial*cloudFlow.w*c);
        vec3 first=vec3(cloudFlow.xy,bankParams.z)+ray*enter;
        vec3 sunDir=normalize(vec3(cloudLight,weather.y));
        vec4 cloud=marchBank(first,ray,path,vec2(bottom,top),travel,phase,weather.x,
                            .33,sunDir,int(bankParams.w),bankParams.w<6.?-1.:bankParams.w>=18.?1.:0.,0.);
        float haze=1.-smoothstep(.003,.032,enter)*(1.-smoothstep(.01,.14,abs(ray.z)));
        sky=mix(sky,cloud.rgb+sky*cloud.a,haze*bankParams.y*smoothstep(.0,.16,weather.x));
      }
    }
    float sunset=1.-smoothstep(.0,.18,abs(weather.y));
    sky+=vec3(.33,.096,.022)*sunset*exp(-h*7.);
    // Above the highest bearing no terrain sample can affect the colour.
    float aa=clamp(catalog.y,.0006,.004);
    if(terrain.y>0.&&ray.z<terrain.y+aa){
      float az=terrain.x+atan(ray.x,-ray.y);
      float x=fract(az*.15915494309)*512.;
      int i=int(floor(x));
      float a=texelFetch(horizon,ivec3(i&511,0,0),0).r;
      float b=texelFetch(horizon,ivec3((i+1)&511,0,0),0).r;
      float rim=mix(a,b,fract(x));
      float rel=ray.z/max(.01,length(ray.xy));
      if(rel<rim+aa){
        // Azimuth alone stretches one noise sample vertically to the horizon.
        vec2 p=ray.xy*70.+rel*vec2(57.,-41.);
        float shade=.025*cloudNoise(p)+.01*cloudNoise(p*3.1);
        vec3 hill=mix(vec3(.415,.534,.575),vec3(.685,.775,.82),.25+.46*weather.x)+shade;
        hill=mix(hill,sky,.31+.29*smoothstep(.04,.31,rim));
        sky=mix(hill,sky,smoothstep(rim-aa,rim+aa,rel));
      }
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
    }else if(drift.w<0.){
      // Do not project the submerged part of a pier back over the bank.
      p+=max(0.,pos.z)*drift.xy;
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
  const props=streetProgram(gl,batch,{...coverage,depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  return {grid,mesh,stand:stand.program,sky:air.program,cast:cast.program,props};
}
// Four probes per DEM cell use the actual river paint. Exclude the
// transparent sea cutout, narrow roadside strokes and bridge decks.
function cityRiverCells(pixels,size){
  const cells=new Uint16Array(64*64),step=size/64,lo=Math.floor(step*.2),hi=step-1-lo;
  const wet=i=>pixels[i+3]>=120&&pixels[i+2]-pixels[i]>=46;
  let count=0;
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const i=4*((y*step+lo)*size+x*step+lo),d=4*(hi-lo);
    if(wet(i)+wet(i+d)+wet(i+size*d)+wet(i+size*d+d)>=2)cells[count++]=y*64+x;
  }
  if(count)return cells.slice(0,count);
}
// Find isolated returns before a single sample distorts four shared posts.
// Test the complete stitched ring, never a partial ring at a tile edge.
function cityOutliers(samples){
  const found=[];
  for(let y=1;y<191;y++)for(let x=1;x<191;x++){
    const i=192*y+x,h=samples[i];
    if(Math.abs(h-samples[i-1])<10||Math.abs(h-samples[i+1])<10)continue;
    let low=Infinity,high=-Infinity,sum=0;
    for(let j=i-192;j<=i+192;j+=192)for(let k=j-1;k<=j+1;k++){
      if(k===i)continue;
      const z=samples[k];
      low=Math.min(low,z);high=Math.max(high,z);sum+=z;
    }
    if(high-low<=4&&(h>=high+10||h<=low-10))found.push({x,y,z:sum/8});
  }
  return found;
}
function citySurfaceSamples(samples,outliers,tiles,left,top){
  if(!outliers.length)return samples;
  let fixed;
  for(const t of tiles.values()){
    const {roadCells,bridgeCells}=t.counts||{};
    if(!roadCells&&!t.riverCells)continue;
    for(const {x,y,z} of outliers){
      const u=x-64*(t.x-left),v=y-64*(t.y-top);
      if(u<0||u>=64||v<0||v>=64)continue;
      const cell=64*v+u,w=cell>>5,bit=1<<(cell&31);
      if(bridgeCells?.[w]&bit)continue;
      if(!(roadCells?.[w]&bit)&&!t.riverCells?.includes(cell))continue;
      fixed??=samples.slice();
      fixed[192*y+x]=z;
    }
  }
  return fixed||samples;
}
// A dry tile's new road mask can change a local outlier or the grade at
// a wet neighbour. Allow one cell for a shared post, two for the road
// cut and one for the shoulder. Include diagonal neighbours at the seams.
function cityRoadTerrain(tile,counts,tiles,left,top,outliers){
  if(!counts?.roadCells&&!counts?.bridgeCells)return false;
  for(const p of outliers){
    if((p.x>>6)===tile.x-left&&(p.y>>6)===tile.y-top)return true;
  }
  for(const bank of tiles.values()){
    const cells=bank.riverCells;
    if(!cells)continue;
    const dx=64*(bank.x-tile.x),dy=64*(bank.y-tile.y);
    if(Math.abs(dx)>64||Math.abs(dy)>64)continue;
    for(let i=0;i<cells.length;i++){
      const x=dx+(cells[i]&63),y=dy+(cells[i]>>6);
      if(x>=-4&&x<68&&y>=-4&&y<68)return true;
    }
  }
  return false;
}
function cityPostRow(nodes,surface,y){
  const a=192*Math.max(0,y-1),b=192*Math.min(191,y);
  let u=surface[a],v=surface[b];
  for(let x=0;x<193;x++){
    const i=Math.min(191,x),nextU=surface[a+i],nextV=surface[b+i];
    nodes[y*193+x]=.25*(u+nextU+v+nextV);
    u=nextU;v=nextV;
  }
}
function cityRiverWork(){
  const a=new Float32Array(194*194),b=new Float32Array(194*194);
  // After three propagation passes the channel is in a and the uncut
  // terrain in b. Create the views once, with the scratch planes.
  const count=193*193,posts=new Uint16Array(a.buffer,0,count);
  return {a,b,indices:new Uint16Array(192*192),posts,
    marks:new Uint8Array(a.buffer,posts.byteLength,count),original:b.subarray(0,count),base:null};
}
// As districts arrive, rebuild the banks from uncut ground. The river
// solver already preserves those posts in its scratch plane. Never reuse
// a surface corrected for a different set of roads or bridge joints.
function cityTerrainNodes(nodes,samples,outliers,tiles,left,top,work){
  const surface=citySurfaceSamples(samples,outliers,tiles,left,top);
  if(surface===samples&&work?.base)nodes.set(work.base);
  else for(let y=0;y<193;y++)cityPostRow(nodes,surface,y);
  for(const t of tiles.values()){
    if(!t.riverCells)continue;
    work??=cityRiverWork();
    const original=levelCityRivers(nodes,surface,tiles,left,top,work);
    work.base=surface===samples?original:null;
    break;
  }
  return work;
}
function extendCityRiver(src,dst,indices,n){
  for(let k=0;k<n;k++){
    const i=indices[k];
    dst[i]=Math.min(src[i],src[i-1],src[i+1],src[i-194],src[i+194]);
  }
}
// A 25 m terrain texel can mix the deck of a quay with the river below.
// Extend the channel floor through adjacent wet cells only. Limit the
// reach to three cells so separate basins and distant slopes stay local.
function levelCityRivers(nodes,samples,tiles,left,top,work){
  const stride=194;
  const {a,b,indices}=work;
  let n=0,roads=false;
  a.fill(Infinity);b.fill(Infinity);
  for(const t of tiles.values()){
    if(t.counts?.roadCells)roads=true;
    if(!t.riverCells)continue;
    const x0=64*(t.x-left),y0=64*(t.y-top);
    for(const cell of t.riverCells){
      const x=x0+(cell&63),y=y0+(cell>>6),i=(y+1)*stride+x+1;
      indices[n++]=i;
      a[i]=samples[y*192+x];
    }
  }
  // Reject isolated pits before extending elevations to the banks.
  for(let k=0;k<n;k++){
    const i=indices[k],near=Math.min(a[i-1],a[i+1],a[i-stride],a[i+stride]);
    b[i]=Math.max(a[i],near);
  }
  extendCityRiver(b,a,indices,n);
  extendCityRiver(a,b,indices,n);
  extendCityRiver(b,a,indices,n);
  if(roads)b.set(nodes);
  for(let k=0;k<n;k++){
    const i=indices[k],row=Math.floor(i/stride)-1,j=i-stride-1-row,z=a[i];
    indices[k]=j;
    nodes[j]=Math.min(nodes[j],z);
    nodes[j+1]=Math.min(nodes[j+1],z);
    nodes[j+193]=Math.min(nodes[j+193],z);
    nodes[j+194]=Math.min(nodes[j+194],z);
  }
  if(!roads||!n)return;
  // Every channel height has now been consumed, so it is safe to write
  // the grade indices and flags over that plane.
  gradeCityBanks(nodes,b,work.marks,tiles,left,top,indices,n,work.posts);
  return work.original;
}

// A diagonal road can run through triangles with one river post lowered
// by metres and the other two still high on a slope. Follow the actual
// cut on the shared terrain, without moving the river or a bridge joint.
function gradeCityBanks(nodes,original,marks,tiles,left,top,indices,n,posts){
  const road=1,bridge=2,water=4;
  marks.fill(0);
  function flag(j,bit){
    marks[j]|=bit;marks[j+1]|=bit;marks[j+193]|=bit;marks[j+194]|=bit;
  }
  function markTile(cells,origin,bit){
    if(!cells)return;
    for(let w=0;w<cells.length;w++){
      for(let bits=cells[w];bits;bits&=bits-1){
        const x=(w&1)*32+31-Math.clz32(bits&-bits);
        flag(origin+(w>>1)*193+x,bit);
      }
    }
  }
  for(const t of tiles.values()){
    const origin=64*((t.y-top)*193+t.x-left);
    markTile(t.counts?.roadCells,origin,road);
    markTile(t.counts?.bridgeCells,origin,bridge);
  }
  // Road and bridge masks from both sides of a seam must be complete
  // before wet posts are visited. The water bit deduplicates shared corners.
  let cuts=0;
  function wet(j){
    if(marks[j]===road&&nodes[j]<original[j])posts[cuts++]=j;
    marks[j]|=water;
  }
  for(let k=0;k<n;k++){
    const j=indices[k];
    wet(j);wet(j+1);wet(j+193);wet(j+194);
  }
  // Wet sources and dry destinations are disjoint. Both fit in the
  // same list, as each dry post is appended only on its first real drop.
  let end=cuts;
  for(let k=0;k<cuts;k++){
    const j=posts[k];
    const cut=original[j]-nodes[j];
    const x=j%193,y=Math.floor(j/193);
    for(let v=Math.max(0,y-2);v<=Math.min(192,y+2);v++){
      for(let u=Math.max(0,x-2);u<=Math.min(192,x+2);u++){
        const i=v*193+u;
        if(marks[i]!==road)continue;
        const dx=u-x,dy=v-y,d2=dx*dx+dy*dy;
        if(d2>2){
          if(d2>5)continue;
          // Require a connected road post between the two ends.
          const step=Math.abs(dx)===2?Math.sign(dx):193*Math.sign(dy);
          if(marks[j+step]!==road&&marks[i-step]!==road)continue;
        }
        // Allow one metre of rise on the first post and four on the
        // next. Never extrapolate more than twice the adjacent cut.
        const previous=nodes[i];
        nodes[i]=Math.min(previous,Math.max(original[i]-2*cut,nodes[j]+d2));
        if(previous===original[i]&&nodes[i]<previous)posts[end++]=i;
      }
    }
  }
  // Fade the new cut into the first unoccupied row of the hillside.
  // Read only edited road posts. The shoulder itself cannot propagate.
  for(let k=cuts;k<end;k++){
    const i=posts[k];
    const drop=original[i]-nodes[i];
    const x=i%193,y=Math.floor(i/193);
    for(let v=Math.max(0,y-1);v<=Math.min(192,y+1);v++){
      for(let u=Math.max(0,x-1);u<=Math.min(192,x+1);u++){
        const j=v*193+u;
        if(marks[j])continue;
        const weight=(u===x||v===y) ? .55 : .3;
        nodes[j]=Math.min(nodes[j],Math.max(original[j]-weight*drop,nodes[i]));
      }
    }
  }
}
function createDistricts(gl,main,sharedFleet,updateSea){
  const target=gl.TEXTURE_2D_ARRAY;
  const {materials,triangle}=mapEngines.get(gl);
  let paint,foundations,height,grid,program,pending=false,u,size,demBorn=0,visible=null,failed=false,relief,activeKey='',since;
  let street,patch,request,samples,lowest=0,highest=0;
  let roadAtlas,roadView,roadSize,aggregate;
  let canopyPages,canopyHoles;
  const pages=new Map();
  function releaseRoads(){
    if(roadAtlas)gl.deleteTexture(roadAtlas);
    pages.clear();roadAtlas=roadView=null;
  }
  function coversRoads(t,bands,target){
    return bands.every((b,i)=>Math.hypot(b.x-target[i].x,b.y-target[i].y)*t.span<b.width*.14);
  }
  // Two nested footprints per source, up to four tiles at a corner.
  // Keep the outside margin behind the eye so modest pans and turns
  // reuse both rasters. Clamp the focus inwards at the source boundary.
  function roadDetail(lens,list){
    roadSize=size===640?512:640;
    const desired=[];
    for(const [t] of list){
      const x=lens.x-t.x,y=lens.y-t.y;
      const distance=Math.hypot(x-clamp(x,0,1),y-clamp(y,0,1))*t.span;
      if(distance>500||lens.outside?.(t)>0)continue;
      desired.push({t,x,y,distance});
    }
    desired.sort((a,b)=>a.distance-b.distance);
    desired.length=Math.min(4,desired.length);
    roadView=desired;
    let started=false;
    for(const entry of desired){
      const {t,x,y}=entry;
      const previous=pages.get(t);
      const bands=entry.bands=[208,620].map(width=>{
        const step=width/(roadSize*t.span),margin=Math.min(.5,.38*width/t.span);
        const center=n=>Math.round(clamp(n,margin,1-margin)/step)*step;
        const ahead=width*.27*ease01(lens.vc/.8);
        return {x:center(x+lens.dx*ahead),y:center(y+lens.dy*ahead),width,size:roadSize};
      });
      if(started||previous&&coversRoads(t,bands,previous.bands))continue;
      started=stream.extend(t,bands);
    }
  }
  function uploadRoads({t,bands},rasters){
    // A turn can change the requested footprints while keeping the same
    // source tile in view. Do not upload a raster for the old direction.
    const targetView=roadView?.find(item=>item.t===t);
    if(!targetView||!coversRoads(t,bands,targetView.bands))return;
    const previous=pages.get(t);
    if(!previous&&pages.size===4){
      const victim=[...pages.keys()].find(tile=>!roadView.some(item=>item.t===tile));
      pages.delete(victim);
    }
    let slot=previous?.slot??0;
    if(!previous){
      let used=0;
      for(const page of pages.values())used|=1<<page.slot;
      while(used&(1<<slot))slot++;
    }
    roadAtlas??=arrayTexture(9,roadSize,8);
    gl.activeTexture(gl.TEXTURE9);gl.bindTexture(target,roadAtlas);
    for(let i=0;i<rasters.length;i++)
      gl.texSubImage3D(target,0,0,0,slot*2+i,roadSize,roadSize,1,gl.RGBA,gl.UNSIGNED_BYTE,rasters[i].pixels);
    pages.set(t,{slot,bands,born:previous?.born??performance.now(),opaque:rasters.every(b=>b.opaque)});
  }
  let riverWork,riverPending=false,gridLeft=0,gridTop=0,outliers=[],heightRevision=0;
  let caster,castU,mask,buffer,shadow,streetFleet,propProgram,objects,hall;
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
  const multiDraw=!!gl.getExtension?.('WEBGL_multi_draw');
  let starts=new Int32Array(0),counts=new Int32Array(0);
  function blocks(data,groups){
    if(!data.length)return;
    const g=new THREE.BufferGeometry(),vertices=new THREE.InterleavedBuffer(data,8).onUpload(releaseMapArray);
    g.setAttribute('pos',new THREE.InterleavedBufferAttribute(vertices,4,0));
    g.setAttribute('extra',new THREE.InterleavedBufferAttribute(vertices,4,4));
    g.setDrawRange(0,vertices.count);
    g.groups3D=groups;
    g.bytes=data.byteLength+(groups?.bounds.byteLength||0);
    return g;
  }
  // Include rotated crown corners and moving branches in the lens test.
  const treePad=.76;
  function trees(roots,span){
    if(!roots.length)return;
    const {zones,sorted:data}=treeZones(roots,span);
    const g=new THREE.InstancedBufferGeometry();
    // The worker plants in rows. Keep a tight box per run in dense groves,
    // using the actual roots (reservoir samples can be out of row order).
    const n=data.length/4,step=256;
    const bounds=n>=2*step?new Float32Array(Math.ceil(n/step)*5):null;
    let x0=1,y0=1,x1=0,y1=0,h=0;
    for(let i=0,j=0;i<data.length;j+=5){
      let a=1,b=1,c=0,d=0,tall=0;
      const end=Math.min(i+step*4,data.length);
      for(;i<end;i+=4){
        a=Math.min(a,data[i]);c=Math.max(c,data[i]);
        b=Math.min(b,data[i+1]);d=Math.max(d,data[i+1]);
        tall=Math.max(tall,data[i+2]);
      }
      if(bounds){
        bounds[j]=a;bounds[j+1]=b;bounds[j+2]=c;bounds[j+3]=d;bounds[j+4]=tall;
      }
      x0=Math.min(x0,a);x1=Math.max(x1,c);y0=Math.min(y0,b);y1=Math.max(y1,d);
      h=Math.max(h,tall);
    }
    g.zones=zones;
    g.treeBounds={x0,y0,x1,y1,h,pad:treePad*h};
    if(bounds){
      const roots=new THREE.InstancedInterleavedBuffer(data,4).onUpload(releaseMapArray);
      // Three reads the array type at attribute creation, before upload
      // releases the CPU copy. All offsets reference the same GPU buffer.
      const offsets=Array.from({length:bounds.length/5},(_,i)=>
        new THREE.InterleavedBufferAttribute(roots,4,i*step*4));
      g.setAttribute('pos',offsets[0]);
      g.groves={bounds,step,offsets};
      g.addEventListener('dispose',()=>g.groves.view?.dispose());
    }else g.setAttribute('pos',new THREE.InstancedBufferAttribute(data,4).onUpload(releaseMapArray));
    // Both shaders use the same corners under different attribute names.
    const corners=new THREE.Float32BufferAttribute([...Array(3).fill([0,0,1,0,0,1,1,1]).flat(),.5,.5],2);
    g.setAttribute('extra',corners);
    g.setAttribute('corner',corners);
    g.setIndex([0,1,2,2,1,3,4,5,6,6,5,7,8,9,12,9,11,12,11,10,12,10,8,12]);
    g.instanceCount=n;
    g.bytes=data.byteLength+corners.array.byteLength+g.index.array.byteLength+(bounds?.byteLength||0);
    return g;
  }
  // Only building footprints can take over the horizon automatically.
  // A road crossing open fields still needs the terrain on either side.
  function occupied(mesh){
    const cells=new Uint16Array(16);
    for(let i=0;i<mesh.length;i+=24){
      const x=mesh[i],y=mesh[i+1];
      if(x>=0&&x<1&&y>=0&&y<1)cells[y*16|0]|=1<<(x*16|0);
    }
    return cells;
  }
  function setBlocks(t,mesh,contact,groups){
    shadow=null;
    t.blocks?.dispose();
    t.blocks=blocks(mesh,groups);
    gl.activeTexture(gl.TEXTURE8);gl.bindTexture(target,foundations);
    gl.texSubImage3D(target,0,0,0,t.slot,size>>1,size>>1,1,gl.RED,gl.UNSIGNED_BYTE,contact);
  }
  const stream=cityStream((t,data)=>{
    // Nothing was visible behind a direct link's first frame. Fading a
    // ready mesh from zero would briefly expose the coarse world instead.
    t.atStartup=!activeKey;
    setBlocks(t,data.mesh,data.contact,data.groups);
    t.crowns=!!data.crowns;
    if(t.crowns)gl.texSubImage3D(target,0,0,0,9+t.slot,size>>1,size>>1,1,gl.RED,gl.UNSIGNED_BYTE,data.crowns);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,paint);
    gl.texSubImage3D(target,0,0,0,t.slot,size,size,1,gl.RGBA,gl.UNSIGNED_BYTE,data.pixels);
    t.route=data.route;
    t.decks=data.decks;
    if(t.decks){
      if(samples&&stream.demReady())riverPending=true;
      else setBridges(t);
    }
    t.props=data.props;
    t.water=data.counts?.water||t.dry?.includes(0);
    if(data.counts?.water){
      t.riverCells=cityRiverCells(data.pixels,size);
      if(t.riverCells)riverPending=true;
    }
    if(!riverPending&&cityRoadTerrain(t,data.counts,stream.tiles,gridLeft,gridTop,outliers))riverPending=true;
    t.occupied=occupied(data.mesh);
    t.trees=trees(data.trees,t.span);
  },t=>{shadow=null;pages.delete(t);t.blocks?.dispose();t.trees?.dispose();t.bridges?.dispose()},(pixels,readyAt)=>{
    samples??=new Float32Array(192*192);
    lowest=Infinity;highest=-Infinity;
    for(let i=0;i<samples.length;i++){
      const z=pixels[i*4]*256+pixels[i*4+1]+pixels[i*4+2]/256-32768;
      lowest=Math.min(lowest,z);highest=Math.max(highest,z);
      samples[i]=z;
    }
    // The sample array is refilled in place, including after a window shift.
    if(riverWork)riverWork.base=null;
    outliers=cityOutliers(samples);
    uploadTerrain(readyAt);
  },(position,{pixels,opaque,mesh,contact,groups,bands})=>{
    if(bands)return uploadRoads(position,bands);
    if(!request||request.x!==position.x||request.y!==position.y||request.width!==position.width)return;
    if(mesh)setBlocks(position.t,mesh,contact,groups);
    street??=arrayTexture(4,1024,1);
    gl.activeTexture(gl.TEXTURE4);gl.bindTexture(target,street);
    gl.texSubImage3D(target,0,0,0,0,1024,1024,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {x,y,span,width}=position;
    // At walking speed the next inset already overlaps sharp pavement.
    // Restarting the fade on every refocus blurs it for a quarter second.
    const overlap=patch&&Math.floor(x)===Math.floor(patch.x)&&Math.floor(y)===Math.floor(patch.y)&&
      Math.hypot(x-patch.x,y-patch.y)*span<Math.min(width,patch.width)*.34;
    const now=performance.now();
    patch={x,y,span,width,opaque,born:overlap?patch.born:now,
      expand:overlap&&width>patch.width?now:overlap?patch.expand:undefined};
  },()=>!!landing&&!visible);
  function setBridges(t){
    if(!t.decks)return;
    const x=t.x-gridLeft,y=t.y-gridTop;
    let rebuild=!t.bridges;
    for(const d of t.decks){
      const a=terrainRise(x+d.x,y+d.y);
      const b=terrainRise(x+d.x+d.dx*d.length/t.span,y+d.y+d.dy*d.length/t.span);
      if(d.a!==a||d.b!==b){d.a=a;d.b=b;rebuild=true}
    }
    if(!rebuild)return;
    const {vertices,indices}=cityBridgeMesh(t.decks,t.span);
    t.bridges?.dispose();
    const g=t.bridges=blocks(vertices);
    g.setIndex(new THREE.BufferAttribute(indices,1).onUpload(releaseMapArray));
    g.setDrawRange(0,indices.length);
    g.bytes+=indices.byteLength;
    shadow=null;
  }
  const crossing={};
  function uploadTerrain(readyAt){
    const nodes=relief||new Float32Array(193*193);
    riverWork=cityTerrainNodes(nodes,samples,outliers,stream.tiles,gridLeft,gridTop,riverWork);
    riverPending=false;
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(target,height);
    gl.texSubImage3D(target,0,0,0,0,193,193,1,gl.RED,gl.FLOAT,nodes);
    if(!relief)demBorn=activeKey?(readyAt??performance.now()):-Infinity;
    relief=nodes;
    heightRevision++;
    for(const t of stream.tiles.values())setBridges(t);
  }
  let skyProgram,skyU,meshProgram,meshU,standProgram,standU,disposed=false;
  async function prepare(){
    pending=true;
    try{
      const batch=createShaderBatch(gl),pair=cityProgram(gl,batch);
      const hulls=main?null:vesselProgram(gl,batch);
      await batch.ready();
      const p=pair.grid;
      if(gl.isContextLost())return;
      if(hulls)streetFleet=createFleet(gl,hulls);
      if(disposed){streetFleet?.release();for(const id of Object.values(pair))releaseMapProgram(gl,id);return}
      propProgram=pair.props;
      skyProgram=pair.sky;
      caster=pair.cast;
      if(caster)castU={tile:gl.getUniformLocation(caster,'tile'),drift:gl.getUniformLocation(caster,'drift')};
      if(skyProgram)skyU=Object.fromEntries(['lens','basis','weather','light','terrain','horizon','catalog','starMap','cloudFlow','bankParams','cloudLight','vaporNoise'].map(k=>[k,gl.getUniformLocation(skyProgram,k)]));
      const common=['heights','lens','frame','focus','basis','eye','chunk','neighbors','diagonals',
        'light','weather','solar','aerial','swell','tileSpan'];
      const uniforms=(pass,keys)=>Object.fromEntries(keys.map(k=>[k,gl.getUniformLocation(pass,k)]));
      u=uniforms(p,[...common,'paint','spectrum','street','inset','roadAtlas','roadNear','roadFar','aggregate','banks','coast','shadowMap','occlusion',
        'foundations','shelter','crowns','insetScale','waterOrigin','waterBend','waterPhase','waterTap','tracks[0]','curvature']);
      meshProgram=pair.mesh;
      meshU=uniforms(meshProgram,[...common,'kind','foliage','canopyLOD']);
      standProgram=pair.stand;
      standU=uniforms(standProgram,['lens','basis','frame','eye','light','weather','solar','swell','tile','foliage']);
      program=p;dirty=true;
    }catch(error){failed=true;stop();console.warn(error);dirty=true}
  }
  function allocate(){
    size=innerWidth<700||navigator.deviceMemory<=4?640:1024;
    // One bilinear 16 KiB noise tile for the entire district window.
    // Unit 10 holds weather in TEXTURE_2D, independent of the array binding.
    const grain=new Uint8Array(128*128);
    let seed=937;
    for(let i=0;i<grain.length;i++){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      grain[i]=seed>>>24;
    }
    aggregate=arrayTexture(10,128,1,gl.R8);
    for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(target,axis,gl.REPEAT);
    gl.texSubImage3D(target,0,0,0,0,128,128,1,gl.RED,gl.UNSIGNED_BYTE,grain);
    foundations=arrayTexture(8,size>>1,18,gl.R8);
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
  let skyline,profile,rim,peak=0;
  function releaseHorizon(){
    if(skyline){skyline.dispose();skyline=null}
    if(rim){gl.deleteTexture(rim);rim=profile=null}
  }
  function stop(){
    releaseHorizon();
    releaseRoads();
    objects?.dispose();objects=null;
    hall?.dispose();hall=null;
    activeKey='';visible=landing=null;revealAt=0;
    if(!paint)return;
    stream.reset();grid.dispose();gl.deleteTexture(foundations);gl.deleteTexture(paint);gl.deleteTexture(height);
    gl.deleteTexture(aggregate);aggregate=null;
    if(street)gl.deleteTexture(street);
    if(mask){gl.deleteFramebuffer(buffer);gl.deleteTexture(mask);mask=buffer=shadow=null}
    street=request=patch=grid=paint=foundations=height=relief=samples=null;
    riverWork=null;riverPending=false;outliers=[];crossing.deck=null;
  }
  const tileKey=(x,y)=>'14/'+((x+16384)%16384)+'/'+y;
  const windowKey=a=>a.left+'/'+a.top;
  const useOnline=o=>!!o.onlineCities&&typeof atlasAsset!=='function'&&/^https?:$/.test(location.protocol);
  const changingSource=o=>online!==useOnline(o)||typeof CityCatalog!=='undefined'&&CityCatalog.pending;
  let landing=null,revealAt=0,online=false;
  // A tile can finish while the camera is still far from its destination.
  // Start its transition only once both the tile and the view are ready.
  function tileOpacity(t,now){
    if(!t?.born||t.error)return 0;
    if(t.atStartup&&!revealAt)return 1;
    return ease01((now-Math.max(revealAt,t.born,demBorn))/330);
  }
  function localWindow({left,top}){
    for(let i=left;i<left+3;i++)for(let j=top;j<top+3;j++)
      if(CityGeo.available(i,j))return true;
    return false;
  }
  // A fixed neighbourhood of the eye overlaps both sides of tile seams.
  // Each occupied cell contributes its own smooth falloff in map space.
  function districtAmount(t,u,v){
    if(!t.counts.buildings)return 0;
    const gap=Math.max(0,Math.abs(u-.5)-.5,Math.abs(v-.5)-.5);
    if(gap>=.25)return 0;
    if(!t.occupied)return 0;
    const x=u*16-.5,y=v*16-.5;
    let weight=0;
    for(let j=Math.max(0,Math.ceil(y-3));j<16&&j<=y+3;j++){
      let row=t.occupied[j];
      while(row){
        const i=31-Math.clz32(row);
        row^=1<<i;
        weight+=ease01((9-(i-x)**2-(j-y)**2)/6);
        if(weight>=8)return 8;
      }
    }
    return weight;
  }
  // Inside a continuous mapped forest the district ground and skyline
  // can take over just as they do between buildings. Count actual roots
  // inside the walking radius, smoothly across zone and tile boundaries.
  function woodlandAmount(t,u,v){
    if(!t.trees||!t.crowns||!t.span)return 0;
    const r=96/t.span,r2=r*r;
    if(u< -r||u>1+r||v< -r||v>1+r)return 0;
    let count=0;
    for(const z of t.trees.zones){
      if(u<z.x0-r||u>z.x1+r||v<z.y0-r||v>z.y1+r)continue;
      const a=z.roots;
      for(let i=0;i<a.length;i+=4){
        const d2=(u-a[i])**2+(v-a[i+1])**2;
        if(d2>=r2)continue;
        count+=ease01((1-d2/r2)*1.5);
        if(count>=100)return 100;
      }
    }
    return count;
  }
  function landWeight(t,u,v){
    if(!t?.dry)return 1;
    // Keep the world water under mixed coastal views. The eye alone can
    // be on the last dry sample while a turn exposes the entire shoreline.
    // The two-sample gutter gives the same distance on both sides of a seam.
    const x=u*8+2,y=v*8+2;
    let shore=2;
    for(let j=Math.ceil(y-2);j<=y+2;j++){
      for(let i=Math.ceil(x-2);i<=x+2;i++){
        if(!t.dry[j*13+i])shore=Math.min(shore,Math.max(Math.abs(x-i),Math.abs(y-j)));
      }
    }
    return ease01((shore-1.25)/.75);
  }
  // Bound the farthest ground ray including terrain relief. A missing
  // strip behind a steep, narrow view should not reset its whole sky.
  function groundReach(v,a,row,drop=highest-lowest){
    const f=v.flight,lens=f.street,w=lens?.weight||0;
    const focus=f.D*f.scale*Math.min(innerWidth,innerHeight)*(1-w)+(lens?.focal||0)*w;
    if(!(focus>0))return Infinity;
    const y=f.y0*(1-w)+innerHeight*.5*w;
    const rx=Math.max(f.x0,innerWidth-f.x0)/focus;
    const ry=(row===undefined?Math.max(y,innerHeight-y):y-row*innerHeight)/focus;
    const s=lens?Math.sin(lens.tilt):v.s,c=lens?Math.cos(lens.tilt):v.c;
    const down=s-c*ry;
    if(!(down>0))return Infinity;
    const altitude=(lens?.height??f.alt*2e7)+drop;
    return altitude*Math.hypot(rx,c+s*ry)/(down*a.span);
  }
  function districtReach(D,sky,cosine,span,altitude){
    const reach=D*2.7+Math.max(90,(1150+sky*1100)*cosine);
    // At altitude the rectangular stream boundary fits in the lens.
    // Round off the whole layer there, including its buildings and roads.
    // Leave the long, low street sight lines unchanged.
    const rim=ease01((altitude-120)/390);
    return rim>0?Math.min(reach,1.16*span/Math.sqrt(rim)):reach;
  }
  // Invert the horizontal part of the actual lens, including the polar
  // projection's local east/south axes. At a shallow tilt every screen ray
  // travels forward. The shallowest forward component and the two outer
  // columns bound those rays in map space, regardless of the terrain height.
  function sight(v,a){
    const f=v.flight,lens=f.street,weight=lens?.weight||0;
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight)*(1-weight)+(lens?.focal||0)*weight;
    const vs=lens?Math.sin(lens.tilt):v.s,vc=lens?Math.cos(lens.tilt):v.c;
    const y0=f.y0*(1-weight)+innerHeight*.5*weight;
    const sin=Math.sin(v.a),cos=Math.cos(v.a);
    const [u,w,p,q]=a.m,det=u*q-w*p;
    const x=a.left+a.ox,y=a.top+a.oy;
    const dx=(p*cos-q*sin)/det,dy=(w*sin-u*cos)/det;
    const near=vc*focal+vs*(vs<0?y0:y0-innerHeight);
    let outside;
    if(near>0&&f.x0>0&&f.x0<innerWidth){
      // Distance in tile units along the most restrictive side of the
      // wedge. Subtract the tile half-width before testing the fade skirt.
      function edge(side,width){
        const rx=side*near*cos-width*sin,ry=-side*near*sin-width*cos;
        const i=u*rx+w*ry,j=p*rx+q*ry,n=Math.abs(i)+Math.abs(j);
        return (du,dv)=>-(du*i+dv*j)/n;
      }
      const west=edge(1,f.x0),east=edge(-1,innerWidth-f.x0),front=edge(0,1);
      outside=t=>{
        const du=t.x+.5-x,dv=t.y+.5-y;
        const margin=Math.max(front(du,dv),west(du,dv),east(du,dv))-.5;
        return margin*ease01(near/(focal*.14));
      };
    }
    const close=ease01((a.span*.93-f.D*2e7)/(a.span*.65));
    return {focal,vs,vc,y0,sin,cos,x,y,dx,dy,outside,close};
  }
  // Return only bottom rows completely hidden by opaque district ground.
  // Up to 700 m CityGeo.frame is a rotation times span. A disc in tile
  // space thus bounds every heading, including an off-axis camera.
  function coveredRows(v,o,scale,height){
    const f=v.flight,D=f.D*2e7;
    if(f.street||!o.districts||scale<=2100||D>700||!program||failed||!paint||landing||
       !visible||visible.offline||!stream.demReady()||!relief||riverPending||changingSource(o))return 0;
    // Unknown coastlines can expose the atlas through an inset. On a
    // surveyed tile even zero-alpha paint selects a material (land or
    // water) and the fragment keeps its full tile opacity.
    let insetCutout=patch&&!patch.opaque;
    for(const page of pages.values())if(!page.opaque)insetCutout=true;
    const a=CityGeo.frame(f);
    if(!a||activeKey!==windowKey(a))return 0;
    const altitude=f.alt*2e7;
    if(altitude>=549||altitude<1)return 0;
    if(altitude<10)for(const t of stream.tiles.values())if(t.decks)return 0;
    // The stream can replace a fallback DEM before this frame's draw.
    const source=cityReliefSource();
    for(const t of stream.tiles.values())if(t.relief&&t.reliefSource!==source)return 0;
    const {ox,oy,left,top,span}=a,now=performance.now();
    // Inside sqrt(.56) of the smallest draw range, the radial fade is zero.
    const focus=Math.hypot(a.x-left-ox,a.y-top-oy);
    let radius=Math.min(.74*districtReach(D,0,v.c,span,altitude)/span-focus,ox-.32,oy-.32,2.68-ox,2.68-oy);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      if(radius<=.005)return 0;
      const x=ox-i,y=oy-j;
      const gap=Math.max(Math.abs(x-.5),Math.abs(y-.5))-.5;
      if(gap>=radius+.32)continue;
      const t=stream.tiles.get(tileKey(left+i,top+j));
      const holes=t?.counts?.cutouts;
      if(tileOpacity(t,now)<1||!holes){
        radius=Math.min(radius,gap-.32);
        continue;
      }
      if(districtCoast(t)>=-1)continue;
      if(insetCutout)return 0;
      for(let k=0;k<16;k++){
        let bits=holes[k];
        if(!bits)continue;
        const dy=Math.max(0,Math.abs(y-(k+.5)/16)-.03125);
        if(dy>=radius)continue;
        while(bits){
          const col=31-Math.clz32(bits);
          bits^=1<<col;
          const dx=Math.max(0,Math.abs(x-(col+.5)/16)-.03125);
          radius=Math.min(radius,Math.sqrt(dx*dx+dy*dy));
        }
      }
    }
    // With clip Z = .99999*w - .42 the near plane is at w ~ .21 m.
    // Require even its most off-axis corner to lie within a metre and
    // one DEM cell. All contributing triangle nodes then fit in 5×5.
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight);
    const rx=Math.max(f.x0,innerWidth-f.x0)/focal,ry=Math.max(f.y0,innerHeight-f.y0)/focal;
    if(!(radius>.005&&.22*Math.hypot(1,rx,ry)<Math.min(1,span/64)))return 0;
    const cx=Math.round(ox*64),cy=Math.round(oy*64);
    let low=Infinity,high=-Infinity;
    for(let y=cy-2;y<=cy+2;y++)for(let x=cx-2;x<=cx+2;x++){
      const z=relief[y*193+x];
      low=Math.min(low,z);high=Math.max(high,z);
    }
    // The eye follows this same triangulated relief. A distant peak
    // cannot clip the eye, but a distant valley can lengthen the rays.
    const level=clamp(o.terrain*.01,0,1);
    if(altitude-(high-low)*level<1)return 0;
    const drop=(high-lowest)*level;
    // Pad the bilinear footprint. The two endpoints bound the projected
    // strip by convexity, even if the optical axis falls outside it.
    radius-=.005;
    if(!(groundReach(v,a,1,drop)<radius))return 0;
    if(groundReach(v,a,0,drop)<radius)return height;
    let lo=0,hi=1;
    for(let i=0;i<7;i++){
      const mid=(lo+hi)*.5;
      if(groundReach(v,a,mid,drop)<radius)hi=mid;else lo=mid;
    }
    return Math.floor((1-hi)*height);
  }
  // Both the regular descent and the explicit camera use the same local
  // horizon. Keep the world underneath until the eye and nearby streets
  // have faded in. A direct #view link has no underlying world renderer.
  function skyAmount(v,a,now,lens){
    const f=v.flight;
    if(!main)return f.street?.weight||0;
    if(!stream.demReady()||stream.tiles.size!==9)return 0;
    if(!f.street&&f.D*2e7>525)return 0;
    const x=a.left+a.ox,y=a.top+a.oy;
    const low=1-ease01(((f.street?.height??f.alt*2e7)-18)/28);
    let ready=ease01((now-demBorn)/330),near=0,dense=0,wood=0,reach;
    for(const t of stream.tiles.values()){
      // A stream slot is not evidence that its ground has been uploaded.
      // Allow for the fragment shader's .32-tile feather at a missing edge.
      const fade=tileOpacity(t,now);
      if(fade<1){
        reach??=groundReach(v,a);
        const gap=Math.max(Math.abs(x-t.x-.5),Math.abs(y-t.y-.5))-.5;
        lens??=sight(v,a);
        const margin=Math.max(gap-reach,lens.outside?.(t)??-Infinity);
        ready=Math.min(ready,Math.max(fade,ease01((margin-.32)/.16)));
        if(!ready)return 0;
        if(!fade)continue;
      }
      if(near>=8&&(f.street||dense===1))continue;
      if(low>0&&near<8&&wood<100)wood+=woodlandAmount(t,x-t.x,y-t.y);
      const w=districtAmount(t,x-t.x,y-t.y);
      near+=w;
      dense=Math.max(dense,Math.min(1,w/8)*ease01(Math.min((t.counts.buildings-1)/23,(t.counts.roads-1)/11)));
    }
    // A single farmstead can straddle four occupancy cells. Accumulate
    // neighbours across seams before deciding to replace the landscape.
    near=ease01((near-4)/4);
    const i=Math.floor(x),j=Math.floor(y);
    const ground=landWeight(stream.tiles.get(tileKey(i,j)),x-i,y-j);
    const canopy=low*ease01((wood-48)/52);
    near=Math.max(near,canopy);
    if(!near)return 0;
    // Wheel and pinch interpolate the lens even while the eye is still
    // under the same opaque canopy. Preserve the local horizon throughout
    // the measured stand, with the same shoreline and readiness checks.
    const extent=38+(clamp(.19*a.span,38,320)-38)*Math.max(dense,canopy);
    const blend=Math.max(72,.64*extent);
    const orbit=ease01((extent+blend-f.D*2e7)/blend);
    const horizon=f.street?Math.max(f.street.weight,low*orbit):orbit;
    return ground*near*ready*horizon;
  }
  function tileDistance(t,{x,y,span}){
    return Math.hypot(Math.max(0,Math.abs(t.x+.5-x)-.5),Math.max(0,Math.abs(t.y+.5-y)-.5))*span;
  }
  // The lens and shadow mask have independent bounds. Reuse the same
  // contiguous triangle ranges and fallback draw budget for both passes.
  function renderGroups(g,material,visibleGroup){
    const {bounds,step}=g.groups3D;
    let runs=0;
    if(starts.length<bounds.length/5){
      starts=new Int32Array(bounds.length/5);
      counts=new Int32Array(starts.length);
    }
    for(let i=0,j=0;i<bounds.length;i+=5,j+=step){
      if(!visibleGroup(bounds,i))continue;
      const n=Math.min(step,g.drawRange.count-j);
      if(runs&&starts[runs-1]+counts[runs-1]===j)counts[runs-1]+=n;
      else{
        starts[runs]=j;counts[runs++]=n;
      }
    }
    if(!multiDraw&&runs>8){
      // Three falls back to one draw per range. Keep the seven largest
      // occluded gaps; merge across smaller gaps in original triangle
      // order. A ninth visible facade used to submit the entire tile.
      let kept=1;
      for(let i=1;i<runs;i++){
        if(kept===8){
          let join=7,gap=starts[i]-starts[7]-counts[7];
          for(let j=0;j<7;j++){
            const d=starts[j+1]-starts[j]-counts[j];
            if(d<gap){join=j;gap=d}
          }
          if(join===7){counts[7]=starts[i]+counts[i]-starts[7];continue}
          counts[join]+=gap+counts[join+1];
          for(let j=join+1;j<7;j++){starts[j]=starts[j+1];counts[j]=counts[j+1]}
          kept--;
        }
        starts[kept]=starts[i];counts[kept++]=counts[i];
      }
      runs=kept;
    }
    if(runs===1&&counts[0]===g.drawRange.count)renderMapMesh(gl,g,material);
    else if(runs)renderMapBatch(gl,g,material,starts,counts,runs);
  }
  function shadowBlocks(g,material,tx,ty,half,sx,sy){
    if(!g.groups3D||half>=1)return renderMapMesh(gl,g,material);
    // Project the whole height interval onto the mask, including roofs
    // whose footprints and camera bounds both miss it. Allow for float
    // rounding in the caster vertex shader at shared tile edges.
    const edge=half+.000002;
    const x0=-edge-tx,x1=edge-tx,y0=-edge-ty,y1=edge-ty;
    const left=Math.min(0,sx),right=Math.max(0,sx),top=Math.min(0,sy),bottom=Math.max(0,sy);
    renderGroups(g,material,(b,i)=>{
      const h=b[i+4];
      return b[i]+left*h<=x1&&b[i+2]+right*h>=x0&&b[i+1]+top*h<=y1&&b[i+3]+bottom*h>=y0;
    });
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
       shadow.buildings===o.buildings&&Math.hypot(dx-shadow.dx,dy-shadow.dy)<.004){
      let current=true;
      for(const t of stream.tiles.values())if(t.shadowFade!=null&&Math.abs(t.shadowFade-t.treeFade)>.02)current=false;
      if(current)return shadow;
    }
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
      const fade=tileOpacity(t,now);
      if(fade<1)steady=false;
      if(o.buildings&&t.blocks&&gap<=Math.max(Math.abs(dx),Math.abs(dy))*t.counts.tallest/span){
        gl.uniform4f(castU.tile,tx,ty,1/half,fade);
        gl.uniform4f(castU.drift,dx/span,dy/span,1/span,0);
        shadowBlocks(t.blocks,material,tx,ty,half,dx/span,dy/span);
      }
      if(t.bridges&&gap<36/span){
        gl.uniform4f(castU.tile,tx,ty,1/half,fade);
        gl.uniform4f(castU.drift,dx/span,dy/span,1/span,-1);
        renderMapMesh(gl,t.bridges,material);
      }
      t.shadowFade=null;
      if((treeSlots & (1<<t.slot))&&gap<100/span){
        t.shadowFade=t.treeFade;
        gl.uniform4f(castU.tile,tx,ty,1/half,fade*.74*t.treeFade);
        gl.uniform4f(castU.drift,dx/span,dy/span,1/span,1);
        t.trees.setDrawRange(0,6);
        renderMapMesh(gl,t.trees,material);
        t.trees.setDrawRange(0,t.trees.index.count);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.useProgram(program);
    const view={cx,cy,half,dx,dy,treeSlots,buildings:o.buildings};
    shadow=steady?view:null;
    return view;
  }
  function updateWindow(anchor,lens,ahead){
    if(!paint)allocate();
    gridLeft=anchor.left;gridTop=anchor.top;
    stream.update({...anchor,size,ahead,online,lens});
  }
  function primeWindow(anchor,o){
    if(disposed||failed||gl.isContextLost()||!anchor)return false;
    if(paint&&anchor.left===gridLeft&&anchor.top===gridTop)return true;
    if(!CityGeo.available(anchor.left+1,anchor.top+1))return false;
    online=useOnline(o);
    updateWindow({...anchor,coast:CityCoast.ready},null,true);
    return true;
  }
  function prime(lat,lon,o){
    if(paint)return;
    const [tx,ty]=Carto.xy(lat,lon);
    primeWindow(CityGeo.frame({tx,ty,ex:tx,ey:ty,D:0}),o);
  }
  function setLanding({tx,ty},{left,top}){
    landing={tx,ty,left,top};
    revealAt=Infinity;visible=null;
  }
  function awaitingCenter(){
    if(!paint||disposed||failed||gl.isContextLost())return false;
    const tile=stream.tiles.get(tileKey(gridLeft+1,gridTop+1));
    return !!tile&&!tile.error&&(!program||!tile.born);
  }
  function draw(v,o,sky,scale,insertCanopy){
    const f=v.flight,D=f.D*2e7;
    const near=scale>2100&&D<6800;
    const enabled=useOnline(o);
    if(enabled!==online){stop();online=enabled}
    const waiting=typeof CityCatalog!=='undefined'&&CityCatalog.pending;
    // A fast descent crosses the last few kilometres in a second. Decode
    // the bundled destination in the existing worker while still aloft.
    // Do not render the destination while it is still outside the camera.
    const regional=scale>800&&D<22000;
    // A wide screen can clear a 70 km hop without ever leaving the
    // regional range. Use an idle window immediately on these flights.
    // Keep an already visible district until the camera has left it.
    const destination=o.moving&&o.approach?.D*2e7<22000?o.approach:null;
    const prefetched=waiting&&!activeKey&&landing;
    // Catalogue waits and same-window redirects can skip updateWindow.
    // Publish the latest partial grid before the landing key can change.
    if(landing&&o.districts&&(destination||regional))stream.flush();
    if(waiting){
      // The bundled tile registry is independent of the place index.
      // Only redirect a hidden prefetch. Keep a linked or visible district
      // intact and let the stream retain overlapping tiles on a new approach.
      const redirect=prefetched&&destination&&
        (prefetched.tx!==destination.tx||prefetched.ty!==destination.ty);
      if(destination&&o.districts&&(!paint||redirect)){
        const target=CityGeo.frame(destination);
        if(primeWindow(target,o))setLanding(destination,target);
        else if(paint)stop();
        return;
      }
      if(!paint)return;
    }
    const remote=destination&&(!paint||landing)&&Math.hypot(f.tx-destination.tx,f.ty-destination.ty)*2e7>6000;
    const ahead=destination&&(!regional||remote);
    let anchor=o.districts&&(regional||ahead)&&CityGeo.frame(ahead?destination:f);
    if(!anchor||failed){stop();return}
    // After a long leap the focus can still be several tile rows short
    // when the camera first drops below 22 km. Retain the destination
    // queue while closing. Only shift the local origin, never the eye.
    if(!ahead&&landing){
      if(!destination||destination.tx!==landing.tx||destination.ty!==landing.ty||
        D<=2240||windowKey(anchor)===activeKey)landing=null;
      else{
        const dx=anchor.left-landing.left,dy=anchor.top-landing.top;
        const gap=Math.max(Math.abs(dx),Math.abs(dy));
        if(gap>2&&D>11000){visible=null;return}
        if(gap>2||gap>1&&D<=6400)landing=null;
        else anchor={...anchor,left:landing.left,top:landing.top,ox:anchor.ox+dx,oy:anchor.oy+dy};
      }
    }
    const {x,y,left,top,ox,oy,m,lat,lon,span}=anchor;
    // A slow place search index must not hide an already measured window.
    // Do not start a different window until infill has its city outlines.
    if(waiting&&(ahead||left!==gridLeft||top!==gridTop)){
      // An interrupted flight may leave the hidden window out of view.
      if(prefetched&&!landing)stop();
      else visible=null;
      return;
    }
    const now=performance.now(),id=windowKey(anchor);
    const local=CityGeo.available(left+1,top+1);
    const dry=online&&near&&(typeof CityCatalog==='undefined'||!CityCatalog.dry||CityCatalog.dry(lat,lon));
    const available=local||dry||(id===activeKey?!visible?.offline:localWindow(anchor));
    if((ahead||!near)&&!available){stop();return}
    // A neighbouring district remains in the lens when its centre
    // crosses onto an empty sea tile. Use one curve for the whole grid.
    const amount=ease01(Math.log(22000/Math.max(2240,D))/Math.log(22000/2240));
    if(main&&!available){
      if(id!==activeKey){stop();activeKey=id}
      visible={...anchor,D,amount,level:0,offline:true};
      return;
    }
    if(!pending)prepare();
    // Load the tower alongside the Prague tile, before its buildings
    // start to fade in. Do not wait for the first street-level draw.
    if(o.buildings&&left<=8848&&left+3>8848&&top<=5550&&top+3>5550){
      hall??=TownHall.create(gl);
    }else if(hall){hall.dispose();hall=null}
    if(id!==activeKey){
      releaseHorizon();
      landing=null;
      if(visible?.offline)visible=null;
      activeKey=id;since=visible||local||ahead?now-115:now;
      // Rebase the existing world-space inset when its tile survives
      // the window shift. Crossing a seam need not clear sharp paint.
      if(patch&&(patch.x<left||patch.x>=left+3||patch.y<top||patch.y>=top+3)){
        gl.deleteTexture(street);patch=street=null;
      }
      request=patch;
    }
    if(now-since<115){
      requestAnimationFrame(()=>{dirty=true});
      return;
    }
    const lens=ahead?null:sight(v,anchor);
    if(!waiting)updateWindow(anchor,lens,!!ahead);
    if(riverPending&&samples&&stream.demReady())uploadTerrain();
    if(ahead){
      setLanding(destination,anchor);return;
    }
    // The texture may still hold samples from the previous window.
    // Keep the landscape until geometry and its grid share an origin.
    if(!stream.demReady()){visible=null;return}
    if(!program)return; // The compiler and tile worker can overlap.
    visible={...anchor,D,amount};
    if(!amount)return;
    if(revealAt===Infinity){revealAt=now;shadow=null}
    // Keep a single 4 MiB street inset, reusing the source tile. A dead band
    // avoids a re-raster on every camera nudge or change in view direction.
    // At full lens weight D stays near 25 m even in a high camera shot.
    // Widen the sharp region with eye height, using the same continuous
    // falloff on both rasters at the switch (up 6.25 m, down 4.17 m).
    const {sin,cos,focal,vs,vc,y0}=lens;
    const lensPose=f.street,weight=lensPose?.weight||0;
    // At 4° tilt a 32 m eye is 459 m from the orbit target. Use actual
    // clearance for the street handoff rather than dropping the patch
    // as the target moves away along the horizon.
    const altitude=lensPose?.height??f.alt*2e7;
    const shallow=ease01((vc-.82)/.16);
    const patchDistance=D+(Math.min(D,altitude*3)-D)*shallow;
    const insetReach=lensPose?D+(12*lensPose.height-D)*weight:D;
    const extent=88+106*ease01((insetReach-75)/42);
    if(patchDistance<245){
      // Resolve 14 cm lane paint with the same texture budget. Hysteresis
      // prevents repeated raster jobs while zooming at the boundary.
      const width=insetReach<(request?.width===88?75:50)?88:194;
      // Keep the eye on the sharp plateau when walking. Above a road,
      // move past the invisible foreground towards the first ground rays.
      const forward=Math.min(width,extent)*(.245+.19*shallow*ease01((altitude-8)/24))*ease01(vc/.72);
      const step=width/(1024*span);
      function snap(t){
        const tile=Math.floor(t);
        // The shader uses floor on a float32 coordinate in [0,3].
        return tile+Math.min(Math.round((t-tile)/step)*step,1-1.e-6);
      }
      const px=snap(lens.x+lens.dx*forward),py=snap(lens.y+lens.dy*forward);
      if(request?.width!==width||Math.floor(request.x)!==Math.floor(px)||Math.floor(request.y)!==Math.floor(py)||
         Math.hypot(request.x-px,request.y-py)*span>extent*.24){
        if(stream.refine(px,py,width))request={x:px,y:py,width};
      }
    }else if(patchDistance>390){
      if(street)gl.deleteTexture(street);
      releaseRoads();
      street=patch=request=null;
    }
    // Fade materials via tileOpacity. Never animate the elevation itself.
    const level=clamp(o.terrain*.01,0,1);
    visible.level=level;
    const sun=o.shading?districtLight(sky.sun,lat*RAD,lon):{east:-.38,south:-.54,alt:.75};
    const {east,south,alt}=sun,b=o.brightness*.01;
    const day=o.shading?ease01(.5+.5*alt/twilightWidth):1;
    const flux=day<1&&o.moon?moonFlux(sky,o):0;
    const lunar=flux>0?districtLight(sky.moon,lat*RAD,lon):null;
    const fill=lunar?.alt>0?flux*(1-day)*Math.sqrt(lunar.alt)*ease01(.5+.5*lunar.alt/twilightWidth):0;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(target,paint);gl.uniform1i(u.paint,2);
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(target,height);
    gl.activeTexture(gl.TEXTURE4);gl.bindTexture(target,street||height);gl.uniform1i(u.street,4);
    gl.activeTexture(gl.TEXTURE9);gl.bindTexture(target,roadAtlas||height);gl.uniform1i(u.roadAtlas,9);
    gl.activeTexture(gl.TEXTURE10);gl.bindTexture(target,aggregate);gl.uniform1i(u.aggregate,10);
    if(patch){
      const grow=patch.expand===undefined?1:ease01((now-patch.expand)/160);
      gl.uniform1f(u.insetScale,Math.max(1,patch.width/(88+(extent-88)*grow)));
      gl.uniform4f(u.inset,patch.x-left,patch.y-top,patch.span/patch.width,ease01((now-patch.born)/230)*ease01((345-patchDistance)/134));
    }
    else gl.uniform4f(u.inset,0,0,0,0);
    const fadeSky=skyAmount(v,anchor,now,lens);
    const observer=lensPose||fadeSky?CityGeo.geo(left+ox,top+oy):null;
    visible.weather=observer?meteo.cloudAt(...observer,time):null;
    if(!lensPose&&(skyline||rim))releaseHorizon();
    const cover=o.clouds?(o.clouds+fadeSky*((visible.weather?.cloud??o.clouds)-o.clouds))/100:0;
    const bounce=fill*(1-.56*cover);
    function expose(loc){
      gl.uniform4f(loc.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*y0/innerHeight);
      gl.uniform4f(loc.basis,cos,-sin,vs,vc);
      gl.uniform4f(loc.weather,cover,o.shading?alt:1,(o.airtime||0)/2400,fadeSky);
      gl.uniform4f(loc.light,b*(.183+.817*day+.064*bounce),b*(.245+.755*day+.10*bounce),
        b*(.365+.635*day+.15*bounce),span);
    }
    const night=b*(1-day)*(o.lights??100)*.01;
    if(u.waterTap)setWaterTap(gl,u.waterTap,o,'city',left,top,span);
    if(u.waterOrigin&&u.waterKey!==id){
      setWaterOrigin(gl,u,(left-8192)*56,(top-8192)*56);
      u.waterKey=id;
    }
    // The local horizon depends on clearance. A mountain street can
    // sit kilometres above sea level with the eye just above its paving.
    const ground=rise(ox,oy);
    if(altitude>=10)crossing.deck=null;
    visible.deckLift=altitude<10?cityBridgeLift(crossing,stream.tiles,lens,altitude,level,ground):0;
    const eyeHeight=altitude+ground+visible.deckLift;
    const aerial=ease01((altitude-550)/2650);
    function setDistrict(loc){
      expose(loc);
      gl.uniform1i(loc.heights,3);
      gl.uniform4f(loc.solar,east,south,alt,night);
      if(loc.swell)setWater(gl,loc.swell,o);
      gl.uniform1f(loc.aerial,aerial);
      gl.uniform4f(loc.eye,ox,oy,eyeHeight,level);gl.uniformMatrix2fv(loc.frame,false,m);
    }
    setDistrict(u);
    const deferSky=fadeSky===1&&o.woods&&altitude<230&&foliageCache.get(gl)?.models;
    function paintSky(behindTrees){
      const skyMaterial=materials.get(skyProgram),blending=skyMaterial.blending;
      skyMaterial.depthTest=behindTrees;
      if(fadeSky===1)skyMaterial.blending=THREE.NoBlending;
      renderMapMesh(gl,triangle,skyMaterial);
      skyMaterial.blending=blending;
      gl.useProgram(program);
    }
    if(fadeSky>0){
      gl.useProgram(skyProgram);expose(skyU);
      const direction=(visible.weather.direction||0)*RAD;
      // Same disk origin, scale, phase and wind as the approaching camera.
      // The forecast determines coverage, the user sets optical strength.
      const travel=(visible.weather.wind||0)*2400/20015115;
      gl.uniform4f(skyU.cloudFlow,f.ex??f.tx,f.ey??f.ty,-Math.sin(direction)*travel,Math.cos(direction)*travel);
      const samples=!o.volume?5:o.moving||o.playbackPreview?12:o.quality>1?48:32;
      gl.uniform4f(skyU.bankParams,.00048*(o.cloudHeight??90)/100,1-(1-o.clouds*.01)**4,
                   eyeHeight/2e7,samples);
      // The sky ray is in map space. Rotate geographic east and south
      // into the disk frame before sampling towards the light.
      const bearing=Math.atan2(f.ex??f.tx,f.ey??f.ty);
      const s=Math.sin(bearing),c=Math.cos(bearing);
      gl.uniform2f(skyU.cloudLight,o.shading?east*c+south*s:east,o.shading?south*c-east*s:south);
      gl.uniform1i(skyU.vaporNoise,12);
      if(lensPose)skyline??=createSkyline(()=>{dirty=true});
      const line=level>.99?skyline?.sample(...observer,altitude+visible.deckLift):null;
      gl.uniform4f(skyU.catalog,1/gl.drawingBufferWidth,1/gl.drawingBufferHeight,o.catalog?.amount||0,o.catalog?.exposure||0);
      gl.uniform1i(skyU.starMap,5);
      gl.activeTexture(gl.TEXTURE7);
      if(line&&line!==profile){
        if(!rim){
          rim=gl.createTexture();gl.bindTexture(target,rim);
          gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
          gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
          gl.texStorage3D(target,1,gl.R32F,512,1,1);
        }
        gl.bindTexture(target,rim);
        gl.texSubImage3D(target,0,0,0,0,512,1,1,gl.RED,gl.FLOAT,line);
        peak=0;
        for(let i=0;i<line.length;i++)peak=Math.max(peak,line[i]);
        profile=line;
      }
      visible.horizon=!!line;
      gl.bindTexture(target,rim||height);gl.uniform1i(skyU.horizon,7);
      gl.uniform2f(skyU.terrain,Math.atan2(f.tx,f.ty),line?peak:0);
      if(deferSky)gl.useProgram(program);
      else paintSky(false);
    }
    // The mask may be reused across frames, but never across the tree cut-off.
    // Keep off-screen casters within range so their shadows can enter the view.
    let treeSlots=0,hasBlocks=false,hasBridges=false;
    for(const t of stream.tiles.values()){
      if(!t.born)continue;
      if(o.buildings&&t.blocks)hasBlocks=true;
      if(t.bridges)hasBridges=true;
      if(o.woods&&t.trees){
        t.treeFade=ease01((1400-tileDistance(t,anchor))/350);
        if(t.treeFade>0)treeSlots|=1<<t.slot;
      }
    }
    // Ease on a logarithmic range like the underlying district. Leave
    // the final octave for street detail once the silhouettes are solid.
    const volume=ease01(Math.log(6400/Math.max(960,D))/Math.log(6400/960));
    if(volume&&treeSlots){
      // The sky uses the independent 3D target on unit 12. Wait for the
      // atlas before exposing either trees or their cached shadow mask.
      gl.useProgram(meshProgram);
      const reveal=bindFoliage(gl,meshU.foliage,12);
      if(!reveal)treeSlots=0;
      else if(reveal<1)for(const t of stream.tiles.values()){
        if(treeSlots & (1<<t.slot))t.treeFade*=reveal;
      }
      gl.useProgram(program);
    }
    // Both sources use one cached mask. Fade to zero at sunset before
    // changing direction, with no second pass or solar glare at night.
    const key=alt>0?sun:lunar;
    const direct=alt>0?ease01(alt/.18):.32*fill*ease01(-alt/.12);
    const cast=volume&&caster&&direct>.002&&(hasBlocks||hasBridges||treeSlots)
      &&castShadows(o,anchor,Math.max(D,lensPose?.height||0),key.east,key.south,key.alt,now,treeSlots);
    gl.activeTexture(gl.TEXTURE6);gl.bindTexture(target,cast?mask:height);gl.uniform1i(u.occlusion,6);
    gl.activeTexture(gl.TEXTURE8);gl.bindTexture(target,foundations);
    gl.uniform1i(u.foundations,8);
    gl.uniform1f(u.shelter,o.buildings?volume:0);
    const shadowAmount=cast?volume*direct*(1-.56*cover):0;
    if(cast)gl.uniform4f(u.shadowMap,cast.cx,cast.cy,.5/cast.half,shadowAmount);
    else gl.uniform4f(u.shadowMap,0,0,0,0);
    let material=materials.get(program);
    let changing=now-demBorn<330||patch&&now-patch.born<250||
      visible.horizon&&skyline.changing();
    const list=[];
    // Test each clip plane against the full relief and building prism.
    // Walls sink 1.6 m into the ground. Buffered roofs are clipped to tile
    // UVs in the fragment shader, and shadows already have a separate pass.
    const floor=lowest*level-eyeHeight-2,groundTop=highest*level-eyeHeight;
    // Keep silhouettes at grazing angles. Once even the highest DEM post
    // clears the transition, the twelve leading indices have zero coverage.
    const canopyLOD=ease01((altitude-500)/400)*ease01((vs-.30)/.27);
    const capsOnly=canopyLOD===1&&groundTop<=-701;
    function renderProfiles(g){
      if(!capsOnly)return renderMapMesh(gl,g,material);
      g.setDrawRange(12,12);
      renderMapMesh(gl,g,material);
      g.setDrawRange(0,g.index.count);
    }
    // Lens planes in tile coordinates. Test the support corner of each
    // box, including the full relief and crown radius, against each
    // plane. Behind-camera boxes already fail the two side planes.
    const backU=m[0]*sin+m[1]*cos,backV=m[2]*sin+m[3]*cos;
    const rightU=(m[0]*cos-m[1]*sin)*focal,rightV=(m[2]*cos-m[3]*sin)*focal;
    function plane(side,up,depth){
      const back=-up*vs-depth*vc,z=up*vc-depth*vs;
      const x=rightU*side+backU*back,y=rightV*side+backV*back;
      const pad=Math.abs(back)+Math.abs(side)*focal;
      const limit=(z>0?groundTop:floor)*z,height=Math.max(0,z);
      const test=(u,v,x0,y0,x1,y1,h,margin)=>
        (u+(x>0?x1:x0))*x+(v+(y>0?y1:y0))*y+height*h+limit+margin*pad>=0;
      // When looking down, a complete tile can fit inside the lens.
      // Check the opposite corner once before walking thousands of boxes.
      const low=(z>0?floor:groundTop)*z+Math.min(x,0)+Math.min(y,0);
      test.contains=(u,v,h)=>u*x+v*y+low+(z<0?z*h:0)>=0;
      // The opposite support corner bounds all roots in a profile zone.
      test.covers=(u,v,b,margin)=>
        (u+(x>0?b.x0:b.x1))*x+(v+(y>0?b.y0:b.y1))*y+
        (z>0?floor:groundTop+b.h)*z-margin*pad>=0;
      // Once a zone survives the broad phase, bound each tree by its
      // measured foot and crown instead of the full mountain height.
      test.plant=(u,v,base,h,margin)=>u*x+v*y+z*base+height*h+margin*pad>=0;
      return test;
    }
    const leftPlane=plane(1,0,f.x0),rightPlane=plane(-1,0,innerWidth-f.x0);
    const bottomPlane=plane(0,focal,innerHeight-y0),topPlane=plane(0,-focal,y0);
    function inLens(u,v,x,y,r,b,h,margin){
      return leftPlane(u,v,x,y,r,b,h,margin)&&rightPlane(u,v,x,y,r,b,h,margin)&&
        bottomPlane(u,v,x,y,r,b,h,margin)&&topPlane(u,v,x,y,r,b,h,margin);
    }
    function inFront(t){
      const b=t.trees?.treeBounds,props=t.props?.length?9:0;
      return inLens(t.x-left-ox,t.y-top-oy,0,0,1,1,
        Math.max(b?.h||0,props,t.bridges?12:0,t.counts.tallest||0),.1+Math.max(b?.pad||0,props*.5));
    }
    // Trim just the invisible ends, keeping order and one instanced draw.
    // A view changes the first instance without re-uploading the roots or
    // changing the full geometry that supplies off-screen shadow casters.
    function treeView(g,u,v){
      const b=g.treeBounds;
      if(!inLens(u,v,b.x0,b.y0,b.x1,b.y1,b.h,.1+b.pad))return;
      if(!g.groves)return g;
      const {bounds,step,offsets}=g.groves;
      function visible(i){
        const h=bounds[i+4];
        return inLens(u,v,bounds[i],bounds[i+1],bounds[i+2],bounds[i+3],h,.1+treePad*h);
      }
      let first=0,last=bounds.length-5;
      while(first<=last&&!visible(first))first+=5;
      if(first>last)return;
      while(last>first&&!visible(last))last-=5;
      if(!first&&last===bounds.length-5)return g;
      const view=g.groves.view??=new THREE.InstancedBufferGeometry()
        .setIndex(g.index).setAttribute('extra',g.attributes.extra);
      const start=first/5*step;
      view.setAttribute('pos',offsets[first/5]);
      view.instanceCount=Math.min(g.instanceCount,(last/5+1)*step)-start;
      return view;
    }
    // Cull on the root's metric distance, using the same eye and tile
    // transform as the vertex shader. Zoom gestures never change species.
    const forest=treeSlots&&volume&&altitude<230?foliageCache.get(gl):null;
    const models=forest?.models;
    const reach3D=models?230:0;
    // The inverse frame encloses the 3D selection even with shear. Reuse
    // this bound for opaque tiles and entire zones beyond the mesh range.
    const det=models?Math.abs(m[0]*m[3]-m[1]*m[2]):0;
    const bounded=det>1&&Number.isFinite(det);
    const radius=bounded?Math.sqrt(reach3D**2-altitude**2)/det:0;
    const rx=radius*Math.hypot(m[3],m[2])+1e-6,ry=radius*Math.hypot(m[1],m[0])+1e-6;
    function drawTrees(t,g,fade,opacity,early=false){
      const high=altitude*altitude;
      // Leave small static batches and the loading fallback alone.
      if(!models&&(altitude<230||!t.trees.groves))return renderProfiles(g);
      if(!early&&(opaqueSlots&(1<<t.slot))){
        const far=t.trees.profiles;
        if(far.instanceCount)renderProfiles(far);
        return;
      }
      // Compact only the colour pass. Keep every original root in the
      // static shadow buffer, including casters behind the eye.
      const source=t.trees;
      if(!source.profiles){
        const attr=new THREE.InstancedBufferAttribute(new Float32Array(source.instanceCount*4),4);
        attr.setUsage(THREE.DynamicDrawUsage);
        source.profiles=new THREE.InstancedBufferGeometry().setIndex(source.index)
          .setAttribute('extra',source.attributes.extra).setAttribute('pos',attr);
        source.bytes+=attr.array.byteLength;
        source.addEventListener('dispose',()=>source.profiles.dispose());
      }
      const {zones,profiles}=source,attr=profiles.attributes.pos,far=attr.array;
      const stand=materials.get(standProgram),blending=stand.blending;
      const previous=profiles.generation||0;
      profiles.generation=previous+1;
      let n=0,first=far.length,last=0;
      const u=t.x-left-ox,v=t.y-top-oy;
      let drawing=false;
      for(const b of zones){
        const margin=.1+treePad*b.h;
        if(!inLens(u,v,b.x0,b.y0,b.x1,b.y1,b.h,margin))continue;
        if(outsideFocus(t,b.x0,b.y0,b.x1,b.y1,models?undefined:opacity*fade))continue;
        const {roots}=b;
        const near=models&&(!bounded||u+b.x1>=-rx&&u+b.x0<=rx&&v+b.y1>=-ry&&v+b.y0<=ry);
        // A complete, immutable run needs neither CPU heights nor another
        // copy if the preceding compaction placed it at the same offset.
        if(!near&&leftPlane.covers(u,v,b,margin)&&rightPlane.covers(u,v,b,margin)&&
           bottomPlane.covers(u,v,b,margin)&&topPlane.covers(u,v,b,margin)){
          if(b.generation!==previous||b.offset!==n){
            far.set(roots,n);
            first=Math.min(first,n);last=n+roots.length;
            b.offset=n;
          }
          b.generation=profiles.generation;
          n+=roots.length;
          continue;
        }
        // Rotation and zoom alter the frustum, never the triangle under
        // a root. Invalidate on every height upload, including a rebase,
        // river adjustment or parent replacement in the same texture.
        if(b.revision!==heightRevision){
          if(!b.elevations){
            b.elevations=new Float32Array(roots.length/4);
            source.bytes+=b.elevations.byteLength;
          }
          for(let i=0;i<roots.length;i+=4)
            b.elevations[i/4]=terrainRise(t.x-left+roots[i],t.y-top+roots[i+1]);
          b.revision=heightRevision;
        }
        for(let i=0;i<roots.length;i+=4){
          const x=u+roots[i],y=v+roots[i+1],h=roots[i+2],seed=roots[i+3];
          const ground=b.elevations[i/4]*level;
          const root=ground-eyeHeight-.02*h,crown=1.04*h,pad=treePad*h+.1;
          if(!leftPlane.plant(x,y,root,crown,pad)||!rightPlane.plant(x,y,root,crown,pad)||
             !bottomPlane.plant(x,y,root,crown,pad)||!topPlane.plant(x,y,root,crown,pad))continue;
          // Classify once in double precision so rounding cannot drop
          // a tree in the transition between solid and distant geometry.
          let d2;
          if(near){
            const dx=m[0]*x+m[2]*y,dy=m[1]*x+m[3]*y;
            d2=dx*dx+dy*dy+high;
          }
          if(!near||d2>=(reach3D*(.84+.16*seed))**2){
            if(far[n]!==roots[i]||far[n+1]!==roots[i+1]||far[n+2]!==h||far[n+3]!==seed){
              far[n]=roots[i];far[n+1]=roots[i+1];far[n+2]=h;far[n+3]=seed;
              first=Math.min(first,n);last=n+4;
            }
            n+=4;
            continue;
          }
          const alpha=early?1:opacity*tileFade(t,fade,roots[i],roots[i+1]);
          if(alpha<.006)continue;
          if(!drawing){
            if(early)stand.blending=THREE.NoBlending;
            models.bind();
            gl.useProgram(standProgram);
            expose(standU);
            gl.uniform1i(standU.foliage,12);
            gl.uniform2f(standU.tile,t.x-left,t.y-top);
            gl.uniform4f(standU.solar,east,south,alt,night);
            gl.uniform4f(standU.eye,ox,oy,eyeHeight,level);
            gl.uniformMatrix2fv(standU.frame,false,m);
            setWater(gl,standU.swell,o);
            drawing=true;
          }
          models.plant(stand,roots[i],roots[i+1],h,seed,d2,focal,ground,alpha);
        }
      }
      if(drawing){
        models.finish(stand);
        stand.blending=blending;
        gl.useProgram(early?program:meshProgram);
        gl.activeTexture(gl.TEXTURE12);
        gl.bindTexture(gl.TEXTURE_2D,forest.texture);
      }
      if(last){
        // A frame using the full static buffer leaves a dynamic update
        // pending. Carry that range until Three actually submits the mesh.
        const pending=attr.updateRanges[0];
        if(pending){
          last=Math.max(last,pending.start+pending.count);
          first=Math.min(first,pending.start);
          attr.clearUpdateRanges();
        }
        attr.addUpdateRange(first,last-first);
        attr.needsUpdate=true;
      }
      if(!models&&n===source.instanceCount*4)return renderProfiles(source);
      profiles.instanceCount=n/4;
      if(n&&!early)renderProfiles(profiles);
    }
    // Outside the outer edge of tileAlpha the entire primitive is
    // discarded. Use the nearest point of each box and leave a guard
    // for GPU rounding. A local sky extends the range indefinitely.
    function outsideFocus(t,x0,y0,x1,y1,profileAlpha){
      if((fadeSky||!range2)&&profileAlpha===undefined)return false;
      const dx=Math.max(0,x-t.x-x1,t.x+x0-x),dy=Math.max(0,y-t.y-y1,t.y+y0-y);
      const gap=dx*dx+dy*dy;
      if(profileAlpha===undefined)return gap*range2>1.001;
      // Both factors in tileAlpha decrease with radial distance. Edges
      // and the leaf mask can only reduce the result. GLSL discards <.006.
      const radial=1-(1-fadeSky)*ease01((gap*range2-.56)/.44);
      return profileAlpha*radial*(1-aerial*ease01((gap-.29)/1.57))<.005;
    }
    function renderBlocks(t,g){
      const u=t.x-left-ox,v=t.y-top-oy;
      const h=t.counts.tallest;
      if((fadeSky||!range2)&&leftPlane.contains(u,v,h)&&rightPlane.contains(u,v,h)&&
         bottomPlane.contains(u,v,h)&&topPlane.contains(u,v,h))return renderMapMesh(gl,g,material);
      renderGroups(g,material,(b,i)=>!outsideFocus(t,b[i],b[i+1],b[i+2],b[i+3])&&
        inLens(u,v,b[i],b[i+1],b[i+2],b[i+3],b[i+4],.1));
    }
    // D tracks the orbit, not an explicit camera's altitude or field of view.
    // Use the actual lens test for its nine tiles, including wide overhead shots.
    // At street height a newly requested row can temporarily disable
    // the local sky. Keep the range of already visible streets stable.
    const localView=Math.max(weight,lens.close*shallow);
    const reach=districtReach(D,Math.max(fadeSky,localView),vc,span,altitude);
    const range2=(1-localView)*(span/reach)**2;
    gl.uniform3f(u.focus,x-left,y-top,range2);
    // Pad the 3x3 window with empty neighbors. Include loaded districts
    // behind the eye, just like the city shader's edge uniforms below.
    if(insertCanopy){
      canopyPages??=new Float32Array(2*25);
      canopyPages.fill(0);
      canopyHoles??=new Array(25);
      canopyHoles.fill(null);
    }
    for(const t of stream.tiles.values()){
      if(!t.born)continue;
      const fade=tileOpacity(t,now);
      changing||=fade<1;
      if(insertCanopy&&fade>0){
        const tx=t.x-left,ty=t.y-top;
        if(tx>=0&&ty>=0&&tx<3&&ty<3){
          const i=2*(6+tx+5*ty);
          canopyPages[i]=t.slot;canopyPages[i+1]=fade;
          canopyHoles[i>>1]=t.counts?.wild;
        }
      }
      if((lensPose||fadeSky>0||localView>0||tileDistance(t,anchor)<reach)&&inFront(t))list.push([t,fade]);
    }
    // Grove roots are centered on the eye. At shallow angles the focus can
    // already be over an unloaded district while the eye is still in town.
    const eye=insertCanopy&&{x:left+ox,y:top+oy,span};
    const shared=insertCanopy&&list.some(([t,fade])=>fade>0&&tileDistance(t,eye)<250);
    let opaqueSlots=0;
    if(deferSky&&insertCanopy&&!shared)paintSky(false);
    if(insertCanopy&&!shared)insertCanopy();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if(insertCanopy&&!shared)gl.useProgram(program);
    if(deferSky&&(!insertCanopy||shared)){
      if(bounded){
        for(const [t,fade] of list){
          if(!t.trees||!(treeSlots&(1<<t.slot))||fade!==1||amount*volume*t.treeFade!==1)continue;
          const b=t.trees.treeBounds,u=ox-(t.x-left),v=oy-(t.y-top);
          const x0=Math.max(b.x0,u-rx),x1=Math.min(b.x1,u+rx);
          const y0=Math.max(b.y0,v-ry),y1=Math.min(b.y1,v+ry);
          if(x0>x1||y0>y1)continue;
          // With a fully local sky there is no radial fade. Along either
          // axis tileFade can only fall towards an edge, so a rectangle
          // with four opaque corners is solid throughout, even at seams.
          if(tileFade(t,fade,x0,y0)!==1||tileFade(t,fade,x1,y0)!==1||
             tileFade(t,fade,x0,y1)!==1||tileFade(t,fade,x1,y1)!==1)continue;
          drawTrees(t,t.trees,1,1,true);
          opaqueSlots|=1<<t.slot;
        }
      }
      paintSky(!!opaqueSlots);
    }
    function neighbor(x,y,fade){
      const t=stream.tiles.get(tileKey(x,y));
      return Math.min(fade,tileOpacity(t,now));
    }
    function bank(x,y,edge){
      const t=stream.tiles.get(tileKey(x,y));
      return t?.born&&(t.counts.riverEdges&edge)?t.slot+1:0;
    }
    // Match the tile shader at the waterline, including a missing diagonal.
    function tileFade(t,fade,u,w){
      let visibility=1;
      if(range2&&fadeSky<1){
        const r2=(t.x+u-x)**2+(t.y+w-y)**2;
        visibility=1-(1-fadeSky)*ease01((r2*range2-.56)/.44);
      }
      const i=t.x+(u<.5?-1:1),j=t.y+(w<.5?-1:1);
      const a=ease01(Math.min(u,1-u)/.32),b=ease01(Math.min(w,1-w)/.32);
      if(a===1&&b===1)return fade*visibility;
      const horizontal=neighbor(i,t.y,fade),vertical=neighbor(t.x,j,fade);
      const corner=Math.min(horizontal,vertical,neighbor(i,j,fade));
      return visibility*((1-b)*((1-a)*corner+a*vertical)+b*((1-a)*horizontal+a*fade));
    }
    function launchFade(t,fade,route,x,y,z){
      return -(x*sin+y*cos)*vc-z*vs< -45?0:tileFade(t,fade,route.x,route.y);
    }
    const fleet=streetFleet||sharedFleet?.();
    // The district pass uses unit 2 for paint. The star catalogue uses
    // a 2D texture on unit 5, leaving that unit's array target free.
    const waves=o.waves&&list.some(([t])=>t.water)&&updateSea?.(o,5);
    gl.uniform1i(u.spectrum,waves?5:2);
    if(patchDistance<245&&street&&stream.extend)roadDetail(lens,list);
    else roadView=null;
    // The lens uses CSS pixels, but the river's wave LOD follows the
    // actual render target during motion and high-resolution capture.
    const traffic=fleet?.river(visible,list,eyeHeight,rise,o,launchFade,waves,
      focal*gl.drawingBufferHeight/innerHeight);
    visible.traffic=traffic;
    if(fleet){
      gl.uniform4fv(u['tracks[0]'],fleet.tracks);
      if(traffic)gl.uniform2fv(u.curvature,fleet.curvature);
    }
    let bound=false;
    for(let kind=0;kind<=(hasBridges?3:2);kind++){
      // Elevated spans replace the painted road and fade with its approaches.
      const layerAlpha=kind===1||kind===2?amount*volume:amount;
      if(!layerAlpha||kind===1&&!o.buildings||kind===2&&!o.woods)continue;
      const loc=kind?meshU:u;
      if(kind){
        // A trees-only frame skips buildings. Bind on the first enabled kind.
        if(!bound){
          bound=true;
          gl.useProgram(meshProgram);
          material=materials.get(meshProgram);
          setDistrict(loc);
          gl.uniform3f(loc.focus,x-left,y-top,range2);
        }
        gl.uniform1i(loc.kind,kind);
        if(kind===2)gl.uniform1f(loc.canopyLOD,canopyLOD);
      }
      for(const [t,fade] of list){
        if(kind===2&&(!t.trees||!(treeSlots & (1<<t.slot))))continue;
        const g=kind===0?grid:kind===1?t.blocks:kind===3?t.bridges:treeView(t.trees,t.x-left-ox,t.y-top-oy);
        if(!g)continue;
        const opacity=kind===2?layerAlpha*t.treeFade:layerAlpha;
        gl.uniform4f(loc.chunk,t.x-left,t.y-top,t.slot,opacity*fade);
        if(kind!==2)gl.uniform2f(loc.tileSpan,t.span,t.southSpan);
        if(kind===0){
          const stand=treeSlots&(1<<t.slot)?volume*t.treeFade:0;
          // Fill gaps under raised caps with the registered crown mask.
          gl.uniform1f(u.crowns,o.woods&&t.crowns?1-stand*(1-.38*canopyLOD):0);
          gl.uniform1f(u.coast,districtCoast(t));
          const page=pages.get(t);
          if(page){
            const [mid,far]=page.bands;
            const fade=ease01((now-page.born)/180);
            changing||=fade<1;
            gl.uniform4f(u.roadNear,mid.x,mid.y,t.span/mid.width,page.slot*2);
            gl.uniform4f(u.roadFar,far.x,far.y,t.span/far.width,fade*ease01((345-patchDistance)/134));
          }else gl.uniform4f(u.roadFar,0,0,0,0);
          if(t.districts&&!t.relief&&t.water){
            const w=bank(t.x-1,t.y,4),n=bank(t.x,t.y-1,8),e=bank(t.x+1,t.y,1),s=bank(t.x,t.y+1,2);
            gl.uniform4f(u.banks,w||n||e||s?w:-1,n,e,s);
          }else gl.uniform4f(u.banks,-1,0,0,0);
        }
        gl.uniform4f(loc.neighbors,opacity*neighbor(t.x-1,t.y,fade),opacity*neighbor(t.x,t.y-1,fade),
          opacity*neighbor(t.x+1,t.y,fade),opacity*neighbor(t.x,t.y+1,fade));
        gl.uniform4f(loc.diagonals,opacity*neighbor(t.x-1,t.y-1,fade),opacity*neighbor(t.x+1,t.y-1,fade),
          opacity*neighbor(t.x-1,t.y+1,fade),opacity*neighbor(t.x+1,t.y+1,fade));
        if(kind===1&&g.groups3D)renderBlocks(t,g);
        else if(kind===2)drawTrees(t,g,fade,opacity);
        else renderMapMesh(gl,g,material);
      }
      // Blended grass and contact shadows need the opaque land first.
      if(kind===0&&shared){
        insertCanopy(anchor,canopyPages,{level,eyeHeight,holes:canopyHoles});
        gl.useProgram(program);
      }
    }
    if(volume&&o.buildings&&groundTop> -200&&list.some(([t])=>t.props?.length)){
      objects??=streetObjects(gl,propProgram);
      objects.draw(visible,list,rise,eyeHeight,amount*volume,expose,tileFade,
        {focal,x0:f.x0,y0,sin,cos,vs,vc,east,south,alt,night,cast,shadowAmount});
    }
    if(volume&&hall){
      for(const [t,fade] of list)if(t.x===8848&&t.y===5550){
        hall.draw(visible,rise,eyeHeight,amount*volume*tileFade(t,fade,.30064,.37935),expose,sky,east,south,alt);
      }
    }
    if(traffic)fleet.draw(terrainCamera(v),o,sky,true);
    gl.useProgram(main);
    visible.changing=!!changing;
    if(changing)requestAnimationFrame(()=>{dirty=true});
  }
  function stats(){
    let ready=0,errors=0,buildings=0,roads=0,trees=0,props=0,bridges=0,bridgeBytes=0,bytes=paint?size*size*36+18*(size>>1)**2+193*193*4+grid.bytes:0;
    for(const t of stream.tiles.values()){
      if(t.error)errors++;
      if(!t.born)continue;
      ready++;buildings+=t.counts.buildings;roads+=t.counts.roads;trees+=t.trees?.instanceCount||0;
      props+=(t.props?.length||0)/4;
      bridges+=t.decks?.length||0;
      bridgeBytes+=t.bridges?.bytes||0;
      bytes+=t.riverCells?.byteLength||0;
      bytes+=(t.counts.wild?.byteLength||0)+(t.counts.roadCells?.byteLength||0)+(t.counts.bridgeCells?.byteLength||0);
      bytes+=(t.blocks?.bytes||0)+(t.trees?.bytes||0)+(t.props?.byteLength||0);
    }
    bytes+=bridgeBytes;
    bytes+=objects?.bytes||0;
    bytes+=hall?.bytes||0;
    if(riverWork)bytes+=riverWork.a.byteLength+riverWork.b.byteLength+riverWork.indices.byteLength;
    bytes+=starts.byteLength+counts.byteLength;
    if(aggregate)bytes+=128*128;
    if(street)bytes+=4194304;
    if(roadAtlas)bytes+=roadSize*roadSize*32;
    if(mask)bytes+=(size*1.5)**2;
    // A window outside every settlement has no work queued. Count only
    // genuine tile failures, independently of coverage.
    return {ready,errors,buildings,roads,trees,props,bridges,bridgeBytes,cars:visible?.cars||0,lamps:visible?.lamps||0,bytes,street:!!street,dem:stream.demReady(),
      roadPages:pages.size,demError:stream.demFailed(),issue:stream.issue(),offline:!!visible?.offline,failed};
  }
  function rise(x,y){
    return visible?.level?visible.level*terrainRise(x,y):0;
  }
  function terrainRise(x,y){
    if(!relief)return 0;
    const u=clamp(x*64,0,192),w=clamp(y*64,0,192);
    const col=Math.min(191,Math.floor(u)),row=Math.min(191,Math.floor(w));
    const i=row*193+col,dx=u-col,dy=w-row;
    return (relief[i]*(1-Math.max(dx,dy))+relief[i+194]*Math.min(dx,dy)+
      relief[i+(dx>dy?1:193)]*Math.abs(dx-dy));
  }
  function covers(v,o,scale){
    const f=v.flight;
    if(!program||failed||!o.districts||changingSource(o)||scale<=2100||f.D*2e7>=6800||
       (!f.street&&f.D*2e7>320))return false;
    const a=CityGeo.frame(f);
    return !!a&&activeKey===windowKey(a)&&skyAmount(v,a,performance.now())===1;
  }
  function release(){
    disposed=true;stop();streetFleet?.release();
    if(program)releaseMapProgram(gl,program);
    if(meshProgram)releaseMapProgram(gl,meshProgram);
    if(standProgram)releaseMapProgram(gl,standProgram);
    if(skyProgram)releaseMapProgram(gl,skyProgram);
    if(caster)releaseMapProgram(gl,caster);
    if(propProgram)releaseMapProgram(gl,propProgram);
  }
  return {draw,prime,awaitingCenter,stats,stop,rise,covers,coveredRows,dispose:release,current:()=>visible,tiles:stream.tiles,
    loading:()=>!failed&&!!activeKey&&!visible?.offline&&(!program||!visible||visible.changing||stream.loading()),
    warm(){if(!pending&&!failed&&!disposed)prepare()}};
}
