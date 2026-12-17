'use strict';
// Run with node source/city-mesh-check.cjs. Includes one packed OpenFreeMap tile.
const assert=require('node:assert/strict'),fs=require('node:fs'),zlib=require('node:zlib');
const source=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const meshFn=Function(source('city-mesh')+';return cityMesh')();
const mesh=Function('return ('+meshFn.toString()+')')(); // standalone worker
const rect=(x,y,n)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n]];
const box={rings:[rect(.125,.125,.75)],height:18,id:7};
const hole=rect(.375,.375,.25);
function validate(out,roofArea,wallLength,base,top,span){
  assert(out instanceof Float32Array);assert.equal(out.length%24,0);
  let area=0,under=0,walls=0;
  for(let i=0;i<out.length;i+=24){
    const [x,y,z,nx,ny,u,seed,height]=out.subarray(i,i+8);
    assert.equal(height,top);assert(seed>=0&&seed<1);
    const ax=out[i+8]-x,ay=out[i+9]-y,az=out[i+10]-z;
    const bx=out[i+16]-x,by=out[i+17]-y,bz=out[i+18]-z;
    const cross=ax*by-ay*bx;
    if(nx===0&&ny===0){
      assert.equal(u,0);
      if(z===base)under-=cross*.5;
      else{
        assert.equal(z,top);assert(cross>0);area+=cross*.5;
        if(roofArea===.5){
          const inside=v=>v>.375&&v<.625;
          assert(!(inside(x+(ax+bx)/3)&&inside(y+(ay+by)/3)));
        }
      }
    }else{
      assert(Math.abs(Math.hypot(nx,ny)-1)<1e-6);
      assert((ay*bz-az*by)*nx+(az*bx-ax*bz)*ny>0);
      assert(cross===0);
      assert.equal(z,base);
      if(out[i+10]===base){
        const width=Math.hypot(ax,ay)*span;
        assert(Math.abs(out[i+13]-width)<.00001);
        walls+=width;
        if(roofArea===.5){
          const side=(x+ax*.5-.5)*nx+(y+ay*.5-.5)*ny;
          assert.equal(Math.sign(side),width===span*.25?-1:1);
        }
      }
    }
  }
  assert(Math.abs(under-(base>0?roofArea:0))<1e-7);
  assert(Math.abs(area-roofArea)<1e-7);
  assert(Math.abs(walls-wallLength*span)<.0001);
}
validate(mesh([box],1600),.5625,3,0,18,1600);
// The Prague fixture includes coincident 5 m and 19 m walls. A single
// exterior plane prevents visible depth fighting, whichever arrives first.
const low={...box,height:5},high={...box,height:19};
for(const blocks of [[low,high],[high,low]]){
  const both=mesh(blocks,1600);
  let walls=0;
  for(let i=0;i<both.length;i+=24)if(both[i+3]||both[i+4]){
    assert.equal(both[i+7],19);walls++;
  }
  assert.equal(walls,8);
}
for(const part of [{...box,height:2},{...box,height:14,minHeight:13},
  {...box,rings:[rect(.5,.5,.001)]}]){
  assert(mesh([part],1600)[6]<=-3,'plinths, caps and columns must use unglazed materials');
}
for(const flip of [true,false])for(const innerFlip of [true,false]){
  const outer=box.rings[0].slice(),inner=hole.slice();
  if(flip)outer.reverse();if(innerFlip)inner.reverse();
  outer.push(outer[3],outer[0]);inner.push(inner[0]);
  validate(mesh([{...box,rings:[outer,inner],minHeight:4}],800),.5,4,4,18,800);
}
const elbow=[[0,0],[.5,0],[.5,.25],[.25,.25],[.25,.5],[0,.5]];
validate(mesh([{...box,rings:[elbow]}],1000),.1875,2,0,18,1000);
// A round outline is insufficient on its own. Only a smaller, co-axial
// rooftop lantern justifies an inferred dome. Heights are in metres.
function polygon(n,r,x=.5){
  return Array.from({length:n},(_,i)=>{
    const a=2*Math.PI*i/n;
    return [x+r*Math.cos(a)/1000,.5+r*Math.sin(a)/1000];
  });
}
const drum={height:60,minHeight:31,rings:[polygon(16,14)],color:'#ccc'};
const lamp={height:67,minHeight:59,rings:[polygon(8,5)]};
function hasCap(parts){
  return mesh(parts,1000).some((v,i)=>i%8===6&&v<-2);
}
assert(!hasCap([drum]));
assert(!hasCap([drum,{...lamp,minHeight:0}]));
assert(!hasCap([drum,{...lamp,rings:[polygon(8,5,.505)]}]));
assert(!hasCap([drum,{...lamp,minHeight:45}]));
assert(!hasCap([drum,{...lamp,minHeight:63}]));
assert(!hasCap([{...drum,rings:[...drum.rings,polygon(8,7)]},lamp]));
assert(!hasCap([{...drum,rings:[rect(.486,.486,.028)]},lamp]));
for(const n of [8,16])for(const reverse of [false,true]){
  const ring=polygon(n,14);
  if(reverse)ring.reverse();
  ring.push(ring[0]);
  const body={...drum,rings:[ring],color:n===8?'':drum.color};
  const out=mesh([lamp,body],1000);
  assert(out.every(Number.isFinite));
  let area=0,under=0,count=0,wallTop=0;
  const levels=new Set();
  for(let i=0;i<out.length;i+=24){
    const [x,y,z,,,,seed,height]=out.subarray(i,i+8);
    assert(seed< -1&&seed> -3);
    if(height===lamp.height){assert(seed> -2);continue}
    assert.equal(height,drum.height);
    const cross=(out[i+8]-x)*(out[i+17]-y)-(out[i+9]-y)*(out[i+16]-x);
    for(let p=i;p<i+24;p+=8){
      const [a,b,h,nx,ny]=out.subarray(p,p+5);
      assert(h>=drum.minHeight&&h<=height);
      if(seed> -2){wallTop=Math.max(wallTop,h);continue}
      assert(Math.hypot(nx,ny)<=1.000001);
      if(h===height)assert.deepEqual([a,b,nx,ny],[.5,.5,0,0]);
      else assert((a-.5)*nx+(b-.5)*ny>0);
      levels.add(h);
    }
    if(seed< -2){
      assert.equal(seed< -2.5,n===8);
      assert(cross>0);
      area+=cross;count++;
    }else if(cross!==0){
      assert.equal(z,drum.minHeight);
      assert(cross<0);
      under-=cross;
    }
  }
  assert.equal(count,11*n);
  assert.equal(levels.size,7);
  assert.equal(Math.max(...levels),60);
  assert.equal(Math.min(...levels),wallTop);
  assert(Math.abs(under-area)<1e-10);
}
assert.equal(mesh([null,{}],1500).length,0);
for(const bad of [{height:0},{minHeight:22},{rings:[rect(1.13,0,.5)]},
    {rings:[rect(.1,NaN,.3)]},{rings:[[]]},{rings:[[[0,0],[0,0],[0,0]]]}]){
  assert.equal(mesh([{...box,...bad}],1500).length,0);
}
const small={...box,rings:[rect(.01,.01,.004)]};
assert.notEqual(mesh([small],1200)[6],mesh([box],1200)[6]);
const busy=Array(6800).fill(box).concat(small);
const dense=mesh(busy,1500,{x:.01,y:.01});
assert(dense.byteLength<=6*1024*1024);
assert(Math.abs(dense[0]-.01)<.005);
const decode=Function(source('city-decode')+';return decodeCity')();
// The Prague column has a 2 m plinth, a collar at 3 m and a shaft
// starting at the same 3 m. The distant street showed through the gap.
const prague=fs.readFileSync(__dirname+'/../terrain/city/14/8848/5550.pbf.gz');
const pragueBuildings=decode(zlib.gunzipSync(prague),14,8848,5550).buildings;
// The clock tower's 41–44 m cornice overhangs its hidden ground outline.
const tower=pragueBuildings.filter(b=>b.id===3913549252&&b.support);
assert.equal(tower.length,1);
assert.equal(tower[0].height,pragueBuildings.find(b=>b.id===4819865742).minHeight);
const z=mesh(tower,1569.392).filter((_,i)=>i%8===2);
assert.equal(Math.min(...z),0);
assert.equal(Math.max(...z),41);
const monument=pragueBuildings.filter(b=>[8150416212,8150416202,4793038500].includes(b.id)&&b.rings[0][0][0]>.32);
assert.equal(monument.length,3);
function shaftBase(parts){
  const out=mesh(parts,1569.392);
  let base=Infinity;
  for(let i=0;i<out.length;i+=8){
    assert(out[i+6]<=-3);
    if(out[i+7]===6)base=Math.min(base,out[i+2]);
  }
  return base;
}
assert.equal(shaftBase(monument),2);
assert.equal(shaftBase(monument.filter(b=>b.height!==4)),3);
assert.equal(shaftBase(monument.filter(b=>b.height!==2)),3);
const fixture=fs.readFileSync(__dirname+'/../terrain/city/14/9581/5524.pbf.gz');
const {buildings}=decode(zlib.gunzipSync(fixture),14,9581,5524);
const data=mesh(buildings,1557);
// The Kyiv clock tower starts at 32 m on an off-centre part of the 33 m
// roof. Check the actual roof triangles at the base of its shaft.
const shaft=buildings.find(b=>b.id===6615093742);
assert.equal(buildings.filter(b=>b.id===2607945442&&b.height===33).length,1);
assert.equal(shaft.minHeight,32);
assert(shaft.rings[0].every(([x,y])=>{
  for(let i=0;i<data.length;i+=24){
    if(data[i+3]||data[i+4]||data[i+2]!==33)continue;
    if([0,8,16].every(j=>{
      const a=i+j,b=i+(j+8)%24;
      return (data[b]-data[a])*(y-data[a+1])>=(data[b+1]-data[a+1])*(x-data[a]);
    }))return true;
  }
  return false;
}),'Kyiv clock tower must sit on the roof of the main building');
assert(data.length>24000&&data.every(Number.isFinite));
assert(data.byteLength<=6*1024*1024);
console.log('OK — city mesh, domes, courtyards, overhangs, winding, budget, focus, Kyiv '+data.length/24+' triangles');
