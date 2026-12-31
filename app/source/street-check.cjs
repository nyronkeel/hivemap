'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const Carto=require('../projection.js'),read=file=>fs.readFileSync(__dirname+'/../'+file+'.js','utf8');
const {parse,frame,geo,pacer}=Function('Carto',[read('street'),read('cities'),read('pacing'),
  'return {parse:parseStreetPose,frame:CityGeo.frame,geo:CityGeo,pacer:framePacer}'].join('\n'))(Carto);
const text='51.051639,13.739433,90,11,1.8,66,2024-01-26T10:21Z';
assert.equal(parse(text).stamp,Date.UTC(2024,0,26,10,21));
for(const bad of ['','0,0,0,0,1.8,151','84.9,0,0,0,1,25','0,180.2,0,0,1,25',
  '0,0,NaN,10,1,25','0,0,,10,1,25','0,0,0,89,1,25','0,0,0,0,0,21',
  text.replace('01-26','02-31'),text.replace('Z',''),text+',more'])assert.equal(parse(bad),undefined);
const rad=Math.PI/180;
// Exercise the real departure, handover and lens-only motion without a GPU.
Function('Carto','assert','Starlight','StarCatalog','Hive',
  ['scene','flight','street','city-ui','observer'].map(read).join('\n')+`
  const OUTER_RATIO=Carto.OUTER_RATIO;
  const innerWidth=900,innerHeight=600,maxZoom=()=>33554432,minZoom=()=>1,tiled=()=>true;
  const gpu=true,reduced=false,closePanel=()=>{},stage={focus:()=>{}},matchMode=()=>{},renderer=null;
  let ready=false,dirty=false,v,cam={tx:0,ty:0,zoom:1,tilt:54,yaw:0},goal={...cam},o={terrain:100};
  function getView(p){return viewFrame(p,350,1,450,300,Math.sin(p.tilt*RAD),Math.cos(p.tilt*RAD))}
  // The regional height channel and the district fallback encode the
  // same 25 metres per byte step, independent of the viewing angle.
  heightAt=()=>40/255;
  for(const terrain of [0,50,100,105,200])for(const tilt of [4,45,90]){
    o.terrain=terrain;
    for(const zoom of [1700,24000,33554432]){
      const {flight:f}=getView({...cam,zoom,tilt,tx:.19,ty:.2});
      assert(Math.abs(f.floor*2e7-1000*Math.min(terrain/100,1))<1e-6,'regional and local heights agree');
    }
  }
  // The compressed southern chart still contains surveyed terrain.
  // A rotated camera must not start exaggerating that final strip.
  for(const angle of [0,1.3,3.8,5.1]){
    const u=Math.cos(angle),v=Math.sin(angle);
    const r=Hive.chartRadius(u,v,.844*OUTER_RATIO)/OUTER_RATIO;
    const tx=u*r,ty=v*r;
    assert(Math.abs(heightRadius(tx,ty,r)-.844)<1e-10);
    for(const tilt of [4,90]){
      const {flight:f}=getView({...cam,tx,ty,tilt,zoom:24000});
      assert(Math.abs(f.floor*2e7-1000)<1e-6,'physical heights up to the last DEM row');
    }
  }
  o.terrain=100;heightAt=()=>0;
  function frame(){
    Lookout.step(1/30);advanceCamera(1/30);v=getView(cam);streetFrame(v);
    return v.flight.street;
  }
  streetPose('43.734,7.42,204,-41,205,64');cam={...goal};ready=true;
  assert(Math.abs(frame().height-205)<1e-6);
  cityVisit(51.5,0);
  assert(frame().height>=205-1e-6,'leaving an elevated shot must not dive through the rooftops');
  streetPose('51.5,0,45,24,1.8,87');
  assert(frame().height>=205-1e-6);
  for(let i=0;i<600&&(cameraMoving()||Lookout.adjusting());i++)frame();
  assert(!cameraMoving()&&!Lookout.adjusting());
  assert.equal(streetLens.pitch,24);
  streetPose('51.5,0,45,-12,32,55');
  const next=frame();
  assert(next.height>1.8&&next.height<32&&streetLens.field>55&&streetLens.field<87);
  for(let i=0;i<20;i++)frame();
  assert(Math.abs(frame().height-32)<1e-6);
`)(Carto,assert,{points:[]},{lines:[]},require('../hive.js'));
for(const [name,,lat,lon] of geo.samples){
  assert(geo.bundled(lat,lon));
  const [x,y]=geo.tile(lat,lon).map(Math.floor);
  const edge=name==='kyiv'?4:2;
  for(const delta of new Set([1.99,2.01,edge-.01,edge+.01])){
    const eye=Carto.xy(...geo.geo(x+delta,y+.5));
    assert.equal(geo.bundled(...geo.fromDisk(...eye)),delta<edge,'crossing a bundled street edge');
  }
}
for(const [lat,lon] of [[51.051639,13.739433],[48.137142,11.575653],[43.763209,11.264082],
   [-33.858,151.215],[0.001,179.9999],[-78,-179.99995],[81,72]]){
  assert(!geo.bundled(lat,lon));
  for(const heading of [0,90,180,270,330,356]){
    const [ex,ey]=Carto.xy(lat,lon),yaw=(Carto.forward(lat,lon)-heading)*rad;
    const dx=Math.sin(yaw)*1e-6,dy=Math.cos(yaw)*1e-6;
    const a=frame({ex,ey,tx:ex-dx,ty:ey-dy,D:1e-6});
    const [x,y]=geo.geo(a.left+a.ox,a.top+a.oy);
    assert(Math.abs(x-lat)<1e-5&&Math.abs(Math.sin((y-lon)*rad))<1e-6);
    const [e,f,g,h]=a.m;
    assert(Math.abs(e*g+f*h)<1e-6&&Math.abs(Math.hypot(e,f)-a.span)<1e-7);
    const u=Math.sin(rad*heading),v=-Math.cos(rad*heading);
    const right=((e*u+g*v)*Math.cos(yaw)-(f*u+h*v)*Math.sin(yaw))/a.span;
    assert(Math.abs(right)<.00015);
  }
}
// Emulate cityBlocks with float uniforms and local arithmetic. Add the
// integer origin only after projection, as the shader does for lot IDs.
const blocks=new Float32Array(20),fp=Math.fround;
function grid(f,dx,dy){
  geo.blockFrame(blocks,f);
  const [x,y]=[fp(dx),fp(dy)],u=fp(x+blocks[8]),v=fp(y+blocks[9]);
  const q=[0,1].map(i=>{
    const linear=fp(fp(fp(blocks[i]*x)+fp(blocks[i+2]*y))+blocks[i+4]);
    return fp(linear+fp(blocks[i+12]*u*u+blocks[i+14]*v*v+blocks[i+16]*u*v));
  });
  const phase=fp(blocks[10]+fp(q[1]*.01));
  assert(Math.abs(Math.sin(fp(63*phase))-Math.sin(.63*(blocks[7]+q[1])))<.0001);
  return [blocks[6]+q[0],blocks[7]+q[1]];
}
for(const [lat,lon] of [[46.42,30.758],[35,180],[-33.858,151.215]]){
  const [tx,ty]=Carto.xy(lat,lon);
  for(const distance of [3800,1800,120]){
    const D=distance/2e7,f={tx,ty,D,ex:tx+.61*D,ey:ty-.44*D};
    const a=frame(f),[e,g,h,k]=a.m;
    for(const [x,y] of [[.125,.75],[1.375,1.625],[2.25,2.875]]){
      const u=x-a.ox,v=y-a.oy;
      const [i,j]=grid(f,e*u+h*v,g*u+k*v);
      assert(Math.abs(i-16*(a.left+x))<.00003&&Math.abs(j-18*(a.top+y))<.00003);
      assert(blocks.subarray(12).every(n=>n===0));
    }
  }
}
// Track a fixed junction over a 4 km diagonal pan across tile boundaries,
// including the wrapped address of the very same junction at ±180°.
for(const [x,y] of [[9592,5801],[16384,6400]]){
  const [cx,cy]=Carto.xy(...geo.geo(x,y));
  for(let m=-2000;m<=2000;m+=125){
    const tx=cx+.8*m/2e7,ty=cy+.6*m/2e7,ex=tx+2700/2e7,ey=ty-1300/2e7;
    const [i,j]=grid({tx,ty,ex,ey,D:12000/2e7},(cx-ex)*2e7,(cy-ey)*2e7);
    const dx=i-16*x;
    assert(Math.abs(dx-262144*Math.round(dx/262144))<.003&&Math.abs(j-18*y)<.003);
  }
}
const p=pacer(),initial=p.pixels;
assert(!p.update(450));assert.equal(p.pixels,initial);
for(let i=0;i<80;i++)p.update(105);
assert(p.preview&&p.pixels<initial);
for(let i=0;i<200;i++)p.update(16.6);
assert(!p.preview&&p.pixels>=initial);
console.log('OK — 42 camera poses, metric axes, block alignment, 4 km pans, date line, UTC validation, adaptive frame budget');
