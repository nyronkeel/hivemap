'use strict';
// Check the production camera splines and handoff without starting a renderer.
const assert=require('node:assert/strict');
const Carto=require('../projection.js'),Hive=require('../hive.js');
const moduleSource=require('node:fs').readFileSync(__dirname+'/../tours.js','utf8');
const {tours,state}=Function('Hive','Carto','OUTER_RATIO',moduleSource+`
  const classes=new Set(),document={body:{classList:{add:k=>classes.add(k),remove:k=>classes.delete(k)}}};
  const closePanel=()=>{},stage={focus(){}},$=()=>({}),pacing={resetClock(){}},clock=()=>{},matchMode=()=>{};
  const defaults={atlas:true},maxZoom=()=>256;
  let o={quality:2,spin:11,atlas:false},cam={zoom:6},goal={zoom:7},streetLens={height:3},selectedCode='CH';
  let time=4000,speed=1,playing=false,realtime=false,mistClock=3,elapsed=2,cloudShift=1,lastCloudTime=1,dirty=false;
  const play=value=>playing=value,setTime=value=>time=lastCloudTime=value,setSpeed=value=>speed=value;
  return {tours:CameraTours,state:()=>({o,cam,goal,streetLens,selectedCode,time,speed,playing,realtime,
    mistClock,elapsed,cloudShift,lastCloudTime,hidden:classes.has('clean-view')})};
`)(Hive,Carto,Carto.OUTER_RATIO);

const initial=state();
tours.start();
assert(state().hidden&&!tours.active());
tours.stop();
assert.deepEqual(state(),initial);
for(const id of ['hive','sky','earth']){
  const duration=tours.duration(id),start=tours.pose(id,0),end=tours.pose(id,duration);
  assert.deepEqual(end,{...start,yaw:start.yaw+360});
  const dt=.001,prev=tours.pose(id,duration-dt),next=tours.pose(id,dt);
  for(const key of Object.keys(start)){
    const change=(end[key]-prev[key])-(next[key]-start[key]);
    assert(Math.abs(change/dt)<.01,id+' jumps at loop in '+key);
  }
  tours.start(id);
  assert(tours.active()&&state().hidden);
  tours.step(duration+1.75);
  assert.deepEqual(state().cam,tours.pose(id,duration+1.75),'late frame lagged behind the route');
  tours.stop();
  tours.start(id);
  for(let i=0;i<duration*10;i++){
    tours.step(.1);
    const {cam,goal}=state();
    assert.deepEqual(goal,cam);
    assert(Object.values(cam).every(Number.isFinite));
    assert(cam.zoom>=.022&&cam.zoom<=256&&cam.tilt>=4&&cam.tilt<=90);
  }
  tours.stop();
  assert.deepEqual(state(),initial);
}
tours.start('hive');
tours.step(.1);
const shot=state().cam;
tours.stop(true);
assert(!tours.active()&&!state().hidden);
assert.deepEqual(state().cam,shot);
assert.deepEqual(state().goal,shot);
assert.equal(state().o.spin,0);
console.log('OK — three continuous camera loops, restore and manual takeover');
