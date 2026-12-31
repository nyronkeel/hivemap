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
// Keep the nearest nine tiles even behind the eye so that moving
// across a zone boundary cannot evict nearby shadow casters.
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
// Use the worker's land-use mask to skip whole trees
// before submitting thousands of vertices that the shader would reject.
// At a fading seam or an ambiguous bilinear footprint let the GPU decide.
function urbanGround(anchor,pages,holes){
  const {m:[a,b,c,d],ox,oy}=anchor,det=a*d-b*c;
  return (x,y)=>{
    const u=ox+(x*d-y*c)/det,v=oy+(y*a-x*b)/det;
    if(u<0||v<0||u>=3||v>=3)return false;
    const i=6+(u|0)+5*(v|0),mask=holes[i];
    if(!mask||pages[2*i+1]<1)return false;
    const f=u%1,g=v%1;
    const sx=f<.32?-2:f>.68?2:0,sy=g<.32?-10:g>.68?10:0;
    const j=2*i+1;
    if(pages[j+sx]<1||pages[j+sy]<1||pages[j+sx+sy]<1)return false;
    const l=Math.max(0,32*f-.04|0),r=Math.min(31,32*f+.04|0);
    const t=Math.max(0,32*g-.04|0),bottom=Math.min(31,32*g+.04|0);
    return !((mask[t]|mask[bottom])&((1<<l)|(1<<r)));
  };
}
// Anchor the metre grid to the map. Shadows share these exact roots.
function woodlandRoots(roots,tiles,count,x,y,h,rx,ry,c,s,spread,blocked){
  const u=Math.floor(x/4),v=Math.floor(y/4);
  let length=0;
  for(let i=0;i<count;i+=4){
    const x0=u+tiles[i],y0=v+tiles[i+1],reach=tiles[i+3];
    for(let b=y0;b<y0+14;b++)for(let a=x0;a<x0+14;a++){
      let seed=Math.imul(a,374761393)^Math.imul(b,668265263);
      seed=Math.imul(seed^(seed>>>13),1274126177);
      seed=(seed^(seed>>>16))>>>0;
      if((seed&3)!==0)continue;
      const dx=4*a-x+.2+3.6*((seed>>>2)&255)/256;
      const dy=4*b-y+.2+3.6*((seed>>>10)&255)/256;
      const d2=dx*dx+dy*dy;
      if(d2>=reach*reach)continue;
      const back=dy*rx-dx*ry;
      if(d2>=76*76&&(back*c>h*s+24||
         Math.abs(dx*rx+dy*ry)>(Math.max(0,h*s-back*c)+22)*spread+18))continue;
      if(blocked?.(dx,dy))continue;
      const variant=Math.imul(seed^0x5ca0ae35,0x27d4eb2d)>>>0;
      roots[length++]=dx;roots[length++]=dy;
      roots[length++]=6+12*(seed>>>18)/16384;
      roots[length++]=(variant>>>8)/16777216;
    }
  }
  return length;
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
    out float variation;
    out float clearance;
    layout(location=0) in vec4 pos;
    layout(location=1) in vec4 extra;
    uniform vec2 dem;
    uniform float forestReach;
    ${treeShapeGLSL}
    ${districtHeightGLSL}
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
      variation=0.;clearance=1.;
      vec2 right=basis.xy,along=vec2(-right.y,right.x);
      float s=basis.z,c=basis.w;
      bool tree=grove!=0;
      float unit=0.,reach=forestReach;
      vec2 at;
      vec3 cell;
      if(tree){
        at=pos.xy;
        cell=hash3(vec2(pos.w,.717));
      }else{
        vec4 tile=tiles[gl_InstanceID/196];
        int local=gl_InstanceID%196;
        unit=tile.z;reach=tile.w;
        vec2 anchor=groundFrame.xy/unit;
        vec2 id=floor(anchor)+tile.xy+vec2(local%14,local/14);
        cell=hash3(mod(id,4096./unit));
        at=(id-anchor+cell.xy)*unit;
      }
      bool beyond=unit==.5;
      float d=length(at);
      if(d>reach||(grove==3&&d>=76.))return;
      if(grove!=3&&dot(at,along)*c>groundFrame.z*s+(tree?24.:.45))return;
      if(beyond&&d<weather.w*.049)return;
      vec2 point=groundFrame.xy+at;
      vec4 texel=textureLod(mosaic,patchUV.xy+at*patchUV.z,0.);
      vec3 hue=texel.rgb/max(.001,texel.a);
      float green=patchUV.z>0.?smoothstep(-.032,.04,hue.g-hue.r)*smoothstep(.0,.072,hue.g-hue.b):0.;
      float mapped=0.;
      vec2 st=tileEye+mat2(district.xy,district.zw)*at;
      bool sharedDEM=district.x!=0.||district.y!=0.;
      if(sharedDEM&&all(greaterThanEqual(st,vec2(0.)))&&all(lessThan(st,vec2(3.)))){
        int i=6+int(st.x)+5*int(st.y);
        vec2 page=pages[i];
        if(page.y>0.){
          vec2 root=fract(st);
          vec4 paint=textureLod(landUse,vec3(root,page.x),0.);
          mapped=mappedCover(i,root,page.y);
          // Plant only in the open between mapped features. Urban trees
          // own surveyed parks. Grass can still grow under their crowns.
          float cover=paint.a;
          // Both missing land-use data and open sea carry zero alpha.
          // On dry filler preserve the atlas vegetation and its density.
          bool lawn=cover>=.01&&paint.g>paint.r+.012&&paint.g>paint.b+.065;
          bool blocked=cover<.01?paint.b>paint.r:cover>.10&&(tree||!lawn);
          if(blocked&&cell.x<mapped)return;
          if(cover>.052&&tree&&cell.y<.92*mapped)return;
          if(lawn)green=mix(green,1.,mapped);
        }
      }
      if(green<(tree?.3:.15)||weather.z>.66)return;
      float bank=1.;
      if(coastAxes[2].x>0.){
        bank=smoothstep(.525,.56,coastCoverage(coastLocal(at)));
        if(bank<=0.)return;
      }
      float clump=textureLod(ridgeMap,point/64.,1.).r;
      float size=smoothstep(.15,.83,clump+.35*cell.z);
      // Reject the whole tree and its shadow before sampling terrain per vertex.
      if(tree){
        float fade=(1.-smoothstep(.76*reach,reach,d))*(1.-smoothstep(122.,218.,groundFrame.z));
        if(fade<.005)return;
        float stand=textureLod(ridgeMap,point/256.,2.).r;
        float density=smoothstep(.35,.61,clump*.50+stand*.50);
        if(cell.z>green*mix(.07,.96,density))return;
        clearance=fade*bank;
      }else if(size<.04||cell.z>.94)return;
      float amplitude=smoothstep(.15,7.,weather.z*weather.y)*(.74+min(3.,length(groundDetail.xy)*14.));
      float z=0.;
      if(mapped<1.)z=dot(groundDetail.xy,at)+amplitude*(groundRipple(point)-groundRipple(groundFrame.xy));
      if(mapped>0.)z=mix(z,elevation(st)*dem.x-dem.y+groundFrame.z,mapped);
      float flutter=sin(2.4*weather.x+dot(point,vec2(1.15355355,2.300971)));
      float gust=sin(.91*weather.x+dot(point,vec2(.073631,.047553)));
      if(tree){
        float tall=pos.z;
        float sway=.003*flutter+.008*gust;
        int k=gl_VertexID%6;
        vec2 uv=vec2(k==1||k==2||k==4?1.:0.,k==2||k>=4?1.:0.);
        if(grove==3){
          vec2 dir=length(sun.xy)<.001?vec2(0.,1.):-normalize(sun.xy);
          float stretch=clamp(length(sun.xy)/max(.2,sun.z),.1,2.4);
          int patchID=gl_VertexID/6;
          vec2 q=vec2(patchID%2,patchID/2)+uv-1.;
          at+=tall*(dir*(.36*stretch+(.40*stretch+.29)*q.y)+vec2(-dir.y,dir.x)*q.x*.33);
          z=dot(groundDetail.xy,at)+amplitude*(groundRipple(groundFrame.xy+at)-groundRipple(groundFrame.xy));
          if(mapped>0.)z=mix(z,elevation(tileEye+mat2(district.xy,district.zw)*at)*dem.x-dem.y+groundFrame.z,mapped);
          z+=.087;
          crown=vec3(q,-2.);
          float fadeShadow=(1.-smoothstep(52.,76.,d))*(1.-smoothstep(67.,106.,groundFrame.z));
          tint=vec3(.25*smoothstep(-.05,.32,sun.z)*fadeShadow/(1.+.62*stretch));
        }else if(grove==2){
          vec3 part=treeBranch(extra,sprig,pos.w,sway,tint);
          at+=part.xy*tall;
          z+=part.z*tall;
          crown=vec3(extra.w,sprig.w,-3.);
          variation=pos.w;
        }else{
          // Fixed in map space while the 3D assets are in flight.
          float a=43.89*pos.w+float(gl_VertexID/6)*1.57079633;
          float species=pos.w<.72?floor(pos.w*(3./.72)):3.+floor((pos.w-.72)*(3./.28));
          at+=tall*(vec2(cos(a),sin(a))*(uv.x-.5)+vec2(.73,.41)*sway*uv.y);
          z+=tall*uv.y-.12;
          crown=vec3(uv,min(5.,species));
          tint=vec3(.81+.19*cell.x);
        }
        z-=groundFrame.z;
      }else{
        float blade=float(gl_VertexID/3);
        float k=float(gl_VertexID%3);
        float top=step(1.5,k);
        vec3 seed=hash3(231.1*cell.xy+blade*6.79);
        float fade=groundDetail.z*green*(1.-smoothstep(.47,1.,d/reach))*(1.-smoothstep(4.,21.,groundFrame.z));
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
      if(sharedDEM)depth=w*.99999-.42;
      gl_Position=vec4(screen*lens.xy+lens.zw*w,depth,w);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 tint,crown;
    in float variation;
    in float clearance;
    uniform vec4 light,sun;
    ${foliageGLSL}
    ${treeSurfaceGLSL}
    out vec4 color;
    void main(){
      if(clearance<=0.)discard;
      vec3 rgb=tint;
      float kind=round(crown.z);
      if(kind>=0.){
        vec4 leaf=foliageSample(kind,crown.xy);
        float footprint=max(fwidth(crown.x),fwidth(crown.y));
        if(leaf.a<mix(.48,.16,smoothstep(.005,.062,footprint)))discard;
        rgb*=leaf.rgb;
      }else if(kind== -2.){
        color=vec4(0.,0.,0.,light.a*tint.r*(1.-smoothstep(.02,1.,dot(crown.xy,crown.xy))));
        return;
      }else if(kind== -3.){
        rgb=treeSurface(crown.xy,tint,sun.xyz,variation,smoothstep(-.04,.34,sun.z));
      }
      color=vec4(rgb*light.rgb,kind== -1.?1.:light.a*clearance);
    }`);
  return job.program;
}
function createMeadow(gl,main,preload=false){
  const tiles=new Float32Array(101*4);
  let pending=false,program=null,u,geometry,stands,release=0;
  async function prepare(warming=false){
    pending=true;
    try{
      const batch=createShaderBatch(gl),p=meadowProgram(gl,batch);
      await batch.ready();
      if(gl.isContextLost())return;
      program=p;
      u=Object.fromEntries(['ridgeMap','mosaic','closeHeight','coastAxes','patchUV','tiles[0]','groundFrame','groundDetail','lens','basis','weather','light','grove','sun','foliage','landUse','tileEye','district','pages[0]','heights','dem','forestReach']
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
    const show=f.blend>.99&&f.alt*20000000<(woods?218:21)&&fields[0].texture&&elevation>=0&&elevation<.66;
    if(!show){
      if(program&&!preload&&!release)release=setTimeout(()=>{
        geometry?.dispose();geometry=null;stands?.dispose();stands=null;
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
    gl.uniform1i(u.landUse,2);gl.uniform1i(u.heights,3);
    gl.uniform4f(u.district,0,0,0,0);
    gl.uniform1i(u.ridgeMap,14);gl.uniform1i(u.mosaic,8);
    gl.uniform1i(u.closeHeight,13);gl.uniformMatrix4x2fv(u.coastAxes,false,axes);
    gl.uniform3f(u.patchUV,(patch[0]+f.ex*patch[2]*OUTER_RATIO)*patch[3],
      (patch[1]+f.ey*patch[2]*OUTER_RATIO)*patch[3],patch[2]*OUTER_RATIO*patch[3]/(MODEL_RADIUS_KM*1000));
    const focal=f.D*f.scale*Math.min(innerWidth,innerHeight);
    gl.uniform4f(u.lens,2*focal/innerWidth,2*focal/innerHeight,2*f.x0/innerWidth-1,1-2*f.y0/innerHeight);
    gl.uniform4f(u.basis,Math.cos(v.a),-Math.sin(v.a),v.s,v.c);
    const n=innerWidth<700||navigator.deviceMemory<=4?70:112;
    gl.uniform4f(u.weather,o.waveTime,f.gain*20000000,f.gain>0?f.floor/f.gain:0,n);
    const lat=Carto.latitude(Math.min(.99,Carto.chartRadius(f.ex,f.ey,Math.hypot(f.ex,f.ey),true)));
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
    // Grass, trees and ground must all test against the same depth buffer.
    // Wait until the district has chosen its pose and cleared world depth.
    gl.useProgram(main);
    if(!count&&!reveal)return;
    return function canopy(anchor,pages,terrain){
      gl.useProgram(program);
      if(anchor){
        const {m:[a,b,c,d],ox,oy}=anchor,det=a*d-b*c;
        gl.uniform2fv(u['pages[0]'],pages);
        gl.uniform4f(u.district,d/det,-b/det,-c/det,a/det);
        gl.uniform2f(u.tileEye,ox,oy);
        gl.uniform2f(u.dem,terrain.level,terrain.eyeHeight);
      }
      if(count){
        gl.uniform4fv(u['tiles[0]'],tiles,0,count);
        pass(0,18,count/4*196);
      }
      if(!reveal){gl.useProgram(main);return}
      const bearing=Math.atan2(f.ex,f.ey);
      if(o.shading)gl.uniform4f(u.sun,east*Math.cos(bearing)+south*Math.sin(bearing),
        south*Math.cos(bearing)-east*Math.sin(bearing),alt,focal);
      else gl.uniform4f(u.sun,-.69,-.47,.66,focal);
      const groves=groveTiles(tiles,rx,ry,v.s,v.c,h,n<112);
      const radius=MODEL_RADIUS_KM*1000;
      const models=foliageCache.get(gl)?.models;
      if(!stands){
        stands=new THREE.InstancedBufferGeometry();
        stands.setAttribute('pos',new THREE.InstancedBufferAttribute(new Float32Array(81*196*4),4)
          .setUsage(THREE.DynamicDrawUsage));
      }
      const attr=stands.attributes.pos,roots=attr.array;
      const blocked=anchor&&urbanGround(anchor,pages,terrain.holes);
      const length=woodlandRoots(roots,tiles,groves,f.ex*radius,f.ey*radius,h,rx,ry,v.c,v.s,spread,blocked);
      if(length){
        const shadow=h<106&&(!o.shading||alt>-.05);
        gl.uniform1f(u.forestReach,tiles[3]);
        if(shadow||!models){
          attr.clearUpdateRanges();
          attr.addUpdateRange(0,length);
          attr.needsUpdate=true;
          stands.instanceCount=length/4;
        }
        material.blending=THREE.NormalBlending;material.transparent=true;
        if(shadow){
          material.depthWrite=false;
          gl.uniform1i(u.grove,3);
          stands.setDrawRange(0,24);
          renderMapMesh(gl,stands,material);
          material.depthWrite=true;
        }
        if(models){
          models.bind();
          gl.uniform1i(u.grove,2);
          for(let i=0;i<length;i+=4){
            const x=roots[i],y=roots[i+1],height=roots[i+2];
            const back=y*rx-x*ry;
            if(back*v.c>h*v.s+height+6||
              Math.abs(x*rx+y*ry)>(Math.max(0,h*v.s-back*v.c)+height+6)*spread+height)continue;
            models.plant(material,x,y,height,roots[i+3],x*x+y*y+h*h,focal);
          }
          models.finish(material);
          gl.activeTexture(gl.TEXTURE12);
          gl.bindTexture(gl.TEXTURE_2D,foliageCache.get(gl).texture);
        }else{
          gl.uniform1i(u.grove,1);
          stands.setDrawRange(0,12);
          renderMapMesh(gl,stands,material);
        }
        material.blending=THREE.NoBlending;material.transparent=false;
      }
      gl.useProgram(main);
    };
  }
  return {draw,visible};
}
