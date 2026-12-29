'use strict';
// Local instances only. Sliding grids stay fixed in world coordinates.
// The vertex stage reconstructs its roots on the same relief used by rayGap.
// Compact up to 8² near + 6² far grass tiles or up to 9² woodland tiles.
// A tile ID stands for 14² deterministic roots. No per-blade buffers,
// texture uploads or extra draw calls when the camera moves.
function meadowTiles(out,n,rightX,rightY,s,c,h,spread){
  let count=0;
  if(h<21)for(const unit of [.25,.5]){
    const side=unit===.25?n:n*.75;
    const radius=side*.49*unit,step=14*unit;
    // Include a cell of padding for the fractional camera position.
    const margin=(step*.5+unit)*Math.SQRT2;
    for(let i=0;i<side;i+=14)for(let j=0;j<side;j+=14){
      const x=i-Math.floor(side*.5),y=j-Math.floor(side*.5);
      const u=(x+7)*unit,v=(y+7)*unit;
      const r2=u*u+v*v;
      if(r2>(radius+margin)**2)continue;
      const back=v*rightX-u*rightY;
      if((back-margin)*c>h*s+.45)continue;
      const far=(margin-back)*c+(h+.29*Math.sqrt(r2)+1.4)*s;
      if(Math.abs(u*rightX+v*rightY)>margin+spread*far+.3)continue;
      out[count++]=x;out[count++]=y;out[count++]=unit;out[count++]=radius;
    }
  }
  return count;
}
// Keep the nearest nine tiles first. This lets the shadow pass use the
// same root list and lets the detailed branches use just the centre tile.
// Four metres divide the 4096 m coordinate wrap exactly.
function groveTiles(out,rx,ry,s,c,h,compact){
  const reach=compact?152:204;
  let count=0;
  for(let ring=0;ring<=4;ring++)for(let i=-ring;i<=ring;i++)for(let j=-ring;j<=ring;j++){
    if(Math.max(Math.abs(i),Math.abs(j))!==ring)continue;
    if(ring>1&&(Math.hypot(i,j)*56>reach+46||((j*rx-i*ry)*56-46)*c>h*s+20))continue;
    out[count++]=14*i-7;out[count++]=14*j-7;out[count++]=4;out[count++]=reach;
  }
  return count;
}
function meadowProgram(gl,batch){
  const job=batch.begin('meadow',{depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth});
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler2D ridgeMap, mosaic, closeHeight;
    uniform vec4 groundFrame, groundDetail, lens, basis, weather;
    uniform vec3 patchUV;
    uniform vec4 tiles[101], sun;
    uniform int grove;
    uniform highp sampler2DArray landUse;
    uniform vec4 district;
    uniform vec2 tileEye;
    uniform vec2 pages[25];
    out vec3 tint;
    out vec3 crown;
    out vec2 crownTop;
    out float clearance;
    // Paired lower/upper XY vertices from Sculta's Z-up trunk.obj.
    // Only the six side quads are visible between the soil and the crown.
    const vec2 trunk[12]=vec2[12](
      vec2(1.,0.),vec2(.32,0.),
      vec2(.5,.866025),vec2(.16,.277128),
      vec2(-.5,.866025),vec2(-.16,.277128),
      vec2(-1.,0.),vec2(-.32,0.),
      vec2(-.5,-.866025),vec2(-.16,-.277128),
      vec2(.5,-.866025),vec2(.16,-.277128));
    ${groundHeightGLSL}
    ${coastGLSL}
    ${districtEdgeGLSL}
    float mappedCover(int i,vec2 root,float fade){
      int dx=root.x<.5?-1:1,dy=root.y<.5?-5:5;
      vec2 edge=min(vec2(fade),vec2(pages[i+dx].y,pages[i+dy].y));
      float corner=min(min(edge.x,edge.y),pages[i+dx+dy].y);
      return districtEdgeAlpha(root,fade,edge,corner);
    }
    vec3 hash3(vec2 p){
      vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
      a+=dot(a,a.yzx+33.33);
      return fract((a.xxy+a.yzz)*a.zyx);
    }
    void main(){
      gl_Position=vec4(2.,2.,2.,1.);tint=vec3(0.);
      crown=vec3(0.,0.,-1.);
      crownTop=vec2(0.);
      clearance=1.;
      vec2 right=basis.xy,along=vec2(-right.y,right.x);
      float s=basis.z,c=basis.w;
      vec4 tile=tiles[gl_InstanceID/196];
      int local=gl_InstanceID%196;
      float unit=tile.z;
      bool tree=unit>1.,beyond=unit==.5;
      vec2 anchor=groundFrame.xy/unit;
      vec2 id=floor(anchor)+tile.xy+vec2(local%14,local/14);
      vec3 cell=hash3(mod(id,4096./unit));
      vec2 at=(id-anchor+cell.xy)*unit;
      float d=length(at);
      if(d>tile.w||(grove==2&&d>=24.)||(grove==3&&d>=76.))return;
      if(grove!=3&&dot(at,along)*c>groundFrame.z*s+(tree?20.:.45))return;
      if(beyond&&d<weather.w*.049)return;
      if(tree&&grove!=3){
        float depthMax=max(0.,-dot(at,along)*c+groundFrame.z*s)+20.;
        if(abs(dot(at,right))>depthMax*(1.+abs(lens.z))/lens.x+16.)return;
      }
      vec3 hue=textureLod(mosaic,patchUV.xy+at*patchUV.z,0.).rgb;
      float green=smoothstep(-.032,.04,hue.g-hue.r)*smoothstep(.0,.072,hue.g-hue.b);
      if(green<.15||hue.r>.49||weather.z>.12)return;
      float bank=1.;
      if(coastAxes[2].x>0.){
        bank=smoothstep(.525,.56,coastCoverage(coastLocal(at)));
        if(bank<=0.)return;
      }
      vec2 point=groundFrame.xy+at;
      float clump=textureLod(ridgeMap,point/64.,1.).r;
      float size=smoothstep(.15,.83,clump+.35*cell.z);
      if(!tree&&(size<.04||cell.z>.94))return;
      float amplitude=smoothstep(.15,7.,weather.z*weather.y)*(.74+min(3.,length(groundDetail.xy)*14.));
      float z=dot(groundDetail.xy,at)+amplitude*(groundRipple(point)-groundRipple(groundFrame.xy));
      float flutter=sin(2.4*weather.x+dot(point,vec2(1.15355355,2.300971)));
      float gust=sin(.91*weather.x+dot(point,vec2(.073631,.047553)));
      if(tree){
        if(green<.3||d<1.6)return;
        // Site moisture varies across stands. Species, age, bark and crown
        // spread vary independently inside a stand, including at the seam.
        vec3 pick=hash3(cell.xy*239.+cell.z*17.);
        float stand=textureLod(ridgeMap,point/256.,2.).r;
        float density=smoothstep(.37,.60,clump*.50+stand*.50);
        if(cell.z>green*mix(.022,.94,density*density))return;
        // Opaque district features own their trees. In open farm paint
        // leave occasional volunteers, not a second forest across the crop.
        if(district.x!=0.||district.y!=0.){
          vec2 uv=tileEye+mat2(district.xy,district.zw)*at;
          if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThan(uv,vec2(3.)))){
            int i=6+int(uv.x)+5*int(uv.y);
            vec2 page=pages[i];
            if(page.y>0.){
              vec2 root=fract(uv);
              float cover=textureLod(landUse,vec3(root,page.x),0.).a;
              // Retire individual roots over the same fade as the new tile.
              float keep=cover>.10?0.:(cover>.052?.08:1.);
              if(keep<1.&&fract(cell.x*17.+cell.y*13.)>=mix(1.,keep,mappedCover(i,root,page.y)))return;
            }
          }
        }
        bool pine=pick.x<smoothstep(.26,.76,stand+.13*(green-.6));
        float species=floor(pick.y*3.)+(pine?3.:0.);
        float fade=(1.-smoothstep(.76*tile.w,tile.w,d))*(1.-smoothstep(122.,218.,groundFrame.z));
        float tall=(4.0+pick.z*(6.+8.*density)+(pine?2.:0.))*fade*groundDetail.z*bank*smoothstep(1.6,2.4,d);
        if(tall<.15)return;
        int k=gl_VertexID%6;
        vec2 uv=vec2(k==1||k==2||k==4?1.:0.,k==2||k>=4?1.:0.);
        float width=.75+.54*cell.y;
        float sway=.003*flutter+.008*gust;
        tint=vec3(.86+.30*cell.x,.91+.19*cell.x,.87+.23*cell.y);
        float lean=.064*(cell.y-.5);
        float pixels=sun.w*tall/max(1.,length(vec2(d,groundFrame.z-.5*tall)));
        float detail=(1.-smoothstep(14.,24.,d))*smoothstep(85.,190.,pixels)
                      *(1.-smoothstep(21.,32.,groundFrame.z));
        if(grove==3){
          // Project a soft footprint down-sun onto the local relief.
          vec2 dir=length(sun.xy)<.001?vec2(0.,1.):-normalize(sun.xy);
          float stretch=clamp(length(sun.xy)/max(.2,sun.z),.1,2.4);
          int patchID=gl_VertexID/6;
          vec2 q=vec2(patchID%2,patchID/2)+uv-1.;
          at+=tall*(dir*(.36*stretch+(.40*stretch+.29)*q.y)+vec2(-dir.y,dir.x)*q.x*.33*width);
          z=dot(groundDetail.xy,at)+amplitude*(groundRipple(groundFrame.xy+at)-groundRipple(groundFrame.xy))+.087;
          crown=vec3(q,-2.);
          float fadeShadow=(1.-smoothstep(52.,76.,d))*(1.-smoothstep(67.,106.,groundFrame.z));
          tint=vec3(.25*smoothstep(-.05,.32,sun.z)*fadeShadow/(1.+.62*stretch));
        }else if(grove==1){
          // Retain the inner silhouette between levels. Rotate towards the
          // overhead projection only in a steep descent.
          float tilt=smoothstep(.42,.91,s);
          // Withdraw the baked stem only as its solid counterpart takes
          // over. Keep the junction below the first branch of each species.
          float joint=pine?(species==4.?.24:.045):(species==2.?.15:.24);
          uv.y=mix(joint*smoothstep(.72,1.,detail)*(1.-tilt),1.,uv.y);
          // In plan view the crown is anchored in map space. Mirror the
          // footprint after undoing camera yaw, just like district trees.
          vec2 offset=right*(uv.x-.5)+along*(.5-uv.y);
          crownTop=vec2(cell.x>.5?-offset.x:offset.x,-offset.y)+.5;
          float x=mix((uv.x-.5)*width+uv.y*(sway+lean),uv.x-.5,tilt);
          at+=tall*(right*x+along*(.5-uv.y)*tilt);
          at+=along*(1.-tilt)*(uv.y-joint)*.052*tall;
          z+=tall*mix(uv.y,.56,tilt)-.12;
          crown=vec3(cell.x>.5?1.-uv.x:uv.x,uv.y,species);
          tint*=mix(.58+.40*uv.y+.23*x*dot(sun.xy,right),.78,tilt);
        }else{
          // Six tapered trunk faces and 24 branch sprays in staggered whorls.
          // Their length varies continuously with the projected size.
          if(detail<.01)return;
          float limb=float(gl_VertexID/6)-6.;
          if(limb<0.){
            int corner=(gl_VertexID/6+int(uv.x))%6;
            vec2 axis=vec2(cos(cell.y),sin(cell.y));
            vec2 stem=mat2(axis,vec2(-axis.y,axis.x))*trunk[2*corner+int(uv.y)];
            float y=uv.y*(pine?.40:.53);
            float radius=pine?.014:(species==1.?.012:.020);
            at+=tall*(stem*radius*width*detail+right*(sway+lean)*y);
            z+=tall*y-.17;
            tint=(species==1.?vec3(.46,.43,.38):vec3(.24,.18,.13))*
                 (.57+.36*max(0.,dot(normalize(stem),sun.xy))-.12*uv.y);
            crown=vec3((limb+uv.x)/6.,uv.y,-3.);
          }else{
            vec3 seed=hash3(147.*cell.xy+limb*7.31);
            float a=limb*2.399963+cell.y*6.28+.47*seed.y;
            vec2 dir=vec2(cos(a),sin(a));
            float t=(limb+seed.x)/24.;
            float low=pine?(species==4.?.35:.17):(species==2.?.24:.34);
            float base=mix(low,.845,t);
            float reach=(pine?mix(.24,.065,t):.25-.52*(t-.46)*(t-.46))*(.85+.52*seed.z)*width*detail;
            // Roll each spray about its own woody axis. Project its width
            // perpendicular to the actual ray from the eye to the branch,
            // so oblique boughs do not collapse into parallel slivers.
            float lift=pine?(.16*t-.058):(.095+.095*(1.-t));
            vec3 limbAxis=vec3(dir*reach,lift*detail);
            vec3 root=vec3(at,z+base*tall-groundFrame.z);
            vec3 side=cross(limbAxis,normalize(root));
            float visibleLength=length(side);
            side*=min(1.16,reach/max(.001,visibleLength));
            vec3 offset=limbAxis*uv.y+side*(uv.x-.5);
            float y=base+offset.z;
            at+=tall*(offset.xy+right*(sway+lean)*y);
            z+=tall*y;
            crown=vec3(uv,pine?14.+step(.5,seed.y):(species==1.?13.:12.));
            tint*=.31+.25*t+.15*max(0.,dot(sun.xy,dir))+.51*uv.y;
          }
        }
        z-=groundFrame.z;
        // Where the districts have cleared terrain depth, check the
        // intervening relief along the actual sightline. The plane term
        // is linear and only the unresolved height ripple needs sampling.
        if((district.x!=0.||district.y!=0.)&&d>8.&&groundFrame.z<12.){
          float eye=groundRipple(groundFrame.xy);
          float rise=z-dot(groundDetail.xy,at);
          clearance=groundFrame.z+min(.42*rise-amplitude*(groundRipple(groundFrame.xy+.42*at)-eye),
                                      .78*rise-amplitude*(groundRipple(groundFrame.xy+.78*at)-eye));
        }
      }else{
        float blade=float(gl_VertexID/3);
        float k=float(gl_VertexID%3);
        float top=step(1.5,k);
        vec3 seed=hash3(231.1*cell.xy+blade*6.79);
        float fade=groundDetail.z*green*(1.-smoothstep(.47,1.,d/tile.w))*(1.-smoothstep(4.,21.,groundFrame.z));
        if(beyond)fade*=smoothstep(.049,.10,d/weather.w);
        float h=(.072+.32*size*size)*(.49+.66*seed.x)*fade*bank;
        vec2 lean=seed.yz-.5;
        // A broad travelling gust and out-of-phase tips, without stretching
        // blades in strong wind. Darker roots supply self-occlusion.
        vec2 bend=lean*1.35+vec2(.17*flutter+.28*gust,.10*gust);
        vec3 tip=normalize(vec3(bend,1.))*h;
        vec2 offset=lean*.12+top*tip.xy;
        offset+=right*((2.*k-1.)*(1.-top)*(.009+.012*seed.z)*fade*(beyond?2.3:1.));
        at+=offset;
        z+=tip.z*top-.023*(1.-top)-groundFrame.z;
        vec3 grass=mix(vec3(.145,.21,.057),vec3(.51,.56,.24),.32*seed.y+.68*size);
        vec3 dry=mix(grass,vec3(.72,.60,.36),smoothstep(.71,.95,cell.y)*.7);
        tint=dry*(.46+.69*top)*(.74+.34*seed.x+.09*top*gust);
      }
      float back=dot(at,along);
      vec2 screen=vec2(dot(at,right),-s*back+c*z);
      float w=-c*back-s*z;
      float depth=w>.012?(w-2.)*w/(w+2.):-w-.02;
      if(tree&&(district.x!=0.||district.y!=0.))depth=w*.99999-.42;
      gl_Position=vec4(screen*lens.xy+lens.zw*w,depth,w);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint,crown;
    in vec2 crownTop;
    in float clearance;
    uniform vec4 light;
    uniform highp sampler2D ridgeMap;
    uniform vec4 basis;
    ${foliageGLSL}
    out vec4 color;
    void main(){
      if(clearance<0.)discard;
      vec3 rgb=tint;
      float kind=round(crown.z);
      if(kind>=0.){
        vec4 leaf=foliageSample(kind,crown.xy);
        if(kind<6.&&basis.z>.42){
          vec4 top=foliageSample(kind+6.,crownTop);
          if(any(greaterThan(abs(crownTop-.5),vec2(.5))))top.a=0.;
          float w=smoothstep(.42,.91,basis.z);
          vec2 weights=vec2((1.-w)*leaf.a,w*top.a);
          leaf.a=weights.x+weights.y;
          leaf.rgb=(weights.x*leaf.rgb+weights.y*top.rgb)/max(.001,leaf.a);
        }
        float footprint=max(fwidth(crown.x),fwidth(crown.y));
        if(leaf.a<mix(.48,.16,smoothstep(.005,.062,footprint)))discard;
        rgb*=leaf.rgb;
      }else if(kind== -2.){
        color=vec4(0.,0.,0.,light.a*tint.r*(1.-smoothstep(.02,1.,dot(crown.xy,crown.xy))));
        return;
      }else if(kind== -3.){
        vec2 bark=vec2(crown.x,.41*crown.y);
        float groove=texture(ridgeMap,bark*.25).r;
        float grain=texture(ridgeMap,bark+groove*.02).r;
        rgb*=.53+.60*groove+.42*grain;
      }
      color=vec4(rgb*light.rgb,kind== -1.?1.:light.a);
    }`);
  return job.program;
}
function createMeadow(gl,main,preload=false){
  const tiles=new Float32Array(101*4);
  let pending=false,program=null,u,geometry,release=0;
  async function prepare(warming=false){
    pending=true;
    try{
      const batch=createShaderBatch(gl),p=meadowProgram(gl,batch);
      await batch.ready();
      if(gl.isContextLost())return;
      program=p;
      u=Object.fromEntries(['ridgeMap','mosaic','closeHeight','coastAxes','patchUV','tiles[0]','groundFrame','groundDetail','lens','basis','weather','light','grove','sun','foliage','landUse','tileEye','district','pages[0]']
        .map(k=>[k,gl.getUniformLocation(program,k)]));
      dirty=true;
    }catch(error){
      // One demand attempt after a failed optional warm-up, never a retry
      // loop on every frame if the device cannot compile this program.
      if(warming){pending=false;dirty=true}
      console.warn(error);
    }
  }
  // Keep the prelinked pass across repeated descents, like the ground
  // program. The vertex shader needs no vertex buffers for the clumps.
  if(preload)prepare(true);
  function visible(f,fields,woods){
    const elevation=f.gain>0?f.floor/f.gain:0;
    const show=f.blend>.99&&f.alt*20000000<(woods?218:21)&&fields[0].texture&&elevation>1e-6&&elevation<.121;
    if(!show){
      if(program&&!preload&&!release)release=setTimeout(()=>{
        geometry?.dispose();geometry=null;
        releaseMapProgram(gl,program);program=null;pending=false;release=0;
      },4500);
      return false;
    }
    if(release){clearTimeout(release);release=0}
    if(!pending)prepare();
    return !!program;
  }
  function draw(v,o,sky,patch,fields,axes){
    geometry??=new THREE.InstancedBufferGeometry();
    const f=v.flight;
    gl.useProgram(program);
    gl.uniform1i(u.landUse,2);
    gl.uniform4f(u.district,0,0,0,0);
    gl.uniform1i(u.ridgeMap,14);gl.uniform1i(u.mosaic,8);
    gl.uniform1i(u.closeHeight,13);gl.uniformMatrix4x2fv(u.coastAxes,false,axes);
    gl.uniform3f(u.patchUV,(patch[0]+f.ex*patch[2]*OUTER_RATIO)*patch[3],
      (patch[1]+f.ey*patch[2]*OUTER_RATIO)*patch[3],patch[2]*OUTER_RATIO*patch[3]/(MODEL_RADIUS_KM*1000));
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight);
    gl.uniform4f(u.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*f.y0/innerHeight);
    gl.uniform4f(u.basis,Math.cos(v.a),-Math.sin(v.a),v.s,v.c);
    const n=innerWidth<700||navigator.deviceMemory<=4?70:112;
    gl.uniform4f(u.weather,o.waveTime,f.gain*20000000,(f.z+f.D*v.s-f.alt)/f.gain,n);
    const lat=Carto.latitude(Math.min(.99,Math.hypot(f.ex,f.ey)));
    const lon=Carto.inverse(lat,Math.atan2(f.ex,f.ey)/RAD);
    const {east,south,alt}=districtLight(sky.sun,lat*RAD,lon);
    const day=o.shading?ease01((alt+.19)/.44):1;
    const b=o.brightness*.01;
    const reveal=o.woods?bindFoliage(gl,u.foliage,12):0;
    gl.uniform4f(u.light,b*(.115+.885*day),b*(.19+.81*day),b*(.30+.7*day),reveal);
    groundFrame(gl,u.groundFrame,u.groundDetail,fields,f);
    const material=mapEngines.get(gl).materials.get(program);
    const pass=(id,vertices,roots)=>{
      gl.uniform1i(u.grove,id);
      geometry.setDrawRange(0,vertices);
      geometry.instanceCount=roots;
      renderMapMesh(gl,geometry,material);
    };
    const h=f.alt*MODEL_RADIUS_KM*1000,rx=Math.cos(v.a),ry=-Math.sin(v.a);
    const spread=Math.max(f.x0,innerWidth-f.x0)/focal;
    const count=meadowTiles(tiles,n,rx,ry,v.s,v.c,h,spread);
    if(count){
      gl.uniform4fv(u['tiles[0]'],tiles,0,count);
      pass(0,18,count/4*196);
    }
    gl.useProgram(main);
    if(!reveal)return;
    // The district starts a new depth buffer. Insert the canopy there
    // when present so distant traffic cannot be painted over a near trunk.
    // With no district, draw against the existing ray-marched depth.
    return function canopy(anchor,pages,skyFade){
      if(skyFade===1)return;
      gl.useProgram(program);
      if(anchor){
        const {m:[a,b,c,d],ox,oy}=anchor,det=a*d-b*c;
        gl.uniform2fv(u['pages[0]'],pages);
        gl.uniform4f(u.district,d/det,-b/det,-c/det,a/det);
        gl.uniform2f(u.tileEye,ox,oy);
      }
      const bearing=Math.atan2(f.ex,f.ey);
      if(o.shading)gl.uniform4f(u.sun,east*Math.cos(bearing)+south*Math.sin(bearing),
        south*Math.cos(bearing)-east*Math.sin(bearing),alt,focal);
      else gl.uniform4f(u.sun,-.69,-.47,.66,focal);
      const groves=groveTiles(tiles,rx,ry,v.s,v.c,h,n<112);
      gl.uniform4fv(u['tiles[0]'],tiles,0,groves);
      const shadow=h<106&&(!o.shading||alt>-.05);
      if(shadow){
        material.depthWrite=false;material.blending=THREE.NormalBlending;material.transparent=true;
        pass(3,24,9*196);
        material.depthWrite=true;
      }
      if(shadow||reveal<1){
        material.blending=reveal<1?THREE.NormalBlending:THREE.NoBlending;
        material.transparent=reveal<1;
      }
      pass(1,6,groves/4*196);
      if(h<32)pass(2,180,196);
      if(reveal<1){material.blending=THREE.NoBlending;material.transparent=false}
      gl.useProgram(main);
    };
  }
  return {draw,visible};
}
