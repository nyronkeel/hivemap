'use strict';
// Tile 14/8848/5550. Fit the southern facade to the four corners of
// the bundled Old Town Hall footprint. The two axes are east and south.
const TownHall=(()=>{
  const X=8848.30064,Y=5550.37935,angle=Math.atan2(.419,.908);
  const c=Math.cos(angle),s=Math.sin(angle);
  let loading;
  const waiting=new Set();
  async function preload(){
    if(typeof hallMesh==='undefined'){
      loading??=atlasScript('orloj-model.js').finally(()=>{loading=null});
      await loading;
      if(typeof hallMesh==='undefined')throw Error('Missing Old Town Hall mesh');
    }
    // A later visit can finish a district whose original request failed.
    for(const resume of waiting)resume();
  }
  function view(top=0,bottom=innerHeight){
    const offset=(8.51+9)/1569.4;
    const [lat,lon]=CityGeo.geo(X+offset*s,Y+offset*c);
    // The street lens measures horizontal FOV. Leave room for both docks.
    const diameter=Math.min(innerWidth*.67,Math.max(58,(bottom-top)*.77));
    const field=2*Math.atan(innerWidth*1.75/(diameter*9))/RAD;
    // The local pavement rises about 40 cm between the bay and the eye.
    const height=8.1+(bottom+top-innerHeight)*1.75/diameter;
    return {lat,lon,heading:-angle/RAD,pitch:0,height,field};
  }
  function program(gl,batch){
    const job=batch.begin('Old Town Hall',{depthTest:true,depthWrite:true});
    job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    uniform vec4 lens,basis,base,axes;
    in vec3 position;
    in float part;
    out vec3 local;
    flat out int id;
    void main(){
      local=position*.005;
      id=int(part);
      vec3 p=vec3(mat2(axes.xy,axes.zw)*local.xy,local.z)+base.xyz;
      float back=dot(p.xy,vec2(-basis.y,basis.x));
      float w=-basis.w*back-basis.z*p.z;
      vec2 screen=vec2(dot(p.xy,basis.xy),-basis.z*back+basis.w*p.z);
      gl_Position=vec4(screen*lens.xy+lens.zw*w,w*.99999-.42,w);
    }`);
    job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform vec4 light,weather,base;
    uniform vec3 sunlight;
    uniform sampler2D dials;
    flat in int id;
    in vec3 local;
    out vec4 pixel;
    const vec3 stone=vec3(.76,.67,.55);
    const vec3 finish[13]=vec3[](
      stone,vec3(.36,.3,.25),vec3(.16,.19,.22),vec3(.08,.11,.14),
      vec3(1.,.75,.31),vec3(.21,.36,.33),vec3(.56,.23,.14),vec3(.19,.13,.09),
      vec3(1.),vec3(1.),vec3(1.),vec3(.15,.43,.65),vec3(.88,.81,.65));
    float hash(vec2 p){
      vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
      a+=dot(a,a.yzx+33.33);
      return fract((a.x+a.y)*a.z);
    }
    void main(){
      vec3 n=normalize(cross(dFdx(local),dFdy(local)));
      bool side=abs(n.x)>abs(n.y);
      vec2 uv=vec2(side?local.y:local.x,local.z);
      if(id>=8&&id<=10){
        if(id==10)uv.x*=side?-sign(local.x):sign(local.y);
        float center=id==8?8.5:id==9?4.25:37.72;
        vec2 st=(uv-vec2(0.,center))*vec2(1.,-1.)/(id==10?4.48:3.5)+.5;
        st=clamp(st,.002,.998);
        st=id==8?st*vec2(.666667,1.):vec2(.666667,id==9?0.:.5)+st*vec2(.333333,.5);
        vec3 face=texture(dials,st).rgb;
        pixel=vec4(face*mix(vec3(.94,.83,.68),vec3(1.),smoothstep(-.18,.15,weather.y)),1.);
      }else{
        vec3 rgb=finish[id];
        if(id==0||id==2||id==12){
          vec2 b=uv*(id==2?vec2(3.6,6.):vec2(1.47,2.95));
          b.x+=hash(vec2(floor(b.y),3.))*2.;
          vec2 edge=.5-abs(fract(b)-.5);
          vec2 aa=max(fwidth(b),vec2(.0001));
          vec2 line=1.-smoothstep(-aa,aa,edge-vec2(.013,.029));
          float mortar=max(line.x,line.y)*(1.-smoothstep(.15,.7,max(aa.x,aa.y)));
          float shade=hash(floor(b));
          rgb*=.86+.25*shade-.22*mortar;
          rgb+=.084*(hash(floor(uv*83.))-.5)*(1.-smoothstep(.005,.04,fwidth(uv.y)));
        }
        if(local.y>8.18){
          float r=length(vec2(local.x,local.z-(local.z>6.36?8.5:4.25)));
          // Recessed masonry and shadows below the projecting hood.
          float shadow=.38*exp(-3.2*max(abs(local.x)-2.,0.))*(1.-smoothstep(8.2,8.47,local.y));
          shadow+=.21*exp(-2.*abs(local.z-6.1))+.29*smoothstep(10.,12.8,local.z);
          rgb*=1.-min(.59,shadow);
          if(id==1||id==7){
            // Engrave only the bezel. Fade its grooves below pixel scale.
            float band=smoothstep(1.71,1.76,r)*(1.-smoothstep(1.9,1.94,r));
            float groove=cos(89.*r)*(1.-smoothstep(.012,.035,fwidth(r)));
            rgb*=1.+band*(.21+.18*groove);
            float detail=1.-smoothstep(.009,.042,fwidth(uv.y));
            rgb+=.055*detail*(hash(floor(uv*67.))-.5);
          }
          if(id==4)rgb*=.87+.28*cos(local.x*3.+local.z*7.);
        }
        float sun=max(0.,dot(n,sunlight));
        float warmth=1.-smoothstep(-.22,.14,weather.y);
        vec3 lamp=vec3(1.,.64,.3)*warmth*(.32+.54*(1.-smoothstep(8.,19.,local.z)));
        vec3 lit=light.rgb*(.82+.24*n.z+.34*sun*(1.-weather.x))+lamp;
        if(id==4||id==11)lit=max(lit,vec3(.89,.82,.69));
        pixel=vec4(rgb*lit,1.);
      }
      if(base.w<.999&&hash(floor(gl_FragCoord.xy))>base.w)discard;
    }`);
    return job.program;
  }

  // The lower calendar makes one revolution per year. Paint it once per
  // local date. The independent turret clocks show Prague civil time.
  function calendar(ctx,day){
    ctx.save();ctx.translate(640,128);ctx.fillStyle='#534640';ctx.fillRect(-128,-128,256,256);
    function disk(r,fill,edge='#be9756'){
      ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=edge;ctx.stroke();
    }
    disk(127,'#98a7a4');disk(107,'#9b682d');disk(103,'#d7ad60');
    ctx.rotate(-day*TAU);
    for(let i=0;i<365;i++){
      ctx.fillStyle=i%7?'#453930':'#a44026';ctx.fillRect(0,-124,1,i%7?6:11);
      ctx.rotate(TAU/365);
    }
    for(let i=0;i<12;i++){
      ctx.save();ctx.translate(0,-79);
      disk(21,'#704125','#ffe093');
      disk(19,i%2?'#567782':'#62756e');
      // The twelve outer medallions surround the smaller zodiac signs.
      ctx.fillStyle=i%3?'#89613d':'#aa713b';
      ctx.beginPath();ctx.arc(0,0,18,0,Math.PI);ctx.fill();
      ctx.fillStyle='#e0c498';ctx.beginPath();ctx.arc(0,-8,4,0,TAU);ctx.fill();
      ctx.fillStyle=i%2?'#853622':'#293e52';
      ctx.beginPath();ctx.moveTo(-3,-5);ctx.lineTo(3,-5);ctx.lineTo(8,13);ctx.lineTo(-8,13);ctx.fill();
      ctx.translate(0,33);disk(10,'#432d21');
      ctx.fillStyle='#f6d594';ctx.font='14px "DejaVu Sans",serif';ctx.textAlign='center';
      ctx.fillText('♑♒♓♈♉♊♋♌♍♎♏♐'[i]+'\ufe0e',0,5);
      ctx.restore();ctx.rotate(TAU/12);
    }
    ctx.rotate(day*TAU);
    disk(34,'#704125');disk(30,'#993831');
    ctx.fillStyle='#e8ca85';ctx.fillRect(-19,1,38,14);
    for(const x of [-14,0,14]){
      const top=x?-11:-16;
      ctx.fillStyle='#e8ca85';ctx.fillRect(x-4,top,8,4-top);
      ctx.beginPath();ctx.moveTo(x-6,top);ctx.lineTo(x,top-8);ctx.lineTo(x+6,top);ctx.fill();
      ctx.fillStyle='#402e26';ctx.fillRect(x-1,top+2,2,5);
    }
    ctx.fillRect(-5,8,10,7);ctx.beginPath();ctx.arc(0,8,5,0,Math.PI);ctx.fill();
    ctx.restore();
  }
  function turret(ctx,hour,minute){
    ctx.save();ctx.translate(640,384);ctx.fillStyle='#15252d';ctx.fillRect(-128,-128,256,256);
    ctx.fillStyle='#fce4a6';ctx.font='bold 23px serif';ctx.textAlign='center';
    for(let i=0;i<60;i++){
      if(i%5===0)ctx.fillText(String(i/5||12),0,-87);
      ctx.fillRect(-1,-124,2,i%5?7:13);ctx.rotate(TAU/60);
    }
    for(const [a,w,l] of [[(hour+minute/60)/12,9,65],[minute/60,5,106]]){
      ctx.save();ctx.rotate(TAU*a);ctx.fillRect(-w/2,-l,w,l+18);ctx.restore();
    }
    ctx.restore();
  }
  async function unpack(){
    const data=Uint8Array.from(atob(hallMesh),ch=>ch.charCodeAt(0));
    const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    const bytes=await new Response(stream).arrayBuffer(),n=new DataView(bytes).getUint32(0,true);
    const interleaved=new THREE.InterleavedBuffer(new Int16Array(bytes,4,n*4),4);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.InterleavedBufferAttribute(interleaved,3,0));
    g.setAttribute('part',new THREE.InterleavedBufferAttribute(interleaved,1,3));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes,4+n*8),1));
    return {g,bytes:bytes.byteLength};
  }
  function create(gl){
    const batch=createShaderBatch(gl),p=program(gl,batch);
    const site=CityGeo.geo(X,Y);
    const localDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    let stopped=false,linked=false,g,u,texture,ctx,bucket,prevDay,prevMinute,meshBytes=0;
    let timer,resume;
    function request(){
      if(!waiting.has(resume))return;
      preload().catch(error=>{
        if(!waiting.has(resume))return;
        // Retry the script once. Subsequent attempts require a fresh
        // Prague visit. Neither path compiles the shaders a second time.
        if(timer===undefined)timer=setTimeout(request,1200);
        else console.warn(error);
      });
    }
    async function prepare(){
      const link=batch.ready().then(()=>{
        if(stopped)releaseMapProgram(gl,p);
        else linked=true;
      });
      const source=new Promise(resolve=>{
        resume=()=>{
          if(!waiting.delete(resume))return;
          clearTimeout(timer);resolve();
        };
        waiting.add(resume);
      });
      request();
      await Promise.all([link,source]);
      if(stopped)return;
      const model=await unpack();
      if(stopped){model.g.dispose();return}
      u=Object.fromEntries(['lens','basis','base','axes','dials','weather','light','sunlight']
        .map(k=>[k,gl.getUniformLocation(p,k)]));
      g=model.g;meshBytes=model.bytes;
      texture=gl.createTexture();ctx=layer(768,512);
      dirty=true;
    }
    prepare().catch(e=>{resume?.();if(!stopped)console.warn(e)});
    function draw(anchor,rise,eyeHeight,alpha,expose,sky,east,south,alt){
      if(!g||alpha<.005)return;
      const {m,ox,oy,left,top,span}=anchor;
      const x=X-left,y=Y-top,a=x-ox,b=y-oy;
      gl.useProgram(p);expose(u);
      gl.uniform4f(u.base,m[0]*a+m[2]*b,m[1]*a+m[3]*b,rise(x,y)-eyeHeight,alpha);
      gl.uniform4f(u.axes,(m[0]*c-m[2]*s)/span,(m[1]*c-m[3]*s)/span,(m[0]*s+m[2]*c)/span,(m[1]*s+m[3]*c)/span);
      gl.uniform3f(u.sunlight,east*c-south*s,east*s+south*c,alt);
      // Unit 2's array carries the street paint. Preserve all atlas 2D
      // bindings by using the first combined unit past the terrain slots.
      gl.activeTexture(gl.TEXTURE0+16);gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.uniform1i(u.dials,16);
      const [lat,lon]=site,state=Lookout.dialState(sky,null,lat,lon);
      const key=[Math.floor(time/5000),$('#gears').value,state.epoch].join('/');
      if(bucket!==key){
        const [year,month,day,hour,minute]=localDate.format(time).match(/\d+/g).map(Number);
        const date=Date.UTC(year,month-1,day);
        if(date!==prevDay){
          const jan=Date.UTC(year,0,1);
          calendar(ctx,(date-jan)/(Date.UTC(year+1,0,1)-jan));prevDay=date;
        }
        if(prevMinute!==hour*60+minute){turret(ctx,hour,minute);prevMinute=hour*60+minute}
        ctx.fillStyle='#292322';ctx.fillRect(0,0,512,512);
        Orloj.paint(ctx,{x:256,y:256,r:255,lat,lon,time,...state});
        if(bucket===undefined){
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ctx.canvas);
        }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,ctx.canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
        bucket=key;
      }
      renderMapMesh(gl,g,mapEngines.get(gl).materials.get(p));
    }
    function dispose(){
      if(stopped)return;
      stopped=true;resume?.();g?.dispose();
      if(texture)gl.deleteTexture(texture);
      if(linked)releaseMapProgram(gl,p);
    }
    return {draw,dispose,get bytes(){return meshBytes+(texture?768*512*4*4/3:0)}};
  }
  return {view,preload,program,create};
})();
