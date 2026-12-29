'use strict';
// Run with node source/ocean-check.cjs. No DOM, textures or GPU required.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Carto=require('../projection.js'),Hive=require('../hive.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const app=read('app'),glass=read('shells'),sea=read('ocean');
function expression(source,pattern){
  const match=pattern.exec(source);
  assert(match,'Missing model expression '+pattern);
  return match[1];
}
function near(actual,expected,error=1e-7){
  assert(Math.abs(actual-expected)<=error,actual+' != '+expected);
}
// Evaluate the same controls and ramps as the page, without starting it.
const model=Function('Hive','Carto',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  read('scene'),read('flight'),glass,sea,
  'const defaults='+expression(app,/const defaults\s*=\s*(\{[\s\S]*?\n\});/),
  'const hive=(v,o)=>'+expression(app,/const hiveFade\s*=\s*([^;]+);/),
  'const sky=(cam,o)=>'+expression(app,/const detail\s*=\s*([^;]*cam\.zoom[^;]*);/),
  'return {defaults,hive,sky,oceanState,shellMesh,shellRoofZ,shellPose,domeZ,orbitHeight,projectXY,MODEL_RADIUS_KM}'
].join('\n'))(Hive,Carto);
const o=model.defaults;
const view={a:0,x:460,y:370,r:40,flight:{tx:0,ty:0,ex:0,ey:0,ratio:Carto.OUTER_RATIO},zoom:.09};
const pose=opts=>model.shellPose(view,opts,920,740);
near(model.oceanState(view,o).level,2.32);
// Shrinking the viewport during a gesture must not churn colour/depth
// attachments. Never sample beyond the allocated size or keep a large
// allocation indefinitely after rotation or settling.
{
  const setup=Function('Hive','waterGLSL','hiveSurfGLSL','caveSunGLSL',sea+';return createOcean');
  let live=0;
  const gl={
    FRAMEBUFFER_COMPLETE:1,checkFramebufferStatus(){return 1},
    createFramebuffer(){return {}},bindFramebuffer(){},deleteFramebuffer(){},
    createTexture(){live++;return {}},deleteTexture(){live--},activeTexture(){},
    bindTexture(){},texParameteri(){},texStorage2D(){},framebufferTexture2D(){}
  };
  const ocean=setup(Hive,'','','')(gl,null,{begin:()=>({shader(){}}),afterLink(){}});
  function resize(w,h,moving=true){
    gl.drawingBufferWidth=w;gl.drawingBufferHeight=h;
    assert(ocean.begin(view,{...o,ocean:true,moving},null));
    assert.equal(live,2);
    return ocean.framebuffer;
  }
  const full=resize(391,802,false);
  for(const [w,h] of [[353,723],[314,644],[280,575],[391,802]])assert.equal(resize(w,h),full);
  const smaller=resize(280,575,false);
  assert.notEqual(smaller,full);
  assert.equal(resize(280,575,false),smaller);
  assert.notEqual(resize(575,280),smaller);
  assert.notEqual(resize(1600,1000),resize(800,500));
  ocean.release();ocean.release();
  assert.equal(live,0);
}
near(model.domeZ(o,0)*model.MODEL_RADIUS_KM,16000);
near(model.orbitHeight(o,'sun',0)*model.MODEL_RADIUS_KM,6000);
near(model.orbitHeight(o,'moon',0)*model.MODEL_RADIUS_KM,5500);
for(const domeKm of [12000,16000,20000])for(const radius of [100,155]){
  const opts={...o,domeKm,radius};
  for(const key of ['sun','moon'])for(const km of [1000,5500,8500]){
    opts[key+'Km']=km;
    for(const t of [0,.2,.75,.95,.999,1,1.01]){
      const r=t*radius/100;
      const limit=domeKm*Math.sqrt(Math.max(0,1-t*t));
      near(model.domeZ(opts,r)*20000,limit,1e-5);
      near(model.orbitHeight(opts,key,r)*20000,Math.min(km,.92*limit),1e-5);
    }
  }
}
console.log('OK — dome height, two orbit heights and rim clearance');

// Mirror the scalar equations in the actual vertex and water shaders.
// Depth is quantised as on the 24-bit offscreen target.
const cap=Function('z','exp','let compression=1;'+
  expression(glass,/float compression\s*=\s*1\.;([\s\S]*?)vec2 px=frame/)+
  'return z');
assert.match(glass,/gl_Position=hiveClip\(px,q\.y\*eye\.y\+z\*eye\.x,eye\.zw,frame\.z\)/);
assert.match(sea,/hiveHit\(pixel,d,frame\.xyz,eye\.zw\)/);
const clipBias=Number(expression(Hive.lensGLSL,/\bw-([\d.]+),w\);/));
const recoverW=Function('depth','max','return '+expression(Hive.lensGLSL,/float w=([^;]*depth[^;]+);/));
const recoverAxis=Function('w','origin','lens','return '+expression(Hive.lensGLSL,/float axial=([^;]+);/));
const counts=[0,0,0,0],owners=new Uint8Array(Hive.cells.length);
assert.doesNotMatch(glass,/cellDayGLSL|cellDayBinding|\bin float owner\b/);
const samples=[];
let maximum=0;
for(const chart of [false,true]){
  const {batches,indices,data,elevation,colony}=model.shellMesh(Hive.cells,chart);
  const half=colony.length/2,used=new Set();
  assert(half>0&&half<indices.length/4);
  for(let i=0;i<half;i+=3){
    const a=colony[i],b=colony[i+1],c=colony[i+2];
    assert(a!==b&&b!==c&&a!==c&&Math.max(a,b,c)<data.length/6);
    assert(colony[half+i]===a&&colony[half+i+1]===c&&colony[half+i+2]===b);
    used.add(a);used.add(b);used.add(c);
  }
  const profile=new Uint8Array(elevation.buffer,elevation.byteLength,data.length/6);
  const corners=new Uint8Array(elevation.buffer,elevation.byteLength+profile.length,profile.length);
  assert.equal(elevation.buffer.byteLength,14*profile.length);
  assert.equal(corners.length,profile.length);
  assert.equal(profile.length,data.length/6);
  const settings=[25,100,160].map(shellHeight=>({...o,shellHeight}));
  const lifts=settings.map(opts=>pose(opts).heights);
  assert(indices instanceof Uint16Array,'16-bit batch budget exceeded');
  for(const [j,b] of batches.entries()){
    counts[b.kind]++;
    if(b.kind===1)owners[b.cell.id]++;
    const begin=b.offset/indices.BYTES_PER_ELEMENT;
    const triangles=indices.subarray(begin,begin+b.count);
    assert.equal(triangles.length,b.count);
    assert(triangles.length>0&&triangles.length%3===0);
    const first=triangles[0];
    const end=j+1<batches.length?indices[begin+b.count]:data.length/6;
    if(b.kind===0){
      assert.equal(profile[first],0);
      assert.equal(profile[end-1],240);
      for(let i=0;i<b.cell.edge.length;i++)
        assert.equal(corners[end-b.cell.edge.length+i]===0,i%12===0,'false glass joint');
      const seam=new Set(triangles.filter(i=>profile[i]===120));
      assert.equal(seam.size,b.cell.edge.length,'incomplete glass seam');
    }
    const valid=i=>i>=first&&i<end;
    assert(used.has(first),'missing neighbouring crown '+b.serial);
    if(!b.kind){
      const n=b.cell.edge.length;
      for(let i=end-n;i<end;i+=6){
        assert(used.has(i),'missing neighbouring socket '+b.serial);
        assert(used.has(i-n)&&profile[i-n]===219,'missing ice contact '+b.serial);
        assert.equal(data[6*i],data[6*(i-n)]);
        assert.equal(data[6*i+1],data[6*(i-n)+1]);
        assert(elevation[3*(i-n)]>elevation[3*i]);
      }
    }
    assert(triangles.every(valid));
    if(chart){
      const r=b.kind===2?233/448:123/448;
      const x=data[6*end-6],y=data[6*end-5],d=Math.hypot(x,y);
      assert(Math.abs(b.radius-r)<.025);
      const getRadius=b.kind===2?Hive.secondRadius:Hive.firstRadius;
      near(d,getRadius(x/d,y/d));
      const n=b.kind===2?144:112;
      const radii=[];
      for(let j=end-n;j<end;j++){
        const x=data[6*j],y=data[6*j+1],rho=Math.hypot(x,y);
        near(rho,getRadius(x/rho,y/rho),2e-6);radii.push(rho);
      }
      assert(Math.max(...radii)-Math.min(...radii)>(b.kind===2?.035:.009));
      if(b.kind===3)near(data[6*first+2]*pose(o).heights[3],model.domeZ(o,0)*r);
    }
    for(let i=first;i<end;i++){
      const x=data[6*i],y=data[6*i+1];
      if(b.kind===1)assert.equal(Hive.nearest(x,y).id,b.cell.id,'ring crossed a cell boundary');
      let previous=-Infinity;
      for(const [k,gain] of lifts.entries()){
        const z=cap(data[6*i+2]*gain[b.kind]+elevation[3*i],Math.exp);
        if(!b.kind&&profile[i]<=120)near(model.shellRoofZ(b.cell,x,y,settings[k]),z,3e-6);
        assert(z>=previous&&z>=0&&z<2.30,'inflated shell crossed the water film');
        previous=z;
        maximum=Math.max(maximum,z);
      }
      if(i===first||i===end-1)samples.push([x,y,previous]);
    }
  }
}
assert.deepEqual(counts,[37,43,1,1]);
assert.deepEqual([...owners],Hive.cells.map(c=>c.belts));
assert(maximum>2.29,'the compression branch was not exercised');
console.log('OK — 82 full shell meshes, peak at 160%:',maximum.toFixed(6));

let rays=0;
for(const device of [.65,1,1.5])for(const a of [0,.43,2.6,4.7])for(const tilt of [4,23,54,90]){
  const s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  const cos=Math.cos(a),sin=Math.sin(a),ratio=Carto.OUTER_RATIO;
  const f={x0:460,y0:347,R:view.r*ratio,tx:-.53,ty:.73,z:.06,D:1110/(view.r*ratio),ratio};
  const v={...view,a,s,c,r:view.r*device,flight:f,
    x:(f.x0-f.R*(cos*f.tx-sin*f.ty))*device,
    y:(f.y0-f.R*s*(sin*f.tx+cos*f.ty))*device};
  const [ox,oy,invF,target]=Hive.lens(v);
  near(ox,f.x0*device);near(oy,f.y0*device);near(invF,1/(1110*device));
  const visible=Hive.frustum(v,920*device,740*device,[ox,oy,invF,target]);
  for(const [x,y,z] of samples){
    const right=cos*x-sin*y,along=sin*x+cos*y;
    const w=1-(along*c+z*s-target)*v.r*invF;
    const px=ox+(v.x+right*v.r-ox)/w,py=oy+(v.y+(along*s-z*c)*v.r-oy)/w;
    if(px>=0&&px<=920*device&&py>=0&&py<=740*device)
      assert(visible(right,along,0,0,z,z),'view frustum culled a visible shell');
    const depth=1-clipBias/(2*w),d=Math.round(depth*0xffffff)/0xffffff;
    const rw=recoverW(d,Math.max),axis=recoverAxis(rw,{z:v.r},{z:invF,w:target});
    const qx=(ox-v.x+(px-ox)*rw)/v.r,qy=(oy-v.y+(py-oy)*rw)/v.r;
    // Error bound for one half-bin of the non-linear depth buffer.
    const tolerance=1.5*w*w/(clipBias*0xffffff*v.r*invF);
    near(axis*s-qy*c,z,tolerance);
    near(qy*s+axis*c,along,tolerance);
    near(qx,right,tolerance);
    rays++;
  }
}
console.log('OK —',rays,'perspective glass and water depth round trips');

// Reflected horizontal rays must find the forward wall through the
// centre, at the rim, and while turning across a tangent.
const wallTravel=Function('r','along','max','sqrt','return '+expression(sea,/float travel=([^;]+);/));
for(const r of [0,.001,4.6,8.35,9.54,9.55,9.67]){
  for(let i=0;i<64;i++){
    const theta=i*Math.PI/32,dx=Math.cos(theta),dy=Math.sin(theta);
    const distance=wallTravel(r,dx*r,Math.max,Math.sqrt);
    assert(distance>=0&&Number.isFinite(distance));
    if(r<=9.55)near(Math.hypot(r+dx*distance,dy*distance),9.55);
  }
}
console.log('OK — reflected rays across the cavern');

// Check the local sea mip footprint against projected neighbouring rays,
// including the corners of a wide frame and both sides of the screen.
const ground=read('ground'),shore=read('shore');
const footprint=Function('eye','focal','offset','metres','rd',`
  const max=Math.max,vec2=Math.hypot,length=x=>x;
  const drop=${expression(ground,/float drop=([^;]+);/)};
  const span=${expression(ground,/float span=([^;]+);/)};
  return ${expression(ground,/float waterPixel=([^;]+);/)};
`);
for(const tilt of [4,11,37,90])for(const focal of [320,910]){
  const angle=tilt*Math.PI/180,eye={x:Math.sin(angle),y:Math.cos(angle)};
  const hit=(x,y)=>{
    const t=992/(eye.x*focal+eye.y*y);
    return [t*x,t*(eye.x*y-eye.y*focal)];
  };
  for(const x of [-1.4,0,1.4])for(const y of [-.04,0,.49]){
    const offset={x:x*focal,y:y*focal},delta=.001;
    const metres=Math.hypot(...hit(offset.x,offset.y),992);
    function speed(dx,dy){
      const a=hit(offset.x-dx,offset.y-dy),b=hit(offset.x+dx,offset.y+dy);
      return Math.hypot(a[0]-b[0],a[1]-b[1])/(2*delta);
    }
    const expected=Math.max(speed(delta,0),speed(0,delta));
    near(footprint(eye,focal,offset,metres,{z:-992/metres})/expected,1,1e-6);
  }
}
// Whole-period shifts of the camera origin must not change either train.
const bend=Number(expression(shore,/vec2 warp=([.\d]+)\*sin/))*2*Math.PI;
for(const key of ['a','b']){
  const axes=expression(shore,new RegExp('vec2 '+key+'=mat2\\(([^)]+)')).split(',').map(Number);
  assert(axes.every(Number.isInteger));
  const [a,b,c,d]=axes;
  near(a*c+b*d,0);
  near(Math.hypot(a,b),Math.hypot(c,d));
  const span=Number(expression(shore,new RegExp('swatch\\('+key+',5.,([.0-9]+)/footprint')));
  assert((Math.hypot(a,b)+bend)*span<=4096,'wave filter undersamples warped fronts');
}
console.log('OK — projected wave footprints and periodic wind scales');

function layers(zoom){
  const v={...view,zoom},hiveFade=model.hive(v,o);
  const opts={...o,hive:hiveFade>0,hiveFade};
  const {film,volume}=model.oceanState(v,opts);
  const caps=model.shellPose(v,opts,920,740)?.weights??[0,0,0,0];
  near(caps[3]+model.sky(v,o),1);
  return [film,volume,...caps];
}
const path=Array.from({length:2401},(_,i)=>layers(.075+i*.001));
assert(path[0].every(x=>x===1)&&path.at(-1).every(x=>x===0));
for(let i=path.length-1;i>0;i--){
  assert.deepEqual(layers(.075+i*.001),path[i]);
  for(let j=0;j<6;j++){
    const delta=path[i-1][j]-path[i][j];
    assert(delta>=0&&delta<.017,'discontinuous layer '+j);
  }
}
near(layers(.53)[5],.5);
near(layers(1.65)[4],.5);
assert.deepEqual(pose({...o,nested:false}).weights,[1,0,0,0]);
assert.equal(model.oceanState(view,{...o,ocean:false}).volume,0);
console.log('OK — water, shells and inner sky fade in both directions');

for(const [lat,lon] of [[61,87],[73,-42],[0,24],[-12,-52],[-27,134],[-45,-69]]){
  const {area,east,north}=Carto.localScale(lat,lon);
  near(area,1,1e-5);
  assert(east>.90&&east<1.10&&north>.90&&north<1.10);
}
const aus=Carto.localScale(-27,134);
assert(aus.east*aus.north-aus.area>.03,'skew must enter the area determinant');
assert.equal(Carto.gaps.length,14);
for(const [,lo,hi] of Carto.gaps){
  const lon=(lo+hi)/2,scale=Carto.localScale(-23,lon);
  assert(scale.area>1&&scale.east>1&&Number.isFinite(scale.area));
  near(Carto.localScale(40,lon).area,1,1e-5);
}
console.log('OK — six land samples and 14 ocean gaps');

// Both spectra must be real, centred, repeatable and independent of the
// number of intervening frames (pause, a dropped frame or context restore).
const water=Function('Hive','Carto',[read('scene'),read('flight'),read('ocean'),read('waves'),
  read('surface').split('async function createSurface')[0],
  'return {seaSpectrum,surfProfiles,seaBands,waterContact,setWaterTap,chartBounds}'].join('\n'))(Hive,Carto);
const simulate=water.seaSpectrum(),first=simulate(15).slice();
assert.equal(first.length,64*64*2*4);
// The two bands share the same slopes but use different height scales.
// Check the shader's unpacking coefficients against the packed FFT data.
const waves=read('waves'),district=read('city-draw');
const unpack=Function('band','vec4','mix','return '+expression(waves,/return \(texel\*255\.-128\.\)\*([^;]+);/));
for(const layer of [0,1]){
  const scale=unpack(layer,(...values)=>values,(a,b,t)=>a*(1-t)+b*t);
  assert.deepEqual(scale,[layer?1/800:1/80,1/320,1/320,1/128]);
}
const cycles=Number(expression(district,/swellHit\(spectrum,uv\*([\d.]+)\+bend/));
const shortCycles=Number(expression(district,/windChop\(spectrum,pos\*([\d.]+)\+/));
assert(Number.isInteger(cycles)&&cycles>0&&shortCycles===cycles*8);
const crest=Function('h','return '+expression(waves,/float crestHeight\(float h\)\{\s*return ([^;]+);/));
// The front/back interval must contain the displaced surface for every
// possible packed value. Crest shaping must preserve the order of samples.
const bounds=expression(waves,/float front=-min\(([^;]+);/);
const [front,back]=bounds.match(/[\d.]+(?=\*scale)/g).map(Number);
let previous=-Infinity;
for(let i=0;i<256;i++){
  const h=crest((i-128)/80);
  assert(h>previous&&h<=front&&h>=-back);
  previous=h;
}
assert(crest(.8)>.8&&crest(-.8)>-.8&&crest(-.8)<0);
console.log('OK — city wave periods, height decoding and intersection bounds');
let changed=0;
const next=simulate(15+1/30);
for(let layer=0;layer<2;layer++){
  let energy=0,mean=0;
  const start=4096*layer;
  for(let i=0;i<4096;i++){
    const height=k=>first[4*(start+k)]-128;
    const h=height(i);
    energy+=h*h;mean+=h;
    if(next[4*(start+i)]!==128+h)changed++;
    // Test the slope across the wrap as well as inside each patch.
    const east=(i&63)===63?i-63:i+1,west=(i&63)===0?i+63:i-1;
    const value=(height(east)-height(west))*(layer?.8:1);
    near(first[4*(start+i)+1]-128,Math.min(127,Math.max(-128,value)),1.51);
  }
  assert(Math.abs(mean/4096)<.2&&energy/4096>800&&energy/4096<1100);
}
assert(changed>4096);
assert.deepEqual(simulate(15),first);
assert.deepEqual(water.seaSpectrum()(15),first);
// A resting lake on either bed must neither drift nor generate foam.
// The packed field is sampled using GL_LINEAR, including the time seam.
const calm=water.surfProfiles(0),surf=water.surfProfiles();
assert.equal(surf.length,32768);
for(const firstRow of [0,64]){
  let release=-1,previous=32,compression=0,reverse=0,forward=0;
  for(let t=0;t<64;t++){
    const row=(firstRow+t)*256;
    const next=(firstRow+(t+1)%64)*256;
    for(let i=0;i<62;i++){
      const k=row+i*4;
      assert(calm[k]===128&&calm[k+2]===128&&!calm[k+3]);
      assert(Math.abs(surf[k]-surf[next+i*4])<40,'water level discontinuity');
      forward=Math.max(forward,surf[k+2]-128);
      reverse=Math.max(reverse,128-surf[k+2]);
      compression=Math.max(compression,surf[k+3]);
    }
    const distance=surf[row+248]/8;
    assert(distance<=previous+.25,'bore travelled offshore');
    previous=distance;
    if(surf[row+252]===128){
      assert(release<0&&surf[row+250]>112&&surf[row+251]>90);
      release=distance;
    }
  }
  assert(forward>30&&reverse>30&&compression>220,'missing hydraulic jump or return flow');
  assert(firstRow?release>9&&release<14:release>24&&release<30,'wrong depth of breaking');
}
// A vertical ray through a folded quadratic has two intersections.
// The upper, outward-facing crossing is visible. The same solver must
// accept a linear arc (quadratic term zero) without dividing by zero.
const arcRoot=Function('a','b','c','const sqrt=Math.sqrt,det=b*b-a*c;return '+
  expression(waves,/float s=(b<0\.\?[^;]+);/));
near(arcRoot(1,-.5,.1875),.75);
near(arcRoot(0,.5,-.35),.35);
near(arcRoot(-1,.5,-.1875),.25);
console.log('OK — still water, surf propagation, depth-limited release and folded crest roots');
let uploads=0,profiles=0;
const bindings=[],waveTexture={};
const update=water.seaBands({TEXTURE0:33984,activeTexture(unit){bindings.push(unit)},
  createTexture:()=>waveTexture,bindTexture(_,texture){assert.equal(texture,waveTexture)},
  texStorage3D(...args){assert.equal(args.at(-1),4)},texParameteri(){},
  texSubImage3D(...args){
    assert.equal(args.at(-1).length,32768);
    if(args[4]===2){profiles++;assert.deepEqual(args.at(-1),surf)}
    else{assert.equal(args[4],0);uploads++}
  }});
assert.equal(profiles,0);
for(const [waves,waveTime] of [[0,0],[82,1],[82,1],[0,2],[82,2]])update({waves,waveTime});
assert.equal(update({waves:82,waveTime:2},5),update({waves:82,waveTime:2}));
assert.deepEqual(bindings.slice(-2),[33989,33986],'city and ocean share the same texture on separate units');
assert.equal(uploads,2);
assert.equal(profiles,1);
// Execute the actual serialized job, then race its reply with a camera
// jump, context loss and a host that forbids blob workers.
{
  let source,job,scheduled=false,created=0,stopped=0,revoked=0,denied=false;
  const url={createObjectURL(blob){source=blob.src;return 'blob:surf'},revokeObjectURL(){revoked++}};
  class Blob{constructor([src]){this.src=src}}
  class Worker{
    constructor(){
      if(denied)throw Error('disabled');
      created++;job=this;
    }
    terminate(){stopped++}
  }
  const create=Function('Worker','Blob','URL','setTimeout','clearTimeout',
    [read('scene'),waves,'return seaBands'].join('\n'))(
    Worker,Blob,url,()=>{scheduled=true;return 1},()=>{scheduled=false});
  const canvas=new EventTarget();
  let sent=0,profilesSent=0;
  const gl={canvas,isContextLost:()=>false,TEXTURE0:33984,activeTexture(){},
    createTexture:()=>({}),bindTexture(){},texStorage3D(){},texParameteri(){},
    texSubImage3D(...args){
      sent++;
      if(args[4]===2){profilesSent++;assert.deepEqual(args.at(-1),surf)}
    }};
  function deliver(stamp){
    let prepared;
    Function('self',source)({postMessage(data,transfer){
      const buffers=[data.profiles.buffer,data.modes.buffer];
      assert.equal(data.waveTime,stamp);
      if(stamp===undefined)assert.equal(data.pixels,undefined);
      else buffers.push(data.pixels.buffer);
      assert.deepEqual(transfer,buffers);
      prepared=structuredClone(data,{transfer});
    }});
    job.onmessage({target:job,data:prepared});
    return prepared;
  }
  const sample=create(gl);
  sample.prepare();sample.prepare();
  assert.equal(created,1);assert(scheduled);assert.equal(sent,0);
  deliver();
  assert(!scheduled);assert.equal(stopped,1);
  const frame={waves:82,waveTime:15};
  assert.deepEqual(sample(frame),first);
  assert.deepEqual(sample({...frame,waveTime:117}),simulate(117));
  assert.equal(profilesSent,1);assert.equal(sent,3);
  const jump=create(gl);
  jump.prepare();
  assert.deepEqual(jump(frame),first);
  assert(!scheduled);assert.equal(stopped,2);
  job.onmessage({target:job,data:null});
  const lost=create(gl);
  lost.prepare();
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert(!scheduled);assert.equal(stopped,3);
  denied=true;
  const blocked=create(gl);
  blocked.prepare();blocked.prepare();
  assert.deepEqual(blocked(frame),first);
  assert.equal(revoked,4);assert.equal(profilesSent,3);
  denied=false;
  const paused=create(gl),zero={waves:82,waveTime:0};
  paused.prepare(0);
  const held=deliver(0);
  assert.deepEqual(held.pixels,simulate(0));
  const before=sent;
  assert.equal(paused({...zero,waves:0}),undefined);
  assert.equal(sent,before);
  assert.equal(paused(zero,5),held.pixels,'first district uses the exact worker buffer');
  assert.equal(paused({...zero,simTime:86400000}),held.pixels,'UTC alone cannot advance the waves');
  assert.equal(sent,before+2);
  assert.deepEqual(paused(frame),first);
  assert.equal(sent,before+3);
  const resumed=create(gl);
  resumed.prepare(1.25);
  const stale=deliver(1.25);
  assert.deepEqual(stale.pixels,simulate(1.25));
  assert.deepEqual(resumed(frame),first,'playback resumed before the worker replied');
  assert.equal(profilesSent,5);assert(!scheduled);
  assert.equal(stopped,created);
}
console.log('OK — two wave bands, wrapped normals, replay and paused uploads');

const marine=Function('TAU',[read('marine'),read('vessels'),
  'return {vesselMesh,seaHeight,riverHeight,vesselPose,seaLane,riverCourse}'].join('\n'))(2*Math.PI);
// At zero phase and UV, bilinear filtering averages all four corners.
// Both paths must agree with the displaced crest after a tile change.
const corners=[0,63,4032,4095].reduce((sum,i)=>sum+first[4*i],0)/4;
const elevation=crest((corners-128)/80);
const river=(x,y)=>marine.riverHeight(first,x,y,15,1600);
near(river(.177,.81),river(1.177,-.19));
near(marine.riverHeight(null,.1,.2,15,1600),0);
near(marine.riverHeight(first,0,0,0,1600),.19*1600/(128*cycles)*elevation);
near(marine.seaHeight(first,0,0,0),1.66*elevation);
for(const kind of [0,1]){
  const {vertices,indices}=marine.vesselMesh(kind);
  assert(vertices.every(Number.isFinite)&&indices.every(i=>i<vertices.length/9));
  assert(indices.length%3===0&&indices.length>3000);
  const heights=vertices.filter((_,i)=>i%9===2);
  assert(Math.min(...heights)<0&&Math.max(...heights)>2);
  const at=t=>marine.seaLane(kind,0,0,t);
  const lane=at(5),{dx,dy}=lane;
  near(lane.x,0);near(Math.hypot(dx,dy),1);
  near(at(5.001).y-lane.y,at(5.001).x*dy/dx);
  // A camera move must not drag a boat along with it.
  near(marine.seaLane(kind,52,10,5).x+52,lane.x);
  const probe=(x,y)=>marine.seaHeight(first,x,y,15);
  near(probe(-.1,29),probe(4095.9,-4067));
  const flat=marine.vesselPose(kind,dx,dy,()=>0);
  near(flat.lift,0);near(flat.axes[8],1);
  const {axes,lift}=marine.vesselPose(kind,dx,dy,(x,y)=>.1*x-.03*y+.5);
  near(lift,.5);
  for(let i=0;i<9;i+=3)for(let j=0;j<9;j+=3)
    near(axes[i]*axes[j]+axes[i+1]*axes[j+1]+axes[i+2]*axes[j+2],i===j?1:0);
  assert(axes[8]<1);
}
console.log('OK — indexed hulls, map anchoring, wave probes, pitch and roll');

// Bound every visible point on the edge of the Earth pass even when the
// lens is inside a different cell, or close to a tilted horizon.
for(const tilt of [8,36,64,90])for(const r of [62,240,480])for(const off of [-2.7,-.5,0,1.8]){
  const c=Math.cos(tilt*Math.PI/180),s=Math.sin(tilt*Math.PI/180),ratio=Carto.OUTER_RATIO;
  const v={x:480+off*r,y:270-.45*off*r*s,r,c,s,a:0,
    flight:{x0:480,y0:270,R:r*ratio,D:780/(r*ratio),tx:-off/ratio,ty:.45*off/ratio,z:0,ratio}};
  const [ox,oy,k,target]=Hive.lens(v);
  const [l,b,w,h]=water.chartBounds(v,960,540);
  for(let i=0;i<96;i++)for(const z of [-.08,.24]){
    const x=Math.cos(i*Math.PI/48)*1.006,y=Math.sin(i*Math.PI/48)*1.006;
    const d=1-(y*c+z*s-target)*r*k;
    const px=ox+(v.x-ox+x*r)/d,py=oy+(v.y-oy+(y*s-z*c)*r)/d;
    if(d>.04&&px>=0&&px<960&&py>=0&&py<540)
      assert(px>=l&&px<=l+w&&540-py>=b&&540-py<=b+h,'clipped central cell');
  }
}
console.log('OK — central map scissor across 48 oblique and overhead views');

// Pick through the same perspective and deliver only the current impulse
// to the water pass. The street grid can recenter during propagation.
const f={D:.5,R:1300,tx:.1,ty:-.2,x0:400,y0:250,ex:0,ey:0,z:.007,ratio:Carto.OUTER_RATIO};
const v={flight:f,r:f.R,a:.7,c:.8,s:.6,zoom:1};
const options={...o,waveTime:5};
const tap=water.waterContact(v,510,330,options);
assert.equal(tap.layer,'earth');
const [px,py]=model.projectXY(v,tap.x,tap.y);
near(px,510);near(py,330);
assert.equal(water.waterContact(v,400,-400,options),undefined);
// The upper ocean and the open basins occupy different planes. Reproject
// the same off-axis tap to catch drift from either height or unit changes.
const cell=Hive.cells[1],ratio=f.ratio;
for(const [layer,zoom,level] of [['ocean',.09,model.oceanState(view,o).level],['hive',.3,cell.water]]){
  const outer={...v,zoom,r:38,flight:{...f,R:38,D:24,z:level/ratio,
    tx:cell.x/ratio,ty:cell.y/ratio}};
  const impact=water.waterContact(outer,416,262,{...options,outer:true,hive:true,ocean:true});
  assert.equal(impact.layer,layer);
  const [x,y]=model.projectXY(outer,impact.x/ratio,impact.y/ratio,level/ratio);
  near(x,416);near(y,262);
}
function sendTap(...args){
  let result;
  water.setWaterTap({uniform4f:(_, ...values)=>{result=values}},null,...args);
  return result;
}
options.waterTap=tap;
const local=sendTap(options,'earth',tap.x-1e-6,tap.y,2e7);
near(local[0],20);near(local[1],0);near(local[3],tap.radius*2e7);
assert.deepEqual(sendTap(options,'hive'),[0,0,0,0]);
options.waveTime=8;
assert.deepEqual(sendTap(options,'earth'),[0,0,0,0]);
const city={ox:1.5,oy:1.5,left:8192,top:7200,amount:1,m:[1400,0,0,1400]};
const viewCity={...v,flight:{...f,alt:5/2e7}};
options.waterTap=water.waterContact(viewCity,400,250,options,{current:()=>city,rise:()=>0});
const hit=sendTap(options,'city',8193,7200,1400);
near(hit[0],700-5*v.c/v.s*Math.sin(v.a));near(hit[1],2100-5*v.c/v.s*Math.cos(v.a));
assert.equal(options.waterTap.underlay.layer,'earth');
console.log('OK — water contact projection, coordinate changes and expiry');
