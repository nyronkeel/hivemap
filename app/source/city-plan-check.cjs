'use strict';
// The same serialized block and mesh generators as the offline worker.
const assert=require('node:assert/strict'),fs=require('node:fs');
const source=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const {cityPlan:plan,finish,blurFootprint,compose,regionalWater,inRing}=Function('inlandContours',
  source('city-worker').replace('self.onmessage=',
    'return {cityPlan,finish,blurFootprint,compose,regionalWater,inRing};self.onmessage=')+
  ';return cityWorker()')(encoded=>geo.inlandContours(encoded));
for(const size of [512,640,768,1024]){
  const pixels=new Uint8ClampedArray(size*size*4).fill(128),holes=new Uint16Array(16);
  pixels[3]=0;
  pixels[4*(size*(size/2)+size/2-1)+3]=127;
  pixels[pixels.length-1]=1;
  finish(pixels,1600,size,14,1,1,holes);
  assert.deepEqual([...holes],[1,0,0,0,0,0,0,0,128,0,0,0,0,0,0,32768]);
  const n=size>>1,w=n+4;
  function shade(x,y){
    const mask=new Uint8ClampedArray(w*w*4),out=new Uint8Array(n*n);
    for(let i=0;i<w;i++)for(let j=0;j<w;j++){
      const u=x+i-2,v=y+j-2;
      if(u+v>n-3&&u-v<2*n)mask[4*(j*w+i)+3]=255;
    }
    blurFootprint(mask,out,n,1600);
    return out;
  }
  const a=shade(0,0),east=shade(n-1,0),south=shade(0,n-1);
  for(let i=0;i<n;i++){
    assert.equal(a[i*n+n-1],east[i*n]);
    assert.equal(a[(n-1)*n+i],south[i]);
  }
  assert.equal(a[0],0);assert.equal(a[n*n-1],255);
  assert(a[n-4]>0&&a[n-4]<a[n-3]&&a[n-3]<a[n-2]);
}
const mesh=Function(source('city-mesh')+';return cityMesh')();
const towns=[{lat:35,lon:179.999,population:2400000}];
let queries=0;
const geo=Function('globalThis','CityCatalog',source('cities')+';return CityGeo')({
  CITY_PACKS:['14/120/545','12/30/136','12/0/9999','../14/1/1','14/1/0.png']
},{near(){queries++;return towns}});
assert.equal(geo.seeds.size,54);
assert(geo.seeds.has('14/120/545'));
const [x,y]=geo.tile(35,179.999).map(Math.floor);
// Reload either side of the date line from both unwrapped 3x3 windows.
// The same XYZ tile must reproduce its paint and every tree attribute.
function forestTile(column){
  const size=64,pixels=new Uint8ClampedArray(size*size*4);
  for(let i=0;i<pixels.length;i+=4)pixels.set([66,102,71,255],i);
  const trees=finish(pixels,160,size,14,column,y);
  assert(trees.length>0);
  return {pixels,trees};
}
const westForest=forestTile(x),eastForest=forestTile(0);
assert.deepEqual(forestTile(-1),westForest);
assert.deepEqual(forestTile(x+1),eastForest);
assert.notDeepEqual(westForest.pixels,eastForest.pixels);
assert.notDeepEqual(westForest.trees,eastForest.trees);
const districts=geo.regions(x,y);
assert.equal(districts.length,1);
assert(geo.bundled(35,179.999));assert.equal(queries,1);
assert(geo.bundled(35,-179.999));
const a=plan(x,y,districts),east=plan(0,y,geo.regions(0,y));
assert(a.roads.length>200&&a.buildings.length>300);
assert(a.roads.some(b=>b.kind==='primary')&&a.roads.some(b=>b.kind==='minor'));
const repeat=plan(x,y,districts);
for(const key of ['roads','areas','buildings']){
  assert.equal(a[key].length,repeat[key].length);
  a[key].forEach((item,i)=>assert.deepEqual(item,repeat[key][i]));
}
assert(a.areas.some(b=>b.kind==='park'));
const residential=plan(x,y,districts.map(p=>({...p,population:30000})));
for(const kind of ['lawn','garden','walk'])assert(residential.areas.some(b=>b.kind===kind),kind);
const bases=new Map(residential.buildings.filter(b=>!b.minHeight).map(b=>[b.id,b]));
for(const {kind,owner,rings} of residential.areas)if(kind==='walk'){
  const lot=bases.get(owner);
  assert(lot&&rings.length===2);
  const [approach,paving]=rings;
  assert(approach.length===4&&paving.length===4);
  const [a,b,c]=lot.rings[0];
  assert(paving[0][0]<a[0]&&paving[0][1]<a[1]);
  assert(paving[2][0]>c[0]&&paving[2][1]>c[1]);
  assert(b[0]>a[0]);
}
assert(a.buildings.some(b=>b.minHeight>0));
assert.equal(plan(x,y,districts,new Uint8Array(169)).buildings.length,0);
const dry=new Uint8Array(169);
for(let i=0;i<dry.length;i++)dry[i]=Number(i%13>6);
const coast=plan(x,y,districts,dry);
assert(coast.buildings.length>0&&coast.buildings.length<a.buildings.length);
assert(coast.roads.every(b=>b.path.every(([u])=>u>.49)));
const eastLots=new Map(east.buildings.map(b=>[b.id,b]));
const metres=row=>40075016.69/(16384*Math.cosh(Math.PI*(1-2*(row+.5)/16384)));
let shared=0;
for(const b of a.buildings){
  if(!b.rings[0].some(([u])=>u>=1)||!b.rings[0].some(([u])=>u<1))continue;
  const other=eastLots.get(b.id);
  assert(other);assert.equal(other.height,b.height);
  assert.equal(other.covering,b.covering);
  assert.equal(other.form,b.form);
  // Both workers build the same unclipped roof before the GPU cuts it
  // at the date line. Neither the local origin nor focus may alter its tint.
  const westMesh=mesh([b],metres(y),{x:.98,y:.5},metres(y+1));
  const eastMesh=mesh([other],metres(y),{x:.02,y:.5},metres(y+1));
  assert.equal(westMesh.length,eastMesh.length);
  for(let k=6;k<westMesh.length;k+=8)assert.equal(westMesh[k],eastMesh[k]);
  b.rings[0].forEach(([u,v],i)=>{
    const [s,t]=other.rings[0][i];
    assert(Math.abs(u-1-s)<1e-10&&Math.abs(v-t)<1e-10);
  });
  shared++;
}
assert(shared>0);
const vertices=mesh(a.buildings,metres(y),{x:.5,y:.5},metres(y+1));
assert(vertices.every(Number.isFinite));
assert.equal(vertices.length%(3*8),0);
assert(vertices.length>24*1000&&vertices.length<=24*65536);
// Put real generated styles on equal square lots so either ridge direction
// is possible. Compare every buffered copy before fragment clipping.
const shapes=new Set();
for(const b of a.buildings){
  if(!b.gable&&b.roofShape!=='flat')continue;
  assert(b.covering>=0&&b.covering<1&&b.form>=0&&b.form<1);
  const turned=b.form>.5,hip=2*b.form%1<.43;
  const shape=b.gable?Number(turned)+2*Number(hip):4;
  if(shapes.has(shape))continue;
  shapes.add(shape);
  for(const [east,south] of [[1,0],[0,1],[1,1]]){
    let ref;
    for(let i=0;i<=east;i++)for(let j=0;j<=south;j++){
      const u=east?1-i:.5,v=south?1-j:.5,d=1/128;
      const house={...b,rings:[[[u-d,v-d],[u+d,v-d],[u+d,v+d],[u-d,v+d]]]};
      const span=metres(y+j),southSpan=metres(y+j+1);
      const m=mesh([house],span,{x:u,y:v},southSpan);
      const cap=(b.gable?6:2)*3*8;
      assert.equal(m.length,cap+8*3*8);
      assert.equal(m[6],Math.fround(b.gable?-5.1-.85*b.covering:1+b.covering));
      if(b.gable){
        // The first pitch ends at the two shared ridge vertices.
        assert.equal(Math.abs(m[17]-m[41])>Math.abs(m[16]-m[40]),turned);
        assert.equal(m[12*8+6]===m[6],hip);
      }
      for(let k=0;k<m.length;k+=8){
        const tag=m[k+7];
        assert.equal(tag<0,!b.gable&&m[k+2]>0,'Only the flat cap and eaves use anchors');
        let corner;
        if(tag<0){
          // A level cap and its upper wall vertices share a DEM sample.
          // Decode both local axes before comparing buffered copies.
          const code=-tag-1,x=code&4095,y=code>>12;
          assert.equal(x,Math.round(u*4095));
          assert.equal(y,Math.round(v*4095));
          corner=k<cap?Number(x===4095)+2*Number(y===4095):0;
          m[k+7]=m[k+2];
        }else{
          corner=tag>>11;
          m[k+7]-=corner*2048;
        }
        assert.equal(corner,k<cap?east-i+2*(south-j):0);
        const scale=k<cap?(corner>=2?southSpan:span):metres(y+south);
        m[k]=(m[k]+(k<cap?-(corner&1):i))*scale;
        m[k+1]=(m[k+1]+(k<cap?-(corner>>1):j))*scale;
        if(!ref)continue;
        assert.equal(m[k+6],ref[k+6]);
        for(let n=k;n<k+8;n++)assert(Math.abs(m[n]-ref[n])<.001,'Metric seam at channel '+(n-k));
      }
      ref??=m;
    }
  }
}
assert.equal(shapes.size,5,'Flat, gabled and hipped lots in both ridge directions');
// Factories are the only nine-metre flat warehouses in the block plan.
const outskirts=plan(x,y,districts.map(region=>({...region,population:3000})));
const warehouses=outskirts.buildings.filter(b=>b.height===9&&b.roofShape==='flat');
assert(warehouses.length>0&&warehouses.every(b=>b.covering<=.45));
for(const covering of [.1,.32,.57,.8]){
  const lot={id:17,parcel:true,height:9.6,covering,rings:[[[.4,.4],[.42,.4],[.42,.42],[.4,.42]]]};
  const flat=mesh([{...lot,roofShape:'flat'}],1600);
  const pitched=mesh([{...lot,gable:2}],1600);
  assert(flat[6]>=1&&pitched[6]<=-5.1);
  assert(Math.abs((.1+.85*(flat[6]-1))-(-pitched[6]-5))<1e-6);
  assert.equal(flat[6*8+6],pitched[18*8+6],'Finish must not affect wall colour');
}
const ring=[[10,20],[10.01,20],[10.01,20.01],[10,20.01]];
const village={lat:20.005,lon:10.005,population:1200,ring};
assert.equal(geo.outline(village),ring);towns[0]=village;
const [i,j]=geo.tile(village.lat,village.lon).map(Math.floor);
const small=plan(i,j,geo.regions(i,j));
assert(small.buildings.length>0&&small.buildings.length<a.buildings.length);
const roof=small.buildings.find(b=>b.gable>0&&b.rings[0].every(([x,y])=>x>0&&x<1&&y>0&&y<1));
assert(roof);
const gable=mesh([roof],2200);
assert(gable.every(Number.isFinite));
assert.equal(gable.length,14*24);
assert(gable.some((v,i)=>i%8===6&&v<=-5));
// A loaded coastal neighbourhood can be visible from the sea. Only offer
// a street the click handler can actually reach, even across a tile edge.
const controls={},anchor={x:1.75,y:.5,span:1600,m:[1600,0,0,1600],amount:1};
const west={x:0,y:0,born:1,paths:new Float32Array([.9375,.1,.9375,.9])};
let state={ready:9,errors:0,demError:false};
const districtsView={tiles:new Map([['west',west]]),current:()=>anchor,stats:()=>state};
const {cityStreet,cityHud}=Function('renderer','clamp','RAD','tr','$','o',
  source('city-ui')+';return {cityStreet,cityHud}')({districts:districtsView},
    (x,l,h)=>Math.max(l,Math.min(x,h)),Math.PI/180,String,key=>controls[key]??={},{});
assert(!cityStreet(anchor));assert(!cityStreet(anchor,true));
for(const metres of [352,350,349,162,210,345,351,550]){
  anchor.x=.9375+metres/anchor.span;
  assert.equal(!!cityStreet(anchor),metres<=350);
  const hit=cityStreet(anchor,true);
  assert.equal(!!hit,metres<=350);
  if(hit)assert.deepEqual(hit.slice(0,2),[.9375,.5]);
}
anchor.x=1.1;
assert(cityStreet(anchor));
west.paths=new Float32Array([.1,.1,.1,.9,.95,.5,.95,.5]);
assert(!cityStreet(anchor),'replaced geometry invalidates the proximity cache');
anchor.offline=true;cityHud({});
assert(controls['#cityCredit'].hidden);
anchor.offline=false;state={ready:0,errors:1};cityHud({});
assert.equal(controls['#cityCredit'].hidden,false);
assert.equal(controls['#cityState'].textContent,'Data error');
assert.equal(controls['#cityRetry'].hidden,false);
state={ready:9,errors:0,demError:true};cityHud({});
assert.equal(controls['#cityRetry'].hidden,false);
state.demError=false;cityHud({});
assert(controls['#cityRetry'].hidden);

async function checkRegionalWater(){
  const {cityWater}=Function('globalThis',source('water-data')+';return globalThis')({});
  // Check an actual bank in every parent with an interior vertex. The worker
  // must resolve the same point after changing parents and wrapping longitude.
  for(const [key,encoded] of Object.entries(cityWater)){
    const [i,j]=key.split('/').map(Number);
    const polygons=geo.inlandContours(encoded);
    if(!encoded){assert.equal(polygons.length,0);continue}
    assert(polygons.length,key);
    const point=polygons.flatMap(p=>p.rings[0]).find(([u,v])=>u>=0&&u<4096&&v>=0&&v<4096);
    if(!point)continue;
    const [u,v]=point,col=32*i+Math.floor(u/128),row=32*j+Math.floor(v/128);
    const areas=regionalWater({key,encoded},col,row);
    assert(areas.some(a=>a.rings[0].some(([x,y])=>x===u%128/128&&y===v%128/128)),key);
    assert.deepEqual(regionalWater({key,encoded},col-16384,row),areas,key);
  }
  // Simulate a missing vector tile where the coarse mask is dry everywhere.
  // The regional Dnipro still crosses the tile, with a small island near
  // the south-east corner. A dense test district spans both banks.
  const key='299/172',inland={key,encoded:cityWater[key]};
  const districts=[{left:-1,right:2,top:-1,bottom:2,x:.5,y:.5,radius:2,
    population:1000000,ring:[[-1,-1],[2,-1],[2,2],[-1,2]]}];
  const job={x:9583,y:5524,z:14,span:metres(5524),districts,dry:new Uint8Array(169).fill(1)};
  const bare=await compose(job),tile=await compose({...job,inland});
  const water=tile.areas.filter(a=>a.kind==='water');
  const wet=([u,v])=>water.some(({rings})=>inRing(rings[0],u,v)&&
    !rings.slice(1).some(r=>inRing(r,u,v)));
  assert(wet([.12,.95])&&!wet([.925,.95])&&wet([.99,.95]),'Dnipro island');
  let samples=0;
  for(let i=0;i<32;i++)for(let j=0;j<32;j++)samples+=wet([(i+.5)/32,(j+.5)/32]);
  assert.equal(samples,365,'Dnipro channel coverage at 14/9583/5524');
  for(const [kind,points] of [['buildings',b=>b.rings[0]],['roads',r=>r.path]]){
    assert(bare[kind].some(o=>points(o).some(wet)),kind+' fixture must cross water');
    assert(tile[kind].length>0&&tile[kind].length<bare[kind].length,kind);
    assert(!tile[kind].some(o=>points(o).some(wet)),kind+' on the river');
  }
}
checkRegionalWater().then(()=>{
  console.log('OK — local coverage, antimeridian, coast, river islands, parcels, roofs,',shared,'shared lots,',vertices.length/24,'triangles');
}).catch(error=>{console.error(error);process.exitCode=1});
