'use strict';
// Exercise the real camera controls without loading terrain or a GPU context.
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/../'+name+'.js','utf8');
const app=read('app');
const input=app.slice(app.indexOf('const pointers=new Map()'),app.indexOf('stage.onpointerup='));
const create=Function('Carto','innerWidth','innerHeight','reduced','renderer',[
  read('scene'),read('flight'),read('street'),`
    const OUTER_RATIO=123/448,gpu=true,tiled=()=>true;
    const o={outer:true,hive:true,terrain:0,districts:!!renderer?.districts};
    const cityStreet=a=>!!a;
    const minZoom=()=>.022,maxZoom=()=>33554432,matchMode=()=>{};
    const startingTilt=()=>innerWidth<=770?39:23,initialCamera={yaw:-12};
    const getView=c=>viewFrame(c,220,OUTER_RATIO,innerWidth/2,innerHeight/2,
      Math.sin(c.tilt*RAD),Math.cos(c.tilt*RAD));
    const cam={tx:7,ty:-6,yaw:858,tilt:70,zoom:.26},goal={...cam};
    const closePanel=()=>{},stage={setPointerCapture(){}},$=()=>({}),v=true,mode='hive';
    let dirty=false;
  `,input,`return {cam,goal,stage,zoom,manualZoom,pan,turn,moveByKey,streetTarget,descend,landHere,hiveVisibility,
    getView,constrain,advanceCamera,followCamera,cameraMoving,startingTilt,nearestYaw,set lens(value){streetLens=value}}`
].join('\n')).bind(null,require('../projection.js'));
const near=(x,y)=>assert(Math.abs(x-y)<1e-8,x+' != '+y);
const offset=c=>Math.hypot(c.tx,c.ty);
for(const [w,h] of [[960,600],[375,667]]){
  // A missed display interval advances the approach by its real duration.
  // A reversal must use the visible pose without replaying the old flight.
  {
    const late=create(w,h,false),reference=create(w,h,false);
    for(const seconds of [.3,1.4,.4]){
      for(const map of [late,reference]){
        if(seconds===.3)map.landHere();
        if(seconds===.4)map.manualZoom(.8);
      }
      late.followCamera(seconds);
      for(let i=0;i<seconds*30;i++)reference.advanceCamera(1/30);
      for(const key in late.cam)near(late.cam[key],reference.cam[key]);
    }
    late.followCamera(2);
    assert(!late.cameraMoving());
  }
  // Reverse a wheel gesture, then aim at the sky from the same street.
  // The target may be 20 m away, but the lens must stay at eye height.
  const street=create(w,h,false,{}),limit=33554432;
  Object.assign(street.cam,{zoom:limit,tx:.1,ty:.2,tilt:4});
  Object.assign(street.goal,street.cam);
  for(const delta of [9,-9])for(let i=0;i<16;i++)street.zoom(Math.exp(-delta*.0016));
  assert.equal(street.goal.zoom,limit,'reverse wheel lost street scale');
  Object.assign(street.cam,street.goal);
  street.goal.tx+=20/20000000;
  street.goal.yaw+=50;
  street.advanceCamera(1/60);
  assert.equal(street.cam.zoom,limit,'unexpected climb on the way to the sky');
  street.zoom(1-1e-8);
  assert(street.goal.zoom<limit,'a small intentional zoom must still move');
  // Kyiv street to sky and back. The two aim points differ by metres
  // even when the observer stands still. Test the eye on every frame.
  let roads=true;
  const walk=create(w,h,false,{districts:{current:()=>roads}});
  const site=[50.4471562,30.53630573];
  walk.streetTarget(...site,80);walk.turn(-49.4636324,12);
  const saved={...walk.goal};
  Object.assign(walk.cam,saved);
  const origin=walk.getView(walk.cam).flight;
  function followEye(distance=0){
    let frames=0,last=0;
    for(;walk.cameraMoving();frames++){
      assert(frames<150,'street turn did not settle');
      walk.advanceCamera(1/30);
      const {ex,ey,alt}=walk.getView(walk.cam).flight;
      const x=(ex-origin.ex)*2e7,y=(ey-origin.ey)*2e7;
      near(alt*2e7,1.8);
      assert(Math.abs(y)<.001&&x>=last-.001&&x<=distance+.001,'street eye drifted '+x+', '+y+' m');
      last=x;
    }
    assert(frames>2&&Math.abs(last-distance)<.001);
  }
  roads=false;walk.lens={observer:true};
  walk.streetTarget(...site,180);followEye();
  walk.lens=null;
  Object.assign(walk.goal,saved);followEye();
  roads=true;
  walk.turn(107,4);followEye();
  walk.goal.tx+=24/2e7;walk.turn(-35,8);followEye(24);
  for(const reduced of [true,false]){
    let pending=true;
    const gate=create(w,h,reduced,{hivePending:()=>pending});
    Object.assign(gate.cam,{zoom:1,tx:0,ty:0});
    Object.assign(gate.goal,gate.cam,{zoom:.067});
    for(let i=0;i<100&&gate.cameraMoving();i++)gate.advanceCamera(1/60);
    near(gate.cam.zoom,.067);
    assert(!gate.cameraMoving(),'zoom must finish while the hive is loading');
    gate.zoom(.10/gate.goal.zoom,null,null,true);near(gate.goal.zoom,.10);
    gate.zoom(1.05);near(gate.goal.zoom,.105);
    gate.stage.onpointerdown({pointerId:1,clientX:12,clientY:120});
    gate.stage.onpointermove({pointerId:1,clientX:60,clientY:120});
    near(gate.goal.zoom,.105);
    const side=create(w,h,reduced,{hivePending:()=>pending});
    Object.assign(side.cam,{tx:0,ty:0,zoom:.84});
    Object.assign(side.goal,{tx:7,ty:-6,zoom:.26});
    side.advanceCamera(1/60);
    assert(offset(side.cam)>0&&side.cam.zoom<.84,'lateral travel must not wait on rock');
    for(let i=0;i<180&&side.cameraMoving();i++)side.advanceCamera(1/60);
    near(side.cam.tx,7);near(side.cam.ty,-6);near(side.cam.zoom,.26);
    pending=false;
    assert(!side.cameraMoving(),'the arriving rock must not change the pose');
    pending=true;
    side.moveByKey(1,0);
    near(side.goal.zoom,.26);
    assert(side.goal.tx!==side.cam.tx||side.goal.ty!==side.cam.ty);
    const fingers=create(w,h,reduced,{hivePending:()=>pending});
    Object.assign(fingers.cam,{tx:0,ty:0,zoom:.84,yaw:0,tilt:40});
    Object.assign(fingers.goal,fingers.cam);
    const touch=(pointerId,clientX,clientY)=>({pointerId,clientX,clientY});
    fingers.stage.onpointerdown(touch(1,60,130));
    fingers.stage.onpointerdown(touch(2,260,130));
    fingers.stage.onpointermove(touch(2,230,150));
    for(let i=0;i<32;i++)fingers.advanceCamera(1/60);
    fingers.stage.onpointermove(touch(1,70,120));
    near(fingers.goal.yaw,Math.atan2(30,160)*180/Math.PI);
    near(fingers.goal.zoom,.84*Math.hypot(30,160)/200);
  }
  for(const z of [.067,.26,1,100,10000,33554432]){
    const steer=create(w,h,false);
    Object.assign(steer.cam,{tx:0,ty:0,zoom:z,yaw:0});
    Object.assign(steer.goal,steer.cam,{yaw:6});
    for(let i=0;i<5;i++)steer.advanceCamera(1/60);
    assert(steer.cam.yaw>4,'short turn lagged at '+z);
    steer.goal.yaw=-6;
    for(let i=0;i<36;i++)steer.advanceCamera(1/60);
    assert(!steer.cameraMoving(),'rest took over 600 ms at '+z);
  }
  const a=create(w,h,false),b=create(w,h,false);
  for(const {x,y} of require('../hive.js').cells){
    const map=create(w,h,false);
    Object.assign(map.goal,{zoom:.26,tx:x*448/123,ty:y*448/123});
    map.constrain();
    near(map.goal.tx,x*448/123);near(map.goal.ty,y*448/123);
  }
  // Descending from an outer bay must bring the eye through the opening.
  for(const action of ['descend','landHere']){
    const trip=create(w,h,false);
    Object.assign(trip.cam,{tx:0,ty:5.5*448/123,zoom:.26,yaw:0,tilt:23});
    Object.assign(trip.goal,trip.cam);
    trip[action]();
    let alpha=1;
    for(let i=0;i<240&&trip.cameraMoving();i++){
      trip.advanceCamera(1/60);
      const view=trip.getView(trip.cam),f=view.flight;
      view.zoom=trip.cam.zoom;
      const weight=trip.hiveVisibility(view);
      assert(Math.abs(weight-alpha)<.16,'abrupt change at handover');
      if(Math.hypot(f.ex,f.ey)*f.ratio>=6.6)near(weight,1);
      alpha=weight;
    }
    near(alpha,0);
    assert(Math.hypot(trip.goal.tx,trip.goal.ty)*123/448<=1.041);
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
  // The compass and absolute presets must not replay old rotations.
  for(const turns of [-300,300])for(const zoom of [.067,1,18,limit]){
    const trip=create(w,h,false);
    const start={tx:.323,ty:-.136,zoom:limit,tilt:4,yaw:turns*360+21};
    Object.assign(trip.cam,start);
    Object.assign(trip.goal,{zoom,tx:zoom===limit?-.22:0,ty:0,tilt:zoom===limit?4:54,yaw:0});
    let swept=0;
    for(let i=0;i<800&&trip.cameraMoving();i++){
      const previous={...trip.cam};
      trip.advanceCamera(1/60);
      swept+=Math.abs(previous.yaw-trip.cam.yaw);
      if(previous.zoom>(zoom<=1?3:100)&&previous.tx===start.tx){
        near(trip.cam.tx,start.tx);near(trip.cam.ty,start.ty);
        near(trip.cam.yaw,start.yaw);
        assert(trip.cam.zoom<previous.zoom);
      }
    }
    assert(!trip.cameraMoving(),'flight did not settle');
    near(swept,21);near(trip.cam.yaw,turns*360);
    near(trip.cam.zoom,zoom);
  }
  const pole=create(w,h,false);
  Object.assign(pole.cam,{tx:0,ty:0,zoom:limit,yaw:-360*300+110,tilt:4});
  Object.assign(pole.goal,{tx:0,ty:0,zoom:.067,yaw:0,tilt:54});
  pole.advanceCamera(1/30);
  assert(pole.cam.zoom<limit);
  near(pole.cam.tilt,4);near(pole.cam.yaw,-360*300+110);
  const mid={...pole.cam};
  pole.stage.onpointerdown({button:0,pointerId:1,clientX:40,clientY:120});
  pole.stage.onpointermove({pointerId:1,clientX:90,clientY:120});
  assert.equal(pole.goal.zoom,mid.zoom,'grab the visible map during lift-off');
  near(pole.goal.yaw,mid.yaw);
  for(const [target,factor] of [[.067,1.25],[limit,.8]]){
    const wheel=create(w,h,false);
    Object.assign(wheel.cam,{zoom:500,tx:.15,ty:-.12});
    Object.assign(wheel.goal,{zoom:target,tx:0,ty:0});
    for(let i=0;i<5;i++)wheel.manualZoom(factor);
    near(wheel.goal.zoom,500*factor**5);
    near(wheel.goal.tx,.15);near(wheel.goal.ty,-.12);
  }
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
  // At shallow pitch the projected drag can span many screen widths.
  // Neither the drag nor the easing after release should start a flight.
  for(const [dx,dy] of [[240,0],[150,70],[0,185]])for(const z of [.224,1.8,18,1440,16384,16000000]){
    const map=create(w,h,false);
    Object.assign(map.cam,{tx:.112,ty:.195,tilt:z<.84?23:5,yaw:21,zoom:z});
    Object.assign(map.goal,map.cam);
    const point=i=>({button:0,pointerId:1,clientX:50+dx*i/6,clientY:200+dy*i/6});
    map.stage.onpointerdown(point(0));
    for(let i=1;i<=6;i++){
      map.stage.onpointermove(point(i));
      map.advanceCamera(1/60);
      assert.equal(map.cam.zoom,z,'drag changed zoom at '+z);
    }
    map.stage.onpointercancel(point(6));
    assert(map.cameraMoving()&&map.cam.tx!==.112);
    for(let i=0;i<180&&map.cameraMoving();i++){
      map.advanceCamera(1/60);
      assert.equal(map.cam.zoom,z,'drag changed zoom after release at '+z);
    }
    assert(!map.cameraMoving());
    if(z<18)continue;
    map.pan(20,0);
    map.goal.tx+=1;
    map.advanceCamera(1/60);
    assert(map.cam.zoom<z,'a new destination must still trigger a flight');
  }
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
