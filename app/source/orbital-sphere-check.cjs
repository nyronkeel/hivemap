'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const Hive=require('../hive.js'),Carto=require('../projection.js');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const {defaults,makeCellSkies,updateCellSkies,flatTerminator,twilightWidth}=Function('Hive','Carto',[
  'const OUTER_RATIO=Carto.OUTER_RATIO,innerWidth=800,innerHeight=600;',
  ...['scene','flight','shells','cell-sky'].map(read),
  'const defaults='+read('app').match(/const defaults\s*=\s*(\{[\s\S]*?\n\});/)[1],
  'return {defaults,makeCellSkies,updateCellSkies,flatTerminator,twilightWidth}'
].join('\n'))(Hive,Carto);
const state=makeCellSkies(),bodies=state.systems.flatMap(s=>s.bodies);
const v={zoom:1,a:0,s:1,c:0,flight:{ratio:123/448,ex:0,ey:0,D:7,z:0}};
const midnight=Date.UTC(2026,11,27);
function run(ms,lon,opts={}){
  const o={...defaults,hiveFade:1,solidBodies:true,stars:0,simTime:midnight+ms,...opts};
  updateCellSkies(state,v,o,{sun:{lon,lat:3},moon:{lon,lat:23},phase:.3});
  assert.equal(state.count,bodies.length);
  return state.points.slice(0,8*state.count);
}
const near=(x,y)=>assert(Math.abs(x-y)<1e-5,x+' vs '+y);
const a=run(-1,-179.999996),b=run(1,179.999996);
// Crossing midnight and the longitude seam must not jump the body or
// the bright side of the moon, even in counter-rotating systems.
for(const [i,body] of bodies.entries()){
  const p=8*i,l=16*body.zone.index+4*body.slot;
  for(let j=0;j<3;j++)near(a[p+j],b[p+j]);
  near(b[p],state.lamps[l]);near(b[p+1],state.lamps[l+1]);
  near(b[p+2],body.zone.cell.water+state.lamps[l+2]);
  near(b[p+5],1);
  if(body.kind){
    for(let j=6;j<8;j++){
      near(Math.cos(a[p+j]),Math.cos(b[p+j]));
      near(Math.sin(a[p+j]),Math.sin(b[p+j]));
    }
  }
}
const tomorrow=run(86400001,179.999996);
const advances=bodies.map((_,i)=>{
  const j=8*i;
  return Math.hypot(tomorrow[j]-b[j],tomorrow[j+1]-b[j+1]);
});
assert(advances.every(d=>d>0));
assert(new Set(bodies.map(x=>x.speed+x.drift)).size>bodies.length/2);
assert.deepEqual(run(1,179.999996),b,'scrubbing restores every body');
const full=run(0,15,{autoPhase:false,phase:50}),bright=state.lamps.slice();
const dark=run(0,15,{autoPhase:false,phase:0});
for(const [i,body] of bodies.entries()){
  const l=16*body.zone.index+4*body.slot+3;
  if(!body.kind){near(state.lamps[l],bright[l]);continue}
  near(full[8*i+6],Math.PI);near(dark[8*i+6],0);
  assert(state.lamps[l]<bright[l],'phase also affects local illumination');
}
// Culling spheres must never cull the lights of the rock shelf copies.
for(const zoom of [.067,.319,.32,.5]){
  const o={...defaults,hive:true,hiveFade:1,solidBodies:true,stars:0,simTime:midnight};
  const sky={sun:{lon:15,lat:3},moon:{lon:15,lat:23},phase:.3};
  updateCellSkies(state,{...v,zoom},o,sky);
  const reference=state.lamps.slice();
  const version=state.generation;
  assert(reference.every(Number.isFinite));
  assert(reference[35]>0&&reference[43]>0);
  updateCellSkies(state,{...v,zoom},o,sky,()=>false);
  assert.deepEqual(state.lamps,reference);
  assert.equal(state.generation,version,'culling does not require another light upload');
  assert.equal(state.count,0);
  updateCellSkies(state,{...v,zoom,a:.6},o,sky);
  assert.equal(state.generation,version);
  assert.deepEqual(state.lamps,reference);
  updateCellSkies(state,v,{...o,shellHeight:o.shellHeight+1},sky);
  assert.notDeepEqual(state.lamps,reference,'dome height affects light positions');
  updateCellSkies(state,v,{...o,simTime:midnight+86400000},sky);
  assert.notDeepEqual(state.lamps,reference,'fractional motion follows the UTC day');
}
// Compare the projected boundary in Canvas to the spherical horizon
// independently, including sources on either side of the equator.
function gradient(sample){
  return {sample,addColorStop(t,c){if(!t)this.reverse=c==='transparent'}};
}
const ctx={
  createLinearGradient(x,y,a,b){
    return gradient((u,v)=>((u-x)*(a-x)+(v-y)*(b-y))/((a-x)**2+(b-y)**2));
  },
  createRadialGradient(x,y,r,a,b,s){
    near(x,a);near(y,b);
    return gradient((u,v)=>(Math.hypot(u-x,v-y)-r)/(s-r));
  }
};
function checkHorizon(x,y,cx,cy,k){
  const mask=flatTerminator(ctx,x,y,cx,cy,k,.77);
  const sx=(x-cx)*k,sy=(y-cy)*k,ss=sx*sx+sy*sy;
  for(let n=0;n<64;n++){
    const a=n*Math.PI/32,u=1.35*Math.cos(a),v=1.35*Math.sin(a),q=u*u+v*v;
    const elevation=(4*(sx*u+sy*v)+(1-ss)*(1-q))/((1+ss)*(1+q));
    const t=mask.sample(cx+u/k,cy+v/k);
    const daylight=mask.reverse?1-t:t;
    if(Math.abs(elevation)>.001)assert.equal(daylight>.5,elevation>0);
    if(elevation>2*twilightWidth)assert(daylight>1);
    if(elevation< -2*twilightWidth)assert(daylight<0);
  }
}
for(const z of state.zones)for(const slot of [0,4]){
  const j=z.index*16+slot;
  if(state.lamps[j+3])checkHorizon(state.lamps[j],state.lamps[j+1],z.cx,z.cy,Math.abs(state.meta[z.index*4+3]));
}
for(const x of [-1.01,-1,-.99,.99,1,1.01])checkHorizon(x,0,0,0,1);
run(0,15,{shading:false});assert.equal(state.strength,0);
console.log('Orbital continuity, illumination and horizon OK',bodies.length);
