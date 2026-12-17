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
for(const [,,lat,lon] of geo.samples){
  assert(geo.bundled(lat,lon));
  const [x,y]=geo.tile(lat,lon).map(Math.floor);
  for(const delta of [1.99,2.01]){
    const eye=Carto.xy(...geo.geo(x+delta,y+.5));
    assert.equal(geo.bundled(...geo.fromDisk(...eye)),delta<2,'crossing a bundled street edge');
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
const p=pacer(),initial=p.pixels;
assert(!p.update(450));assert.equal(p.pixels,initial);
for(let i=0;i<80;i++)p.update(105);
assert(p.preview&&p.pixels<initial);
for(let i=0;i<200;i++)p.update(16.6);
assert(!p.preview&&p.pixels>=initial);
console.log('OK — 42 camera poses, metric axes, heading, date line, UTC validation, adaptive frame budget');
