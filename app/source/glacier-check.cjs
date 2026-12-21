'use strict';
// The rendering and the collision camera must agree on both sides of d=1.
const fs=require('node:fs'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const Carto=require('../projection.js');
const Hive=require('../hive.js');
const model=Function('Carto','Hive',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  read('scene'),read('flight'),read('glacier'),read('polar'),
  'return {makeRidges,shelfField,glacierHeight,shelfSample,shelfCoverage,floeCoverage,shelfWeight,polarRelief,ease01,packRims,firstShelf,secondShelf}'
].join('\n'))(Carto,Hive);
const {makeRidges,shelfField,glacierHeight,shelfSample,polarRelief,ease01}=model;
const image=model.packRims(polarRelief.texture(makeRidges(),null,shelfField()));
assert.equal(image.length,4*512*512);
// The atlas transition may not cut through a solid shelf, including the
// bilinear footprint of each ice texel on either margin.
const field=shelfField(),step=2.25/512;
for(let i=0;i<field.length;i++)if(field[i]>.05*255){
  const d=step*Math.hypot(i%512-255.5,Math.floor(i/512)-255.5);
  assert.equal(model.shelfWeight(d-Math.SQRT2*step),1);
  assert.equal(model.shelfWeight(d+Math.SQRT2*step),1);
}
function sample(x,y,c){
  const u=x*512-.5,v=y*512-.5,a=Math.floor(u),b=Math.floor(v);
  const at=(i,j)=>image[4*((i&511)+512*(j&511))+c]/255;
  const row=j=>at(a,j)*(1-u+a)+at(a+1,j)*(u-a);
  return row(b)*(1-v+b)+row(b+1)*(v-b);
}
function packedHeight(x,y){
  const h=sample(.5+x/2.25,.5+y/2.25,2);
  const a=sample(1.536*x-1.152*y,1.152*x+1.536*y,0);
  const b=sample(7.04*x-3.84*y,3.84*x+7.04*y,0);
  const c=sample(32*x,32*y,0);
  return h*ease01((h-.05)/.04)*(.18+(.25+.69*ease01((h-.16)/.5))*(.58*a+.34*b+.08*c));
}
// Cross the previous scale thresholds in both directions. Filtering may
// soften either edge, but the 50% contour must stay in the same place.
const scales=[1,95,339,341,2299,2301,6200,26000,1e6];
for(const px of scales){
  assert.equal(model.shelfCoverage(.05,px),.5);
  assert.equal(model.shelfCoverage(0,px),0);
  assert.equal(model.shelfCoverage(.09,px),1);
  for(const delta of [-.01,0,.01]){
    const floe=model.floeCoverage(.435+delta,.435+delta,.435+delta,.65,px);
    if(delta===0)assert(Math.abs(floe-.5)<1e-12);
    else assert.equal(floe>.5,delta>0);
  }
}
let lo=1,hi=0,base=1,narrow=1,wide=0;
for(let i=0;i<3600;i++){
  const t=i*Math.PI/1800,x=Math.cos(t),y=Math.sin(t);
  // Match texelFetch and interpolation at the azimuth seam, as well as
  // the inverse query used by the collision probe and both icy margins.
  const u=t*256/Math.PI,k=Math.floor(u);
  for(const [row,radius,shelf] of [[0,Hive.firstRadius,model.firstShelf],[511,Hive.secondRadius,model.secondShelf]]){
    const texel=j=>{
      const p=4*((j&511)+512*row);
      return (256*image[p+1]+image[p+2])/65536;
    };
    const r=radius(x,y);
    assert(Math.abs(texel(k)+(texel(k+1)-texel(k))*(u-k)-r)<1e-10);
    assert(Math.abs(shelf(r*x,r*y)[2]-1)<1e-10);
  }
  let prev=0;
  for(const r of [.22,.25,123/448,.4,233/448,.57,.62,.745,.75,.9,.99,1,1.1]){
    const world=Hive.chartRadius(x,y,r);
    assert(world>prev&&Math.abs(Hive.chartRadius(x,y,world,true)-r)<1e-10);
    if(r===.22||r>=1)assert.equal(world,r);
    if(r===.745)assert(world>=r&&world<=.855);
    prev=world;
  }
  const h=glacierHeight(x,y);
  lo=Math.min(lo,h);hi=Math.max(hi,h);
  base=Math.min(base,shelfSample(x,y));
  assert(h>.03&&h<1.04,'exposed or clipped base');
  assert(Math.abs(glacierHeight(.9999999*x,.9999999*y)-glacierHeight(1.0000001*x,1.0000001*y))<.001);
  for(const d of [.87,.93,.987,1,1.01,1.064,1.112]){
    const z=glacierHeight(x*d,y*d),mask=shelfSample(x*d,y*d);
    assert(Math.abs(z-packedHeight(x*d,y*d))<1e-8);
    for(const px of scales)assert.equal(model.shelfCoverage(mask,px)>.5,z>0);
  }
  if(i%10)continue;
  const radius=sign=>{
    let d=1;
    while(shelfSample(x*d,y*d)>.095&&Math.abs(1-d)<.110)d+=.001*sign;
    return d;
  };
  const thickness=radius(1)-radius(-1);
  narrow=Math.min(narrow,thickness);wide=Math.max(wide,thickness);
}
assert(base>.14,'ice coverage at d=1 must stay opaque under all fine detail');
assert(wide-narrow>.025);
console.log('OK — 3600 dome contacts and 25200 packed height probes',
  {lo,hi,base,narrow,wide});
