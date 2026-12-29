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
  let area=0,under=0,walls=0,perimeter=0;
  for(let i=0;i<out.length;i+=24){
    const [x,y,z,nx,ny,u,seed,height]=out.subarray(i,i+8);
    assert.equal(height,top);assert(seed>=0&&seed<1);
    const ax=out[i+8]-x,ay=out[i+9]-y,az=out[i+10]-z;
    const bx=out[i+16]-x,by=out[i+17]-y,bz=out[i+18]-z;
    const cross=ax*by-ay*bx;
    if(u<0||nx===0&&ny===0){
      if(z===base){assert.equal(u,0);under-=cross*.5}
      else{
        assert.equal(z,top);assert(cross>0);area+=cross*.5;
        const mask=Math.floor((-u-1)/4096);
        assert(mask>=0&&mask<=7);
        for(let v=0;v<3;v++){
          const d=-out[i+8*v+5]-1-mask*4096;
          if(!(mask&(1<<v))){assert.equal(d,0);continue}
          const a=i+8*((v+1)%3),b=i+8*((v+2)%3);
          const length=Math.hypot(out[b]-out[a],out[b+1]-out[a+1]);
          assert(Math.abs(d-cross*span/length)<.002,'opposite vertex height in metres');
          perimeter+=length;
        }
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
  assert(Math.abs(perimeter-wallLength)<1e-6,'trim follows walls and courtyard edges only');
  assert(Math.abs(walls-wallLength*span)<.0001);
}
validate(mesh([box],1600),.5625,3,0,18,1600);
// The Prague fixture includes coincident 5 m and 19 m walls. A single
// exterior plane prevents visible depth fighting, whichever arrives first.
const low={...box,height:5},high={...box,height:19};
for(const blocks of [[low,high],[high,low]]){
  const both=mesh(blocks,1600);
  let walls=0;
  for(let i=0;i<both.length;i+=24)if(both[i+5]>=0&&(both[i+3]||both[i+4])){
    assert.equal(both[i+7],19);walls++;
  }
  assert.equal(walls,8);
}
// A bucket collision must never turn distinct grid walls into duplicates.
// Preserve sub-grid cuts and upper floors even at the same XY coordinates.
{
  const row=Array.from({length:64},(_,i)=>({height:5,roofShape:'flat',
    rings:[rect(.125+i/128,.25,1/256)]}));
  const copies=row.map(b=>({...b,height:9,rings:[b.rings[0].slice().reverse()]}));
  const cuts=row.map(b=>({...b,rings:[b.rings[0].map(([x,y])=>[x+1/65536,y+1/65536])]}));
  const raised=row.map(b=>({...b,minHeight:12,height:16}));
  const data=mesh([...row,...copies,...cuts,...raised],1600);
  assert.equal(data.length,64*(10+2+10+12)*24);
  let faces=0;
  for(let i=0;i<data.length;i+=24)if(data[i+5]>=0&&(data[i+3]||data[i+4])){
    faces++;
    if(data[i+7]===5)assert(!Number.isInteger(data[i]*8192));
  }
  assert.equal(faces,64*8*3);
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
// The cap uses the two vacant normal components for a single physical
// basis across all its triangles. The opening must not change its axes.
for(const angle of [0,.45,1.58,2.52]){
  const c=Math.cos(angle),s=Math.sin(angle);
  const lot=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
    .map(([u,v])=>[.5+(u*c-v*s)/1000,.5+(v*c+u*s)/1000]);
  const outer=lot(0,0,42,19);
  const [ox,oy]=outer.reduce((a,b)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1]?a:b);
  for(const order of [outer,outer.slice(2).concat(outer.slice(0,2)),outer.slice().reverse()]){
    const cap=mesh([{...box,roofShape:'flat',rings:[order,lot(4,4,9,7)]}],1000);
    let count=0;
    for(let i=0;i<cap.length;i+=8)if(cap[i+5]<0){
      const x=(cap[i]-ox)*1000,y=(cap[i+1]-oy)*1000;
      assert(Math.abs(cap[i+3]-Math.sign(c)*(x*c+y*s))<.0001);
      assert(Math.abs(cap[i+4]-Math.sign(c)*(y*c-x*s))<.0001);
      count++;
    }
    assert.equal(count,24);
  }
}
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
assert(!hasCap([{...drum,roofShape:'flat'},lamp]),'an explicit flat roof overrides an inferred dome');
assert(hasCap([drum,{...lamp,roofShape:'flat'}]),'the flat lantern still identifies the supporting dome');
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
// Vary only the identity. Both warm and cool coverings must occur on
// light and dark facades, with a single material on every roof plane.
{
  const combinations=new Set();
  for(let id=1;id<=64;id++){
    const house={id,rings:[rect(.31,.31,.02)],height:12};
    const pitched=mesh([house],1000),flat=mesh([house],4000);
    const wall=pitched.at(-2),tile=pitched[6];
    assert.equal(flat.at(-2),wall);
    assert(tile<=Math.fround(-5.1)&&tile>=Math.fround(-5.95),'ordinary pitch excludes the steeple tag');
    assert.equal(tile,Math.fround(-5.1-.85*flat[6]));
    for(let i=6;i<6*24;i+=8)assert.equal(pitched[i],tile);
    combinations.add([wall<.5,tile< -5.49].join('/'));
  }
  assert.equal(combinations.size,4);
}
// A measured hip keeps its ridge on the long axis in either winding.
// The roof shares every eave with a wall, including the two short ends.
for(const reverse of [false,true]){
  const ring=[[.3,.3],[.322,.3],[.322,.31],[.3,.31]];
  if(reverse)ring.reverse();
  const house={id:81,rings:[ring],height:12};
  const out=mesh([house],1000);
  assert.equal(out.length,14*24);
  const ridge=new Set();
  let roofArea=0,eave=0;
  for(let i=0;i<out.length;i+=24){
    if(out[i+6]>-5){
      assert.equal(out[i+7],eave);
      assert.equal(out[i+18],eave);
      continue;
    }
    const [x,y,z,nx,ny]=out.subarray(i,i+5);
    eave=z;
    assert(Math.hypot(nx,ny)>0&&Math.hypot(nx,ny)<1);
    const cross=(out[i+8]-x)*(out[i+17]-y)-(out[i+9]-y)*(out[i+16]-x);
    assert(cross>0);roofArea+=cross*.5;
    for(let j=i;j<i+24;j+=8)if(out[j+2]===12){
      assert(Math.abs(out[j+1]-.305)<1e-6);
      ridge.add(out[j]);
    }
  }
  assert.equal(ridge.size,2);
  assert(Math.abs(roofArea-.00022)<1e-8);
  const antenna={id:82,height:15,minHeight:12,rings:[rect(.303,.304,.002)]};
  assert.equal(mesh([house,antenna],1000)[2],12,'do not lower a supporting roof');
  assert.equal(mesh([{...house,roofShape:'gabled'},antenna],1000)[2],12);
  const adjacent={...antenna,rings:[rect(.304,.295,.002)]};
  assert.equal(mesh([house,adjacent],1000)[2],out[2],'a separate building in the same grid cell must not flatten this roof');
  assert.equal(mesh([house,{...antenna,rings:[rect(.304,.31,.002)]}],1000)[2],12,'contact at the eave still needs support');
  const pyramid=mesh([{...house,height:32,roofShape:'pyramidal'}],1000);
  assert.equal(pyramid.length,12*24);
  for(let i=0;i<4;i++)assert.equal(pyramid[i*24+18],32);
  // A 32 m block normally receives a service enclosure. An explicit
  // pitch must win in both windings, including the two vertical gables.
  for(const [roofShape,roofMaterial,covering,lo,hi] of [
    ['gabled','slate',1,.10,.32],['hipped','metal',0,.32,.49],
    ['gabled','roof_tiles',0,.49,.70],['hipped','roof_tiles',1,.70,.95]
  ]){
    const marked=mesh([{...house,height:32,roofShape,roofMaterial,covering}],1000);
    assert.equal(marked.length,14*24);
    const gabled=roofShape==='gabled';
    const faces=gabled?4:6;
    for(let i=0;i<faces*24;i+=8){
      const tone=-marked[i+6]-5;
      assert(tone>=lo&&tone<hi);
      assert.equal(marked[i+6],marked[6]);
      if(marked[i+2]===32){
        assert(Math.abs(marked[i+1]-.305)<1e-6);
        assert.equal(Math.abs(marked[i]-.311)>.01099,gabled,'only gables reach the end walls');
      }
    }
    if(gabled)for(let i=4*24;i<6*24;i+=8)assert(Math.abs(marked[i+6]+3.5)<.51);
  }
  for(const tag of [{roof:'flat'},{roofShape:'flat'},{'roof:shape':'flat'},{roof_shape:'flat'},
    {roofShape:'mansard',roofMaterial:'slate'},{flatFinish:'gravel'}]){
    const marked=mesh([{...house,...tag}],1000);
    assert.equal(marked.length,10*24);
    assert.equal(marked[2],house.height,'explicit roof records take priority');
  }
  // A simplified cap still represents the surveyed roof. Keep its exact
  // finish on both sides of the courtyard without recolouring the walls.
  const yard=rect(.308,.302,.005);
  const court={...house,rings:[ring,yard],roofShape:'gabled',covering:.84};
  const plain=mesh([court],1000);
  for(const [roofMaterial,low,high] of [['slate',5.10,5.32],['roof_tiles',5.49,5.95]]){
    const tag={...court,roofMaterial};
    const marked=mesh([tag],1000);
    const pitch=mesh([{...tag,rings:[ring]}],1000);
    assert(marked[6]>low&&marked[6]<high);
    assert.equal(marked[6],-pitch[6],'same courses on detailed and simplified roofs');
    assert.equal(marked.length,24*24);
    for(let i=0;i<marked.length;i++){
      if(i<8*24&&i%8===6)assert.equal(marked[i],marked[6]);
      else assert.equal(marked[i],plain[i],'only the cap material changes');
    }
    assert.deepEqual(mesh([{...tag,support:true}],1000),mesh([{...court,support:true}],1000));
  }
  const flat=mesh([{...house,roofShape:'flat'}],1000);
  for(const [finish,band] of [['membrane',2],['gravel',3],['metal',4]]){
    const marked=mesh([{...house,roofShape:'flat',flatFinish:finish}],1000);
    for(let i=6;i<48;i+=8)assert.equal(Math.floor(marked[i]),band);
    assert.deepEqual(marked.subarray(48),flat.subarray(48),'wall materials stay independent');
    const hip=mesh([{...house,roofShape:'hipped',flatFinish:finish}],1000);
    for(let i=6;i<6*24;i+=8)assert.equal(Math.floor(-hip[i]),finish==='metal'?5:band+4);
  }
  for(const [height,minHeight] of [[32,0],[57,9.6]]){
    const block=mesh([{...house,parcel:true,height,minHeight}],1000);
    assert.equal(block.length,(minHeight?22:20)*24);
    const slab=block[2];
    assert(slab>minHeight&&slab<height);
    for(let p=48;p<48+10*24;p+=8){
      assert(block[p]>.3&&block[p]<.322&&block[p+1]>.3&&block[p+1]<.31);
      assert(block[p+2]===height||block[p+2]===slab);
      assert(block[p+6]<=-4);
    }
  }
}
// Exercise the packed fixtures and the serialized worker without a model loader.
{
  const lot=[[.32,.42],[.346,.418],[.348,.435],[.323,.437]];
  const tower={rings:[lot],height:65};
  const block=mesh([tower],1000);
  assert.equal(block.length,40*24);
  assert.equal(block[2],62);
  assert(block.every(Number.isFinite));
  const levels=new Set();
  for(let i=48;i<32*24;i+=8){
    const [x,y,z,nx,ny,u,seed]=block.subarray(i,i+7);
    for(let j=0;j<4;j++){
      const a=lot[j],b=lot[(j+1)%4];
      assert((b[0]-a[0])*(y-a[1])>(b[1]-a[1])*(x-a[0]));
    }
    assert(Math.hypot(nx,ny)<=1.00001&&u>=0&&seed<=-3);
    levels.add(Math.round(z*100));
  }
  assert.deepEqual([...levels].sort(),[6200,6392,6464,6500]);
  const flipped=mesh([{...tower,rings:[[...lot].reverse()]}],1000);
  assert.deepEqual(block.slice(48,32*24),flipped.slice(48,32*24));
  assert.equal(mesh([{...tower,roof:'flat'}],1000).length,10*24);
  // A non-planar DEM places interior samples off the plane of a slab
  // triangulated only at its corners. For both roof types and throughout
  // DEM fade-in, only the foundations may follow individual DEM samples.
  for(const height of [32,65]){
    const data=mesh([{...tower,height}],1000),eaves=data[2];
    const elevation=(x,y)=>8*Math.sin(x*193)*Math.cos(y*146);
    const centre=lot.reduce(([u,v],[x,y])=>[u+x/4,v+y/4],[0,0]);
    const offsets=new Set(),base=new Set();
    for(let i=0;i<data.length;i+=8){
      const [x,y,z,,,bay,seed,tag]=data.subarray(i,i+8);
      if(z===0){assert.equal(tag,eaves);base.add(elevation(x,y));continue}
      assert(Number.isInteger(tag)&&tag<0);
      const code=-tag-1,u=(code&4095)/4095,v=(code>>12)/4095;
      assert(Math.abs(u-centre[0])<=.5/4095&&Math.abs(v-centre[1])<=.5/4095);
      offsets.add(elevation(u,v));
      if(seed<=-3)assert(bay>=z&&bay<=height,'equipment face height');
      else assert.equal(z,eaves,'shared eaves and slab');
    }
    assert.equal(base.size,4);
    assert.equal(offsets.size,1,'slab, eaves and all equipment use one DEM sample');
  }
  const parts=Function(source('street-props')+';return [streetCar(),streetLamp()]')();
  for(const {vertices,indices} of parts){
    assert(vertices.every(Number.isFinite)&&indices.every(i=>i*7<vertices.length));
    assert(indices.length<3*512);
  }
  assert(parts[0].vertices.some((v,i,a)=>i%7===6&&v===5&&a[i-4]>1.39));
  const lamp=parts[1].vertices;
  for(const side of [-1,1])assert(lamp.some((v,i)=>i%7===6&&v===8&&lamp[i-6]*side>0&&lamp[i-1]<-.99));
}
// A compact five-sided lot may use an interior peak. Every facet must
// reach the peak from its own wall, regardless of polygon orientation.
for(const reverse of [false,true]){
  const ring=[[.32,.33],[.34,.33],[.34,.34],[.333,.349],[.32,.343]];
  if(reverse)ring.reverse();
  const house={id:83,rings:[ring],height:18};
  const out=mesh([house],1000);
  assert.equal(out.length,15*24);
  const eave=out[2],peak=out.slice(16,19);
  assert(eave>12&&eave<18);
  assert.equal(peak[2],18);
  for(let j=0;j<5;j++){
    const i=24*j,w=24*(5+2*j);
    assert.deepEqual(out.slice(i+16,i+19),peak);
    assert.deepEqual(out.slice(i,i+3),out.slice(w+24+16,w+24+19));
    assert.deepEqual(out.slice(i+8,i+11),out.slice(w+16,w+19));
    assert.equal(out[i+5],0);assert.equal(out[i+13],0);
    assert(out[i+21]>18-eave,'metres up the roof slope');
    const dx=out[i+8]-out[i],dy=out[i+9]-out[i+1];
    assert(dx*(peak[1]-out[i+1])-dy*(peak[0]-out[i])>0);
  }
  const upper={id:84,minHeight:18,height:20,rings:[rect(.328,.338,.003)]};
  assert.equal(mesh([house,upper],1000)[2],18,'elevated parts stay supported');
}
const uShape=[[0,0],[24,0],[24,20],[19,20],[19,6],[5,6],[5,20],[0,20]];
const indented=mesh([{...box,rings:[uShape.map(([x,y])=>[.5+x*.001,.5+y*.001])]}],1000);
assert.equal(indented[2],box.height,'do not bridge a notch with a roof fan');
assert.equal(indented.length,22*24);
for(const roofShape of ['gabled','hipped','pyramidal']){
  const tagged=mesh([{...box,roofShape,rings:[uShape.map(([x,y])=>[.5+x*.001,.5+y*.001])]}],1000);
  assert.equal(tagged[2],box.height,'tags cannot bridge a notch');
}
// An off-centre court has different wing widths. Preserve the opening,
// anchor the eaves and place every continuous ridge between its two walls.
{
  const outline=[[0,0],[24,0],[24,15],[0,15]],inside=[[4,3],[16,3],[16,11],[4,11]];
  const position=([x,y])=>[.5+x/1024,.5+y/1024];
  for(let turn=0;turn<4;turn++)for(let order=0;order<4;order++){
    const ring=(points,flip)=>flip?points.map(position).reverse():points.map(position);
    const home={id:24,height:12,roofMaterial:'roof_tiles',roofShape:'hipped',rings:[
      ring(outline,order&1),ring(inside.slice(turn).concat(inside.slice(0,turn)),order&2)]};
    const out=mesh([home],1024);
    assert.equal(out.length,32*24);
    const ridge=new Set();
    let area=0;
    for(let i=0;i<16*24;i+=24){
      const xy=j=>[(out[i+j]-.5)*1024,(out[i+j+1]-.5)*1024];
      const [x,y]=xy(0),[u,v]=xy(8),[r,s]=xy(16);
      const cross=(u-x)*(s-y)-(v-y)*(r-x);
      assert(cross>0);area+=cross*.5;
      assert(Math.max(x,u,r)<=4||Math.min(x,u,r)>=16||
             Math.max(y,v,s)<=3||Math.min(y,v,s)>=11);
      for(const j of [0,8,16]){
        assert(out[i+j+7]<0&&out[i+j+7]===out[7]);
        assert(out[i+j+5]<64);
        if(out[i+j+2]===12)ridge.add(xy(j).join(','));
        else assert(Math.abs(out[i+j+2]-10.905)<.00001);
      }
    }
    assert.equal(area,264);
    assert.deepEqual([...ridge].sort(),['2,1.5','2,13','20,1.5','20,13']);
    if(!turn&&!order){
      // A slight deviation in a surveyed wall must not restart the
      // seams of a zinc sheet along the diagonal of a single slope.
      const offset=inside.map(([x,y])=>position([x,y+(x===16&&y===3 ? .08 : 0)]));
      const zinc=mesh([{...home,rings:[home.rings[0],offset],roofMaterial:'metal'}],1024);
      assert.equal(zinc.length,out.length);
      for(let i=0;i<16*24;i+=48){
        assert.deepEqual(zinc.slice(i+3,i+5),zinc.slice(i+27,i+29));
        assert.equal(zinc[i+21],zinc[i+45]);
        assert(zinc[i+21]>0&&zinc[i+21]<64);
      }
    }
    if(!turn&&!order)for(const offset of [-.5,.5-24/1024]){
      const rings=home.rings.map(r=>r.map(([x,y])=>[x+offset,y]));
      const edge=mesh([{...home,rings}],1024);
      assert.equal(edge.length,24*24,'no inferred ridge on either tile boundary');
      assert.equal(edge[2],home.height);
      assert(edge[6]>5.49&&edge[6]<5.95);
    }
    const flat=mesh([{...home,roofShape:'flat'}],1024);
    assert.equal(flat.length,24*24);
    assert.equal(flat[6],-out[6]);
    assert.equal(mesh([home,{minHeight:12,height:15,rings:[rect(.501,.501,.001)]}],1024)[2],12);
  }
}
// Row buildings may have several wings. The inner and outer walls
// both stop at the eaves; the shared ridge must not seal the courtyard.
{
  const court=rect(.5,.5,40/1024),yard=rect(.5+10/1024,.5+10/1024,20/1024);
  const next={id:1002,height:14,roofShape:'flat',rings:[rect(.5+40/1024,.5,40/1024)]};
  for(let direction=0;direction<4;direction++){
    const home={id:1001,height:15,roofMaterial:'roof_tiles',rings:[
      direction&1?court.slice().reverse():court,direction&2?yard.slice().reverse():yard]};
    const out=mesh([home,next],1024);
    assert.equal(out.length,42*24);
    const anchor=out[7],ridges=new Set();
    assert(anchor<0);
    let area=0;
    for(let i=0;i<16*24;i+=24){
      const xy=j=>[(out[i+j]-.5)*1024,(out[i+j+1]-.5)*1024,out[i+j+2]];
      const [x,y,z]=xy(0),[u,v,h]=xy(8),[r,s,t]=xy(16);
      const cross=(u-x)*(s-y)-(v-y)*(r-x);
      assert(cross>0);area+=cross*.5;
      const nx=(v-y)*(t-z)-(h-z)*(s-y),ny=(h-z)*(r-x)-(u-x)*(t-z);
      const len=Math.hypot(nx,ny,cross);
      assert(Math.abs(out[i+3]-nx/len)<1e-5&&Math.abs(out[i+4]-ny/len)<1e-5);
      assert(out[i+6]<=-5.50&&out[i+6]>-5.95);
      for(const j of [0,8,16]){
        const [a,b,height]=xy(j);
        assert.equal(out[i+j+7],anchor);
        if(height===15)ridges.add([a,b].join(','));
        else assert(Math.abs(height-11.35)<.00001);
      }
      assert(Math.max(x,u,r)<=10||Math.min(x,u,r)>=30||
             Math.max(y,v,s)<=10||Math.min(y,v,s)>=30,'no triangle crosses the yard');
      if(out[i+5]<64)assert.equal(t,15,'last vertex carries ridge elevation');
    }
    assert.equal(area,1200);
    assert.deepEqual([...ridges].sort(),['35,35','35,5','5,35','5,5']);
    for(let i=16*24;i<32*24;i+=8)if(out[i+2]>0){
      assert.equal(out[i+7],anchor);
      assert(Math.abs(out[i+2]-11.35)<.00001);
    }
    for(const override of [{roofShape:'flat'},{flatFinish:'membrane'},{flatFinish:'gravel'}]){
      const flat=mesh([{...home,...override},next],1024);
      assert.equal(flat.length,34*24);
      assert(flat[5]<0&&flat[2]===home.height);
    }
    const raised={minHeight:15,height:18,rings:[rect(.505,.505,.002)]};
    assert.equal(mesh([home,next,raised],1024)[2],home.height,'preserve the support of an upper part');
  }
  // With only six free triangles the roof alone would displace a
  // distant building. The two hidden party faces pay for the difference.
  const row={height:15,id:1001,rings:[court,yard]};
  const caps=[.481,.49].map(x=>({minHeight:4,height:6,rings:[rect(x,.5,.005).slice(0,3)]}));
  const all=[row,next,...caps,...Array.from({length:6549},(_,i)=>({height:5,id:i,
    parcel:true,roofShape:'flat',rings:[rect(.001+(i%90)*.005,.001+.005*Math.floor(i/90),.004)]}))];
  const visible=[];
  const busy=mesh(all,1024,{x:.51,y:.51},1024,visible);
  assert.equal(visible.length,6550);
  assert(visible.includes(row)&&visible.includes(next));
  assert.equal(busy.length,65536*24);
  assert(busy.every(Number.isFinite));
  let seam=0;
  for(let i=0;i<busy.length;i+=24)if(busy[i+6]===-3.5&&busy[i]===.5+40/1024){
    seam++;
    assert(Math.min(busy[i+2],busy[i+18])>11);
    assert.equal(Math.max(busy[i+2],busy[i+18]),14);
    assert(busy[i+7]<0&&busy[i+23]<0&&busy[i+7]!==busy[i+23]);
  }
  assert.equal(seam,2,'a single blind wall joins both roof anchors');
  // The courtyard stays in the foreground as both elevated details
  // cross the 220 m priority threshold. Match the roof surface itself.
  const seen=[];
  const shifted=mesh(all,1024,{x:.712,y:.51},1024,seen);
  assert(seen.includes(row)&&seen.includes(next)&&shifted.length<=65536*24);
  function slopes(data){
    const xyz=[];
    for(let i=0;i<data.length;i+=8)
      if(data[i+6]<=-5.50&&data[i+6]>-5.95)xyz.push(data[i],data[i+1],data[i+2]);
    return xyz;
  }
  assert.equal(slopes(busy).length,16*9);
  assert.deepEqual(slopes(shifted),slopes(busy),'distant trim must not move the eaves');
  // Twelve triangles remain. The five-sided neighbour costs thirteen:
  // its footprint still identifies the row even though its walls are culled.
  const east=.5+40/1024;
  const neighbour={...next,rings:[[[east,.5],[east,.5+40/1024],[.57,.5+40/1024],
    [.58,.52],[.57,.5]]]};
  const nearby=Array.from({length:6550},(_,i)=>({height:5,id:i,
    parcel:true,roofShape:'flat',rings:[rect(.23+(i%90)*.002,.405+.002*Math.floor(i/90),.0018)]}));
  const kept=[];
  const front=mesh([row,neighbour,...nearby],1024,{x:.32,y:.5},1024,kept);
  assert(kept.includes(row)&&!kept.includes(neighbour));
  assert.equal(front.length,(65500+32)*24,'ridge survives when adjacent building is culled');
  // A low but broad canopy still outranks a small distant building.
  // Leave 16 triangles for the canopy (12) or the building (10).
  const canopy={minHeight:4,height:6,rings:[rect(.7,.5,150/1024)]};
  const filler=[...nearby,...nearby.slice(0,2).map((b,i)=>({...b,rings:[rect(.31,.5+.01*i,.005)]}))];
  const packed=mesh([...filler,canopy,{height:5,rings:[rect(.6,.5,.005)]}],1024,{x:.32,y:.5});
  assert.equal(packed.length,(65520+12)*24,'preserve broad elevated surfaces');
}
// Fill all 2304 detail triangles with possible hips. The smaller tagged
// house goes last in the input, but must take precedence over inference.
{
  const blocks=Array.from({length:576},(_,i)=>({...box,id:i+1,height:12,
    rings:[rect(.01+.04*(i%24),.01+.04*Math.floor(i/24),.024)]}));
  const out=mesh([...blocks,{...box,height:12,roofShape:'gabled',rings:[rect(.97,.97,.008)]}],1000);
  assert.equal(out.length,(577*10+2304)*24);
  assert(out[out.length-14*24+6]<-5,'recorded roof survives the detail limit');
}
const busy=Array(6800).fill(box).concat(small);
const dense=mesh(busy,1500,{x:.01,y:.01});
const visible=[];
const distinct=Array.from({length:6800},(_,i)=>({...box,id:i+1,parcel:true,
  roofShape:'flat',rings:[rect((i%100)*.01,.01+.01*Math.floor(i/100),.008)]}));
const capped=mesh(distinct,1500,{x:.01,y:.01},1500,visible);
assert(visible.length>0&&visible.length<distinct.length);
assert.equal(visible.length*10*24,capped.length);
const bases=[];
mesh([box,{...box,minHeight:5},{...box,height:-3}],1500,undefined,1500,bases);
assert.deepEqual(bases,[box]);
assert(dense.byteLength<=6*1024*1024);
assert(Math.abs(dense[0]-.01)<.005);
const decode=Function(source('city-decode')+';return decodeCity')();
// The Prague column has a 2 m plinth, a collar at 3 m and a shaft
// starting at the same 3 m. The distant street showed through the gap.
const prague=fs.readFileSync(__dirname+'/../terrain/city/14/8848/5550.pbf.gz');
const pragueBuildings=decode(zlib.gunzipSync(prague),14,8848,5550).buildings;
// This Vltava waterfront block is clipped differently on the two sides
// of the tile seam. Both roof halves must lie on one horizontal plane.
{
  const file=fs.readFileSync(__dirname+'/../terrain/city/14/8847/5550.pbf.gz');
  const west=decode(zlib.gunzipSync(file),14,8847,5550).buildings;
  const sample=new Set();
  for(const [index,list] of [west,pragueBuildings].entries()){
    const block=list.find(b=>b.id===745320&&b.rings[0].length>50&&
      b.rings[0].some(([x,y])=>Math.abs(x+index-1)<.01&&Math.abs(y-.4)<.05));
    assert(block);
    const vertices=mesh([block],1569.392);
    assert(vertices.length);
    for(let i=0;i<vertices.length;i+=8){
      const z=vertices[i+2],tag=vertices[i+7];
      if(!z){assert.equal(tag,15);continue}
      assert(tag<0);
      const code=-tag-1;
      assert.equal(index+(code&4095)/4095,1);
      sample.add(code>>12);
    }
  }
  assert.equal(sample.size,1);
  // The west tile loses a deeper wing. The shared cut is unchanged.
  const clipped=(left,right,offset)=>{
    const ring=[[left,.21],[right,.21],[right,.25+offset*.02],[1.005,.25],[.995,.24],[left,.24]];
    const roof=mesh([{height:12,rings:[ring.map(([x,y])=>[x-offset,y])]}],1000);
    return (-1-roof[7])>>12;
  };
  assert.equal(clipped(.976,1.012,0),clipped(.991,1.064,1));
}
// Old Town Hall and Týn have eight-sided roof parts, square collars
// and four or eight secondary pinnacles. Keep the whole group even
// without a street focus and never put apartment windows on a steeple.
const skyline=mesh(pragueBuildings,1569.392);
const facets={};
for(let i=0;i<skyline.length;i+=24){
  if(skyline[i+6]>-5||skyline[i+7]<50)continue;
  const [x,y,z,nx,ny,,,h]=skyline.subarray(i,i+8);
  assert.equal(skyline[i+6],Math.fround(-5.06));
  assert.equal(skyline[i+21],0);
  assert(skyline[i+18]===h&&z<h&&skyline[i+10]===z);
  assert(Math.hypot(nx,ny)<1&&Math.hypot(nx,ny)>.7);
  assert((x-skyline[i+16])*nx+(y-skyline[i+17])*ny>0);
  facets[h]=(facets[h]||0)+1;
}
assert.deepEqual(facets,{52:16,54:16,60:8,65:8,67:32,72:32,80:16});
const clock=pragueBuildings.filter(b=>[4819865742,4819865700,4819865692].includes(b.id));
const clockMesh=mesh(clock,1569.392);
assert(clockMesh.every((v,i)=>i%8!==6||v<=-3));
const loneShaft=mesh(clock.filter(b=>b.id===4819865692),1569.392);
assert(!loneShaft.some((v,i)=>i%8===6&&v<=-5));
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
    if(data[i+5]>=0||data[i+2]!==33)continue;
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
