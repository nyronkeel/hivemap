'use strict';
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../'+name+'.js','utf8');
const {detailFade,basinGrid,framePacer}=Function('document','reduced',[
  read('pacing'),read('basins'),'return {detailFade,basinGrid,framePacer}'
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
const p=framePacer();
p.begin(true);
for(let i=0;i<180;i++)p.update(70,false);
assert.equal(p.pixels,202000);
for(let i=0;i<180;i++)p.update(70,true);
assert(p.pixels<202000);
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
for(const n of [1,6,7,8,24,64,128]){
  const {indices,vertices}=basinGrid(n),seen=new Set();
  for(let k=0;k<indices.length;k+=6){
    const a=indices[k];
    assert(a%(n+1)<n&&a<n*(n+1)&&!seen.has(a));seen.add(a);
    assert.deepEqual([...indices.subarray(k,k+6)],[a,a+1,a+n+1,a+1,a+n+2,a+n+1]);
  }
  assert.equal(vertices.length,2*(n+1)**2);assert.equal(seen.size,n*n);
}
// A paused Canvas hive must redraw at full DPR on the very next frame
// after either a touch gesture or a keyboard camera step ends.
const app=read('app');
const canvasLoop=Function('framePacer','detailFade',[
  app.slice(app.indexOf('let tickFrame='),app.indexOf('let layout;')),
  app.slice(app.indexOf('function tick('),app.indexOf('function play(')),
  `
  const gpu=false,ready=true,playing=false,innerWidth=390,innerHeight=844,dpr=2,speed=1;
  const o={outer:true,hive:true,quality:1},cam={zoom:.067},earth={},renderer={},pointers=new Set();
  const idle=()=>false,document={body:{classList:{toggle:idle}}},Telescope={active:idle},Lookout=Telescope;
  const requestAnimationFrame=idle,clock=idle,frames=[];
  let last=0,dirty=false,moved=false,motion=false;
  const cameraMoving=()=>motion,advanceCamera=()=>{motion=false};
  function render(){frames.push([earth.width,earth.height]);dirty=false}
  resolution();
  return {frames,tick,pointers,cam,drag(){moved=dirty=true},step(){motion=true}};
  `
].join('\n'))(framePacer,detailFade);
canvasLoop.pointers.add(1);
canvasLoop.drag();canvasLoop.tick(100);
canvasLoop.pointers.clear();canvasLoop.tick(117);
canvasLoop.cam.zoom=74;
canvasLoop.step();canvasLoop.tick(134);canvasLoop.tick(151);canvasLoop.tick(168);
assert.equal(canvasLoop.frames.length,4);
for(let i=0;i<4;i+=2){
  const [w,h]=canvasLoop.frames[i];
  assert(w>300&&w<=390&&h>700&&h<=844);
  assert.deepEqual(canvasLoop.frames[i+1],[780,1688]);
}
const stalled=framePacer();
for(let i=0;i<10;i++)stalled.update(600,true);
assert(stalled.pixels<950000);
console.log('OK — cancellable resolution fade, paused Canvas refinement, reduced motion, pressure and basin coverage');
