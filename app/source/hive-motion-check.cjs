'use strict';
// Exercise the actual mesh and framebuffer reuse policy without a GL context.
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../'+name+'.js','utf8');
const Hive=require('../hive.js');
const rock=Function('Hive',read('cavern')+';return cavernMesh()')(Hive);
const count=rock.vertices.length/8;
assert.equal(count,448*113);
assert(rock.vertices.every(Number.isFinite));
// A continuous dry ridge around the entire basin, including the coarse
// mesh in motion. A view-dependent vertex drop would undo that seal.
const waterMax=4.64*.70;
const stride=448*8;
assert.equal(rock.bounds.length,64*6);
for(let i=0;i<448;i++){
  assert(rock.vertices[60*stride+8*i+2]>waterMax,'submerged rim at '+i);
}
const shader=read('cavern').split('shader(gl.VERTEX_SHADER,')[1].split('shader(gl.FRAGMENT_SHADER,')[0];
assert.match(shader,/q\.y\*eye\.z-p\.z\*eye\.w/);
assert.match(shader,/q\.y\*eye\.w\+p\.z\*eye\.z/);
const {passage}=Hive;
assert(passage.clear<Math.min(...Hive.perimeter));
// Check the two bounds of the collision envelope against the actual mesh.
for(let i=0;i<rock.vertices.length;i+=8){
  const [x,y,z]=rock.vertices.subarray(i,i+3);
  assert(Math.hypot(x,y)>6.6&&z<4.35);
}
const flightAt=Function('innerWidth','innerHeight',read('scene')+'\n'+read('flight')+`
  const o={terrain:0,hive:true,outer:true},gpu=true,tiled=()=>true;
  return viewFrame;
`);
for(const [width,height,base] of [[375,812,174],[1280,720,310],[1920,600,236]]){
  const view=flightAt(width,height),ratio=123/448;
  for(const tilt of [23,44,90])for(const offset of [0,5.8,-7.5]){
    const a=tilt*Math.PI/180;
    let last;
    for(let i=0;i<=4800;i++){
      const zoom=.067*Math.exp(i/4800*Math.log(6/.067));
      if(offset&&zoom>.84)break;
      const pose={zoom,yaw:90,tx:offset/ratio,ty:0};
      const {flight:f,s,c}=view(pose,base,ratio,width/2,height/2,Math.sin(a),Math.cos(a));
      const r=Math.hypot(f.ex,f.ey)*ratio,h=(f.z+f.D*s)*ratio;
      assert(Math.abs(s*s+c*c-1)<1e-10);
      if(r>=6.6&&zoom<=.84)assert(h>4.7,'eye below the crest');
      if(last)assert(Math.hypot(r-last.r,h-last.h)<.009*ratio*f.D,'discontinuous approach');
      if(tilt<90&&!offset&&zoom>=.224&&zoom<.225)assert(r<5.1&&h<4,'missed the basin');
      if(last&&!offset)assert(f.D<=last.D+1e-8,'reversed dolly');
      last={r,h,D:f.D};
    }
  }
}
// Cover the extreme sizes of the dome, any point on the elliptical cap,
// and the full range of orbital angles at the lowest permitted hive tilt.
for(const tilt of [23,26,44,54,90]){
  const s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  for(let i=0;i<360;i+=3){
    const t=i*Math.PI/180;
    for(let k=0;k<=20;k++){
      const a=k*Math.PI/40,r=1.55*Math.cos(a)*123/448,z=Math.sin(a)*123/448;
      const x=r*Math.cos(t),y=r*Math.sin(t)-z*c/s;
      assert(Math.hypot(x,y)<passage.clear,'dome reaches foreground rock');
    }
  }
}
console.log('Fixed dry rim, depth projection and interior sky clearance OK');
for(let i=count-448;i<count;i++){
  const p=rock.vertices;
  assert(Math.hypot(p[i*8],p[i*8+1])>95,'mesh ends before the horizon fades');
}
const surface=read('surface');
const history=Function(surface+';return hiveHistory()')();
const v={zoom:.067,x:480,y:300,a:0,s:.81,c:.58,r:23};
const o={moving:false,cloudShift:0,waveTime:0,shellOpacity:70,fog:60,stars:100};
const sun={lon:10,lat:0},canvas={width:960,height:600};
function frame(eligible=true){
  o.waveTime+=.032;
  return history.reuse(eligible,v,o,sun,canvas);
}
assert(!frame());
assert(frame());
for(const invalidate of [
  ()=>v.a+=.01,()=>v.x+=.1,()=>v.zoom=.096,()=>canvas.width++,
  ()=>o.fog++,()=>o.shellOpacity++,()=>o.iceCover=75,()=>o.waterLevel=70,
  ()=>o.waveTime+=.22,()=>o.cloudShift+=.01,
  ()=>sun.lon++,()=>o.simTime=86400000,()=>o.stars=0,()=>o.sun=false,()=>o.moon=false,
  ()=>o.bloom=48,()=>o.phase=25,()=>history.clear()
]){
  invalidate();assert(!frame());assert(frame());
}
o.moving=true;assert(!frame());assert(!frame());
o.moving=false;assert(!frame());assert(frame());
assert(!frame(false));assert(!frame());assert(frame());
v.zoom=.224;assert(!frame());assert(!frame());
console.log('Distant mesh, cache hits, invalidation and motion OK');
// A single ray must agree for WebGL depth, 2D chart positions, and input
// even at fractional render scale, with a non-central target.
const library=Function(read('scene')+'\n'+read('flight')+`
  const o={terrain:0,hive:true,outer:true},gpu=true,tiled=()=>true,innerWidth=960,innerHeight=600;
  return {viewFrame,projectXY,screenToDisk};
`)();
let poses=0;
const ratio=123/448;
for(const zoom of [.022,.038,.067,.095,.16,.18,.20,.224,.32,.51,1]){
  for(const yaw of [-133,-26,0,45,103])for(const tilt of [7,23,26,54,90]){
    const t=tilt*Math.PI/180;
    const wide=library.viewFrame({zoom,yaw,tx:.19,ty:-.08},247,ratio,480,306,Math.sin(t),Math.cos(t));
    const {s,c}=wide;
    const v={...wide,r:wide.flight.R};
    assert(Number.isFinite(v.flight.D)&&v.flight.D>0);
    const ca=Math.cos(v.a),sa=Math.sin(v.a);
    for(const scale of [.65,1,1.75]){
      const {x:X,y:Y,r:R}={x:scale*wide.x,y:scale*wide.y,r:scale*wide.r};
      const [ox,oy,k,target]=Hive.lens({...wide,x:X,y:Y,r:R});
      for(const [x,y,z] of [[.5,.4,0],[-.65,.3,.28],[2,-1,Hive.lift(2,-1)],[8,-6,4.24],[11.5,19.91858,2.4]]){
        const u=ca*x-sa*y,w=sa*x+ca*y;
        const axial=w*c+z*s,depth=1-(axial-target)*R*k;
        if(depth<.08)continue;
        const px=ox+(X-ox+R*u)/depth,py=oy+(Y-oy+R*(w*s-z*c))/depth;
        const [screenX,screenY]=library.projectXY(v,x/ratio,y/ratio,z/ratio);
        assert(Math.hypot(px-scale*screenX,py-scale*screenY)<1e-7,'chart detached');
        const dx=(px-ox)*k,dy=(py-oy)*k;
        if(s+dy*c<.001)continue;
        const along=((py-Y)/R+c*z-dy*(s*z-target))/(s+c*dy);
        assert(Math.abs(along-w)<1e-8);
        assert(Math.abs((px-X)/R-dx*(along*c+z*s-target)-u)<1e-8);
        if(z===Hive.lift(x,y)&&Math.hypot(x,y)<3){
          const hit=library.screenToDisk(v,screenX,screenY);
          const point=Hive.unbend(hit[0]*ratio,hit[1]*ratio,v);
          assert(Math.hypot(point[0]-x,point[1]-y)<1e-7,'wrong cell');
        }
      }
      poses++;
    }
  }
}
console.log('Perspective projection and picking OK for',poses,'poses');
const {execFileSync}=require('node:child_process');
const map=execFileSync('dwebp',[__dirname+'/../terrain/base/bays.webp','-quiet','-pam','-o','-'],{maxBuffer:18000000});
const data=map.subarray(-2048*2048*4);
const alpha=(x,y)=>data[4*(Math.floor(x*512+1024)+2048*Math.floor(y*512+1024))+3];
for(const [x,y] of require('../hive.js').cells[0].edge){
  assert(alpha(x*.96,y*.96)>220,'central material stops before the ice crest');
  assert(alpha(x*1.14,y*1.14)<25,'central material enters another cell');
}
console.log('Neighbour water planes and central coastline OK');
// A circular coast can pass the alpha-boundary test while leaving the
// corners empty. Count dry, coloured land separately in each catchment.
const shore=require('../hive.js').cells[0].edge;
const vertices=shore.filter((_,i)=>!(i%12));
assert.equal(vertices.length,6);
const radii=vertices.map(([x,y])=>Math.hypot(x,y));
// The home cell is now intentionally asymmetric. Bound its eccentricity
// and the drift of the area centroid from the fixed camera target.
const spread=Math.max(...radii)/Math.min(...radii);
assert(spread>1.07&&spread<1.17);
let area2=0,cx=0,cy=0;
for(const [i,[x,y]] of shore.entries()){
  const [a,b]=shore[(i+1)%shore.length],cross=x*b-y*a;
  area2+=cross;cx+=(x+a)*cross;cy+=(y+b)*cross;
  assert(Math.hypot(x,y)>1.20,'inner ocean cut off by wall');
}
assert(Math.hypot(cx,cy)/(3*area2)<.09,'camera no longer near the middle');
const land=new Int32Array(6),ocean=new Int32Array(6);
const storm=Hive.storm;
// Follow a band for a quarter turn in both time directions. Canvas rotates
// the image, while the shader rotates the incoming sample coordinates.
const sky=Function('Hive',read('skyvolume')+';return skyVolumeGLSL')(Hive);
const twist=Function('radius','air','TAU','log','return '+sky.match(/float twist=([^;]+)/)[1]);
const rotation=read('fallback').match(/ctx\.translate\(cx,cy\);ctx\.rotate\(([^)]+)\)/)[1];
const paintAngle=Function('o','tau','turns','return '+rotation);
for(const direction of [-1,1]){
  const shift=direction/52,angle=paintAngle({cloudShift:shift},2*Math.PI,storm.turns);
  assert(Math.abs(angle-direction*Math.PI/2)<1e-8,'storm rotation or speed changed');
  for(const r of [.12,.4,.92]){
    const sample=x=>twist(r,{x},2*Math.PI,Math.log);
    assert(Math.abs(angle+sample(shift)-sample(0))<1e-8,'storm phase differs between renderers');
  }
}
let dryDistance=Infinity;
for(let y=-810;y<=810;y++)for(let x=-810;x<=810;x++){
  const u=x/512,v=y/512,r2=u*u+v*v;
  const i=4*((1024+y)*2048+1024+x);
  const dry=data[i]>25&&data[i]>.46*data[i+2];
  if(dry||data[i+3]<230){
    const dx=u-storm.x,dy=v-storm.y;
    dryDistance=Math.min(dryDistance,dx*dx+dy*dy);
  }
  if(r2<.85*.85||r2>1.17*1.17)continue;
  const k=(6+Math.round(Math.atan2(u,-v)*3/Math.PI))%6;
  (dry?land:ocean)[k]++;
}
for(let i=0;i<6;i++){
  const fill=land[i]/(land[i]+ocean[i]);
  assert(fill>.2&&fill<.79,'missing islands or water channels in sector '+i);
}
const margin=Math.sqrt(dryDistance)-storm.radius;
assert(margin>.01,'storm touches land or ice');
console.log('Six populated coastal sectors, minimum storm clearance',margin.toFixed(4));
// A material can reach all six vertices and still have a continuous
// continental ring. Measure exposed land from the *decoded* inner face
// of the physical ice on each bearing, independently of the coast generator.
const bed=execFileSync('dwebp',[__dirname+'/../terrain/basin.webp','-quiet','-ppm','-o','-'],{maxBuffer:16<<20})
  .subarray(-2048*2048*3);
let inlets=0,capes=0,widest=0;
for(let n=0;n<720;n++){
  const u=Math.cos(n*Math.PI/360),v=Math.sin(n*Math.PI/360);
  let r=.98;
  for(;r<1.66;r+=.002){
    const x=Math.floor(1024+u*r*1024/Hive.span),y=Math.floor(1024+v*r*1024/Hive.span);
    if(bed[3*(x+2048*y)+2]>=128)break;
  }
  assert(r<1.66,'missing glacial front');
  // Skip the mixed ice texels. Stop the headland at the first open
  // channel, allowing the detached islands farther out to keep their relief.
  let dry=0,width=0;
  for(let i=0;i<16;i++){
    const distance=.015+.009*i,t=r-distance;
    const k=4*(Math.floor(1024+u*t*512)+2048*Math.floor(1024+v*t*512));
    if(data[k]>25&&data[k]>.46*data[k+2]){
      if(i<5)dry++;
      if(i===0||width>0)width=distance;
    }else if(width>0)break;
  }
  if(dry===0)inlets++;
  if(dry===5)capes++;
  widest=Math.max(widest,width);
}
assert(inlets>144&&capes>180,'expected both open water and short glacial headlands');
assert(widest<.15,'continental belt reappeared at the ice front');
console.log('720 central ice bearings:',inlets,'open inlets,',capes,'capes, maximum reach',widest.toFixed(3));

// Read the actual tiles that users see, discarding the two-pixel gutters.
const width=1280,rgb=Buffer.alloc(width*width*3),origin=4096-width/2;
for(let ty=6;ty<=9;ty++)for(let tx=6;tx<=9;tx++){
  const tile=execFileSync('dwebp',[__dirname+'/../terrain/hive/4/'+tx+'/'+ty+'.webp','-quiet','-ppm','-o','-'])
    .subarray(-3*516*516);
  assert.equal(tile.length,3*516*516);
  const x=tx*512-origin,y=ty*512-origin;
  const start=Math.max(0,-x),stop=Math.min(512,width-x);
  for(let j=Math.max(0,-y);j<Math.min(512,width-y);j++){
    const row=(j+2)*516+2;
    tile.copy(rgb,3*((y+j)*width+x+start),3*(row+start),3*(row+stop));
  }
}
const bounds=[.60,.79,1,1.3],diff=[0,0,0],num=[0,0,0];
for(let y=0;y<width;y+=3)for(let x=0;x<width;x+=3){
  const u=(x+.5-width/2)*Hive.span/4096,v=(y+.5-width/2)*Hive.span/4096,r=Math.hypot(u,v);
  if(r<bounds[0]||r>=bounds[3])continue;
  const i=r<bounds[1]?0:r<bounds[2]?1:2;
  if(i===2){
    const b=Math.floor(1024+1024*u/Hive.span)+2048*Math.floor(1024+1024*v/Hive.span);
    if(bed[b*3+2]>20)continue;
  }
  const t=512*Hive.chartRadius(u,v,r,true)/r;
  const k=4*(Math.floor(1024+t*u)+2048*Math.floor(1024+t*v));
  if(data[k+3]<252)continue;
  const p=3*(x+width*y);
  diff[i]+=Math.abs(rgb[p+1]-data[k+1]);num[i]++;
}
for(let i=0;i<3;i++){
  assert(num[i]>5000&&diff[i]/num[i]<13,'unregistered central chart at '+bounds[i]);
}
console.log('Full-size hive tiles registered, chart errors',diff.map((d,i)=>(d/num[i]).toFixed(2)));

function entrance(precompute,link){
  const prepare=surface.slice(surface.indexOf('async function prepareHiveScene('),surface.indexOf('async function linkHive('));
  return Function('precomputeScene','linkHive',`
    const prepared={pending:true,regionSize:128},makeCellSkies=()=>({}),basinZones=a=>a;
    let linked,neighbours;
    ${prepare}
    return prepareHiveScene;
  `)(precompute,link);
}

// A narrow viewport can link the shaders before its first gesture without
// allocating the mesh. Hover, entry and retries must share the same work.
async function checkEntrance(){
  let builds=0,links=0,finish;
  const enter=entrance((_,state)=>{
    builds++;
    state.ready=new Promise(done=>{finish=done});
  },async()=>{if(++links===1)throw Error('link failure')});
  await assert.rejects(enter(false),/link failure/);
  await enter(false);
  assert.equal(builds,0);
  let arrived=false;
  const both=Promise.all([enter(),enter()]).then(()=>{arrived=true});
  await new Promise(done=>setImmediate(done));
  assert.equal(arrived,false);
  finish();await both;await enter();
  assert.equal(builds,1);
  assert.equal(links,2);
}

function streamFixture(load,callbacks,startup=false){
  const renderer={},timers=new Set();
  const state={
    window:{},location:{},URLSearchParams,draw:renderer,renderer:startup?null:renderer,performance,reduced:true,dirty:false,
    setTimeout(fn,ms){const task={fn,ms};timers.add(task);return task},
    clearTimeout(task){timers.delete(task)},
    load,callbacks
  };
  require('node:vm').runInNewContext(read('resources')+'\nhiveImage=load;streamHive(draw,callbacks)',state);
  function fire(ms){
    assert.equal(timers.size,1,'a single pending load');
    const [task]=timers;
    assert.equal(task.ms,ms);
    timers.delete(task);
    return task.fn();
  }
  return {renderer,state,timers,fire};
}

// Hold the rock image back while the real plate is already available.
// Run a background Canvas load and a WebGL approach before the idle timer.
async function checkStream(early,startup=false){
  const requests=[],shown=[];
  // Use the surface's actual callback with only the GL targets stubbed.
  const body=surface.slice(surface.indexOf('streamHive(draw,{')).match(/release\(\)\{([^{}]*)\}/)[1];
  const release=Function('history','mist','ocean','skyPoints',body),target={release(){}};
  let rock;
  const {renderer,state,timers,fire}=streamFixture(key=>{
    requests.push(key);
    if(key==='ledge')return new Promise((resolve,reject)=>{rock={resolve,reject}});
    return Promise.resolve(key);
  },{
    starting:startup?()=>state.renderer===null:undefined,
    alive:()=>true,preview:image=>shown.push(image),
    release:early?()=>release(history,target,target,target):undefined,
    prepare:early?async()=>{}:undefined,finish:image=>shown.push(image)
  },startup);
  renderer.prepareHive(false);
  assert.equal(requests.length,0,'keep the first map frame free');
  if(early){
    renderer.prepareHive(false,true,true);
    assert(!renderer.animateHive(),'prefetch must not animate hidden cells');
  }
  const first=fire(early?0:450);
  await new Promise(done=>setImmediate(done));
  assert.deepEqual(shown,['hive'],'draw the real plate before the rock arrives');
  assert(renderer.hivePending());
  if(startup){
    state.renderer=renderer;
    assert(renderer.hivePending(),'direct link must retain the in-flight request after startup');
  }
  if(early){
    renderer.prepareHive(true);
    assert(renderer.animateHive(),'visible rim should animate');
    renderer.prepareHive(false);renderer.prepareHive(true);
    assert.equal(timers.size,0,'reuse in-flight work');
    rock.reject(Error('interrupted'));await first;
    assert(renderer.hivePending());
    const retry=fire(3000);
    rock.resolve('ledge');await retry;
  }else{
    rock.resolve('ledge');await first;
  }
  assert(!renderer.hivePending());
  renderer.prepareHive(false);renderer.prepareHive(true);
  assert.equal(timers.size,0,'reuse the completed scene');
  if(early){
    v.zoom=.067;history.clear();assert(!frame());assert(frame());
    renderer.prepareHive(false,false);fire(2200);renderer.prepareHive(true);
    assert(!frame(),'redraw the world after the hidden tab released its ocean buffer');
    assert(frame());
  }
  assert.deepEqual(shown,['hive','ledge']);
  assert.deepEqual(requests,early?['hive','ledge','basin','ledge','basin']:['hive','ledge']);
}

// Exercise the real stream and preparation handshake with a controlled
// clock. A pending promise alone would let Node exit without a verdict.
async function checkDeferred(mode){
  const requests=[],closed=[],shown=[];
  let builds=0,links=0,alive=true;
  const prepare=entrance((_,mesh)=>{
    builds++;mesh.ready=Promise.resolve();
  },async()=>{
    links++;
    if(mode==='retry'&&links===1)throw Error('link failure');
  });
  const {renderer,state,timers,fire}=streamFixture(async key=>{
    requests.push(key);
    return {key,close:()=>closed.push(key)};
  },{
    alive:()=>alive,prepare,preview:image=>shown.push(image.key),
    finish:(rock,bed)=>shown.push(rock.key,bed.key)
  });
  const update=renderer.prepareHive;
  update(false,true,false,true);
  fire(450);
  await new Promise(done=>setImmediate(done));
  assert.deepEqual(requests,['hive','ledge','basin']);
  assert.deepEqual(shown,['hive']);
  assert.equal(builds,1,'start the worker before granting the link');
  assert.equal(links,0);
  assert.equal(timers.size,0,'keep linking deferred throughout motion');
  assert(renderer.hivePending());
  update(false);
  assert.equal(timers.size,1);
  update(false,true,false,true);
  assert.equal(timers.size,0,'cancel idle on resumed motion');
  await new Promise(done=>setImmediate(done));
  assert.equal(links,0,'resuming motion must not grant the permit');
  update(false);
  if(mode==='terrain'){
    renderer.terrainLinks=1;renderer.cancelHiveIdle();
    assert.equal(timers.size,0,'starting a link invalidates a previous idle deadline');
    update(false);
    assert.equal(timers.size,0);
    await new Promise(done=>setImmediate(done));
    assert.equal(links,0,'avoid queuing a hidden link behind a terrain pass');
    renderer.terrainLinks=0;
    update(false);fire(1200);
  }else if(mode==='idle')fire(1200);
  else if(mode==='visible')update(true,true,false,true);
  else if(mode==='lost'){alive=false;fire(1200)}
  else if(mode==='disabled'||mode==='reactivate'){
    update(false,false);
    if(mode==='reactivate')update(true); // Reactivate before cancellation settles.
  }else update(false,true,true,true);
  await new Promise(done=>setImmediate(done));
  assert.deepEqual(closed.sort(),['basin','hive','ledge']);
  if(mode==='lost'||mode==='disabled'||mode==='reactivate'){
    assert.equal(links,0);
    assert.deepEqual(shown,['hive']);
    assert.equal(timers.size,0);
    if(mode==='lost')return;
    if(mode==='reactivate')assert(state.dirty,'request a fresh frame after rapid reactivation');
    update(true);fire(0);
  }else if(mode==='retry'){
    assert.equal(links,1);
    assert.deepEqual(shown,['hive']);
    fire(3000);
  }
  await new Promise(done=>setImmediate(done));
  assert.equal(timers.size,0,'no stale wakeup after promotion');
  assert.equal(builds,1,'retain the original mesh across retries');
  assert.equal(links,mode==='retry'?2:1);
  assert.deepEqual(shown,['hive','ledge','basin']);
  assert.deepEqual(closed.sort(),requests.sort());
  assert(!renderer.hivePending());
}

// A later failure must free programs linked at earlier checkpoints.
// Group boundaries must not initialize a half-ready scene or poll twice.
async function checkShaderGroups(){
  const gl={getExtension:()=>null,VERTEX_SHADER:1,flush(){},getAttachedShaders:()=>[],
    getProgramInfoLog:()=>'test failure',getProgramParameter(job){job.polls++;return job.ok}};
  const materials=new Map(),initialized=[];
  const renderer={compile(){},properties:{get:m=>({currentProgram:{program:m}})}};
  class Material{
    constructor({name}){this.name=name;this.ok=true;this.polls=0}
    dispose(){this.disposed=true}
  }
  const shader=read('shader'),src=shader.slice(shader.indexOf('function releaseMapProgram('));
  const batch=Function('mapEngines','THREE','gl',src+';return createShaderBatch(gl)')(
    new Map([[gl,{renderer,mesh:{},materials}]]),{RawShaderMaterial:Material},gl);
  const add=name=>{
    const job=batch.begin(name);
    job.shader(1,'vertex');job.shader(2,'fragment');
    batch.afterLink(()=>initialized.push(name));
    return job.program;
  };
  const rock=add('rock');
  await batch.checkpoint();
  const sea=add('water');
  await batch.checkpoint();
  assert.equal(rock.polls,1);
  assert.equal(sea.polls,1);
  assert.deepEqual(initialized,[]);
  const mist=add('mist');
  mist.ok=false;
  await assert.rejects(batch.ready(),/test failure/);
  assert.equal(materials.size,0);
  assert(rock.disposed&&sea.disposed&&mist.disposed);
  assert.deepEqual(initialized,[]);
}

async function checkLoading(){
  await checkShaderGroups();
  await checkEntrance();
  await checkStream(false);await checkStream(true);await checkStream(true,true);
  for(const mode of ['idle','terrain','visible','approach','lost','disabled','reactivate','retry'])await checkDeferred(mode);
}
checkLoading().catch(error=>{console.error(error);process.exitCode=1});
