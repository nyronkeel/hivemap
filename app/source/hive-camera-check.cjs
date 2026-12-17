'use strict';
// Exercise the real camera controls without loading terrain or a GPU context.
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../'+name+'.js','utf8');
const app=read('app');
const input=app.slice(app.indexOf('const pointers=new Map()'),app.indexOf('stage.onpointerup='));
const create=Function('innerWidth','innerHeight','reduced',[
  read('scene'),read('flight'),`
    const OUTER_RATIO=123/448,gpu=true,tiled=()=>true;
    const o={outer:true,hive:true,terrain:0};
    const minZoom=()=>.022,maxZoom=()=>33554432,matchMode=()=>{};
    const startingTilt=()=>innerWidth<=770?39:23,initialCamera={yaw:-12};
    const getView=c=>viewFrame(c,220,OUTER_RATIO,innerWidth/2,innerHeight/2,
      Math.sin(c.tilt*RAD),Math.cos(c.tilt*RAD));
    const cam={tx:7,ty:-6,yaw:858,tilt:70,zoom:.26},goal={...cam};
    const stage={setPointerCapture(){}},$=()=>({}),v=true,mode='hive';
    let dirty=false;
  `,input,'return {cam,goal,stage,zoom,pan,turn,constrain,advanceCamera,cameraMoving,startingTilt,nearestYaw}'
].join('\n'));
const near=(x,y)=>assert(Math.abs(x-y)<1e-8,x+' != '+y);
const offset=c=>Math.hypot(c.tx,c.ty);
for(const [w,h] of [[960,600],[375,667]]){
  const a=create(w,h,false),b=create(w,h,false);
  for(const {x,y} of require('../hive.js').cells){
    const map=create(w,h,false);
    Object.assign(map.goal,{zoom:.26,tx:x*448/123,ty:y*448/123});
    map.constrain();
    near(map.goal.tx,x*448/123);near(map.goal.ty,y*448/123);
  }
  // One coarse wheel movement and 48 tiny trackpad movements agree.
  const scale=.475/.26;
  a.zoom(scale,w*.95,h*.8);
  for(let i=0;i<48;i++)b.zoom(scale**(1/48),w*.05,h*.6);
  for(const key in a.goal)near(a.goal[key],b.goal[key]);
  near(offset(a.goal),offset(a.cam)/2);
  near(a.goal.yaw,783);
  a.zoom(.72/a.goal.zoom,0,0);
  near(offset(a.goal),0);
  near(a.goal.yaw,708);
  near(a.goal.tilt,a.startingTilt());
  let frames=0;
  while(a.cameraMoving()){
    const old={...a.cam};
    a.advanceCamera(frames===0?.19:1/30);
    assert(offset(a.cam)<=offset(old)&&a.cam.zoom>=old.zoom);
    assert(Math.abs(a.cam.yaw-old.yaw)<=24.00001);
    assert(++frames<130);
  }
  // A new zoom after arrival can again choose a point on the map.
  a.zoom(2,w*.7,h*.6);near(offset(a.goal),0);
  Object.assign(a.cam,a.goal);
  a.zoom(1.3,w*.7,h*.6);assert(offset(a.goal)>.01);
  const c=create(w,h,true);
  c.zoom(15);c.advanceCamera(.001);
  near(offset(c.cam),0);assert(!c.cameraMoving());
  const burst=create(w,h,false);
  burst.zoom(15,w,0);
  for(let i=0;i<60&&burst.cameraMoving();i++){
    const yaw=burst.cam.yaw;
    burst.advanceCamera(.2);
    assert(Math.abs(burst.cam.yaw-yaw)<=24.00001);
    if(burst.cam.zoom>=.84)assert(Math.abs(burst.cam.yaw-burst.goal.yaw)<24);
  }
  assert(!burst.cameraMoving());
  const cross=create(w,h,false);
  Object.assign(cross.cam,{tx:0,ty:0,tilt:5,yaw:0,zoom:33554432});
  Object.assign(cross.goal,cross.cam,{tx:1,yaw:150});
  let low=cross.cam.zoom;
  for(let i=0;i<720&&cross.cameraMoving();i++){
    const old={...cross.cam};
    cross.advanceCamera(i===0?1:1/60);
    assert(Math.abs(Math.log(cross.cam.zoom/old.zoom))<=.16+1e-8);
    assert(Math.abs(old.yaw-cross.cam.yaw)<=24.00001);
    low=Math.min(low,cross.cam.zoom);
  }
  assert(low<100&&!cross.cameraMoving());
  Object.assign(cross.goal,{tx:cross.cam.tx-.000003});
  cross.advanceCamera(1/30);
  assert.equal(cross.cam.zoom,33554432,'a 60 m street drag stays at ground level');
  const descent=create(w,h,false);
  Object.assign(descent.cam,{tx:0,ty:0,zoom:.022,tilt:54});
  Object.assign(descent.goal,descent.cam,{zoom:33554432,tilt:4});
  for(let i=0;i<640&&descent.cameraMoving();i++){
    descent.advanceCamera(1/60);
    if(descent.cam.zoom<.84)assert(descent.cam.tilt>=23);
  }
  assert(!descent.cameraMoving());
  // Twisting across +/-pi rotates only a few degrees. A pinch whose
  // midpoint drifts sideways must still enter the central cell.
  const d=create(w,h,false),s=d.stage;
  const touch=(type,id,x,y)=>s['onpointer'+type]({pointerId:id,clientX:x,clientY:y});
  touch('down',1,70,202);touch('down',2,130,200);
  touch('move',1,70,198);
  assert(Math.abs(d.goal.yaw-d.cam.yaw)<5);
  touch('move',1,70,200);touch('move',2,300,200);
  near(offset(d.goal),0);near(d.goal.yaw,708+Math.atan2(2,60)*180/Math.PI);
  near(d.goal.tilt,d.startingTilt());
  touch('cancel',2,300,200);
  touch('move',1,140,200);
  near(d.goal.yaw,708+Math.atan2(2,60)*180/Math.PI);
  assert(offset(d.goal)>0,'remaining finger pans');
  touch('cancel',1,140,200);
  Object.assign(d.goal,{zoom:2,tilt:40});
  Object.assign(d.cam,d.goal);
  touch('down',1,70,200);touch('down',2,170,200);
  touch('move',1,70,260);touch('move',2,170,260);
  near(d.goal.tilt,59.2);
  touch('move',2,260,260);
  near(d.goal.tilt,59.2);
  near(d.goal.zoom,3.8);
  for(const z of [.022,.067,.224,.72,1,1.5,2.2,2.3,70,33554432]){
    const map=create(w,h,false),stage=map.stage;
    Object.assign(map.goal,{zoom:z,yaw:0,tilt:55,tx:0,ty:0});
    Object.assign(map.cam,map.goal);
    const drag=(id,button,shiftKey=false)=>{
      stage.onpointerdown({pointerId:id,clientX:100,clientY:100,button,shiftKey});
      stage.onpointermove({pointerId:id,clientX:143,clientY:116});
      stage.onpointercancel({pointerId:id});
    };
    drag(1,0);
    assert(map.goal.tx<0&&map.goal.ty<0,'pan at '+z);
    near(map.goal.yaw,0);near(map.goal.tilt,55);
    const {tx,ty}=map.goal;
    drag(2,2);drag(3,0,true);
    near(tx,map.goal.tx);near(ty,map.goal.ty);
    assert(map.goal.yaw<0&&map.goal.tilt>55,'rotate at '+z);
  }
}
console.log('OK — hive course, shortest yaw, centred pinch, reduced motion and map anchoring');
