'use strict';
// The rendering and the collision camera must agree on both sides of d=1.
const fs=require('node:fs'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const Carto=require('../projection.js');
const Hive=require('../hive.js');
const model=Function('Carto','Hive',[
  'const OUTER_RATIO=Carto.OUTER_RATIO;',
  read('scene'),read('flight'),read('glacier'),read('polar'),
  'return {makeRidges,shelfField,glacierHeight,shelfSample,shelfCoverage,floeCoverage,shelfWeight,shelfLightBlend,polarRelief,ease01,packRims,firstShelf,secondShelf,glacierGLSL}'
].join('\n'))(Carto,Hive);
const {makeRidges,shelfField,glacierHeight,shelfSample,polarRelief,ease01}=model;
// Both Canvas boundaries must contain a gradual handover, including
// the formerly hard clip between the home sky and the next belt.
{
  const layer=n=>({
    createImageData:()=>({data:new Uint8ClampedArray(n*n*4)}),
    putImageData(img){this.alpha=img.data}
  });
  const sky=read('cell-sky');
  const makeMasks=Function('Hive','layer','ease01','shelfLightBlend',
    sky.slice(sky.indexOf('function flatShelfMasks('),sky.indexOf('function flatZoneLight('))+
    ';return flatShelfMasks')(Hive,layer,ease01,model.shelfLightBlend);
  const {masks,scale,half}=makeMasks(Hive.cells[0].edge);
  const n=Math.round(2*half*scale);
  for(let i=0;i<64;i++){
    const a=2*Math.PI*i/64,x=Math.cos(a),y=Math.sin(a);
    for(const [radius,mask] of [[Hive.firstRadius,masks[1]],[Hive.secondRadius,masks[0]]]){
      const r=radius(x,y);
      const alpha=d=>mask.alpha[4*(Math.floor((half+(r+d)*y)*scale)*n+Math.floor((half+(r+d)*x)*scale))+3];
      assert(alpha(-.05)===0&&alpha(0)>0&&alpha(0)<255&&alpha(.05)===255);
    }
  }
}
// The shared R8 asset has one unfiltered scanline per row. Check the
// actual shipped bytes so an opaque or empty replacement fails here.
const png=fs.readFileSync(__dirname+'/../terrain/base/pack.png');
assert.equal(png.readUInt32BE(16),2048);
assert.equal(png.readUInt32BE(20),1024);
assert.equal(png.readUInt16BE(24),0x0800);
const pixels=require('node:zlib').inflateSync(png.subarray(41,41+png.readUInt32BE(33)));
assert.equal(pixels.length,2049*1024);
const fractures=new Uint16Array(32*16);
let leads=0,slabs=0,cracked=0;
for(let y=0;y<1024;y++){
  assert.equal(pixels[y*2049],0);
  for(let x=1;x<=2048;x++){
    const value=pixels[y*2049+x];
    if(value<45)leads++;
    if(value>175)slabs++;
    // The material starts showing fissures below 0.47. Count untouched
    // 64 x 64 patches as well as coverage, so thin cracks everywhere fail.
    if(value<120){fractures[(y>>6)*32+((x-1)>>6)]++;cracked++}
  }
}
assert(leads>30000&&slabs>400000);
const intact=fractures.filter(n=>!n).length;
assert(intact>160&&cracked<.09*2048*1024,'fractures must remain local');
assert(fractures.some(n=>n>800),'missing pressure zones');
const image=model.packRims(polarRelief.texture(makeRidges(),null,shelfField()));
assert.equal(image.length,4*512*512);
// The atlas transition may not cut through a solid shelf, including the
// bilinear footprint of each ice texel on either margin.
const field=shelfField(),step=2.25/512;
const pad=Math.SQRT2*step;
for(let i=0;i<field.length;i++)if(field[i]){
  const d=step*Math.hypot(i%512-255.5,Math.floor(i/512)-255.5);
  // A solid texel must never be clipped by either height projection.
  if(field[i]>51){
    assert.equal(model.shelfWeight(d-pad),1);
    assert.equal(model.shelfWeight(d+pad),1);
  }
  // Even the thickest possible floe must be clear of both culling radii.
  if(model.floeCoverage(field[i]/255,1,1)>0){
    assert(d-pad>.845&&d+pad<1.112,'clipped floating ice at '+d);
  }
}
function sample(x,y,c){
  const u=x*512-.5,v=y*512-.5,a=Math.floor(u),b=Math.floor(v);
  const at=(i,j)=>image[4*((i&511)+512*(j&511))+c]/255;
  const row=j=>at(a,j)*(1-u+a)+at(a+1,j)*(u-a);
  return row(b)*(1-v+b)+row(b+1)*(v-b);
}
// Compare the actual shader equations against Canvas at every byte
// across flat, fully broken and densely packed ice at several scales.
const transfers=model.glacierGLSL.match(/float (?:shelfCoverage|floeCoverage|glacierFringe)\([^}]+}/g).join('\n')
  .replace(/float (\w+)\(/g,'function $1(')
  .replace(/float (\w+)\s*=/g,'const $1=').replace(/float /g,'');
const shader=Function('clamp','min','smoothstep','shelfEdge',
  transfers+';return {shelfCoverage,floeCoverage,glacierFringe}')(
    (x,a,b)=>Math.max(a,Math.min(x,b)),Math.min,(a,b,x)=>ease01((x-a)/(b-a)),.2);
for(const g of [0,.5,1])for(const s of [-.5,0,.5]){
  const fringe=shader.glacierFringe;
  assert.equal(fringe(0,g,s),0);
  assert.equal(fringe(1,g,s),1);
  for(let i=1;i<=32;i++)assert(fringe(i/32,g,s)>fringe((i-1)/32,g,s));
}
function packedHeight(x,y){
  const h=Math.max(0,(sample(.5+x/2.25,.5+y/2.25,2)-.2)*1.25);
  const a=sample(1.536*x-1.152*y,1.152*x+1.536*y,0);
  const b=sample(7.04*x-3.84*y,3.84*x+7.04*y,0);
  const c=sample(32*x,32*y,0);
  const fine=.58*a+.34*b+.08*c;
  return h*(.27+.04*fine+ease01((h-.15)/.36)*(.79*fine-.09));
}
// Cross the previous scale thresholds in both directions. Filtering may
// soften either edge, but the 50% contour must stay in the same place.
const scales=[1,95,339,341,2299,2301,6200,26000,1e6];
for(const px of scales){
  assert.equal(model.shelfCoverage(.2,px),.5);
  assert.equal(model.shelfCoverage(0,px),0);
  assert.equal(model.shelfCoverage(.25,px),1);
  assert.equal(model.floeCoverage(.14,0,px),0);
  assert.equal(model.floeCoverage(.14,1,px),1);
  for(let i=0;i<=255;i++){
    const h=i/255;
    assert(Math.abs(model.shelfCoverage(h,px)-shader.shelfCoverage(h,px))<1e-8);
    for(const plate of [0,.2,.6,1]){
      const floe=model.floeCoverage(h,plate,px);
      assert(Math.abs(floe-shader.floeCoverage(h,plate,px))<1e-8);
      assert.equal(floe>.5,h+.17*plate>.235);
    }
  }
}
let lo=1,hi=0,base=1,narrow=1,wide=0,detached=0,flat=0,steep=0;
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
    while(shelfSample(x*d,y*d)>.24&&Math.abs(1-d)<.110)d+=.001*sign;
    return d;
  };
  const thickness=radius(1)-radius(-1);
  narrow=Math.min(narrow,thickness);wide=Math.max(wide,thickness);
  for(const sign of [-1,1]){
    let water=false;
    for(let k=0;k<110;k++){
      const d=1+k*.001*sign,u=x*d,v=y*d;
      const i=Math.floor((.78*u-.32*v)*2048)&2047,j=Math.floor((.64*u+1.56*v)*1024)&1023;
      const h=shelfSample(u,v),plate=pixels[j*2049+i+1]/255;
      if(h>.31){
        const slope=Math.abs(glacierHeight(u+.001,v)-glacierHeight(u-.001,v))/.002;
        if(slope<1)flat++;
        if(slope>28)steep++;
      }
      if(h>.2)continue;
      const ice=model.floeCoverage(h,plate,4000);
      if(ice===0)water=true;
      if(water&&ice===1){detached++;water=false}
    }
  }
}
assert(base>.3,'ice coverage at d=1 must stay opaque under all fine detail');
assert(wide-narrow>.025);
assert(detached>100&&flat>500&&steep>500,JSON.stringify({detached,flat,steep}));
console.log('OK — 3600 dome contacts and 25200 packed height probes',
  {lo,hi,base,narrow,wide,detached,flat,steep,intact,cracked});
