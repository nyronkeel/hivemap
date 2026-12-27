'use strict';
// Bake a periodic calving texture. The byte is the amount of ice retained
// as the sheet breaks up, from open leads through brash to thick floes.
// Usage: node app/source/ice-pack.cjs > app/terrain/base/pack.png (Node 22+).
const {crc32,deflateSync}=require('node:zlib');
const w=2048,h=1024;
let seed=572940;
function random(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return seed/4294967296;
}
const clamp=v=>Math.min(1,Math.max(0,v));
const lerp=(a,b,t)=>a+t*(b-a);
const smooth=t=>t*t*(3-2*t);
const field=Float32Array.from({length:512*256},()=>random()-.5);
function noise(x,y,scale){
  x/=scale;y/=scale;
  const i=Math.floor(x),j=Math.floor(y),u=smooth(x-i),v=smooth(y-j);
  const a=i&(w/scale-1),b=(i+1)&(w/scale-1);
  const c=512*(j&(h/scale-1)),d=512*((j+1)&(h/scale-1));
  return lerp(lerp(field[c+a],field[c+b],u),lerp(field[d+a],field[d+b],u),v);
}
// Each fracture network has independently spaced nuclei. A single
// convergent boundary has the same width on both sides of the break.
function network(nx,ny){
  const sx=w/nx,sy=h/ny,unit=Math.sqrt(sx*sy);
  const seeds=Array.from({length:ny*nx},()=>({
    x:.04+.92*random(),y:.04+.92*random(),age:random(),pull:random()**3
  }));
  const hit={};
  return (x,y)=>{
    x/=sx;y/=sy;
    const i=Math.floor(x),j=Math.floor(y);
    let first=Infinity,second=Infinity,owner,peer,ax,ay,bx,by;
    for(let b=j-2;b<=j+2;b++)for(let a=i-2;a<=i+2;a++){
      const p=seeds[((b+ny)%ny)*nx+(a+nx)%nx];
      const dx=a+p.x-x,dy=b+p.y-y,r=dx*dx+dy*dy;
      if(r>=second)continue;
      if(r<first){
        second=first;peer=owner;bx=ax;by=ay;
        first=r;owner=p;ax=dx;ay=dy;
      }else{second=r;peer=p;bx=dx;by=dy}
    }
    const dx=ax-bx,dy=ay-by;
    hit.distance=.5*unit*(second-first)/Math.sqrt(dx*dx+dy*dy);
    hit.open=Math.max(owner.pull,peer.pull);
    hit.age=owner.age;
    return hit;
  };
}
const fault=network(11,10),slab=network(38,25),brash=network(133,76);
const bytes=Buffer.alloc((w+1)*h);
for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const drift=noise(x,y,128),wind=noise(y*2,x*.5,64);
  const grit=noise(x,y,4);
  const u=x+34*drift+6*noise(x,y,32)+2*noise(x,y,8)+.94*grit;
  const v=y+26*wind+5*noise(x+304,y,16)+2*noise(x,y+156,4);
  const a=fault(u,v),b=slab(u+5*wind,v),c=brash(u,v+4*drift);
  const fracture=a.distance-(.35+3.45*a.open);
  const split=b.distance-(.30+3*b.open);
  const stress=clamp(.39+1.4*noise(x-206,y,64)+.59*wind+.52*b.open);
  const broken=clamp(1.7*stress-.74+.72*noise(x,y,16)+.65*clamp(1-fracture/16));
  const splinter=c.distance-.25-c.open;
  const edge=Math.min(fracture,split+5*(1-stress),splinter+6*(1-broken));
  const age=lerp(.69*b.age+.31*a.age,c.age,broken);
  const thick=.46+.53*age+.035*noise(x,y,16);
  const lead=Math.min(clamp(.48+.29*fracture),lerp(1,clamp(.52+.39*split),clamp(stress*1.7)),
    lerp(1,clamp(.49+.53*splinter),broken));
  // A raised, chipped lip beside a deep crack, narrow cracks running
  // out into compressed slabs, and smooth snow between break-up zones.
  const lip=.11*clamp(1-Math.abs(edge-2.6)*.67);
  // Only a few pressure belts fail. Fracture tips die in intact snow
  // instead of tracing the entire network of potential plate boundaries.
  const load=.84*drift+.39*wind+.26*noise(x+344,y+198,64)+.09*(a.open-.42);
  const rupture=smooth(clamp((load-.012)/.195));
  const firn=.67+.16*wind+.09*noise(x,y,32)+.022*grit;
  const sheared=thick*lead+lip-.17*clamp(1-Math.abs(split)*.72)*(1-stress);
  const ice=lerp(firn,sheared,rupture);
  bytes[y*(w+1)+x+1]=Math.round(255*clamp(ice));
}
function chunk(type,payload){
  const block=Buffer.alloc(12+payload.length);
  block.writeUInt32BE(payload.length);block.write(type,4);payload.copy(block,8);
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4);
  return block;
}
const header=Buffer.alloc(13);
header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;
process.stdout.write(Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
  chunk('IHDR',header),chunk('IDAT',deflateSync(bytes)),chunk('IEND',Buffer.alloc(0))]));
