'use strict';
// Millimetre-quantized glTF parts from source/city-models.py. Each is
// expanded once into its parent's existing instanced geometry. Separate
// facets preserve the hard metal edges between adjacent painted panels.
function streetDetail(vertices,indices,[points,faces]){
  for(const [a,b,c,finish] of faces){
    const p=points[a],q=points[b],r=points[c];
    const x=(q[1]-p[1])*(r[2]-p[2])-(q[2]-p[2])*(r[1]-p[1]);
    const y=(q[2]-p[2])*(r[0]-p[0])-(q[0]-p[0])*(r[2]-p[2]);
    const z=(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
    const n=Math.hypot(x,y,z),k=vertices.length/7;
    for(const t of [p,q,r])vertices.push(t[0]*.001,t[1]*.001,t[2]*.001,x/n,y/n,z/n,finish);
    indices.push(k,k+1,k+2);
  }
}

// Compact five-door hatch, in metres. +X is the nose. The contact patch
// sits on z=0. Keep creases between material groups, smooth curved panels.
function streetCar(){
  const vertices=[],indices=[],corners=new Map();
  const up=[0,0,1],down=[0,0,-1];
  const opposite=([x,y,z])=>[x,-y,z];
  const along=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  const shift=([x,y,z],dx,dy,dz)=>[x+dx,y+dy,z+dz];
  let face=0;
  function panel(mat,axis,points,group=++face){
    const ids=points.map(p=>{
      const key=group+':'+mat+':'+p;
      if(corners.has(key))return corners.get(key);
      const i=vertices.length/7;
      corners.set(key,i);vertices.push(...p,0,0,0,mat);return i;
    });
    const [a,b,c]=points;
    const nx=(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]);
    const ny=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
    const nz=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    if(nx*axis[0]+ny*axis[1]+nz*axis[2]<0)ids.push(...ids.splice(1).reverse());
    for(let i=1;i<ids.length-1;i++){
      const tri=[ids[0],ids[i],ids[i+1]];
      indices.push(...tri);
      // Angle weighting makes the highlight independent of the diagonal
      // used to split a panel or a ten-sided tyre.
      for(let j=0;j<3;j++){
        const k=tri[j]*7,l=tri[(j+1)%3]*7,m=tri[(j+2)%3]*7;
        const a=vertices[l]-vertices[k],b=vertices[l+1]-vertices[k+1],c=vertices[l+2]-vertices[k+2];
        const d=vertices[m]-vertices[k],e=vertices[m+1]-vertices[k+1],f=vertices[m+2]-vertices[k+2];
        const x=b*f-c*e,y=c*d-a*f,z=a*e-b*d,n=Math.hypot(x,y,z);
        const weight=Math.atan2(n,a*d+b*e+c*f)/n;
        vertices[k+3]+=x*weight;vertices[k+4]+=y*weight;vertices[k+5]+=z*weight;
      }
    }
  }
  function wheel(x,s){
    const side=[0,s,0],ring=[],inner=[],hub=[];
    for(let i=0;i<10;i++){
      const a=i*Math.PI/5,u=Math.cos(a),v=Math.sin(a);
      const z=Math.max(0,.319*(v+Math.cos(Math.PI/10)));
      ring.push([x+.319*u,s*.858,z]);
      inner.push([x+.319*u,s*.666,z]);
      hub.push([x+.213*u,s*.866,.319*Math.cos(Math.PI/10)+.213*v]);
    }
    panel(2,[0,-s,0],inner);
    const centre=[x,s*.879,.319*Math.cos(Math.PI/10)];
    for(let i=0;i<10;i++){
      const j=(i+1)%10,t=(i+.5)*Math.PI/5;
      panel(2,[Math.cos(t),0,Math.sin(t)],[inner[i],inner[j],ring[j],ring[i]],'tread');
      panel(2,side,[ring[i],ring[j],hub[j],hub[i]],'wall');
      panel(i%2?2:3,side,[hub[i],hub[j],centre],'rim');
    }
  }
  const sill=[[-2.01,.673,.176],[-1.668,.815,.176],[-.952,.815,.176],
    [.952,.815,.176],[1.668,.815,.176],[2.012,.678,.176]];
  const belt=[[-2.035,.728,.735],[-1.73,.852,.791],[-1.31,.865,.797],
    [-.94,.865,.784],[.945,.862,.736],[1.31,.866,.724],[1.72,.839,.675],[2.032,.702,.575]];
  const glass=(x,z)=>[x,.796-.275*(z-.87),z];
  const deck=[[-1.965,.682,.856],glass(-1.73,.93),glass(.929,.819),
    [1.73,.77,.744],[1.95,.653,.683]];
  const roof=[glass(-1.12,1.399),glass(.135,1.396)];
  for(const s of [-1,1]){
    const mirror=p=>s>0?p:opposite(p),side=[0,s,0];
    const a=sill.map(mirror),b=belt.map(mirror),c=deck.map(mirror),r=roof.map(mirror);
    const skin=(...points)=>panel(0,side,points,'flank');
    skin(a[0],a[1],b[1],b[0]);
    skin(a[2],a[3],b[4],b[3]);
    skin(a[4],a[5],b[7],b[6]);
    for(const i of [1,3]){
      const k=i===1?2:5,x=b[k][0],arch=[a[i]];
      for(let j=0;j<=5;j++){
        const t=Math.PI*(1-j/5);
        arch.push([x+.358*Math.cos(t),s*(.82+.025*Math.sin(t)),.318+.352*Math.sin(t)]);
      }
      arch.push(a[i+1]);
      panel(2,side,arch);
      for(let j=1;j<arch.length;j++)skin(arch[j-1],arch[j],b[j<4?k-1:j>4?k+1:k]);
      skin(b[k-1],arch[3],b[k]);
      skin(b[k],arch[4],b[k+1]);
      wheel(x,s);
    }
    // The stamped shoulder runs above both wheel arches into the lights.
    const bevel=(...points)=>panel(0,up,points,'shoulder');
    bevel(b[0],b[1],c[1],c[0]);
    bevel(c[1],b[1],b[2]);bevel(c[1],b[2],b[3]);
    bevel(c[1],b[3],b[4],c[2]);
    bevel(c[2],b[4],b[5]);bevel(c[2],b[5],b[6],c[3]);
    bevel(c[3],b[6],b[7],c[4]);
    // A, B and C pillars are solid parts of the shell. No coplanar decals.
    const pane=(x,z)=>mirror(glass(x,z));
    const l=[pane(-1.466,.946),pane(-.483,.906),pane(-.385,.902),pane(.741,.855)];
    const h=[pane(-1.041,1.328),pane(-.552,1.349),pane(-.454,1.349),pane(.103,1.325)];
    panel(0,side,[c[1],l[0],h[0],r[0]]);
    panel(0,side,[c[2],l[3],h[3],r[1]]);
    for(let i=0;i<3;i++)panel(i===1?2:1,side,[l[i],l[i+1],h[i+1],h[i]],'lights');
    panel(0,side,[r[0],h[0],h[1],h[2]]);
    panel(0,side,[r[1],r[0],h[2],h[3]]);
    panel(2,side,[c[1],c[2],l[3],l[2],l[1],l[0]]);
    // Streamlined mirror with an inboard heel and a dark lower lip.
    const foot=[.73,.774*s,.879],cap=[.682,.894*s,.964];
    const lip=[[.533,.786,.878],[.542,.952,.887],[.56,.943,.984],[.551,.799,.971]].map(mirror);
    panel(1,[-1,0,0],lip);
    panel(2,down,[foot,lip[0],lip[1]]);
    panel(0,side,[lip[1],lip[2],cap]);
    panel(0,up,[lip[2],lip[3],cap]);
    panel(0,[1,0,0],[cap,lip[1],foot]);
    panel(2,[0,-s,0],[lip[0],foot,cap,lip[3]]);
  }
  function span(p,q,mat,axis){
    panel(mat,axis,[p,q,opposite(q),opposite(p)]);
  }
  for(let i=0;i<5;i++)span(sill[i],sill[i+1],2,down);
  const rail=roof.map(([x,y,z])=>[x,y-.071,z+.024]);
  span(rail[0],rail[1],0,up);
  for(const mirror of [p=>p,opposite])panel(0,up,[rail[0],rail[1],roof[1],roof[0]].map(mirror));
  for(const s of [-1,1]){
    const front=s===1,axis=[s,0,0],base=sill[front?5:0],crease=belt[front?7:0],edge=deck[front?4:0];
    const top=roof[front?1:0],bottom=deck[front?2:1];
    const narrow=(p,y)=>[p[0],y,p[2]];
    const crown=rail[front?1:0];
    span(crown,bottom,1,axis);
    for(const mirror of [p=>p,opposite])panel(0,axis,[top,bottom,crown].map(mirror));
    span(bottom,deck[front?3:0],0,up);
    if(front)span(deck[3],deck[4],0,up);
    const toe=[s*2.114,.43,.176],nose=[s*2.15,.415,crease[2]-.034],bonnet=[s*2.075,.37,edge[2]+.012];
    const tag=t=>shift(narrow(along(toe,nose,t),.243),s*.004,0,0);
    const trim=front?2:0,low=tag(front?.39:.35),high=tag(front?.67:.57);
    span(toe,low,trim,axis);
    span(high,nose,trim,axis);
    span(low,high,6,axis);
    span(nose,bonnet,front?0:5,axis);
    for(const mirror of [p=>p,opposite]){
      panel(trim,axis,[toe,nose,high,low].map(mirror));
      panel(0,axis,[toe,nose,crease,base].map(mirror));
      panel(front?4:5,axis,[nose,bonnet,edge,crease].map(mirror));
    }
    span(toe,base,2,down);
    span(bonnet,edge,0,up);
  }
  for(let i=3;i<vertices.length;i+=7){
    const n=Math.hypot(vertices[i],vertices[i+1],vertices[i+2]);
    for(let j=0;j<3;j++)vertices[i+j]/=n;
  }
  streetDetail(vertices,indices,/* glTF spoiler */[[[-1212,-560,1390],[-1212,-560,1424],[-1090,-560,1411],[-1115,-560,1378],[-1288,-225,1440],[-1090,-225,1427],[-1115,-225,1378],[-1288,225,1440],[-1090,225,1427],[-1115,225,1378],[-1212,560,1390],[-1212,560,1424],[-1090,560,1411],[-1115,560,1378],[-1288,-225,1406],[-1288,225,1406]],[[3,2,1,0],[3,1,0,0],[1,2,5,0],[1,5,4,0],[2,3,6,0],[2,6,5,0],[4,5,8,0],[4,8,7,0],[5,6,9,0],[5,9,8,0],[7,8,12,0],[7,12,11,0],[8,9,13,0],[8,13,12,0],[10,11,12,0],[10,12,13,0],[3,0,14,2],[3,14,6,2],[0,1,4,2],[0,4,14,2],[6,14,15,2],[6,15,9,2],[9,15,10,2],[9,10,13,2],[15,7,11,2],[15,11,10,2],[14,4,7,5],[14,7,15,5]]]/* end spoiler */);
  // Soft contact under the chassis uses the same slope as the wheels.
  const k=vertices.length/7;
  for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,1]])vertices.push(2.89*x,1.35*y,.026,x,y,0,10);
  indices.push(k,k+1,k+2,k+2,k+1,k+3);
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)};
}

// A tapered street light with a curved neck over the carriageway. The last
// four vertices are a small camera-facing halo, occluded like the fixture.
function streetLamp(){
  const vertices=[],indices=[];
  function ring(y,z,r,angle,connect){
    const c=Math.cos(angle),s=Math.sin(angle),first=vertices.length/7;
    for(let i=0;i<8;i++){
      const u=Math.cos(i*Math.PI/4),v=Math.sin(i*Math.PI/4);
      vertices.push(r*u,y+r*c*v,z+r*s*v,u,c*v,s*v,7);
      if(connect){
        const a=first+i,b=first+(i+1)%8;
        indices.push(a-8,b-8,a,b-8,b,a);
      }
    }
  }
  ring(0,-.12,.154,0,false);
  for(const p of [[0,.12,.15,0],[0,.18,.094,0],[0,6.12,.053,0],[-.063,6.37,.05,.52],
    [-.25,6.56,.047,1.05],[-.49,6.64,.044,1.48],[-.89,6.66,.044,1.57]])ring(...p,true);
  streetDetail(vertices,indices,/* glTF luminaire */[[[-132,-1485,6560],[132,-1485,6560],[176,-1420,6560],[176,-1019,6560],[104,-914,6560],[-104,-914,6560],[-176,-1019,6560],[-176,-1420,6560],[-14,-1485,6560],[14,-1485,6560],[14,-914,6560],[-14,-914,6560],[-174,-1544,6620],[174,-1544,6620],[218,-1479,6620],[218,-836,6620],[146,-731,6620],[-146,-731,6620],[-218,-836,6620],[-218,-1479,6620],[-82,-1465,6740],[82,-1465,6740],[126,-1400,6740],[126,-875,6740],[54,-770,6740],[-54,-770,6740],[-126,-875,6740],[-126,-1400,6740]],[[8,11,10,7],[8,10,9,7],[7,0,12,7],[7,12,19,7],[12,0,8,7],[9,1,13,7],[12,8,9,7],[9,13,12,7],[1,2,14,7],[1,14,13,7],[2,3,15,7],[2,15,14,7],[3,4,16,7],[3,16,15,7],[16,4,10,7],[11,5,17,7],[16,10,11,7],[11,17,16,7],[5,6,18,7],[5,18,17,7],[6,7,19,7],[6,19,18,7],[19,12,20,7],[19,20,27,7],[12,13,21,7],[12,21,20,7],[13,14,22,7],[13,22,21,7],[14,15,23,7],[14,23,22,7],[15,16,24,7],[15,24,23,7],[16,17,25,7],[16,25,24,7],[17,18,26,7],[17,26,25,7],[18,19,27,7],[18,27,26,7],[27,20,21,7],[21,22,23,7],[23,24,25,7],[25,26,27,7],[27,21,23,7],[23,25,27,7],[11,8,0,8],[0,7,6,8],[6,5,11,8],[0,6,11,8],[1,9,10,8],[10,4,3,8],[3,2,1,8],[10,3,1,8]]]/* end luminaire */);
  const k=vertices.length/7;
  for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,1]])vertices.push(0,-1.2,6.535,x,y,0,9);
  indices.push(k,k+1,k+2,k+2,k+1,k+3);
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)};
}

function streetProgram(gl,batch,options){
  const job=batch.begin('street-objects',options);
  job.shader(gl.VERTEX_SHADER,`#version 300 es
  precision highp float;
  in vec3 position,normal;
  in float part;
  in vec4 base,axis;
  uniform vec4 lens,basis;
  out vec3 face,ray,paint,model;
  out vec2 decal;
  flat out float id,opacity;
  vec3 lacquer(float k){
    if(k<.23)return vec3(.82,.83,.83);
    if(k<.45)return vec3(.13,.162,.204);
    if(k<.65)return vec3(.5,.53,.54);
    if(k<.77)return vec3(.69,.155,.091);
    if(k<.88)return vec3(.087,.314,.455);
    if(k<.94)return vec3(.129,.334,.292);
    return vec3(.46,.26,.12);
  }
  void main(){
    id=part;opacity=base.w;
    paint=lacquer(axis.w);
    vec2 side=basis.xy,back=vec2(-side.y,side.x);
    float c=cos(axis.x),s=sin(axis.x);
    mat2 turn=mat2(c,s,-s,c);
    vec3 p=position;
    model=p;
    decal=normal.xy;
    // Drive along the DEM slope while keeping poles vertical.
    if(axis.w<1.){
      // Share wheel arches and running gear. Change the wheelbase and
      // the height and rake of the cabin above the belt line.
      float style=fract(17.37*axis.w);
      float cabin=smoothstep(.72,1.39,p.z);
      p.x+=cabin*(style-.35)*clamp(p.x*1.65,-.61,.3);
      p.x*=.93+.155*style;
      p.z+=cabin*(style-.26)*.345;
    }
    p.z+=dot(p.xy,axis.yz);
    vec3 world=vec3(turn*p.xy,p.z)+base.xyz;
    vec3 n=normal;
    // Keep curvature in car space when the street turns. Discriminate
    // windscreens from the side glass and mirrors using the panel normal.
    if(id==1.){
      bool pane=abs(n.y)<.01&&abs(n.x)>.48;
      decal=vec2(pane?sign(n.x):0.,axis.w);
      if(pane){
        n.y+=model.y*.31;
        n.z+=(model.z-1.15)*.46;
      }else n.xy+=vec2(.078*(model.x+.31),0.);
    }else if(id==6.)decal.x=axis.w;
    face=vec3(turn*(n.xy-axis.yz*n.z),n.z);
    float along=dot(world.xy,back);
    float w=-basis.w*along-basis.z*world.z;
    vec2 screen=vec2(dot(world.xy,side),-basis.z*along+basis.w*world.z);
    if(id==9.)screen+=decal*(.78+min(1.7,.015*w));
    gl_Position=vec4(screen*lens.xy+lens.zw*w,w*.99999-.42,w);
    ray=world;
  }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
  precision highp float;
  uniform vec4 light,solar,weather;
  uniform highp sampler2DArray occlusion;
  uniform vec4 shadowFrame;
  uniform float shadowAmount;
  in vec3 face,ray,paint,model;
  in vec2 decal;
  flat in float id,opacity;
  out vec4 color;
  void main(){
    if(opacity<.005)discard;
    if(id==9.){
      float a=opacity*solar.w*.88*max(0.,1.-length(decal));
      if(a<.105)discard;
      color=vec4(1.,.72,.35,a*a);return;
    }
    if(id==10.){
      vec2 d=max(abs(decal)-vec2(.52,.44),0.)*vec2(1.3,1.);
      float a=opacity*(1.-smoothstep(.126,.52,length(d)));
      if(a<.02)discard;
      color=vec4(vec3(.026,.036,.049)*light.rgb,.81*a);return;
    }
    vec3 n=normalize(face),view=-normalize(ray);
    vec3 p=vec3(model.x,abs(model.y),model.z);
    vec3 width=fwidth(p);
    // Wrap the reflection across a pressed panel or a curved windscreen.
    if(id<2.)n=normalize(n+vec3(.0,.0,.077*sin(p.z*8.4)+.059*p.y)+
      vec3(ray.xy*inversesqrt(dot(ray,ray))*.072*p.y,0.));
    vec3 reflected=reflect(-view,n);
    float fresnel=1.-clamp(dot(view,n),0.,1.);
    fresnel*=fresnel;fresnel*=fresnel;
    float z=reflected.z;
    float street=reflected.x*4.+reflected.y*2.+reflected.y*reflected.x*9.;
    float roof=.24+.11*sin(street*2.)+.07*sin(street*4.);
    vec3 sky=mix(vec3(.79,.85,.91),vec3(.36,.49,.63),smoothstep(.12,1.,z));
    sky+=.074*sin(street+3.*z);
    vec3 buildings=vec3(.14,.164,.19)+.05*sin(street*9.);
    sky=mix(buildings,sky,smoothstep(roof-.06,roof+.06,z));
    float exposure=(1.-weather.x*.54)*smoothstep(.0,.28,solar.z);
    // Sample the same cached building and canopy shadow as the road.
    float shade=0.;
    if(shadowAmount>0.){
      vec2 q=shadowFrame.xy+mat2(shadowFrame.z,-shadowFrame.w,shadowFrame.w,shadowFrame.z)*ray.xy;
      float fade=1.-smoothstep(.40,.50,max(abs(q.x),abs(q.y)));
      shade=texture(occlusion,vec3(q+.5,0.)).r*fade*shadowAmount;
      exposure*=1.-shade;
    }
    float key=max(0.,dot(n,solar.xyz))*exposure;
    vec3 fill=vec3(.56,.61,.695)+.24*n.z+key*vec3(.54,.44,.32);
    float spec=pow(max(0.,dot(reflected,solar.xyz)),85.)*exposure;
    vec3 emission=vec3(0.);
    float aa=max(.001,max(width.y,width.z));
    float near=1.-smoothstep(.013,.079,aa);
    vec3 rgb;
    if(id==0.){
      rgb=paint*fill*(.52+.48*smoothstep(.16,.76,p.z))+sky*(.19+.52*fresnel)+spec;
      if(p.y>.76&&p.z<.87){
        float side=min(abs(p.x+.42),abs(abs(p.x+.022)-.925));
        float seam=min(side,abs(p.z-.263));
        float aa=max(.002,width.x+width.y+width.z);
        rgb*=1.-.6*(1.-smoothstep(.0,.011+aa*.39,seam))*(1.-smoothstep(.01,.08,aa));
        float handle=length(vec2(min(abs(p.x+.26),abs(p.x+.818))*.26,p.z-.661));
        rgb*=1.-.68*(1.-smoothstep(.01,.024+aa*.3,handle))*(1.-smoothstep(.01,.07,aa));
        rgb+=.1*(1.-smoothstep(.0,.024,abs(p.z-.698)));
      }
      if(p.x< -2.){
        // Recess the plate and wrap the bumper under the hatch.
        float cut=abs(max(p.y-.38,abs(p.z-.53)-.212));
        float seam=1.-smoothstep(.0,.008+aa*.5,cut);
        rgb*=.34+.66*smoothstep(.264,.31,p.z);
        rgb*=1.-near*(.48*seam+.29*(1.-smoothstep(.0,.08,abs(p.z-.498))));
        float trim=abs(p.z-.316+.015*p.y);
        rgb+=.115*near*(1.-smoothstep(.0,.014+aa,trim));
      }
    }
    else if(id==1.){
      // Dark seals sit on the actual taper of the frame. The reflected
      // skyline slides across the curved glass independently of the seats.
      float border=min(p.z-.91,1.35-p.z);
      float cabin=.12;
      if(abs(decal.x)>.5){
        float rear=step(0.,-decal.x);
        float h=(p.z-mix(.819,.93,rear))/mix(.601,.493,rear);
        float edge=mix(mix(.81,.78,rear),.58,h)-p.y;
        border=min(edge,min(h,1.-h)*.49);
        float seat=length(vec2((abs(model.y+.095*dot(n,view))-.342)*4.9,(h-.358)*5.));
        cabin=mix(.56,.08,smoothstep(.46,.93,h))*(.36+.64*smoothstep(.49,1.,seat));
      }
      float pane=smoothstep(.016-aa,.046+aa,border);
      float angle=6.*atan(reflected.y,reflected.x);
      float floors=clamp(.24+.18*sin(angle)+.11*sin(3.*angle),.05,.63);
      float wall=1.-smoothstep(floors-.075,floors+.075,z);
      vec3 mirror=mix(sky,buildings,wall*.86);
      float gloss=.27+.093*decal.y+.48*fresnel+.13*smoothstep(.9,1.34,p.z);
      vec3 glazing=vec3(.039,.075,.096)*cabin+gloss*mirror+spec;
      rgb=mix(vec3(.016,.023,.034)+.09*mirror,glazing,pane);
    }
    else if(id==2.)rgb=vec3(.067,.074,.082)*fill;
    else if(id==3.)rgb=vec3(.39)*fill+.48*sky+spec;
    else if(id==4.||id==5.){
      // Headlamps, rear lenses and the narrow strip above the hatch.
      bool head=id==4.;
      float z0=head?.605:.78;
      float y=p.y;
      float inset=abs(p.z-z0+.04*(y-.52));
      float lens=smoothstep(.432-aa,.461+aa,y)*(1.-smoothstep(.033-aa,.071+aa,inset));
      float line=abs(inset-.034);
      float strip=(1.-smoothstep(.004,.012+aa*.65,line))*lens;
      if(p.z>1.3){lens=1.;strip=.6;}
      vec3 tint=head?vec3(.84,.9,.98):vec3(.9,.057,.024);
      float reflector=near*smoothstep(.60,.66,y)*(1.-smoothstep(.007,.023+aa,inset));
      rgb=mix(vec3(.085,.056,.058),tint,lens*(.51+.42*strip))*fill+.13*sky;
      rgb+=reflector*vec3(.39,.28,.18)*fill;
      emission=tint*(head?1.72:.69)*(.54*lens+.82*strip);
    }
    else if(id==6.){
      // Local, anonymous plate markings. Fade the strokes before they alias.
      float h=p.x<0.?.1155:.1022;
      vec2 uv=vec2(model.y/.486+.5,(p.z-(p.x<0.?.35975:.31835))/h);
      vec2 edge=min(uv,1.-uv)*vec2(.486,h);
      float rim=smoothstep(.005-aa,.009+aa,min(edge.x,edge.y));
      float column=(uv.x-.138)*8.55;
      float code=fract((floor(column)+decal.x)*42.376);
      vec2 glyph=vec2(abs(fract(column)-.5),abs(uv.y-.5));
      float line=max(glyph.x-.268,glyph.y-.24);
      float ink=(1.-smoothstep(.0,.008+aa*.65,abs(line)*.14))*step(.115,uv.x)*step(uv.x,.941);
      ink*=1.-step(.4,code)*step(code,.8)*step(.15,glyph.x)*step(.48,uv.y);
      ink=max(ink,step(.52,code)*(1.-smoothstep(.0,.12,glyph.y))*step(glyph.x,.27));
      vec3 tag=mix(vec3(.05,.19,.47),vec3(.9,.92,.89),smoothstep(.08,.11,uv.x));
      rgb=mix(vec3(.048,.053,.058),tag*(1.-ink*.91),rim)*fill;
      rgb=mix(vec3(.56)*fill,rgb,near);
    }
    else if(id==7.)rgb=vec3(.21,.25,.27)*fill+.12*sky+spec;
    else rgb=vec3(.9,.89,.84)*fill;
    float haze=smoothstep(38.,210.,length(ray))*.05;
    rgb*=1.-vec3(.29,.25,.19)*shade;
    color=vec4(mix(rgb,vec3(.65,.71,.83),haze)*light.rgb+
      solar.w*(id==8.?vec3(2.,1.43,.78):emission),opacity);
  }`);
  return job.program;
}

// Two shared templates for the entire district, regardless of how many
// tiles intersect the view. Keep the compact placement lists in tile space.
function streetObjects(gl,program){
  const u=Object.fromEntries(['lens','basis','solar','light','weather','occlusion','shadowFrame','shadowAmount']
    .map(k=>[k,gl.getUniformLocation(program,k)]));
  const material=mapEngines.get(gl).materials.get(program);
  function group({vertices,indices},limit){
    const g=new THREE.InstancedBufferGeometry();
    const mesh=new THREE.InterleavedBuffer(vertices,7);
    g.setAttribute('position',new THREE.InterleavedBufferAttribute(mesh,3,0));
    g.setAttribute('normal',new THREE.InterleavedBufferAttribute(mesh,3,3));
    g.setAttribute('part',new THREE.InterleavedBufferAttribute(mesh,1,6));
    g.setIndex(new THREE.BufferAttribute(indices,1));
    const data=new THREE.InstancedInterleavedBuffer(new Float32Array(limit*8),8).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('base',new THREE.InterleavedBufferAttribute(data,4,0));
    g.setAttribute('axis',new THREE.InterleavedBufferAttribute(data,4,4));
    g.instanceCount=0;
    const distances=new Float32Array(limit);
    return {g,data,limit,distances,bytes:vertices.byteLength+indices.byteLength+data.array.byteLength+distances.byteLength};
  }
  const car=group(streetCar(),96),lamp=group(streetLamp(),96);
  // Only saturated groups need a search. Stream order must never favour a
  // distant object in an earlier tile over a close one directly ahead.
  function slot(group,r){
    const {g,distances,limit}=group;
    let index=g.instanceCount;
    if(index<limit)g.instanceCount++;
    else{
      index=0;
      for(let i=1;i<limit;i++)if(distances[i]>distances[index])index=i;
      group.edge=Math.min(group.edge,Math.max(distances[index],r));
      if(distances[index]<=r)return -1;
    }
    distances[index]=r;
    return index*8;
  }
  function submit({g,data,edge,distances}){
    if(!g.instanceCount)return;
    if(Number.isFinite(edge))for(let i=0;i<g.instanceCount;i++)
      data.array[i*8+3]*=ease01((edge-distances[i])*.05);
    data.clearUpdateRanges();
    data.addUpdateRange(0,g.instanceCount*8);
    data.needsUpdate=true;
    renderMapMesh(gl,g,material);
  }
  function draw(anchor,list,rise,eyeHeight,opacity,expose,tileFade,{focal,x0,y0,sin,cos,vs,vc,east,south,alt,night,cast,shadowAmount}){
    const {m,ox,oy,left,top,span}=anchor;
    const yaw=Math.atan2(m[1],m[0]);
    car.g.instanceCount=lamp.g.instanceCount=0;
    car.edge=lamp.edge=Infinity;
    const padX=focal+Math.max(x0,innerWidth-x0),padY=focal+Math.max(y0,innerHeight-y0);
    for(const [t,fade] of list){
      const p=t.props;
      if(!p?.length||!fade)continue;
      const a=t.x-left,b=t.y-top;
      // Use the eye instead of the orbit target, including oblique flights.
      if(Math.max(a-ox,b-oy,ox-a-1,oy-b-1)*span>202)continue;
      for(let i=0;i<p.length;i+=4){
        const x=a+p[i],y=b+p[i+1],u=x-ox,v=y-oy;
        const dx=m[0]*u+m[2]*v,dy=m[1]*u+m[3]*v;
        const seed=p[i+3],pole=seed>1,range=pole?200:142;
        const r2=dx*dx+dy*dy;
        if(r2>=range*range)continue;
        const z=rise(x,y)-eyeHeight;
        if(r2+z*z>=range*range)continue;
        const margin=pole?8:3.4,back=dx*sin+dy*cos,depth=-back*vc-z*vs;
        const lateral=(dx*cos-dy*sin)*focal,vertical=(z*vc-back*vs)*focal;
        if(depth< -margin||lateral+margin*padX< -depth*x0||lateral-margin*padX>depth*(innerWidth-x0)||
           vertical-margin*padY>depth*y0||vertical+margin*padY<depth*(y0-innerHeight))continue;
        const g=pole?lamp:car;
        const distance=Math.sqrt(r2+z*z);
        const angle=p[i+2],c=Math.cos(angle),s=Math.sin(angle);
        let alpha=tileFade(t,fade,p[i],p[i+1])*opacity*ease01((range-distance)*.025);
        let pitch=0,roll=0,h=z;
        if(!pole){
          // Fit a plane to the four tyre contacts on the same triangles as
          // the district. Floor seams are not necessarily parallel to a road.
          const f=1.31*(.93+.155*(17.37*seed%1))/span,l=.762/span;
          const a=rise(x+f*c-l*s,y+f*s+l*c),b=rise(x+f*c+l*s,y+f*s-l*c);
          const d=rise(x-f*c-l*s,y-f*s+l*c),e=rise(x-f*c+l*s,y-f*s-l*c);
          pitch=(a+b-d-e)/(4*f*span);roll=(a-b+d-e)/(4*l*span);
          h=(a+b+d+e)*.25-eyeHeight;
          alpha*=ease01((.31-Math.max(Math.abs(pitch),Math.abs(roll)))*9);
          const error=Math.max(Math.abs(a-b-d+e)*.25,Math.abs(h-z));
          alpha*=ease01((.068-error)*22);
        }
        if(alpha<.005)continue;
        const buf=g.data.array,j=slot(g,distance);
        if(j<0)continue;
        buf[j]=dx;buf[j+1]=dy;buf[j+2]=h;buf[j+3]=alpha;
        buf[j+4]=angle+yaw;buf[j+5]=pitch;buf[j+6]=roll;buf[j+7]=seed;
      }
    }
    if(!car.g.instanceCount&&!lamp.g.instanceCount)return;
    gl.useProgram(program);
    expose(u);
    gl.uniform1i(u.occlusion,6);
    gl.uniform1f(u.shadowAmount,shadowAmount);
    if(cast){
      const k=.5/cast.half;
      gl.uniform4f(u.shadowFrame,(ox-cast.cx)*k,(oy-cast.cy)*k,m[0]*k/(span*span),m[1]*k/(span*span));
    }
    gl.uniform4f(u.solar,(m[0]*east+m[2]*south)/span,(m[1]*east+m[3]*south)/span,alt,night);
    submit(car);submit(lamp);
    anchor.cars=car.g.instanceCount;anchor.lamps=lamp.g.instanceCount;
  }
  return {draw,bytes:car.bytes+lamp.bytes,dispose(){car.g.dispose();lamp.g.dispose()}};
}
