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
const {projectXY,makeMoon,domePath,skyExposure,skyBearing,skyClearance,lightBearing,daylightEllipse,daylightAt}=Function('Hive','Carto','Path2D',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  ...['scene','flight','cell-sky'].map(read),
  'return {projectXY,makeMoon,domePath,skyExposure,skyBearing,skyClearance,lightBearing,daylightEllipse,daylightAt}'
].join('\n'))(Hive,Carto,Path);
const ratio=Carto.OUTER_RATIO,o={radius:100,domeKm:16000,outer:true,iceAnchor:true};
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,a+' != '+b);
// The overview terminator must stay elliptical even across the seams of
// the adjusted projection. At the equinox its inner end touches the pole.
for(const atlas of [false,true])for(const lat of [-23.44,0,23.44])for(const lon of [-180,-137.7,0,62,163.36,180]){
  const e=daylightEllipse({lat,lon},atlas);
  const angle=(atlas?Carto.forward(lat,lon):lon)*Math.PI/180;
  const x=Math.sin(angle),y=Math.cos(angle),r=atlas?Carto.radius(lat):(90-lat)/180;
  near(daylightAt(x*r,y*r,e),1);
  const pole=atlas?Math.sign(lat)*Carto.radius(90-Math.abs(lat)):lat/180;
  if(lat===0)near(daylightAt(0,0,e),0);
  else assert(daylightAt(0,0,e)*lat>0);
  for(let i=0;i<72;i++){
    const t=i*Math.PI/36,along=(r+pole)*Math.cos(t),across=(r+pole)/.6*Math.sin(t);
    near(daylightAt(x*(r+along)+y*across,y*(r+along)-x*across,e),0);
  }
}
const sun=[.48,.21,.3],moon=[-.21,.58,.275];
let views=0;
for(const a of [-2.4,-.01,0,1.35,Math.PI])for(const tilt of [7,23,54,76,90]){
  const D=4,s=Math.sin(tilt*Math.PI/180),c=Math.cos(tilt*Math.PI/180);
  const tx=.21,ty=-.13,ex=tx+D*c*Math.sin(a),ey=ty+D*c*Math.cos(a);
  const v={a,s,c,r:212,flight:{tx,ty,ex,ey,z:0,D,ratio,x0:417,y0:281}};
  const toward=lightBearing(projectXY(v,...moon),projectXY(v,...sun));
  const bearing=skyBearing(v,sun.map(x=>ratio*x),moon.map(x=>ratio*x));
  near(Math.cos(bearing),toward[0]);near(Math.sin(bearing),toward[1]);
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
console.log('OK —',views,'projected skylines and bearings, 36 daylight ellipses, 35 lunar lighting cases');
