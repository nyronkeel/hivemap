'use strict';
// Test the serialized worker with the same post-road RGBA layout as raster().
const assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../city-worker.js','utf8');
const {palette,waterRoute,bridgeDecks}=Function(src.replace('self.onmessage=','return {palette,waterRoute,bridgeDecks};self.onmessage=')+
  ';return cityWorker()')();
{
  const area=(lo,hi)=>[[lo,lo],[hi,lo],[hi,hi],[lo,hi]];
  const span=1000,water={kind:'water',rings:[area(.48,.52)]};
  const way=(y,kind='primary',width=10)=>({kind,width,bridge:true,path:[[.46,y],[.54,y]]});
  const main=way(.5),lane=way(.507,'path',2),tram={...way(.498,'transit',3),subclass:'tram'};
  const other=way(.7),cross={...way(.5,'path',2),path:[[.5,.46],[.5,.54]]};
  const roads=[{...lane,path:lane.path.slice().reverse()},tram,main,other,cross];
  const result=bridgeDecks({roads,areas:[water]},span);
  assert.deepEqual(result.roads,[other],'retain land bridges and combine parallel lanes only');
  assert.equal(roads.length,5,'preserve all paths for snapping and terrain masks');
  assert.equal(result.decks.length,2);
  assert(result.decks[0].tram&&result.decks[0].half>=8&&result.decks[1].foot);
  const paired=bridgeDecks({roads:[way(.497,'busway',4),way(.503,'busway',4)],areas:[water]},span);
  assert.equal(paired.decks.length,1);
  assert.equal(paired.decks[0].y,.5);
  assert(Math.abs(paired.decks[0].lane-5)<1e-6);
  const none=(roads,rings)=>assert.equal(bridgeDecks({roads,areas:[{kind:'water',rings}]},span),undefined);
  none([main],[...water.rings,area(.49,.51)]); // dry island
  none([{...main,path:[[.46,.5],[.5,.53],[.54,.5]]}],water.rings);
  none([{...main,path:[[-.01,.5],[.11,.5]]}],[area(0,1)]);
  none([way(.007),way(.001,'path',2)],[area(0,1)]); // the full deck must fit
  const mesh=fs.readFileSync(__dirname+'/../city-mesh.js','utf8');
  const {cityBridgeMesh,cityBridgeLift,bridgeFloor}=Function('ease01',mesh+
    ';return {cityBridgeMesh,cityBridgeLift,bridgeFloor}')(x=>{
      x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);
    });
  const d={...result.decks[0],a:102,b:104};
  const {vertices,indices}=cityBridgeMesh([d],span);
  assert(vertices.every(Number.isFinite)&&indices.every(i=>i<vertices.length/8));
  assert(vertices.byteLength+indices.byteLength<32768);
  for(const level of [0,.5,1]){
    for(let i=0;i<vertices.length;i+=8){
      if(vertices[i+3]!==1)continue;
      assert(Math.abs(bridgeFloor(d,vertices[i+4],level)-vertices[i+2]-level*vertices[i+6])<.00002);
    }
    const floor=bridgeFloor(d,40,level);
    assert(floor-103*level>2.9,'centre passage stays above the boat with or without relief');
    const tiles=[{born:1,x:4,y:1,span,decks:[d]}],track={};
    const height=(dx,dy,x=4.5)=>cityBridgeLift(track,tiles,{x,y:1.5,dx,dy},1.7,level,100*level);
    assert.equal(height(0,1),0,'enter under the bridge');
    assert.equal(height(1,0),0,'looking sideways from the river must not change surfaces');
    assert.equal(height(1,0,4.4),0);
    assert(Math.abs(height(1,0)+100*level-floor)<.001,'walk on the same triangles that are drawn');
    assert(Math.abs(height(0,1)+100*level-floor)<.001,'look over the railing');
  }
}
const water=[...Buffer.from(palette.water.slice(1),'hex'),128];
for(const size of [640,1024]){
  const span=1600,px=new Uint8ClampedArray(size*size*4);
  const detect=buildings=>waterRoute(px,span,size,buildings||[]);
  assert.equal(detect(),undefined);
  // A diagonal channel crossed by a narrow bridge at the tile centre.
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    if(Math.abs(x-y)*span/size<145&&x!==size/2)px.set(water,4*(x+y*size));
  }
  const result=detect();
  assert(result);
  assert.deepEqual(detect(),result);
  const [x,y,u,v,a,b]=result;
  assert(Math.abs(u*u+v*v-1)<1e-8&&b*b/a>=21);
  for(let i=0;i<1024;i++){
    const t=i*Math.PI/512,along=a*Math.cos(t),side=b*Math.sin(t);
    const cx=x+(u*along-v*side)/span,cy=y+(v*along+u*side)/span;
    assert(Math.min(cx,cy,1-cx,1-cy)>8/span);
    assert(Math.abs(cx-cy)*span<145-8*Math.SQRT2);
    assert(Math.abs(cx-.5)*span>8);
  }
  const pier={x,y,dx:1,dy:0,length:80,half:4};
  assert.notDeepEqual(waterRoute(px,span,size,[],[pier]),result,'do not route through a raised pier');
  const roof={minHeight:2,rings:[[[0,0],[1,0],[1,1],[0,1]]]};
  assert.equal(detect([roof]),undefined);
  // No accepted route may cross a one-pixel road or pass under a roof.
  for(let x=0;x<size;x+=24)for(let y=0;y<size;y++)px[(x+y*size)*4]=0;
  assert.equal(detect(),undefined);
}
console.log('OK — city launch clearance, bridges, elevated buildings and compact tiles');
