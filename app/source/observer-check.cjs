'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8');
const A=require('../vendor/astronomy.js');
const {frame,Sky,stars}=Function('Astronomy',['scene','catalog','starlight','sky','observer-math'].map(read).join('\n')+
  '\nreturn {frame:ObserverMath.frame,Sky,stars:Starlight.points}')(A);
const near=(a,b,eps=1e-9)=>assert(Math.abs(a-b)<eps,a+' != '+b);
const mjd=x=>(x-40587)*86400000;

// Independent IAU 2006 reference values from ERFA t_gmst06 and t_bp06.
// On the equator at LST=0 the local (up,east,north) axes equal (X,Y,Z) of date.
near(frame(0,0,mjd(53736)).lst*Math.PI/180,1.7541749718700912,1e-12);
const ref=mjd(50123.9999),local=frame(0,-frame(0,0,ref).lst,ref,false);
for(const [X,Y,Z,x,y,z] of [
  [1,0,0,.999999550486496,-.000869611256051,-.000377892933556],
  [0,1,0,.000869611257886,.999999621888046,-.000000159455404],
  [0,0,1,.000377892929334,-.000000169164617,.999999928598450]
]){
  const p=local.at({X,Y,Z});
  near(p.up,x,1e-11);near(p.east,y,1e-11);near(p.north,z,1e-11);
}

const date=Date.UTC(2026,11,15,21,15),plain=frame(0,0,date,false),air=frame(0,0,date);
near(plain.ofDate(plain.lst,0).alt,90);
near(plain.ofDate(plain.lst+90,0).az,90);
near(plain.ofDate(plain.lst-90,0).az,270);
near(plain.ofDate(plain.lst,90).az,0);
near(plain.ofDate(plain.lst,-90).az,180);
near(frame(0,90,date,false).ofDate(plain.lst,0).az,270);
near(air.ofDate(air.lst+90,0).alt,.48303,1e-5);
near(frame(0,0,date,.5).ofDate(air.lst+90,0).alt,.48303*.5,1e-5);
assert(air.ofDate(air.lst+90.5,0).alt>0);
assert(air.ofDate(air.lst+90.7,0).alt<0);
near(air.ofDate(air.lst,0).alt,90);
const sky=Sky.at(date),out={};
for(const [lat,lon] of [[50.45,30.52],[-33.87,151.21],[0,-180],[90,0],[-90,180]]){
  const vacuum=frame(lat,lon,date,false),refracted=frame(lat,lon,date);
  for(const name of ['Sun','Moon']){
    const p=vacuum.body(sky[name.toLowerCase()],out);
    const observer=new A.Observer(lat,lon,0),d=new Date(date);
    const eq=A.Equator(name,d,observer,true,true),expected=A.Horizon(d,observer,eq.ra,eq.dec);
    assert.equal(p,out);near(p.az,expected.azimuth,.00001);near(p.alt,expected.altitude,.00001);
  }
  for(const star of stars){
    const a=vacuum.at(star),b=refracted.at(star,out);
    assert.equal(b,out);near(a.az,b.az);near(a.alt,b.trueAlt);
    near(b.east*b.east+b.north*b.north+b.up*b.up,1,1e-12);
    assert(b.az>=0&&b.az<360&&b.alt>=a.alt&&b.alt-a.alt<.65);
  }
}
// Run the real map flight, eyepiece and catalogue together with a no-op
// canvas. A sky command must change the goal but never jump the camera.
const camera=Function('Astronomy','Carto',[
  ...['scene','catalog','starlight','sky','observer-math','drive','flight','street','observer'].map(read),
  `const noop=()=>{},paint=new Proxy({}, {get:()=>()=>paint});
  const controls={},$=id=>controls[id]??={style:{setProperty:noop},focus:noop,setAttribute:noop,setPointerCapture:noop,
    getContext:()=>paint,getBoundingClientRect:()=>({top:500,bottom:70})};
  const document={body:{dataset:{},classList:{add:noop,remove:noop}}},window={addEventListener:noop};
  function tr(s){return s}
  let gpu=true,fallbackPaints=0,dialPaints=0;
  const Orloj={paint:()=>dialPaints++},fmt=n=>String(n).padStart(2,'0');
  const site={lat:50.087,lon:14.42,heading:355,pitch:19,height:3.2,field:48};
  const TownHall={view:()=>({...site}),preload:async()=>{}};
  const renderer={districts:{current:()=>({x:1.5,y:1.5,span:1500}),tiles:new Map()}};
  const stage=$('stage'),all=()=>[],closePanel=noop,resolution=noop;
  const lights=[],moon=(c,x,y,r,phase,dir)=>lights.push({x,y,r,phase,dir});
  drawSun=(c,x,y,r,settings,t)=>lights.push({x,y,r,bloom:settings.bloom,t});
  const Horizon={release:noop,paint:()=>fallbackPaints++};
  const innerWidth=900,innerHeight=600,devicePixelRatio=1,ready=true,reduced=false,snapshotPending=false;
  const minZoom=()=>1,maxZoom=()=>gpu?33554432:256,tiled=()=>true,meteo={cloudAt:()=>({cloud:0,time:null})};
  const o={lat:50.45,lon:30.52,terrain:100,sun:true,moon:true,autoPhase:true,phase:32,sunSize:129,moonSize:136,bloom:96};
  const initial={zoom:1,tilt:39,tx:0,ty:0,yaw:-12};
  let dirty=false,playing=false,seeking=false,speed=1,elapsed=0,active='',mode='3d',time=Date.UTC(2026,11,15,21,15);
  let cam={...initial},goal={...initial},v;
  function getView(p){return viewFrame(p,350,1,450,300,Math.sin(p.tilt*RAD),Math.cos(p.tilt*RAD))}
  function run(steps){
    for(let i=0;i<steps;i++){
      Lookout.step(1/30);advanceCamera(1/30);v=getView(cam);streetFrame(v);
    }
    return v.flight;
  }
  Lookout.bind();
  Object.assign(o,{sun:false,moon:false,shading:false,dome:false});
  Lookout.open('ground');
  if(!o.sun||!o.moon)throw Error('Centre preset hid the sky');
  Lookout.exit();
  if(o.sun||o.moon||o.shading)throw Error('Centre preset did not restore');
  Object.assign(o,{sun:true,moon:true,shading:true,dome:true});
  Lookout.open('ground');
  const destination=$('#lookCoords').textContent;
  const before=cam.zoom;run(1);
  const mid=cam.zoom,ground=run(300);
  const target=Starlight.points[0];
  const glass={project(b,power){this.power=power;return true},expose:noop,paint:noop};
  o.buildings=true;
  renderer.districts.tiles.set('tower',{x:1,y:1,born:1,counts:{tallest:80}});
  Lookout.follow(target,0,glass);run(1);
  if(!(streetLens.height>1.8&&streetLens.height<83)||Lookout.acquired())throw Error('Instant telescope lift');
  run(300);
  if(streetLens.height<83-.001)throw Error('Telescope blocked by local roofs');
  renderer.districts.tiles.clear();
  const acquired=Lookout.acquired();
  Lookout.follow(target,90);time+=1000;
  const magnified=run(80),scene={};Lookout.prepare(scene);
  const tracked={...Lookout.visible.find(p=>p.p===target)};
  const power=glass.power;
  // Place the Sun on the optical axis and a partially visible Moon well
  // beyond the old 24 px centre cutoff. Exercise the real cache at rest.
  const atTarget=ObserverMath.frame(0,0,time,false).at(target);
  const sun={lat:Math.asin(atTarget.north)/RAD,lon:Math.atan2(atTarget.east,atTarget.up)/RAD};
  const sample={sun,moon:{...sun,lat:sun.lat+.12},phase:.72};
  function observe(s){
    lights.length=0;Lookout.prepare({},s);
    return lights.slice();
  }
  const discs=observe(sample),cached=observe(sample);
  o.autoPhase=false;o.moonSize=68;o.bloom=23;
  const manual=observe(sample);
  const behind=observe({...sample,sun:{lat:-sun.lat,lon:sun.lon+180}});
  o.sun=o.moon=false;
  const hidden=observe(sample);
  Object.assign(o,{sun:true,moon:true,autoPhase:true,moonSize:136,bloom:96});
  const previousAt=Sky.at;
  Sky.at=ms=>ms<time+500?sample:{...sample,sun:{...sun,lon:sun.lon-.004}};
  time+=250;const quarter=observe(sample);
  time-=250;Sky.at=previousAt;
  // The reticle stays fixed while a drag displaces the magnified source.
  // Changing the focal length must not re-enable automatic tracking.
  Lookout.rotate(58,31);run(80);Lookout.prepare({});
  const moved={...Lookout.visible.find(p=>p.p===target)};
  Lookout.follow(target,81,glass);run(80);Lookout.prepare({});
  const wider={...Lookout.visible.find(p=>p.p===target)};
  Lookout.follow(target,81,glass,true);run(80);Lookout.prepare({});
  const centered={...Lookout.visible.find(p=>p.p===target)};
  Lookout.releaseScope();run(300);
  if(Math.abs(streetLens.height-1.8)>.001)throw Error('Telescope did not return to street level');
  Lookout.open('dome');run(300);Lookout.prepare({});
  const canvas=$('#localSky'),pointer={pointerId:1,clientX:440,clientY:270};
  canvas.onpointerdown(pointer);
  canvas.onpointermove({...pointer,clientY:256});
  canvas.onpointermove({...pointer,clientY:214});
  canvas.onpointerup({...pointer,clientY:214});
  const turned=run(100).street.tilt;

  if(document.body.dataset.look!=='dome'||Math.abs(streetLens.field-135)>.01)
    throw Error('Dragging the sky changed the preset or zoom');
  Lookout.rotate(0,142);run(100);
  if(streetLens.pitch<=90)throw Error('Downward drag stopped at the zenith');
  Lookout.open('ground');run(300);
  gpu=false;cam.zoom=goal.zoom=maxZoom();Lookout.recover();Lookout.draw();
  const fallback=Lookout.detached()&&$('#localSky').style.opacity===''&&fallbackPaints===1;
  Lookout.follow(target,75,glass);
  for(let i=0;i<60;i++)Lookout.aimSoftware(1/30);
  Lookout.draw();
  const software={...Lookout.visible.find(p=>p.p===target)};
  Lookout.rotate(-21,32);Lookout.aimSoftware(1/30);Lookout.draw();
  const softwareDrag={...Lookout.visible.find(p=>p.p===target)};
  Lookout.releaseScope();
  Lookout.open('clock');Lookout.draw();
  const cpuDial=dialPaints===1&&Lookout.detached();
  gpu=true;Lookout.recover();
  const resumed=!Lookout.detached()&&$('#localSky').style.opacity==='0'&&goal.zoom===maxZoom();
  const square=run(300),tower={};Lookout.prepare(tower);
  const eye=Carto.xy(site.lat,site.lon);
  const distance=Math.hypot(square.ex-eye[0],square.ey-eye[1])*2e7;
  $('#gears').value='2';time+=86400000;
  const sky=Sky.at(time),original=sky.moon.lon;
  const dial=Lookout.dialState(sky,null,site.lat,site.lon);
  const gears=dial.mechanical&&dial.sky.moon.lon!==original&&sky.moon.lon===original&&
    Number.isFinite(dial.frame.lst)&&$('#lookBearing').textContent.includes('Δ Moon');
  canvas.onpointerdown(pointer);canvas.onpointermove({...pointer,clientY:240});
  canvas.onpointerup({...pointer,clientY:240});
  const clockTurn=run(80).street.tilt;
  $('#toPrague').onclick();const again=run(80).street.tilt;
  Lookout.exit();
  const leaving=cam.zoom;run(350);
  const restored=o.lat===50.45&&o.lon===30.52;
  Lookout.open('clock');
  const depart=run(1).scale,arrive=run(300).street;
  Lookout.exit();run(350);
  return {before,destination,mid,ground,acquired,magnified,tracked,scene,power,moved,wider,centered,turned,
    discs,cached,manual,behind,hidden,quarter,cpuDial,dialPaints,square,tower,distance,gears,clockTurn,again,restored,depart,arrive,
    software,softwareDrag,fallback,resumed,leaving,zoom:cam.zoom};`
].join('\n'))(A,require('../projection.js'));
assert.equal(camera.before,1);
assert.equal(camera.destination,'50.450° N  30.520° E');
assert(camera.mid>1&&camera.mid<33554432);
near(camera.ground.street.height,1.8);
assert(camera.acquired);
assert(camera.magnified.street.focal>500000);
near(camera.tracked.x,450,1e-4);near(camera.tracked.y,300,1e-4);
assert(camera.scene.catalog.amount>.99&&camera.scene.catalog.revision>0);
assert.equal(typeof camera.scene.catalog.expose,'function');
near(camera.power,90,1e-4);
assert.equal(camera.discs.length,2);
const [solar,lunar]=camera.discs;
near(solar.x,450,.001);near(solar.y,300,.001);
assert(solar.r>2000&&solar.bloom===96&&solar.t===date/1000+1);
assert(Math.abs(lunar.x-450)>474||Math.abs(lunar.y-300)>324);
near(lunar.phase,.72);near(Math.hypot(...lunar.dir),1);
assert(lunar.dir[0]*(450-lunar.x)+lunar.dir[1]*(300-lunar.y)>0);
assert.deepEqual(camera.cached,[]);
assert.equal(camera.manual[0].bloom,23);
near(camera.manual[1].phase,.32);near(camera.manual[1].r,lunar.r/2);
assert.equal(camera.behind.length,1);near(Math.hypot(...camera.behind[0].dir),1);
assert.deepEqual(camera.hidden,[]);
const drift=Math.hypot(camera.quarter[0].x-solar.x,camera.quarter[0].y-solar.y);
assert(drift>1&&drift<20);
near(camera.moved.x,508,1);near(camera.moved.y,331,1);
assert(camera.wider.x>450&&camera.wider.x<camera.moved.x);
near(camera.centered.x,450,1e-4);near(camera.centered.y,300,1e-4);
assert(camera.turned>-Math.PI*.5+.05);
near(camera.software.x,450,1e-4);near(camera.software.y,300,1e-4);
near(camera.softwareDrag.x,429,1);near(camera.softwareDrag.y,332,1);
assert(camera.fallback&&camera.resumed);
assert(camera.cpuDial&&camera.dialPaints===1&&camera.tower.catalog&&camera.tower.buildings);
assert(camera.distance<.01);
near(camera.square.street.height,3.2);near(camera.square.street.tilt,-19*Math.PI/180);
assert(camera.gears&&camera.clockTurn>camera.again&&camera.restored);
near(camera.again,camera.square.street.tilt);
assert(camera.depart<100);near(camera.arrive.tilt,camera.again);
assert.equal(camera.leaving,33554432);assert.equal(camera.zoom,1);
console.log('OK — GMST06, P03, compass, horizon, parallax, '+stars.length+' stars, drag, tracking, Prague flight, gears and recovery');
