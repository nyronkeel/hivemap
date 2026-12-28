'use strict';
// Run with node source/ground-check.cjs. No GPU or network required.
const fs=require('node:fs'),assert=require('node:assert/strict');
const root=__dirname+'/../',Carto=require('../projection.js');
const read=f=>fs.readFileSync(root+f+'.js','utf8');
const lib=Function('Carto',[read('scene'),read('flight'),read('cities'),read('surface')].join('\n')+`
  const o={terrain:105},gpu=true,tiled=()=>true;
  heightAt=(x,y)=>.45+.23*Math.sin(x*114)*Math.cos(y*112);
  let innerWidth,innerHeight;
  return {screenToDisk,projectXY,terrainCamera,terrainCeilings,centralFootprint,innerFlight,coastFrame,setTerrainMarch,terrainRaySteps,make(w,h,c,r){
    innerWidth=w;innerHeight=h;
    const a=RAD*c.tilt;
    const v=viewFrame(c,w*.42,r,w/2,h/2,Math.sin(a),Math.cos(a));
    v.r*=r;return v;
  }};
`)(Carto);
// The sample lattice must not jump past a narrow ridge when the camera
// starts or stops moving. Cover the entire 1,300 km terrain range, well
// beyond the grazing-ray fog cut-off at 160 km.
for(const quality of [.7,1,1.4]){
  let probes;
  for(const moving of [false,true]){
    const gl={uniform3f(slot,stride,growth,tolerance){
      assert.equal(tolerance,moving?.33:.10);
      const distances=[];
      let t=0;
      for(let i=0;i<lib.terrainRaySteps;i++){
        t+=stride;
        distances.push(t);
        stride*=growth;
      }
      assert(t>=.065);
      if(probes)assert.deepEqual(distances,probes);
      probes=distances;
    }};
    lib.setTerrainMarch(gl,null,quality,moving);
    assert(probes);
  }
}
// Match the float operations in rayGap. The early result need not have
// the same magnitude, but a zero is a distinct hit on the sea plane.
function testRaySign(){
  const f=Math.fround;
  const mix=(a,b,w)=>f(f(a*f(1-w))+f(b*w));
  const ripples=[-.48*13.14,-2,0,3,.52*13.14].map(f);
  let positive=0,negative=0,zeros=0,ambiguous=0;
  function check(w,gap,alt,drop,rise,strength,eye,sample){
    const level=f(alt+drop);
    const displaced=f(rise+f(strength*f(sample-eye)));
    const exact=mix(gap,f(level-displaced),w);
    const centre=mix(gap,f(f(level-rise)+f(strength*eye)),w);
    const radius=f(f(f(6.84)*strength)*w);
    const pad=f(f(.000004)*f(Math.abs(gap)+Math.abs(alt)));
    const bound=f(f(radius+f(.01))+pad);
    const skip=w>0&&strength>0&&Math.abs(centre)>bound;
    if(exact===0){
      zeros++;
      assert(!skip,'an exact hit must evaluate the ripple');
    }else if(skip){
      assert.equal(Math.sign(centre),Math.sign(exact));
      if(exact>0)positive++;else negative++;
    }else if(w>0&&strength>0)ambiguous++;
  }
  for(const w of [0,1e-6,.08,.5,.92,.999999,1].map(f)){
    // Both local and blended exact hits, including negative slopes.
    check(w,0,100,-120,-20,2,-2,-2);
    check(w,0,100,-120,-30,2,-2,3);
    check(w,-50,100,-70,-20,2,3,3);
    for(const strength of [0,.001,.74,3.74].map(f))for(const eye of ripples)for(const sample of ripples){
      for(const [alt,drop,rise] of [[1.8,-1.7,-.1],[145,-155,40],[1850,-1490,350],[64000,80,-125]]){
        // Bracket cancellation between terrain and the local plane on
        // both sides of the possible ripple displacement.
        const centre=alt+drop-rise+strength*eye;
        const cancel=w<1?-w*centre/(1-w):0;
        for(const gap of [-22000,0,22000,cancel,cancel-6.84*strength,cancel+6.84*strength])
          check(w,f(gap),f(alt),f(drop),f(rise),strength,eye,sample);
      }
    }
  }
  assert(positive&&negative&&zeros&&ambiguous);
}
testRaySign();
function testCentralFootprint(){
  const F=Math.fround;
  // Bracket the last safe target for a ray fired radially outward.
  // Cover the minimum ray length, the 9D cap, the
  // tilted eye offset and a nadir view with no horizontal offset.
  for(const [D,c,limit] of [[.0001,1,.7609],[.03,.8,.532],[.072,0,.178]]){
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,x=Math.sin(a),y=Math.cos(a);
      const view=r=>({a,c,flight:{tx:r*x,ty:r*y,D}});
      const v=view(limit-.00001);
      assert(lib.centralFootprint(v),'safe chart should not require the rim');
      assert(!lib.centralFootprint(view(limit+.00001)),'keep the float safety margin');
      // Reconstruct the vertex shader eye and the envelope of possible
      // hits in float precision. The rim starts warping at .835 radii.
      const f=v.flight,reach=F(Math.max(F(.065),F(F(D)*9)));
      const offset=F(F(c)*F(D));
      const ex=F(F(f.tx)+F(F(Math.sin(F(a)))*offset));
      const ey=F(F(f.ty)+F(F(Math.cos(F(a)))*offset));
      for(let j=0;j<16;j++){
        const angle=j*Math.PI/8;
        const u=F(ex+F(reach*F(Math.sin(angle))));
        const w=F(ey+F(reach*F(Math.cos(angle))));
        assert(Math.hypot(u,w)<.835,'chart-only ray can reach the warped rim');
      }
    }
  }
  assert(!lib.centralFootprint({a:0,c:1,flight:{tx:0,ty:0,D:.09}}),
    'a distant grazing view can leave the chart even when targeting the pole');
}
testCentralFootprint();
function testInnerFlight(){
  const w=392,h=800,R=w*12;
  for(const ratio of [Carto.OUTER_RATIO,1]){
    function view(tx,ty,tilt){
      const v=lib.make(w,h,{tx,ty,yaw:0,tilt,zoom:R/(w*.42*ratio)},ratio);
      v.flight.z=0;
      return v;
    }
    // At nadir the sea plane has a known CSS radius R. Put exactly one
    // off-axis corner just inside or outside the chart, in each quadrant.
    for(const dpr of [.75,2])for(const sx of [-1,1])for(const sy of [-1,1]){
      const canvas={width:w*dpr,height:h*dpr},x0=w*.37,y0=h*.42;
      const dx=((sx>0?w:0)-x0)/R,dy=((sy>0?h:0)-y0)/R;
      for(const edge of [.8259,.8261]){
        const v=view(sx*edge*Math.SQRT1_2-dx,sy*edge*Math.SQRT1_2-dy,90);
        Object.assign(v.flight,{x0,y0});
        v.r*=dpr/ratio;
        assert(!lib.centralFootprint(v),'the ray cap alone reaches the rim');
        assert.equal(lib.innerFlight(v,canvas),edge<.826,
          `off-axis corner ${sx},${sy} at ${edge}, DPR ${dpr}, ratio ${ratio}`);
      }
    }
    const canvas={width:w,height:h};
    const inward=view(0,.72,40);
    // All four sea hits are safe, yet the elevated eye is outside. A
    // nearer ridge can still intercept the ray before it enters the chart.
    for(const x of [0,w])for(const y of [0,h])
      assert(Math.hypot(...lib.screenToDisk(inward,x,y,false,0))<.826);
    inward.r/=ratio;
    assert(!lib.innerFlight(inward,canvas),'the eye must also be inside');
    const low=view(0,0,4);
    low.r/=ratio;
    assert(!lib.innerFlight(low,canvas),'sky-facing corners have no sea hit');
    const safe=view(0,0,60);
    safe.r/=ratio;
    assert(lib.innerFlight(safe,canvas),'a downward view can use the inland pass');
    for(const patch of [{street:{}},{blend:0},{z:-.001}])
      assert(!lib.innerFlight({...safe,flight:{...safe.flight,...patch}},canvas));
  }
}
testInnerFlight();
function testTerrainCeilings(){
  const {terrainCeilings}=lib,TAU=2*Math.PI,metres=20000000,F=Math.fround;
  // Synthetic DEM with a single narrow peak at a time. Use the same byte at
  // all four overlapping 2x2 footprints, including the two 600-cell seams.
  const bytes=new Uint8Array(1200*1200*4),out=new Float32Array(4),atlas={atlas:true};
  function peak(x,y,h){
    const i=4*(1200*y+x);
    bytes[i]=bytes[i-3]=bytes[i-4798]=bytes[i-4801]=h;
  }
  function fixture(lat,lon){
    const [ex,ey]=Carto.xy(lat,lon),a=2.24,c=.99998,D=.003;
    const view={a,c,flight:{ex,ey,tx:ex-Math.sin(a)*c*D,ty:ey-Math.cos(a)*c*D,
      D,alt:740/metres,scale:350,gain:.00104}};
    const win=new Float32Array([(Math.round(18+lon/10)-1)/36,(Math.round(9-lat/10)-1)/18,1,1]);
    return {view,win};
  }
  // Round the shader eye and interpolate the two independently quantized
  // latitude rows. Sample both sides of the wrap and the four neighbours.
  function probe(view,win,distance,angle){
    const f=view.flight,run=F(F(view.c)*F(f.D));
    const x=F(F(F(f.tx)+F(Math.sin(F(view.a))*run))+F(distance/metres*Math.cos(angle)));
    const y=F(F(F(f.ty)+F(Math.cos(F(view.a))*run))+F(distance/metres*Math.sin(angle)));
    const u=F(F(Math.atan2(x,y)/TAU+.5)-win[0]);
    const r=F(Math.hypot(x,y))*1024,j=Math.floor(r);
    const row=k=>Math.round((90-Carto.latitude(k/1024))*65535/180);
    const v=F(F((row(j)*(1+j-r)+row(j+1)*(r-j))/65535)-win[1]);
    return [Math.floor(F((u-Math.floor(u))*21600)-.5),Math.floor(F(v*10800)-.5)];
  }
  for(const [lat,lon] of [[46,8],[40,10],[72,179.999],[72,-179.999],[27,0],[55,-160]]){
    const {view,win}=fixture(lat,lon);
    const radii=[1000,3000,8000];
    if(lat===40||lat===46){
      view.flight.alt=14/metres;
      radii.push(48000);
    }
    for(const [band,radius] of radii.entries()){
      for(let i=0;i<16;i++){
        const [x,y]=probe(view,win,radius-.01,i*TAU/16);
        for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++){
          peak(x+dx,y+dy,211);
          terrainCeilings(out,bytes,win,view,atlas);
          assert(out[band]>=211/255*(1+.306*.049),'missed '+[lat,lon,band,i,x+dx,y+dy]);
          assert(out[0]<=out[1]&&out[1]<=out[2]);
          peak(x+dx,y+dy,0);
        }
      }
    }
  }
  const {view,win}=fixture(40,10);
  peak(600,600,221);
  terrainCeilings(out,bytes,win,view,atlas);
  assert(out[0]>221/255);
  peak(600,600,15);
  terrainCeilings(out,bytes,win,view,atlas);
  assert(out[2]>15/255&&out[2]<16/255,'previous peak retained after DEM update');
  // A stale peak must never shorten the search after a window change.
  const cache={};
  terrainCeilings(out,bytes,win,view,atlas,null,cache);
  assert(out[3]>15/255&&out[3]<16/255);
  const old=out[3];
  terrainCeilings(out,bytes,win,view,atlas,null,cache);
  assert.equal(out[3],old);
  const copy=bytes.slice();
  copy[4*(1200*600+629)]=238;
  terrainCeilings(out,copy,win,view,atlas,null,cache);
  assert(out[3]>=238/255&&out[2]===old);
  terrainCeilings(out,copy,win,view,atlas,[.35,0],cache);
  assert(out[2]>0&&out[3]===0,'edge only disables the far band');
  function disabled(data,window,v=view,o=atlas,shift){
    out.fill(1);
    terrainCeilings(out,data,window,v,o,shift);
    assert.deepEqual([...out],[0,0,0,0],'must clear all stale bounds');
  }
  disabled(null,win);
  for(const shift of [[.5,0],[-.5,0],[0,.5],[0,-.5]])disabled(bytes,win,view,atlas,shift);
  disabled(bytes,[win[0],win[1],1,.999]); // coarse terrain can still exceed this DEM
  disabled(bytes,win,view,{atlas:false});
  disabled(bytes,fixture(40,60).win);
  disabled(bytes,[.527,.222,1]); // eye inside coarse/fine transition
  for(const lat of [12,83]){
    const off=fixture(lat,10);
    disabled(bytes,off.win,off.view);
  }
  for(const change of [{scale:31},{gain:0}]){
    disabled(bytes,win,{...view,flight:{...view.flight,...change}});
  }
  disabled(new Uint8Array(64),win);
  console.log('OK — 1280 peak placements, wrapped longitude, seams, quantized latitude, DEM replacement and fallback');
}
testTerrainCeilings();
// The shoreline at a plant root must remain anchored while the observer
// moves. Exercise the same float upload and east/west wrap as the shaders.
{
  const axes=new Float32Array(8);
  for(const [lat,lon] of [[46.45,30.77],[45.0000003,35.0000003],[37.78,-122.4],[-33.91,18.42],[63,179.99999],[63,-179.99999]]){
    const [ex,ey]=Carto.xy(lat,lon);
    const x=Math.round(18+lon/10)-1,y=Math.round(9-lat/10)-1;
    lib.coastFrame(axes,{ex,ey},new Float32Array([x/36,y/18,2]));
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,dx=500*Math.cos(a),dy=500*Math.sin(a);
      const u=ex+dx/2e7,v=ey+dy/2e7,phi=Carto.latitude(Math.hypot(u,v));
      const lambda=Carto.inverse(phi,Math.atan2(u,v)*180/Math.PI);
      const col=axes[4]+axes[6]+axes[0]*dx+axes[2]*dy,row=axes[5]+axes[7]+axes[1]*dx+axes[3]*dy;
      assert(Math.abs(col-((lambda+540-x*10)%360)*60)<.001);
      assert(Math.abs(row-(90-y*10-phi)*60)<.001);
    }
    // Both sides of a ten-degree window handover must preserve sub-cell
    // precision, even if the eye is only a few centimetres from a grid line.
    const shifted=new Float32Array(8);
    const shift=cell=>Math.abs(cell-600)>32?Math.sign(cell-600):0;
    const dx=shift(axes[4]),dy=shift(axes[5]);
    lib.coastFrame(shifted,{ex,ey},new Float32Array([(x+dx)/36,(y+dy)/18,2]));
    assert.equal(axes[4]-shifted[4],dx*600);
    assert.equal(axes[5]-shifted[5],dy*600);
    for(const k of [6,7])assert(Math.abs(axes[k]-shifted[k])<1e-7);
    lib.coastFrame(axes,{ex,ey},[x/36,y/18,1]);
    assert(axes.every(v=>v===0),'discard stale offsets without coast data');
  }
}
// A direct street link must keep its lens when no city data is available.
// Reconstruct the shader eye and horizontal field of view at two pixel ratios.
for(const [w,h,dpr,ratio] of [[1280,720,.75,Carto.OUTER_RATIO],[390,844,2,1]]){
  const [tx,ty]=Carto.xy(51.051639,13.739433);
  const v=lib.make(w,h,{tx,ty,yaw:-76,tilt:4,zoom:2**25},ratio);
  v.r*=dpr/ratio;
  assert.equal(lib.terrainCamera(v),v);
  const f=v.flight;
  f.y0-=35;
  for(const weight of [.5,1]){
    const tilt=(4-64*weight)*Math.PI/180,focal=w*.5/Math.tan(Math.PI/12);
    f.street={weight,tilt,focal,height:f.alt*2e7+(300-1.8)*weight};
    const view=lib.terrainCamera(v),p=view.flight;
    assert.notEqual(p,f);
    assert(Math.abs(p.tx+Math.sin(v.a)*view.c*p.D-f.ex)<1e-12);
    assert(Math.abs(p.ty+Math.cos(v.a)*view.c*p.D-f.ey)<1e-12);
    assert(Math.abs((p.z+view.s*p.D-f.floor)*2e7-f.street.height)<1e-7);
    assert(Math.abs(p.alt*2e7-f.street.height)<1e-7);
    assert(Math.abs(Math.atan2(view.s,view.c)-tilt)<1e-12);
    assert(Math.abs(view.r*ratio*p.D/dpr-((1-weight)*f.R*f.D+weight*focal))<1e-8);
    assert.equal(p.y0,h/2-35*(1-weight));
  }
}
let poses=0;
for(const [w,h] of [[1120,670],[375,812],[1920,1080]])
for(const ratio of [Carto.OUTER_RATIO,1])
for(const tilt of [4,12,30,75,90])
for(const yaw of [-135,-22,65,167]){
  let old=0;
  for(let i=12;i<=25;i+=.25){
    const v=lib.make(w,h,{tx:.243,ty:-.16,yaw,tilt,zoom:2**i},ratio);
    assert(v.r>old);old=v.r;
    assert(v.flight.alt*2e7>1.799999);
    if(i===25)assert(Math.abs(v.flight.alt*2e7-1.8)<1e-6);
    const [x,y]=lib.screenToDisk(v,w/2+21,h/2+30,true);
    const [u,s]=lib.projectXY(v,x,y);
    assert(Math.hypot(u-(w/2+21),s-(h/2+30))<.03);
    poses++;
  }
}
for(const name of ['ground','ground-shape']){
  const data=fs.readFileSync(root+'terrain/base/'+name+'.webp');
  assert.equal(data.subarray(8,12).toString(),'WEBP');
  assert.equal(data.readUInt32LE(4)+8,data.length,'truncated '+name);
  // Only the optional standalone build writes the file:// helpers.
  const helper='terrain/base/'+name;
  if(fs.existsSync(root+helper+'.js'))assert(read(helper).includes(data.toString('base64')));
}
// Reuse a single pair across resolution changes. Neither an allocation
// failure nor an interrupted idle release may steal another pass's target.
function testAirTarget(march){
  const bindings=[],textures=new Set(),buffers=new Set(),pending=new Set(),ocean={};
  let unit,frame,allocations=0,valid=true;
  const gl={
    drawingBufferWidth:753,drawingBufferHeight:413,TEXTURE0:0,FRAMEBUFFER_COMPLETE:1,
    activeTexture:i=>unit=i,bindTexture:(_,tex)=>bindings[unit]=tex,
    createTexture(){const tex={};textures.add(tex);return tex},
    deleteTexture(tex){assert(textures.delete(tex))},
    createFramebuffer(){allocations++;const fb={};buffers.add(fb);return fb},
    bindFramebuffer:(_,next)=>frame=next,deleteFramebuffer(fb){assert(buffers.delete(fb))},
    texParameteri(){},texStorage2D(){},framebufferTexture2D(){},drawBuffers(){},
    checkFramebufferStatus:()=>Number(valid||march&&buffers.size===1)
  };
  const make=Function('setTimeout','clearTimeout',read('surface')+';return airTarget')(
    fn=>{pending.add(fn);return fn},fn=>pending.delete(fn));
  const target=make(gl,march);
  assert(target.prepare('urban',ocean));assert.equal(frame,ocean);
  assert.equal(target.bytes,768*448*(march?16:12));
  assert.equal(bindings[3],'urban');
  let hit;
  if(march){
    target.trace();hit=frame;
    assert(buffers.has(hit));
    target.sample();assert(textures.has(bindings[16]));
  }
  target.begin();assert(buffers.has(frame)&&frame!==hit);
  target.read(ocean);assert.equal(frame,ocean);
  assert(textures.has(bindings[3])&&textures.has(bindings[8])&&bindings[3]!==bindings[8]);
  if(march)assert(bindings[16]!==bindings[3]&&bindings[16]!==bindings[8]);
  target.end('urban','atlas');
  assert.equal(bindings[3],'urban');assert.equal(bindings[8],'atlas');
  target.idle();target.idle();assert.equal(pending.size,1);
  gl.drawingBufferWidth=677;
  assert(target.prepare('urban',ocean));assert.equal(pending.size,0);assert.equal(allocations,march?2:1);
  gl.drawingBufferWidth=900;valid=false;
  assert(!target.prepare('urban',ocean));assert.equal(frame,ocean);
  assert.equal(target.bytes,0);assert.equal(textures.size,0);assert.equal(buffers.size,0);
  valid=true;assert(target.prepare('urban',null));assert.equal(frame,null);
  target.idle();pending.forEach(fn=>fn());
  assert.equal(target.bytes,0);assert.equal(textures.size,0);assert.equal(buffers.size,0);
}
testAirTarget(false);testAirTarget(true);
async function testCache(width,surfacePrefix=''){
  const tasks=new Set(),pending=[],textures=new Set(),bindings=[];
  let closed=0,unit,now=0;
  const gl={TEXTURE0:0,isContextLost:()=>false,activeTexture:u=>unit=u,
    createTexture(){const tex={};textures.add(tex);return tex},
    deleteTexture(tex){assert(textures.delete(tex))},
    bindTexture(_,tex){bindings[unit]=tex},texStorage2D(){},texSubImage2D(){},
    texParameteri(){},generateMipmap(){}};
  const kit={gl,surfacePrefix,innerWidth:width,location:{protocol:'http:'},navigator:{deviceMemory:8},performance:{now:()=>now},
    setTimeout(fn){tasks.add(fn);return fn},clearTimeout:fn=>tasks.delete(fn),
    requestAnimationFrame:()=>1,ease01:x=>Math.min(1,x),loadImage(src,w){
      assert(src.startsWith('terrain/'+surfacePrefix+'base/ground'));
      assert.equal(w,width>700?2048:1024);
      return new Promise(resolve=>pending.push(()=>resolve({close(){closed++}})));
    }};
  const cache=Function(...Object.keys(kit),read('ground')+';return groundCache(gl,()=>{})')(...Object.values(kit));
  const bind=n=>cache.bind(n,'hive','day');
  bind(0);assert.equal(pending.length,0);
  bind(600);bind(600);assert.equal(pending.length,1);
  pending.shift()();await Promise.resolve();
  assert.equal(textures.size,1);assert.equal(pending.length,0);
  bind(4000);pending.shift()();await Promise.resolve();bind(5000);
  assert.equal(cache.stats().ready,false,'the detail textures are still fading in');
  now=370;bind(5000);
  assert.equal(cache.stats().ready,true);
  assert.equal(cache.stats().bytes,2*Math.floor((width>700?2048:1024)**2*16/3));
  assert.equal(textures.size,2);
  const weight=n=>{bind(n);return cache.blend(n,true)};
  assert.equal(weight(650),0);
  assert.equal(weight(1600),0);
  now+=160;assert.equal(weight(1600),.5);
  now+=160;assert.equal(weight(1600),1,'a steady pan uses one terrain pass');
  assert.equal(weight(1180),1);
  assert.equal(weight(800),1);
  now+=80;assert.equal(weight(800),.75);
  assert.equal(weight(1400),.75,'a reversal starts at the same blend');
  now+=330;assert.equal(weight(1400),1);
  assert.equal(cache.blend(1400,false),0,'never skip terrain before the local program is ready');
  assert.equal(weight(2300),.5,'quick descent has no late jump');
  assert.equal(weight(3000),1);
  assert.equal(weight(544),.5,'quick ascent has no late jump');
  bind(0);bind(8000);assert.equal(tasks.size,0);
  bind(0);assert.equal(bindings[0],'day');assert.equal(bindings[15],'hive');
  assert.equal(cache.stats().ready,false);
  tasks.forEach(fn=>fn());
  assert.equal(cache.stats().bytes,0);assert.equal(textures.size,0);
  bind(6000);assert.equal(pending.length,1);bind(0);pending.shift()();await Promise.resolve();
  assert.equal(textures.size,0);assert.equal(closed,3);assert.equal(pending.length,0);
}
// The same atlas is shared by the district and rural passes. Dropping a
// context while decoding cannot upload old foliage into its replacement.
async function woodland(){
  const pending=[],listeners=new Map(),textures=new Set(),params=new Map();
  class Image{
    decode(){
      assert.equal(this.src,'trees');
      this.naturalWidth=this.naturalHeight=2048;
      return new Promise(resolve=>pending.push(resolve));
    }
  }
  const gl={
    canvas:{addEventListener:(k,fn)=>listeners.set(k,fn),removeEventListener:k=>listeners.delete(k)},
    TEXTURE_BINDING_2D:1,UNPACK_PREMULTIPLY_ALPHA_WEBGL:2,UNPACK_FLIP_Y_WEBGL:3,
    createTexture(){const t={};textures.add(t);return t},
    deleteTexture:t=>textures.delete(t),isContextLost:()=>false,
    getParameter:k=>params.get(k),bindTexture:(_,t)=>params.set(1,t),
    pixelStorei:(k,v)=>params.set(k,v),texParameteri(){},texImage2D(){},
    generateMipmap(){assert.equal(params.get(2),true);assert.equal(params.get(3),false)}
  };
  const {prepare,release,groves,foliageStats}=Function('Image','surfaceFiles','location',[
    read('forest'),read('meadow'),'let dirty=false;return {prepare:prepareFoliage,release:releaseFoliage,groves:groveTiles,foliageStats}'
  ].join('\n'))(Image,{woodland:'trees'},{protocol:'http:'});
  function stats(active=true,loading=false){
    const state={loading};
    foliageStats(gl,state,active);
    return state;
  }
  assert(!stats().loading);
  const first=prepare(gl);
  assert.equal(first,prepare(gl));assert.equal(pending.length,1);
  assert(stats().loading&&!stats(false).loading,'only visible woodland holds a snapshot');
  listeners.get('webglcontextlost')();
  assert(!stats().loading);
  const next=prepare(gl);
  pending.shift()();await Promise.resolve();
  assert(!first.ready&&!next.ready&&stats().loading);
  params.set(1,'road');params.set(2,false);params.set(3,true);
  pending.shift()();await Promise.resolve();
  assert.deepEqual([...params.values()],['road',false,true]);
  assert(next.ready&&next.bytes===22369280);
  assert.deepEqual(stats(),{loading:false,woodlandBytes:next.bytes});
  assert(stats(true,true).loading,'preserve pending terrain loads');
  release(gl);assert.equal(listeners.size+textures.size,0);
  const failed=prepare(gl);
  failed.retry=performance.now()+15000;
  assert(!stats().loading,'a retry timer is not an active decode');
  release(gl);pending.shift()();await Promise.resolve();

  const tiles=new Float32Array(101*4);
  for(const mobile of [false,true])for(const h of [1.8,45,190])for(let a=0;a<6.28;a+=.29){
    const n=groves(tiles,Math.cos(a),Math.sin(a),.3,Math.sqrt(.91),h,mobile);
    assert(n>=36&&n<=tiles.length);
    assert.deepEqual([...tiles.slice(0,3)],[-7,-7,4]);
    const unique=new Set();
    for(let i=0;i<n;i+=4){
      const [x,y,cell]=tiles.subarray(i,i+3);
      assert.equal(4096%cell,0);
      if(i<36)assert(Math.max(Math.abs(x+7),Math.abs(y+7))<=14);
      unique.add(x+','+y);
    }
    assert.equal(unique.size,n/4);
  }
}
(async()=>{
  await woodland();
  await testCache(1120);await testCache(390,'generated/');
  console.log('OK — '+poses+' near poses, eye clearance, picking, serial decode, cancellation, release and sampler restoration');
})().catch(err=>{console.error(err);process.exitCode=1});
