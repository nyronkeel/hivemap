'use strict';
// node source/sky-view-check.cjs — projected moon, glass and foreground light coverage.
const fs=require('node:fs'),assert=require('node:assert/strict');
const Hive=require('../hive.js'),Carto=require('../projection.js');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
class Path{
  constructor(path){this.points=path?[...path.points]:[]}
  lineTo(x,y){this.points.push([x,y])}
  closePath(){}
}
const {setHeight,projectXY,makeMoon,domePath,skyExposure,skyBearing,skyClearance,skyDirection,moonFlux,orbitalBodies,orbitPose,localBearingWeight}=Function('Hive','Carto','Path2D',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  ...['scene','flight','cell-sky'].map(read),
  'let innerHeight;return {setHeight:h=>innerHeight=h,projectXY,makeMoon,domePath,skyExposure,skyBearing,skyClearance,skyDirection,moonFlux,orbitalBodies,orbitPose,localBearingWeight}'
].join('\n'))(Hive,Carto,Path);
const ratio=Carto.OUTER_RATIO,o={radius:100,domeKm:16000,outer:true,iceAnchor:true};
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,a+' != '+b);
// Ease from the disk bearing to the surveyed meridian before street level.
near(localBearingWeight(1),0);
near(localBearingWeight(512),1);
for(let i=1;i<=200;i++){
  const delta=localBearingWeight(2**(i/20))-localBearingWeight(2**((i-1)/20));
  assert(delta>=0&&delta<.011);
}
// The same bearing is used on either chart. Test the actual light
// inputs across both tropics and the antimeridian, not just at noon.
for(const atlas of [false,true])for(const lat of [-23.44,0,23.44]){
  for(const site of [-75,-67,-60,-45,0,45,60,67,75]){
    const radius=atlas?Carto.radius(site):(90-site)/180;
    const at=atlas?Carto.latitude(radius):90-180*radius;
    const n=skyDirection({lat:at,lon:0});
    let daylight=0;
    for(let i=0;i<1440;i++){
      const d=skyDirection({lat,lon:(i+.5)/4-180});
      const alt=n[0]*d[0]+n[1]*d[1]+n[2]*d[2];
      if(alt>0)daylight++;
    }
    if(!lat||!site)assert.equal(daylight,720);
    else if(Math.abs(site)>=67)assert.equal(daylight,site*lat>0?1440:0);
    else assert.equal(daylight>720,site*lat>0);
  }
}
for(const phase of [0,.25,.5,.75,1]){
  const opts={shading:true,moon:true,autoPhase:true};
  const expected=[0,.5,1,.5,0][phase*4];
  near(moonFlux({phase},opts),expected);
  near(moonFlux({phase:0},{...opts,autoPhase:false,phase:100*phase}),expected);
  near(moonFlux({phase},{...opts,moon:false}),0);
  near(moonFlux({phase},{...opts,shading:false}),0);
}
// A 30 Hz frame at 3600× advances about half a degree. Cross every
// longitude seam, the date line and both tropics at that step size.
for(const key of ['sun','moon'])for(const lat of [-23.44,0,23.44]){
  let last;
  const opts={...o,sunKm:6000,moonKm:5500};
  for(let lon=-180;lon<=180;lon+=.5){
    const body={lat,lon};
    const p=orbitPose(opts,key,body,true),light=skyDirection(body);
    near(p.x*Math.cos(lat*Math.PI/180),light[0]*p.radius);
    near(p.y*Math.cos(lat*Math.PI/180),light[1]*p.radius);
    near(p.altitude*20000,opts[key+'Km']*(1+.08*lat/23.44));
    if(last)near(Math.hypot(p.x-last.x,p.y-last.y),2*p.radius*Math.sin(Math.PI/720));
    last=p;
  }
  const low=orbitPose({...opts,domeKm:3000},key,{lat,lon:20},true);
  near(low.altitude*20000,.92*3000*Math.sqrt(1-low.radius**2));
}
const sun=[.48,.21,.3],moon=[-.21,.58,.275];
let views=0;
for(const a of [-2.4,-.01,0,1.35,Math.PI])for(const tilt of [7,23,54,76,90]){
  const D=4,s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  const tx=.21,ty=-.13,ex=tx+D*c*Math.sin(a),ey=ty+D*c*Math.cos(a);
  const v={a,s,c,r:212,flight:{tx,ty,ex,ey,z:0,D,ratio,x0:417,y0:281}};
  const [xm,ym]=projectXY(v,...moon),[xs,ys]=projectXY(v,...sun);
  const toward=Math.atan2(ys-ym,xs-xm);
  const bearing=skyBearing(v,sun.map(x=>ratio*x),moon.map(x=>ratio*x));
  near(Math.cos(bearing),Math.cos(toward));near(Math.sin(bearing),Math.sin(toward));
  // Keep decorative sparks off the chart at all depths.
  const clearance=skyClearance(v,o);
  for(const t of [.2,.7,1.2]){
    near(clearance(ex*ratio*(1-t),ey*ratio*(1-t),ratio*((1-t)*D*s+t*.4)),0);
  }
  near(clearance(3*ratio*Math.cos(a),-3*ratio*Math.sin(a),0),1);
  near(skyExposure(v,o),1);
  const {arc,face}=domePath(v,o);
  assert(face.points.flat().every(Number.isFinite));
  const b=Math.hypot(ex,ey);
  for(const sign of [-1,1]){
    const p=arc.points.at(sign===1?-1:0);
    if(b<=1){
      near(p[0],arc.points[0][0]);near(p[1],arc.points[0][1]);continue;
    }
    const az=Math.atan2(ey,ex)+sign*Math.acos(1/b),x=Math.cos(az),y=Math.sin(az);
    const r=Hive.firstRadius(x,y)/ratio;
    const foot=projectXY(v,x*r,y*r);
    near(p[0],foot[0]);near(p[1],foot[1]);
  }
  views++;
}

// The paint order must put
// the nearer sphere last, and the Moon must stay lit if the Sun is hidden.
setHeight(720);
for(const a of [0,Math.PI]){
  const v={s:.6,c:.8,a,zoom:1,adjusted:true,r:220,flight:{R:220,scale:.3,D:5,x0:400,y0:310,
    tx:0,ty:0,z:0,ratio,ex:4*Math.sin(a),ey:4*Math.cos(a)}};
  const opts={...o,sun:true,moon:true,sunKm:6000,moonKm:5500,sunSize:129,moonSize:136,bloom:96};
  const sky={sun:{lat:0,lon:0},moon:{lat:0,lon:180}};
  const pair=orbitalBodies(v,opts,sky);
  assert.equal(pair.length,2);
  assert.equal(pair[1].isSun,a===0);
  assert(pair[0].depth>pair[1].depth);
  const only=orbitalBodies(v,{...opts,sun:false},sky);
  assert.equal(only.length,1);
  assert.deepEqual(only[0].toward,pair.find(b=>!b.isSun).toward);
  assert.deepEqual(orbitalBodies(v,{...opts,sun:false,moon:false},sky),[]);
}
// Dolly towards a centred quarter Moon. The Sun crosses the eye plane,
// but the bright limb must keep facing the same side of the screen.
{
  const opts={...o,sun:true,moon:true,sunKm:6000,moonKm:5500,sunSize:129,moonSize:136,bloom:96};
  const sky={sun:{lat:0,lon:0},moon:{lat:0,lon:-90}};
  const s=.5,c=Math.sqrt(1-s*s),r=Carto.radius(0),tx=-r,ty=-.275*c/s;
  const crossing=c*(r-ty)+s*.3,angle=Math.atan2(s*(r-ty)-c*.3,r);
  for(const D of [crossing+.08,crossing+.001,crossing,crossing-.08]){
    const v={s,c,a:0,zoom:4,adjusted:true,r:940,flight:{R:940,scale:940/720,D,x0:400,y0:320,
      tx,ty,z:0,ratio,ex:tx,ey:ty+D*c}};
    const {p,toward}=orbitalBodies(v,opts,sky).find(b=>!b.isSun);
    near(p[0],400);near(p[1],320);
    near(toward[0],Math.cos(angle));near(toward[1],Math.sin(angle));
  }
}
// Two orbital discs outside the glass, viewed on the same horizontal
// ray through the dome. Only the far disc should be occluded.
for(const labels of [false,true]){
  const v={s:.1,zoom:1,flight:{D:4,ratio,ex:0,ey:4,z:0,R:50}};
  const clearance=skyClearance(v,{...o,labels});
  near(clearance(0,1.4*ratio,.4*ratio,true),1);
  near(clearance(0,-1.4*ratio,.4*ratio,true),0);
  near(clearance(0,1.4*ratio,.4*ratio),0);
}

// A constant albedo lets the test measure the terminator independently
// of lunar geography. Sample the real pixels emitted by makeMoon.
let pixels;
function context(){
  return {
    canvas:{},createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4).fill(127)}),
    putImageData:frame=>{pixels=frame.data},
    createRadialGradient:()=>({addColorStop(){}}),
    save(){},restore(){},translate(){},scale(){},fillRect(){},drawImage(){},beginPath(){},ellipse(){},stroke(){}
  };
}
const document={createElement:()=>({getContext:context})};
const paint=Function('document',read('scene')+';return makeMoon({})')(document);
const ctx=context();
for(const toward of [[1,0],[0,1],[-1,0],[0,-1],[.6,-.8]]){
  for(const phase of [0,.16,.25,.5,.75,.84,1]){
    paint(ctx,0,0,20,phase,toward);
    let total=0,lit=0,x=0,y=0;
    const n=Math.sqrt(pixels.length/4);
    for(let i=0;i<n*n;i++){
      if(!pixels[i*4+3])continue;
      total++;
      if(pixels[i*4]<=30)continue;
      lit++;x+=(i%n+.5)*2/n-1;y+=(Math.floor(i/n)+.5)*2/n-1;
    }
    assert(Math.abs(lit/total-(1-Math.cos(phase*2*Math.PI))/2)<.004,'phase fraction');
    if(lit&&lit<total)assert(x*toward[0]+y*toward[1]>.99*Math.hypot(x,y),'reversed terminator');
  }
}
console.log('OK —',views,'projected skylines and bearings, 54 seasonal daylight tracks, 35 lunar lighting cases');
