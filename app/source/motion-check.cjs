'use strict';
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../'+name+'.js','utf8');
const {detailFade,basinGrid,basinPatch,basinDetail,framePacer}=Function('document','reduced',[
  read('pacing'),read('basins'),'return {detailFade,basinGrid,basinPatch,basinDetail,framePacer}'
].join('\n'))({createElement(){
  return {
    style:{},setAttribute(){},getContext(){return {drawImage(source){assert.equal(source,frame)}}},
    remove(){this.removed=true},
    animate(keys,{duration}){
      assert.deepEqual(keys,[{opacity:1},{opacity:0}]);assert(duration>0);
      return this.animation={cancel(){this.canceled=true}};
    }
  };
}},false);
let cover;
const frame={width:500,height:300,animate:true,after(c){cover=c}};
const f=detailFade();
f.hold(frame);f.reveal();
assert.equal(cover.style.pointerEvents,'none');
const first=cover;
f.hold(frame);
assert(first.removed&&first.animation.canceled&&!first.animation.onfinish);
f.reveal();cover.animation.onfinish();assert(cover.removed&&cover.width===1);
f.cancel();
// The preview is never dismissed before the GPU completes its own frame.
// A new gesture can interrupt the wait without mutating the next cover.
let pending,done=false;
global.requestAnimationFrame=cb=>{pending=cb;return 1};
global.cancelAnimationFrame=()=>{pending=null};
f.hold(frame);f.reveal(()=>done);
assert(pending&&!cover.animation);
pending();assert(!cover.animation);
done=true;pending();assert(cover.animation);
f.cancel();f.hold(frame);f.reveal(()=>false);f.cancel();
assert(!pending&&cover.removed);
delete global.requestAnimationFrame;delete global.cancelAnimationFrame;
const reducedFade=Function('reduced',read('pacing')+'\nreturn detailFade()')(true);
reducedFade.hold(frame);reducedFade.reveal();
// A delayed fence may still be pending on the next animation frame.
// Keep input responsive without letting submissions grow unbounded.
{
  let polls=0,flushes=0,current;
  const draw={},freed=[],gl={
    drawingBufferWidth:1152,drawingBufferHeight:576,TIMEOUT_EXPIRED:1,
    fenceSync:()=>current={ready:false},clientWaitSync:(f,flags,timeout)=>{
      assert.equal(timeout,0);assert.equal(flags,0);polls++;return f.ready?0:1;
    },
    deleteSync:f=>freed.push(f),flush:()=>flushes++
  };
  const make=Function('activeDraw',read('shader')+';return mapFrameQueue')(true);
  const queue=make(gl,draw);
  queue.finish();
  assert(draw.busy()&&polls===1&&flushes===0);
  const ready=draw.lastFrameReady();
  for(let i=0;i<30;i++)assert(draw.busy()&&!ready());
  assert.equal(freed.length,0);
  current.ready=true;
  assert(!draw.busy()&&ready());
  queue.finish();assert(draw.busy()&&ready());
  assert.equal(flushes,0);
  queue.release();assert(!draw.busy()&&ready()&&freed.length===2);
  gl.drawingBufferWidth=480;gl.drawingBufferHeight=270;
  queue.finish();assert(draw.busy(),'small drawing buffer added a frame of latency');
  queue.release();
  queue.finish();queue.finish();assert(draw.busy());queue.release();
  assert.equal(freed.length,5);
  const marker={ready:false};
  queue.finish(marker);
  assert(draw.busy(true));
  marker.ready=true;
  assert(!draw.busy(true)&&draw.busy(),'capture must wait for all draws');
  const tail=current,next={ready:false};
  queue.finish(next);
  const beforePartial=polls;
  assert(freed.includes(marker)&&freed.includes(tail));
  assert(draw.busy(true),'cannot admit a third pose while the GPU is behind');
  assert.equal(polls-beforePartial,1,'poll only the progress marker on a busy frame');
  const complete=draw.lastFrameReady();
  next.ready=true;
  assert(draw.busy(true)&&!complete(),'a held preview waits for its own tail');
  current.ready=true;
  assert(complete()&&!draw.busy());
  assert.equal(new Set(freed).size,9);
}
// Do not reallocate the screen, depth and colour targets to save
// less than 4% at the viewport ceiling. A clean run restores full size.
{
  const pressure=framePacer();
  pressure.fit(128000,960*540);
  for(let i=0;i<6;i++)pressure.update(34,true);
  assert.equal(pressure.pixels,400000);
  for(let i=0;i<16;i++)pressure.update(1000/60,false);
  assert(pressure.pixels>=960*540);
  pressure.begin();
  for(let i=0;i<45;i++)pressure.update(1000/30,false);
  assert(pressure.pixels>=960*540,'stable display cadence is not a GPU backlog');
}
const p=framePacer();
{
  const pressure=framePacer(),start=pressure.pixels;
  for(let i=0;i<6;i++)pressure.update(i===5?50:1000/30,i===5);
  assert.equal(pressure.pixels,start,'a single missed refresh keeps the current detail');
  for(let i=0;i<5;i++)pressure.update(38,true);
  assert(pressure.pixels<start,'sustained GPU pressure reacts within the next five frames');
}
p.begin(true);
for(let i=0;i<180;i++)p.update(70,false);
assert.equal(p.pixels,202000);
for(let i=0;i<180;i++)p.update(70,true);
assert(p.pixels<202000);
{
  const street=framePacer();
  street.fit(127000,520000);
  for(let i=0;i<60;i++)street.update(62,true);
  const floor=street.pixels;
  assert(floor<202000);
  street.begin();street.streetOnly(true);
  for(let i=0;i<8;i++)street.update(1000/60,false);
  assert(street.pixels>floor,'a fast district recovers detail after the descent');
  assert(street.streetOnly(false));
  assert.equal(street.pixels,floor);
  street.begin();street.streetOnly(true);
  for(let i=0;i<8;i++)street.update(1000/60,i===1);
  assert.equal(street.pixels,floor,'do not increase resolution with a GPU backlog');
  const wheel=framePacer();
  wheel.streetOnly(true);
  const initial=wheel.pixels;
  for(let i=0;i<20;i++)wheel.update(48,false);
  assert(wheel.pixels>=initial,'slow input events do not imply a GPU backlog');
  for(let i=0;i<20;i++)wheel.update(48,true);
  assert(wheel.pixels<initial,'a sustained GPU backlog still requires adaptation');
}
// A 1080p window bottoms out at 410 kpx. Neither a long GPU backlog
// nor a prior small viewport should delay the first useful upshift.
for(const duration of [24,60,180]){
  const motion=framePacer();
  motion.fit(410000,1920*1080);
  for(let i=0;i<duration;i++)motion.update(50,true);
  assert(motion.preview&&motion.pixels<=410000);
  for(let i=0;i<16;i++)motion.update(1000/60,false);
  assert(motion.pixels>410000&&!motion.preview);
  motion.fit(80000,320000);
  for(let i=0;i<90;i++)motion.update(16,false);
  assert.equal(motion.pixels,320000);
  for(let i=0;i<6;i++)motion.update(50,true);
  assert(motion.pixels<320000);
}
{
  const budget=framePacer();
  budget.begin(true);
  const terrain=budget.pixels;
  for(let i=0;i<80;i++){
    assert(!budget.streetOnly(true));
    budget.update(16,false);
  }
  assert(budget.pixels>terrain);
  assert(budget.streetOnly(false));
  assert.equal(budget.pixels,terrain);
  assert(!budget.streetOnly(false));
}
for(const n of [1,6,7,8,24,64,128]){
  const {indices,vertices}=basinGrid(n),seen=new Set();
  for(let k=0;k<indices.length;k+=6){
    const a=indices[k];
    assert(a%(n+1)<n&&a<n*(n+1)&&!seen.has(a));seen.add(a);
    assert.deepEqual([...indices.subarray(k,k+6)],[a,a+1,a+n+1,a+1,a+n+2,a+n+1]);
  }
  assert.equal(vertices.length,2*(n+1)**2);assert.equal(seen.size,n*n);
}
// Each split must preserve the previous triangles for *any* elevation
// field. Reconstruct the parent from the offset passed to the shader.
{
  const key=points=>points.map(([x,y])=>x+33*y).sort((a,b)=>a-b).join();
  let parents;
  for(let level=0;level<=2;level++){
    const {vertices,indices,stride}=basinPatch(level),faces=new Map();
    assert.equal(indices.length,3*(512<<level));
    for(let i=0;i<indices.length;i+=3){
      const points=[];
      let midpoint=-1,dx,dy;
      for(let j=0;j<3;j++){
        const k=indices[i+j]*stride;
        points.push([32*vertices[k],32*vertices[k+1]]);
        if(stride===4&&(vertices[k+2]||vertices[k+3])){
          assert.equal(midpoint,-1);
          midpoint=j;dx=32*vertices[k+2];dy=32*vertices[k+3];
        }
      }
      const [[a,b],[c,d],[e,f]]=points;
      assert.equal((c-a)*(f-b)-(d-b)*(e-a),4>>level);
      faces.set(key(points),0);
      if(!parents)continue;
      assert(midpoint>=0);
      const [x,y]=points[midpoint];
      const end=points.findIndex(([u,v])=>Math.abs(u-x)===Math.abs(dx)&&Math.abs(v-y)===Math.abs(dy)
        &&(u-x)*dy===(v-y)*dx);
      assert(end>=0);
      points[midpoint]=[2*x-points[end][0],2*y-points[end][1]];
      const parent=key(points);
      assert(parents.has(parent));
      parents.set(parent,parents.get(parent)+1);
    }
    assert.equal(faces.size,indices.length/3);
    if(parents)for(const children of parents.values())assert.equal(children,2);
    parents=faces;
  }
  for(const [r,level] of [[46,0],[84,1],[94,1],[152,2]]){
    for(const delta of [-1e-5,0,1e-5])
      assert(Math.abs(basinDetail({flight:{R:r+delta,ratio:1}})-level)<1e-10);
  }
}
// A paused Canvas hive must redraw at full DPR on the very next frame
// after either a touch gesture or a keyboard camera step ends.
const app=read('app');
// A tap stays one step. A held key advances for the entire press, even if
// the release is the first opportunity to update after a slow GPU frame.
{
  const keyboard=Function(`
    const listeners={},heldKeys=new Map(),goal={yaw:0},idle=()=>false;
    const document={body:{classList:{contains:idle}},addEventListener:(k,fn)=>listeners[k]=fn};
    const window=document,$=idle,Lookout={active:idle},takeControl=idle,turn=yaw=>goal.yaw=yaw;
    ${app.slice(app.indexOf('function motionKey('),app.indexOf('for(const button of all('))}
    return {goal,repeatMotion,...listeners};
  `)();
  const key=(timeStamp,repeat=false)=>({timeStamp,repeat,key:'ArrowRight',target:{matches:()=>false},preventDefault(){}});
  keyboard.keydown(key(50));keyboard.keyup(key(120));
  assert.equal(keyboard.goal.yaw,6);
  for(const interval of [16,250,2000]){
    keyboard.goal.yaw=0;keyboard.keydown(key(100));keyboard.keydown(key(480,true));
    for(let i=100+interval;i<1340;i+=interval)keyboard.repeatMotion(i);
    keyboard.keyup(key(1340));keyboard.repeatMotion(2340);
    assert(Math.abs(keyboard.goal.yaw-114)<1e-8);
  }
  keyboard.keydown(key(3000));keyboard.blur();
  const bearing=keyboard.goal.yaw;
  keyboard.repeatMotion(5000);assert.equal(keyboard.goal.yaw,bearing);
}
const canvasLoop=Function('framePacer','detailFade',[
  app.slice(app.indexOf('let tickFrame='),app.indexOf('let layout;')),
  app.slice(app.indexOf('function tick('),app.indexOf('function play(')),
  `
  const gpu=false,ready=true,reduced=false,playing=false,innerWidth=390,innerHeight=844,dpr=2,speed=1;
  const o={outer:true,hive:true,quality:1},cam={zoom:.067},earth={},renderer={},pointers=new Set();
  const idle=()=>false,document={body:{classList:{toggle:idle}}},Telescope={active:idle},Lookout=Telescope,CameraTours={active:idle};
  const requestAnimationFrame=idle,clock=idle,frames=[];
  let last=0,dirty=false,moved=false,motion=false;
  const cameraMoving=()=>motion,followCamera=()=>{motion=false};
  function render(){frames.push([earth.width,earth.height]);dirty=false}
  resolution();
  return {frames,tick,pointers,cam,renderer,drag(){moved=dirty=true},step(){motion=true}};
  `
].join('\n'))(framePacer,detailFade);
canvasLoop.pointers.add(1);
canvasLoop.drag();canvasLoop.tick(100);
canvasLoop.pointers.clear();canvasLoop.tick(117);
canvasLoop.cam.zoom=74;
canvasLoop.step();canvasLoop.tick(134);canvasLoop.tick(151);canvasLoop.tick(168);
assert.equal(canvasLoop.frames.length,4);
canvasLoop.renderer.animateHive=()=>true;
canvasLoop.tick(185);
assert.equal(canvasLoop.frames.length,5,'the loader keeps moving while the clock is paused');
for(let i=0;i<4;i+=2){
  const [w,h]=canvasLoop.frames[i];
  assert(w>300&&w<=390&&h>700&&h<=844);
  assert.deepEqual(canvasLoop.frames[i+1],[780,1688]);
}
// The CPU observer can resume from a background tab with no dirty frame.
// Its first RAF establishes the epoch. Subsequent RAFs must advance time.
{
  const resume=Function('framePacer',app.slice(app.indexOf('function tick('),app.indexOf('function play('))+`
    const ready=true,playing=true,seeking=false,realtime=false,speed=3600,active='';
    const innerWidth=384,innerHeight=708,document={hidden:false},pacing=framePacer();
    const Lookout={active:()=>true,detached:()=>true,seaVisible:()=>false};
    let tickFrame=0,last=null,elapsed=0,time=0,dirty=false,snapshotPending=false;
    const nextTick=()=>{},clock=nextTick,render=nextTick,setTime=t=>{time=t};
    return t=>{tick(t);return time};
  `)(framePacer);
  assert.equal(resume(70000),0);
  assert(resume(70050)>0);
  assert(Math.abs(resume(70100)-360000)<1e-6);
}
// A late paint is repaid gradually. Check the actual simulated angle and
// the largest visible step on both sides of the old 250 ms cutoff.
for(const hz of [3,4,5,6,8,15,30,60,90,120]){
  const clock=framePacer();
  const frame=1/hz;
  let wall=0,simulation=0;
  for(let i=0;i<180;i++){
    const dt=i===30?.35:frame;
    const step=clock.clockStep(dt,3600);
    wall+=dt;simulation+=step;
    assert(step>0&&step<=1.35*frame+1e-10,'orbital jump at '+hz+' fps');
    if(i===29||i===179)assert(Math.abs(simulation-wall)<1e-8,'lost time at '+hz+' fps');
  }
  assert.equal(clock.clockStep(1,3600),frame,'one-second jump at 3600×');
  assert.equal(clock.clockStep(frame,3600),frame,'unexpected catch-up after suspension');
  assert.equal(clock.clockStep(.5,1),.5);
  clock.clockStep(.2,3600);
  assert.equal(clock.clockStep(1/60,-3600),1/60,'reversed an old clock debt');
  clock.clockStep(.2,-3600);clock.resetClock();
  assert.equal(clock.clockStep(1/60,-3600),1/60);
}
{
  const clock=framePacer();
  let delta=0;
  for(const hz of [120,3,30,4,60]){
    for(let i=0;i<60;i++)delta+=clock.clockStep(1/hz,900)-1/hz;
    assert(Math.abs(delta)<1e-9,'clock failed to adapt to '+hz+' fps');
  }
  clock.resetClock();
  assert.equal(clock.clockStep(1/60,3600),1/60);
}
// A recurring missed pair of vsyncs must not reduce the clock rate.
for(const peak of [3,6]){
  const clock=framePacer();
  let delta=0,min=Infinity,max=0;
  for(let i=0;i<600;i++){
    const dt=(i%3===2?peak:1)/60;
    const step=clock.clockStep(dt,3600);
    delta+=step-dt;
    if(i>300){min=Math.min(min,step);max=Math.max(max,step)}
  }
  assert(Math.abs(delta)<.09,'repeating frame jitter slowed the orbit');
  assert(max<1.6*min,'irregular display cadence leaked into orbital motion');
}
const loaded=framePacer();
for(let i=0;i<20;i++)loaded.update(1000/30,true);
loaded.update(50,true);
assert.equal(loaded.pixels,950000,'one late frame is not sustained pressure');
for(let i=0;i<28;i++)loaded.update(36,true);
assert(loaded.pixels<950000);
const stalled=framePacer();
for(let i=0;i<10;i++)stalled.update(600,true);
assert(stalled.pixels<950000);
// Run the actual clock and resolution code with deterministic GPU fences.
// The first free RAF matters, including on a slow 5 Hz clock.
const createLoop=Function('framePacer','detailFade','options={}',[
  app.slice(app.indexOf('let tickFrame='),app.indexOf('let layout;')),
  app.slice(app.indexOf('function tick('),app.indexOf('function play(')),
  `
  const gpu=true,ready=true,reduced=true,innerWidth=options.width||3840,innerHeight=options.height||2160;
  // Run adaptive cases in Eco, normalizing DPR to keep the same target pixel count.
  const quality=options.quality??.7,cam={zoom:1},earth={},pointers=new Set();
  const dpr=(options.dpr||Math.sqrt(2950000/(innerWidth*innerHeight)))/(options.quality?1:quality);
  const o={quality,wind:100},idle=()=>false,document={body:{classList:{toggle:idle}}};
  const Telescope={active:idle},Lookout=Telescope,clock=idle,requestAnimationFrame=idle;
  let touring=false,seconds=0,frames=0;
  const followCamera=dt=>{seconds+=dt},CameraTours={active:()=>touring,step:followCamera};
  const seeking=false,realtime=false,moved=false;
  let playing=true,speed=7200,time=0,elapsed=0,mistClock=0,last=0,dirty=true;
  let blocked=false,move=true,timer;
  const cameraMoving=()=>move,renderer={busy:()=>blocked,compact:options.compact};
  if(renderer.compact)pacing.begin(true);
  let motionTiles;
  const setTime=t=>{time=t;dirty=true},render=()=>{frames++;motionTiles=motionAtlas();dirty=false};
  const setTimeout=cb=>timer=cb,clearTimeout=()=>{timer=null};
  return {
    step(t,busy=false){blocked=busy;tick(t)},
    tour(){touring=true},
    sample:()=>({seconds,frames,time}),
    hive(){o.outer=o.hive=true},
    ocean(){o.outer=o.hive=true;o.waves=82;cam.zoom=.098;speed=1},
    drag(){move=dirty=true},release(){move=false;dirty=true},slow(){speed=1},pause(){playing=false;dirty=true},
    resume(){playing=dirty=true},
    get pixels(){return earth.width*earth.height},get preview(){return o.playbackPreview},
    get motionTiles(){return motionTiles},
    get pending(){return timer}
  };
  `
].join('\n'));
for(const quality of [1,1.4])for(const hive of [false,true]){
  const map=createLoop(framePacer,detailFade,{width:1280,height:720,dpr:1,quality});
  if(hive)map.hive();
  map.step(10);
  for(let i=1;i<=60;i++){
    if(i===41)map.release();
    map.step(10+50*i,i%3===1);
    assert.equal(map.pixels,Math.round(1280*quality)*Math.round(720*quality));
    assert(!map.preview);
  }
}
for(const tour of [true,false]){
  const map=createLoop(framePacer,detailFade);
  if(tour)map.tour();
  map.step(100);
  for(let i=1;i<35;i++)map.step(100+i*50,true);
  assert.deepEqual(map.sample(),{seconds:0,frames:1,time:0});
  map.step(1850);
  assert.deepEqual(map.sample(),{seconds:1.75,frames:2,time:1.75*7200000});
  map.step(1900);
  assert.deepEqual(map.sample(),{seconds:1.8,frames:3,time:1.8*7200000});
}
{
  const scene=createLoop(framePacer,detailFade);
  scene.hive();scene.step(10);
  const resolution=scene.pixels;
  for(let i=1;i<=30;i++)scene.step(10+100*i);
  assert.equal(scene.pixels,resolution,'a late compositor alone should not blur the hive');
  for(let i=1;i<=60;i++)scene.step(3010+17*i,i%3!==0);
  assert(scene.pixels<resolution,'actual rejected frames must still trigger GPU pacing');
}
// A free 24–30 Hz display and a busy GPU on a 60 Hz display can yield
// the same submission interval. Only the latter should reduce detail.
for(const hz of [24,25,30]){
  for(const playback of [false,true]){
    const map=createLoop(framePacer,detailFade);
    map.hive();
    if(playback)map.release();
    let t=10;
    map.step(t);
    const initial=map.pixels;
    let previous=initial;
    for(let i=0;i<60;i++){
      map.step(t+=1000/hz);
      assert(map.pixels>=previous,'unblocked hive lost resolution at '+hz+' Hz');
      previous=map.pixels;
    }
    assert(previous>initial,'a free low-refresh display never refined the hive');
    const frames=map.sample().frames;
    for(let i=0;i<60;i++)map.step(t+=1000/60,i%2===0);
    assert.equal(map.sample().frames-frames,30,'rendered a rejected frame');
    // Playback targets 30 Hz. A 60 Hz gesture needs spare time for input.
    if(!playback)assert(map.pixels<initial,'fence pressure failed to reduce resolution');
    for(let i=0;i<120;i++)map.step(t+=1000/60);
    assert(map.pixels>=initial,'a free 60 Hz queue must recover hive detail');
    if(!playback)assert(Math.abs(map.sample().seconds-(t-10)/1000)<1e-8);
  }
}
// A 30 Hz ocean clock can hit every deadline while waiting on alternate
// 60 Hz refreshes. Only a genuinely free queue can afford a larger target.
for(const hz of [24,25,30,40]){
  for(const playback of [false,true]){
    const map=createLoop(framePacer,detailFade,{width:391,height:802,dpr:1});
    let t=10;
    map.ocean();map.step(t);
    const full=map.pixels;
    for(let i=0;i<12;i++)map.step(t+=1000/60,i%2===0);
    const reduced=map.pixels;
    assert(reduced<full);
    if(playback){
      map.release();
      for(let i=0;i<120;i++){
        map.step(t+=1000/60,i%2===0);
        assert.equal(map.pixels,reduced,'on-time playback with busy fences is not spare capacity');
      }
    }
    for(let i=0;i<2*hz;i++)map.step(t+=1000/hz);
    assert.equal(map.pixels,full,'recovery after a burst of missed refreshes at '+hz+' Hz');
    assert(Math.abs(map.sample().time-(t-10))<51);
  }
}
// Repeated presses and releases must preserve the measured size, even
// after WebGL recovery, or with a viewport above the usual motion cap.
for(const options of [{width:391,height:802,dpr:2,compact:true},{}]){
  const map=createLoop(framePacer,detailFade,options);
  let t=10;
  map.ocean();map.release();map.step(t);
  for(let i=0;i<240;i++)map.step(t+=1000/60);
  const settled=map.pixels;
  assert(settled>(options.compact?490000:2900000));
  for(let i=0;i<240;i++){
    if(i%24===0)map.drag();
    if(i%24===12)map.release();
    map.step(t+=1000/60);
    assert.equal(map.pixels,settled,'gesture replaced an affordable render target');
  }
  for(const hz of [30,60]){
    map.drag();map.step(t+=1000/hz);
    for(let i=0;i<12;i++)map.step(t+=1000/60,i%2===0);
    let previous=map.pixels;
    assert(previous<settled);
    for(let i=0;i<5*hz;i++){
      map.step(t+=1000/hz);
      assert(map.pixels>=previous,'old pressure reduced resolution on a free frame');
      previous=map.pixels;
    }
    assert.equal(map.pixels,settled,'a drop during flight lowered the ceiling until release');
    map.release();map.step(t+=1000/hz);
  }
}
// No single 200 ms gesture lasts long enough to calibrate a slow GPU.
// In particular, lifting a finger must not force a 410 kpx playback
// floor back on a device which cannot render it in one refresh.
for(const capacity of [325000,910000,1050000]){
  const map=createLoop(framePacer,detailFade,{width:1920,height:1080,dpr:1});
  map.ocean();map.step(10);
  let wait=Math.ceil(map.pixels/capacity)-1,resizes=0;
  for(let i=0;i<360;i++){
    if(i%12===0)map.release();
    if(i%12===6)map.drag();
    const before=map.pixels;
    map.step(10+(i+1)*1000/30,wait>0);
    if(before!==map.pixels)resizes++;
    wait=wait?wait-1:Math.ceil(map.pixels/capacity)-1;
  }
  assert(resizes<=8&&map.pixels<=capacity,'frequent gestures reset the GPU budget');
  if(capacity===1050000)assert(resizes<=4,'slow refresh repeatedly retried an unaffordable size');
  assert(map.sample().frames>=330,'insufficient recovery between short gestures');
}
{
  const map=createLoop(framePacer,detailFade,{width:391,height:802,dpr:1});
  let t=10;
  map.ocean();map.pause();map.step(t);
  const full=map.pixels;
  for(let i=0;i<8;i++){
    map.drag();map.step(t+=1000/60);
    for(let j=0;j<4;j++)map.step(t+=1000/60,j%2===0);
    map.release();map.step(t+=1000/60);
    assert(map.pending);
  }
  assert(map.pixels<full,'short gestures on pause discarded all pressure samples');
  map.pending();map.step(t+=180);
  assert.equal(map.pixels,full,'a paused hive still needs full detail');
  map.resume();
  for(let i=0;i<120;i++)map.step(t+=1000/30);
  assert.equal(map.pixels,full,'a resumed clock stayed blurred at 30 Hz');
}
// A late compositor must not cancel the retry delay. A single missed
// refresh must not inherit the previous resolution's sustained overload.
{
  const map=createLoop(framePacer,detailFade);
  let t=10;
  map.hive();map.step(t);
  const initial=map.pixels;
  for(let i=0;i<16;i++)map.step(t+=1000/60);
  assert(map.pixels>initial);
  for(let i=0;i<6;i++)map.step(t+=1000/60,i%2===0);
  assert.equal(map.pixels,initial);
  map.step(t+=51);
  for(let i=0;i<16;i++)map.step(t+=1000/60);
  assert.equal(map.pixels,initial,'a compositor stall canceled the retry delay');

  const slow=createLoop(framePacer,detailFade);
  slow.hive();slow.step(t);
  for(let i=1;i<=9;i++)slow.step(t+=1000/30,i%3!==0);
  const reduced=slow.pixels;
  assert(reduced<initial);
  for(let i=0;i<4;i++)slow.step(t+=1000/30,i===2);
  assert.equal(slow.pixels,reduced,'one late frame caused another reduction');
}
// Model a GPU that needs two refreshes one step above its sustainable
// size. Count actual buffer changes and check recovery on a lighter view.
for(const capacity of [420000,510000,910000,960000,1200000]){
  const map=createLoop(framePacer,detailFade);
  map.hive();map.step(10);
  let busy=0,resizes=0;
  for(let i=1;i<=540;i++){
    const before=map.pixels;
    map.step(10+i*1000/60,busy>0);
    if(map.pixels!==before)resizes++;
    if(busy)busy--;
    else busy=Math.ceil(map.pixels/capacity)-1;
  }
  assert(resizes<=9,'repeatedly retrying a size that missed the frame');
  assert(map.sample().frames>=510,'slow retries took too many refreshes');
  for(let i=541;i<=960;i++)map.step(10+i*1000/60);
  assert(map.pixels>1360000,'retry delay must expire');
}
const run=createLoop(framePacer,detailFade);
let t=100;
run.step(t);
for(let i=0;i<15;i++)run.step(t+=60);
const endOfDrag=run.pixels;
run.release();run.step(t+=34);
assert(!run.pending&&run.preview);
assert.equal(run.pixels,endOfDrag,'releasing the camera must not jump to full DPR');
assert(run.motionTiles,'immediate follow-up input should reuse the moving atlas');
run.drag();run.step(t+=102);run.release();
for(let i=0;i<3;i++)run.step(t+=34);
assert(run.motionTiles,'a second gesture must extend the grace period past the first deadline');
for(let i=0;i<4;i++)run.step(t+=34);
assert(!run.motionTiles,'the detailed atlas must return even under sustained GPU pressure');
run.slow();
for(let i=1;i<=200*12;i++)run.step(t+=1000/60,i%12===1);
assert(!run.preview&&Math.abs(run.pixels-2950000)<4000,'idle headroom restores full quality on 4K');
for(let i=0;i<24;i++){run.step(t+=90,true);run.step(t+=120)}
assert(run.preview&&run.pixels<endOfDrag*2,'playback still responds to sustained GPU pressure');
run.pause();run.step(t+=17);assert(run.pending);
run.pending();run.step(t+=17);
assert(!run.motionTiles,'the paused render must use the settled atlas');
assert(!run.preview&&Math.abs(run.pixels-2950000)<4000,'a paused view restores full detail');
console.log('OK — motion, GPU pacing during playback, paused GL and Canvas refinement, fade and basin coverage');
